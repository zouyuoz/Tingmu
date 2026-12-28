const $ = id => document.getElementById(id);
const send = (cmd, data = {}) => chrome.runtime.sendMessage({target:'worker',cmd,...data});
let active = false;
let configured = false;
let busy = false;
// Grip geometry in design units at 150% display scale.
const gripStyle = {
  width:17, height:32, tip:8, rim:1.4,
  left:'#b6b9bb', right:'#606775', bottom:'#415670',
  face:'#f4f3ee', light:'#ffffff', shade:'#d2d1c6',
  greenLight:'#a6e492', green:'#46bb3f', greenDark:'#218d28'
};

function drawGrip(ctx, w, h) {
  const g = gripStyle;
  const W = g.width, H = g.height, mid = W/2;
  ctx.save();
  ctx.scale(w/W,h/H);
  function gradient(vertical, stops) {
    const fill=ctx.createLinearGradient(0,0,vertical?0:W,vertical?H:0);
    for (const [offset,color] of stops) fill.addColorStop(offset,color);
    return fill;
  }
  function shape(inset,top,point,fill) {
    const y=point-(mid-inset)*g.tip/mid;
    ctx.beginPath();
    ctx.moveTo(inset,top+1.5);
    ctx.quadraticCurveTo(inset,top,inset+1.5,top);
    ctx.lineTo(W-inset-1.5,top);
    ctx.quadraticCurveTo(W-inset,top,W-inset,top+1.5);
    ctx.lineTo(W-inset,y);
    ctx.lineTo(mid,point);
    ctx.lineTo(inset,y);
    ctx.closePath();
    ctx.fillStyle=fill;
    ctx.fill();
  }
  // Bevel, folded green edge and recessed ivory face.
  shape(.45,.6,H-.35,gradient(false,[[0,g.left],[.5,g.bottom],[1,g.right]]));
  shape(g.rim,1.65,H-2.45,gradient(false,[[0,g.greenLight],[.35,g.green],[1,g.greenDark]]));
  shape(g.rim,5.8,H-5.2,gradient(false,[
    [0,'#dadbd9'],[.16,g.light],[.29,g.face],[.7,g.face],[.86,g.shade],[1,'#9e9d94']
  ]));
  ctx.fillStyle=gradient(false,[[0,g.greenLight],[.65,g.green],[1,g.greenDark]]);
  ctx.fillRect(g.rim,2.3,W-2*g.rim,3.4);
  ctx.fillStyle='rgba(255,255,255,.45)';
  ctx.fillRect(g.rim+1,1.75,W-2*g.rim-2,1);
  ctx.fillStyle='rgba(102,108,94,.22)';
  ctx.fillRect(g.rim,5.7,W-2*g.rim,1);
  ctx.restore();
}
const sliders = ['backgroundAlpha','fontScale','fontWeight'];
function previewAppearance() {
  const delay = $('delaySeconds');
  positionThumb(delay,delay.valueAsNumber/10);
  $('delaySecondsValue').value=delay.value+' 秒';
  delay.setAttribute('aria-valuetext',delay.value+' 秒');
  const appearance = {};
  for (const id of sliders) {
    const slider = $(id);
    const number = id === 'fontScale' ? captionAppearance.sizeAt(slider.valueAsNumber) : slider.valueAsNumber;
    const value = id==='fontWeight' ? String(number) : number + '%';
    const progress = (slider.valueAsNumber - slider.min) / (slider.max - slider.min);
    positionThumb(slider,progress);
    slider.setAttribute('aria-valuetext', value);
    $(id + 'Value').value = value;
    appearance[id] = number;
  }
  $('sample').style.fontSize = 18 * captionAppearance.multiplier(appearance.fontScale) + 'px';
  captionAppearance.apply($('sample'), appearance);
  return appearance;
}
function memberList(){return parseMembers($('members').value);}
function glossary(){
  const raw=$('terms').value;
  $('count').textContent=raw.split(/\r?\n/).filter(s=>s.trim()).length+' / 40';
  return parseTerms(raw);
}
function settings() {
  try {
    memberList();
    glossary();
    $('tab-termsPane').style.color = '';
    $('saved').textContent = active ? '詞庫變更會在下次啟動時套用' : '設定保存在這台電腦';
    $('saved').className = '';
    $('toggle').disabled = busy;
  } catch(e) {
    $('saved').textContent = e.message;
    $('saved').className = 'error';
    $('toggle').disabled = busy || (configured && !active);
    $('tab-termsPane').style.color = '#ac2200';
    if (!active && $('termsPane').hidden) selectTab($('tab-termsPane'));
  }
}
let speakerStatus;
function showSpeaker(){
  const label=$('speakerStatus');
  label.textContent=!$('speakerColors').checked?'已關閉':!active?'待機':speakerStatus||'啟動中';
  label.style.color=['失敗','效能不足','音訊格式異常','推論頻率異常'].includes(label.textContent)?'#b73900':'';
}
$('exportLog').onclick=async()=>{
  const log=await chrome.runtime.sendMessage({cmd:'speakerLog'}).catch(()=>null);
  if(!log?.rows.length){
    $('logNote').textContent='近 5 分鐘無紀錄';
    return;
  }
  log.version=chrome.runtime.getManifest().version;
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(log,null,2)],{type:'application/json'}));
  a.download='tingmu-speakers-'+Date.now()+'.json';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  $('logNote').textContent='已匯出 '+log.rows.length+' 筆';
};
function render(s = {}) {
  active = !!s.active;
  speakerStatus=s.speakerStatus;
  $('backend').textContent=active?s.backend||'':'';
  showSpeaker();
  $('tag').textContent = active ? (s.ready ? '翻譯中' : s.waitForMain ? '等待正片音訊' : s.reconnecting ? '重新連線中' : '連線中') : translationLanguages[$('target').value][0];
  $('tag').classList.toggle('live', active && s.ready);
  $('toggle').textContent = active ? '停止字幕' : configured ? '啟動字幕' : '開始設定';
  $('toggle').className = active ? 'stop' : '';
  $('status').textContent = s.message || '';
  $('status').className = s.message ? 'error' : '';
  settings();
}
async function init() {
  const local = await chrome.storage.local.get({enginePref:'auto',delaySeconds:0,members:'',terms:'',targetLanguage:'zh-Hant',...captionAppearance.defaults});
  $('delaySeconds').value=local.delaySeconds;
  $('delaySeconds').oninput=()=>{
    previewAppearance();
    chrome.storage.local.set({delaySeconds:$('delaySeconds').valueAsNumber});
    if(active)$('status').textContent='影音延遲會在下次啟動字幕時套用';
  };
  $('backgroundAlpha').value = local.backgroundAlpha;
  $('fontScale').value = captionAppearance.stepFor(local.fontScale);
  $('fontWeight').value = captionAppearance.weight(local);
  $('enginePref').value=local.enginePref;
  $('enginePref').onchange=()=>chrome.storage.local.set({enginePref:$('enginePref').value});
  $('captionPosition').value = captionAppearance.position(local);
  $('captionPosition').onchange = () => chrome.storage.local.set({captionPosition:$('captionPosition').value});
  $('speakerColors').checked = local.speakerColors;
  $('speakerColors').onchange = () => chrome.storage.local.set({speakerColors:$('speakerColors').checked});
  $('members').value = local.members;
  $('terms').value = local.terms;
  const target = $('target');
  const common = ['zh-Hant','zh-Hans','en','ja','ko'];
  for (const [label,codes] of [['常用',common],['全部語言',Object.keys(translationLanguages).sort()]]) {
    const group = document.createElement('optgroup');
    group.label = label;
    for (const code of codes) {
      const option = new Option('', code);
      const prefix = document.createElement('span');
      prefix.textContent = code;
      option.append(prefix, ' · ' + translationLanguages[code][0]);
      option.lang = code;
      option.dir = 'auto';
      group.append(option);
    }
    target.append(group);
  }
  target.value = Object.hasOwn(translationLanguages,local.targetLanguage) ? local.targetLanguage : 'zh-Hant';
  $('target').onchange = () => {
    chrome.storage.local.set({targetLanguage:$('target').value});
    if (!active) $('tag').textContent=translationLanguages[$('target').value][0];
  };
  $('version').textContent='v'+chrome.runtime.getManifest().version;
  $('manage').onclick=()=>chrome.runtime.openOptionsPage();
  previewAppearance();
  for (const id of sliders) $(id).oninput = () => {
    const appearance = previewAppearance();
    chrome.storage.local.set({[id]:appearance[id]});
  };
  $('members').oninput = $('terms').oninput = () => {
    settings();
    chrome.storage.local.set({members:$('members').value,terms:$('terms').value});
  };
  configured = await keyStore.exists();
  $('keyState').textContent = configured ? '已儲存' : '尚未設定';
  chrome.storage.onChanged.addListener((changes, area) => {
    if(area==='local' && changes.enginePref)$('enginePref').value=changes.enginePref.newValue||'auto';
    if(area==='local' && (changes.captionPosition || changes.rightScroll)){
      for(const key of ['captionPosition','rightScroll'])
        if(changes[key])local[key]=changes[key].newValue;
      $('captionPosition').value=captionAppearance.position(local);
    }
    if(area==='local' && changes.speakerColors){
      $('speakerColors').checked=!!changes.speakerColors.newValue;
      showSpeaker();
    }
    if (area === 'session' && changes.state) render(changes.state.newValue);
  });
  await send('checkState');
  render((await chrome.storage.session.get('state')).state);
  $('toggle').onclick = async () => {
    if (!active && !configured) return chrome.runtime.openOptionsPage();
    busy = $('toggle').disabled = true;
    try {
      if (active) await send('stop');
      else {
        const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
        await send('start', {tab:tab.id, members:memberList(), terms:glossary()});
      }
      busy = false;
      render((await chrome.storage.session.get('state')).state);
    } catch(e) {
      busy = false;
      render({message:e.message});
    }
  };
}
init().catch(() => { $('status').textContent = '無法讀取設定，請重新載入聽幕。'; });
document.getElementById('closeCard').onclick = () => window.close();

