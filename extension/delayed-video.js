// Delayed presentation only. The original video continues to feed tabCapture.
// Keep compressed chunks, not eight seconds of GPU-backed VideoFrames.
class DelayedVideo {
  constructor(video, player, delay, failed) {
    this.video=video;
    this.delay=delay;
    this.failed=failed;
    this.canvas=document.createElement('canvas');
    this.canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:black;pointer-events:none;z-index:10';
    this.ctx=this.canvas.getContext('2d',{alpha:false});
    player.append(this.canvas);
    this.reset();
  }
  release() {
    this.generation=(this.generation||0)+1;
    cancelAnimationFrame(this.raf);
    clearInterval(this.background);
    this.reader?.cancel().catch(()=>{});
    this.stream?.getTracks().forEach(t=>t.stop());
    if(this.callback!=null)this.video.cancelVideoFrameCallback(this.callback);
    for(const codec of [this.encoder,this.decoder])
      if(codec && codec.state!=='closed')codec.close();
    for(const f of this.frames||[])f.close();
    this.frames=[];
    this.packets=[];
    this.bytes=0;
  }
  close() {
    this.closed=true;
    this.release();
    this.canvas.remove();
  }
  reset() {
    if(this.closed)return;
    this.release();
    this.ctx.clearRect(0,0,this.canvas.width,this.canvas.height);
    const gen=this.generation;
    const fail=()=>{
      if(gen!==this.generation)return;
      this.close();
      this.failed();
    };
    this.start(gen,fail).catch(fail);
  }
  async start(gen,fail) {
    const video=this.video;
    const scale=Math.min(1,1920/(video.videoWidth||1920),1080/(video.videoHeight||1080));
    const width=this.canvas.width=Math.max(2,2*Math.round((video.videoWidth||1920)*scale/2));
    const height=this.canvas.height=Math.max(2,2*Math.round((video.videoHeight||1080)*scale/2));
    const config={width,height,framerate:60,bitrate:15000000,latencyMode:'realtime',hardwareAcceleration:'prefer-hardware'};
    for(const codec of ['avc1.42002a','vp09.00.41.08']){
      if((await VideoEncoder.isConfigSupported({...config,codec})).supported){
        config.codec=codec;
        break;
      }
    }
    if(this.generation!==gen)return;
    if(!config.codec)throw Error('No supported hardware encoder');
    const decoder=this.decoder=new VideoDecoder({
      error:fail,output:f=>{
        if(gen!==this.generation)return f.close();
        this.frames.push(f);
        if(this.frames.length>20)this.frames.shift().close();
      }
    });
    const encoder=this.encoder=new VideoEncoder({error:fail,output:(chunk,meta)=>{
      if(gen!==this.generation)return;
      this.bytes+=chunk.byteLength;
      this.packets.push({chunk,config:meta.decoderConfig});
      if(this.bytes>48*1024*1024 || this.packets.length>900)fail();
    }});
    encoder.configure(config);
    let count=0, last=performance.now(),stall=last;
    const encode=(source,at)=>{
      if(encoder.encodeQueueSize>5)return;
      const f=new VideoFrame(source,{timestamp:Math.round(at*1000)});
      try{encoder.encode(f,{keyFrame:count++%120===0});last=performance.now();}
      finally{f.close();}
    };
    const tick=(schedule=true)=>{
      if(gen!==this.generation)return;
      try{
        const now=performance.now(),due=(now-this.delay)*1000;
        if(video.paused || video.seeking || video.readyState<3)stall=now;
        if(now-Math.max(stall,last)>3500 || !this.canvas.isConnected)return fail();
        while(this.packets.length && this.packets[0].chunk.timestamp<=due+90000){
          const {chunk,config}=this.packets.shift();
          this.bytes-=chunk.byteLength;
          if(config)decoder.configure({...config,hardwareAcceleration:'prefer-hardware',optimizeForLatency:true});
          if(decoder.decodeQueueSize>60)return fail();
          decoder.decode(chunk);
        }
        let chosen;
        while(this.frames.length && this.frames[0].timestamp<=due+7500){
          if(chosen && chosen.timestamp>=due-25000)break;
          chosen?.close();
          chosen=this.frames.shift();
        }
        if(chosen){
          try{this.ctx.drawImage(chosen,0,0,width,height);}
          finally{chosen.close();}
        }
        if(schedule)this.raf=requestAnimationFrame(()=>tick());
      }catch{fail();}
    };
    tick();
    if(gen!==this.generation)return;
    // Background tabs can suspend animation callbacks while audio continues.
    this.background=setInterval(()=>{if(document.hidden)tick(false);},250);
    if(globalThis.MediaStreamTrackProcessor && video.captureStream){
      const stream=this.stream=video.captureStream();
      stream.getAudioTracks().forEach(t=>t.stop());
      const track=stream.getVideoTracks()[0];
      if(track){
        const reader=this.reader=new MediaStreamTrackProcessor({track}).readable.getReader();
        while(gen===this.generation){
          const {done,value}=await reader.read();
          if(done)break;
          try{if(gen===this.generation)encode(value,performance.now());}
          finally{value.close();}
        }
        if(gen===this.generation && !video.ended)fail();
        return;
      }
    }
    const capture=(t,m)=>{
      if(gen!==this.generation)return;
      try{encode(video,m.expectedDisplayTime);}
      catch{return fail();}
      this.callback=video.requestVideoFrameCallback(capture);
    };
    this.callback=video.requestVideoFrameCallback(capture);
  }
}
