const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = file => fs.readFileSync(__dirname + '/../extension/' + file, 'utf8');
const later = () => new Promise(resolve => setImmediate(resolve));

test('only Google can receive a connection from extension pages', () => {
  const config = JSON.parse(read('manifest.json'));
  assert.deepEqual(config.host_permissions, [
    'https://generativelanguage.googleapis.com/*', 'https://www.youtube.com/*'
  ]);
  assert.equal(config.content_security_policy.extension_pages.split('connect-src ')[1],
    "'self' https://generativelanguage.googleapis.com wss://generativelanguage.googleapis.com");
  assert.equal(config.options_page, 'options.html');
  assert.doesNotMatch(read('popup.html'), /<input[^>]+(?:password|api.?key)|qwen|dgx/i);
  assert.doesNotMatch(read('popup.js'), /keyStore\.(read|save|remove)\s*\(/);
  assert.match(read('popup.js'), /chrome\.runtime\.openOptionsPage/);
  for (const file of config.content_scripts[0].js)
    assert.doesNotMatch(read(file), /keyStore|indexedDB|auth_tokens/);
});

test('YouTube menu steps match measured caption sizes at 480px height', () => {
  const a = vm.runInNewContext(read('appearance.js') + '\ncaptionAppearance');
  for (const [step,value] of [50,75,100,150,200,300,400].entries()) {
    assert.equal(a.sizeAt(step), value);
    assert.equal(a.stepFor(value), step);
    assert.equal(a.fontPixels(480,value).toFixed(4),[10.6667,16,21.3333,26.6667,32,37.3333,42.6667][step].toFixed(4));
  }
  assert.equal(a.multiplier(87), 0.75);
  assert.equal(a.multiplier(undefined), 1);
  assert.equal(a.multiplier(125),1);
  assert.equal(a.multiplier(25),0.5);
  assert.equal(a.fontPixels(795,100).toFixed(4),'35.3333');
});

function fakeBrowser(status = 200) {
  const requests = [], sockets = [];
  class Socket {
    static OPEN = 1;
    readyState = 1;
    sent = [];
    constructor(url) { this.url = url; sockets.push(this); }
    send(data) { this.sent.push(JSON.parse(data)); }
    close() { this.readyState = 3; }
    event(data) { this.onmessage({data:JSON.stringify(data)}); }
  }
  const mock = {
    WebSocket:Socket, setTimeout, clearTimeout, TextDecoder, AbortController, btoa,
    async fetch(url, config) {
      requests.push({url, config});
      return {status, ok:status===200, async json() {
        return status === 200 ? {name:'authTokens/demo'} : {error:{message:'example'}};
      }};
    }
  };
  const api = vm.runInNewContext((read('languages.js')+'\n'+read('gemini.js')) + '\n({gemini,LiveText})', mock);
  return {...api, requests, sockets};
}

test('one-use session carries glossary and 16k PCM without putting the API key in the URL', async () => {
  const {gemini, requests, sockets} = fakeBrowser();
  const events = [];
  const c = gemini.connect('TEST_ONLY', {'해원':'海嫄'}, {
    ready:()=>events.push('ready'), content:()=>events.push('content'), end:reason=>events.push(reason)
  });
  try {
    await later();
    const {url,config} = requests[0];
    assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/auth_tokens');
    assert.equal(config.headers['x-goog-api-key'],'TEST_ONLY');
    const payload = JSON.parse(config.body);
    assert.equal(payload.uses,1);
    assert.ok(Date.parse(payload.expireTime)>Date.now()+3600000);
    const ws = sockets[0];
    assert.equal(ws.url,'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=authTokens%2Fdemo');
    ws.onopen();
    const setup = ws.sent[0].setup;
    assert.deepEqual(payload.bidiGenerateContentSetup,setup);
    assert.equal(setup.model,'models/gemini-4-live-translate');
    assert.equal(setup.generationConfig.translationConfig.targetLanguageCode,'zh-Hant');
    assert.match(setup.systemInstruction.parts[0].text,/海嫄/);
    const frame = new Uint8Array(3072).fill(7);
    c.send(frame);
    assert.equal(ws.sent.length,1);
    ws.onmessage({data:new TextEncoder().encode('{"setupComplete":{}}').buffer});
    c.send(frame);
    const audio = ws.sent[1].realtimeInput.audio;
    assert.equal(audio.mimeType,'audio/pcm;rate=16000');
    assert.deepEqual(Buffer.from(audio.data,'base64'),Buffer.from(frame));
    ws.event({serverContent:{outputTranscription:{text:'哈囉'}}});
    ws.event({goAway:{timeLeft:'45s'}});
    ws.event({serverContent:{outputTranscription:{text:'舊字幕'}}});
    assert.deepEqual(events,['ready','content','renew']);
  } finally { c.close(); }
});

test('target-language speech is captioned in immediate and delayed sessions', async () => {
  for (const sourceText of [false,true]) {
    const {gemini,requests,sockets}=fakeBrowser();
    const c=gemini.connect('TEST_ONLY',{}, {target:'en',sourceText,end:assert.fail});
    try {
      await later();
      sockets[0].onopen();
      const setup=sockets[0].sent[0].setup;
      assert.deepEqual(JSON.parse(requests[0].config.body).bidiGenerateContentSetup,setup);
      assert.deepEqual(setup.generationConfig.translationConfig,{targetLanguageCode:'en',echoTargetLanguage:true});
      assert.ok(setup.outputAudioTranscription);
      assert.equal(!!setup.inputAudioTranscription,sourceText);
    } finally { c.close(); }
  }
});

test('adjacent echoed and translated English sentences stay separate',()=>{
  const {LiveText}=fakeBrowser(),rows=[];
  const live=new LiveText(({text,final})=>{if(final)rows.push(text)});
  live.accept({outputTranscription:{text:'library tomorrow morning.'}});
  live.accept({outputTranscription:{text:'Remember to bring a blue umbrella.',finished:true}});
  assert.equal(rows[0],'library tomorrow morning.');
  assert.equal(rows.slice(1).join(' '),'Remember to bring a blue umbrella.');
});

test('connection check sends no audio and a cancelled handshake cannot open a socket', async () => {
  const {gemini,sockets} = fakeBrowser();
  const verification = gemini.verify('fake');
  await later();
  sockets[0].onopen();
  sockets[0].event({setupComplete:{}});
  await verification;
  assert.equal(sockets[0].sent.length,1);
  assert.equal(sockets[0].readyState,3);
  const session = gemini.connect('fake', {}, {end:assert.fail});
  session.close();
  await later();
  assert.equal(sockets.length,1);
});

test('missing, rejected and rate-limited keys produce distinct errors', async () => {
  for (const [code,key,expected] of [[200,'','missing'],[403,'fake','access'],[429,'fake','quota']]) {
    const {gemini,sockets} = fakeBrowser(code);
    await assert.rejects(gemini.verify(key), reason => reason===expected);
    assert.equal(sockets.length,0);
  }
});

test('translation deltas preserve drafts, punctuation, separate turns and reset', () => {
  const {LiveText} = fakeBrowser();
  const rows = [];
  const live = new LiveText(({text,seq,final})=>rows.push([seq,text,final]));
  live.accept({modelTurn:{parts:[]}});
  live.accept({outputTranscription:{text:'今天'}});
  live.accept({outputTranscription:{text:'好嗎？可以'}});
  live.accept({turnComplete:true});
  live.accept({outputTranscription:{text:'先前'}});
  live.reset();
  live.accept({outputTranscription:{text:'跳轉後',finished:true}});
  assert.deepEqual(rows,[[1,'今天',false],[1,'今天好嗎？',true],[2,'可以',false],[2,'可以',true],
    [3,'先前',false],[3,'跳轉後',true]]);
});

test('translated language and prompt follow the same selection',()=>{
  const setup=vm.runInNewContext((read('languages.js')+'\n'+read('gemini.js')).replace('return {connect, verify, messages}', 'return {setup}')+'\ngemini.setup');
  for(const [value,code] of [['ja','ja'],['ko','ko'],['en','en'],['zh-Hans','zh-Hans'],['unknown','zh-Hant']]){
    const cfg=setup({},value);
    assert.equal(cfg.generationConfig.translationConfig.targetLanguageCode,code);
    assert.equal(cfg.systemInstruction.parts[0].text.includes('Traditional Chinese'),code==='zh-Hant');
  }
});
test('member names, optional aliases and glossary are generated per session',()=>{
  const setup=vm.runInNewContext((read('languages.js')+'\n'+read('gemini.js')).replace('return {connect, verify, messages}', 'return {setup}')+'\ngemini.setup');
  const prompt=(members,terms={},lang='zh-Hant')=>setup(terms,lang,members).systemInstruction.parts[0].text;
  assert.doesNotMatch(prompt([]),/Members:/);
  assert.match(prompt([['Alex'],['Jamie']]),/Members: Alex, Jamie/);
  const languages=vm.runInNewContext(read('languages.js')+'\ntranslationLanguages');
  assert.equal(Object.keys(languages).length,79);
  for(const [code,[native,target]] of Object.entries(languages)){
    assert.ok(native);
    const cfg=setup({},code,[['Alex']]);
    assert.equal(cfg.generationConfig.translationConfig.targetLanguageCode,code);
    const instruction=cfg.systemInstruction.parts[0].text;
    assert.ok(instruction.includes(target+' ('+code+')'));
    assert.doesNotMatch(instruction,/Korean particles|never in Chinese|listed in English/);
    if(!code.startsWith('zh')) assert.doesNotMatch(instruction,/Chinese/);
  }
  const text=prompt([['Jamie','Jay','J']],{fans:'粉絲'});
  assert.match(text,/Members: Jamie\./);
  assert.ok(text.includes(JSON.stringify({name:'Jamie',aliases:['Jay','J']})));
  assert.match(text,/粉絲/);
  assert.doesNotMatch(prompt([['小明']]),/never in Chinese|Jamie|粉絲/);
  assert.doesNotMatch(prompt([['Alex']],{},'ja'),/never in Chinese/);
});
