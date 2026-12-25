const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
function fixture(){
  let t=1;
  const listeners=[],sent=[];
  const ctx=vm.createContext({
    atob,ArrayBuffer,Uint8Array,Int16Array,performance:{now:()=>t},
    setTimeout(){},clearTimeout(){},setInterval(){},clearInterval(){},
    chrome:{runtime:{getURL:x=>x,onMessage:{addListener:f=>listeners.push(f)},sendMessage:async()=>{}}},
    Worker:class{postMessage(m){this.job=m}},
    LiveText:class{reset(){this.resets=(this.resets||0)+1}},keyStore:{read:async()=>true},
    gemini:{connect(k,terms,h){h.ready();return {close(){this.closed=true},send:b=>{sent.push(Buffer.from(b));return true}}}}
  });
  for(const name of ['diagnostics','speakers','audio']){
    vm.runInContext(fs.readFileSync(__dirname+'/../extension/'+name+'.js','utf8'),ctx);
  }
  const api=vm.runInContext('({start,session:()=>active})',ctx);
  return {...api,sent,player:msg=>listeners.at(-1)(
    {target:'playerPCM',sid:'s',...msg},{tab:{id:7},frameId:0}),stats:(id=7)=>{
    let result;
    listeners.at(-1)({target:'audioStats',sid:'s'},{tab:{id,audible:true},frameId:0},r=>result=r);
    return result;
  },advance:ms=>t+=ms,send:pcm=>listeners.at(-1)(
    {target:'playerPCM',sid:'s',pcm},{tab:{id:7},frameId:0})};
}
test('mid-roll keeps warm speaker worker but discards old audio, scores and transcript',async()=>{
  const f=fixture();
  await f.start({sid:'s',tab:7,direct:true,speakerColors:true});
  const s=f.session(),engine=s.speakers,w=engine.worker,connection=s.connection;
  const pcm=Buffer.alloc(1024,1).toString('base64');
  w.onmessage({data:{type:'ready'}});
  for(let i=0;i<22;i++)f.send(pcm);
  const previous=w.job;
  assert.ok(engine.busy && s.used);
  f.player({pause:true,adEpoch:1});
  assert.ok(connection.closed && s.waitForMain);
  assert.equal(s.used,0);
  assert.equal(s.text.resets,1);
  w.onmessage({data:{type:'scores',...previous,probs:new Float32Array(384).fill(1)}});
  assert.equal(engine.timeline.frames.length,0);
  f.send(pcm); // queued before the ad
  f.player({adEpoch:1,pcm:Buffer.alloc(1024).toString('base64')});
  assert.equal(s.connection,null);
  assert.equal(engine.used,0);
  for(let i=0;i<21;i++)f.player({adEpoch:1,pcm});
  assert.ok(s.ready && !s.waitForMain && s.connection!==connection);
  assert.equal(s.speakers.worker,w);
  assert.equal(w.job.first,true);
  assert.notEqual(w.job.run,previous.run);
});
test('audio diagnostics separate missing, silent and submitted packets without speaker inference',async()=>{
  const f=fixture();
  await f.start({sid:'s',tab:7,direct:true,speakerColors:false});
  assert.equal(f.stats().peak,'無封包');
  f.send(Buffer.alloc(1024).toString('base64'));
  assert.equal(f.stats(8),undefined);
  const silent=f.stats();
  assert.equal(silent.peak,'全零');
  assert.equal(silent.output,'無封包');
  for(let i=0;i<2;i++)f.send(Buffer.alloc(1024,64).toString('base64'));
  const signal=f.stats();
  assert.equal(signal.packets,2);
  assert.equal(signal.sent,1);
  assert.equal(signal.output,-6);
  assert.equal(signal.peak,-6);
  assert.equal(f.stats().sent,0);
});
test('pre-roll waits through silence and keeps the first audible packet for translation and speakers',async()=>{
  const f=fixture();
  await f.start({sid:'s',tab:7,direct:true,waitForMain:true,speakerColors:true});
  const s=f.session();
  f.advance(185000);
  f.send(Buffer.alloc(1024).toString('base64'));
  assert.equal(s.connection,undefined);
  assert.equal(s.speakers.used,0);
  const data=Buffer.alloc(1024,1);
  f.send(data.toString('base64'));
  assert.equal(s.ready,true);
  const connection=s.connection;
  f.send(data.toString('base64'));
  f.send(data.toString('base64'));
  assert.equal(s.connection,connection);
  assert.equal(s.speakers.used,1536);
  assert.deepEqual(f.sent,[Buffer.concat([data,data,data])]);
});
test('player PCM stays signed, 512 samples per packet, identical to toolbar',async()=>{
  const f=fixture();
  assert.ok((await f.start({sid:'s',tab:7,direct:true,speakerColors:true})).ok);
  const s=f.session(),engine=s.speakers,w=engine.worker,d=engine.diag;
  const pcm=Int16Array.from({length:512},(_,i)=>128*i-32768);
  const bytes=Buffer.from(pcm.buffer),encoded=bytes.toString('base64');
  for(const bad of [null,'!'.repeat(1368),Buffer.alloc(1025).toString('base64')])f.send(bad);
  for(const data of [new Uint8Array(1024),new ArrayBuffer(1022)])s.receive({data});
  assert.equal(d.invalidPackets,5);
  assert.equal(s.used,0);
  assert.equal(engine.used,0);
  d.sample();assert.equal(d.status,'音訊格式異常');
  f.advance(6000);
  w.onmessage({data:{type:'ready'}});
  for(let i=0;i<5394;i++){
    f.advance(32);
    if(i%2)f.send(encoded);else s.receive({data:pcm.buffer});
    if(w.job){
      const {pcm:window,at,run}=w.job;
      if(!i || !d.times.length)assert.deepEqual(window.slice(0,512),pcm);
      w.job=null;
      w.onmessage({data:{type:'scores',at,run,probs:new Float32Array(384)}});
    }
  }
  assert.equal(d.input,172608);
  assert.equal(d.starts,359);
  assert.equal(d.rateUntil,0);
  assert.equal(f.sent.length,1798);
  assert.deepEqual(f.sent[0],Buffer.concat([bytes,bytes,bytes]));
});
test('continuous zero packets show silence even with a running engine, then recover',async()=>{
  const f=fixture();
  await f.start({sid:'s',tab:7,direct:true,speakerColors:true});
  const engine=f.session().speakers,d=engine.diag;
  d.progress('ready');
  const pcm=new Int16Array(512);
  for(let i=0;i<160;i++){
    f.advance(32);
    engine.feed(pcm.buffer);
    if(i%32===31)d.sample();
  }
  assert.equal(d.capture,'player');
  assert.equal(d.status,'音訊無聲');
  pcm[0]=42;
  engine.feed(pcm.buffer);
  d.begin();d.result([0]);d.sample();
  assert.equal(d.status,'運作中');
  assert.equal(d.silentMs,0);
});
test('warm-up backlog is allowed, excess steps trigger a temporary warning',async()=>{
  const f=fixture();
  await f.start({sid:'s',tab:7,direct:true,speakerColors:true});
  const d=f.session().speakers.diag;
  d.progress('ready');
  for(let i=0;i<150;i++)d.packet();
  d.skip(480);
  for(let i=0;i<9;i++){d.begin();d.result([0]);}
  d.sample();assert.equal(d.rateUntil,0);
  for(let i=0;i<2;i++){d.begin();d.result([0]);}
  d.sample();assert.equal(d.status,'推論頻率異常');
  f.advance(5100);d.sample();assert.equal(d.status,'等待音訊');
});
