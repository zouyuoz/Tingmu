// Shared between the options-page connection check and offscreen audio.
const gemini = (() => {
  const host = 'generativelanguage.googleapis.com';
  const model = 'models/gemini-4-live-translate';
  const messages = {
    missing: '請先完成聽幕的初次設定。',
    access: 'Google 拒絕存取。請到擴充功能選項確認金鑰與專案權限。',
    quota: 'Gemini 已達用量或速率上限，請稍後再試。',
    config: 'Google 未接受翻譯設定，請確認專案支援 Gemini 4 Live Translate。',
    network: '無法連上 Gemini，請檢查網路後重試。',
    delay: '網路延遲過高，請重新啟動字幕。',
    silence: '長時間沒有收到音訊，字幕已停止。'
  };
  function failure(reason, status) {
    const info = String(reason || '').toLowerCase();
    if ([429,1013].includes(status) || /quota|resource_exhausted|rate limit/.test(info)) return 'quota';
    if ([401,403].includes(status) || /api.?key|permission|unauthenticated|credential/.test(info)) return 'access';
    if ([400,404,1007,1008].includes(status) || /invalid_argument/.test(info)) return 'config';
    return 'network';
  }
  function setup(terms, target, members = []) {
    const code = Object.hasOwn(translationLanguages,target) ? target : 'zh-Hant';
    const language = translationLanguages[code][1];
    let text = 'Translate speech naturally into ' + language + ' (' + code + '). Identify the spoken language from the audio, including language switches. Preserve each speaker’s tone.';
    if (members.length) {
      const roster = members.map(([name]) => name).join(', ');
      text += ' Members: ' + roster + '. Match spoken names by pronunciation and context, accounting for inflections, particles and forms of address in the spoken language.';
      text += ' Keep the exact listed spelling and script of each name in the translation. Do not translate or transliterate names. Do not change ordinary words.';
      const aliases = members.filter(group => group.length > 1).map(([name,...aliases]) => ({name,aliases}));
      if (aliases.length) text += ' When context indicates a member, render any spoken alias as its listed name: ' + JSON.stringify(aliases);
    }
    if (Object.keys(terms).length)
      text += ' Use this glossary (original to preferred translation): ' + JSON.stringify(terms);
    return {
      model, systemInstruction:{parts:[{text}]}, outputAudioTranscription:{},
      generationConfig:{responseModalities:['AUDIO'], translationConfig:{
        // Captions come from output audio transcription, including same-language speech.
        targetLanguageCode:code, echoTargetLanguage:true
      }}
    };
  }
  // Never place the long-lived key in a WebSocket URL. Each connection uses
  // a one-use token locked to its specific translation configuration.
  async function token(key, config, signal) {
    const response = await fetch('https://' + host + '/v1beta/auth_tokens', {
      method:'POST', redirect:'error', credentials:'omit', cache:'no-store', signal,
      headers:{'Content-Type':'application/json','x-goog-api-key':key},
      // Allow an hour-long broadcast session. The default one-minute window
      // for opening a new session still applies and the token works only once.
      body:JSON.stringify({uses:1, expireTime:new Date(Date.now()+65*60000).toISOString(),
        bidiGenerateContentSetup:config})
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.name) throw failure(data.error?.message, response.status);
    return data.name;
  }
  function connect(key, terms, {ready, content, end, target, members, sourceText}) {
    let ws, closed = false, started = false;
    const controller = new AbortController();
    const timeout = setTimeout(() => finish('network'), 22000);
    function close() {
      if (closed) return;
      closed = true;
      clearTimeout(timeout);
      controller.abort();
      ws?.close();
    }
    function finish(code) {
      if (closed) return;
      close();
      end(code);
    }
    async function open() {
      if (!key) return finish('missing');
      const config = setup(terms,target,members);
      if(sourceText) config.inputAudioTranscription={};
      const name = await token(key, config, controller.signal);
      if (closed) return;
      const url = 'wss://' + host + '/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';
      ws = new WebSocket(url + '?access_token=' + encodeURIComponent(name));
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => {
        if (!closed) ws.send(JSON.stringify({setup:config}));
      };
      const decoder = new TextDecoder();
      ws.onmessage = ({data}) => {
        if (closed) return;
        let event;
        try { event = JSON.parse(typeof data === 'string' ? data : decoder.decode(data)); }
        catch { return finish('network'); }
        if (event.error) return finish(failure(event.error.message, event.error.code));
        if (event.setupComplete != null && !started) {
          clearTimeout(timeout);
          started = true;
          ready();
        }
        if (event.serverContent && started && !closed) content(event.serverContent);
        if (event.goAway) finish('renew');
      };
      ws.onclose = e => finish(failure(e.reason, e.code));
    }
    open().catch(code => finish(Object.hasOwn(messages, code) ? code : 'network'));
    return {
      close,
      send(bytes) {
        if (closed || !started || ws.readyState !== WebSocket.OPEN) return;
        if (ws.bufferedAmount > 90000) return finish('delay');
        const data = btoa(String.fromCharCode(...bytes));
        ws.send(JSON.stringify({realtimeInput:{audio:{mimeType:'audio/pcm;rate=16000', data}}}));
        return true;
      }
    };
  }
  function verify(key) {
    return new Promise((resolve,reject) => {
      const connection = connect(key, {}, {
        ready() { connection.close(); resolve(); },
        content() {},
        end:reject
      });
    });
  }
  return {connect, verify, messages};
})();

// Convert incremental output transcripts to the full revisions expected by
// CaptionWindow. Translated audio is discarded so the original remains audible.
class LiveText {
  constructor(publish) {
    this.publish = publish;
    this.seq = 1;
    this.reset();
  }
  reset() {
    clearTimeout(this.timer);
    this.pending = '';
  }
  emit(final) {
    const text = this.pending.trim();
    if (text) {
      this.publish({text, seq:this.seq, final});
      if (final) this.seq++;
    }
    if (final) this.reset();
  }
  accept(content) {
    const part = content.outputTranscription;
    const delta = part?.text || '';
    // Echoed and translated sentences can arrive without a separating space.
    if (/[a-z]{3,}\.$/.test(this.pending) && /^[A-Z][a-z]/.test(delta)) this.emit(true);
    for (const char of delta) {
      this.pending += char;
      if ('。！？!?\n'.includes(char) || this.pending.length >= 38 ||
          (this.pending.length >= 20 && '，、；, '.includes(char))) this.emit(true);
    }
    if (part?.finished || content.turnComplete) this.emit(true);
    else if (delta && this.pending) {
      this.emit(false);
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.emit(true), 1350);
    }
  }
}
