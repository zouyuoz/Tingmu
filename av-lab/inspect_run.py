import json, sys
from pathlib import Path


def spans(rows, silence=256):
    chunks = []
    for t, m, p, r in rows:
        if p < 0.5:
            continue
        if chunks and t - chunks[-1][1] <= silence:
            chunks[-1][1] = t
        else:
            chunks.append([t - 32, t])
    return [(a, b) for a, b in chunks if b - a >= 96]


def read(offset):
    return json.loads(
        Path("local", str(offset), "timeline.json").read_text(encoding="utf8")
    )


if __name__ == "__main__":
    for arg in sys.argv[1:]:
        d = read(arg)
        print("pcm", d["pcm"][:2], d["pcm"][-1], "frames", len(d["frames"]))
        print("vad", spans(d["pcm"]))
        for t, k, s, f in d["events"]:
            print(t, k, s, "*" if f else "")
