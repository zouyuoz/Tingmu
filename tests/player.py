from pathlib import Path
from playwright.sync_api import sync_playwright
import tempfile,shutil,json,re
base=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp,sync_playwright() as pw:
 ext=Path(tmp)/'ext'
 shutil.copytree(base/'extension',ext,ignore=shutil.ignore_patterns('diar','menu-fonts'))
 # Test-only access to the captured track, never the original playback audio.
 ui=ext/'player.js'
 ui.write_text(ui.read_text(encoding='utf8').replace("attachShadow({mode:'closed'})","attachShadow({mode:'open'})"),encoding='utf8')
 overlay=ext/'overlay.js'
 overlay.write_text(overlay.read_text(encoding='utf8').replace("attachShadow({mode:'closed'})","attachShadow({mode:'open'})").replace('  let trackSession;',"""
  let trackSession;
  document.addEventListener('simulate-silence',()=>{trackSession.track.enabled=false});
  document.addEventListener('expire-caption',()=>{
    captions.visible[0].expire=performance.now();
    render();
  });
  document.addEventListener('probe-track',()=>{
    document.body.dataset.track=trackSession?.track?.id||'';
    document.body.dataset.context=trackSession?.ctx?.state||'';
    if(trackSession?.ctx){
      window.contexts??=new Set();
      window.contexts.add(trackSession.ctx);
      document.body.dataset.count=window.contexts.size;
      document.body.dataset.closed=[...window.contexts].filter(c=>c.state==='closed').length;
    }
  });
 """),encoding='utf8')
 for f,code in [('worker.js','keyStore.exists=async()=>true;'),('audio.js',"""keyStore.read=async()=>'fixture';
 let frames=0,opens=0,closes=0;gemini.connect=(k,t,h)=>{opens++;setTimeout(h.ready,10);return {send:b=>{if(b.some(x=>x))frames++;return true},close(){closes++}}};
 chrome.runtime.onMessage.addListener((m,s,r)=>{if(m.connections)r([opens,closes]);if(m.probe)r(frames)});""")]:
  with (ext/f).open('a') as out:out.write('\n'+code)
 c=pw.chromium.launch_persistent_context(Path(tmp)/'profile',channel='chromium',headless=True,args=['--mute-audio','--autoplay-policy=no-user-gesture-required','--disable-extensions-except='+str(ext),'--load-extension='+str(ext)])
 s=c.service_workers[0] if c.service_workers else c.wait_for_event('serviceworker')
 p=c.new_page()
 p.on('pageerror',lambda e:print(str(e)[:100]))
 import io,wave
 buf=io.BytesIO()
 with wave.open(buf,'wb') as w:
  w.setparams((1,2,16000,0,'NONE','NONE'))
  w.writeframes((base/'av-lab/local/116.pcm').read_bytes()[:640000])
 p.route('https://www.youtube.com/**',lambda r:r.fulfill(content_type='audio/wav',body=buf.getvalue()) if r.request.url.endswith('.wav') else r.fulfill(content_type='text/html',body='''<!doctype html><style>#movie_player{position:relative;width:800px;height:600px;background:#345}.ytp-right-controls{position:absolute;bottom:8px;right:15px}.ytp-button{background:none;color:white;border:none;width:48px;height:48px}</style><div id="movie_player"><video src="/fixture.wav" autoplay loop></video><div class="ytp-right-controls"><button class="ytp-button ytp-subtitles-button">CC</button></div></div>'''))
 p.goto('https://www.youtube.com/watch?v=eNZuRxFAI8w&t=121s',wait_until='domcontentloaded')
 p.wait_for_timeout(1200)
 btn=p.locator('.tingmu-button')
 p.mouse.move(250,220)
 assert btn.count()==1
 assert btn.evaluate("b=>b.nextElementSibling.classList.contains('ytp-subtitles-button')")
 btn.hover(timeout=4000)
 assert btn.get_attribute('aria-expanded')=='true'
 assert btn.get_attribute('aria-pressed')=='false'
 p.locator('#power').hover()
 p.wait_for_timeout(300)
 assert btn.get_attribute('aria-expanded')=='true'
 p.mouse.move(250,220)
 p.locator('#power').wait_for(state='hidden')
 p.locator('#movie_player').screenshot(path=str(base/'.test-output/player-off.png'))
 # Start on a playing pre-roll. YouTube can keep the ad video first in
 # the DOM, paused and muted, while the next main video starts playing.
 p.evaluate("document.querySelector('#movie_player').classList.add('ad-showing')")
 btn.click()
 p.wait_for_timeout(1300)
 assert s.evaluate('current()')['waitForMain']
 assert s.evaluate("chrome.runtime.sendMessage({probe:true})")==0, 'captured pre-roll audio'
 p.evaluate("""async()=>{
   const ad=document.querySelector('video'),main=ad.cloneNode();
   ad.pause();ad.muted=true;ad.className=main.className='html5-main-video';
   ad.after(main);await main.play();
   document.querySelector('#movie_player').classList.remove('ad-showing');
 }""")
 p.wait_for_timeout(2400)
 assert s.evaluate('current()')['ready']
 assert not s.evaluate('current()')['waitForMain']
 assert s.evaluate("chrome.runtime.sendMessage({probe:true})")>0
 p.evaluate("document.querySelector('video').remove()")
 print('Started during pre-roll, skipped ad and captured the second video')
 assert btn.locator('img').get_attribute('src').endswith('On.svg')
 assert s.evaluate('current()')['delay']==0
 assert p.locator('#movie_player > canvas').count()==0
 def track():
  return p.evaluate("""()=>{document.dispatchEvent(new Event('probe-track'));return document.body.dataset.track}""")
 def recovered(old):
  p.wait_for_function("""id=>{document.dispatchEvent(new Event('probe-track'));return !!document.body.dataset.track && document.body.dataset.track!==id}""",arg=old,timeout=11000)
  before=s.evaluate("chrome.runtime.sendMessage({probe:true})")
  p.wait_for_timeout(750)
  assert s.evaluate("chrome.runtime.sendMessage({probe:true})")>before
  assert s.evaluate('current()')['sid']==sid
 sid=s.evaluate('current()')['sid']
 p.evaluate("""()=>{
   const native=document.createElement('div');
   native.id='ytp-caption-window-container';
   native.innerHTML='<span class="ytp-caption-segment" style="position:absolute;left:12px;bottom:18px;font-size:27px;line-height:38px">Native captions</span>';
   document.querySelector('#movie_player').append(native);
 }""")
 native=p.locator('.ytp-caption-segment')
 mode=p.get_by_role('radiogroup',name='字幕位置')
 assert abs(mode.bounding_box()['width']-184.5)<1
 assert mode.evaluate("el=>getComputedStyle(el,'::before').transitionDuration")=='0.18s'
 assert mode.get_by_role('radio',name='置中').is_checked()
 mode.get_by_role('radio',name='靠右').check()
 p.wait_for_timeout(150)
 assert s.evaluate("chrome.storage.local.get('captionPosition')")['captionPosition']=='right'
 def caption(seq,text=None,final=True,scheduled=False):
  s.evaluate("msg=>current().then(x=>page(x.tab,'caption',msg))",dict(seq=seq,epoch=0,text=text or f'Caption {seq}',final=final,scheduled=scheduled))
 for i in range(1,6):
  caption(i)
 p.wait_for_timeout(300)
 visible=p.locator('.caption-stack > div:not(.caption-exiting) > span:visible')
 stack=p.locator('.caption-stack')
 fading=p.locator('.caption-exiting span')
 before=[row.bounding_box()['y'] for row in visible.all()]
 caption(6)
 movement=stack.evaluate("""stack=>{
   const [scroll]=stack.getAnimations();
   const fading=stack.querySelector('.caption-exiting span');
   const survivor=[...stack.querySelectorAll('span')].find(line=>line.textContent==='Caption 2');
   scroll.pause();
   scroll.currentTime=0;
   const start=[fading.getBoundingClientRect().y,survivor.getBoundingClientRect().y];
   scroll.finish();
   const end=[fading.getBoundingClientRect().y,survivor.getBoundingClientRect().y];
   return {start,end};
 }""")
 assert all(abs(a-b)<1 for a,b in zip(movement['start'],before[:2]))
 outgoing_shift,survivor_shift=[a-b for a,b in zip(movement['start'],movement['end'])]
 assert outgoing_shift>0 and abs(outgoing_shift-survivor_shift)<1
 assert visible.all_text_contents()==['Caption '+str(i) for i in range(2,7)]
 rects=[x.bounding_box() for x in visible.all()]
 frame=p.locator('#movie_player').bounding_box()
 assert all(abs(r['x']+r['width']-frame['x']-frame['width']*.98)<1 for r in rects)
 def bottom(box):return box['y']+box['height']
 assert all(abs(bottom(a)-b['y'])<1 for a,b in zip(rects,rects[1:]))
 assert all(abs(row['height']-native.bounding_box()['height'])<1 for row in rects)
 assert abs(bottom(rects[-1])-bottom(native.bounding_box()))<1
 fade=fading.first.evaluate("""node=>{
   const effect=node.getAnimations()[0].effect;
   return {duration:effect.getTiming().duration,frames:effect.getKeyframes()};
 }""")
 assert fade['duration']==1000
 assert [f['opacity'] for f in fade['frames']]==['1','0']
 assert all('transform' not in f for f in fade['frames'])
 fading.first.wait_for(state='detached',timeout=1500)
 mode.get_by_role('radio',name='靠左').check()
 p.wait_for_timeout(150)
 stack.evaluate('stack=>Promise.all(stack.getAnimations().map(a=>a.finished))')
 assert visible.count()==5
 assert all(abs(r.bounding_box()['x']-frame['x']-frame['width']*.02)<1 for r in visible.all())
 native.evaluate("el=>el.style.bottom='42px'")
 rects=[row.bounding_box() for row in visible.all()]
 assert all(abs(bottom(a)-b['y'])<1 for a,b in zip(rects,rects[1:]))
 assert abs(bottom(rects[-1])-bottom(native.bounding_box()))<1
 before=[row.bounding_box()['y'] for row in visible.all()]
 p.evaluate("document.dispatchEvent(new Event('expire-caption'))")
 assert fading.first.inner_text()=='Caption 2'
 assert visible.all_text_contents()==['Caption '+str(i) for i in range(3,7)]
 assert abs(fading.first.bounding_box()['y']-before[0])<1
 assert all(abs(row.bounding_box()['y']-y)<1 for row,y in zip(visible.all(),before[1:]))
 assert stack.evaluate('stack=>stack.getAnimations().length')==0
 fading.first.wait_for(state='detached',timeout=1500)
 assert all(abs(row.bounding_box()['y']-y)<1 for row,y in zip(visible.all(),before[1:]))
 mode.get_by_role('radio',name='靠左').press('ArrowRight')
 assert mode.get_by_role('radio',name='置中').is_checked()
 p.wait_for_timeout(150)
 assert visible.count()==2
 r=visible.last.bounding_box()
 assert abs(r['x']+r['width']/2-frame['x']-frame['width']/2)<1
 assert abs(bottom(r)-bottom(native.bounding_box()))<1
 native.evaluate("el=>el.hidden=true")
 p.wait_for_timeout(250)
 assert visible.last.bounding_box()==r
 native.evaluate("el=>el.hidden=false")
 caption(7,final=False,scheduled=True)
 assert stack.evaluate("el=>el.getAnimations()[0].effect.getTiming().duration")==210
 stack.evaluate('el=>Promise.all(el.getAnimations().map(a=>a.finished))')
 before=visible.last.element_handle()
 bounds=before.bounding_box()
 caption(7,'Final text')
 assert before.inner_text()=='Final text'
 assert before.bounding_box()['y']==bounds['y']
 assert stack.evaluate('el=>el.getAnimations().length')==0
 native.evaluate('el=>el.parentNode.remove()')
 p.wait_for_timeout(250)
 assert abs(bottom(visible.last.bounding_box())-(bottom(frame)-frame['height']*.02-56))<1
 p.locator('#movie_player').evaluate("el=>el.classList.add('ytp-autohide')")
 p.wait_for_timeout(250)
 assert abs(bottom(visible.last.bounding_box())-(bottom(frame)-frame['height']*.02))<1
 print('Compact side rows, native bottom alignment, caption position radio group and fade passed')
 details=p.locator('#audioDetails summary')
 details.click(timeout=3000)
 report=p.locator('#audioReport')
 report.filter(has_text=re.compile(r'(dBFS[\s\S]*){2}')).wait_for(timeout=5500)
 old=track()
 p.evaluate("""()=>{document.querySelector('#movie_player').classList.add('ad-showing');
   document.dispatchEvent(new Event('simulate-silence'))}""")
 p.wait_for_timeout(300)
 assert not track()
 assert s.evaluate("current()")['waitForMain']
 def connections():return s.evaluate("chrome.runtime.sendMessage({connections:true})")
 assert connections()==[1,1]
 p.evaluate("document.querySelector('#movie_player').classList.remove('ad-showing')")
 p.wait_for_timeout(150)
 p.evaluate("document.querySelector('#movie_player').classList.add('ad-interrupting')")
 p.wait_for_timeout(600)
 assert not track() and connections()==[1,1]
 p.evaluate("document.querySelector('#movie_player').classList.remove('ad-interrupting')")
 recovered(old)
 assert p.evaluate('document.body.dataset.count')=='2'
 assert p.evaluate('document.body.dataset.closed')=='1'
 assert connections()==[2,1]
 print('Consecutive ads closed capture and Gemini, rebuilt once in a fresh AudioContext')
 old=track()
 p.evaluate("document.dispatchEvent(new Event('simulate-silence'))")
 report.filter(has_text=re.compile(r'聽幕收到 \d+ 包 · 全零[\s\S]*聽幕未收到有效音訊')).wait_for(timeout=5200)
 with p.expect_download(timeout=3500) as dl:
  p.locator('#saveAudioLog').click(timeout=2500)
 raw=dl.value.path().read_text()
 assert all(x not in raw for x in ('https:',sid,'fixture','blob:'))
 rows=json.loads(raw)['rows']
 assert any(r.get('audio',{}).get('peak')=='全零' and (r['audio'].get('audible') or any(m.get('delta') for m in r['media'])) for r in rows)
 details.click()
 p.locator('#power').focus()
 print('Audio diagnostics detected live playback vs silent captured track and exported metadata')
 recovered(old)
 old=track()
 p.evaluate("""async()=>{const v=document.querySelector('video'),next=v.cloneNode();
   v.pause();v.replaceWith(next);await next.play()}""")
 recovered(old)
 print('Recovered nonzero audio after ad, silent live track and video replacement')
 old=track()
 p.evaluate("""async()=>{
   const v=document.querySelector('video');
   document.querySelector('#movie_player').classList.add('ad-showing');
   v.src='/midroll.wav';await v.play();
 }""")
 p.wait_for_timeout(500)
 p.evaluate("""async()=>{
   const v=document.querySelector('video');
   v.src='/resume.wav';await v.play();v.currentTime=1;
   document.querySelector('#movie_player').classList.remove('ad-showing');
 }""")
 recovered(old)
 assert connections()==[3,2]
 print('Same video element recovered after swapping ad and main sources')
 box=btn.locator('img').bounding_box()
 assert (box['width'],box['height'])==(28,24)
 assert box['x'].is_integer() and box['y'].is_integer()
 p.locator('#movie_player').screenshot(path=str(base/'.test-output/player.png'))
 p.evaluate("document.querySelector('#movie_player').classList.add('ad-showing')")
 p.wait_for_timeout(250)
 p.evaluate("document.querySelector('#movie_player').classList.remove('ad-showing')")
 p.locator('#power').click()
 p.wait_for_timeout(850)
 assert not track()
 assert not s.evaluate("current()").get('active')
 assert btn.locator('img').get_attribute('src').endswith('Off.svg')
 p.locator('#fontScale').press('ArrowRight')
 p.wait_for_timeout(300)
 assert s.evaluate("chrome.storage.local.get('fontScale')")['fontScale']==150
 p.keyboard.press('Escape')
 assert btn.get_attribute('aria-expanded')=='false'
 p.locator('#movie_player').evaluate('el=>el.requestFullscreen()')
 p.wait_for_timeout(400)
 btn.press('ArrowDown')
 assert btn.get_attribute('aria-expanded')=='true'
 assert p.evaluate("document.fullscreenElement.id")== 'movie_player'
 btn.click()
 p.wait_for_timeout(650)
 assert btn.get_attribute('aria-pressed')=='true'
 btn.click()
 p.wait_for_timeout(650)
 assert btn.get_attribute('aria-pressed')=='false'
 print('Player capture, toggles, size and fullscreen passed')
 c.close()
