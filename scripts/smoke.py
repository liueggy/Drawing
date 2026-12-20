"""Run after npm run build and cargo build --release. No web connection needed."""
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright,expect

binary=Path("target/release")/("drawing.exe" if sys.platform=="win32" else "drawing")
with tempfile.TemporaryDirectory() as tmp,sync_playwright() as pw:
    out=Path(tmp)
    browser=pw.chromium.launch(executable_path=shutil.which('chromium'),args=['--enable-unsafe-swiftshader'])
    page=browser.new_page(viewport={'width':1380,'height':870})
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',lambda r:r.fulfill(path='dist/Drawing.html',content_type='text/html') if r.request.url=='http://localhost/' else r.abort())
    page.goto('http://localhost/')
    q=page.locator
    expect(q('#status')).to_have_text('就绪')
    expect(q('#scene canvas')).to_be_visible()
    q('#explode').click()
    expect(q('#explodeRange')).to_have_value('0')
    q('#explode').click()
    q('#decline').click()
    q('#attrBtn').click()
    q('#p-width').fill('120')
    q('#p-width').press('Enter')
    expect(q('#pitch')).to_have_text('106 × 50')
    q('#undo').click()
    expect(q('#p-width')).to_have_value('100')
    q('#redo').click()
    page.reload()
    expect(q('#p-width')).to_have_value('120')
    q('#attrBtn').click()
    q('#p-hole').fill('9')
    q('#p-hole').press('Enter')
    expect(q('#p-hole')).to_have_value('3.2')
    q('#closeAttr').click()
    q('#draft').click()
    expect(q('#sheet')).to_contain_text('120')
    q('#plus').click()
    expect(q('#percent')).to_have_text('125%')
    q('#fit').click()
    q('#assembly').click()
    q('#treeBtn').click()
    q('.treeRow').nth(1).locator('button').first.click()
    expect(q('#p-pcb')).to_be_disabled()
    with page.expect_download() as result:q('#save').click()
    project=out/'sensor.drawing'
    result.value.save_as(project)
    assert json.loads(project.read_text())['width']==120
    q('#reset').click()
    q('#file').set_input_files(project)
    expect(q('#p-width')).to_have_value('120')
    subprocess.run([binary,'export',project,out/'native','2'],check=True)
    q('#export').click()
    q('#target').select_option(index=3)
    q('#format').select_option(index=2)
    q('#limit').select_option(index=1)
    q('#submit').click()
    expect(q('.job button').filter(has_text='下载')).to_have_count(6)
    for btn in q('.job button').all():
        with page.expect_download() as result:btn.click()
        download=result.value
        name=download.suggested_filename
        dest=out/name
        download.save_as(dest)
        native=(out/'native'/(name.split('-')[0]+dest.suffix)).read_bytes()
        assert dest.read_bytes()==native,name
    q('#close').click()
    for w,h in [(1024,768),(1280,720),(1440,900)]:
        page.set_viewport_size({'width':w,'height':h})
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        if w==1024:
            q('#attrBtn').click()
            expect(q('#right')).to_be_visible()
            q('#closeAttr').click()
            q('#treeBtn').click()
            expect(q('#left')).to_be_visible()
            q('.treeRow button').first.click()
    page.route('**/2d',lambda r:r.fulfill(path='dist/Drawing-2D.html',content_type='text/html'))
    page.goto('http://localhost/2d')
    expect(q('#status')).to_have_text('就绪')
    expect(q('#sheet')).to_be_visible()
    expect(q('#scene canvas')).to_have_count(0)
    q('#export').click()
    q('#submit').click()
    expect(q('.job button')).to_have_text('下载')
    assert not errors,errors
    print('UI tests and six byte-for-byte comparisons passed.')
    browser.close()
