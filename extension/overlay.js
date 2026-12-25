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
  let attached, id, host, lines = [], timeout, observer;
  let container, controlsObserver, controls;
  let timer, epoch, delayed;
  const appearance = {...captionAppearance.defaults};
  function restyle() {
    if (!appearance.speakerColors) {
      for (const item of [...captions.visible,...captions.waiting]) delete item.speaker;
    }
    for (const line of lines) {
      captionAppearance.apply(line, appearance);
      if (!appearance.speakerColors) line.style.color = '#fff';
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
    const gap = Math.max(6, Math.round(frame.height * 0.015));
    let lift = 0;
    if (showing) {
      const progress = container.querySelector('.ytp-progress-bar-container');
      const top = Math.min(bar?.getBoundingClientRect().top ?? frame.bottom - 56,
        progress?.offsetHeight ? progress.getBoundingClientRect().top : frame.bottom);
      lift = Math.max(0, Math.min(frame.height * .45, frame.bottom - top));
    }
    host.style.bottom = Math.round(gap + lift) + 'px';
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
  function render() {
    clearTimeout(timeout);
    const now = performance.now();
    const next = captions.tick(now);
    const rows = captions.visible;
    host.style.display = rows.length ? 'block' : 'none';
    lines.forEach((line, i) => {
      const msg = rows[i]?.shown;
      line.parentNode.hidden = !msg;
      if (line.textContent !== (msg?.text || '')) line.textContent = msg?.text || '';
      line.style.color = (appearance.speakerColors && palette[rows[i]?.speaker]) || '#fff';
    });
    if (Number.isFinite(next)) timeout = setTimeout(render, Math.max(1, next - now));
  }
  function clear() {
    clearTimeout(timeout);
    captions.reset();
    if (host) host.style.display = 'none';
    for (const line of lines) line.textContent = '';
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
    if(trackSession)trackSession.reason='video';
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
      releaseInput(s);
      Object.assign(s,{stream,source,track,bound:attached,src:attached.currentSrc,reason:null});
    } catch(e){
      stream.getTracks().forEach(t=>t.stop());
      throw e;
    }
  }
  // A captured stream can replace its audio track without changing the
  // video element. A Web Audio source still reads the original track.
  function monitorInput(){
    if(!connected())return;
    check();
    const s=trackSession;
    if(!s?.node)return;
    const ad=showingAd();
    if(s.ad && !ad){
      s.reason='ad-end';
      s.attempts=s.retryAt=0;
    }
    s.ad=ad;
    const now=performance.now();
    if(ad || !attached.isConnected || attached.paused || attached.ended ||
       attached.seeking || attached.readyState<2 || attached.muted || !attached.volume){
      s.lastSound=now;
      return;
    }
    if(s.ctx.state==='suspended')s.ctx.resume().catch(()=>{});
    if(!s.track)s.reason ||= 'initial';
    else if(s.src!==attached.currentSrc)s.reason ||= 'source';
    if(s.track && (s.track.readyState==='ended' || !s.stream.getAudioTracks().includes(s.track)))
      s.reason ||= 'track';
    // Digital silence can be genuine. Back off until sound returns.
    if(!s.reason && now-s.lastSound>=6000 && s.attempts<4)s.reason='silence';
    if(!s.reason || now<s.retryAt)return;
    const reason=s.reason;
    s.attempts++;
    s.retryAt=now+Math.min(30000,2000*2**(s.attempts-1));
    let ok=false;
    try { bindInput(s); ok=true; s.lastSound=now; }
    catch { /* Metadata and audio tracks may become ready separately. */ }
    s.lastRebind={time:Date.now(),reason,ok};
    chrome.runtime.sendMessage({target:'playerPCM',sid:s.sid,rebind:{reason,ok}}).catch(()=>{});
  }
  async function captureTrack(sid){
    const session=trackSession={sid,ad:showingAd(),lastSound:performance.now(),attempts:0,retryAt:0};
    const ctx=session.ctx=new AudioContext({sampleRate:16000});
    await ctx.audioWorklet.addModule(chrome.runtime.getURL('pcm.js'));
    if(trackSession!==session)return;
    const node=new AudioWorkletNode(ctx,'pcm',{channelCount:1,channelCountMode:'explicit'});
    session.node=node;
    node.port.onmessage=({data})=>{
      if(trackSession!==session || !connected())return;
      session.chunks=(session.chunks||0)+1;
      const signal=new Int16Array(data).some(x=>x!==0);
      if(signal)session.signal=(session.signal||0)+1;
      if(session.ad)return;
      if(signal){
        session.lastSound=performance.now();
        session.attempts=0;
        if(session.reason==='silence')session.reason=null;
        if(!session.reason)session.retryAt=0;
      }
      const pcm=btoa(String.fromCharCode(...new Uint8Array(data)));
      chrome.runtime.sendMessage({target:'playerPCM',sid,pcm}).catch(()=>{});
    };
    node.connect(ctx.destination);
    if(!session.ad && !showingAd())bindInput(session);
    await ctx.resume();
    return {waitForMain:!session.track};
  }
  function stop() {
    audioInspector.stop();
    const session=trackSession;
    trackSession=null;
    if(session)releaseInput(session);
    session?.ctx?.close();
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
    container?.removeEventListener('pointerenter', layout);
    container?.removeEventListener('pointerleave', layout);
    container = controls = null;
    host?.remove();
    host = null;
    lines = [];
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
    host.style.cssText = 'position:absolute;left:7%;right:7%;bottom:1.5%;z-index:55;text-align:center;pointer-events:none;display:none';
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) host.style.transition = 'bottom 160ms ease-out';
    const root = host.attachShadow({mode:'closed'});
    const line = document.createElement('span');
    line.style.cssText = 'display:inline-block;vertical-align:top;max-width:100%;box-sizing:border-box;text-shadow:0 1px 2px black;overflow-wrap:anywhere;white-space:normal';
    lines = [line, line.cloneNode()];
    restyle();
    for (const span of lines) {
      const row = document.createElement('div');
      row.style.lineHeight='0';
      row.append(span);
      root.append(row);
    }
    container = player();
    container.append(host);
    observer = new ResizeObserver(layout);
    observer.observe(container);
    controlsObserver = new MutationObserver(()=>{
      layout();
      if(trackSession && showingAd())trackSession.ad=true;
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
          track:s?.track?.readyState || '未連接',muted:s?.track?.muted,context:s?.ctx.state,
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
