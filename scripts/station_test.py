"""Exercise local image modelling, human limits, reflow, edits and sampled motion."""
import json
import zipfile
import shutil
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from live_agent import start_page


def check(browser, folder=None):
    p = start_page(browser, Path('dist/Drawing.html'))
    p.set_default_timeout(16000)
    q, js = p.locator, p.evaluate
    errors = []
    p.on('pageerror', lambda e: (print(e), errors.append(str(e))))
    js("window.phases=[];window.addEventListener('drawing:tool', e=>phases.push(e.detail.tool))")

    def snap(name):
        if folder:
            p.wait_for_timeout(480)
            p.screenshot(path=folder / (name+'.png'))

    def done():
        p.wait_for_function('!DrawingCAD.inspect().busy', timeout=56000)
        status = js('DrawingCAD.inspect()')
        print(status.get('size'), status['error'], q('#cadError').inner_text())
        assert not status['error']
        return status

    # Synthetic high-contrast reference, two open circles.
    js("""async()=>{const c=document.createElement('canvas');c.width=300;c.height=180;
    const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,300,180);
    g.fillStyle='#222';g.fillRect(30,30,240,120);g.fillStyle='white';
    for(const x of [70,230]){g.beginPath();g.arc(x,90,16,0,Math.PI*2);g.fill()}
    const blob=await new Promise(r=>c.toBlob(r)),dt=new DataTransfer()
    dt.items.add(new File([blob],'sample.png',{type:'image/png'}))
    const file=document.querySelector('#photoFile');file.files=dt.files;file.dispatchEvent(new Event('change'))
    }""")
    expect(q('#photoBox')).not_to_have_attribute('hidden','')
    js("document.querySelector('#modelComposer').requestSubmit()")
    status = done()
    assert len(status['openings']) == 2 and status['size'][0] == 100
    assert js("DrawingCAD.csv('holes').includes('H2')")
    snap('trace')
    q('#cadRules').click()
    q('#target0').fill('110')
    q('#targetTol').fill('0.05')
    q('#sheetHidden').select_option('0')
    snap('rules')
    q('#paramSubmit').click()
    assert not done()['assessment'][0]['ok']
    expect(q('#acceptModel')).to_be_disabled()
    snap('audit')
    q('#cad3d').click()
    q('#cadTune').click()
    q('#feature-size0').fill('110')
    snap('edit')
    q('#paramSubmit').click()
    assert done()['assessment'][0]['ok']
    expect(q('#cadPack')).to_be_disabled()
    q('#acceptModel').click()
    with p.expect_download() as answer:
        q('#cadPack').click()
    with zipfile.ZipFile(answer.value.path()) as z:
        assert z.testzip() is None
        assert 'top-openings.csv' in z.namelist()
        assert json.loads(z.read('inspection.json'))['size'][0] == 110
    if folder:
        answer.value.save_as(folder / 'trace-package.zip')
    q('#cad2d').click()
    snap('drawing')
    assert js("async()=>!(await DrawingCAD.file('dxf').text()).includes('\\n8\\nHIDDEN\\n')")
    js('phases.length=0')
    q('#sampleVise').click()
    assert len(done()['model']['motion']['tracks']) == 2
    expect(q('#motionTimeline')).to_be_visible()
    snap('vise')
    q('#playMotion').click()
    p.wait_for_function("document.querySelector('#playHead').valueAsNumber>200")
    q('#playMotion').click()
    snap('motion')
    q('#scanMotion').click()
    report = done()['motionReport']
    assert report == dict(first=None, worst=None, unchecked=0), report
    assert js("phases.filter(t=>t==='reuse').length===4")
    snap('checked')
    q('#editMotion').click()
    q('#travel0').fill('-80')
    q('#trackSamples').fill('9')
    snap('track')
    q('#paramSubmit').click()
    done()
    q('#scanMotion').click()
    hit = done()['motionReport']
    assert hit['first'] and hit['worst'] and hit['unchecked']==0, hit
    assert 'overlap' in js("DrawingCAD.csv('motion')")
    snap('collision')
    q('#motionStatus button').first.click()
    q('#hideMotion').click()
    q('#modelBOM button').first.click()
    q('#cadSingle').click()
    assert len(done()['bom']) == 1
    expect(q('#cadPaper img')).to_be_visible()
    snap('part')
    q('#rejectModel').click()
    assert done()['model']['parts'][0]['id']=='Trace'
    q('#sampleLoft').click()
    assert done()['size']==[96,80,58]
    snap('loft')
    p.set_viewport_size({'width':1024,'height':680})
    snap('compact')
    assert not errors
    p.close()
    print('Station passed')


if __name__ == '__main__':
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=shutil.which('chromium'),
                               args=['--enable-unsafe-swiftshader'])
        check(b, Path(sys.argv[1]) if len(sys.argv)>1 else None)
        b.close()
