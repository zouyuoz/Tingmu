// Dedicated worker. Only original tab PCM enters here. Never blocks Gemini.
'use strict';
importScripts('ort.webgpu.min.js','dsp.js');
let session,features,silence,historyData,stored,saved;
function resetState(){
  historyData=new F(0);
  stored=0;
  saved=null;
}
async function infer(pcm,first){
  const x=features(pcm,first,false);
  const prior=historyData.length/512;
  const y=await session.run({
    mel:new ort.Tensor('float32',x,[1,x.length/1024,1024]),
    history:new ort.Tensor('float32',historyData,[1,prior,512])
  });
  const p=y.prob.data,emb=y.new_embed.data;
  if(p.length!==(prior+8)*64 || !p.every(Number.isFinite))throw Error('invalid output');
  const next=new F(historyData.length+6*512);
  next.set(historyData);
  next.set(emb.subarray(0,6*512),historyData.length);
  historyData=next;
  if(prior+6-stored>264){
    stored+=222;
    if(stored>264){
      [historyData,saved]=compress(historyData,stored,p,saved,silence);
      stored=264;
    }
  }
  return p.slice(prior*64,(prior+6)*64);
}
let stage='adapter';
function progress(value){
  stage=value;
  postMessage({type:'progress',stage});
}
function unavailable(error){
  const lost=/device.*lost/i.test(String(error));
  postMessage({type:'failed',reason:lost?'device-lost':stage});
  self.close();
}
async function boot(){
  progress('adapter');
  const adapter=await navigator.gpu?.requestAdapter({powerPreference:'high-performance'});
  if(!adapter || adapter.info?.isFallbackAdapter)throw Error('no GPU');
  ort.env.wasm.numThreads=1;
  ort.env.wasm.wasmPaths=new URL('./',self.location.href).href;
  ort.env.webgpu.adapter=adapter;
  const data=new F(await (await fetch('front.f32')).arrayBuffer());
  const melEnd=400+128*257;
  features=frontend(data.slice(0,400),data.slice(400,melEnd));
  silence=data.slice(melEnd,melEnd+512);
  if(data.slice(-3).join()!=='10280,10640,48')throw Error('wrong profile');
  progress('load');
  session=await ort.InferenceSession.create(new URL('nemotron.onnx',self.location.href).href,
    {executionProviders:['webgpu'],graphOptimizationLevel:'all'});
  resetState();
  // Compile the first window off-thread. Warm subsequent shapes with real
  // audio instead of discarding four more windows of available speech.
  progress('warmup');
  await infer(new Int16Array(10280),true);
  resetState();
  stage='inference';
  self.onmessage=async({data:m})=>{
    try{
      if(m.first)resetState();
      const probs=await infer(m.pcm,m.first);
      postMessage({type:'scores',run:m.run,at:m.at,probs},[probs.buffer]);
    }catch(e){unavailable(e)}
  };
  postMessage({type:'ready'});
}
boot().catch(unavailable);
