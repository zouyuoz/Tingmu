// All timestamps are on the offscreen document's performance clock.
// Keep the audio path independent of both ONNX workers and Gemini latency.
class PlayoutQueue {
  constructor(delay,send,paint,failed){
    this.delay=delay;
    this.send=send;
    this.paint=paint;
    this.epoch=0;
    this.reset();
    this.worker=new Worker('diar/vad.js');
    this.worker.onerror=failed;
    this.worker.onmessage=({data:m})=>{
      if(m.error)return failed();
      this.ready=true;
      if(m.epoch===this.epoch)this.observe(m.at,m.prob);
      this.pump();
    };
  }
  reset(){
    clearTimeout(this.timer);
    this.epoch++;
    this.frames=[];
    this.inputs=[];
    this.spans=[];
    this.pending=new Map();
    this.last=null;
    this.floor=performance.now();
  }
  close(){
    this.reset();
    this.worker.terminate();
  }
  feed(data,at){
    if(this.frames.length>=100){
      this.frames.shift();
      this.epoch++;
    }
    this.frames.push({data,at:at-32,epoch:this.epoch});
    this.pump();
  }
  pump(){
    if(!this.ready || !this.frames.length)return;
    this.ready=false;
    this.worker.postMessage(this.frames.shift());
  }
  observe(at,p){
    if(p<.5)return;
    const tail=this.spans.at(-1);
    if(!tail||at-tail.end>256)this.spans.push({start:at,end:at+32});
    else tail.end=at+32;
    while(this.spans[0].end<at-20000)this.spans.shift();
  }
  input(part,at){
    if(!part?.text?.trim())return;
    this.inputs.push(at);
    if(this.inputs.length>40)this.inputs.shift();
  }
  estimate(now){
    let guess=now-1900,best=Infinity;
    for(const at of this.inputs){
      const d=Math.abs(now-at-500);
      if(at>=now-1300 && at<=now && d<best){guess=at-1550;best=d;}
    }
    let start=Math.max(this.floor,guess);
    best=601;
    for(const span of this.spans){
      const d=Math.abs(span.start-guess);
      if(span.start>=this.floor && span.end-span.start>=96 && d<best){
        start=span.start;
        best=d;
      }
    }
    this.floor=start+350;
    return start;
  }
  push(msg,now=performance.now()){
    if(this.last?.seq!==msg.seq){
      const at=this.estimate(now);
      this.last={at,seq:msg.seq};
      this.pending.set(msg.seq,this.last);
    }
    const item=this.last;
    item.msg=msg;
    if(item.sent)this.publish(item);
    else this.flush();
  }
  publish(item){
    this.send({...item.msg,speaker:this.paint(item.at,item.seq),scheduled:true});
    item.sent=true;
  }
  flush(){
    clearTimeout(this.timer);
    for(const [seq,item] of this.pending){
      const wait=item.at+this.delay-performance.now();
      if(wait>1){
        this.timer=setTimeout(()=>this.flush(),wait);
        break;
      }
      this.publish(item);
      this.pending.delete(seq);
    }
  }
}
