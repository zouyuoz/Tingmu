let active;
// Both capture paths deliver 32 ms of mono signed PCM16 at 16 kHz.
const packetBytes=512*Int16Array.BYTES_PER_ELEMENT;
function decodePlayerPCM(encoded){
  if(typeof encoded!=='string' || encoded.length!==4*Math.ceil(packetBytes/3))return null;
  try{
    // Pass the buffer, not the byte view: Int16Array(view) widens each byte.
    return Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer;
  }catch{return null;}
}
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
  s.playout?.close();
  s.key = null;
  s.queue.length = 0;
  s.text.reset();
  s.receive=null;
  if (s.node) s.node.port.onmessage = null;
  s.stream?.getTracks().forEach(track => track.stop());
  s.monitor?.close();
  s.ctx?.close();
}
function fail(s, message) {
  if (active !== s) return;
  notify(s, 'error', {message});
  close();
}
function monitor(s){
  s.source.disconnect();
  s.delayNode?.disconnect();
  if(!s.delay)return s.source.connect(s.monitor.destination);
  s.delayNode=s.monitor.createDelay(11);
  s.delayNode.delayTime.value=s.delay/1000;
  s.source.connect(s.delayNode).connect(s.monitor.destination);
}
async function capture(m, s) {
    s.stream = await navigator.mediaDevices.getUserMedia({
      audio: {mandatory:{chromeMediaSource:'tab', chromeMediaSourceId:m.streamId}}, video:false
    });
    s.stream.getAudioTracks()[0].onended = () => fail(s, '分頁已停止播放。');
    s.monitor = new AudioContext();
    s.source=s.monitor.createMediaStreamSource(s.stream);
    monitor(s);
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
// Count only successful WebSocket submissions. Never retain PCM in diagnostics.
function peak16(buffer){
  let peak=0;
  for(const value of new Int16Array(buffer))peak=Math.max(peak,Math.abs(value));
  return peak;
}
function submit(s,frame){
  if(s.connection.send(frame)===true){
    s.meter.sent++;
    s.meter.output=Math.max(s.meter.output,peak16(frame.buffer));
  }
}
function meter(){
  return {packets:0,peak:0,sent:0,output:0,since:performance.now()};
}
function snapshot(s){
  const m=s.meter,now=performance.now();
  s.meter=meter();
  const level=(n,peak)=>!n?'無封包':peak?Math.round(20*Math.log10(peak/32768)):'全零';
  const track=s.stream?.getAudioTracks()[0];
  return {ms:Math.round(now-m.since),packets:m.packets,peak:level(m.packets,m.peak),
    sent:m.sent,output:level(m.sent,m.output),ready:s.ready,wait:!!s.waitForMain,
    textAge:s.lastText==null?null:Math.round(now-s.lastText),
    track:track?.readyState,muted:track?.muted,context:s.ctx?.state};
}
function pausePlayer(s,epoch){
  clearTimeout(s.next);
  s.connection?.close();
  s.connection=null;
  s.adEpoch=s.epoch=epoch;
  s.waitForMain=true;
  s.ready=s.started=false;
  s.lastRetry=-Infinity;
  s.lastText=null;
  s.used=s.queue.length=0;
  s.text.reset();
  // Keep the loaded worker and native port. The next first window resets
  // the model's streaming cache, including arrival-order speaker colors.
  s.speakers?.reset();
  notify(s,'waitingForMain');
}
function open(s) {
  if (active !== s || s.waitForMain) return;
  s.connection = gemini.connect(s.key, s.terms, {
    target:s.target, members:s.members, sourceText:!!s.delay,
    ready() {
      s.ready = s.started = true;
      s.lastAudio = performance.now();
      for (const frame of s.queue) submit(s,frame);
      s.queue.length = 0;
      notify(s, 'ready');
    },
    content: data => {
      if(data.outputTranscription?.text)s.lastText=performance.now();
      s.playout?.input(data.inputTranscription,performance.now());
      s.text.accept(data);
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
    notify(s,'speakerStatus',{value:'已關閉'});
    return;
  }
  if (s.speakers || s !== active) return;
  const diag=new SpeakerDiagnostics(s.delay,(value,backend)=>notify(s,'speakerStatus',{value,backend}));
  diag.capture=s.directTab?'player':'tab';
  try {
    const engine = new LocalSpeakers((seq,speaker) => {
      if (s.speakers === engine) notify(s,'caption',{
        payload:{colorOnly:true,epoch:s.epoch,seq,speaker}
      });
    },s.delay,diag,s.enginePref);
    s.speakers = engine;
  } catch { diag.finish('worker-create'); s.speakers = null; }
}
async function start(m) {
  close();
  const s = active = {
    meter:meter(),tab:m.tab,delay:m.delay||0, sid:m.sid, target:m.targetLanguage, terms:m.terms, members:m.members, epoch:0, ready:false, lastRetry:-Infinity,
    frame:new Uint8Array(3072), used:0, queue:[]
  };
  const publish=msg=>notify(s,'caption',{payload:{...msg,epoch:s.epoch}});
  s.text = new LiveText(msg=>{
    if(s.playout)s.playout.push(msg);
    else publish({...msg,speaker:s.speakers?.cue(msg.seq) ?? null});
  });
  try {
    s.key = await keyStore.read();
    if (!s.key) {
      close();
      return {ok:false, error:gemini.messages.missing};
    }
    if(m.direct)s.directTab=m.tab;
    else await capture(m, s);
    if(s.delay)s.playout=new PlayoutQueue(s.delay,publish,
      (at,seq)=>s.speakers?.cue(seq,at) ?? null,
      ()=>fail(s,'無法載入語音偵測，請將延遲設成 0 秒再試。'));
    s.waitForMain=m.direct && (m.waitForMain || !!s.adEpoch);
    s.receive = ({data}) => {
      if (active !== s) return;
      if(!(data instanceof ArrayBuffer) || data.byteLength!==packetBytes){
        s.speakers?.diag?.invalidPacket();
        return;
      }
      const level=peak16(data);
      s.meter.packets++;
      s.meter.peak=Math.max(s.meter.peak,level);
      if(s.waitForMain){
        if(!level)return;
        s.waitForMain=false;
        open(s);
      }
      s.frame.set(new Uint8Array(data), s.used);
      s.playout?.feed(data,performance.now());
      s.speakers?.feed(data);
      s.used += data.byteLength;
      if (s.used < s.frame.length) return;
      s.used = 0;
      if (s.frame.some(byte => byte !== 0)) s.lastAudio = performance.now();
      if (s.ready) submit(s,s.frame);
      else {
        // Keep at most ~2 seconds of current audio during setup or renewal.
        if (s.queue.length >= 20) s.queue.shift();
        s.queue.push(s.frame.slice());
      }
    };
    if(s.node)s.node.port.onmessage=s.receive;
    s.idleTimer = setInterval(() => {
      if (s.ready && performance.now() - s.lastAudio > 180000) fail(s, gemini.messages.silence);
    }, 5000);
    if(!s.waitForMain)open(s);
    s.enginePref=m.enginePref;
    speakerMode(s, m.speakerColors === true);
    return {ok:true};
  } catch {
    close();
    return {ok:false, error:'無法啟動分頁音訊，請重新整理 YouTube 再試。'};
  }
}
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if(m.target==='audioStats'){
    if(active && sender.tab?.id===active.tab && sender.frameId===0 && m.sid===active.sid)
      reply({...snapshot(active),audible:sender.tab.audible,tabMuted:sender.tab.mutedInfo?.muted});
    return;
  }
  if(m.target==='playerPCM'){
    if(active?.directTab && sender.tab?.id===active.directTab && sender.frameId===0 &&
       m.sid===active.sid){
      if(m.rebind){
        const diag=active.speakers?.diag;
        if(diag)diag.rebind=m.rebind;
        return;
      }
      // The first fresh packet also handles an ad starting during setup.
      const adEpoch=m.adEpoch||0;
      if(adEpoch>(active.adEpoch||0) && adEpoch>active.epoch)pausePlayer(active,adEpoch);
      if(m.pause || adEpoch!==(active.adEpoch||0))return;
      active.receive?.({data:decodePlayerPCM(m.pcm)});
    }
    return;
  }
  if (m.target !== 'off' || sender.url !== chrome.runtime.getURL('worker.js')) return;
  if (m.cmd === 'start') {
    start(m).then(reply);
    return true;
  }
  if (m.cmd === 'stop') close();
  if (m.cmd === 'speakerColors' && active && m.sid === active.sid) {
    if(active.enginePref!==m.enginePref){
      active.speakers?.stop();
      active.speakers=null;
      active.enginePref=m.enginePref;
    }
    speakerMode(active, m.enabled === true);
  }
  if (m.cmd === 'reset' && active && m.epoch > active.epoch) {
    active.epoch = m.epoch;
    active.text.reset();
    active.playout?.reset();
    if(active.source && active.delay)monitor(active);
    active.speakers?.reset();
    active.queue.length = 0;
    // Coalesce scrubbing, discard stale callbacks, and reset Google context.
    if(!active.waitForMain)schedule(active, 250);
  }
  reply(true);
});
