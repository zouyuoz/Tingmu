// Audio clock in milliseconds, based on the original 16 kHz capture.
// Live Translate has no word times, so anchor each cue to its first text arrival.
const maxForwardSlewMs=24; // A heavily throttled capture can deliver only 640 ms of PCM per second.
const maxStepSlewMs=15*maxForwardSlewMs+1;

class SpeakerTimeline {
  constructor() {
    this.frames = [];
    this.smooth = new Float32Array(8);
    this.on = new Uint8Array(8);
    this.streak = new Uint8Array(8);
  }
  add(at, probs) {
    // Don't smooth across missing audio after a GPU backlog.
    const last=this.frames.at(-1);
    // Spread positive clock correction across this block instead of
    // inserting a false pause between adjacent 480 ms inference steps.
    const gap=last ? at-last.at-10 : 0;
    const stretch=gap>0 && gap<=maxStepSlewMs ? gap : 0;
    if (gap>maxStepSlewMs) {
      this.on.fill(0);
      this.streak.fill(0);
      this.smooth.fill(0);
    }
    for (let i=0;i<probs.length;i+=8) {
      const row = {at:at+i/8*10-stretch*(1-i/probs.length), mask:0};
      for (let k=0;k<8;k++) {
        const q = this.smooth[k] = .7*this.smooth[k]+.3*probs[i+k];
        const active = this.on[k];
        const n = active ? 8 : 4;
        if (active ? q<.35 : q>=.60) this.streak[k]++;
        else this.streak[k]=0;
        if (this.streak[k]===n) {
          this.on[k]=1-active;
          this.streak[k]=0;
          for (let j=1;j<n;j++) {
            const prev=this.frames.at(-j);
            if (this.on[k]) prev.mask|=1<<k;
            else prev.mask&=~(1<<k);
          }
        }
        if (this.on[k]) row.mask|=1<<k;
      }
      this.frames.push(row);
    }
    if (this.frames.length>3000) this.frames.splice(0,this.frames.length-3000);
  }
  // A scheduled cue already has an estimated source time. Vote on the
  // original frames for that utterance, never the current live speaker.
  atSource(start) {
    const votes=new Uint16Array(8);
    let total=0;
    for(let i=this.frames.length-1;i>=0;i--){
      const {at,mask}=this.frames[i];
      if(at<start)break;
      if(at>start+450 || !mask)continue;
      total++;
      if(!(mask & (mask-1)))votes[31-Math.clz32(mask)]++;
    }
    const best=Math.max(...votes);
    return best>=10 && best>=.7*total ? votes.indexOf(best) : null;
  }
  speaker(arrival) {
    const center=arrival-1850;
    const rows=this.frames, last=rows.at(-1);
    if (!last || last.at<center-100) return null;
    // Translation lag varies. Find a sustained, isolated speech onset near
    // the expected source time, including onsets after a pause. Never pick
    // a new speaker simply because it is the most recent active channel.
    let anchor=null, distance=Infinity, ambiguous=false;
    for (let i=rows.length-1;i>=0 && rows[i].at>=center-440;i--) {
      const {at,mask}=rows[i];
      if (at>center+850 || !mask || (mask & (mask-1)) || rows[i-1]?.mask===mask) continue;
      const gap=i && at-rows[i-1].at>30;
      if (gap) continue;
      let quiet=0;
      for (let j=i-1;j>=0 && !rows[j].mask && quiet<18;j--) quiet++;
      if (i && quiet<18 && Math.abs(at-center)>280) continue;
      let stable=0;
      for(let j=i;j<rows.length && rows[j].at<at+160;j++){
        if(rows[j].mask!==mask)continue;
        const next=rows[j+1]?.at ?? rows[j].at+10;
        const frameDuration=next-rows[j].at;
        stable+=frameDuration>30 ? 10 : Math.min(frameDuration,at+160-rows[j].at);
      }
      if(stable<120)continue;
      const d=Math.abs(at-center);
      if (anchor && anchor.mask!==mask && Math.abs(distance-d)<150) ambiguous=true;
      if (d<distance) {anchor=rows[i];distance=d}
    }
    if (ambiguous) return null;
    // For continuation, require activity beyond the estimated phrase start.
    // A previous turn followed by silence must not lend its color to a fast reply.
    const start=anchor ? anchor.at : center-120;
    const end=anchor ? anchor.at+380 : center+480;
    const votes=new Uint16Array(8);
    let count=0,mixed=0,latest=-Infinity;
    for (let i=rows.length-1;i>=0;i--) {
      const {at,mask}=rows[i];
      if (at<start) break;
      if (!mask || at>end) continue;
      latest=Math.max(latest,at);
      count++;
      if (mask & (mask-1)) mixed++;
      else votes[31-Math.clz32(mask)]++;
    }
    if (!anchor && latest<center+240) return null;
    const best=Math.max(...votes);
    const winner=votes.indexOf(best);
    if (anchor && anchor.mask!==(1<<winner)) return null;
    return best>=12 && best>=count*.78 && mixed<=count*.15 ? winner : null;
  }
}

