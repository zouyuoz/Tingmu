data=>{
 // CTC Viterbi. Each active state carries the first nonblank time.
 function align(w,scores){
  const frames=scores.length/31;
  const result=[];
  const phrases=[];
  let group;
  for(const part of w.parts){
    if(!group || part.at-group.last>1800){
      group={at:part.at,tokens:[]};phrases.push(group);
    }
    group.tokens.push(...part.tokens);group.last=part.at;
    if(part.stop)group=null;
  }
  let previous=-1;
  for(const c of w.cues){
    const candidates=phrases.filter(x=>x.at>previous && x.at<=c.first+200 && x.at>=c.first-1600);
    candidates.sort((a,b)=>Math.abs(a.at-c.first+500)-Math.abs(b.at-c.first+500));
    const phrase=candidates[0];
    if(!phrase)continue;
    previous=phrase.at;
    const ids=[0];
    for(const token of phrase.tokens)ids.push(token,0);
    const left=Math.max(0,Math.floor((c.estimate-w.start*1000-1100)/20));
    const right=Math.min(frames,Math.ceil((phrase.last-w.start*1000-350)/20));
    let dp=ids.map(()=>-Infinity),starts=ids.map(()=>-1);
    dp[0]=0;
    for(let t=left;t<right;t++){
      for(let j=ids.length-1;j>=1;j--){
        let k=j;
        if(dp[j-1]>dp[k])k=j-1;
        if(j>1 && ids[j] && ids[j]!==ids[j-2] && dp[j-2]>dp[k])k=j-2;
        const at=w.start*1000+t*20;
        starts[j]=k===0?at:starts[k];
        dp[j]=dp[k]+scores[t*31+ids[j]]-scores[t*31]-(k===0?Math.abs(at-c.estimate)/180:0);
      }
    }
    const end=dp.at(-1)>dp.at(-2)?ids.length-1:ids.length-2;
    if(Number.isFinite(dp[end]))result.push({id:c.id,at:starts[end],source:phrase.at,score:dp[end]/phrase.tokens.length});
  }
  return result;
 }
 window.load=async n=>{
  ort.env.wasm.numThreads=n;
  window.model=await ort.InferenceSession.create('/model_quantized.onnx',{executionProviders:['wasm']});
 };
 window.infer=async i=>{
  const started=performance.now();
  const raw=Uint8Array.from(atob(data[i].pcm),c=>c.charCodeAt(0));
  const a=new Int16Array(raw.buffer);
  const mean=a.reduce((s,x)=>s+x,0)/a.length;
  const sd=Math.sqrt(a.reduce((s,x)=>s+(x-mean)**2,0)/a.length+1);
  const x=Float32Array.from(a,v=>(v-mean)/sd);
  const y=(await model.run({input_values:new ort.Tensor('float32',x,[1,x.length])})).logits;
  const scores=y.data;
  if(!scores.every(Number.isFinite))throw Error('nonfinite logits');
  const greedy=[];
  let prev=-1;
  for(let t=0;t<y.dims[1];t++){
   const r=scores.subarray(31*t,31*t+31);
   const id=r.indexOf(Math.max(...r));
   if(id!==prev&&id!==0)greedy.push(data[i].labels[id]);
   prev=id;
  }
  const aligned=align(data[i],scores);
  return {ms:performance.now()-started,greedy:greedy.join(''),aligned};
 };
}
