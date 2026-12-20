"""Sample full Chromium process-tree PSS on Linux during two OCCT jobs."""
import json
import shutil
import time
from pathlib import Path

from playwright.sync_api import sync_playwright
from live_agent import start_page
from memory import sample


def measure(pw, name):
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"),
                                 args=["--enable-unsafe-swiftshader"])
    page = start_page(browser, Path("dist") / name)
    q = page.locator
    q("#sketchTab").click()
    q("#solidOpen").click()
    q("#solidDepth").fill("5")
    q("#solidRadius").fill("6")
    page.wait_for_timeout(1500)
    report = dict(build=name, initial=sample(), runs=[])
    for i in range(2):
        if i:
            q("#solidOpen").click()
        start = time.monotonic()
        q("#solidRun").click()
        samples = []
        while q("#solidStop").is_visible():
            samples.append(sample())
            page.wait_for_timeout(120)
        elapsed = round(time.monotonic()-start, 2)
        assert not q("#solidStatus").text_content()
        assert q("#solidMetrics").text_content() == "120 × 70 × 5 mm"
        page.wait_for_timeout(1000)
        ready = sample()
        q("#solidClose").click()
        page.wait_for_timeout(5000)
        report["runs"].append(dict(seconds=elapsed, sampled_max=max(samples+[ready]),
                                   ready=ready, closed=sample()))
    browser.close()
    print(json.dumps(report), flush=True)


with sync_playwright() as playwright:
    for html in ("Drawing-2D.html", "Drawing.html"):
        measure(playwright, html)
