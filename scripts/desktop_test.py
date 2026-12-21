"""Test the real browser bridge against a loopback Chat Completions fixture."""

import asyncio
import json
import shutil
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from unittest.mock import patch

from desktop_agent import connect
from playwright.async_api import async_playwright, expect


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        assert self.path == '/v1/chat/completions'
        assert self.headers.get("Authorization") == "Bearer test-only"
        payload = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        assert payload['model'] == 'test'
        req = json.loads(payload['messages'][-1]['content'])
        if req['document'] == 'sketch':
            if req['text'] == '修正厚度':
                assert req['review']['state'] == 'mismatch' and req['entities'][5]['a'] == 48
                assert req['review']['expectedSize'] == [120, 70, 4]
                assert abs(req['measured']['size'][2] - 3) < 0.01
                assert req['measured']['counterbore']['count'] == 1
                assert req['measured']['counterbore']['floor'] == 2
                data = {'extrude': {**req['review']['extrude'], 'thickness': 4}}
            elif req['text'] == '校验结果':
                assert req['measured']['counterbore']['floor'] == 3
                assert req['measured']['chamfer'] == 0.5
                assert req['measured']['size'][2] > 3.99 and req['measured']['volume'] > 0
                data = {'ui': 'root = Facts("实测", ["已核对厚度"])'}
            else:
                index = req['selection']
                assert req['measured'] is None and index == 5
                step = {
                    'label': '调整窗口',
                    'command': {
                        'op': 'replace',
                        'index': index,
                        'entity': {**req['entities'][index], 'a': 48},
                    },
                }
                data = {
                    'plan': {'format': 'drawing.plan/1', 'title': '安装面板', 'steps': [step]},
                    'extrude': {'thickness': 3, 'radius': 3, 'chamfer': 0.5,
                                'counterbore': {'diameter': 8, 'depth': 1, 'index': 1}},
                    'expectedSize': [120, 70, 4],
                }
        elif req['document'] == 'model':
            assert req['tools']['format'] == 'drawing.model/1'
            assert req['selection'] is None
            data = {'model': {'format': 'drawing.model/1', 'title': '销轴',
                              'parts': [{'id': 'Pin', 'name': '销轴', 'color': '#adcafe',
                                         'features': [{'op': 'add', 'shape': 'cylinder',
                                                       'radius': 3, 'height': 24}]}],
                              'instances': [{'part': 'Pin'}]}}
        elif req['answerTo']:
            assert req['selection']['id'] == 'cover'
            assert req['text'] == '加 1 mm'
            data = {'patch': {'cover': req['model']['cover'] + 1}}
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
        await page.locator('#sketchTab').click()
        for text in ['窗口宽度改为 48 mm，再拉伸 4 mm', '修正厚度', '校验结果']:
            await page.locator('#sketchPrompt').fill(text)
            await page.locator('#askSketch').click()
            if text.startswith('窗口'):
                await expect(page.locator('#buildStatus')).to_have_text('尺寸不符', timeout=55000)
                await expect(page.locator('#acceptPlan')).to_be_disabled()
            elif text == '修正厚度':
                await expect(page.locator('#buildStatus')).to_have_text('校验通过', timeout=55000)
                assert not await page.evaluate("localStorage.getItem('drawing.sketch.v1')")
                await page.locator('#acceptPlan').click()
        await expect(page.locator('#sketchUI')).to_contain_text('已核对厚度')
        page = await browser.new_page()
        await connect(page, Path('dist/Drawing.html'), url, 'test')
        result = await page.evaluate('''async () => {
            await DrawingCAD.request('生成销轴')
            return DrawingCAD.inspect()
        }''')
        assert result['size'] == [6, 6, 24], result
        assert await page.evaluate("DrawingCAD.file('dxf').size > 500")
        await browser.close()


if __name__ == '__main__':
    with (
        ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server,
        patch.dict('os.environ', DRAWING_API_KEY='test-only'),
    ):
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            asyncio.run(check(server))
            print('Desktop bridge passed')
        finally:
            server.shutdown()
