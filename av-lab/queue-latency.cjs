// Compare identical publish events using exact timer deadlines. No API calls.
// node av-lab/queue-latency.cjs trace.jsonl [older-captions.js]
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const trace=fs.readFileSync(process.argv[2],'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line));
if(trace.at(-1)?.kind!=='done')throw Error('Expected a complete translation-latency trace');
const events=trace.filter(row=>row.kind==='publish');
const arrivals=new Map();
for(const {seq,ms} of events)if(!arrivals.has(seq))arrivals.set(seq,ms);
if(!arrivals.size)throw Error('No published cues');

function summarize(label,frames){
  const first=new Map();
  for(const {ms,rows} of frames){
    for(const [seq] of rows)if(!first.has(seq))first.set(seq,ms);
  }
  const waits=[...first].map(([seq,t])=>t-arrivals.get(seq)).sort((a,b)=>a-b);
  console.log(label,{
    published:arrivals.size,shown:first.size,over500:waits.filter(t=>t>500).length,
    meanMs:Math.round(waits.reduce((sum,n)=>sum+n,0)/waits.length*10)/10,
    p95Ms:waits[Math.ceil(.95*waits.length)-1],maxMs:waits.at(-1)
  });
}

function simulate(file){
  const Window=vm.runInNewContext(fs.readFileSync(file,'utf8')+'\nCaptionWindow');
  const screen=new Window(),frames=[];
  let wake=Infinity;
  function tick(ms){
    wake=screen.tick(ms);
    frames.push({ms,rows:screen.visible.map(item=>[item.seq])});
  }
  for(const row of events){
    while(wake<row.ms)tick(wake);
    screen.push(row,row.ms);
    tick(row.ms);
  }
  while(Number.isFinite(wake))tick(wake);
  summarize(path.basename(file),frames);
}

summarize('Recorded timers',trace.filter(row=>row.kind==='paint'));
if(process.argv[3])simulate(process.argv[3]);
simulate(path.join(__dirname,'../extension/captions.js'));
