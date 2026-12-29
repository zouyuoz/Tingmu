(() => {
  if (globalThis.closeSpeakerLab) return globalThis.closeSpeakerLab();
  const names = ["Lily","Haewon","Sullyoon","BAE","Jiwoo","Kyujin","Unknown","Overlap"];
  const host = document.createElement("div");
  host.id = "speaker-lab";
  const root = host.attachShadow({mode:"open"});
  root.innerHTML = `
    <style>
    :host{all:initial;position:fixed;top:76px;right:18px;z-index:2147483647;color:#f1f3ff;
      font:14px/1.5 system-ui;width:min(345px,94vw);color-scheme:dark}
    section{background:#161826fa;border:1px solid #43465b;border-radius:16px;padding:15px;
      box-shadow:0 12px 45px #0006;max-height:78vh;overflow:auto}
    header,footer,nav,article{display:flex;align-items:center;gap:5px;margin:5px 0}
    b{flex:1;font-size:16px}time{font-variant-numeric:tabular-nums;color:#83efcf}
    button,select{cursor:pointer;background:#303346;color:inherit;border:0;border-radius:7px;padding:7px;font:inherit}
    button:hover,select:hover{background:#494d65}button:active,.active,#export{background:#83efcf;color:#122a28}
    nav{display:grid;grid-template-columns:1fr 1fr}
    nav button{text-align:left}strong{color:#b8adff;margin-right:10px}
    small{color:#bec2dc;display:block;min-height:21px}
    main{max-height:185px;overflow:auto}article button{font-size:12px;padding:6px}
    article button:first-child{flex:1}article.current{outline:1px solid #83efcf;outline-offset:-1px}
    footer{justify-content:space-between}#info{color:#ffd699}
    </style>
    <section>
    <header><b>聽幕 · 語者標註</b><time></time><button id="close">×</button></header>
    <select id="mode"><option value="hold">按住標記</option><option value="tap">點按換人</option><option value="review">逐段審核</option></select>
    <button id="play">播放／暫停</button><button id="undo">復原</button>
    <small id="hint"></small><nav></nav><small id="info"></small>
    <footer><span id="count"></span><button id="next">播放待審</button></footer>
    <main></main>
    <footer><button id="load">匯入 JSON</button><input hidden type="file" accept=".json">
    <button id="side">移到左側</button><button id="export">匯出 JSON</button></footer>
    </section>`;
  document.body.append(host);
  const $ = s => root.querySelector(s);
  const on = new AbortController();
  const listen = (el,type,fn) => el.addEventListener(type,fn,{capture:true,signal:on.signal});
  const id = () => new URL(location.href).searchParams.get("v");
  const video = () => document.querySelector("#movie_player video.html5-main-video") || document.querySelector("video");
  const ad = () => !!document.querySelector("#movie_player.ad-showing,#movie_player.ad-interrupting");
  const now = () => Math.round((video()?.currentTime || 0)*1000);
  const mode = () => $("#mode").value;
  const say = s => $("#info").textContent = s;
  const stamp = n => Math.floor(n/60000)+":"+((n%60000)/1000).toFixed(2).padStart(5,"0");
  const key = () => "timeline:"+current;
  let current, ready=false, rows=[], history=[], recording, chosen, preview, timer;
  function cancel() {
    recording=preview=null;
    root.querySelectorAll(".active").forEach(b=>b.classList.remove("active"));
  }
  globalThis.closeSpeakerLab = () => {
    if (recording) finish();
    clearInterval(timer);
    on.abort();
    host.remove();
    delete globalThis.closeSpeakerLab;
  };
  $("#close").onclick = globalThis.closeSpeakerLab;
  function update() {
    if (!chrome.runtime?.id) return globalThis.closeSpeakerLab();
    if (current !== id()) {
      current=id(); cancel(); rows=[]; history=[]; chosen=null; ready=false;
      draw();
      if (!current) return say("請開啟 YouTube 影片播放頁");
      const k=key();
      chrome.storage.local.get(k).then(data=>{
        if (k!==key()) return;
        rows=data[k]||[]; ready=true; say(""); draw();
      }).catch(()=>say("讀取失敗，請重新整理"));
    }
    $("time").textContent=stamp(now());
    if (ad()) {cancel();return say("廣告期間暫停標註");}
    if ($("#info").textContent.startsWith("廣告")) say("");
    if (preview && now()>=preview.end_ms && !video()?.seeking) {
      video()?.pause(); preview=null;
    }
    if (recording) {
      if (recording.video!==video() || now()<recording.start_ms) {
        cancel(); say("播放器變動，已取消本段");
      } else if (video().ended) finish();
      else say("● "+recording.speaker+" · "+stamp(now()-recording.start_ms));
    }
  }
  function usable() {
    return ready && current===id() && video() && !ad();
  }
  function save() {
    rows.sort((a,b)=>a.start_ms-b.start_ms);
    chrome.storage.local.set({[key()]:rows}).catch(()=>say("儲存失敗，請立即匯出"));
    draw();
  }
  function change(fn) {
    if (!usable()) return;
    history.push(rows); if (history.length>25) history.shift();
    rows=fn(rows); save();
  }
  function draw() {
    $("#count").textContent=rows.length+" 段 · "+rows.filter(r=>!r.speaker).length+" 待審";
    const list=$("main");
    list.replaceChildren();
    rows.forEach(r=>{
      const line=document.createElement("article");
      if (chosen===r) line.className="current";
      function button(text,act) {
        const b=document.createElement("button");
        b.textContent=text; b.onclick=act; line.append(b);
      }
      button(stamp(r.start_ms)+" – "+stamp(r.end_ms)+"  "+(r.speaker||"待審"),()=>{
        $("#mode").value="review"; hint(); play(r);
      });
      button("切",()=>{
        const t=now();
        if (t<=r.start_ms || t>=r.end_ms) return say("請先暫停在片段內的換人位置");
        cancel(); chosen=null;
        change(all=>all.flatMap(x=>x===r?[{...r,end_ms:t,speaker:null},
          {...r,start_ms:t,speaker:null}]:[x]));
        say("已切為兩段，請重新標記");
      });
      button("修",()=>{
        const value=prompt("起點與終點（秒），以空格分隔",r.start_ms/1000+" "+r.end_ms/1000);
        if (!value) return;
        const [a,b]=value.trim().split(/\s+/).map(x=>Math.round(Number(x)*1000));
        if (!(a>=0 && b>a && Number.isSafeInteger(b))) return say("時間無效");
        cancel(); chosen=null;
        change(all=>all.map(x=>x===r?{...r,start_ms:a,end_ms:b}:x));
      });
      button("×",()=>{cancel(); chosen=null; change(all=>all.filter(x=>x!==r));});
      list.append(line);
    });
    const line=list.querySelector(".current");
    if (line) list.scrollTop=line.offsetTop-list.offsetTop;
    else list.scrollTop=list.scrollHeight;
  }
  function play(r) {
    if (!usable()) return;
    cancel(); chosen=r; draw();
    if (!r) {video().pause();return say("沒有待審片段");}
    say("按數字確認，R 重播，X 刪除此段");
    preview=r;
    video().currentTime=r.start_ms/1000;
    video().play().catch(()=>say("請手動播放"));
  }
  function next() {
    $("#mode").value="review"; hint(); play(rows.find(r=>!r.speaker));
  }
  function finish() {
    const r=recording;
    cancel();
    if (!r || !usable() || video()!==r.video || video().seeking) return;
    const end_ms=now();
    if (end_ms-r.start_ms<100) return say("片段太短，已略過");
    change(all=>all.concat({start_ms:r.start_ms,end_ms,speaker:r.speaker}));
    say("已記錄 "+r.speaker);
  }
  function begin(i) {
    if (!usable()) return;
    const speaker=names[i];
    if (mode()==="review") {
      if (!chosen) return say("請先按「播放待審」或選擇片段");
      change(all=>all.map(r=>r===chosen?{...r,speaker}:r));
      return next();
    }
    if (recording) {
      const same=recording.speaker===speaker;
      finish();
      if (same) return;
    }
    if (video().seeking) return say("定位中，請稍候");
    recording={speaker,start_ms:now(),video:video()};
    $("nav").children[i].classList.add("active");
    if (video().paused) video().play().catch(()=>{cancel();say("請手動播放");});
  }
  names.forEach((name,i)=>{
    const b=document.createElement("button");
    b.innerHTML="<strong>"+(i+1)+"</strong>"+name;
    b.onpointerdown=e=>{b.setPointerCapture(e.pointerId);begin(i);};
    b.onlostpointercapture=()=>{if (mode()==="hold" && recording?.speaker===name) finish();};
    $("nav").append(b);
  });
  function hint() {
    cancel(); chosen=null; say("");
    $("#hint").textContent={
      hold:"按住 1–8 或下方按鈕，放開存段",
      tap:"換人按新數字，再按同一鍵結束",
      review:"選一段，按數字標人並自動播下一段"
    }[mode()];
  }
  $("#mode").onchange=()=>{hint(); draw(); $("#mode").blur();};
  $("#next").onclick=next;
  $("#play").onclick=()=>{if(usable()) video().paused?video().play():video().pause();};
  $("#undo").onclick=()=>{if(usable() && history.length){cancel();chosen=null;rows=history.pop();save();say("已復原");}};
  $("#side").onclick=()=>{
    const left=host.style.left!=="18px";
    host.style.left=left?"18px":"auto"; host.style.right=left?"auto":"18px";
    $("#side").textContent=left?"移到右側":"移到左側";
  };
  function hotkey(e) {
    if (!usable() || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey ||
        e.target.closest?.("input,textarea,select,[contenteditable=true]") || root.activeElement===$("#mode")) return;
    const match=/^(?:Digit|Numpad)([1-8])$/.exec(e.code);
    if (!match && !(mode()==="review" && chosen && ["KeyR","KeyX"].includes(e.code))) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.type==="keyup") {
      if (match && mode()==="hold" && recording?.speaker===names[match[1]-1]) finish();
    } else if (!e.repeat) {
      if (match) begin(match[1]-1);
      else if (e.code==="KeyR") play(chosen);
      else {change(all=>all.filter(r=>r!==chosen)); next();}
    }
  }
  listen(window,"keydown",hotkey); listen(window,"keyup",hotkey);
  listen(window,"blur",()=>{if(recording) finish();});
  listen(document,"seeking",e=>{if(recording && e.target===video()){cancel();say("跳轉已取消本段");}});
  $("#load").onclick=()=>$("input").click();
  $("input").onchange=async e=>{
    const file=e.target.files[0]; e.target.value="";
    if (!file || !usable()) return;
    try {
      const data=JSON.parse(await file.text());
      if (!usable() || data.video_id!==current || !Array.isArray(data.segments)) throw Error();
      const incoming=data.segments.map(({start_ms:a,end_ms:b,speaker:s})=>{
        if (!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||a<0||b<=a||
            !(s===null||names.includes(s))) throw Error();
        return {start_ms:a,end_ms:b,speaker:s};
      });
      if (rows.length && !confirm("取代本片現有標註？可按復原。")) return;
      $("#mode").value="review"; hint(); change(()=>incoming); say("已匯入，按「播放待審」開始");
    } catch {say("格式或影片 ID 不符，未匯入");}
  };
  $("#export").onclick=()=>{
    if (!usable()) return;
    if (recording) finish();
    const data={version:1,video_id:current,url:"https://www.youtube.com/watch?v="+current,segments:rows};
    const link=document.createElement("a");
    link.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
    link.download=current+".speakers.json"; link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  };
  listen(document,"fullscreenchange",()=> (document.fullscreenElement || document.body).append(host));
  if (document.fullscreenElement) document.fullscreenElement.append(host);
  hint(); update(); timer=setInterval(update,60);
})();
