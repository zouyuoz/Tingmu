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
    this.stage='worker';
    this.resetCounts();
    this.sample();
    this.timer=setInterval(()=>this.sample(),1000);
  }
  resetCounts(){
    this.times=[];
    this.dropped=this.voiced=this.colored=this.repainted=this.expired=this.cues=this.input=this.nonzero=0;
  }
  progress(stage){
    this.stage=stage;
    this.sample();
  }
  begin(){this.inFlight=performance.now();}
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
    const status=error?'失敗':this.stage==='off'?'已關閉':
      this.stage!=='ready'?'暖機中':slow?'效能不足':
      !engine?.last || now-engine.last>1500?'等待音訊':
      !this.recent.length?'首輪推論':'運作中';
    const row={time:Date.now(),elapsedMs:Math.round(now-this.started),delayMs:this.delay,
      stage:this.stage,status,error,stepMs:this.times,busyMs,
      bufferedMs:Math.round((engine?.used||0)/16),droppedMs:this.dropped,
      inputMs:this.input,nonzeroMs:this.nonzero,voicedSteps:this.voiced,cues:this.cues,
      immediate:this.colored,repainted:this.repainted,expiredWhite:this.expired};
    speakerLog.push(row);
    trimSpeakerLog();
    this.resetCounts();
    if(status!==this.status){
      this.status=status;
      this.report(status);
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
