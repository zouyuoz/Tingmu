(() => {
  const button=document.createElement('button');
  button.className='ytp-button tingmu-button';
  button.type='button';
  button.setAttribute('aria-label','聽幕');
  button.setAttribute('aria-haspopup','dialog');
  button.style.cssText='vertical-align:top;position:relative';
  const icon=document.createElement('img');
  icon.style.cssText='width:28px;height:24px;position:absolute;inset:0 0 4px 4px;margin:auto;pointer-events:none;filter:drop-shadow(0 1px 1px rgb(0 0 0 / 45%))';
  icon.alt='';
  button.append(icon);
  const host=document.createElement('div');
  host.hidden=true;
  host.style.cssText='position:absolute;right:12px;bottom:68px;z-index:1100;max-width:calc(100% - 24px);pointer-events:auto';
  const root=host.attachShadow({mode:'closed'});
  root.innerHTML=`<style>
    :host{all:initial;color-scheme:dark}
    :host([hidden]){display:none!important}
    *{box-sizing:border-box}
    section{background:rgba(0,0,0,.66);color:#fff;font:500 14px/20px Roboto,Arial,"Microsoft JhengHei",sans-serif;
      border-radius:12px;width:340px;max-width:100%;overflow:auto;overscroll-behavior:contain;
      scrollbar-width:thin;padding:8px 0}
    header,label,footer,.position-row{display:flex;align-items:center;gap:12px;min-height:48px;padding:0 16px}
    header,footer{justify-content:space-between}
    header{border-bottom:1px solid #ffffff26;font-size:14px}
    footer{border-top:1px solid #ffffff26}
    button,select,textarea{background:none;border:0;color:inherit;font:inherit;cursor:pointer}
    button{border-radius:20px;padding:7px 10px}
    button:hover,label:hover,summary:hover{background:#ffffff18}
    button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #7abfff}
    #close{font-size:22px;line-height:20px;margin-right:-8px}
    input,select{cursor:pointer;margin:0 0 0 auto}
    input[type=checkbox]{appearance:none;border-radius:12px;background:rgb(0 0 0 / 30%);width:40px;height:24px;padding:2px}
    input[type=checkbox]:checked{background:#ffffff66}
    input[type=checkbox]:before{content:"";display:block;border-radius:50%;width:20px;height:20px;background:#ffffffb3;box-shadow:0 1px 4px #0006;transition:transform .14s}
    input[type=checkbox]:checked:before{background:white;transform:translateX(16px)}
    input[type=range]{appearance:none;flex:1;min-width:0;height:28px;background:transparent}
    input::-webkit-slider-runnable-track{height:2px;background:linear-gradient(to right,white var(--p),#ffffff38 var(--p));box-shadow:0 1px 2px #0004}
    input::-webkit-slider-thumb{appearance:none;width:12px;height:12px;background:white;box-shadow:0 1px 4px #0008;border-radius:50%;margin-top:-5px}
    input:hover::-webkit-slider-thumb{box-shadow:0 1px 4px #0008,0 0 0 5px #ffffff20}
    output{width:45px;text-align:right;font-variant-numeric:tabular-nums}
    small,footer,output,select{color:#ffffffbd;font-size:14px}
    label>img{flex:none;width:24px;height:24px}
    label:has(select){white-space:nowrap}
    select{min-width:0;max-width:210px;text-overflow:ellipsis}
    .position-row>span{white-space:nowrap}
    #captionPosition{position:relative;display:flex;width:184.5px;min-width:0;margin-left:auto;padding:2px;border:1px solid #ffffff45;border-radius:999px}
    #captionPosition::before{content:"";position:absolute;inset:2px auto 2px 2px;width:calc((100% - 4px) / 3);
      border-radius:999px;background:#ffffff4d;transform:translateX(var(--selection,0%));transition:transform 180ms ease-out;pointer-events:none}
    #captionPosition:has([value=center]:checked){--selection:100%}
    #captionPosition:has([value=right]:checked){--selection:200%}
    @media(prefers-reduced-motion:reduce){#captionPosition::before{transition:none}}
    #captionPosition label{position:relative;display:grid;place-items:center;flex:1;min-width:0;min-height:30px;padding:0;border-radius:999px;cursor:pointer}
    #captionPosition input{appearance:none;position:absolute;inset:0;width:100%;height:100%;margin:0;border-radius:inherit}
    #captionPosition svg,#captionPosition img{width:18px;height:18px;fill:currentColor;pointer-events:none}
    .engine{gap:6px}
    #backend{font-size:12px}
    option,optgroup{background:#282828}
    summary{padding:14px 16px;cursor:pointer}
    textarea{display:block;width:calc(100% - 34px);margin:5px 17px 12px;border:1px solid #ffffff45;border-radius:8px;padding:8px;cursor:text;resize:vertical}
    p{padding:0 17px;color:#ffd395;font-size:13px}p:empty{display:none}
    #audioReport{margin:0 16px;white-space:pre-wrap;font:13px/1.65 Roboto,Arial,sans-serif;font-variant-numeric:tabular-nums}
    #audioDetails button{margin:6px 8px;color:#a8d4ff;font-size:13px}
    #state{margin-left:auto;color:#ddd;font-size:13px}
  </style>
  <section role="dialog" aria-label="聽幕設定">
    <header><strong>聽幕</strong><span id="state"></span><button id="close" aria-label="關閉">×</button></header>
    <label>即時翻譯<input id="power" role="switch" type="checkbox"></label>
    <p role="status"></p>
    <div id="ranges"></div>
    <div class="position-row"><span id="positionLabel">字幕位置</span><div id="captionPosition" role="radiogroup" aria-labelledby="positionLabel">
      <label title="靠左"><input type="radio" name="captionPosition" value="left" aria-label="靠左">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3,21V19H21v2H3Zm0-4V15H15v2H3Zm0-4V11H21v2H3ZM3,9V7H15V9H3ZM3,5V3H21V5H3Z"/></svg></label>
      <label title="置中"><input type="radio" name="captionPosition" value="center" aria-label="置中">
        <img src="${chrome.runtime.getURL('player-icons/caption_center.svg')}" alt=""></label>
      <label title="靠右"><input type="radio" name="captionPosition" value="right" aria-label="靠右">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3,5V3H21V5H3ZM9,9V7H21V9H9ZM3,13V11H21v2H3Zm6,4V15H21v2H9ZM3,21V19H21v2H3Z"/></svg></label>
    </div></div>
    <label>語者辨識 <small>Beta</small><small id="speakerStatus"></small><input id="speakerColors" type="checkbox" role="switch"></label>
    <label class="engine">辨識引擎<small id="backend"></small><select id="enginePref" aria-label="辨識引擎">
      <option value="auto">自動（優先 NPU）</option>
      <option value="webgpu">WebGPU</option>
      <option value="gpu">OpenVINO GPU</option>
      <option value="npu">OpenVINO NPU</option>
    </select></label>
    <label>翻譯成<select id="targetLanguage"></select></label>
    <details><summary>自訂詞庫</summary>
      <label for="members">成員名稱</label><textarea id="members" placeholder="名稱 / 別名，以逗號分隔"></textarea>
      <label for="terms">自訂翻譯</label><textarea id="terms" placeholder="原文 = 譯名，每行一組"></textarea>
    </details>
    <details id="audioDetails"><summary>音訊診斷</summary>
      <pre id="audioReport"></pre>
      <button id="saveAudioLog">匯出近 5 分鐘紀錄</button>
    </details>
    <footer>原音與詞庫送至 Gemini<button id="options">API 設定</button></footer>
  </section>`;
  const $=id=>root.getElementById(id);
  const panel=root.querySelector('section'), note=root.querySelector('p');
  const positions=$('captionPosition').querySelectorAll('input');
  const defaults={...captionAppearance.defaults,enginePref:'auto',delaySeconds:0,targetLanguage:'zh-Hant',members:'',terms:''};
  const values={...defaults};
  const sliders=[
    ['fontScale','大小',0,captionAppearance.sizes.length-1,1,'%'],['backgroundAlpha','背景',0,100,25,'%'],
    ['fontWeight','字重',300,900,100,''],['delaySeconds','延遲',0,10,1,' 秒']
  ];
  let active=false, player, timer, closeTimer;
  const send=action=>chrome.runtime.sendMessage({target:'worker',cmd:'player',action});
  let speakerStatus;
  function showSpeaker(){
    const label=$('speakerStatus');
    label.textContent=!$('speakerColors').checked?'已關閉':!active?'待機':speakerStatus||'啟動中';
    label.style.color=['失敗','效能不足','音訊格式異常','推論頻率異常'].includes(label.textContent)?'#ffd395':'';
  }
  function state(on,ready,message,delay,waitForMain){
    active=!!on;
    if(!active){speakerStatus=null;$('backend').textContent='';}
    showSpeaker();
    $('power').checked=active;
    $('state').textContent=active?(ready?(delay?'翻譯中 · 延遲 '+delay/1000+' 秒':'翻譯中 · 即時'):waitForMain?'等待正片音訊':'連線中'):'';
    icon.src=chrome.runtime.getURL(active?'SparkSubtitleOn.svg':'SparkSubtitleOff.svg');
    button.title=active?'聽幕 · 翻譯中':'聽幕';
    button.setAttribute('aria-label',button.title);
    button.setAttribute('aria-pressed',String(active));
    if(message!==undefined)note.textContent=message;
  }
  function draw(){
    for(const [id,,min,max,,unit] of sliders){
      const el=$(id);
      el.value=id==='fontScale'?captionAppearance.stepFor(values[id]):
        id==='fontWeight'?captionAppearance.weight(values):values[id];
      el.style.setProperty('--p',100*(el.value-min)/(max-min)+'%');
      const label=(id==='fontScale'?captionAppearance.sizeAt(el.valueAsNumber):el.value)+unit;
      el.nextElementSibling.value=label;
      el.setAttribute('aria-valuetext',label);
    }
    const alignment=captionAppearance.position(values);
    for(const input of positions)input.checked=input.value===alignment;
    $('speakerColors').checked=values.speakerColors;
    showSpeaker();
    for(const id of ['enginePref','targetLanguage','members','terms'])if(root.activeElement!==$(id))$(id).value=values[id];
  }
  function save(id,value){
    values[id]=value;
    draw();
    chrome.storage.local.set({[id]:value});
    if(['delaySeconds','targetLanguage','members','terms'].includes(id))
      note.textContent=active?'變更會在下次啟動時套用。':values.delaySeconds?'延遲播放需從 Chrome 工具列授權擷取分頁。':'';
  }
  for(const [id,name,min,max,step] of sliders){
    const row=document.createElement('label');
    row.innerHTML=name+'<input type="range"><output></output>';
    const el=row.querySelector('input');
    Object.assign(el,{id,min,max,step});
    el.setAttribute('aria-label',name);
    el.oninput=()=>save(id,id==='fontScale'?captionAppearance.sizeAt(el.valueAsNumber):el.valueAsNumber);
    $('ranges').append(row);
  }
  const optionIcons={
    fontScale:'format_size', backgroundAlpha:'texture', fontWeight:'format_bold',
    delaySeconds:'slow_motion_video', speakerColors:'interpreter_mode', targetLanguage:'translate'
  };
  for(const [id,name] of Object.entries(optionIcons)){
    const image=document.createElement('img');
    image.alt='';
    image.src=chrome.runtime.getURL('player-icons/'+name+'.svg');
    $(id).closest('label').prepend(image);
  }
  for(const [name,list] of [['常用',['zh-Hant','zh-Hans','en','ja','ko']],['全部語言',Object.keys(translationLanguages).sort()]]){
    const group=document.createElement('optgroup');
    group.label=name;
    for(const code of list)group.append(new Option(code+' · '+translationLanguages[code][0],code));
    $('targetLanguage').append(group);
  }
  for(const id of ['enginePref','members','terms','targetLanguage'])$(id).oninput=()=>save(id,$(id).value);
  for(const input of positions)input.onchange=()=>save('captionPosition',input.value);
  $('speakerColors').onchange=()=>save('speakerColors',$('speakerColors').checked);
  async function togglePower(e){
    if(!e.isTrusted || $('power').ariaDisabled==='true')return;
    $('power').ariaDisabled='true';
    note.textContent='';
    try{await send(active?'stop':'start');}
    finally{$('power').ariaDisabled='false';$('power').checked=active;}
  }
  $('power').onchange=togglePower;
  $('options').onclick=e=>{if(e.isTrusted)send('options');};
  $('audioDetails').ontoggle=()=>{
    const open=$('audioDetails').open && !host.hidden;
    audioInspector.show(open?text=>{$('audioReport').textContent=text;}:null);
    if(open)panel.scrollTop=panel.scrollHeight;
  };
  $('saveAudioLog').onclick=e=>{
    if(e.isTrusted)$('saveAudioLog').textContent=audioInspector.export()?'已匯出 · 再次匯出':'尚無紀錄';
  };
  function show(open){
    clearTimeout(closeTimer);
    if(!open && $('audioDetails').open){
      $('audioDetails').open=false;
      audioInspector.show(null);
    }
    host.hidden=!open;
    button.setAttribute('aria-expanded',String(open));
    if(open){
      panel.style.maxHeight=Math.max(80,player.clientHeight-82)+'px';
    }
  }
  $('close').onclick=()=>{show(false);button.focus();};
  button.onclick=e=>{e.stopPropagation();togglePower(e);};
  button.addEventListener('pointerenter',()=>show(true));
  host.addEventListener('pointerenter',()=>clearTimeout(closeTimer));
  for(const surface of [button,host])surface.addEventListener('pointerleave',e=>{
    if(e.pointerType==='touch' || root.activeElement?.matches(':focus-visible'))return;
    clearTimeout(closeTimer);
    closeTimer=setTimeout(()=>show(false),250);
  });
  button.addEventListener('keydown',e=>{
    if(e.key!=='ArrowDown')return;
    e.preventDefault();
    e.stopPropagation();
    show(true);
    $('power').focus({preventScroll:true});
  });
  const abort=new AbortController();
  for(const event of ['click','dblclick','pointerdown','mousedown','mouseup','wheel','keyup','keypress'])
    host.addEventListener(event,e=>e.stopPropagation());
  document.addEventListener('keydown',e=>{
    if(host.hidden)return;
    if(e.key==='Escape'){e.preventDefault();show(false);button.focus();}
    else if(!e.composedPath().includes(host))return;
    e.stopPropagation();
  },{capture:true,signal:abort.signal});
  document.addEventListener('pointerdown',e=>{
    if(!e.composedPath().includes(host)&&!button.contains(e.target))show(false);
  },{capture:true,signal:abort.signal});
  function mount(){
    if(!globalThis.chrome?.runtime?.id){
      clearInterval(timer);abort.abort();button.remove();host.remove();return;
    }
    const next=/^\/(watch|live\/)/.test(location.pathname)&&document.querySelector('#movie_player');
    const controls=next && next.querySelector('.ytp-right-controls');
    if(!controls){show(false);button.remove();host.remove();player=null;return;}
    if(player!==next || !button.isConnected || !host.isConnected){
      player=next;
      const anchor=controls.querySelector('.ytp-subtitles-button,.ytp-settings-button');
      if(anchor)anchor.before(button);else controls.prepend(button);
      player.append(host);
      show(false);
      send('state');
    }
    if(!host.hidden){
      const limit=Math.max(80,player.clientHeight-82)+'px';
      if(panel.style.maxHeight!==limit)panel.style.maxHeight=limit;
    }
  }
  chrome.runtime.onMessage.addListener(m=>{
    if(m.cmd==='speakerStatus' || (m.cmd==='playerState' && m.speakerStatus))
      $('backend').textContent=m.backend||'';
    if(m.cmd==='speakerStatus'){speakerStatus=m.value;showSpeaker();}
    if(m.cmd==='playerState' && m.speakerStatus)speakerStatus=m.speakerStatus;
    if(m.cmd==='playerState')state(m.active,m.ready,m.message,m.delay,m.waitForMain);
    if(m.cmd==='stop')state(false,false,m.message);
  });
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area!=='local')return;
    for(const id of Object.keys(defaults))if(changes[id])values[id]=changes[id].newValue??defaults[id];
    draw();
  });
  chrome.storage.local.get(defaults).then(data=>{Object.assign(values,data);draw();});
  state(false);
  mount();
  timer=setInterval(mount,900);
})();
