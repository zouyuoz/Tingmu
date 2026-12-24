const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');

function setup(mode){
  let disconnected=0,disconnect;
  const port={
    postMessage(){},disconnect(){disconnected++},
    onDisconnect:{addListener(fn){disconnect=fn}},onMessage:{addListener(){}}
  };
  class Worker {terminate(){}}
  const Engine=vm.runInNewContext(['native','speakers'].map(f=>
    fs.readFileSync(__dirname+'/../extension/'+f+'.js','utf8')).join('\n')+'\nLocalSpeakers',
    {Worker,chrome:{runtime:{connect:()=>port}},setTimeout:()=>0,clearTimeout(){},btoa});
  const e=new Engine(()=>{},0,null,mode);
  return {e,lose:()=>disconnect(),closed:()=>disconnected,Worker};
}
test('missing host only falls back in automatic mode',()=>{
  for(const mode of ['auto','gpu','npu']){
    const {e,lose,closed,Worker}=setup(mode);
    lose();
    assert.equal(closed(),1);
    if(mode==='auto')assert.ok(e.worker instanceof Worker);
    else assert.equal(e.worker,null);
  }
});
test('late native disconnect cannot restart stopped recognition',()=>{
  const {e,lose}=setup('auto');
  e.stop();
  lose();
  assert.equal(e.worker,null);
});
test('lost native inference clears pending state before WebGPU starts',()=>{
  const {e,lose,Worker}=setup('auto');
  e.worker.onmessage({data:{type:'ready',engine:'GPU'}});
  for(let i=1;i<=21;i++)e.feed(new ArrayBuffer(1024),32*i);
  assert.ok(e.busy);
  lose();
  assert.ok(e.worker instanceof Worker);
  assert.ok(e.first && !e.busy && !e.ready);
});
