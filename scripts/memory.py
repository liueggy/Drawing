"""Measure Linux Chromium tree PSS including the browser and software GPU."""
import argparse
import json
import shutil
import time
from pathlib import Path

import psutil
from playwright.sync_api import sync_playwright


def sample():
    total = 0
    for proc in psutil.Process().children(recursive=True):
        try:
            if "chrom" in proc.name().lower():
                total += proc.memory_full_info().pss
        except psutil.Error:
            pass
    return round(total / 1024**2, 1)


def edit(page, field, count, low, step):
    page.evaluate("""async ([id, count, low, step]) => {
        for (let i=0; i<count; i++) {
            const field = document.getElementById(id);
            field.value = low + (i+1)%2 * step;
            field.dispatchEvent(new Event('change'));
            await new Promise(requestAnimationFrame);
        }
        if (+document.getElementById(id).value !== low) throw Error("Edit failed");
    }""", [field, count, low, step])
    time.sleep(2)
    return sample()


def run(pw, mode, extended, agent):
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"),
                                 args=["--enable-unsafe-swiftshader"])
    page = browser.new_page(viewport={"width": 1380, "height": 870})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    html = Path("dist", "Drawing-2D.html" if mode == "2D" else "Drawing.html")
    time.sleep(1)
    blank = sample()
    page.route("**/*", lambda r: r.fulfill(path=html, content_type="text/html")
               if r.request.url == "http://localhost/" else r.abort())
    page.goto("http://localhost/")
    page.wait_for_function("document.getElementById('status').textContent==='就绪'")
    time.sleep(1.5)
    fresh = sample()
    report = dict(mode=mode, blank_mib=blank, ready_mib=fresh, delta_mib=round(fresh - blank, 1))
    if agent:
        page.locator("#agentBtn").click()
        page.locator("#speed").select_option("120")
        time.sleep(1)
        report["open_mib"] = sample()
        for n in range(1, 11):
            page.locator("#playPlan").click()
            page.wait_for_function("DrawingAgent.status().state==='review'")
            if n in (1, 5, 10):
                report[f"review{n}_mib"] = sample()
            page.locator("#cancelPlan").click()
        assert page.evaluate("DrawingAgent.inspect().revision") == 0
        time.sleep(10)
        report["idle_mib"] = sample()
    if not agent:
        page.locator("#decline").click()
    fields = [("", "p-width", 100, 10), ("sketch_", "e-a", 45, 1)]
    for prefix, field, low, step in ([] if agent else fields):
        if prefix:
            page.locator("#sketchTab").click()
            time.sleep(1)
            report["sketch_mib"] = sample()
        done = 0
        for n in ([20, 100, 200] if extended else [20]):
            report[f"{prefix}after{n}_mib"] = edit(page, field, n - done, low, step)
            done = n
        if extended:
            time.sleep(8)
            report[f"{prefix}idle_mib"] = sample()
    assert not errors, errors
    print(json.dumps(report), flush=True)
    browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--extended", action="store_true", help="200 edits per view and idle samples")
    parser.add_argument("--agent", action="store_true", help="measure ten preview/cancel cycles instead")
    args = parser.parse_args()
    with sync_playwright() as pw:
        for mode in ["2D", "3D"]:
            run(pw, mode, args.extended, args.agent)
