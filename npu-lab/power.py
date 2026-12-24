"""Replay ko6 with the Phase 2 and 3 harnesses. No live browser profile or API."""
import sys,time,json
from bench import local,compile_npu,root,work,out,np
from meter import Meter

meter=Meter()

def rest():
    time.sleep(3)
    a=meter.read()
    time.sleep(10)
    return meter.since(a)

def save(device,mode,idle,energy,stats):
    record=dict(engine=device,mode=mode,idle=idle,replay=energy,stats=stats)
    print(device,mode,idle,energy,flush=True)
    (out/f'power-{device}-{mode}.json').write_text(json.dumps(record,indent=2))

clock=time.perf_counter
def pct(vals):
    return np.percentile(vals,[50,95,99,100]).tolist()

def paced(device,mode,run,x):
    warm = local.Stream(mode,run)
    for _ in range(5):
        warm.infer(x)
    s = local.Stream(mode,run)
    idle=rest()
    rows,ages,preds,turn = [],[],[],[]
    before=meter.read()
    start = clock()
    while s.frame*160<len(x):
        end = (s.frame*160-256+s.window) if s.frame else s.first
        need = min(len(x),((end+511)//512)*512)
        deadline = start+need/16000
        time.sleep(max(0,deadline-clock()))
        y,r = s.infer(x[:need])
        now = clock()
        r.update(need=need,at_ms=(now-start)*1000,return_ms=(now-deadline)*1000)
        preds.append(y)
        rows.append(r)
        if not r['last']:
            ages.extend(r['at_ms']-10*np.arange(r['frame'],r['frame']+len(y)))
            if r['frame']:
                turn.append(r['return_ms'])
    energy=meter.since(before)
    tag = f'ko6-{mode}-{device}'
    p = np.concatenate(preds)
    np.savez_compressed(out/('paced-'+tag+'.npz'),probs=p)
    (out/('paced-'+tag+'.jsonl')).write_text(''.join(json.dumps(r)+'\n' for r in rows))
    item = dict(device=device,mode=mode,frames=len(p),first_ms=rows[0]['at_ms'],age_ms=pct(ages),
                step_ms=pct(turn),late=sum(t>s.step*10 for t in turn),n=len(turn))
    save(device,mode,idle,energy,item)

def native(device,mode):
    if device not in ('GPU','NPU') or mode not in (640,1040):
        raise ValueError('expected GPU or NPU and 640 or 1040')
    run=compile_npu(mode) if device=='NPU' else local.compile_model(device)[0]
    paced(device,mode,run,local.load(work,'ko6'))

if __name__=='__main__':
    native(sys.argv[1],int(sys.argv[2]))
