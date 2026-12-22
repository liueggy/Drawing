"""Credential-free loopback acceptance check for the actual packaged CAD worker and GPUI CLI."""
import base64, json, os, subprocess, sys, tempfile, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
# The real checker fixture is generated with standard library PNG encoding so CRC and sizes are valid.
import struct,zlib
def valid_png():
    def chunk(t, data):return struct.pack(">I",len(data))+t+data+struct.pack(">I",zlib.crc32(t+data)&0xffffffff)
    rows=b"".join(b"\x00"+b"\xc8\xd8\xf0"*120 for _ in range(80))
    return b"\x89PNG\r\n\x1a\n"+chunk(b'IHDR',struct.pack('>IIBBBBB',120,80,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(rows))+chunk(b'IEND',b'')
MODEL={"format":"drawing.model/1","title":"视觉参考板","parts":[{"id":"Plate","name":"安装板","color":"#627fb3","features":[{"op":"add","shape":"box","size":[100,60,8],"radius":4},{"op":"cut","shape":"cylinder","radius":3,"height":10,"at":[-35,0,-1]},{"op":"cut","shape":"cylinder","radius":3,"height":10,"at":[35,0,-1]}]}],"instances":[{"part":"Plate"}]}
class Handler(BaseHTTPRequestHandler):
    calls=[]
    def log_message(self,*args): pass
    def answer(self,status,body=None,headers=None):
        self.send_response(status)
        for k,v in (headers or {}).items(): self.send_header(k,v)
        self.end_headers()
        if body is not None:self.wfile.write(json.dumps(body,ensure_ascii=False).encode())
    def do_GET(self):
        Handler.calls.append(("GET",self.path))
        if self.headers.get("Authorization")!="Bearer sentinel":return self.answer(401,{"error":"DO NOT ECHO CREDENTIALS"})
        if self.path=="/redirect/models":return self.answer(302,headers={"Location":"/trap"})
        if self.path!="/v1/models":return self.answer(404)
        self.answer(200,{"data":[{"id":"vision-mock"},{"id":"text-mock"},{"id":"vision-mock"}]})
    def do_POST(self):
        Handler.calls.append(("POST",self.path))
        if self.path!="/v1/chat/completions" or self.headers.get("Authorization")!="Bearer sentinel":return self.answer(401)
        body=json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        assert body["model"]=="vision-mock"
        user=body["messages"][1]["content"]
        assert isinstance(user,list) and user[1]["type"]=="image_url"
        data=user[1]["image_url"]["url"]
        assert data.startswith(("data:image/png;base64,iVBORw0KGgo","data:image/jpeg;base64,/9j/"))
        assert body["messages"][0]["content"].find("referenceInstruction")>=0
        ctx=json.loads(user[0]["text"])
        assert ctx.get("referenceInstruction")=="根据参考图新建安装板"
        if not ctx.get("answerTo"):
            reply={"ui":'root = Ask("板厚是多少？", ["8 mm", "10 mm"])'}
        else:
            reply={"model":MODEL,"reply":"按明确给出的板厚建模，两个孔为 6 mm。"}
        self.answer(200,{"choices":[{"message":{"content":json.dumps(reply,ensure_ascii=False)}}]})
def run_worker(runtime,request,path,ok=True):
    path.mkdir()
    node=runtime/("node.exe" if os.name=="nt" else "node")
    env=os.environ.copy();env.update({"NODE_USE_ENV_PROXY":"1","NO_PROXY":"localhost,127.0.0.1","no_proxy":"localhost,127.0.0.1"})
    p=subprocess.run([str(node),str(runtime/"worker.cjs")],cwd=path,input=json.dumps(request,ensure_ascii=False).encode(),stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=env,timeout=100)
    if not ok:
        assert p.returncode!=0
        error=(path/"error").read_text(encoding="utf-8")
        assert "sentinel" not in error and "DO NOT ECHO" not in error
        return error
    assert p.returncode==0, (path/"error").read_text(encoding="utf-8") if (path/"error").exists() else p.stderr.decode("utf-8",errors="replace")
    return json.loads((path/"card.json").read_text(encoding="utf-8")) if (path/"card.json").exists() else json.loads((path/"model.report.json").read_text(encoding="utf-8"))
def verify(runtime,exe=None):
    with ThreadingHTTPServer(("127.0.0.1",0),Handler) as server,tempfile.TemporaryDirectory() as temp:
        t=Path(temp);threading.Thread(target=server.serve_forever,daemon=True).start()
        base=f"http://127.0.0.1:{server.server_port}/v1"
        config={"url":base,"key":"sentinel","model":"vision-mock"}
        for i,suffix in enumerate(("","/models","/chat/completions")):
            out=run_worker(runtime,{"discover":dict(config,url=base+suffix)},t/f"list{i}")
            assert out["models"]==["text-mock","vision-mock"] and out["count"]==2
        assert "认证失败" in run_worker(runtime,{"discover":dict(config,key="wrong")},t/"auth",False)
        assert "404" in run_worker(runtime,{"discover":dict(config,url=base+"/missing")},t/"missing",False)
        run_worker(runtime,{"discover":dict(config,url=base.replace("/v1","/redirect"))},t/"redirect",False)
        assert ("GET","/trap") not in Handler.calls
        pic=valid_png()
        request={"project":{},"config":config,"text":"根据参考图新建安装板","referenceInstruction":"根据参考图新建安装板","image":"data:image/png;base64,"+base64.b64encode(pic).decode()}
        ask=run_worker(runtime,request,t/"ask")
        assert ask["ask"] and (t/"ask"/"model.step").exists()==False
        report=run_worker(runtime,dict(request,text="8 mm",answerTo=ask),t/"build")
        assert report["size"]==[100,60,8] and len(report["holes"])==2
        for name in ["model.step","model.stl","model.dxf","model.drawingcad"]:
            assert (t/"build"/name).stat().st_size>100
        project=(t/"build"/"model.drawingcad").read_text(encoding="utf-8")
        assert "sentinel" not in project and "data:image" not in project
        if exe:
            photo=t/"reference.png";photo.write_bytes(pic)
            env=os.environ.copy();env["DRAWING_GPUI_PROFILE"]=str(t/"isolated")
            p=subprocess.run([str(exe),"--agent-self-test",base,str(photo)],env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=150)
            print(p.stdout.decode('utf-8',errors='replace'),flush=True);assert p.returncode==0
        print("PASS: model discovery three URL forms, deduplication, 401, 404, no redirect, multimodal Ask + retained-reference build, STEP/STL/DXF, two actual holes; no key or image in project.",flush=True)
        server.shutdown()
if __name__=="__main__":
    if len(sys.argv)==3 and sys.argv[1]=="--serve":
        portfile=Path(sys.argv[2]).resolve()
        (portfile.parent/"mock-reference.png").write_bytes(valid_png())
        with ThreadingHTTPServer(("127.0.0.1",0),Handler) as server:
            portfile.write_text(str(server.server_port),encoding="utf-8")
            server.serve_forever()
    else:
        verify(Path(sys.argv[1]).resolve(),Path(sys.argv[2]).resolve() if len(sys.argv)>2 else None)
