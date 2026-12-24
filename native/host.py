"""One Chrome port, one streaming speaker cache. No files or sockets for audio."""
import base64
import json
import msvcrt
import os
from pathlib import Path
import queue
import struct
import sys
import threading

# Reserve the native messaging pipe before importing libraries that print.
pipe = os.fdopen(os.dup(1), 'wb', buffering=0)
os.dup2(2, 1)
for fd in (0, pipe.fileno()):
    msvcrt.setmode(fd, os.O_BINARY)
sys.path.insert(0, str(Path(__file__).resolve().parent))


def receive():
    header = sys.stdin.buffer.read(4)
    if not header:
        sys.exit(0)
    size, = struct.unpack('<I', header)
    if not 0 < size <= 65536:
        raise ValueError('size')
    return json.loads(sys.stdin.buffer.read(size))


def send(**message):
    data = json.dumps(message, allow_nan=False, separators=(',', ':')).encode()
    pipe.write(struct.pack('<I', len(data)) + data)


def prepare(device):
    run = bench.compile_npu(640) if device == 'NPU' else local.compile_model('GPU')[0]
    p, emb = run(np.zeros((1, 8, 1024), np.float32), np.empty((1, 0, 512), np.float32))
    if p.shape != (1, 64, 8) or not np.isfinite(p).all() or not np.isfinite(emb).all():
        raise ValueError('warmup')
    return run


def main():
    mode = receive()['mode']
    if mode not in ('auto', 'gpu', 'npu'):
        raise ValueError('mode')
    devices = {d.split('.')[0] for d in local.ov.Core().available_devices}
    engine = mode.upper()
    if mode == 'auto':
        engine = 'GPU' if 'GPU' in devices else 'NPU'
    try:
        state = local.Stream(640, prepare(engine))
    except Exception:
        if mode != 'auto' or engine != 'GPU' or 'NPU' not in devices:
            raise
        engine = 'NPU'
        state = local.Stream(640, prepare(engine))

    pending = queue.SimpleQueue()
    warming = mode == 'auto' and engine == 'GPU' and 'NPU' in devices

    def warm():
        try:
            pending.put(prepare('NPU'))
        except Exception:
            pending.put(None)

    send(type='ready', engine=engine, warming=warming)
    if warming:
        threading.Thread(target=warm, daemon=True).start()
    while True:
        msg = receive()
        first = msg['first']
        pcm = np.frombuffer(base64.b64decode(msg['pcm'], validate=True), '<i2')
        if type(first) is not bool or len(pcm) != (state.first if first else state.window):
            raise ValueError('window')
        if first:
            state = local.Stream(640, state.run)
        feat = local.features(pcm, first, False)
        # Use the same history on both devices. Release GPU only after a
        # successful NPU step with real history, retry this window on failure.
        candidate = None
        if warming and not pending.empty():
            candidate = pending.get()
            warming = False
        if candidate:
            try:
                prob, new = candidate(feat, state.history[None])
                if not np.isfinite(prob).all() or not np.isfinite(new).all():
                    raise ValueError('scores')
                state.run, engine = candidate, 'NPU'
            except Exception:
                candidate = None
        if not candidate:
            prob, new = state.run(feat, state.history[None])
        scores = state.advance(feat, state.step, prob, new)
        send(type='scores', engine=engine, warming=warming, probs=scores.ravel().tolist())


try:
    import numpy as np
    import stream as local
    import bench
    main()
except Exception:
    send(type='failed', reason='native-error')
