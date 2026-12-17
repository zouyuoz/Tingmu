let active;
function notify(s, cmd, data = {}) {
  if (active === s) chrome.runtime.sendMessage({target:'worker', sid:s.sid, cmd, ...data}).catch(() => {});
}
function close() {
  const s = active;
  active = null;
  if (!s) return;
  clearTimeout(s.next);
  clearInterval(s.idleTimer);
  s.connection?.close();
  s.speakers?.stop();
  s.key = null;
  s.queue.length = 0;
  s.text.reset();
  if (s.node) s.node.port.onmessage = null;
  s.stream?.getTracks().forEach(track => track.stop());
  s.mixer?.flush();
  clip.finish();
  s.monitor?.close();
  s.ctx?.close();
}
function fail(s, message) {
  if (active !== s) return;
  notify(s, 'error', {message});
  close();
}
async function capture(m, s) {
    s.stream = await navigator.mediaDevices.getUserMedia({
      audio: {mandatory:{chromeMediaSource:'tab', chromeMediaSourceId:m.streamId}}, video:false
    });
    s.stream.getAudioTracks()[0].onended = () => fail(s, '分頁已停止播放。');
    s.monitor = new AudioContext();
    s.mixer=new VoiceMixer(s.monitor,s.monitor.createMediaStreamSource(s.stream),m.mix);
    await s.monitor.resume();
    s.ctx = new AudioContext({sampleRate:16000});
    await s.ctx.audioWorklet.addModule('pcm.js');
    s.node = new AudioWorkletNode(s.ctx, 'pcm', {channelCount:1, channelCountMode:'explicit'});
    s.ctx.createMediaStreamSource(s.stream).connect(s.node).connect(s.ctx.destination);
    await s.ctx.resume();
}

function schedule(s, delay) {
  clearTimeout(s.next);
  s.connection?.close();
  s.ready = false;
  s.used = 0;
  notify(s, 'reconnecting');
  s.next = setTimeout(() => open(s), delay);
}
function open(s) {
  if (active !== s) return;
  s.connection = gemini.connect(s.key, s.terms, {
    target:s.target, members:s.members,
    ready() {
      s.ready = s.started = true;
      s.lastAudio = performance.now();
      for (const frame of s.queue) s.connection.send(frame);
      s.queue.length = 0;
      notify(s, 'ready');
    },
    content(data) {
      if(active!==s)return;
      s.text.accept(data);
      s.mixer?.accept(data);
    },
    end(code) {
      if (active !== s) return;
      const now = performance.now();
      if (s.started && (code === 'renew' || code === 'network') && now - s.lastRetry > 30000) {
        s.lastRetry = now;
        s.text.emit(true);
        return schedule(s, code === 'renew' ? 0 : 450);
      }
      fail(s, gemini.messages[code] || gemini.messages.network);
    }
  });
}
function speakerMode(s, enabled) {
  if (!enabled) {
    s.speakers?.stop();
    s.speakers = null;
    return;
  }
  if (s.speakers || s !== active) return;
  // ONNX Runtime, the model and the GPU session live only in this worker.
  try {
    const engine = new LocalSpeakers((seq,speaker) => {
      if (s.speakers === engine) notify(s,'caption',{
        payload:{colorOnly:true,epoch:s.epoch,seq,speaker}
      });
    });
    s.speakers = engine;
  } catch { s.speakers = null; }
}
async function start(m) {
  close();
  const s = active = {
    sid:m.sid, target:m.targetLanguage, terms:m.terms, members:m.members, epoch:0, ready:false, lastRetry:-Infinity,
    frame:new Uint8Array(3072), used:0, queue:[]
  };
  s.text = new LiveText(msg => notify(s, 'caption', {payload:{
    ...msg, epoch:s.epoch, speaker:s.speakers?.cue(msg.seq) ?? null
  }}));
  try {
    s.key = await keyStore.read();
    if (!s.key) {
      close();
      return {ok:false, error:gemini.messages.missing};
    }
    await capture(m, s);
    s.node.port.onmessage = ({data}) => {
      if (active !== s) return;
      s.frame.set(new Uint8Array(data), s.used);
      s.speakers?.feed(data);
      s.used += data.byteLength;
      if (s.used < s.frame.length) return;
      s.used = 0;
      if (s.frame.some(byte => byte !== 0)) s.lastAudio = performance.now();
      if (s.ready) s.connection.send(s.frame);
      else {
        // Keep at most ~2 seconds of current audio during setup or renewal.
        if (s.queue.length >= 20) s.queue.shift();
        s.queue.push(s.frame.slice());
      }
    };
    s.idleTimer = setInterval(() => {
      if (s.ready && performance.now() - s.lastAudio > 180000) fail(s, gemini.messages.silence);
    }, 5000);
    open(s);
    speakerMode(s, m.speakerColors === true);
    return {ok:true};
  } catch {
    close();
    return {ok:false, error:'無法啟動分頁音訊，請重新整理 YouTube 再試。'};
  }
}
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if(m.target==='clip' && sender.url===chrome.runtime.getURL('popup.html')){
    if(m.cmd==='record' && active?.mixer && !clip.size)clip.start();
    if(m.cmd==='finish')clip.finish();
    if(m.cmd==='clear')clip.clear();
    reply({recording:clip.recording,url:clip.url,seconds:clip.size/(2*clip.rate)||0});
    return;
  }
  if (m.target !== 'off' || sender.url !== chrome.runtime.getURL('worker.js')) return;
  if (m.cmd === 'start') {
    start(m).then(reply);
    return true;
  }
  if (m.cmd === 'stop') close();
  if(m.cmd==='mix' && active && m.sid===active.sid)active.mixer?.set(m.mix);
  if (m.cmd === 'speakerColors' && active && m.sid === active.sid)
    speakerMode(active, m.enabled === true);
  if (m.cmd === 'reset' && active && m.epoch > active.epoch) {
    active.epoch = m.epoch;
    active.mixer?.flush();
    active.text.reset();
    active.speakers?.reset();
    active.queue.length = 0;
    // Coalesce scrubbing, discard stale callbacks, and reset Google context.
    schedule(active, 250);
  }
  reply(true);
});
