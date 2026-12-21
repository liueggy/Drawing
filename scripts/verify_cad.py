"""Optional independent STEP and DXF readback of a CLI output or a reviewed ZIP."""
import json
import sys
import tempfile
import zipfile
from itertools import combinations
from pathlib import Path

import cadquery as cq
import ezdxf

def verify(folder):
    if not __debug__:
        raise RuntimeError('CAD verification requires Python assertions. Omit the -O flag.')
    folder = Path(folder)
    if folder.is_file():
        with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(folder) as package:
            # Only read known members and write to fixed file names.
            def member(name):
                if package.getinfo(name).file_size > 128 * 1024**2:
                    raise ValueError(f'{name} exceeds 128 MiB')
                return package.read(name)

            def readback(step, dxf, record):
                (Path(tmp)/'model.report.json').write_text(json.dumps(record))
                (Path(tmp)/'model.step').write_bytes(member(step))
                (Path(tmp)/'model.dxf').write_bytes(member(dxf))
                verify(tmp)

            print('Reviewing', folder)
            summary = json.loads(member('inspection.json'))
            readback('assembly.step', 'drawing.dxf', summary)
            if 'BOM.csv' in package.namelist() and sum(x['count'] for x in summary['bom']) > 1:
                assert len(summary['bom']) <= 16
                # The native exporter omits unused library definitions.
                # Older bundles may still include drawings for those parts.
                parts = summary['bom']
                if 'model.drawingcad' in package.namelist():
                    parts = [part for part in parts if part['count'] > 0]
                for i, part in enumerate(parts, 1):
                    prefix = f"parts/{i:02}-{part['id']}/"
                    print(prefix)
                    record = json.loads(member(prefix+'inspection.json'))
                    assert record['quantity'] == part['count']
                    record['bom'] = [dict(part, count=1)]
                    record['checks'] = dict(collisions=[], unchecked=0)
                    readback(prefix+'part.step', prefix+'part.dxf', record)
            return
    report = json.loads((folder / 'model.report.json').read_text())
    model = cq.importers.importStep(str(folder / 'model.step'))
    solids = model.solids().vals()
    volumes = sorted(part['volume'] for part in report['bom'] for _ in range(part['count']))
    assert len(solids) == len(volumes)
    assert all(solid.isValid() for solid in solids)
    measured = sorted(solid.Volume() for solid in solids)
    assert all(abs(a-b) <= max(0.001, abs(b)*1e-6) for a,b in zip(measured, volumes))
    bounds = cq.Compound.makeCompound(solids).BoundingBox()
    assert all(abs(a-b) < 0.001 for a,b in zip([bounds.xlen,bounds.ylen,bounds.zlen], report['size']))
    if not report['checks']['collisions'] and not report['checks']['unchecked']:
        for a,b in combinations(solids,2):
            assert a.intersect(b).Volume() <= 1e-6
    dxf = ezdxf.readfile(folder / 'model.dxf')
    assert dxf.units == 4 and not dxf.audit().errors
    assert all(dxf.modelspace().query(f'*[layer=="{name}"]') for name in ('VISIBLE', 'DIM', 'FRAME'))
    if 'dimensions' in report:
        dims = list(dxf.modelspace().query('DIMENSION'))
        overall = [d for d in report['dimensions'] if d['kind']=='overall']
        assert [d['axis'] for d in overall] == list('XYZ')
        for dim, span in zip(overall, (bounds.xlen, bounds.ylen, bounds.zlen)):
            assert abs(dim['mm'] - span) < 0.001
        assert len(dims) == len(report['dimensions'])
        for dim, expected in zip(dims, report['dimensions']):
            style = dim.get_dim_style().dxf
            assert dim.dxf.layer == 'DIM' and dim.dxf.dimtype == 32
            assert dim.dxf.angle == (0 if expected['axis']=='X' else 90)
            assert abs(dim.get_measurement() * style.dimlfac - expected['mm']) < 1e-5
            assert [e.dxf.text for e in dim.virtual_entities() if e.dxftype() == 'TEXT'] == [expected['text']]
            # Regenerate in an independent CAD implementation. A correct display
            # block alone can hide an absent vertical measurement direction.
            dim.override().render()
            values = [e.plain_text() for e in dim.virtual_entities() if e.dxftype() == 'MTEXT']
            assert len(values) == 1, values
            # The CAD style may use a decimal comma when regenerating MTEXT.
            rendered = float(values[0].replace(chr(style.dimdsep), '.'))
            assert abs(rendered-expected['mm']) <= .5*10**(-style.dimdec)+1e-5, values
        print(len(dims), 'editable dimensions verified')
    print(folder, len(solids), 'valid STEP solids,', len(dxf.modelspace()), 'DXF entities')

if __name__ == '__main__':
    for directory in sys.argv[1:]:
        verify(directory)
