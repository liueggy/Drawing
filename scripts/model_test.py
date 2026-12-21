"""Offline model desk, worker cancellation, external agent state and template transactions."""
from pathlib import Path
import shutil
import sys

from playwright.sync_api import sync_playwright, expect
from live_agent import start_page


def check(browser, output=None):
    p = start_page(browser, Path("dist/Drawing.html"))
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    q, js = p.locator, p.evaluate
    p.set_default_timeout(12000)

    def snap(name):
        if output:
            p.wait_for_timeout(400)
            p.screenshot(path=output / (name + '.png'))

    def done():
        p.wait_for_function('!DrawingCAD.inspect().busy', timeout=53000)
        return js('DrawingCAD.inspect()')

    js("""window.phases=[];window.addEventListener('drawing:tool', e=>phases.push(e.detail.tool))""")
    q('#modelTab').click()
    snap('loading')
    first = done()
    assert first['size'] == [110, 82, 71], q('#cadError').inner_text()
    assert first['checks'] == {'collisions': [], 'unchecked': 0}
    assert len(first['bom']) == 4
    assert js("phases.includes('interference')&&phases.includes('mesh')&&phases.includes('dxf')")
    expect(q('#cadScene canvas')).to_be_visible()
    snap('assembly')
    q('#modelExplode').click()
    p.wait_for_timeout(600)
    snap('exploded')
    q('#modelBOM button').nth(1).click()
    assert done()['selection'] == 1
    q('#modelBOM button').nth(1).click()
    q('#cad2d').click()
    snap('sheet')
    js('phases.length=0')
    frame = Path('examples/A4.dxf').read_bytes().replace(b'{{TITLE}}', b'REV-A {{TITLE}}')
    q('#templateFile').set_input_files(dict(name='company.dxf', mimeType='application/dxf', buffer=frame))
    expect(q('#cadNote')).to_contain_text('company.dxf', timeout=30000)
    assert js("phases.every(t=>t==='dxf')")
    assert js("async()=> (await DrawingCAD.file('dxf').text()).includes('REV-A')")
    snap('template')
    q('#acceptModel').click()
    q('#templateFile').set_input_files(dict(name='bad.dxf', mimeType='application/dxf', buffer=b'bad'))
    expect(q('#cadError')).to_contain_text('DXF', timeout=20000)
    assert js("async()=> (await DrawingCAD.file('dxf').text()).includes('REV-A')")
    q('#samplePart').click()
    done()
    assert len(done()['bom']) == 1
    snap('part')
    q('#rejectModel').click()
    assert done()['model'] == first['model']
    js("""() => {DrawingCAD.request('改为 8 孔')}""")
    p.wait_for_function('DrawingCAD.inspect().busy')
    js('DrawingCAD.cancel()')
    assert done()['model'] == first['model']
    expect(q('#cadError')).to_contain_text('停止')
    js("""window.disconnect=DrawingWorkspace.connect(()=>new Promise(()=>{}));void 0""")
    q('#modelPrompt').fill('延迟回复')
    q('#sendModel').click()
    expect(q('#modelThread .thinking')).to_be_visible()
    snap('thinking')
    q('#stopModel').click()
    expect(q('#modelThread .thinking')).to_be_hidden()
    js('disconnect()')
    p.set_viewport_size({'width': 1024, 'height': 680})
    snap('compact')
    q('#modelBack').click()
    expect(q('#collab')).to_be_visible()
    assert not errors, errors
    print('Model desk passed')
    p.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which('chromium'),
                                     args=['--enable-unsafe-swiftshader'])
        check(browser, Path(sys.argv[1]) if len(sys.argv) > 1 else None)
        browser.close()
