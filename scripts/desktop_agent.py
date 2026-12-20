"""Launch Drawing with an explicitly configured Chat Completions provider."""
import argparse
import asyncio
import json
import os
from pathlib import Path
import shutil
import urllib.error
import urllib.parse
import urllib.request

from playwright.async_api import async_playwright

SYSTEM = """你是 Drawing 桌面设计助手。用户在右侧画布点选对象，在左侧描述修改。
每次只输出一个 JSON 对象，可选 reply 简短中文说明，必须且只能带 ui、patch、plan、extrude 之一。
不确定时用 OpenUI 追问。ui 字符串只允许一个组件，例如
root = Ask("需要多厚？", ["2 mm", "3 mm", "4 mm"])
root = Facts("检查结果", ["描述一", "描述二"])
只用双引号 JSON 字面量，1 至 6 项，每个字符串最多 140 字。answerTo 包含之前的追问，text 是用户输入或点选的答案。
model 或 entities 是本次真实状态。history 仅为最近六轮请求与回复摘要，之前的提案可能已被放弃。所有修改均需用户审核，不要声称已保存、导出或完成工程验证。
assembly 的修改用 patch，表示改变字段的绝对毫米值。selection.id 为 cover 上盖、base 底板或 pcb 固定 1.6。
允许 width 80–160, depth 54–100, radius 1–10, inset 6–10, hole 2–5, cover 1–6, base 1–8, gap 8–24。除厚度外均为三层共用参数。
sketch 可返回 extrude 或 plan。用户要求拉伸整张草图时可返回 {"extrude":{"thickness":3,"radius":0}}，厚度 0.1 到 1000 mm，外圆角默认 0。拉伸作用于全部轮廓和开孔，包括隐藏层，不支持局部拉伸。编辑图元时返回 plan。selection 为选中图元的零基下标，-1 表示未选中。
plan 示例 {"format":"drawing.plan/1","title":"修改圆","steps":[{"label":"改半径","command":{"op":"replace","index":1,"entity":{"kind":"circle","layer":1,"x":2,"y":3,"a":5,"b":0}}}]}。
command 可为 add 带 entity，replace 带 index 和 entity，remove 带 index。不要清空草图。
entity 每个字段必填。直线 line 的 x,y,a,b 是起点和终点。rect 为左下角和宽高。circle 为圆心、半径和 0。Y 向上。
layer 0 外框，1 孔，2 辅助线。blocked 是不可编辑图层位掩码。保持无关图元和属性不变。
两个文档都可返回 ui。无法支持时用 Facts 解释限制。不要输出脚本、HTML、Markdown 或额外文字。"""


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def completion(url, model, context):
    data = json.dumps(dict(model=model, messages=[
        dict(role="system", content=SYSTEM),
        dict(role="user", content=json.dumps(context, ensure_ascii=False)),
    ]), ensure_ascii=False).encode()
    headers = {"Content-Type": "application/json"}
    key = os.environ.get("DRAWING_API_KEY")
    if key:
        headers["Authorization"] = "Bearer " + key
    req = urllib.request.Request(url, data=data, headers=headers)
    with urllib.request.build_opener(NoRedirect).open(req, timeout=50) as response:
        raw = response.read(1048577)
    if len(raw) > 1048576:
        raise ValueError("Response too large")
    obj = json.loads(json.loads(raw)["choices"][0]["message"]["content"])
    allowed = "patch" if context["document"] == "assembly" else "plan"
    actions = [{"ui"}, {allowed}]
    if allowed == "plan":
        actions.append({"extrude"})
    if not isinstance(obj, dict) or set(obj) - {"reply"} not in actions:
        raise ValueError("Invalid agent response")
    if allowed == "plan" and "plan" in obj:
        if any(s["command"]["op"] not in ("add", "remove", "replace") for s in obj["plan"]["steps"]):
            raise ValueError("Unsupported operation")
    return obj


async def connect(page, html, url, model):
    """Bind the trusted page only. Keep credentials outside the browser."""
    origin = "http://localhost/"
    slots = asyncio.Semaphore(2)

    async def generate(source, context):
        if source["frame"] != page.main_frame or page.url != origin:
            return {"error": "页面无效"}
        try:
            async with slots:
                return {"result": await asyncio.to_thread(completion, url, model, context)}
        except urllib.error.HTTPError as exc:
            return {"error": f"模型接口返回 HTTP {exc.code}，请检查地址、模型和鉴权。"}
        except OSError:
            return {"error": "无法连接模型服务或请求超时。"}
        except (KeyError, IndexError, TypeError, ValueError):
            return {"error": "模型返回格式无效，请换一种描述重试。"}

    async def serve(route):
        if route.request.url == origin:
            return await route.fulfill(path=html, content_type="text/html")
        kernel = html.with_name("Drawing-OCCT.js")
        if route.request.url == origin + kernel.name and kernel.is_file():
            return await route.fulfill(path=kernel, content_type="text/javascript")
        await route.abort()

    await page.route("**/*", serve)
    await page.expose_binding("drawingHost", generate)
    await page.add_init_script("""window.addEventListener('drawing:ready',()=>{
        window.DrawingWorkspace.connect(async req=>{
            const answer=await window.drawingHost(req)
            if(answer.error)throw Error(answer.error)
            return answer.result
        })
    })""")
    await page.goto(origin)
    await page.wait_for_function("document.getElementById('sourceTag').textContent==='外部'")


async def save_download(download):
    ext = Path(download.suggested_filename).suffix
    if ext not in (".drawing", ".dxf", ".json", ".stl", ".step"):
        return
    source = await download.path()
    for i in range(1, 10001):
        dest = Path.cwd() / f"Drawing-{i}{ext}"
        try:
            with dest.open("xb") as out, source.open("rb") as inp:
                shutil.copyfileobj(inp, out)
        except FileExistsError:
            continue
        print(f"Saved {dest}")
        return


async def main():
    root = Path(__file__).resolve().parents[1]
    folder = root / "dist" if (root / "dist").is_dir() else root
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", required=True, help="Full Chat Completions URL")
    parser.add_argument("--model", required=True)
    parser.add_argument("--lite", action="store_true")
    args = parser.parse_args()
    endpoint = urllib.parse.urlparse(args.url)
    local = endpoint.scheme == "http" and endpoint.hostname in ("localhost", "127.0.0.1", "::1")
    if not endpoint.hostname or endpoint.username or (not local and endpoint.scheme != "https"):
        parser.error("Use HTTPS or a local HTTP endpoint without embedded credentials")
    html = folder / ("Drawing-2D.html" if args.lite else "Drawing.html")
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=False, executable_path=shutil.which("chromium"))
        page = await browser.new_page(no_viewport=True)
        page.on("download", save_download)
        await connect(page, html, args.url, args.model)
        print("已连接桌面适配器。发送时会向指定接口提供当前文档数据和要求。退出前请保存文件。", flush=True)
        await page.wait_for_event("close", timeout=0)
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
