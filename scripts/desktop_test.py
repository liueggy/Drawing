"""Test the real browser bridge against a loopback Chat Completions fixture."""
import asyncio
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
from threading import Thread
from unittest.mock import patch
from playwright.async_api import async_playwright, expect
from desktop_agent import connect


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        assert self.path == '/v1/chat/completions'
        assert self.headers.get("Authorization") == "Bearer test-only"
        payload = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        assert payload['model'] == 'test'
        req = json.loads(payload['messages'][-1]['content'])
        assert req['selection']['id'] == 'cover'
        if req['answerTo']:
            assert req['text'] == '加 1 mm'
            data = {'patch': {'cover': req['model']['cover']+1}}
        else:
            data = {'ui': 'root = Ask("加厚多少？", ["加 1 mm", "加 2 mm"])'}
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps({'choices': [{'message': {'content': json.dumps(data)}}]}).encode())


async def check(server):
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(executable_path=shutil.which('chromium'))
        page = await browser.new_page()
        page.set_default_timeout(6000)
        url = f'http://127.0.0.1:{server.server_port}/v1/chat/completions'
        await connect(page, Path('dist/Drawing-2D.html'), url, 'test')
        await page.locator('#prompt').fill('请加厚')
        await page.locator('#sendPrompt').click()
        await page.locator('#assemblyUI button').first.click()
        await expect(page.locator('#p-cover')).to_have_value('3')
        assert not await page.evaluate("localStorage.getItem('drawing-sensor-v1')")
        await browser.close()


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server, patch.dict('os.environ', DRAWING_API_KEY='test-only'):
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            asyncio.run(check(server))
            print('Desktop bridge passed')
        finally:
            server.shutdown()
