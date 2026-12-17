import asyncio,base64,datetime,json,os,subprocess,sys,time,urllib.parse,wave
from pathlib import Path
import websockets
from websockets.exceptions import ConnectionClosed,InvalidStatus
ROOT=Path(__file__).resolve().parent
model='models/gemini-4-live-translate'
WS='wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained'
def provision(setup):
    payload=json.dumps(dict(uses=1,expireTime=(datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(minutes=65)).isoformat(),bidiGenerateContentSetup=setup)).encode()
    if os.environ.get('GEMINI_API_KEY'):
        import urllib.request
        req=urllib.request.Request('https://generativelanguage.googleapis.com/v1beta/auth_tokens',
            data=payload, headers={'Content-Type':'application/json','x-goog-api-key':os.environ['GEMINI_API_KEY']})
        with urllib.request.urlopen(req, timeout=12) as res:
            return {'name':json.load(res)['name']}
    if os.environ.get('USE_DGX') != '1':
        raise SystemExit('Set GEMINI_API_KEY or explicitly select the lab broker with USE_DGX=1')
    code="""import gemini_live as live, urllib.request,urllib.error,json
req=urllib.request.Request('https://generativelanguage.googleapis.com/v1beta/auth_tokens',data=%r,headers={'Content-Type':'application/json','x-goog-api-key':live.read_key()})
try:
    with urllib.request.urlopen(req,timeout=12) as res:
        print(json.dumps({'name':json.load(res)['name']}))
except urllib.error.HTTPError as e:
    detail=json.load(e).get('error',{}).get('message','')
    print(json.dumps({'status':e.code,'reason':detail[:300] if 'key' not in detail.lower() and 'token' not in detail.lower() else 'API access error'}))
except Exception: raise SystemExit(1)
"""%payload
    p=subprocess.run(['ssh','-T','-o','BatchMode=yes','lab-dgx','cd ~/research/yt-caption && .venv/bin/python -'],input=code.encode(),capture_output=True,timeout=20)
    return json.loads(p.stdout) if p.returncode==0 else {'status':'provision failed'}

def flags(s):
    return {k:True for letter,k in [('d','diarization'),('t','wordTimestamp')] if letter in s}
def config(a,b):
    req=dict(model=model,systemInstruction={'parts':[{'text':"Translate casual conversation into natural Traditional Chinese as used in Taiwan. Preserve each speaker's tone."}]},generationConfig={'responseModalities':['AUDIO'],'translationConfig':{'targetLanguageCode':'zh-Hant','echoTargetLanguage':False}})
    if a!='x': req['inputAudioTranscription']=flags(a)
    if b!='x': req['outputAudioTranscription']=flags(b)
    return req
def sample(files):
    clips=[]
    audio=bytearray()
    for f in files:
        with wave.open(str(ROOT/(f+'.wav'))) as sound:
            assert (sound.getframerate(),sound.getnchannels(),sound.getsampwidth())==(16000,1,2)
            buf=sound.readframes(sound.getnframes())
        clips.append([f,round(len(audio)/32000,3),round((len(audio)+len(buf))/32000,3)])
        audio.extend(buf); audio.extend(bytes(16000))
    audio.extend(bytes(80000))
    audio.extend(bytes(-len(audio)%3072))
    return clips,audio
async def feed(ws,audio,start):
    for i in range(0,len(audio),3072):
        await asyncio.sleep(max(0,start+i/32000-time.monotonic()))
        pcm=base64.b64encode(audio[i:i+3072]).decode()
        await ws.send(json.dumps(dict(realtimeInput={'audio':{'mimeType':'audio/pcm;rate=16000','data':pcm}})))
def analyze(obj,path,fields):
    if isinstance(obj,dict):
        for k,v in obj.items():
            p=path+'.'+k if path else k
            fields.add(p)
            analyze(v,p,fields)
    if isinstance(obj,list):
        for item in obj: analyze(item,path+'[]',fields)
async def run(label):
    a,b=label.split('-')
    setup=config(a,b)
    record={'label':label,'setup':setup}
    auth=provision(setup)
    if 'name' not in auth: return dict(record,provision=auth)
    record['provision']='ok'
    try:
        async with websockets.connect(WS+'?access_token='+urllib.parse.quote(auth['name'],safe=''),open_timeout=10,close_timeout=2,compression=None) as ws:
            await ws.send(json.dumps({'setup':setup}))
            response=json.loads(await asyncio.wait_for(ws.recv(),10))
            if 'setupComplete' not in response:
                return dict(record,setupReply=list(response))
            record['setupComplete']=True
            print(label,'setupComplete',flush=True)
            clips,audio=sample(['names'])
            record.update(clips=clips,seconds=round(len(audio)/32000,3))
            start=time.monotonic()
            task=asyncio.create_task(feed(ws,audio,start))
            events=[]; fields=set()
            record['events']=events
            try:
                expire=start+len(audio)/32000+1.6
                while time.monotonic()<expire:
                    try: event=json.loads(await asyncio.wait_for(ws.recv(),expire-time.monotonic()))
                    except TimeoutError: break
                    analyze(event,'',fields)
                    content=event.get('serverContent',{})
                    selected={k:v for k,v in content.items() if k in ('inputTranscription','outputTranscription','turnComplete','generationComplete','interrupted')}
                    if selected: events.append(dict(time=round(time.monotonic()-start,3),**selected))
            finally:
                task.cancel()
                await asyncio.gather(task,return_exceptions=True)
                record['fields']=sorted(fields)
    except ConnectionClosed as e:
        record['close']=e.rcvd.code if e.rcvd else 1006
        reason=e.rcvd.reason if e.rcvd else ''
        if 'key' not in reason.lower() and 'token' not in reason.lower():record['reason']=reason[:200]
    except InvalidStatus as e:record['http']=e.response.status_code
    except Exception as e:record['error']=type(e).__name__
    return record
