"""Compare previously saved and current runs. Phase 1 reference data stays private."""
from bench import root,out,np,json
from scipy.optimize import linear_sum_assignment
import csv

def votes(p,turns):
    ids=sorted({t['speaker'] for t in turns})
    scores=np.zeros((len(ids),8))
    vs=[]
    for turn in turns:
        counts=(p[turn['start']:turn['stop']]>.5).sum(0)
        scores[ids.index(turn['speaker'])]+=counts
        vs.append(int(counts.argmax()) if np.sum(counts==counts.max())==1 else -1)
    a,b=linear_sum_assignment(-scores)
    mapping={ids[i]:int(j) for i,j in zip(a,b)}
    return vs,sum(mapping[t['speaker']]==v for t,v in zip(turns,vs))

def compare(name,mode,path):
    src=root/'phase1/results'
    p=np.load(path)['probs']
    ref=np.load(src/f'{name}-{mode}-fp32.npz')['probs']
    assert p.shape==ref.shape and np.isfinite(p).all()
    stats=dict(flips=int(((p>.5)!=(ref>.5)).sum()),values=p.size,mae=round(float(abs(p-ref).mean()),7))
    if name!='speed':
        turns=json.loads((src/f'{name}.json').read_text())
        vs,ok=votes(p,turns)
        stats.update(correct=ok,turns=len(turns),sameVotes=vs==votes(ref,turns)[0])
    return stats

rows=[]
for mode in (640,1040):
    for device in ('WebGPU','GPU','NPU'):
        folder={'WebGPU':root/'phase3/results','GPU':root/'phase2/results','NPU':out}[device]
        for name in ('aba','ko6','ko8','speed'):
            key=f'{name}-{mode}'+('' if device=='WebGPU' else '-'+device)
            row=dict(mode=mode,engine=device,case=name,**compare(name,mode,folder/(key+'.npz')))
            if name=='speed':
                if device=='WebGPU':
                    info=json.loads((folder/(key+'.json')).read_text())
                    elapsed=info['elapsed']/1000
                    steps=[t['ms'] for t in info['trace'] if not t['last']]
                else:
                    elapsed=(json.loads((folder/(key+'.json')).read_text()) if device=='NPU' else
                        next(r for r in json.loads((folder/'GPU.json').read_text())['runs'] if r['key']==key))['wall_s']
                    steps=[s['service_ms'] for s in map(json.loads,(folder/(key+'.jsonl')).read_text().splitlines()) if not s['last']]
                row.update(seconds=round(elapsed,3),realtime=round(288/elapsed,3),p95=round(np.percentile(steps,95),2),
                           late=sum(v>(480 if mode==640 else 720) for v in steps))
            rows.append(row)
        power=out/f'power-{device}-{mode}.json'
        if power.exists():
            r=json.loads(power.read_text())
            assert r['replay']['counter']==r['idle']['counter']=='pWh'
            assert 71<r['replay']['seconds']<75
            metrics=r['stats']
            rows.append(dict(mode=mode,engine=device,case='paced-ko6',
                  **compare('ko6',mode,out/f'paced-ko6-{mode}-{device}.npz'),
                  p95=round(metrics['step_ms'][1],2),frameP95=round(metrics['age_ms'][1],2),
                  late=metrics['late'],idleW=round(r['idle']['packageW'],3),
                  packageW=round(r['replay']['packageW'],3),packageJ=round(r['replay']['packageJ'],2)))
with (root/'npu-lab/comparison.csv').open('w',newline='') as f:
    writer=csv.DictWriter(f,fieldnames=list(dict.fromkeys(k for row in rows for k in row)))
    writer.writeheader()
    writer.writerows(rows)
