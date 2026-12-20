"""Real pointer interactions and DXF interoperability for both offline builds."""
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

cli = Path("target/release") / ("drawing.exe" if sys.platform == "win32" else "drawing")


def download(page, button, path):
    with page.expect_download() as d:
        page.locator(button).click()
    d.value.save_as(path)


def check(page, tmp):
    page.set_default_timeout(5000)
    q = page.locator
    expect(q("#status")).to_have_text("就绪")
    q("#sketchTab").click()
    q("#exitAgent").click()
    rows = q("#objects .objectRow")
    expect(rows).to_have_count(14)
    download(page, "#export", tmp / "panel.dxf")
    subprocess.run([cli, "sketch", "examples/panel.drawing", tmp / "native.dxf"], check=True)
    assert (tmp / "native.dxf").read_bytes() == (tmp / "panel.dxf").read_bytes()
    def pull(grip, dx, dy):
        handle=q('[data-grip="'+grip+'"]')
        # The SVG handles are rebuilt on the next animation frame after a key edit.
        page.evaluate("() => new Promise(requestAnimationFrame)")
        expect(handle).to_be_visible()
        rect=handle.evaluate('node => node.getBoundingClientRect().toJSON()')
        x,y=rect['x']+rect['width']/2,rect['y']+rect['height']/2
        page.mouse.move(x,y)
        page.mouse.down()
        page.mouse.move(x+dx,y+dy,steps=4)
        page.mouse.up()

    rows.nth(5).click()
    pull("2",50,0)
    assert float(q("#e-a").input_value())>45
    expect(q("#e-x")).to_have_value("-39")
    page.keyboard.press("ArrowRight")
    expect(q("#e-x")).to_have_value("-37")
    pull("move",45,0)
    assert float(q("#e-x").input_value())>-37
    rows.nth(6).click()
    pull("1",40,0)
    assert float(q("#e-a").input_value())>10
    expect(q("#e-x")).to_have_value("28")
    rows.nth(12).click()
    pull("0",30,0)
    assert float(q("#e-x").input_value())>-65
    expect(q("#e-a")).to_have_value("65")
    q("#blank").click()
    expect(rows).to_have_count(0)
    surface = q("#sketch")
    box = surface.bounding_box()
    cx = box["x"] + box["width"]/2
    cy = box["y"] + box["height"]/2
    page.keyboard.press("r")
    page.mouse.move(cx, cy)
    page.mouse.down()
    page.mouse.move(cx+145, cy-83, steps=5)
    page.mouse.up()
    expect(rows).to_have_count(1)
    width = float(q("#e-a").input_value())
    assert width > 0 and width % 2 == 0
    q("#e-a").fill("15.5")
    q("#e-a").press("Enter")
    q("#e-b").fill("8")
    q("#e-b").press("Enter")
    q("#e-b").fill("-1")
    q("#e-b").press("Enter")
    expect(q("#e-b")).to_have_value("8")
    page.keyboard.press("c")
    page.mouse.click(cx-110, cy+90)
    page.mouse.click(cx-45, cy+90)
    expect(rows).to_have_count(2)
    q("#entityLayer").select_option(index=1)
    page.keyboard.press("Escape")
    page.locator("#tools [data-tool=line]").click()
    page.mouse.click(cx-120,cy-60)
    page.keyboard.down("Shift")
    page.mouse.click(cx+90,cy-25)
    page.keyboard.up("Shift")
    expect(rows).to_have_count(3)
    assert q("#e-y").input_value() == q("#e-b").input_value()
    page.keyboard.press("v")
    q("#duplicate").click()
    expect(rows).to_have_count(4)
    page.keyboard.press("Delete")
    expect(rows).to_have_count(3)
    page.keyboard.press("Control+z")
    expect(rows).to_have_count(4)
    page.keyboard.press("Control+Shift+z")
    expect(rows).to_have_count(3)
    rows.nth(1).click()
    q('[title="锁定开孔"]').click()
    expect(q("#remove")).to_be_disabled()
    expect(q("#e-a")).to_be_disabled()
    q('[title="隐藏开孔"]').click()
    download(page, "#export", tmp/"visible.dxf")
    assert b"CIRCLE" not in (tmp/"visible.dxf").read_bytes()
    q('[title="显示开孔"]').click()
    q('[title="解锁开孔"]').click()
    q("#snapGrid").uncheck()
    q("#snapPoints").uncheck()
    expect(q("#snap")).to_have_attribute("aria-pressed", "false")
    download(page, "#save", tmp/"design.drawing")
    design=json.loads((tmp/"design.drawing").read_text())
    assert design["entities"][0]["a"] == 15.5
    assert design["entities"][1]["layer"] == 1
    download(page, "#export", tmp/"edited.dxf")
    subprocess.run([cli,"sketch",tmp/"design.drawing",tmp/"cli.dxf"],check=True)
    assert (tmp/"cli.dxf").read_bytes()==(tmp/"edited.dxf").read_bytes()
    q("#blank").click()
    q("#draft").click()
    q("#file").set_input_files(tmp/"design.drawing")
    expect(rows).to_have_count(3)
    bad=tmp/"bad.drawing"
    design["entities"][0]["kind"]="<script>"
    bad.write_text(json.dumps(design))
    q("#file").set_input_files(bad)
    expect(q("#toast")).to_contain_text("无法打开")
    expect(rows).to_have_count(3)
    page.reload()
    expect(q("#status")).to_have_text("就绪")
    q("#sketchTab").click()
    q("#exitAgent").click()
    expect(rows).to_have_count(3)
    for w,h in [(1024,768),(1280,720),(1440,900)]:
        page.set_viewport_size({"width":w,"height":h})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        if w==1024:
            q("#attrBtn").click()
            expect(q("#right")).to_be_visible()
            q("#closeAttr").click()
            q("#treeBtn").click()
            rows.first.click()
            expect(q("#left")).not_to_be_visible()
    q("#draft").click()
    expect(q("#sheet")).to_be_visible()


with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=shutil.which("chromium"),args=["--enable-unsafe-swiftshader"])
    for file in ["Drawing-2D.html","Drawing.html"]:
        tab=browser.new_page(viewport={"width":1360,"height":840})
        errors=[]
        tab.on("pageerror", lambda e: errors.append(str(e)))
        tab.route("**/*",lambda route: route.fulfill(path="dist/"+file,content_type="text/html") if route.request.url=="http://localhost/" else route.abort())
        tab.goto("http://localhost/")
        with tempfile.TemporaryDirectory() as d:
            check(tab,Path(d))
        assert not errors,errors
        print(file,"sketch tests passed")
        tab.close()
    browser.close()
