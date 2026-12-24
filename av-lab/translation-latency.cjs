// Node 24, GEMINI_API_KEY set. Sends the WAV to Gemini Live Translate.
// node av-lab/translation-latency.cjs speech.wav > .test-output/trace.jsonl
// "paint" means CaptionWindow would display the row, excluding Chrome IPC
// and compositor time. The trailing 15s of silence lets replies drain.
// Replay speech at the extension's 96 ms cadence. stdout contains private text.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'../extension',name+'.js'),'utf8');
const wav=fs.readFileSync(process.argv[2]);
if(wav.toString('ascii',0,4)!=='RIFF'||wav.toString('ascii',36,40)!=='data'||
   wav.readUInt16LE(20)!==1||wav.readUInt16LE(22)!==1||wav.readUInt32LE(24)!==16000||
   wav.readUInt16LE(34)!==16)throw Error('Expected canonical mono PCM16 16 kHz WAV');
const pcm=wav.subarray(44);
const {gemini,LiveText,CaptionWindow}=vm.runInNewContext(
  ['languages','gemini','captions'].map(read).join('\n')+'\n;({gemini,LiveText,CaptionWindow})',
  {setTimeout,clearTimeout,AbortController,fetch,WebSocket,TextDecoder,btoa,console});
const key=process.env.GEMINI_API_KEY;
if(!key)throw Error('Set GEMINI_API_KEY');
const screen=new CaptionWindow();
let start,wake,sendTimer,last='',i=0;
const now=()=>Math.round(performance.now()-start);
const log=(kind,fields)=>console.log(JSON.stringify({ms:now(),kind,...fields}));
function paint(){
  clearTimeout(wake);
  const t=now(),next=screen.tick(t);
  const rows=screen.visible.map(x=>[x.seq,x.shown.text]);
  const state=JSON.stringify(rows);
  if(last!==state){log('paint',{rows});last=state;}
  if(Number.isFinite(next))wake=setTimeout(paint,Math.max(1,next-t));
}
const text=new LiveText(msg=>{
  log('publish',msg);
  screen.push(msg,now());
  paint();
});
function send(){
  const packet=Buffer.alloc(3072);
  if(i<pcm.length)pcm.copy(packet,0,i,i+3072);
  connection.send(packet);
  i+=3072;
  log('send',{audioMs:i/32});
  if(i<pcm.length+32000*15)sendTimer=setTimeout(send,Math.max(0,(i+3072)/32-now()));
  else {connection.close();text.reset();clearTimeout(wake);log('done',{});}
}
const connection=gemini.connect(key,{},{
  target:'zh-Hant',sourceText:false,members:[],
  ready(){start=performance.now();sendTimer=setTimeout(send,96);},
  content(c){
    if(c.outputTranscription?.text)log('delta',{text:c.outputTranscription.text});
    text.accept(c);
  },
  end(code){clearTimeout(sendTimer);console.error(code);process.exitCode=1;}
});
