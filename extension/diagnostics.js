// Offscreen memory only. Never store samples, text, speaker IDs or exception messages.
const speakerLog=[];
function trimSpeakerLog(){
  const cutoff=Date.now()-300000;
  while(speakerLog.length && (speakerLog[0].time<cutoff || speakerLog.length>1200))speakerLog.shift();
}
class SpeakerDiagnostics {
  constructor(delay,report){
    this.delay=delay;
    this.report=report;
    this.started=performance.now();
    this.recent=[];
    this.silentMs=0;
    this.creditMs=0;
    this.rateUntil=this.invalidUntil=0;
    this.stage='worker';
    this.resetCounts();
    this.sample();
    this.timer=setInterval(()=>this.sample(),1000);
  }
  resetCounts(){
    this.times=[];
    this.starts=this.invalidPackets=0;
    this.dropped=this.voiced=this.colored=this.repainted=this.expired=this.cues=this.input=this.nonzero=0;
  }
  progress(stage){
    this.stage=stage;
    this.sample();
  }
  invalidPacket(){
    if(this.finished)return;
    this.invalidPackets++;
    this.invalidUntil=performance.now()+5000;
  }
  packet(){
    this.input+=32;
    this.creditMs+=32;
  }
  skip(ms){
    this.dropped+=ms;
    this.creditMs-=ms;
  }
  begin(){
    this.inFlight=performance.now();
    this.starts++;
    // Account for queued PCM across reporting intervals, including warm-up.
    // Two excess 480 ms steps are enough to flag a sustained mismatch.
    this.creditMs-=480;
    if(this.creditMs<=-960){
      this.rateUntil=this.inFlight+5000;
      this.creditMs=0;
    }
  }
  result(probs){
    const now=performance.now();
    const ms=Math.round(now-this.inFlight);
    this.inFlight=null;
    this.times.push(ms);
    this.recent.push(ms);
    if(this.recent.length>5)this.recent.shift();
    if(probs.some(x=>x>=.6))this.voiced++;
  }
  sample(error){
    const now=performance.now(),engine=this.engine;
    const busyMs=this.inFlight==null?0:Math.round(now-this.inFlight);
    const slow=busyMs>1500 || (this.recent.length>=3 &&
      this.recent.reduce((a,b)=>a+b,0)>480*this.recent.length);
    this.silentMs=this.nonzero || !this.input ? 0 : this.silentMs+this.input;
    const status=error?'失敗':this.stage==='off'?'已關閉':
      now<this.invalidUntil?'音訊格式異常':now<this.rateUntil?'推論頻率異常':
      this.stage!=='ready'?'暖機中':slow?'效能不足':
      !engine?.last || now-engine.last>1500?'等待音訊':
      this.silentMs>=5000?'音訊無聲':
      !this.recent.length?'首輪推論':'運作中';
    const row={time:Date.now(),elapsedMs:Math.round(now-this.started),delayMs:this.delay,
      capture:this.capture,rebind:this.rebind,silentMs:this.silentMs,
      stage:this.stage,status,error,backend:this.backend,fallback:this.fallback,stepMs:this.times,busyMs,
      invalidPackets:this.invalidPackets,startedSteps:this.starts,rateWarning:now<this.rateUntil,
      clockErrorMs:Math.round(engine?.clockErrorMs||0),
      resultAgeMs:engine?.timeline?.frames.length?Math.round(now-engine.timeline.frames.at(-1).at):null,
      bufferedMs:Math.round((engine?.used||0)/16),droppedMs:this.dropped,
      inputMs:this.input,nonzeroMs:this.nonzero,voicedSteps:this.voiced,cues:this.cues,
      immediate:this.colored,repainted:this.repainted,expiredWhite:this.expired};
    this.rebind=undefined;
    speakerLog.push(row);
    trimSpeakerLog();
    this.resetCounts();
    if(status!==this.status || this.backend!==this.reportedBackend){
      this.reportedBackend=this.backend;
      this.status=status;
      this.report(status,this.stage==='off'?'':this.backend);
    }
  }
  finish(error){
    if(this.finished)return;
    this.finished=true;
    clearInterval(this.timer);
    if(!error)this.stage='off';
    this.sample(error);
    this.engine=null;
    clearTimeout(SpeakerDiagnostics.cleanup);
    SpeakerDiagnostics.cleanup=setTimeout(trimSpeakerLog,300100);
  }
}
chrome.runtime.onMessage.addListener((m,sender,reply)=>{
  if(m.cmd!=='speakerLog' || sender.url!==chrome.runtime.getURL('popup.html'))return;
  trimSpeakerLog();
  reply({stepBudgetMs:480,rows:speakerLog});
});
