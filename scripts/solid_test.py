"""Browser integration test for the optional Open CASCADE worker."""
from pathlib import Path
import shutil
import struct
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright
from live_agent import start_page


def check(browser, name):
    page = start_page(browser, Path("dist") / name)
    page.set_default_timeout(30000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    q = page.locator
    assert not page.evaluate("performance.getEntriesByType('resource').some(x=>x.name.includes('Drawing-OCCT'))")
    q("#agentBtn").click()
    q("#speed").select_option("120")
    q("#playPlan").click()
    expect(q("#solidOpen")).to_be_disabled()
    q("#acceptPlan").click()
    q("#solidOpen").click()
    q("#solidDepth").fill("0")
    q("#solidRun").click()
    expect(q("#solidStop")).to_be_hidden()
    q("#solidDepth").fill("3")
    q("#solidRun").click()
    q("#solidStop").click()
    expect(q("#solidStatus")).to_contain_text("取消")
    q("#solidClose").click()
    q("#sketchPrompt").fill("拉伸")
    q("#sketchPrompt").press("Enter")
    q("#sketchUI button").first.click()
    expect(q("#solidDialog")).to_be_visible()
    q("#solidClose").click()
    # Edit the source before the task finishes. Downloads must still use its snapshot.
    q("#treeBtn").click()
    q("#objects button").first.click()
    if not q("#e-a").is_visible():
        q("#attrBtn").click()
    q("#e-a").fill("105")
    q("#e-a").press("Enter")
    q("#tasks").click()
    q(".job button").first.click()
    expect(q("#solidMetrics")).to_have_text("100 × 60 × 3 mm", timeout=45000)
    expect(q("#solidVolume")).to_contain_text("14999.49")
    expect(q("#solidWarning")).to_contain_text("上次结果")
    if name == "Drawing.html":
        expect(q("#solidView canvas")).to_be_visible()
        q("#solidFit").click()
    else:
        expect(q("#solidView")).to_be_hidden()
    with TemporaryDirectory() as temp:
        for kind in ["step", "stl"]:
            with page.expect_download() as d:
                q("#solid-" + kind).click()
            path = Path(temp) / ("part." + kind)
            d.value.save_as(path)
            data = path.read_bytes()
            if kind == "step":
                assert b"MANIFOLD_SOLID_BREP" in data and b"CYLINDRICAL_SURFACE" in data
            else:
                assert len(data) == 84 + struct.unpack_from("<I", data, 80)[0] * 50
    q("#solidRadius").fill("70")
    q("#solidRun").click()
    expect(q("#solidStatus")).to_contain_text("圆角", timeout=30000)
    expect(q("#solidMetrics")).to_have_text("100 × 60 × 3 mm")
    q("#solidRadius").fill("4")
    q("#solidRun").click()
    expect(q("#solidMetrics")).to_have_text("105 × 60 × 3 mm", timeout=45000)
    for w, h in [(1024, 720), (1280, 800), (1360, 860)]:
        page.set_viewport_size({"width": w, "height": h})
        q("#solidDialog").evaluate("el => el.scrollTop = el.scrollHeight")
        assert q("#solidDialog").evaluate("el => el.scrollWidth <= el.clientWidth")
        expect(q("#solid-step")).to_be_in_viewport()
    q("#solidClose").click()
    q("#sketchPrompt").fill("拉伸 5 mm，圆角 2 mm")
    q("#sketchPrompt").press("Enter")
    expect(q("#solidDepth")).to_have_value("5")
    expect(q("#solidRadius")).to_have_value("2")
    expect(q("#solidStatus")).to_contain_text("重新生成")
    expect(q("#solidMetrics")).to_have_text("105 × 60 × 3 mm")
    q("#solidClose").click()
    expect(q("#solidView canvas")).to_have_count(0)
    page.route("**/Drawing-OCCT.js", lambda route: route.abort())
    q("#solidOpen").click()
    q("#solidRun").click()
    expect(q("#solidStatus")).to_contain_text("未找到内核")
    expect(q("#solid-step")).to_be_enabled()
    assert not errors, errors
    page.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which("chromium"),
                                     args=["--enable-unsafe-swiftshader"])
        for name in ["Drawing-2D.html", "Drawing.html"]:
            check(browser, name)
            print(name, "solid tests passed")
        browser.close()
