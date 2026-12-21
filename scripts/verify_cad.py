"""Optional independent STEP and DXF readback of a scripts/model.mjs output."""
import json
import sys
from itertools import combinations
from pathlib import Path

import cadquery as cq
import ezdxf

def verify(folder):
    folder = Path(folder)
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
    print(folder, len(solids), 'valid STEP solids,', len(dxf.modelspace()), 'DXF entities')

if __name__ == '__main__':
    for directory in sys.argv[1:]:
        verify(directory)
