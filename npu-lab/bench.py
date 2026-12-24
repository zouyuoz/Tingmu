"""Static NPU specialisation of the Phase 2 streaming graph, without changing weights."""
from pathlib import Path
import os, time, json
import numpy as np
import openvino as ov
from openvino import opset13 as op

root=Path(__file__).resolve().parents[1]
import stream as local
out=local.out
work=Path(os.environ.get('TINGMU_WAV_DIR',root.parents[1]/'work'/'p2'))

def compile_npu(mode):
    start=time.perf_counter()
    c=ov.Core()
    m=c.read_model(local.base/'nemotron.onnx')
    if mode not in (640,1040): raise ValueError('expected 640 or 1040')
    groups=8 if mode==640 else 13
    length=528+groups
    m.reshape({'mel':[1,groups,1024],'history':[1,528,512]})
    # Left-pad history and right-pad only a short last window. Ignore padding
    # at every attention key and restore zero boundaries for the temporal convolution.
    mask=op.parameter([1,1,length],np.float32,name='valid')
    bias=op.multiply(op.subtract(mask,np.float32(1)),np.float32(10000))
    m.add_parameters([mask])
    counts=[0,0]
    for node in m.get_ordered_ops():
        if node.get_type_name()=='Softmax':
            src=node.input_value(0)
            assert src.shape[-1]==length
            node.input(0).replace_source_output(op.add(src,bias).output(0))
            counts[0]+=1
        if node.get_type_name()=='Convolution':
            src=node.input_value(0)
            assert src.shape[-1]==length
            node.input(0).replace_source_output(op.multiply(src,mask).output(0))
            counts[1]+=1
    assert counts==[31,1]
    m.validate_nodes_and_infer_types()
    cm=c.compile_model(m,'NPU',{'PERFORMANCE_HINT':'LATENCY'})
    req=cm.create_infer_request()
    devices=cm.get_property('EXECUTION_DEVICES')
    print(mode,devices,round(time.perf_counter()-start,3),flush=True)
    assert all(x.startswith('NPU') for x in devices)
    def run(mel,history):
        n,h=mel.shape[1],history.shape[1]
        assert n<=groups and h<=528
        valid=np.zeros((1,1,length),np.float32)
        valid[:,:,528-h:528+n]=1
        x=np.zeros((1,groups,1024),np.float32)
        x[:,:n]=mel
        y=np.zeros((1,528,512),np.float32)
        y[:,528-h:]=history
        result=req.infer([x,y,valid])
        return result[0][:,(528-h)*8:(528+n)*8],result[1][:,:n]
    return run

if __name__=='__main__':
    for mode in (640,1040):
        run=compile_npu(mode)
        for name in ['aba','ko6','ko8','speed']:
            x=local.load(work,name if name!='speed' else 'ko6')
            if name=='speed':x=np.tile(x,4)
            r=local.benchmark(run,mode,name,x,'NPU')
            (out/(r['key']+'.json')).write_text(json.dumps(r))
            p=np.load(out/(r['key']+'.npz'))['probs']
            if not (root/'phase1/results'/f'{name}-{mode}-fp32.npz').exists():
                continue
            q=np.load(root/'phase1/results'/f'{name}-{mode}-fp32.npz')['probs']
            print('flips',((p>.5)!=(q>.5)).sum(),abs(p-q).mean(),flush=True)
        del run
