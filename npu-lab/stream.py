"""Streaming Nemotron inference, batch 1. Cache follows Transformers 5.24.1.
Adapted from Hugging Face transformers Nemotron3DiarizationSpeakerCache (Apache 2.0).
"""
from pathlib import Path
import json, wave, time
import numpy as np
import openvino as ov
from scipy.fft import rfft

base = Path(__file__).resolve().parents[1]/'extension'/'diar'
out = base.parents[1]/'.test-output'/'npu'
out.mkdir(parents=True,exist_ok=True)
clock = time.perf_counter
data = np.fromfile(base/'front.f32',dtype='<f4')
assert data.shape==(33811,) and list(data[-3:])==[10280,10640,48]
front = dict(window=data[:400], mel=data[400:-515].reshape(128,257), silence=data[-515:-3],
             **{'640':data[-3:], '1040':np.array([16680,17040,72])})
win = np.pad(front['window'],56)
mel = front['mel'].T.copy()
silence = front['silence'].reshape(1,-1)

def features(pcm,first,last):
    x = pcm.astype(np.float32)/32768
    if last:
        x = np.pad(x,(0,(-(len(x)-(0 if first else 256)))%160))
    x[1:] -= x[:-1]*np.float32(0.97)
    if first:
        x = np.pad(x,(256,256))
    elif last:
        x = np.pad(x,(0,96))
    frames = np.lib.stride_tricks.sliding_window_view(x,512)[::160]
    if first:
        frames = frames[:-1]
    z = rfft(frames*win,axis=1)
    power = np.sqrt(z.real**2+z.imag**2)**2
    f = np.log(power@mel + np.float32(2**-24))
    return np.pad(f,((0,(-len(f))%8),(0,0))).reshape(1,-1,1024)

def compress(emb,q):
    # Reserve silence slots. Retain highest-scoring frames, ordered by channel/time.
    n = len(q)
    c = np.log(np.maximum(1-q,.25))
    s = np.log(np.maximum(q,.25))-c+c.sum(1,keepdims=True)+np.float32(np.log(2))
    s[q<=.5] = -np.inf
    s[(s<=0)&((s>0).sum(0)>=16)] = -np.inf
    s[264:] += .05
    for k,boost in [(24,2),(48,1)]:
        top = np.argpartition(-s,k-1,axis=0)[:k]
        s[top,np.arange(8)] += boost*np.log(2)
    scores = np.pad(s,((0,1),(0,0)),constant_values=np.inf).T.ravel()
    top = np.argpartition(-scores,263)[:264]
    top[np.isneginf(scores[top])] = len(scores)
    idx = np.sort(top)
    idx = np.where(idx==len(scores),n,idx%(n+1))
    return np.vstack((emb,silence))[idx],np.pad(q,((0,1),(0,0)))[idx]

class Stream:
    def __init__(self,mode,run):
        self.first,self.window,self.step = map(int,front[str(mode)])
        self.history = np.empty((0,512),dtype=np.float32)
        self.stored = 0
        self.saved = None
        self.frame = 0
        self.run = run

    def infer(self,x):
        t = clock()
        f = self.frame
        a = max(f*160-256,0)
        b = a+(self.window if f else self.first)
        last = b>len(x)
        count = (len(x)+159)//160-f if last else self.step
        feat = features(x[a:b],not f,last)
        split = clock()
        prob,new = self.run(feat,self.history[None])
        finish = clock()
        result = self.advance(feat,count,prob,new)
        info = dict(frame=f,count=count,last=last,cache=self.stored,fifo=len(self.history)-self.stored,
                    pre_ms=(split-t)*1000,net_ms=(finish-split)*1000,service_ms=(clock()-t)*1000)
        return result,info

    def advance(self,feat,count,prob,new):
        prior = len(self.history)
        groups = (count+7)//8
        assert prob.shape==(1,(prior+feat.shape[1])*8,8)
        result = prob[0,prior*8:prior*8+count].copy()
        self.history = np.vstack((self.history,new[0,:groups]))
        if len(self.history)-self.stored>264:
            self.stored += 222
            if self.stored>264:
                q = prob[0,:self.stored*8].reshape(-1,8,8).mean(axis=1)
                if self.saved is not None:
                    q[:len(self.saved)] = self.saved
                keep,self.saved = compress(self.history[:self.stored],q)
                self.history = np.vstack((keep,self.history[self.stored:]))
                self.stored = 264
        self.frame += count
        return result

def load(folder,name):
    with wave.open(str(folder/(name+'.wav'))) as w:
        assert (w.getframerate(),w.getnchannels(),w.getsampwidth())==(16000,1,2)
        return np.frombuffer(w.readframes(w.getnframes()),'<i2')

def benchmark(run,mode,name,x,device):
    state = Stream(mode,run)
    outputs,trace = [],[]
    start = clock()
    while state.frame*160<len(x):
        y,row = state.infer(x)
        trace.append(row)
        outputs.append(y)
    elapsed = clock()-start
    p = np.concatenate(outputs)
    assert np.isfinite(p).all() and len(p)==(len(x)+159)//160
    key = f'{name}-{mode}-{device}'
    np.savez_compressed(out/(key+'.npz'),probs=p)
    (out/(key+'.jsonl')).write_text(''.join(json.dumps(r)+'\n' for r in trace))
    ms = [r['service_ms'] for r in trace if not r['last']]
    stats = np.percentile(ms,[50,95,99,100]).tolist() if ms else []
    r = dict(key=key,wall_s=elapsed,rtf=elapsed*16000/len(x),xreal=len(x)/16000/elapsed,
             ms=stats,frames=len(p),miss=sum(v>state.step*10 for v in ms),steps=len(ms))
    print(key,round(r['xreal'],2),'x',np.round(stats,1),flush=True)
    return r

def compile_model(device):
    core = ov.Core()
    start = clock()
    settings = {'PERFORMANCE_HINT':'LATENCY','INFERENCE_PRECISION_HINT':'f32'}
    if device=='CPU':
        settings['INFERENCE_NUM_THREADS']=4
    cm = core.compile_model(str(base/'nemotron.onnx'),device,settings)
    req = cm.create_infer_request()
    meta = dict(hardware=core.get_property(device,'FULL_DEVICE_NAME'),ov=ov.__version__,
                execution=cm.get_property('EXECUTION_DEVICES'),compile_s=clock()-start,
                precision=str(cm.get_property('INFERENCE_PRECISION_HINT')))
    print(meta,flush=True)
    assert all(k.split('.')[0]==device for k in meta['execution'])
    def run(mel,history):
        output = req.infer({'mel':mel,'history':history})
        return output[0],output[1]
    return run,meta