// Rasterize the grip and ticks directly on a physical-pixel grid.
// Keep native range hit testing, keyboard control and accessibility.
function positionThumb(slider, progress) {
  const d=devicePixelRatio, row=slider.parentElement;
  const rect=slider.getBoundingClientRect(), box=row.getBoundingClientRect();
  let canvas=row.querySelector('canvas');
  if(!canvas) {
    canvas=document.createElement('canvas');
    canvas.setAttribute('aria-hidden','true');
    row.append(canvas);
  }
  const W=canvas.width=Math.round(Math.round(rect.width/4)*4*d), H=canvas.height=Math.round(rect.height*d);
  Object.assign(canvas.style,{left:(Math.round(rect.left*d)/d-box.left)+'px',top:(Math.round(rect.top*d)/d-box.top)+'px',
    width:W/d+'px',height:H/d+'px'});
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const w=Math.round(gripStyle.width*d/1.5),h=Math.round(gripStyle.height*d/1.5),edge=Math.round(d);
  const at=t=>edge+Math.round((W-w-2*edge)*t);
  const steps=(slider.max-slider.min)/slider.step;
  ctx.fillStyle='#86847d';
  for(let i=0;i<=steps;i++)ctx.fillRect(at(i/steps)+(w>>1),H-Math.round(3*d),1,Math.round(3*d));
  if (!W || !H) return;
  if(canvas.grip?.width!==w || canvas.grip.height!==h){
    const surface=new OffscreenCanvas(w,h);
    const brush=surface.getContext('2d',{willReadFrequently:true});
    drawGrip(brush,w,h);
    canvas.grip=brush.getImageData(0,0,w,h);
  }
  ctx.putImageData(canvas.grip,at(progress),Math.round((H-h)/2));
}
window.addEventListener('resize',previewAppearance);

const tabs = [...document.querySelectorAll('[role=tab]')];
function selectTab(selected) {
  for (const tab of tabs) {
    const current = tab === selected;
    tab.setAttribute('aria-selected', String(current));
    tab.tabIndex = current ? 0 : -1;
    $(tab.getAttribute('aria-controls')).hidden = !current;
  }
  selected.focus();
  if (!$('style').hidden) previewAppearance();
}
tabs.forEach((tab,i)=>{
  tab.onclick=()=>selectTab(tab);
  tab.onkeydown=e=>{
    const next={ArrowLeft:i-1,ArrowRight:i+1,Home:0,End:tabs.length-1}[e.key];
    if(next===undefined)return;
    e.preventDefault();
    selectTab(tabs[(next+tabs.length)%tabs.length]);
  };
});
