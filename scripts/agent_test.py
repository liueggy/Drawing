"""Exercise preview transactions, interleaved views, burst input and native parity."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

from playwright.sync_api import sync_playwright, expect, Error
from live_agent import start_page, feed

sample = json.loads(Path("examples/mount.json").read_bytes())
cli = Path("target/release/drawing")


def check(page, tmp):
    q = page.locator
    js = page.evaluate
    page.set_default_timeout(6000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    state = lambda: js("DrawingAgent.status()")
    original = js("DrawingAgent.inspect()")
    assert len(original["entities"]) == 14
    js("window.framesSeen=[];window.addEventListener('drawing:agent',e=>framesSeen.push(e.detail.step))")
    q("#decline").click()
    q("#agentBtn").click()
    q("#nextStep").click()
    expect(q("#objects button")).to_have_count(0)
    expect(q("#sketch [data-next]")).to_have_count(1)
    q("#nextStep").click()
    assert state()["state"] == "paused" and state()["step"] == 2
    expect(q("#objects button")).to_have_count(1)
    expect(q("#save")).to_be_disabled()
    expect(q("#export")).to_be_disabled()
    for key in ["Delete", "Control+z", "Control+d", "r"]:
        page.keyboard.press(key)
    assert js("DrawingAgent.inspect()") == original
    assert js("localStorage.getItem('drawing.sketch.v1')") is None
    q("#playPlan").click()
    q("#draft").click()
    expect(q("#agentPane")).to_be_hidden()
    assert state()["state"] == "paused"
    expect(q("#save")).to_be_enabled()
    q("#sketchTab").click()
    q("#cancelPlan").click()
    expect(q("#objects button")).to_have_count(14)
    expect(q("#undo")).to_be_disabled()
    assert js("DrawingAgent.inspect()") == original

    q("#treeBtn").click()
    # A protected source layer rejects the whole job. Invalid imports cannot run.
    q('[title="锁定开孔"]').click()
    q("#playPlan").click()
    expect(q("#planHint")).to_contain_text("锁定")
    q('[title="解锁开孔"]').click()
    bad = tmp/"invalid.json"
    malformed = json.loads(json.dumps(sample))
    malformed["steps"][-1]["command"]["index"] = 999
    bad.write_text(json.dumps(malformed))
    q("#planFile").set_input_files(bad)
    expect(q("#planHint")).to_contain_text("第 10 步")
    expect(q("#playPlan")).to_be_disabled()
    assert state()["state"] == "idle"
    q("#planFile").set_input_files("examples/mount.json")
    expect(q("#playPlan")).to_be_enabled()
    q("#speed").select_option("120")
    q("#playPlan").click()
    page.wait_for_function("DrawingAgent.status().state==='review'")
    expect(q("#objects button")).to_have_count(6)
    assert js("DrawingAgent.inspect()") == original
    q("#timeline button").nth(7).click()
    assert state()["step"]==8 and state()["state"]=="paused"
    expect(q("#objects button")).to_have_count(7)
    expect(q("#sketch text")).to_contain_text("40 × 22")
    q("#seekPlan").press("ArrowRight")
    expect(q("#sketch text")).to_contain_text("44 × 22")
    q("#seekPlan").press("Home")
    expect(q("#objects button")).to_have_count(14)
    q("#seekPlan").press("End")
    expect(q("#objects button")).to_have_count(6)
    assert state()["state"]=="review"
    assert js("DrawingAgent.inspect()") == original
    for width in [1024, 1170, 1280, 1380]:
        page.set_viewport_size({"width":width,"height":760})
        assert js("document.documentElement.scrollWidth<=innerWidth")
        expect(q("#acceptPlan")).to_be_in_viewport()
    q("#acceptPlan").click()
    changed = js("DrawingAgent.inspect()")
    assert changed["revision"] == 1 and len(changed["entities"]) == 6
    assert json.loads(js("localStorage.getItem('drawing.sketch.v1')"))["entities"] == changed["entities"]
    native = tmp/"native.drawing"
    subprocess.run([cli, "apply", "examples/panel.drawing", "examples/mount.json", native], check=True)
    assert json.loads(native.read_bytes())["entities"] == changed["entities"]
    assert subprocess.run([cli, "apply", "-", "examples/mount.json", native], capture_output=True).returncode
    assert subprocess.run([cli, "apply", "-", bad, tmp/"bad.drawing"], capture_output=True).returncode
    assert not (tmp/"bad.drawing").exists()
    q("#undo").click()
    assert js("DrawingAgent.inspect().entities") == original["entities"]
    q("#redo").click()
    assert js("DrawingAgent.inspect().entities") == changed["entities"]
    try:
        js("plan=>DrawingAgent.run(plan,0)",sample)
        raise AssertionError("stale revision accepted")
    except Error as e:
        assert "重新读取" in str(e)

    # The exact same bridge used by external producers. Fast input must be paced.
    js("window.framesSeen=[]")
    reports = []
    feed(page, "实时任务", sample["steps"], reports.append)
    assert len(reports)==11
    page.wait_for_function("DrawingAgent.status().state==='review'")
    assert set(range(1,11)) <= set(js("framesSeen"))
    q("#cancelPlan").click()
    assert js("DrawingAgent.inspect().revision")==3
    js("window.port=DrawingAgent.connect('实时输入',3)")
    q("#pausePlan").click()
    js("step=>port.send(step)",sample["steps"][0])
    js("step=>port.send(step)",sample["steps"][1])
    assert state()["step"]==0
    q("#nextStep").click()
    js("port.finish()")
    q("#nextStep").click()
    assert state()["state"]=="review"
    q("#cancelPlan").click()
    try:
        js("step=>port.send(step)",sample["steps"][1])
        raise AssertionError("closed stream accepted another step")
    except Error as e:
        assert "已关闭" in str(e)
    assert state()["state"]=="idle"
    js("plan=>DrawingAgent.run(plan,3)",sample)
    page.reload()
    page.wait_for_function("!!window.DrawingAgent")
    assert js("DrawingAgent.inspect().entities")==changed["entities"]
    assert not errors, errors


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"),
                                 args=["--enable-unsafe-swiftshader"])
    for name in ["Drawing-2D.html","Drawing.html"]:
        page = start_page(browser, Path("dist")/name)
        with tempfile.TemporaryDirectory() as tmp:
            check(page,Path(tmp))
        print(name, "Agent tests passed")
        page.close()
    browser.close()
