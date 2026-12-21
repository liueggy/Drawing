"""Desktop collaboration, OpenUI, document isolation and approval boundaries."""
import json
import shutil
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from live_agent import start_page


def check(page, full):
    q, js = page.locator, page.evaluate
    page.set_default_timeout(6000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))

    def state():
        return js('DrawingAssembly.inspect()')

    def send(text, field='#prompt'):
        q(field).fill(text)
        q(field).press('Enter')

    storage = "localStorage.getItem('drawing-sensor-v1')"
    assert js(storage) is None
    assert state()['pending'] and state()['model']['width'] == 110
    for w, h in [(1024, 720), (1280, 720), (1366, 768), (1440, 900), (1920, 1080), (1440, 900)]:
        page.set_viewport_size(dict(width=w, height=h))
        expect(q('#approve')).to_be_in_viewport()
        assert js("document.documentElement.scrollWidth <= innerWidth")
        assert js("document.getElementById('collab').getBoundingClientRect().right <= document.getElementById('canvas').getBoundingClientRect().left")
    q('#original').click()
    expect(q('#p-width')).to_have_value('100')
    expect(q('#approve')).to_be_disabled()
    expect(q('#export')).to_be_disabled()
    q('#sketchTab').click()
    expect(q('#save')).to_be_enabled()
    q('#draft').click()
    expect(q('#save')).to_be_disabled()
    q('#candidate').click()
    expect(q('#sheet')).to_contain_text('110')
    if full:
        q('#assembly').click()
        # Pick the bottom plate on the actual WebGL canvas, then use the linked labels.
        canvas=q('#scene canvas')
        box=canvas.bounding_box()
        canvas.click(position={'x':box['width']/2,'y':box['height']*.74})
        expect(q('#selectedPart')).to_have_text('底板')
        q('#partLabels button').first.click()
        expect(q('#selectedPart')).to_have_text('上盖')
        q('#partLabels button').last.click()
    else:
        q('#treeBtn').click()
        q('.treeRow').last.locator('button').first.click()
    expect(q('#selectedPart')).to_have_text('底板')
    send('加厚一点')
    expect(q('#assemblyUI button')).to_have_count(3)
    assert state()['model']['base'] == 3
    q('#assemblyUI button').nth(1).click()
    assert state()['model']['base'] == 3.5
    q('#attrBtn').click()
    for value in ['140', '180']:
        q('#p-width').fill(value)
        q('#p-width').press('Enter')
        expect(q('#p-width')).to_have_value('140')
    assert js(storage) is None and state()['original']['width'] == 100
    q('#closeAttr').click()
    q('#approve').click()
    assert json.loads(js(storage))['base'] == 3.5
    q('#undo').click()
    assert state()['model']['width'] == 100 and state()['model']['base'] == 3
    q('#redo').click()
    baseline = state()
    send('查看尺寸')
    expect(q('#assemblyUI p')).to_have_count(3)
    send('宽度改为 120 mm，未知')
    expect(q('#replyError')).to_contain_text('未识别')
    assert baseline == state()
    send('宽度改为 120 mm，层间距增加 2 mm')
    assert state()['model']['gap'] == 16
    q('#decline').click()
    assert state()['model'] == baseline['model']
    js("""window.off=DrawingWorkspace.connect(async req=>{
      if(req.text==='询问')return {ui:'root = Ask("选哪一种？", ["厚板", "薄板"])'}
      if(req.text==='非法')return {ui:'root = Script("run", ["hi"])'}
      if(req.text==='延迟')return new Promise(r=>window.finish=()=>r({patch:{width:150}}))
      if(req.text==='停止')return new Promise(()=>{})
      if(req.selection.id==='base' && req.answerTo?.request==='询问' && req.text==='厚板')return {patch:{base:5}}
      throw Error("bad request")
    }); true""")
    send('非法')
    expect(q('#replyError')).to_contain_text('OpenUI')
    assert not state()['pending']
    send('询问')
    q('#assemblyUI button').first.click()
    assert state()['model']['base'] == 5
    send('延迟')
    q('#treeBtn').click()
    q('.treeRow').first.locator('button').first.click()
    js('finish()')
    expect(q('#replyError')).to_contain_text('更新')
    assert state()['model']['width'] == 140
    send('停止')
    q('#stopPrompt').click()
    expect(q('#replyError')).to_contain_text('取消')
    js('off()')
    page.reload()
    page.wait_for_function("!!window.DrawingAssembly")
    assert state()['model'] == baseline['model'] and not state()['pending']
    q('#sketchTab').click()
    ring=q('#sketch circle[data-idx="1"]').first
    # Wait for both entry translations and the SVG fit before measuring the
    # top of the ring. The circle is stroke-only in a Y-flipped group.
    expect(ring).to_be_visible()
    page.wait_for_function('''() => ['main','#canvas'].every(selector =>
      !document.querySelector(selector).getAnimations().some(a => a.playState === 'running'))''')
    rect = ring.bounding_box()
    x, y = rect['x']+rect['width']/2, rect['y']
    assert ring.evaluate('(el,[x,y])=>document.elementFromPoint(x,y)===el', [x,y])
    page.mouse.click(x, y)
    expect(q('#selectedEntity')).to_have_text('圆 02')
    old = js('DrawingAgent.inspect()')
    send('移动', '#sketchPrompt')
    q('#sketchUI button').nth(1).click()
    expect(q('#acceptPlan')).to_be_visible()
    assert old == js('DrawingAgent.inspect()')
    q('#acceptPlan').click()
    assert js('DrawingAgent.inspect().entities[1].x') == old['entities'][1]['x'] + 2
    js("""window.off=DrawingWorkspace.connect(req=>({
        plan:{format:'drawing.plan/1',title:'移除选中对象',steps:[
          {label:'删除一个图元',command:{op:'remove',index:req.selection}}]}
    }));true""")
    q('#treeBtn').click()
    q('#objects button').nth(2).click()
    send('移除这个', '#sketchPrompt')
    expect(q('#acceptPlan')).to_be_visible()
    q('#cancelPlan').click()
    assert len(js('DrawingAgent.inspect().entities')) == 14
    assert not errors, errors


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which('chromium'), args=['--enable-unsafe-swiftshader'])
        for name in ['Drawing-2D.html', 'Drawing.html']:
            page = start_page(browser, Path('dist') / name)
            check(page, name == 'Drawing.html')
            print(name, 'collaboration passed')
            page.close()
        browser.close()
