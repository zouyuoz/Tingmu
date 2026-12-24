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
  const video = () => player()?.querySelector('video');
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
    const base = Math.max(16, Math.min(64, frame.width * 0.028));
    host.style.fontSize = base * captionAppearance.multiplier(appearance.fontScale) + 'px';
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
    delayed?.reset();
    clear();
    send('reset', {epoch: ++epoch});
  }
  function leave() { if (attached) { stop(); send('leave'); } }
  function check() { if (attached && (key() !== id || video() !== attached)) leave(); }
  let trackSession;
  async function captureTrack(sid){
    const stream=attached.captureStream();
    const session=trackSession={stream};
    stream.getVideoTracks().forEach(t=>t.stop());
    const track=stream.getAudioTracks()[0];
    if(!track)throw Error('No audio');
    track.onended=()=>{if(trackSession===session)send('trackEnded');};
    const ctx=session.ctx=new AudioContext({sampleRate:16000});
    await ctx.audioWorklet.addModule(chrome.runtime.getURL('pcm.js'));
    if(trackSession!==session)return;
    const node=new AudioWorkletNode(ctx,'pcm',{channelCount:1,channelCountMode:'explicit'});
    node.port.onmessage=({data})=>{
      if(trackSession!==session || !connected())return;
      const pcm=btoa(String.fromCharCode(...new Uint8Array(data)));
      chrome.runtime.sendMessage({target:'playerPCM',sid,pcm}).catch(()=>{});
    };
    ctx.createMediaStreamSource(stream).connect(node).connect(ctx.destination);
    await ctx.resume();
  }
  function stop() {
    const session=trackSession;
    trackSession=null;
    session?.stream.getTracks().forEach(t=>t.stop());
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
    line.style.cssText = 'font-family:"Microsoft JhengHei",sans-serif;line-height:1.52;padding:.07em .26em;box-decoration-break:clone;-webkit-box-decoration-break:clone;text-shadow:0 1px 2px black;overflow-wrap:anywhere;white-space:normal';
    lines = [line, line.cloneNode()];
    restyle();
    for (const span of lines) {
      const row = document.createElement('div');
      row.append(span);
      root.append(row);
    }
    container = player();
    container.append(host);
    observer = new ResizeObserver(layout);
    observer.observe(container);
    controlsObserver = new MutationObserver(layout);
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
      timer = setInterval(connected, 1000);
      if(m.direct){
        captureTrack(m.sid).then(()=>reply(true),()=>{stop();reply(false);});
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
