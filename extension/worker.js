importScripts('terms.js','key-store.js');
const off = (cmd, data = {}) => chrome.runtime.sendMessage({target: 'off', cmd, ...data});
const current = async () => (await chrome.storage.session.get('state')).state || {};
const page = (id, cmd, data = {}) => chrome.tabs.sendMessage(id, {cmd, ...data});
async function status(state) {
  await chrome.storage.session.set({state});
  if(state.tab)await page(state.tab,'playerState',{active:true,ready:state.ready,delay:state.delay,waitForMain:state.waitForMain}).catch(()=>{});
  await chrome.action.setBadgeBackgroundColor({color: '#126956'});
  await chrome.action.setBadgeText({text: state.active ? (state.ready ? '中' : '…') : ''});
}
async function exists() {
  return (await chrome.runtime.getContexts({contextTypes: ['OFFSCREEN_DOCUMENT']})).length > 0;
}
async function stop(state, message = '') {
  if (state.active) {
    await page(state.tab, 'stop',{message}).catch(() => {});
    if (await exists()) await off('stop').catch(() => {});
  }
  await status({message});
}
async function start({tab, terms, members, inPlayer}) {
  const info = await chrome.tabs.get(tab);
  if (!info.active || !/^https:\/\/www\.youtube\.com\/(watch\?|live\/)/.test(info.url || ''))
    throw Error('請先開啟 YouTube 影片或直播。');
  const ok = await page(tab, 'check').catch(() => false);
  if (!ok) throw Error('請重新整理 YouTube 分頁，等播放器出現再試。');
  if (!(await exists())) await chrome.offscreen.createDocument({
    url: 'audio.html', reasons: ['USER_MEDIA','WORKERS'],
    justification: '擷取 YouTube 分頁原音、維持播放，並用本機語者辨識引擎判斷字幕顏色'
  });
  const sid = crypto.randomUUID();
  const {delaySeconds}=await chrome.storage.local.get({delaySeconds:0});
  const direct=inPlayer && !delaySeconds;
  const streamId = direct ? null : await chrome.tabCapture.getMediaStreamId({targetTabId: tab}).catch(() => {
    throw Error('請在影片分頁點選工具列的聽幕圖示，並確認沒有其他擴充功能正在擷取。');
  });
  const delay=Number.isInteger(delaySeconds)?Math.max(0,Math.min(10,delaySeconds))*1000:0;
  await status({active:true,tab,sid,delay});
  const capture=await page(tab,'start',{delay,direct,sid});
  if (!capture) throw Error(direct?'無法讀取影片音軌，請改從 Chrome 工具列啟動聽幕。':'播放器已變更，請重試。');
  const waitForMain=direct && capture.waitForMain===true;
  if(waitForMain)await status({active:true,tab,sid,delay,waitForMain});
  const {speakerColors,enginePref,targetLanguage} = await chrome.storage.local.get({speakerColors:false,enginePref:'auto',targetLanguage:'zh-Hant'});
  const reply = await off('start', {streamId, direct, waitForMain, tab, terms, members, delay, sid, speakerColors, enginePref, targetLanguage});
  if (!reply?.ok) throw Error(reply?.error || '音訊初始化失敗。');
}
async function route(m, sender) {
  const state = await current();
  const popup = sender.url === chrome.runtime.getURL('popup.html');
  const options = sender.url === chrome.runtime.getURL('options.html');
  const audio = sender.url === chrome.runtime.getURL('audio.html');
  const tab=sender.tab?.id;
  if(tab && sender.frameId===0 && sender.origin==='https://www.youtube.com' && m.cmd==='player'){
    const mine=state.active && state.tab===tab;
    const show=message=>page(tab,'playerState',{active:!!mine,ready:state.ready,delay:state.delay,waitForMain:state.waitForMain,speakerStatus:mine?state.speakerStatus:null,backend:mine?state.backend:null,message});
    if(m.action==='options')return chrome.runtime.openOptionsPage();
    if(m.action==='stop' && mine)return stop(state);
    if(m.action!=='start')return show();
    if(state.active)return show(mine?'':'請先停止另一個分頁的聽幕。');
    if(!await keyStore.exists())return chrome.runtime.openOptionsPage();
    try{
      const {terms,members}=await chrome.storage.local.get({terms:'',members:''});
      await start({tab,inPlayer:true,terms:parseTerms(terms),members:parseMembers(members)});
    }catch(e){
      await stop(await current(),e.message);
      await show(e.message);
    }
    return;
  }
  if (popup && m.cmd === 'start') {
    if (state.active) return;
    try { await start(m); }
    catch (e) { await stop(await current(), e.message); }
  } else if ((popup || options) && m.cmd === 'stop') {
    await stop(state);
  } else if (popup && m.cmd === 'checkState') {
    if (state.active && !(await exists())) await stop(state);
  } else if (audio && state.active && m.sid === state.sid) {
    if(m.cmd==='speakerStatus'){
      await chrome.storage.session.set({state:{...state,speakerStatus:m.value,backend:m.backend}});
      await page(state.tab,'speakerStatus',{value:m.value,backend:m.backend}).catch(()=>{});
    }
    if (m.cmd === 'ready') {
      await status({...state, ready: true, waitForMain:false, reconnecting:false});
    }
    if (m.cmd === 'waitingForMain') await status({...state,ready:false,waitForMain:true,reconnecting:false});
    if (m.cmd === 'reconnecting') await status({...state, ready:false, reconnecting:true});
    if (m.cmd === 'error') await stop(state, m.message);
    if (m.cmd === 'caption') {
      await page(state.tab, 'caption', m.payload).catch(() => stop(state));
    }
  } else if (state.active && sender.tab?.id === state.tab) {
    if (m.cmd === 'trackEnded') return stop(state,'影片音軌已中斷，請重新啟動。');
    if (m.cmd === 'videoFailed') return stop(state,'無法維持延遲畫面，已恢復原音。請將延遲設為 0 秒再試。');
    if (m.cmd === 'reset') await off('reset', {epoch:m.epoch});
    if (m.cmd === 'leave') await stop(state);
  }
}
// Offscreen documents cannot open native ports directly. Never forward
// ports from a content script or from another extension page.
chrome.runtime.onConnect?.addListener(client=>{
  if(client.name!=='tingmu-speakers')return;
  if(client.sender.url!==chrome.runtime.getURL('audio.html') || client.sender.tab){
    client.disconnect();
    return;
  }
  let host;
  try { host=chrome.runtime.connectNative('com.tingmu.speakers'); }
  catch { client.disconnect(); return; }
  client.onDisconnect.addListener(()=>{void chrome.runtime.lastError;host.disconnect();});
  host.onDisconnect.addListener(()=>{void chrome.runtime.lastError;client.disconnect();});
  client.onMessage.addListener(m=>host.postMessage(m));
  host.onMessage.addListener(m=>client.postMessage(m));
});
let chain = Promise.resolve();
function serial(fn) {
  chain = chain.then(fn).catch(e => console.warn(e.message));
  return chain;
}
// Offscreen documents only have the runtime API. Forward live changes
// through the same queue as start/stop, even if the popup has closed.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || (!changes.speakerColors && !changes.enginePref)) return;
  serial(async () => {
    const state = await current();
    if(!state.active || !await exists())return;
    const prefs=await chrome.storage.local.get({speakerColors:false,enginePref:'auto'});
    await off('speakerColors', {
      sid:state.sid, enabled:prefs.speakerColors===true, enginePref:prefs.enginePref
    });
  });
});
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m.target !== 'worker') return;
  serial(() => route(m, sender)).then(() => reply(true));
  return true;
});
function onLeave(id) {
  serial(async () => {
    const state = await current();
    if (state.active && state.tab === id) await stop(state);
  });
}
chrome.tabs.onRemoved.addListener(onLeave);
chrome.tabs.onUpdated.addListener((id, info) => {
  if (info.status === 'loading' && !info.url) onLeave(id);
  if (info.url && !info.url.startsWith('https://www.youtube.com/')) onLeave(id);
});
