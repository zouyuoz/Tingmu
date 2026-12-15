(()=>{
  const range=$('mix');
  function draw(){
    const n=range.valueAsNumber;
    positionThumb(range,n/100);
    const text='原音 '+(100-n)+'%　譯音 '+n+'%';
    range.setAttribute('aria-valuetext',text);
    $('mixText').value=text;
  }
  chrome.storage.local.get({mix:0}).then(({mix})=>{range.value=mix;draw()});
  range.oninput=()=>{draw();chrome.storage.local.set({mix:range.valueAsNumber})};
  window.addEventListener('resize',draw);
  document.addEventListener('layoutmix',draw);
  let timer,request=0;
  async function sync(cmd='state'){
    const n=++request;
    clearTimeout(timer);
    const state=await chrome.runtime.sendMessage({target:'clip',cmd}).catch(()=>null);
    if(n!==request)return;
    const recording=state?.recording, ready=!!state?.url;
    $('record').hidden=ready;
    $('record').disabled=!active&&!recording;
    $('record').textContent=recording?'停止錄製':'錄製譯音';
    $('record').onclick=()=>sync(recording?'finish':'record');
    $('wav').hidden=$('clearClip').hidden=!ready;
    if(ready)$('wav').href=state.url;
    else $('wav').removeAttribute('href');
    $('clipState').textContent=(ready||recording)?(recording?'錄製中 ':'譯音 ')+state.seconds.toFixed(1)+' 秒':
      cmd==='finish'?'尚未收到譯音':'只錄譯音，最多 10 分鐘';
    if(recording)timer=setTimeout(()=>sync(),500);
  }
  $('clearClip').onclick=()=>sync('clear');
  document.addEventListener('sessionchange',()=>sync());
  sync();
})();
