"""Measure Linux Chromium tree PSS while creating and discarding mount proposals."""

import json
import shutil
import sys
import time
from pathlib import Path

from live_agent import start_page
from memory import sample
from playwright.sync_api import sync_playwright


def measure(pw, name):
    browser = pw.chromium.launch(
        executable_path=shutil.which("chromium"), args=["--enable-unsafe-swiftshader"]
    )
    try:
        page = start_page(browser, Path("dist") / name)
        q = page.locator
        q("#sketchTab").click()
        q("#speed").select_option("120")
        page.wait_for_timeout(1500)
        report = {"build": name, "initial": sample(), "runs": []}
        for _ in range(6):
            q("#exampleMount").click()
            start = time.monotonic()
            q("#askSketch").click()
            samples = []
            while time.monotonic() - start < 60:
                samples.append(sample())
                status = page.evaluate("DrawingAgent.status()")
                if status["state"] == "review":
                    break
                assert status["state"] in ("playing", "checking"), status
                page.wait_for_timeout(150)
            else:
                raise TimeoutError("No review after 60s")
            assert status["build"] == "ready"
            if name == "Drawing.html":
                q("#proposalMesh canvas").wait_for(state="visible")
            elapsed = round(time.monotonic() - start, 2)
            page.wait_for_timeout(1000)
            ready = sample()
            q("#cancelPlan").click()
            assert "预览副本" not in q("#hint").text_content()
            page.wait_for_timeout(5000)
            report["runs"].append(
                {
                    "seconds": elapsed,
                    "sampled_max": max(samples + [ready]),
                    "ready": ready,
                    "cancelled": sample(),
                }
            )
            print(name, len(report["runs"]), report["runs"][-1], flush=True, file=sys.stderr)
        print(json.dumps(report), flush=True)
    finally:
        browser.close()


if __name__ == "__main__":
    with sync_playwright() as playwright:
        for html in ("Drawing-2D.html", "Drawing.html"):
            measure(playwright, html)