class LocalSpeakers {
  constructor(paint,delay=0,diag=null,mode='webgpu') {
    this.diag=diag;
    if(diag)diag.engine=this;
    // Preserve the matching original PCM while WebGPU compiles or catches up.
    this.limit=24576+512*Math.ceil(delay/32);
    this.paint=paint;
    this.run=0;
    this.reset();
    this.mode=mode;
    this.launch();
  }
  launch(){
    const diag=this.diag;
    try {
      this.worker=this.mode==='webgpu'?new Worker('diar/infer.js'):new NativeSpeakerWorker(this.mode);
    } catch {
      if(this.mode!=='auto')throw Error('Engine unavailable');
      this.mode='webgpu';
      return this.launch();
    }
    if(diag)diag.backend=this.mode==='webgpu'?'WebGPU':this.mode.toUpperCase();
    const worker=this.worker;
    this.worker.onerror=()=>this.stop('worker-error');
    this.worker.onmessageerror=()=>this.stop('message-error');
    this.worker.onmessage=({data:m})=>{
      if (worker!==this.worker) return;
      if(m.engine && diag)diag.backend=m.warming?'GPU · NPU 暖機':m.engine;
      if (m.type==='progress') return diag?.progress(m.stage);
      if (m.type==='failed') return this.stop(m.reason||'inference');
      clearTimeout(this.watch);
      if (m.type==='ready') { this.ready=true; diag?.progress('ready'); this.pump(); return; }
      diag?.result(m.probs);
      this.busy=false;
      if (m.run===this.run) {
        this.timeline.add(m.at,m.probs);
        for (const [seq,cue] of this.cues) {
          if (cue.speaker!=null || performance.now()-cue.at>650) continue;
          cue.speaker=cue.source==null?this.timeline.speaker(cue.at):this.timeline.atSource(cue.source);
          if (cue.speaker!=null) { if(diag)diag.repainted++; this.paint(seq,cue.speaker); }
        }
      }
      this.pump();
    };
    this.watch=setTimeout(()=>this.stop('boot-timeout'),120000);
  }
  reset() {
    this.run++;
    if(this.diag)this.diag.creditMs=0;
    this.timeline=new SpeakerTimeline();
    this.cues=new Map();
    this.buffer=new Int16Array(this.limit+8192);
    this.used=0;
    this.first=true;
    this.last=0;
    this.clockErrorMs=0;
  }
  stop(error) {
    if(error && this.mode==='auto' && this.worker){
      this.worker.terminate();
      clearTimeout(this.watch);
      this.ready=this.busy=false;
      this.reset();
      this.mode='webgpu';
      if(this.diag){
        this.diag.inFlight=null;
        this.diag.fallback=error;
        this.diag.progress('worker');
      }
      try { this.launch(); return; } catch { error='worker-create'; }
    }
    this.diag?.finish(error);
    clearTimeout(this.watch);
    this.worker?.terminate();
    this.worker=null;
    this.ready=false;
    this.reset();
  }
  cue(seq,source) {
    if (!this.worker) return null;
    if (!this.cues.has(seq)) {
      const at=performance.now();
      this.cues.set(seq,{at,source,speaker:source==null?this.timeline.speaker(at):this.timeline.atSource(source)});
      if(this.diag){
        const cue=this.cues.get(seq);
        this.diag.cues++;
        if(cue.speaker!=null)this.diag.colored++;
        else setTimeout(()=>{
          if(this.worker && this.cues.get(seq)===cue && cue.speaker==null)this.diag.expired++;
        },651);
      }
      if (this.cues.size>8) this.cues.delete(this.cues.keys().next().value);
    }
    return this.cues.get(seq).speaker;
  }
  feed(data,now=performance.now()) {
    if (!this.worker) return;
    const pcm=new Int16Array(data);
    if(this.diag && pcm.some(x=>x!==0))this.diag.nonzero+=32;
    if (this.last && now-this.last>500) this.reset();
    this.diag?.packet();
    this.last=now;
    if (!this.used) this.at=now-pcm.length/16;
    else {
      // Match the capture clock to the same monotonic clock as caption arrivals.
      // After the first step the buffer includes 256 samples of left FFT context.
      const end=this.at+(this.used+pcm.length-(this.first?0:256))/16;
      this.clockErrorMs=now-end;
      // Slew forward fast enough for sustained sparse delivery, and
      // limit backward correction to 9 ms per step to keep frame order.
      this.at+=Math.max(-.6,Math.min(maxForwardSlewMs,this.clockErrorMs*.04));
    }
    // Keep a short rolling pre-roll during initialization. Once streaming,
    // skip obsolete steps under pressure rather than resetting AOSC.
    if (!this.ready && this.used>=this.limit) {
      this.buffer.copyWithin(0,512,this.used);
      this.diag?.skip(32);
      this.used-=512;
      this.at+=32;
    } else if (this.ready && this.used>=this.limit) {
      this.buffer.copyWithin(0,7680,this.used);
      this.diag?.skip(480);
      this.used-=7680;
      this.at+=480;
    }
    this.buffer.set(pcm,this.used);
    this.used+=pcm.length;
    this.pump();
  }
  pump() {
    const size=this.first?10280:10640;
    if (!this.ready || this.busy || this.used<size) return;
    const pcm=this.buffer.slice(0,size);
    this.busy=true;
    this.diag?.begin();
    this.watch=setTimeout(()=>this.stop('step-timeout'),8000);
    try {
      this.worker.postMessage({run:this.run,first:this.first,at:this.at,pcm},[pcm.buffer]);
    } catch { this.stop('dispatch'); return; }
    // Keep the half-FFT left context for every uncentered window.
    const shift=this.first?7680-256:7680;
    this.buffer.copyWithin(0,shift,this.used);
    this.used-=shift;
    this.at+=480;
    this.first=false;
  }
}
