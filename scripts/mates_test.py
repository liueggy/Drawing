"""End-to-end assembly edit, approval, rollback and editable drawing checks."""
import json
import shutil
import sys
import zipfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from live_agent import start_page


def check(browser, folder=None):
    p = start_page(browser, Path('dist/Drawing.html'))
    q, js = p.locator, p.evaluate
    errors = []
    p.on('pageerror', lambda error: errors.append(str(error)))
    js("window.phases=[];window.addEventListener('drawing:tool', e=>phases.push(e.detail.tool))")

    def snap(name):
        if folder:
            p.wait_for_timeout(600)
            p.screenshot(path=folder / (name+'.png'))

    def done():
        p.wait_for_function('!DrawingCAD.inspect().busy', timeout=55000)
        status = js('DrawingCAD.inspect()')
        print(status.get('size'), status['error'], q('#cadError').inner_text(), flush=True)
        assert not status['error'], status
        assert not errors, errors
        return status

    js("() => { DrawingCAD.request('双层支架') }")
    assert len(done()['relations']) == 15
    q('#acceptModel').click()
    js('phases.length=0')
    q('#modelPrompt').fill('支柱高度改为 46 mm')
    q('#modelPrompt').press('Enter')
    status = done()
    assert status['size'] == [132,92,60] and status['model']['instances'][5]['at'] == [0,0,54]
    assert status['dimensions'][2]['mm'] == 60
    assert js("phases.filter(x=>x==='reuse').length===2 && phases.includes('solve')")
    expect(q('#cadAudit')).to_contain_text('#6 Z 42 → 54')
    snap('stand')
    q('#modelBOM button').last.click()
    q('#cadTune').click()
    q('#tuneFeature').select_option('-1')
    expect(q('#instanceAt2')).to_be_disabled()
    q('#settingsCancel').click()
    q('#cadMates').click()
    q('#mateChoice').select_option('14')
    q('#mateGap').fill('5')
    snap('mates')
    q('#paramSubmit').click()
    assert done()['size'][2] == 65
    q('#cadMates').click()
    q('#mateTarget').select_option('5')
    q('#paramSubmit').click()
    p.wait_for_function('!DrawingCAD.inspect().busy', timeout=55000)
    expect(q('#cadError')).to_contain_text('冲突')
    assert js('DrawingCAD.inspect().size[2]') == 65
    q('#rejectModel').click()
    assert done()['size'][2] == 48
    js("() => {DrawingCAD.action({type:'edit',part:'Post',feature:0,values:{height:46}})}")
    assert done()['size'][2] == 60
    q('#acceptModel').click()
    with p.expect_download() as answer:
        q('#cadPack').click()
    with zipfile.ZipFile(answer.value.path()) as z:
        assert z.testzip() is None
        assert json.loads(z.read('model.json'))['instances'][5]['at'][2] == 54
        report = json.loads(z.read('inspection.json'))
        assert report['dimensions'][2]['mm'] == 60
        assert len(report['relations']) == 15
    if folder:
        answer.value.save_as(folder / 'stand-46.zip')
    q('#cad2d').click()
    snap('stand-sheet')
    q('#sampleLoft').click()
    assert [v['mm'] for v in done()['dimensions']] == [96,80,58,76,60]
    q('#cad2d').click()
    snap('nozzle')
    js('phases.length=0')
    q('#cadRules').click()
    q('#sheetPitch').select_option('0')
    q('#paramSubmit').click()
    assert len(done()['dimensions']) == 3
    assert not js("phases.includes('kernel')")
    q('#rejectModel').click()
    p.set_viewport_size({'width':1024,'height':720})
    q('#modelBOM button').last.click()
    snap('compact')
    assert not js('document.documentElement.scrollWidth>innerWidth')
    assert not errors, errors
    p.close()
    print('Assembly review passed')


if __name__ == '__main__':
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=shutil.which('chromium'),
                               args=['--enable-unsafe-swiftshader'])
        check(b, Path(sys.argv[1]) if len(sys.argv)>1 else None)
        b.close()
