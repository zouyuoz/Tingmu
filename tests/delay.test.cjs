const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const read=name=>fs.readFileSync(__dirname+'/../extension/'+name+'.js','utf8');
function fixture(){
  let clock=0;
  const timers=new Map();
  const tick=t=>{
    clock=t;
    for(const [cb,at] of timers)if(at<=clock){timers.delete(cb);cb();}
  };
  class Worker {
    postMessage(m){this.m=m}
    terminate(){this.terminated=true}
  }
  const classes=vm.runInNewContext(['speakers','playout','captions'].map(read).join('\n')+
    '\n({PlayoutQueue,LocalSpeakers,CaptionWindow})',{
      Worker,performance:{now:()=>clock},
      clearTimeout:cb=>timers.delete(cb),setTimeout:(cb,dt)=>{timers.set(cb,clock+dt);return cb;}
    });
  return {...classes,tick};
}

test('delay coalesces updates and votes at the original onset, even after a speaker change',()=>{
  const {tick,LocalSpeakers,PlayoutQueue}=fixture(),events=[];
  const s=new LocalSpeakers(()=>{},8000);
  const q=new PlayoutQueue(8000,x=>events.push(x),(at,id)=>s.cue(id,at));
  for(let t=1000;t<1800;t+=32)q.observe(t,.99);
  q.input({text:'speech'},2550);
  tick(2800);q.push({seq:1,text:'first'});
  tick(4000);q.push({seq:1,text:'full',final:true});
  const probs=id=>Float32Array.from({length:384},(_,i)=>+(i%8===id));
  s.timeline.add(1000,probs(3));
  s.timeline.add(8400,probs(5));
  tick(8999);assert.equal(events.length,0);
  tick(9000);assert.equal(events.length,1);
  assert.equal(events[0].text,'full');
  assert.equal(events[0].speaker,3);
  q.close();assert.ok(q.worker.terminated);
});
test('seek discards timers and stale VAD, late text is sent immediately',()=>{
  const {tick,PlayoutQueue}=fixture(),events=[];
  const q=new PlayoutQueue(1000,m=>events.push(m),()=>null);
  q.push({seq:1,text:'old'});
  const epoch=q.epoch;
  q.reset();
  q.worker.onmessage({data:{epoch,at:10,prob:1}});
  assert.equal(q.spans.length,0);
  tick(5000);assert.equal(events.length,0);
  q.push({seq:2,text:'new'});assert.equal(events[0].text,'new');
  q.close();
});
test('delayed mode keeps original speech during warm-up and drops it on reset',()=>{
  const {LocalSpeakers}=fixture();
  const s=new LocalSpeakers(()=>{},8000);
  for(let i=0;i<250;i++)s.feed(new Int16Array(512).fill(i).buffer,(i+1)*32);
  s.worker.onmessage({data:{type:'ready'}});
  assert.equal(s.worker.m.at,0);
  assert.equal(s.worker.m.pcm[0],0);
  s.reset();assert.equal(s.used,0);
  s.stop();
});
test('rolling captions revise in place, keep speaker color, expire and reset',()=>{
  const {CaptionWindow}=fixture(),c=new CaptionWindow();
  c.setRolling(true,0);
  for(let seq=1;seq<=6;seq++)c.push({seq,scheduled:true,text:String(seq),final:seq<6},seq*100);
  c.push({seq:6,text:'updated',final:true},700);
  c.push({seq:6,colorOnly:true,speaker:2},800);
  assert.equal(c.visible.length,5);
  assert.equal(c.visible[0].seq,2);
  assert.equal(c.visible.at(-1).shown.text,'updated');
  assert.equal(c.visible.at(-1).speaker,2);
  c.tick(15600);
  assert.equal(c.visible.length,1);
  c.tick(15700);
  assert.equal(c.visible.length,0);
  c.reset();
  assert.equal(c.rolling,true);
});
test('two reading slots do not block a scheduled cue',()=>{
  const {CaptionWindow}=fixture(),c=new CaptionWindow();
  for(let seq=1;seq<=3;seq++)c.push({seq,scheduled:true,text:'a',final:true},seq*100);
  assert.equal(c.visible[1].seq,3);
});
test('tab capture at 896 ms PCM per second keeps continuous speech colored',()=>{
  const {tick,LocalSpeakers}=fixture();
  const s=new LocalSpeakers(()=>{}),w=s.worker;
  w.onmessage({data:{type:'ready'}});
  const pcm=new ArrayBuffer(1024);
  const probs=Float32Array.from({length:384},(_,i)=>+(i%8===3));
  let last=-Infinity;
  for(let i=1;i<=28*120;i++){
    const now=i*1000/28+(i%2?4:0);
    tick(now);
    s.feed(pcm,now);
    if(!s.busy)continue;
    const {run,at}=w.m;
    w.onmessage({data:{type:'scores',run,at,probs}});
    for(const frame of s.timeline.frames.slice(-48)){
      assert.ok(frame.at>last && (last===-Infinity || frame.at-last<15));
      last=frame.at;
    }
    if(now>3000)assert.equal(s.cue(i),3);
  }
  assert.ok(Math.abs(s.clockErrorMs)<120);
});
test('speaker time stays aligned through sustained 640 ms of capture per second',()=>{
  const {tick,LocalSpeakers}=fixture();
  const speakers=new LocalSpeakers(()=>{}), worker=speakers.worker;
  worker.onmessage({data:{type:'ready'}});
  const pcm=new ArrayBuffer(1024);
  const probs=Float32Array.from({length:384},(_,i)=>+(i%8===3));
  let last=-Infinity;
  for(let packet=1;packet<=20*150;packet++){
    const now=packet*50;
    tick(now);
    speakers.feed(pcm,now);
    if(!speakers.busy)continue;
    const {at,run}=worker.m;
    worker.onmessage({data:{type:'scores',run,at,probs}});
    for(const frame of speakers.timeline.frames.slice(-48)){
      assert.ok(frame.at>last && (last===-Infinity || frame.at-last<25));
      last=frame.at;
    }
    if(now>3500)assert.equal(speakers.cue(packet),3);
  }
  assert.ok(speakers.clockErrorMs<500);
});
test('speaker time follows a slower live stream without breaking 10 ms frame order',()=>{
  const {tick,LocalSpeakers}=fixture();
  const s=new LocalSpeakers(()=>{}),w=s.worker;
  w.onmessage({data:{type:'ready'}});
  const pcm=new ArrayBuffer(1024);
  let last=-Infinity,steps=0;
  for(let i=1;i<=9300;i++){
    // 297.6 s of PCM in 300 s of wall time, with delivery jitter.
    const now=i*300000/9300+(i%2?5:0);
    tick(now);
    s.feed(pcm,now);
    if(!s.busy)continue;
    const m=w.m;
    assert.ok(m.at>last);
    last=m.at+470;
    const id=Math.floor(steps++/20)%2;
    const probs=Float32Array.from({length:384},(_,j)=>+(j%8===id));
    w.onmessage({data:{type:'scores',run:m.run,at:m.at,probs}});
    if(steps%20===12)assert.equal(s.cue(steps),id);
  }
  assert.equal(steps,619);
  assert.ok(Math.abs(s.clockErrorMs)<30);
  assert.ok(300000-last<700);
  s.reset();
  assert.equal(s.clockErrorMs,0);
});
