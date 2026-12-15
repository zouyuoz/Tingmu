// Phase 3 log-mel and AOSC, adapted from Transformers 5.24.1 (Apache-2.0).
const F=Float32Array;
function frontend(win,mel){
  const rev=new Uint16Array(512),cos=new F(256),sin=new F(256);
  for(let i=0;i<512;i++)rev[i]=(rev[i>>1]>>1)|((i&1)<<8);
  for(let i=0;i<256;i++){cos[i]=Math.cos(-Math.PI*i/256);sin[i]=Math.sin(-Math.PI*i/256)}
  const filters=Array.from({length:128},(_,b)=>{
    const idx=[];
    for(let i=0;i<257;i++)if(mel[b*257+i])idx.push(i);
    return idx;
  });
  return function(pcm,first,last){
    const n=pcm.length+(last?(160-(pcm.length-(first?0:256))%160)%160:0);
    const center=first?256:0;
    const x=new F(n+(first?512:last?96:0));
    for(let i=0;i<n;i++)x[center+i]=((pcm[i]||0)-Math.fround(Math.fround(.97)*(pcm[i-1]||0)))/32768;
    const frames=Math.floor((x.length-512)/160)+(first?0:1);
    const features=new F(Math.ceil(frames/8)*1024);
    const r=new F(512),j=new F(512);
    for(let t=0;t<frames;t++){
      r.fill(0);j.fill(0);
      for(let i=0;i<400;i++)r[rev[56+i]]=x[160*t+56+i]*win[i];
      for(let k=1;k<512;k*=2){
        for(let a=0;a<512;a+=2*k)for(let u=a;u<a+k;u++){
          const v=u+k,m=(u-a)*256/k;
          const p=r[v]*cos[m]-j[v]*sin[m],q=r[v]*sin[m]+j[v]*cos[m];
          r[v]=r[u]-p;j[v]=j[u]-q;r[u]+=p;j[u]+=q;
        }
      }
      for(let i=0;i<257;i++)r[i]=r[i]*r[i]+j[i]*j[i];
      for(let b=0;b<128;b++){
        let sum=0;
        for(const i of filters[b])sum+=r[i]*mel[257*b+i];
        features[t*128+b]=Math.log(sum+2**-24);
      }
    }
    return features;
  };
}
// AOSC update ported from Phase 2. Sparse slots are filled with learned silence.
function compress(h,n,p,saved,silence){
  const q=new F(n*8);
  if(saved)q.set(saved);
  for(let i=saved?saved.length:0;i<q.length;i++){
    let v=0;
    for(let k=0;k<8;k++)v+=p[(i>>3)*64+k*8+(i%8)];
    q[i]=v/8;
  }
  const a=Array.from({length:8},()=>new F(n));
  for(let t=0;t<n;t++){
    let sum=Math.LN2;
    for(let b=0;b<8;b++)sum+=Math.log(Math.max(1-q[t*8+b],.25));
    for(let b=0;b<8;b++){
      const v=q[t*8+b];
      a[b][t]=v>.5?Math.log(v)-Math.log(Math.max(1-v,.25))+sum:-Infinity;
    }
  }
  const all=[];
  for(const [b,s] of a.entries()){
    const enough=s.filter(v=>v>0).length>=16;
    const ids=[];
    for(let i=0;i<n;i++)if(s[i]>-Infinity&&(!enough||s[i]>0)){
      if(i>=264)s[i]+=.05;
      ids.push(i);
    }
    ids.sort((i,j)=>s[j]-s[i]);
    for(const [rank,i] of ids.entries())all.push({k:b*(n+1)+i,v:s[i]+(rank<24?3:rank<48?1:0)*Math.LN2});
    all.push({k:b*(n+1)+n,v:Infinity});
  }
  const top=all.sort((x,y)=>y.v-x.v).slice(0,264).sort((x,y)=>x.k-y.k);
  const next=new F(h.length-(n-264)*512),probs=new F(264*8);
  for(let i=0;i<264;i++){
    const t=i<top.length?top[i].k%(n+1):n;
    next.set(t===n?silence:h.subarray(t*512,t*512+512),i*512);
    if(t<n)probs.set(q.subarray(t*8,t*8+8),i*8);
  }
  next.set(h.subarray(n*512),264*512);
  return [next,probs];
}
