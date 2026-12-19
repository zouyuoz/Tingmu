async ({mode}) => {
  const delayed=mode!=='base';
  const v=document.querySelector('#movie_player video');
  const w=v.videoWidth,h=v.videoHeight;
  if(w!==1920||h!==1080) throw Error('Not 1080p');
  const ctx=new AudioContext(), stream=['track','paced'].includes(mode)?v.captureStream():null;
  const input=ctx.createMediaElementSource(v), dry=ctx.createAnalyser(), wet=ctx.createAnalyser();
  const delay=ctx.createDelay(9), samples=new Float32Array(2048);
  delay.delayTime.value=delayed?8:0;
  input.connect(dry);
  input.connect(delay).connect(wet).connect(ctx.destination);
  await ctx.resume();
  const start=performance.now(), frames=[], packets=[], lags=[], audio=[],errors=[];
  let bytes=0, peak=0, received=0, rendered=0, skipped=0, dropped=0;
  const fail=e=>errors.push(String(e).slice(0,120));
  const canvas=document.createElement('canvas');
  if(delayed){
    canvas.width=w;canvas.height=h;
    canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;background:black;pointer-events:none;object-fit:contain';
    document.querySelector('#movie_player').append(canvas);
    canvas.style.zIndex='10';
    canvas.style.pointerEvents='auto';
    if(document.elementFromPoint(innerWidth/2,innerHeight/2)!==canvas ||
        canvas.clientWidth!==1920 || canvas.clientHeight!==1080)
      throw Error('Delayed surface is not covering the movie');
    canvas.style.pointerEvents='none';
    const g=canvas.getContext('2d',{alpha:false});
    const decoder=new VideoDecoder({error:fail,output:f=>frames.push(f)});
    const encoder=new VideoEncoder({error:fail,output:(chunk,meta)=>{
      packets.push({chunk,config:meta.decoderConfig});
      bytes+=chunk.byteLength;
      peak=Math.max(peak,bytes);
    }});
    encoder.configure({codec:'avc1.42002a',width:w,height:h,bitrate:15000000,framerate:60,
      hardwareAcceleration:'prefer-hardware',latencyMode:'realtime'});
    if(['track','paced'].includes(mode)){
      const reader=new MediaStreamTrackProcessor({track:stream.getVideoTracks()[0]}).readable.getReader();
      (async()=>{
        for(;;){
          const {done,value}=await reader.read();
          if(done)return;
          if(encoder.encodeQueueSize<5){
            const f=new VideoFrame(value,{timestamp:Math.round(performance.now()*1000)});
            encoder.encode(f,{keyFrame:received++%120===0});
            f.close();
          }else skipped++;
          value.close();
        }
      })().catch(fail);
    }else{
      function capture(t,m){
        v.requestVideoFrameCallback(capture);
        if(encoder.state!=='configured'||encoder.encodeQueueSize>5){skipped++;return}
        const f=new VideoFrame(v,{timestamp:Math.round(m.expectedDisplayTime*1000)});
        encoder.encode(f,{keyFrame:received++%120===0});
        f.close();
      }
      v.requestVideoFrameCallback(capture);
    }
    function tick(){
      const now=performance.now(), due=(now-8000)*1000;
      while(packets.length && packets[0].chunk.timestamp<=due+90000){
        const {chunk,config}=packets.shift();
        bytes-=chunk.byteLength;
        if(config) decoder.configure({...config,hardwareAcceleration:'prefer-hardware',optimizeForLatency:true});
        decoder.decode(chunk);
      }
      let chosen;
      while(frames.length && frames[0].timestamp<=due+7500){
        if(mode==='paced' && chosen && chosen.timestamp>=due-25000)break;
        if(chosen){chosen.close();dropped++}
        chosen=frames.shift();
      }
      if(chosen){
        g.drawImage(chosen,0,0,w,h);
        lags.push(now-chosen.timestamp/1000);
        rendered++;
        chosen.close();
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }
  function rms(n){
    n.getFloatTimeDomainData(samples);
    let sum=0;for(const val of samples)sum+=val*val;
    return Math.sqrt(sum/samples.length);
  }
  setInterval(()=>audio.push([performance.now()-start,rms(dry),rms(wet)]),20);
  window.readDelay=(end=false)=>{
    const q=v.getVideoPlaybackQuality();
    return {vw:v.clientWidth,vh:v.clientHeight,cw:canvas.clientWidth,ch:canvas.clientHeight,ms:performance.now()-start,media:v.currentTime,width:v.videoWidth,height:v.videoHeight,
      total:q.totalVideoFrames,lost:q.droppedVideoFrames,received,rendered,skipped,dropped,peak,bytes,
      visible:!delayed||canvas.isConnected&&canvas.getBoundingClientRect().width>0,
      errors:errors.slice(0,3),...(end?{lags,audio}:{})};
  };
}
