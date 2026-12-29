(() => {
  function connected() {
    if (globalThis.chrome?.runtime?.id) return true;
    // After a reload Chrome invalidates messaging but leaves old DOM listeners alive.
    if (attached) stop();
    return false;
  }
  async function send(cmd, data = {}) {
    if (!connected()) return;
    const session = host;
    try {
      // sendMessage itself can throw before returning a Promise.
      await chrome.runtime.sendMessage({target:'worker', cmd, ...data});
    } catch (error) {
      if (session !== host || !connected()) return;
      if (cmd !== 'leave') console.warn('聽幕訊息傳送失敗', cmd, error.message);
    }
  }
  const player = () => document.querySelector('#movie_player');
  const showingAd = () => !!player()?.matches('.ad-showing,.ad-interrupting');
  function video(){
    // A paused ad can remain the first "main" video after a pre-roll.
    const videos=Array.from(player()?.querySelectorAll('video') || []);
    const playing=videos.filter(v=>!v.paused && !v.ended && v.readyState>=2);
    const audible=playing.filter(v=>!v.muted && v.volume>0);
    const pool=audible.length?audible:playing.length?playing:videos;
    return pool.find(v=>v.classList.contains('html5-main-video')) || pool[0];
  }
  const key = () => new URL(location.href).searchParams.get('v') || location.pathname;
  const captions = new CaptionWindow();
  const palette = ['#9fe2ff','#ffe496','#a4f5ba','#e4b9ff','#ffb8b1','#91faed','#ffc28a','#c7ceff'];
  let stack, position, motion;
  const painted = new Map();
  let attached, id, host, timeout, observer;
  let container, controlsObserver, controls;
  let nativeCaptions, nativeCaptionObserver, nativeMetrics;
  let timer, epoch, delayed;
  const appearance = {...captionAppearance.defaults};
  function restyle() {
    if (!appearance.speakerColors) {
      for (const item of [...captions.visible,...captions.waiting]) delete item.speaker;
    }
    for (const line of stack?.querySelectorAll('span') || []) {
      styleLine(line);
    }
    if(host && stack){
      const nextPosition=captionAppearance.position(appearance);
      const rolling=nextPosition!=='center';
      const moved=nextPosition!==position;
      if(moved){
        motion?.cancel();
        for(const row of stack.querySelectorAll('.caption-exiting'))row.remove();
        position=nextPosition;
        captions.setRolling(rolling,performance.now());
      }
      Object.assign(host.style,{
        left:position==='right'?'53%':rolling?'2%':'7%',
        right:position==='left'?'53%':rolling?'2%':'7%',
        textAlign:position
      });
      render(!moved);
    }
    layout();
  }
  function layout() {
    if (!container || !host) return;
    const frame = container.getBoundingClientRect();
    if (!frame.width || !frame.height) return;
    host.style.fontSize = captionAppearance.fontPixels(frame.height, appearance.fontScale) + 'px';
    const bar = container.querySelector('.ytp-chrome-bottom');
    if (bar !== controls) {
      if (controls) observer?.unobserve(controls);
      controls = bar;
      if (bar) observer?.observe(bar);
    }
    // Follow the player's own autohide state even if the pointer stays still.
    const showing = !container.classList.contains('ytp-autohide') &&
      (bar ? bar.offsetHeight > 0 : container.matches(':hover'));
    const gap = Math.max(6, frame.height * 0.02);
    let lift = 0;
    if (showing) {
      const progress = container.querySelector('.ytp-progress-bar-container');
      const top = Math.min(bar?.getBoundingClientRect().top ?? frame.bottom - 56,
        progress?.offsetHeight ? progress.getBoundingClientRect().top : frame.bottom);
      lift = Math.max(0, Math.min(frame.height * .45, frame.bottom - top));
    }
    const native = container.querySelector('#ytp-caption-window-container,.ytp-caption-window-container');
    if(native !== nativeCaptions){
      nativeCaptionObserver.disconnect();
      nativeCaptions = native;
      nativeMetrics = null;
      if(native)nativeCaptionObserver.observe(native,{
        subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['class','style','hidden']
      });
    }
    const fallbackBottom = gap + lift;
    let nativeBox;
    for(const segment of native?.querySelectorAll('.ytp-caption-segment') || []){
      const box = Array.from(segment.getClientRects()).at(-1);
      // Match bottom-positioned native cues, including their controls offset.
      if(box?.width && box.height && box.bottom > (nativeBox?.bottom ?? frame.top + frame.height / 2) &&
          box.bottom <= frame.bottom && getComputedStyle(segment).visibility === 'visible'){
        nativeBox = box;
      }
    }
    // Keep the last native baseline through the empty frames between cues.
    if(nativeBox)nativeMetrics = {bottom:frame.bottom-nativeBox.bottom,height:nativeBox.height,fallbackBottom};
    const aligned = nativeMetrics?.fallbackBottom === fallbackBottom;
    const bottom = aligned ? nativeMetrics.bottom : fallbackBottom;
    const lineHeight = aligned ? nativeMetrics.height * captionAppearance.multiplier(appearance.fontScale) + 'px' : '1.42';
    host.style.setProperty('--caption-line-height',lineHeight);
    host.style.transition = !aligned && !matchMedia('(prefers-reduced-motion: reduce)').matches
      ? 'bottom 160ms ease-out' : '';
    host.style.bottom = bottom + 'px';
    // Give the side columns a fixed clipping area so exiting rows have room to fade.
    host.style.height=captions.rolling?Math.max(0,Math.floor(frame.height*.82-bottom))+'px':'';
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !Object.keys(appearance).some(k => changes[k])) return;
    for (const key of Object.keys(appearance)) {
      if (changes[key]) appearance[key] = changes[key].newValue ?? captionAppearance.defaults[key];
    }
    restyle();
  });
  chrome.storage.local.get(captionAppearance.defaults).then(saved => {
    Object.assign(appearance, saved);
    restyle();
  }).catch(error => {
    if (connected()) console.warn('聽幕無法讀取字幕設定', error.message);
  });
  function styleLine(line) {
    captionAppearance.apply(line, appearance);
    line.style.lineHeight='var(--caption-line-height)';
  }
  function addRow() {
    const row = document.createElement('div');
    row.style.lineHeight='0';
    const line = document.createElement('span');
    line.style.cssText = 'display:inline-block;vertical-align:top;max-width:100%;box-sizing:border-box;text-shadow:0 1px 2px black;overflow-wrap:anywhere;white-space:normal';
    styleLine(line);
    row.append(line);
    stack.append(row);
    return row;
  }
  function render(animate = true) {
    clearTimeout(timeout);
    const now = performance.now();
    const next = captions.tick(now);
    const rows = captions.visible;
    for(const [seq,row] of painted){
      if(rows.some(item=>item.seq===seq))continue;
      painted.delete(seq);
      if(!animate){row.remove();continue;}
      row.classList.add('caption-exiting');
      row.setAttribute('aria-hidden','true');
      const fade=row.firstElementChild.animate([{opacity:1},{opacity:0}],{duration:1000,fill:'forwards'});
      fade.onfinish=()=>{
        if(!stack || row.parentNode!==stack)return;
        row.remove();
        if(!stack.childElementCount)host.style.display='none';
      };
    }
    const exiting=stack.querySelectorAll('.caption-exiting');
    for(const row of Array.from(exiting).slice(0,Math.max(0,exiting.length-10)))row.remove();
    const added=[];
    for(const item of rows){
      let row=painted.get(item.seq);
      if(!row){
        row=addRow();
        painted.set(item.seq,row);
        added.push(row);
      }
      const line=row.firstElementChild;
      if(line.textContent!==item.shown.text)line.textContent=item.shown.text;
      line.style.color=(appearance.speakerColors && palette[item.speaker]) || '#fff';
    }
    host.style.display = stack.childElementCount ? 'flex' : 'none';
    if(animate && added.length && !matchMedia('(prefers-reduced-motion: reduce)').matches){
      // Keep the current stack offset when another cue arrives during a scroll.
      const offset=stack.getBoundingClientRect().bottom-host.getBoundingClientRect().bottom;
      const distance=added.reduce((sum,row)=>sum+row.getBoundingClientRect().height,offset);
      motion?.cancel();
      motion=stack.animate([{transform:'translateY('+distance+'px)'},{transform:'translateY(0)'}],
        {duration:210,easing:'ease-out'});
    }
    if (Number.isFinite(next)) timeout = setTimeout(render, Math.max(1, next - now));
  }
  function clear() {
    clearTimeout(timeout);
    captions.reset();
    motion?.cancel();
    stack?.replaceChildren();
    painted.clear();
    if (host) host.style.display = 'none';
  }
  function seek() {
    if(trackSession && (trackSession.ad || showingAd() || !trackSession.track))return;
    delayed?.reset();
    clear();
    send('reset', {epoch: ++epoch});
  }
  function leave() { if (attached) { stop(); send('leave'); } }
  function check() {
    if(!attached)return;
    if(key()!==id || player()!==container)return leave();
    const next=video();
    if(next===attached)return;
    if(delayed)return leave();
    if(!next || showingAd())return;
    attached.removeEventListener('seeking',seek);
    attached=next;
    attached.addEventListener('seeking',seek);
    if(trackSession){
      trackSession.reason='video';
      trackSession.attempts=trackSession.retryAt=0;
    }
  }
  let trackSession;
  function releaseInput(s){
    s.source?.disconnect();
    s.stream?.getTracks().forEach(t=>t.stop());
  }
  function bindInput(s){
    const stream=attached.captureStream();
    try {
      stream.onaddtrack=({track})=>{
        if(track.kind==='video' || s.stream!==stream)track.stop();
      };
      stream.getVideoTracks().forEach(t=>t.stop());
      const track=stream.getAudioTracks()[0];
      if(!track || track.readyState==='ended')throw Error('No audio');
      const source=s.ctx.createMediaStreamSource(new MediaStream([track]));
      source.connect(s.node);
      Object.assign(s,{stream,source,track,bound:attached,src:attached.currentSrc,reason:null});
    } catch(e){
      stream.getTracks().forEach(t=>t.stop());
      throw e;
    }
  }
  function disposeCapture(s){
    const {ctx,node}=s;
    // Invalidate async setup and queued port messages before releasing tracks.
    s.ctx=s.node=null;
    if(node){
      node.port.onmessage=null;
      node.port.close();
      node.disconnect();
    }
    releaseInput(s);
    s.stream=s.source=s.track=s.bound=s.src=null;
    ctx?.close().catch(()=>{});
  }
  function pauseForAd(s){
    clearTimeout(s.settle);
    s.settle=null;
    if(s.ad)return;
    s.ad=true;
    s.adEpoch=++epoch;
    s.attempts=s.retryAt=0;
    s.reason='ad-end';
    s.verifying=false;
    clear();
    disposeCapture(s);
    chrome.runtime.sendMessage({target:'playerPCM',sid:s.sid,adEpoch:s.adEpoch,pause:true}).catch(()=>{});
  }
  function reportCapture(s,ok){
    const reason=s.lastRebind.reason;
    s.lastRebind={time:Date.now(),reason,ok};
    chrome.runtime.sendMessage({target:'playerPCM',sid:s.sid,rebind:{reason,ok}}).catch(()=>{});
  }
  async function buildCapture(s){
    const ctx=s.ctx=new AudioContext({sampleRate:16000});
    try {
      await ctx.audioWorklet.addModule(chrome.runtime.getURL('pcm.js'));
      if(s.ctx!==ctx)return;
      if(showingAd())return pauseForAd(s);
      const node=s.node=new AudioWorkletNode(ctx,'pcm',{channelCount:1,channelCountMode:'explicit'});
      node.port.onmessage=({data})=>{
        if(s.ctx!==ctx || !connected() || s.ad)return;
        s.chunks=(s.chunks||0)+1;
        if(new Int16Array(data).some(x=>x!==0)){
          s.signal=(s.signal||0)+1;
          s.lastSound=performance.now();
          if(s.verifying){
            s.verifying=false;
            reportCapture(s,true);
          }
          if(s.reason==='silence')s.reason=null;
          s.attempts=s.retryAt=0;
        }
        const pcm=btoa(String.fromCharCode(...new Uint8Array(data)));
        chrome.runtime.sendMessage({target:'playerPCM',sid:s.sid,adEpoch:s.adEpoch,pcm}).catch(()=>{});
      };
      node.connect(ctx.destination);
      bindInput(s);
      s.lastSound=performance.now();
      await ctx.resume();
    } catch(e){
      if(s.ctx!==ctx)return;
      disposeCapture(s);
      throw e;
    }
  }
  function monitorInput(){
    if(!connected())return;
    check();
    const s=trackSession;
    if(!s)return;
    if(showingAd())return pauseForAd(s);
    if(s.ad){
      // Ignore short gaps between consecutive ads.
      if(!s.settle)s.settle=setTimeout(()=>{
        s.settle=null;
        if(trackSession!==s || showingAd())return;
        s.ad=false;
        monitorInput();
      },450);
      return;
    }
    const now=performance.now();
    if(!attached.isConnected || attached.paused || attached.ended ||
       attached.seeking || attached.readyState<2 || attached.muted || !attached.volume){
      s.lastSound=now;
      return;
    }
    if(s.ctx && !s.node)return;
    if(s.ctx?.state==='suspended')s.ctx.resume().catch(()=>{});
    if(!s.track)s.reason ||= 'initial';
    else if(s.src!==attached.currentSrc || s.bound!==attached)s.reason ||= 'source';
    else if(s.track.readyState==='ended' || !s.stream.getAudioTracks().includes(s.track))
      s.reason ||= 'track';
    if(!s.reason && now-s.lastSound>=6000)s.reason='silence';
    if(!s.reason || now<s.retryAt || s.attempts>=4)return;
    if(s.verifying)reportCapture(s,false);
    s.lastRebind={time:Date.now(),reason:s.reason,ok:null};
    s.verifying=true;
    s.attempts++;
    s.retryAt=now+2000*2**(s.attempts-1);
    s.reason=null;
    disposeCapture(s);
    buildCapture(s).catch(()=>{
      if(trackSession!==s || s.ad)return;
      reportCapture(s,false);
      s.verifying=false;
      if(s.attempts>=4)send('trackEnded');
    });
  }
  async function captureTrack(sid){
    const s=trackSession={sid,ad:showingAd(),adEpoch:0,attempts:0,retryAt:0};
    if(!s.ad)await buildCapture(s);
    if(trackSession===s)return {waitForMain:!s.track};
  }
  function stop() {
    audioInspector.stop();
    const session=trackSession;
    trackSession=null;
    if(session){clearTimeout(session.settle);disposeCapture(session);}
    delayed?.close();
    delayed=null;
    clearInterval(timer);
    timer = null;
    epoch = 0;
    clear();
    attached?.removeEventListener('seeking', seek);
    attached = null;
    observer?.disconnect();
    controlsObserver?.disconnect();
    nativeCaptionObserver?.disconnect();
    nativeCaptions = null;
    nativeMetrics = null;
    container?.removeEventListener('pointerenter', layout);
    container?.removeEventListener('pointerleave', layout);
    container = controls = null;
    host?.remove();
    host = stack = motion = null;
    position = null;
    document.removeEventListener('yt-navigate-finish', check);
    window.removeEventListener('pagehide', leave);
  }
  function start() {
    stop();
    attached = video();
    if (!attached) return;
    id = key();
    attached.addEventListener('seeking', seek);
    document.addEventListener('yt-navigate-finish', check);
    window.addEventListener('pagehide', leave);
    host = document.createElement('div');
    host.style.cssText = 'position:absolute;left:7%;right:7%;bottom:2%;z-index:55;text-align:center;pointer-events:none;overflow:hidden;display:none';
    const root = host.attachShadow({mode:'closed'});
    Object.assign(host.style,{flexDirection:'column',justifyContent:'flex-end'});
    stack=document.createElement('div');
    stack.className='caption-stack';
    stack.style.cssText='position:relative;flex:none';
    root.append(stack);
    restyle();
    container = player();
    container.append(host);
    observer = new ResizeObserver(layout);
    observer.observe(container);
    nativeCaptionObserver = new MutationObserver(layout);
    controlsObserver = new MutationObserver(()=>{
      layout();
      if(trackSession && showingAd())pauseForAd(trackSession);
      else if(trackSession?.ad)monitorInput();
    });
    controlsObserver.observe(container, {attributes:true, attributeFilter:['class'], childList:true});
    container.addEventListener('pointerenter', layout);
    container.addEventListener('pointerleave', layout);
    layout();
  }
  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (m.cmd === 'check') return reply(!!video());
    if (m.cmd === 'start') {
      start();
      if (!attached) return reply(false);
      // An idle video may not fire another media event after extension reload.
      if (m.delay) delayed=new DelayedVideo(attached,container,m.delay,()=>send('videoFailed'));
      timer = setInterval(monitorInput, 1000);
      audioInspector.start(()=>{
        const s=trackSession;
        const chunks=s?.chunks||0;
        const signal=s?.signal||0;
        if(s)s.chunks=s.signal=0;
        return {sid:m.sid,chunks,signal,enabled:s?.track?.enabled,adGate:s?.ad,attempts:s?.attempts,direct:!!m.direct,ad:showingAd(),selected:attached,bound:s?.bound,
          track:s?.track?.readyState || '未連接',muted:s?.track?.muted,context:s?.ctx?.state,
          changed:s?.src!==s?.bound?.currentSrc,rebind:s?.lastRebind};
      });
      if(m.direct){
        captureTrack(m.sid).then(result=>reply(result || false),()=>{stop();reply(false);});
        return true;
      }
    }
    if (m.cmd === 'stop') stop();
    if (m.cmd === 'caption' && attached && m.epoch === epoch) {
      check();
      if (!attached) return reply(false);
      if (!appearance.speakerColors && m.colorOnly) return reply(true);
      captions.push(appearance.speakerColors ? m : {...m,speaker:null}, performance.now());
      render();
    }
    reply(true);
  });
})();
