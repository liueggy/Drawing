"""Offline worker integration tests. Optional independent STEP/DXF verification."""
import json, subprocess, sys, tempfile, time, threading, resource
from http.server import BaseHTTPRequestHandler,HTTPServer
from pathlib import Path
root=Path(sys.argv[1] if len(sys.argv)>1 else 'dist/native').resolve()
def run(path,request,success=True):
    path.mkdir()
    t=time.monotonic()
    job=subprocess.run([root/'node','--max-old-space-size=160','--liftoff-only','--wasm-num-compilation-tasks=1',root/'worker.cjs'],cwd=path,input=json.dumps(request,ensure_ascii=False).encode(),timeout=150)
    print(path.name,job.returncode,round(time.monotonic()-t,2),'s',resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss,'KiB high water',flush=True)
    if not success:
        assert job.returncode and (path/'error').exists() and not (path/'model.step').exists()
        return
    assert job.returncode==0
    if (path/'card.json').exists():return json.loads((path/'card.json').read_text())
    for ext in ('step','stl','svg','dxf','drawingcad','json','report.json'):
        assert (path/('model.'+ext)).stat().st_size>100
    return json.loads((path/'model.drawingcad').read_text())
class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        payload=json.loads(self.rfile.read(int(self.headers['content-length'])))
        user=payload['messages'][1]['content']
        assert self.headers['Authorization']=='Bearer sentinel'
        if isinstance(user,list):
            assert user[1]['image_url']['url'].startswith('data:image/jpeg;base64,')
            value={'ui':'root = Ask("需要多厚？", ["5 mm", "8 mm"])'}
        else:
            assert json.loads(user)['selection']==0
            value={'action':{'type':'edit','part':'plate','feature':0,'values':{'size':[128,80,8]}}}
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps({'choices':[{'message':{'content':json.dumps(value)}}]}).encode())
with tempfile.TemporaryDirectory() as directory:
    d=Path(directory)
    sample=json.loads((root/'sample/model.drawingcad').read_text())
    plate=run(d/'plate',dict(project=sample,text='安装板 120×80×8，孔距 96×56，孔径 6.5，圆角 5'))
    plate['model']['spec']={'target':[120,80,8]}
    plate['template']=Path('examples/A4.dxf').read_text()
    local=run(d/'local',dict(project=plate,text='长度改为 126 mm'))
    report=json.loads((d/'local/model.report.json').read_text())
    assert report['size']==[126,80,8] and not report['assessment'][0]['ok']
    run(d/'bad',dict(project=sample,text='安装板 10×10×8，孔距 96×56，孔径 6.5，圆角 5'),False)
    with HTTPServer(('127.0.0.1',0),Handler) as server:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        req=dict(config=dict(url=f'http://127.0.0.1:{server.server_port}/api',model='mock',key='sentinel'),project=plate,selection=0,text='改长')
        assert run(d/'question',dict(req,image='data:image/jpeg;base64,/9j/'))['ask']
        result=run(d/'agent',req)
        assert result['model']['parts'][0]['features'][0]['size']==[128,80,8]
        assert result['model']['spec']['target']==plate['model']['spec']['target']
        server.shutdown()
    if '--verify' in sys.argv:
        for path in (root/'sample',d/'plate',d/'agent'):
            subprocess.run([sys.executable,'scripts/verify_cad.py',path],check=True)
