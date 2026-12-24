const get=async (name,Type=Float32Array)=>new Type(await (await fetch('/'+name)).arrayBuffer());
const now=()=>performance.now();
const save=async obj=>{if(!(await fetch('/results',{method:'POST',body:JSON.stringify(obj)})).ok)throw Error('save')};
async function main(args){
  const adapter=await navigator.gpu?.requestAdapter({powerPreference:'high-performance'});
  if(!adapter)throw Error('WebGPU not available');
  const info=adapter.info;
  const hw=[info.vendor,info.architecture,info.device,info.description,info.isFallbackAdapter];
  console.log(JSON.stringify(hw));
  if(info.isFallbackAdapter||info.vendor!=='intel')throw Error('Unexpected device');
  let dispatch=0;
  const fn=GPUComputePassEncoder.prototype.dispatchWorkgroups;
  GPUComputePassEncoder.prototype.dispatchWorkgroups=function(...args){dispatch++;return fn.apply(this,args)};
  ort.env.wasm.numThreads=1;
  ort.env.wasm.wasmPaths=location.origin+'/';
  ort.env.webgpu.adapter=adapter;
  const start=now();
  const session=await ort.InferenceSession.create('/model',{executionProviders:['webgpu'],graphOptimizationLevel:'all'});
  const load=now()-start;
  console.log('ready',load,session.inputNames.join(','));
  async function run(x,h){
    const y=await session.run({mel:new ort.Tensor('float32',x,[1,x.length/1024,1024]),history:new ort.Tensor('float32',h,[1,h.length/512,512])});
    return [y.prob.data,y.new_embed.data];
  }
  if(args.includes('smoke')){
    for(const n of [0,6,300,528]){
        const t=now();
        const [p]=await run(new Float32Array(8192),new Float32Array(n*512));
        console.log(n,p.length,p[0],now()-t,dispatch);
    }
  }else await suite(args,run,{hw,load,chrome:navigator.userAgent,ort:ort.env.versions.web},()=>dispatch);
  await session.release();
}
async function suite(args,run,meta,dispatch){
  const feat=frontend(await get('window'),await get('mel')),silence=await get('silence');
  const wav={};
  for(const k of ['aba','ko6'])wav[k]=await get(k+'.wav',Int16Array);
  const specs={640:await get('640'),1040:await get('1040')};
  async function test(name,mode,pace=false,warm=false){
    const [first,windowSize,step]=specs[mode];
    const x=wav[name],frames=Math.ceil(x.length/160),output=new F(frames*8);
    const id=(warm?'warm-':pace?'paced-':'')+name+'-'+mode;
    let f=0,h=new F(0),stored=0,saved=null;
    const trace=[],begin=now(),d=dispatch();
    while(f<frames){
      const a=Math.max(f*160-256,0),b=a+(f?windowSize:first),last=b>x.length;
      const count=last?frames-f:step,need=Math.min(Math.ceil(b/512)*512,x.length);
      const deadline=begin+need/16;
      if(pace)while(now()<deadline)await new Promise(resolve=>setTimeout(resolve,Math.max(0,deadline-now())));
      const t=now(),prior=h.length/512;
      const m=feat(x.subarray(a,b),f===0,last);
      const split=now();
      const [p,emb]=await run(m,h);
      const end=now();
      if(p.length!==(prior+m.length/1024)*64)throw Error('output size');
      output.set(p.subarray(prior*64,prior*64+count*8),f*8);
      const next=new F(h.length+Math.ceil(count/8)*512);
      next.set(h);next.set(emb.subarray(0,next.length-h.length),h.length);h=next;
      if(h.length/512-stored>264){
        stored+=222;
        if(stored>264){
          [h,saved]=compress(h,stored,p,saved,silence);
          stored=264;
        }
      }
      const ready=now();
      trace.push({frame:f,count,last,cache:stored,fifo:h.length/512-stored,pre:split-t,net:end-split,
        ms:ready-t,at:ready-begin,ret:ready-deadline});
      f+=count;
      if(warm||trace.length%100===0)console.log(id,f,Math.round(ready-t),Math.round(ready-begin));
      if(warm&&trace.length===5)break;
    }
    const elapsed=now()-begin;
    if(pace)await endEnergy();
    const calls=dispatch()-d;
    if(!calls||!output.every(Number.isFinite))throw Error('dispatch or NaN');
    console.log(id,'done',Math.round(elapsed),calls);
    await save({id:warm&&args.includes('long')?'long-'+id:id,meta,elapsed,calls,trace,probs:Array.from(output.subarray(0,f*8))});
  }
  const modes=args.includes('640')?[640]:args.includes('1040')?[1040]:[640,1040];
  for(const mode of modes){
    await test('aba',mode,false,true);
    await startEnergy();
    await test('ko6',mode,true);
  }
}
