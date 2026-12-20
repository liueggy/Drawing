"""Approximate Linux PSS for a new Chromium tree; includes browser and software GPU."""
import json
import shutil
import time
from pathlib import Path
import psutil
from playwright.sync_api import sync_playwright

def sample():
    total=0
    for proc in psutil.Process().children(recursive=True):
        try:
            if "chrom" in proc.name().lower():
                total+=proc.memory_full_info().pss
        except psutil.Error:
            pass
    return round(total/1024**2,1)

with sync_playwright() as pw:
    for mode in ['2D','3D']:
        browser=pw.chromium.launch(executable_path=shutil.which('chromium'),args=['--enable-unsafe-swiftshader'])
        t=browser.new_page(viewport={'width':1380,'height':870})
        t.route('**/*',lambda r:r.fulfill(path=('dist/Drawing-2D.html' if mode=='2D' else 'dist/Drawing.html'),content_type='text/html') if r.request.url.startswith('http://localhost/') else r.abort())
        time.sleep(1)
        blank=sample()
        t.goto('http://localhost/')
        t.wait_for_function("document.getElementById('status').textContent==='就绪'")
        time.sleep(1.5)
        fresh=sample()
        t.evaluate("""async()=>{for(let i=0;i<20;i++){
          const f=document.getElementById('p-width'); f.value=100+(i+1)%2*10;
          f.dispatchEvent(new Event('change'));
          await new Promise(requestAnimationFrame);
        }}""")
        time.sleep(2)
        end=sample()
        print(json.dumps(dict(mode=mode or '3d',blank_mib=blank,ready_mib=fresh,after20_mib=end,delta_mib=round(fresh-blank,1))),flush=True)
        browser.close()
