from inspect_run import read
from pathlib import Path
import re, uroman

roman = uroman.Uroman()
import numpy as np, json, base64

vocab = json.loads(Path("local/vocab.json").read_text())
windows = []
for start in (116, 400):
    x = np.fromfile(f"local/{start}.pcm", "<i2")
    clock = np.array(json.load(open(f"local/{start}-clock.json")))
    origin = np.median(clock - np.arange(len(clock)) * 0.032) - 0.032
    timeline = read(str(start) + "-show")
    ref = np.array(timeline["pcm"])
    t0 = np.median(ref[:, 1] - ref[:, 0] / 1000)
    print(start, clock[0], clock[-1], origin, t0, np.max(np.diff(clock)))

    # Check fresh playback against Phase 2 volume envelope, without using subtitle times.
    def corr(shift):
        pos = round((t0 - origin + shift) * 16000)
        seg = x[pos : pos + 950 * 512].astype(float).reshape(-1, 512)
        return np.corrcoef(
            np.sqrt((seg**2).mean(axis=1)),
            np.interp(np.arange(len(seg)) * 32 + 32, ref[:, 0], ref[:, 3]),
        )[0, 1]

    score, shift = max((corr(i / 1000), i / 1000) for i in range(-250, 251, 2))
    print("RMS", score, shift)
    assert score > 0.9 and np.max(np.diff(clock)) < 0.2
    # Speech fragments retain Gemini event times. Never take text from the translation.
    parts = []
    for at, kind, text, _ in timeline["events"]:
        if kind != "inp":
            continue
        for m in re.finditer(r"[^.!?。！？]+[.!?。！？]?", text):
            piece = m[0]
            word = re.sub("[^a-z']", "", roman.romanize_string(piece).lower())
            if word:
                parts.append(
                    dict(
                        at=at,
                        tokens=[vocab[c] for c in word],
                        stop=piece[-1] in ".!?。！？",
                    )
                )
    for i in range(0, timeline["duration"], 4):
        pos = round((t0 - origin + shift + i - 1) * 16000)
        chunk = x[max(pos, 0) : pos + 96000]
        chunk = np.pad(chunk, (max(0, -pos), 96000 - len(chunk) - max(0, -pos)))
        chunk[max(0, (timeline["duration"] - i + 1) * 16000) :] = 0
        cues = []
        for j, g in enumerate(timeline["shown"]):
            if i * 1000 <= g["start"] < (i + 4) * 1000:
                cues.append(dict(id=j, first=g["first"], estimate=g["start"]))
        windows.append(
            dict(
                cues=cues,
                parts=[p for p in parts if p["at"] <= (i + 5) * 1000],
                offset=start,
                start=i - 1,
                pcm=base64.b64encode(chunk.tobytes()).decode(),
                labels=sorted(vocab, key=vocab.get),
            )
        )
Path("local/windows.json").write_text(json.dumps(windows))
