"""Bridge a local JSON Lines producer to an isolated Drawing preview in Chromium."""
import argparse
import json
from pathlib import Path
import shutil
import sys

from playwright.sync_api import sync_playwright, Error


def start_page(browser, html):
    page = browser.new_page(viewport={"width": 1360, "height": 860})
    def serve(route):
        if route.request.url == "http://localhost/":
            return route.fulfill(path=html, content_type="text/html")
        kernel = Path(html).with_name("Drawing-OCCT.js")
        if route.request.url == "http://localhost/Drawing-OCCT.js" and kernel.is_file():
            return route.fulfill(path=kernel, content_type="text/javascript")
        route.abort()
    page.route("**/*", serve)
    page.goto("http://localhost/")
    page.wait_for_function("!!window.DrawingAgent")
    return page


def feed(page, title, steps, report):
    """Only pass JSON data across the bridge. Never execute a supplied script."""
    stream = page.evaluate_handle("""title => DrawingAgent.connect(
        title, DrawingAgent.inspect().revision)""", title)
    try:
        for step in steps:
            report(stream.evaluate("(stream, step) => stream.send(step)", step))
        report(stream.evaluate("stream => stream.finish()"))
    finally:
        stream.dispose()


def read_lines(source):
    size = 0
    while line := source.readline(524289):
        size += len(line)
        if size > 524288:
            raise ValueError("JSON Lines stream exceeds 512 KiB")
        if line.strip():
            yield json.loads(line)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    root = Path(__file__).resolve().parents[1]
    folder = root/"dist" if (root/"dist").is_dir() else root
    parser.add_argument("--html", type=Path, default=folder/"Drawing-2D.html")
    parser.add_argument("--plan", type=Path, help="Send steps from a plan instead of stdin")
    parser.add_argument("--title", default="本地 Agent")
    args = parser.parse_args()
    if args.plan:
        if args.plan.stat().st_size > 524288:
            parser.error("Plan exceeds 512 KiB")
        plan = json.loads(args.plan.read_bytes())
        if plan["format"] != "drawing.plan/1":
            parser.error("Unknown plan format")
        steps, title = plan["steps"], plan["title"]
    else:
        steps, title = read_lines(sys.stdin.buffer), args.title

    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=False, executable_path=shutil.which("chromium"))
        page = start_page(browser, args.html)
        # A new isolated profile does not retain downloads or local storage on exit.
        # Save requested downloads to new numbered files in the working directory.
        page.on("download", lambda d: persist(d))
        failed = False
        try:
            feed(page, title, steps, lambda state: print(json.dumps(state), flush=True))
        except (ValueError, Error) as exc:
            print(str(exc), file=sys.stderr)
            failed = True
        try:
            if not page.is_closed():
                page.wait_for_event("close", timeout=0)
        except Error:
            if not page.is_closed():
                raise
        browser.close()
        return int(failed)


def persist(download):
    # Reserve a new file before writing. A repeated download must not replace a design.
    ext = Path(download.suggested_filename).suffix
    if ext not in (".drawing", ".dxf", ".json", ".stl", ".step"):
        return
    source = download.path()
    for i in range(1, 10001):
        dest = Path.cwd()/f"Drawing-{i}{ext}"
        try:
            with dest.open("xb") as out, source.open("rb") as inp:
                shutil.copyfileobj(inp, out)
        except FileExistsError:
            continue
        print(f"Saved {dest}", file=sys.stderr)
        return
    raise FileExistsError("Too many Drawing downloads")


if __name__ == "__main__":
    sys.exit(main())
