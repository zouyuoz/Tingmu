// The offscreen document owns the port. Closing it also ends the host.
class NativeSpeakerWorker {
  constructor(mode) {
    this.port=chrome.runtime.connect({name:'tingmu-speakers'});
    this.port.onDisconnect.addListener(()=>{
      void chrome.runtime.lastError;
      if(this.port)this.onerror();
    });
    this.port.onMessage.addListener(m=>{
      if(!this.port)return;
      if(m.type==='scores'){
        if(!this.pending || m.probs?.length!==384)return this.onmessageerror();
        Object.assign(m,this.pending,{probs:Float32Array.from(m.probs)});
        this.pending=null;
      }else if(!['ready','failed'].includes(m.type))return this.onmessageerror();
      this.onmessage({data:m});
    });
    this.port.postMessage({mode});
  }
  postMessage({run,at,first,pcm}){
    if(this.pending)throw Error('Speaker request in flight');
    this.pending={run,at};
    this.port.postMessage({first,pcm:btoa(String.fromCharCode(...new Uint8Array(pcm.buffer)))});
  }
  terminate(){
    this.port?.disconnect();
    this.port=null;
  }
}
