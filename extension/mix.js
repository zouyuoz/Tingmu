// Live Translate returns mono signed 16-bit little-endian PCM, normally 24 kHz.
class VoiceMixer {
  constructor(ctx, source, percent) {
    this.ctx=ctx;
    this.original=ctx.createGain();
    this.voice=ctx.createGain();
    source.connect(this.original);
    this.original.connect(ctx.destination);
    this.voice.connect(ctx.destination);
    this.sources=new Set();
    this.until=0;
    this.set(percent,true);
  }
  set(percent,initial=false) {
    this.ratio=Math.max(0,Math.min(100,Number(percent)||0))/100;
    for (const [node,v] of [[this.original,1-this.ratio],[this.voice,this.ratio]]) {
      const t=this.ctx.currentTime;
      if(initial) node.gain.value=v;
      else {
        node.gain.cancelAndHoldAtTime(t);
        node.gain.linearRampToValueAtTime(v,t+.025);
      }
    }
    if(!this.ratio)this.flush();
  }
  flush() {
    for(const n of this.sources){n.onended=null;n.stop();n.disconnect()}
    this.sources.clear();
    this.until=0;
  }
  accept(data) {
    if(data.interrupted){this.flush();return}
    if(!this.ratio&&!clip.recording)return;
    for(const part of data.modelTurn?.parts||[]) {
      const inline=part.inlineData;
      if(!inline?.data||!/^audio\/pcm(?:;|$)/i.test(inline.mimeType||''))continue;
      const rate=Number(/rate\s*=\s*(\d+)/i.exec(inline.mimeType)?.[1]||24000);
      if(rate<8000||rate>96000)continue;
      try {
        const bytes=Uint8Array.from(atob(inline.data),c=>c.charCodeAt(0));
        if(!bytes.length||bytes.length%2)continue;
        clip.add(bytes,rate);
        if(!this.ratio)continue;
        const buffer=this.ctx.createBuffer(1,bytes.length/2,rate);
        const dst=buffer.getChannelData(0), src=new DataView(bytes.buffer);
        for(let i=0;i<dst.length;i++)dst[i]=src.getInt16(2*i,true)/32768;
        const node=this.ctx.createBufferSource();
        node.buffer=buffer;
        node.connect(this.voice);
        node.onended=()=>{this.sources.delete(node);node.disconnect()};
        const now=this.ctx.currentTime;
        if(this.until>now+12)this.flush();
        const when=this.until>now?this.until:now+.08;
        node.start(when);
        this.sources.add(node);
        this.until=when+buffer.duration;
      }catch{console.warn('聽幕略過無法播放的譯音片段')}
    }
  }
}

// One explicit recording, capped at ten minutes of returned PCM. No tab audio.
class TranslationClip {
  constructor(){this.clear()}
  clear(){
    if(this.url)URL.revokeObjectURL(this.url);
    this.url=null;this.parts=[];this.size=0;this.recording=false;
  }
  start(){this.clear();this.recording=true}
  add(bytes,rate){
    if(!this.recording)return;
    if(!this.size)this.rate=rate;
    if(this.rate!==rate){this.finish();return}
    const limit=rate*2*600;
    const part=bytes.subarray(0,limit-this.size);
    this.parts.push(part);this.size+=part.length;
    if(this.size===limit)this.finish();
  }
  finish(){
    this.recording=false;
    if(!this.size||this.url)return;
    const v=new DataView(new ArrayBuffer(44));
    const tag=(i,s)=>[...s].forEach((c,k)=>v.setUint8(i+k,c.charCodeAt(0)));
    tag(0,'RIFF');tag(8,'WAVEfmt ');tag(36,'data');
    for(const [i,n] of [[4,36+this.size],[16,16],[24,this.rate],[28,this.rate*2],[40,this.size]])
      v.setUint32(i,n,true);
    for(const [i,n] of [[20,1],[22,1],[32,2],[34,16]])v.setUint16(i,n,true);
    this.url=URL.createObjectURL(new Blob([v.buffer,...this.parts],{type:'audio/wav'}));
    this.parts=[];
  }
}
const clip=new TranslationClip();
