"""Isolated Chromium test. No network calls or user profile."""
import tempfile,shutil,os,wave
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parent
with tempfile.TemporaryDirectory(dir=root,ignore_cleanup_errors=True) as tmp,sync_playwright() as pw:
    tmp=Path(tmp)
    ext=tmp/'extension'
    shutil.copytree(root/'extension',ext,copy_function=os.link,ignore=shutil.ignore_patterns('audio.html'))
    (ext/'audio.html').write_text((root/'extension/audio.html').read_text()+'<script src="fixture.js"></script>')
    (ext/'fixture.js').write_text("""
    keyStore.read=async()=> 'test';
    capture=async(m,s)=>{
      s.monitor=new AudioContext();
      s.mixer=new VoiceMixer(s.monitor,s.monitor.createGain(),m.mix);
      s.node={port:{}};
    };
    let hooks;
    gemini.connect=(_,terms,h)=>{hooks=h;h.ready();return {close(){},send(){}}};
    chrome.runtime.onMessage.addListener((m,_,reply)=>{
      if(!m.probe)return;
      const s=active.mixer;
      if(m.play)hooks.content({modelTurn:{parts:[{inlineData:{
        mimeType:'audio/pcm;rate=24000',data:btoa('\\x00\\x40'.repeat(24000))
      }}]}});
      reply([s.ratio,s.sources.size]);
    });
    """)
    ctx=pw.chromium.launch_persistent_context(tmp/'profile',channel='chromium',headless=True,accept_downloads=True,
      args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)])
    sw=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    p=ctx.new_page()
    p.on('pageerror',lambda err:print(err))
    p.goto(sw.url.replace('worker.js','popup.html'))
    p.locator('#toggle:enabled').wait_for()
    p.add_script_tag(url=sw.url.replace('worker.js','mix.js'))
    gains=p.evaluate("""async()=>{
      const samples=[];
      for(const mix of [0,25,50,100]){
        const c=new OfflineAudioContext(1,24000,24000);
        const source=c.createConstantSource();source.offset.value=.25;source.start();
        const m=new VoiceMixer(c,source,mix);
        const msg={modelTurn:{parts:[{inlineData:{mimeType:'audio/pcm;rate=24000',data:btoa('\\x00\\x40'.repeat(6000))}}]}};
        m.accept(msg);m.accept(msg);
        const pcm=(await c.startRendering()).getChannelData(0);
        samples.push([pcm[4000],pcm[10000],pcm[22000]]);
      }
      return samples;
    }""")
    print(gains)
    for (a,b,tail),r in zip(gains,[0,.25,.5,1]):
        assert abs(a-(.25+.25*r))<.001 and a==b and abs(tail-.25*(1-r))<.001
    sw.evaluate("""async()=>{
      await chrome.offscreen.createDocument({url:'audio.html',reasons:['USER_MEDIA','WORKERS'],justification:'Local test'});
      await chrome.storage.session.set({state:{active:true,sid:'demo',tab:901,ready:true}});
      const r=await chrome.runtime.sendMessage({target:'off',cmd:'start',sid:'demo',mix:0,terms:{}});
      if(!r.ok)throw Error('start failed');
    }""")
    def probe(play=False):
        p.wait_for_timeout(160)
        return p.evaluate('play=>chrome.runtime.sendMessage({probe:true,play})',play)
    assert probe(True)==[0,0]
    p.locator('#mix').press('End')
    assert probe()==[1,0]
    for _ in range(10):p.locator('#mix').press('ArrowLeft')
    assert probe()==[.5,0]
    p.locator('#mix').blur()
    p.locator('body').screenshot(path=root/'preview.png')
    p.locator('#record').click()
    p.get_by_text('停止錄製',exact=True).wait_for(timeout=3000)
    assert probe(True)==[.5,1]
    sw.evaluate("chrome.runtime.sendMessage({target:'off',cmd:'reset',epoch:1})")
    assert probe()==[.5,0]
    p.locator('#record').click()
    with p.expect_download(timeout=4000) as download:p.locator('#wav').click(timeout=4000)
    download.value.save_as(tmp/'out.wav')
    with wave.open(str(tmp/'out.wav')) as f:
        assert (f.getnframes(),f.getframerate(),f.getnchannels())==(24000,24000,1)
        assert f.readframes(24000)==bytes([0,64])*24000
    p.locator('#clearClip').click()
    p.locator('#mix').press('Home')
    assert probe(True)==[0,0]
    print('Live switch, seek, WAV download OK')
    ctx.close()
