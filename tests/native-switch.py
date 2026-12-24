"""Windows integration test. Install native/install.ps1 first. No Google calls."""
from pathlib import Path
import base64, os, tempfile, shutil, time, wave
from playwright.sync_api import sync_playwright

base = Path(__file__).resolve().parents[1]
with wave.open(str(Path(os.getenv('TINGMU_WAV_DIR',base.parents[1]/'work'/'p2'))/'aba.wav')) as w:
    assert (w.getframerate(), w.getsampwidth(), w.getnchannels()) == (16000,2,1)
    pcm = base64.b64encode(w.readframes(w.getnframes())).decode()
with tempfile.TemporaryDirectory(dir=base,ignore_cleanup_errors=True) as tmp, sync_playwright() as pw:
    ext = Path(tmp)/'extension'
    shutil.copytree(base/'extension',ext,copy_function=os.link)
    # Replace the hardlink before adding the test fixture.
    html = ext/'audio.html'
    content = html.read_bytes()
    html.unlink()
    html.write_bytes(content+b'<script src="fixture.js"></script>')
    (ext/'fixture.js').write_text("""
    let opens=0, cursor=0;
    keyStore.read=async()=> 'fixture';
    gemini.connect=(k,t,h)=>{opens++;h.ready();return {close(){},send(){}}};
    const data=Uint8Array.from(atob('"""+pcm+"""'),c=>c.charCodeAt(0));
    setInterval(()=>{
      if(!active?.speakers?.ready)return;
      if(cursor+1024>data.length)cursor=0;
      active.receive({data:data.slice(cursor,cursor+=1024).buffer});
    },32);
    chrome.runtime.onMessage.addListener((m,_,reply)=>{
      if(!m.probe)return;
      const e=active?.speakers;
      reply({opens,mode:e?.mode,backend:e?.diag.backend,status:e?.diag.status,
        frames:e?.timeline.frames.length,masks:[...new Set(e?.timeline.frames.map(f=>f.mask))]});
    });
    """)
    ctx=pw.chromium.launch_persistent_context(Path(tmp)/'profile',channel='chromium',headless=True,
        args=['--enable-gpu','--disable-extensions-except='+str(ext),'--load-extension='+str(ext)])
    sw=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    p=ctx.new_page()
    p.goto(sw.url.replace('worker.js','popup.html'))
    p.locator('#toggle:enabled').wait_for()
    sw.evaluate("""async()=>{
      await chrome.offscreen.createDocument({url:'audio.html',reasons:['USER_MEDIA','WORKERS'],justification:'Native switch test'});
      await chrome.storage.session.set({state:{active:true,sid:'test',ready:true,tab:12345}});
      const r=await chrome.runtime.sendMessage({target:'off',cmd:'start',sid:'test',direct:true,tab:12345});
      if(!r.ok)throw Error('start failed');
    }""")
    p.locator('#speakerColors').check()
    start=time.monotonic()
    def until(mode,backend,frames):
        t=time.monotonic()
        prev=None
        while time.monotonic()-t<110:
            r=p.evaluate('chrome.runtime.sendMessage({probe:true})')
            assert r['opens']==1
            key=r.get('mode'),r.get('backend'),r.get('status')
            if key!=prev:
                print(round(time.monotonic()-start,2),r,flush=True)
                prev=key
            if r.get('mode')==mode and r.get('backend','').startswith(backend) and r.get('frames',0)>=frames:
                return r
            assert r.get('status')!='失敗' and not (mode=='auto' and r.get('mode')=='webgpu'),r
            p.wait_for_timeout(220)
        raise TimeoutError(r)
    first=until('auto','GPU',48)
    switched=until('auto','NPU',96)
    assert switched['frames']>first['frames']
    print(until('auto','NPU',max(1250,switched['frames']+96)),flush=True)
    for mode,backend in [('gpu','GPU'),('npu','NPU'),('webgpu','WebGPU')]:
        p.locator('#enginePref').select_option(mode)
        until(mode,backend,96)
    p.locator('#speakerColors').uncheck()
    p.wait_for_timeout(500)
    assert p.evaluate('chrome.runtime.sendMessage({probe:true})')=={'opens':1,'masks':[]}
    ctx.close()
