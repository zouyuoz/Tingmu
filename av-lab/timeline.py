from pathlib import Path
from schedule import cues
import sys, os, json, subprocess, time, threading, base64, urllib.parse, urllib.request, importlib.util
import numpy as np, onnxruntime as ort
from playwright.sync_api import sync_playwright
from websockets.sync.client import connect
from websockets.exceptions import ConnectionClosed


class Vad:
    def __init__(self):
        opt = ort.SessionOptions()
        opt.intra_op_num_threads = opt.inter_op_num_threads = 1
        path = (
            Path(importlib.util.find_spec("silero_vad").origin).parent
            / "data/silero_vad.onnx"
        )
        self.session = ort.InferenceSession(
            str(path), opt, providers=["CPUExecutionProvider"]
        )
        self.state = np.zeros((2, 1, 128), np.float32)
        self.ctx = np.zeros(64, np.float32)

    def step(self, data):
        x = np.frombuffer(data, "<i2").astype(np.float32) / 32768
        y, self.state = self.session.run(
            None,
            dict(
                input=np.concatenate([self.ctx, x])[None, :],
                state=self.state,
                sr=np.array(16000, dtype="int64"),
            ),
        )
        self.ctx = x[-64:]
        return round(float(y.item()), 4), round(float(np.mean(x * x) ** 0.5), 5)


def session():
    script = """const fs=require('fs'); const read=f=>fs.readFileSync('../extension/'+f,'utf8');
 const setup=eval(read('languages.js')+'\\n'+read('gemini.js').replace('return {connect, verify, messages}', 'return {setup}')+'\\ngemini.setup');
 console.log(JSON.stringify({...setup({},'zh-Hant'),inputAudioTranscription:{}}))"""
    cfg = json.loads(subprocess.check_output(["node", "-e", script]))
    if os.getenv("USE_DGX") == "1":
        sys.path.insert(0, "../audio-lab/name-test")
        import diar_probe

        auth = diar_probe.provision(cfg)
    else:
        req = urllib.request.Request(
            "https://generativelanguage.googleapis.com/v1beta/auth_tokens",
            data=json.dumps(dict(uses=1, bidiGenerateContentSetup=cfg)).encode(),
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": os.environ["GEMINI_API_KEY"],
            },
        )
        with urllib.request.urlopen(req, timeout=15) as r:
            auth = json.load(r)
    url = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token="
    ws = connect(
        url + urllib.parse.quote(auth["name"], safe=""),
        compression=None,
        close_timeout=2,
    )
    ws.send(json.dumps({"setup": cfg}))
    assert "setupComplete" in json.loads(ws.recv(timeout=12))
    return ws


def run(offset, duration):
    out = Path("local") / (str(offset) + ("" if "--reference" in sys.argv else "-show"))
    out.mkdir(exist_ok=True, parents=True)
    vad = Vad()
    with sync_playwright() as pw:
        b = pw.chromium.launch(
            channel="chrome",
            args=["--autoplay-policy=no-user-gesture-required", "--mute-audio"],
        )
        p = b.new_page(viewport={"width": 1280, "height": 720})
        p.goto(
            f"https://www.youtube.com/watch?v=eNZuRxFAI8w&t={offset}s",
            wait_until="domcontentloaded",
        )
        p.wait_for_selector("#movie_player video")
        for _ in range(60):
            info = p.evaluate(
                "()=>{let v=document.querySelector('#movie_player video');return [v.currentTime,v.duration,v.readyState]}"
            )
            if (
                info[1]
                and info[1] > 5600
                and info[2] >= 3
                and abs(info[0] - offset) < 5
            ):
                break
            p.wait_for_timeout(200)
        else:
            raise RuntimeError(info)
        p.evaluate("()=>document.querySelector('#movie_player video').pause()")
        print(p.title(), info, flush=True)
        events = []
        rows = []
        display = []
        shown = []
        p.locator(".ytp-fullscreen-button").first.click(force=True, timeout=4000)
        with session() as ws:
            p.evaluate("()=>document.querySelector('#movie_player video').play()")
            p.wait_for_timeout(100)
            p.evaluate(
                Path("probe.js").read_text(encoding="utf8"),
                dict(mode="paced", timeline=True),
            )
            t = time.monotonic()
            stamp = p.evaluate("pullTimeline()[0]")
            zero = (time.monotonic() + t) / 2 - stamp / 1000

            def receive():
                try:
                    for msg in ws:
                        at = round((time.monotonic() - zero) * 1000)
                        c = json.loads(msg).get("serverContent", {})
                        for key in ["inputTranscription", "outputTranscription"]:
                            part = c.get(key, {})
                            if part:
                                events.append(
                                    [
                                        at,
                                        key[:3],
                                        part.get("text", ""),
                                        bool(part.get("finished")),
                                    ]
                                )
                except ConnectionClosed:
                    pass

            reader = threading.Thread(target=receive, daemon=True)
            reader.start()
            buf = bytearray()
            while True:
                now, chunks, frames, errors, updates = p.evaluate(
                    "items=>pullTimeline(items)", cues(events.copy(), rows)
                )
                shown.extend(updates)
                if errors:
                    raise RuntimeError(errors)
                display.extend(frames)
                for at, media, data in chunks:
                    raw = base64.b64decode(data)
                    prob, rms = vad.step(raw)
                    rows.append([round(at), round(media, 3), prob, rms])
                    buf.extend(raw if at < duration * 1000 else bytes(1024))
                    if len(buf) == 3072:
                        ws.send(
                            json.dumps(
                                {
                                    "realtimeInput": {
                                        "audio": {
                                            "mimeType": "audio/pcm;rate=16000",
                                            "data": base64.b64encode(buf).decode(),
                                        }
                                    }
                                }
                            )
                        )
                        buf.clear()
                if now > (duration + 8.5) * 1000:
                    break
                time.sleep(0.021)
            ws.close()
            reader.join(2)
        b.close()
        print(len(events), len(rows), len(display), rows[-1], flush=True)
        (out / "timeline.json").write_text(
            json.dumps(
                dict(
                    events=events,
                    shown=shown,
                    frames=display,
                    pcm=rows,
                    duration=duration,
                ),
                ensure_ascii=False,
            ),
            encoding="utf8",
        )


if __name__ == "__main__":
    run(int(sys.argv[1]), int(sys.argv[2]))
