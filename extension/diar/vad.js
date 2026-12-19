// Silero VAD 6.3, mono 16 kHz, 512 samples + 64 samples of context.
// The dedicated worker uses the packaged CPU runtime, independent of Nemotron.
importScripts('ort.webgpu.min.js');
ort.env.wasm.numThreads=1;
ort.env.wasm.wasmPaths=new URL('./',self.location.href).href;
let state,epoch,context;
function failed(){postMessage({error:true});self.close();}
ort.InferenceSession.create(new URL('silero_vad.onnx',self.location.href).href,
  {executionProviders:['wasm'],graphOptimizationLevel:'all'}).then(session=>{
  const sr=new ort.Tensor('int64',BigInt64Array.of(16000n),[]);
  self.onmessage=async({data:m})=>{
    try{
      if(epoch!==m.epoch || !state){
        epoch=m.epoch;
        state=new ort.Tensor('float32',new Float32Array(256),[2,1,128]);
        context=new Float32Array(64);
      }
      const samples=new Float32Array(576);
      samples.set(context);
      const pcm=new Int16Array(m.data);
      for(let i=0;i<512;i++)samples[i+64]=pcm[i]/32768;
      context.set(samples.subarray(512));
      const out=await session.run({input:new ort.Tensor('float32',samples,[1,576]),sr,state});
      state=out.stateN;
      postMessage({epoch,at:m.at,prob:out.output.data[0]});
    }catch{failed();}
  };
  postMessage({ready:true});
}).catch(failed);
