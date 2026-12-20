"""Full offline sketch, OCCT and approval transactions in both editions."""

import json
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory

from live_agent import start_page
from playwright.sync_api import expect, sync_playwright


def check(browser, name, folder):
    page = start_page(browser, Path("dist") / name)
    page.set_default_timeout(8000)
    q, js = page.locator, page.evaluate
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    status = lambda: js("DrawingAgent.status()")
    original = js("DrawingAgent.inspect()")

    def send(text):
        q("#sketchPrompt").fill(text)
        q("#sketchPrompt").press("Enter")

    def wait_for(state):
        page.wait_for_function("s=>DrawingAgent.status().build===s", arg=state, timeout=55000)

    q("#sketchTab").click()
    q("#speed").select_option("120")
    send("宽度改为 48 mm，右移 2 mm，拉伸 4 mm，圆角 3 mm")
    wait_for("checking")
    expect(q("#acceptPlan")).to_be_disabled()
    q("#abortBuild").click()
    wait_for("failed")
    expect(q("#acceptPlan")).to_be_disabled()
    q("#cancelPlan").click()
    assert js("DrawingAgent.inspect()") == original
    assert js("localStorage.getItem('drawing.sketch.v1')") is None

    # Mock only the model response. The worker builds the actual supplied geometry.
    js("""window.disconnect=DrawingWorkspace.connect(req=>{
      const e=req.entities[req.selection]
      return {plan:{format:'drawing.plan/1',title:'面板开窗',steps:[
        {label:'移动窗口',command:{op:'replace',index:req.selection,entity:{...e,x:e.x+2}}}
      ]},extrude:{thickness:3,radius:4},expectedSize:[120,70,4]}
    });true""")
    send("开窗右移 2 mm，拉伸到 4 mm")
    q("#draft").click()
    wait_for("mismatch")
    expect(q("#partPreview")).to_be_hidden()
    q("#sketchTab").click()
    assert status()["state"] == "blocked"
    expect(q("#buildDetails")).to_contain_text("120 × 70 × 3 mm")
    expect(q("#buildNote")).to_contain_text("0.01 mm")
    expect(q("#acceptPlan")).to_be_disabled()
    q("#buildDepth").fill('4')
    assert status()["build"] == "dirty"
    expect(q("#savePlan")).to_be_disabled()
    q("#rebuild").click()
    wait_for("ready")
    assert status()["state"] == "review"
    assert js("DrawingAgent.inspect()") == original
    expect(q("#buildNote")).to_contain_text("1 个开孔")
    expect(q("#checkedSolid")).to_be_hidden()
    for w, h in [(1024, 650), (1024, 720), (1360, 860)]:
        page.set_viewport_size({"width": w, "height": h})
        expect(q("#acceptPlan")).to_be_in_viewport()
        assert q("#agentPane").evaluate("e=>e.scrollHeight<=e.clientHeight+1")
    if name == "Drawing.html":
        expect(q("#proposalMesh canvas")).to_be_visible()
        q("#reviewSketch").click()
        expect(q("#proposalMesh canvas")).to_have_count(0)
        q("#reviewMesh").click()
        expect(q("#proposalMesh canvas")).to_be_visible()
    else:
        expect(q("#buildViews")).to_be_hidden()
    q("#seekPlan").press("Home")
    expect(q("#acceptPlan")).to_be_hidden()
    expect(q("#proposalMesh canvas")).to_have_count(0)
    q("#seekPlan").press("End")
    assert status()["build"] == "ready"
    with page.expect_download() as task:
        q("#savePlan").click()
    path = folder / "task.json"
    task.value.save_as(path)
    payload = json.loads(path.read_text())
    assert payload['format'] == 'drawing.task/1' and payload['extrude']['thickness'] == 4
    q("#acceptPlan").click()
    assert js("DrawingAgent.inspect().entities[5].x") == original["entities"][5]["x"] + 2
    expect(q("#checkedSolid")).to_contain_text("120 × 70 × 4 mm")
    expect(q("#proposalMesh canvas")).to_have_count(0)
    with page.expect_download() as result:
        q("#checked-step").click()
    before = result.value.path().read_bytes()
    assert b'MANIFOLD_SOLID_BREP' in before
    js("disconnect()")
    send("查看校验结果")
    expect(q("#sketchUI")).to_contain_text("120 × 70 × 4 mm")
    # Import the task, trigger a kernel failure and discard. The previous files survive.
    payload["extrude"]["radius"] = 50
    payload["plan"]["title"] = "测试无效圆角"
    path.write_text(json.dumps(payload))
    q("#planFile").set_input_files(path)
    expect(q("#planTitle")).to_have_text("测试无效圆角")
    q("#playPlan").click()
    wait_for("failed")
    expect(q("#buildNote")).to_contain_text("圆角")
    q("#cancelPlan").click()
    with page.expect_download() as result:
        q("#checked-step").click()
    assert result.value.path().read_bytes() == before
    q("#undo").click()
    expect(q("#checkedSolid")).to_be_hidden()
    assert js('DrawingAgent.inspect().entities') == original['entities']
    send('查看校验结果')
    expect(q('#sketchAnswer')).to_contain_text('还没有计算结果')
    send("宽度改为 48 mm，再右移 2 mm，然后拉伸 4 mm，圆角 3 mm")
    wait_for("ready")
    send("体积是多少？")
    expect(q("#sketchUI")).to_contain_text("mm³")
    send("调整圆角")
    expect(q("#sketchUI button")).to_have_count(4)
    q("#sketchUI button").nth(2).click()
    expect(q("#buildRadius")).to_have_value("4")
    wait_for("ready")
    assert js('DrawingAgent.inspect().entities') == original['entities']
    q("#acceptPlan").click()
    updated = js("DrawingAgent.inspect().entities[5]")
    assert updated['x'] == original["entities"][5]["x"] + 2 and updated['a'] == 48
    q("#undo").click()
    assert js('DrawingAgent.inspect().entities') == original['entities']
    assert not errors, errors
    page.close()


if __name__ == "__main__":
    with sync_playwright() as pw, TemporaryDirectory() as tmp:
        browser = pw.chromium.launch(
            executable_path=shutil.which("chromium"), args=["--enable-unsafe-swiftshader"]
        )
        for name in ["Drawing-2D.html", "Drawing.html"]:
            check(browser, name, Path(tmp))
            print(name, "multi-step review passed")
        browser.close()
