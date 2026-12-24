"""Headless Chrome running the packaged ORT and DSP with the Phase 3 test loop."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright
import threading,shutil,json,sys
from power import rest,meter,save
from bench import root,local,np,out,work

diar=root/'extension'/'diar'
files={'/model':diar/'nemotron.onnx','/bench.js':root/'npu-lab'/'web.js','/dsp.js':diar/'dsp.js'}
for f in diar.glob('ort*'):
    files['/'+f.name]=f
data={'/':b'<meta charset=utf-8><script src="/ort.webgpu.min.js"></script><script src="/dsp.js"></script><script src="/bench.js"></script>'}
for name in ['aba','ko6']:
    data['/'+name+'.wav']=local.load(work,name).tobytes()
for k,v in local.front.items():
    data['/'+k]=v.astype('<f4').tobytes()
mode=int(sys.argv[1])
if mode not in (640,1040): raise ValueError('expected 640 or 1040')

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_GET(self):
        key=self.path
        if key not in files and key not in data:return self.send_error(404)
        self.send_response(200)
        self.send_header('Content-Type','text/html' if key=='/' else 'text/javascript' if key.endswith(('.js','.mjs')) else 'application/wasm' if key.endswith('.wasm') else 'application/octet-stream')
        self.send_header('Content-Length',str(len(data[key]) if key in data else files[key].stat().st_size))
        self.send_header('Cross-Origin-Opener-Policy','same-origin')
        self.send_header('Cross-Origin-Embedder-Policy','require-corp')
        self.end_headers()
        if key in data:self.wfile.write(data[key])
        else:
            with files[key].open('rb') as fp:shutil.copyfileobj(fp,self.wfile,1024*1024)
    def do_POST(self):
        if self.path!='/results' or self.headers.get('Origin')!=url:return self.send_error(403)
        n=int(self.headers['Content-Length'])
        if not 0<n<8*1024*1024:return self.send_error(413)
        item=json.loads(self.rfile.read(n))
        if item['id']==f'paced-ko6-{mode}':
            key=out/f'paced-ko6-{mode}-WebGPU'
            np.savez_compressed(str(key)+'.npz',probs=np.array(item.pop('probs'),np.float32).reshape(-1,8))
            key.with_suffix('.json').write_text(json.dumps(item))
            rows=item['trace'][:-1]
            ages=np.concatenate([r['at']-10*np.arange(r['frame'],r['frame']+r['count']) for r in rows])
            ret=np.array([r['ret'] for r in rows[1:]])
            stats=dict(age_ms=np.percentile(ages,[50,95]).tolist(),step_ms=np.percentile(ret,[50,95]).tolist(),
                       late=int((ret>(480 if mode==640 else 720)).sum()),n=len(ret))
            save('WebGPU',mode,idle,energy,stats)
        self.send_response(204)
        self.end_headers()

def start_energy():
    global idle,begin
    idle=rest()
    begin=meter.read()
def end_energy():
    global energy
    energy=meter.since(begin)

with ThreadingHTTPServer(('127.0.0.1',0),Handler) as server,sync_playwright() as pw:
    url='http://127.0.0.1:'+str(server.server_port)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    br=pw.chromium.launch(channel='chrome',headless=True,args=['--enable-gpu'])
    page=br.new_page()
    page.on('console',lambda msg:print(msg.text[:200],flush=True) if msg.type=='log' else None)
    page.expose_function('startEnergy',start_energy)
    page.expose_function('endEnergy',end_energy)
    page.goto(url)
    page.evaluate('arg=>main([arg])',str(mode))
    br.close()
    server.shutdown()
