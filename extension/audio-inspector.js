// Passive only. A second captureStream can interfere with an existing track.
// IDs identify elements within this page without recording media URLs.
const audioInspector=(()=>{
  const ids=new WeakMap(),decoded=new WeakMap(),history=[];
  let counter=0,inspect,display,latest,clock,expiry,pending=false;
  function id(el){
    if(!el)return null;
    if(!ids.has(el))ids.set(el,++counter);
    return ids.get(el);
  }
  function media(el){
    const state=el.ended?'結束':el.paused?'暫停':el.readyState<2?'緩衝':'播放';
    const bytes=el.webkitAudioDecodedByteCount,prev=decoded.get(el);
    decoded.set(el,bytes);
    const delta=bytes>=prev?bytes-prev:null;
    return {id:id(el),type:el.localName,player:!!el.closest('#movie_player'),
      state,muted:el.muted,volume:Math.round(el.volume*100),time:+el.currentTime.toFixed(2),
      decodedBytes:bytes,delta};
  }
  const db=n=>typeof n==='number'?n+' dBFS':n;
  function render(){
    if(!display)return;
    const row=latest;
    if(!row){display(inspect?'量測中…':'請先開啟即時翻譯');return;}
    const a=row.audio;
    const lines=[(inspect?'':'已停止 · ')+(row.ad?'廣告中':'未偵測到廣告')+' · '+(row.direct?'播放器擷取':'整頁擷取')];
    if(a)lines.push('Chrome 分頁 '+(a.audible==null?'未知':a.audible?'有聲':'未偵測到聲音')+(a.tabMuted?' · 已靜音':''));
    for(const m of row.media){
      const pin=m.id===row.bound?'聽幕擷取中':m.id===row.selected?'播放器選定':m.player?'播放器':'頁面';
      lines.push('#'+m.id+' '+(m.type==='video'?'影片':'音訊')+' · '+pin+' · '+m.state+
        ' '+Math.floor(m.time/60)+':'+String(Math.floor(m.time%60)).padStart(2,'0')+
        '\n  '+(m.muted?'已靜音':'音量 '+m.volume+'%')+' · '+(m.delta==null?'解碼量未知':'音訊解碼 +'+m.delta+' B'));
    }
    if(!row.media.length)lines.push('找不到影音元素');
    if(row.direct)lines.push('實際音軌 '+(row.bound?'#'+row.bound:'未接上')+' · '+row.track+
      (row.muted?' · 靜音':'')+' · '+(row.context||'等待中')+
      '\n擷取端 '+row.chunks+' 包 · 非零 '+row.signal+' 包'+(row.adGate?' · 廣告暫停傳送':''));
    else if(a)lines.push('分頁音軌 '+(a.track||'未接上')+(a.muted?' · 靜音':'')+' · '+(a.context||'等待中'));
    if(!a)lines.push('翻譯端尚未回報');
    else {
      lines.push('聽幕收到 '+a.packets+' 包 · '+db(a.peak));
      lines.push('Gemini '+(a.wait?'等待正片':a.ready?'已連線':'連線中')+' · 送出 '+a.sent+' 包 · '+db(a.output));
      lines.push('上次收到譯文 '+(a.textAge==null?'尚無':Math.floor(a.textAge/1000)+' 秒前'));
      if(!row.ad && !row.adGate && typeof a.peak!=='number' && (a.audible || row.media.some(m=>m.delta>0 && m.state==='播放')))
        lines.push('⚠ 分頁有聲或仍在解碼，聽幕未收到有效音訊');
    }
    display(lines.join('\n'));
  }
  async function sample(){
    if(!inspect || pending)return;
    if(!globalThis.chrome?.runtime?.id){stop();return;}
    const current=inspect;
    const {sid,selected,bound,...info}=current();
    const elements=Array.from(document.querySelectorAll('video,audio'));
    const row={time:Date.now(),...info,selected:id(selected),bound:id(bound),media:elements.map(media)};
    pending=true;
    try {row.audio=await chrome.runtime.sendMessage({target:'audioStats',sid});}
    catch {row.audio=null;}
    finally {pending=false;}
    if(current!==inspect)return;
    latest=row;
    history.push(row);
    while(history.length>300 || history[0].time<row.time-300000)history.shift();
    render();
  }
  function stop(){
    clearInterval(clock);
    inspect=null;
    if(latest && !expiry)expiry=setTimeout(()=>{
      latest=null;
      history.length=0;
      expiry=null;
      render();
    },300000);
    render();
  }
  return {
    start(get){
      clearTimeout(expiry);
      expiry=null;
      inspect=get;
      latest=null;
      clock=setInterval(sample,1000);
    },
    stop,
    show(fn){
      display=fn;
      render();
    },
    export(){
      const rows=history.filter(r=>r.time>Date.now()-300000);
      if(!rows.length)return false;
      const log={version:chrome.runtime.getManifest().version,rows};
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([JSON.stringify(log)],{type:'application/json'}));
      link.download='tingmu-audio-'+Date.now()+'.json';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),5000);
      return true;
    }
  };
})();
