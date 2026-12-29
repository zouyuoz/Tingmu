"""Real MV3 settings and worker lifecycle, with no live capture or Google calls."""
from pathlib import Path
import os, tempfile, shutil
from playwright.sync_api import sync_playwright

base=Path(__file__).resolve().parents[1]
work=Path(os.environ.get('TINGMU_TEST_OUTPUT',base/'.test-output'))
work.mkdir(exist_ok=True)
with tempfile.TemporaryDirectory(dir=work,ignore_cleanup_errors=True) as tmp,sync_playwright() as pw:
    ext=Path(tmp)/'extension'
    ext.mkdir()
    for f in (base/'extension').iterdir():
        if f.is_file():shutil.copy2(f,ext)
        elif f.name in ('diar','menu-fonts'):shutil.copytree(f,ext/f.name,copy_function=os.link)
    with (ext/'audio.html').open('a') as f:
        f.write('<script src="fixture.js"></script>')
    (ext/'fixture.js').write_text("""
    let workers=0,stopped=0,opens=0,closes=0,frames=0;
    const Native=Worker;
    window.Worker=class extends Native {
      constructor(...args){super(...args);workers++}
      terminate(){stopped++;return super.terminate()}
    };
    keyStore.read=async()=> 'fixture';
    capture=async(m,s)=>{s.node={port:{}}};
    gemini.connect=(k,t,h)=>{
      if (h.members?.[0]?.[1] !== 'Jay') throw Error('missing aliases');
      opens++;h.ready();
      return {close(){closes++},send(){frames++}};
    };
    chrome.runtime.onMessage.addListener((m,_,reply)=>{
      if(m.probe){
        for(let i=0;i<3;i++)active.node.port.onmessage({data:new ArrayBuffer(1024)});
        reply([workers,stopped,opens,closes,frames,!!active.speakers]);
      }
    });
    """)
    ctx=pw.chromium.launch_persistent_context(Path(tmp)/'profile',channel='chromium',headless=True,
        args=['--enable-gpu','--disable-extensions-except='+str(ext),'--load-extension='+str(ext)])
    sw=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    p=ctx.new_page()
    p.goto(sw.url.replace('worker.js','popup.html'))
    p.locator('#toggle:enabled').wait_for()
    mode=p.locator('#captionPosition')
    assert all(abs(mode.bounding_box()[edge]-p.locator('#fontScale').bounding_box()[edge])<1 for edge in ('x','width'))
    assert mode.input_value()=='center'
    sw.evaluate('chrome.storage.local.set({rightScroll:true})')
    p.wait_for_function("()=> document.querySelector('#captionPosition').value==='right'")
    mode.select_option('left')
    p.wait_for_function("async()=> (await chrome.storage.local.get('captionPosition')).captionPosition==='left'")
    sw.evaluate("chrome.storage.local.set({captionPosition:'center'})")
    p.wait_for_function("()=> document.querySelector('#captionPosition').value==='center'")
    print('Popup position preference synchronized and legacy setting migrated')
    p.locator('#tab-language').click()
    groups=p.locator('#target optgroup')
    assert groups.count()==2
    common,all_codes=groups.evaluate_all('gs=>gs.map(g=>Array.from(g.children,o=>o.value))')
    assert common==['zh-Hant','zh-Hans','en','ja','ko']
    assert all_codes==sorted(set(all_codes)) and len(all_codes)==79
    assert p.locator('#target option[value=th]').text_content()=='th · ไทย'
    assert p.locator('#target option').evaluate_all("os=>os.every(o=>o.textContent.startsWith(o.value+' · '))")
    p.locator('#target').click()
    p.wait_for_timeout(200)
    assert p.locator('#target').evaluate("s=>getComputedStyle(s,'::picker(select)').maxHeight")=='144px'
    p.screenshot(path=work/'languages.png',clip=dict(x=0,y=0,width=374,height=425))
    p.evaluate('document.fonts.ready')
    assert p.evaluate("Array.from(document.fonts).some(f=>f.status==='loaded' && f.family.includes('Noto Menu'))")
    assert 'Noto Menu' not in p.locator('#tag').evaluate("e=>getComputedStyle(e).fontFamily")
    assert p.locator('#target option span').evaluate_all("os=>os.every(o=>getComputedStyle(o).fontFamily.includes('Noto Menu'))")
    p.locator('#target option[value=ml]').evaluate("e=>e.scrollIntoView({block:'center'})")
    p.evaluate('document.fonts.ready')
    p.screenshot(path=work/'languages-noto.png',clip=dict(x=0,y=0,width=374,height=425))
    p.keyboard.press('Escape')
    p.select_option('#target','th')
    p.reload()
    p.locator('#toggle:enabled').wait_for()
    assert p.locator('#tag').inner_text()=='ไทย'
    p.locator('#tab-language').click()
    assert p.locator('#target').input_value()=='th'
    p.select_option('#target','zh-Hant')
    p.locator('#tab-termsPane').click()
    p.locator('#members').fill('Alex, Jamie / Jay / J，Kim Min\nTaylor')
    p.locator('#terms').fill('팬미팅 = 粉絲見面會')
    assert p.evaluate('memberList()')==[['Alex'],['Jamie','Jay','J'],['Kim Min'],['Taylor']]
    assert p.evaluate('glossary()')=={'팬미팅':'粉絲見面會'}
    p.reload()
    p.locator('#toggle:enabled').wait_for()
    p.locator('#tab-termsPane').click()
    assert p.locator('#members').input_value().startswith('Alex, Jamie / Jay')
    assert p.locator('#terms').input_value()=='팬미팅 = 粉絲見面會'
    p.locator('body').screenshot(path=work/'members.png')
    p.locator('#members').fill('Alex / Jo, Jamie / jo')
    assert '重複' in p.locator('#saved').inner_text()
    p.locator('#members').fill('')
    p.locator('#terms').fill('')
    p.locator('#tab-style').click()
    assert p.locator('input[type=range]').count()==4
    assert p.locator('#delaySeconds').input_value()=='0'
    p.locator('#delaySeconds').press('End')
    for _ in range(2): p.locator('#delaySeconds').press('ArrowLeft')
    assert p.locator('#speakerColors').is_checked()==False
    assert p.locator('#fontWeight').input_value()=='700'
    p.evaluate("chrome.storage.local.set({bold:false})")
    p.reload()
    p.locator('#toggle:enabled').wait_for()
    assert p.locator('#fontWeight').input_value()=='400'
    assert p.locator('#delaySeconds').input_value()=='8'
    p.locator('body').screenshot(path=work/'delay.png')
    # YouTube's Chinese sample at player height 480. Normal font metrics
    # can round differently by one CSS pixel between Chrome builds.
    assert p.evaluate("""async()=>{
      const a=captionAppearance, span=document.createElement('span');
      span.textContent='字幕外觀範例';
      span.style.display='inline-block';
      document.body.append(span);
      a.apply(span,a.defaults);
      span.offsetHeight;
      await document.fonts.ready;
      const widths=[69,104,139,173,208,243,277], heights=[16,23,31,39,47,54,61];
      const ok=a.sizes.every((n,i)=>{
        span.style.fontSize=a.fontPixels(480,n)+'px';
        return Math.abs(span.offsetWidth-widths[i])<=1 && Math.abs(span.offsetHeight-heights[i])<=1;
      });
      span.remove();
      return ok;
    }""")
    p.locator('#delaySeconds').press('Home')
    for field,key in [('fontWeight','End'),('fontScale','End'),('backgroundAlpha','Home')]:
        p.locator('#'+field).press(key)
    p.wait_for_timeout(100)
    p.reload()
    p.locator('#toggle:enabled').wait_for()
    assert p.evaluate("""()=>{
      const s=getComputedStyle(document.querySelector('#sample'));
      return [s.fontWeight,Math.round(parseFloat(s.fontSize)*100),s.backgroundColor,document.body.scrollWidth]
    }""")==['900',3600,'rgba(8, 8, 8, 0)',374]
    for field,key in [('fontWeight','ArrowLeft'),('fontWeight','ArrowLeft'),('fontScale','Home'),
                      *[('fontScale','ArrowRight')]*2,('backgroundAlpha','End'),('backgroundAlpha','ArrowLeft')]:
        p.locator('#'+field).press(key)
    sw.evaluate("""async()=>{
      await chrome.offscreen.createDocument({url:'audio.html',reasons:['USER_MEDIA','WORKERS'],justification:'Local switch test'});
      const state={active:true,sid:'test',ready:true,tab:12345};
      await chrome.storage.session.set({state});
      const r=await chrome.runtime.sendMessage({target:'off',cmd:'start',sid:'test',members:[['Jamie','Jay']],terms:{},speakerColors:false});
      if(!r.ok)throw Error('start failed');
    }""")
    def probe():
        p.wait_for_timeout(170)
        return p.evaluate("chrome.runtime.sendMessage({probe:true})")
    assert probe()==[0,0,1,0,1,False]
    for tab in ['termsPane','language','api','about','style']:
        p.locator('#tab-'+tab).click()
        assert p.locator('#'+tab).is_visible()
        assert p.locator('section:visible').count()==1
    assert p.locator('#enginePref').input_value()=='auto'
    p.locator('#enginePref').select_option('webgpu')
    p.wait_for_timeout(180)
    p.locator('#speakerColors').check()
    assert probe()==[1,0,1,0,2,True]
    assert p.locator('#speakerStatus').inner_text()=='暖機中'
    p.locator('body').screenshot(path=work/'popup-052.png')
    p.locator('#speakerColors').uncheck()
    assert probe()==[1,1,1,0,3,False]
    p.locator('#speakerColors').check()
    assert probe()==[2,1,1,0,4,True]
    p.locator('#speakerColors').uncheck()
    assert probe()==[2,2,1,0,5,False]
    assert not p.evaluate("chrome.storage.local.get('speakerColors')")['speakerColors']
    assert p.locator('#speakerStatus').inner_text()=='已關閉'
    p.locator('#tab-about').click()
    with p.expect_download(timeout=5000) as download:
        p.locator('#exportLog').click()
    import json
    rows=json.loads(download.value.path().read_bytes())['rows']
    assert sum(row['stage']=='off' for row in rows)==2
    assert rows[-1]['stage']=='off'
    assert 'Jay' not in str(rows) and 'fixture' not in str(rows)
    print('Appearance, persistence and OFF/ON/OFF/ON/OFF passed, 1 translation connection, 5 audio frames')
    ctx.close()
