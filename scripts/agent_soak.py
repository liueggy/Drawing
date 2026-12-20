"""Exercise 600 manual steps across 60 canceled lightweight previews."""
from pathlib import Path
import shutil
import time

from playwright.sync_api import sync_playwright
from memory import sample
from live_agent import start_page


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
    page = start_page(browser, Path("dist/Drawing-2D.html"))
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.locator("#agentBtn").click()
    print("rounds=0", sample(), flush=True)
    for count in range(10, 61, 10):
        page.evaluate("""async () => {
            for (let i=0; i<10; i++) {
                for (let j=0; j<10; j++) {
                    document.getElementById('nextStep').click()
                    await new Promise(requestAnimationFrame)
                }
                if (DrawingAgent.status().state!=='review') throw Error('preview failed')
                document.getElementById('cancelPlan').click()
                await new Promise(requestAnimationFrame)
            }
        }""")
        assert page.evaluate("DrawingAgent.inspect().revision") == 0
        assert not errors, errors
        print(f"rounds={count}", sample(), flush=True)
    time.sleep(10)
    print("idle", sample())
    browser.close()
