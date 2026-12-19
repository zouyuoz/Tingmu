"""Opt-in real YouTube video test. Replace tab audio permission and Gemini
only in a temporary test copy. Run capture_fa.py 116 first for the PCM fixture."""

from pathlib import Path
import os, tempfile, shutil
from playwright.sync_api import sync_playwright

base = Path(__file__).resolve().parents[1]
(base / ".test-output").mkdir(exist_ok=True)
with tempfile.TemporaryDirectory(
    dir=base / ".test-output", ignore_cleanup_errors=True
) as tmp, sync_playwright() as pw:
    ext = Path(tmp) / "extension"
    shutil.copytree(
        base / "extension",
        ext,
        copy_function=os.link,
        ignore=shutil.ignore_patterns("audio.html"),
    )
    (ext / "audio.html").write_text(
        (base / "extension/audio.html").read_text()
        + '<script src="fixture.js"></script>'
    )
    (ext / "fixture.js").write_text("""
 const origCapture=capture;
 capture=async(m,s)=>{
   const ac=new AudioContext(),dest=ac.createMediaStreamDestination();
   const data=new Int16Array(await (await fetch('test.pcm')).arrayBuffer());
   const buf=ac.createBuffer(1,data.length,16000);
   buf.copyToChannel(Float32Array.from(data,v=>v/32768),0);
   const src=ac.createBufferSource();src.buffer=buf;src.loop=true;src.connect(dest);src.start();
   await ac.resume();
   navigator.mediaDevices.getUserMedia=async()=>dest.stream;
   await origCapture(m,s);
 };
 keyStore.read=async()=> 'fixture';
 let frames=0,first,shown=[],signal=0;
 gemini.connect=(k,t,h)=>{
   first=performance.now();h.ready();
   return {close(){},send(data){
     frames++;
     if(data.some(n=>n))signal++;
     if(frames===29)h.content({inputTranscription:{text:'abc'}});
     if(frames===33)h.content({outputTranscription:{text:'Hello'}});
     if(frames===44)h.content({outputTranscription:{text:' world!'}});
     if(frames===144)h.content({inputTranscription:{text:'speech'}});
     if(frames===148)h.content({outputTranscription:{text:'Second!'}});
   }};
 };
 let votes=[];
 const original=SpeakerTimeline.prototype.atSource;
 SpeakerTimeline.prototype.atSource=function(at){
   const nearby=this.frames.filter(r=>r.at>=at&&r.at<=at+450);
   votes.push([Math.round(at-first),this.frames.length,nearby.length,nearby.filter(x=>x.mask).length,this.frames.at(0)?.at-first,this.frames.at(-1)?.at-first]);
   return original.call(this,at);
 };
 const oldNotify=notify;
 notify=(s,cmd,data)=>{if(cmd==='caption')shown.push([performance.now()-first,data.payload.text,data.payload.speaker]);oldNotify(s,cmd,data)};
 chrome.runtime.onMessage.addListener((m,_,reply)=>{
 if(m.probe)reply({votes,frames,signal,shown,delay:active?.delayNode?.delayTime.value,ready:active?.speakers?.ready,spans:active?.playout?.spans.length,epoch:active?.epoch});
 });
 """)
    shutil.copyfile(base / "av-lab/local/116.pcm", ext / "test.pcm")
    ctx = pw.chromium.launch_persistent_context(
        Path(tmp) / "profile",
        channel="chromium",
        headless=True,
        args=[
            "--enable-gpu",
            "--autoplay-policy=no-user-gesture-required",
            "--mute-audio",
            "--disable-extensions-except=" + str(ext),
            "--load-extension=" + str(ext),
        ],
    )
    sw = (
        ctx.service_workers[0]
        if ctx.service_workers
        else ctx.wait_for_event("serviceworker")
    )
    p = ctx.new_page()
    p.goto(
        "https://www.youtube.com/watch?v=eNZuRxFAI8w&t=121s",
        wait_until="domcontentloaded",
    )
    p.wait_for_timeout(5500)
    print(
        p.title(),
        p.evaluate("document.querySelector('video')?.currentTime"),
        flush=True,
    )
    print(
        sw.evaluate(
            """async()=>{const [tab]=await chrome.tabs.query({active:true,lastFocusedWindow:true});
 chrome.tabCapture.getMediaStreamId=async()=>'fixture';await chrome.storage.local.set({delaySeconds:8,speakerColors:true});await start({tab:tab.id,terms:{}});return current()}"""
        ),
        flush=True,
    )

    def probe():
        return sw.evaluate("chrome.runtime.sendMessage({probe:true})")

    canvas = p.locator("#movie_player > canvas")
    p.wait_for_timeout(5100)
    early = probe()
    print("before", early, flush=True)
    assert (
        early["frames"] > 30
        and early["signal"]
        and not early["shown"]
        and early["delay"] == 8
    )
    assert canvas.count() == 1

    def visible():
        return canvas.evaluate("""c=>{
    const r=c.getBoundingClientRect();
    c.style.pointerEvents='auto';
    const top=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===c;
    c.style.pointerEvents='none';
    const sample=document.createElement('canvas');sample.width=64;sample.height=36;
    const ctx=sample.getContext('2d');ctx.drawImage(c,0,0,64,36);
    return [top,ctx.getImageData(0,0,64,36).data.some((x,i)=>i%4!==3&&x>25)];
  }""")

    assert visible() == [True, False]
    p.wait_for_timeout(5900)
    late = probe()
    print("after", late, visible(), flush=True)
    assert late["spans"] > 0 and late["shown"][0][1] == "Hello world!"
    assert 8000 <= late["shown"][0][0] < 10000
    assert visible() == [True, True]
    p.wait_for_timeout(11500)
    second = probe()
    print("second", second, flush=True)
    assert second["shown"][-1][1] == "Second!"
    if second.get("ready") and second["votes"][-1][3] >= 35:
        assert second["shown"][-1][2] is not None
    p.evaluate("document.querySelector('#movie_player video').currentTime+=4")
    p.wait_for_timeout(1200)
    assert probe()["epoch"] > 0 and visible() == [True, False]
    sw.evaluate("async()=>stop(await current())")
    assert canvas.count() == 0
    ctx.close()
