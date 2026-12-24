const test=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
test('speaker log detects slow steps, recovery, failure and five-minute expiry',()=>{
  let t=1;
  const states=[];
  const {SpeakerDiagnostics,trimSpeakerLog,speakerLog}=vm.runInNewContext(
    fs.readFileSync(__dirname+'/../extension/diagnostics.js','utf8')+
    '\n;({SpeakerDiagnostics,trimSpeakerLog,speakerLog})',{
      Date:{now:()=>t},performance:{now:()=>t},setInterval(){},clearInterval(){},
      setTimeout(){},clearTimeout(){},chrome:{runtime:{onMessage:{addListener(){}}}}
    });
  const d=new SpeakerDiagnostics(0,s=>states.push(s));
  d.engine={last:1,used:512};
  d.progress('warmup');
  assert.equal(d.status,'暖機中');
  d.progress('ready');
  function step(ms){
    for(let i=0;i<15;i++)d.packet(); d.begin(); t+=ms; d.engine.last=t;
    d.result([.9]); d.sample();
  }
  step(600);step(600);step(600);
  assert.equal(d.status,'效能不足');
  for(let i=0;i<5;i++)step(200);
  assert.equal(d.status,'運作中');
  for(let i=0;i<15;i++)d.packet(); d.begin(); t+=1600;d.sample();
  assert.equal(d.status,'效能不足');
  d.finish('step-timeout');
  assert.equal(states.at(-1),'失敗');
  assert.equal(speakerLog.at(-1).error,'step-timeout');
  t+=300001;trimSpeakerLog();
  assert.equal(speakerLog.length,0);
});
