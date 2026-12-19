from pathlib import Path
import json, sys, statistics as st
from inspect_run import read, spans


def origin(d):
    return st.median(m * 1000 - t for t, m, _, _ in d["pcm"])


def analyze(n):
    windows = json.loads(Path("local/windows.json").read_text())
    out = json.loads(Path(f"local/out{n}.json").read_text())
    assert len(windows) == len(out)
    ms = sorted(x["ms"] for x in out)
    print("ms median/max", st.median(ms), max(ms))
    allrows = []
    for offset in (116, 400):
        d = read(str(offset) + "-show")
        ref = read(offset)
        starts = [
            x + origin(ref) - origin(d)
            for x, y in spans(ref["pcm"])
            if x < ref["duration"] * 1000
        ]
        ends = {}
        done = 0
        for w, res in zip(windows, out):
            if w["offset"] != offset:
                continue
            done = max(done, (w["start"] + 6) * 1000) + res["ms"]
            for c in res["aligned"]:
                ends[c["id"]] = (c, done)
        for g in d["shown"]:
            j = g["id"]
            c, ready = ends.get(j, ({}, float("inf")))
            a = g["start"]
            b = c.get("at", a)
            ok = ready < min(a, b) + 8000 and g["first"] <= b + 8000 and b >= 0
            prev = g["wall"] - 8000

            def display(t):
                return next(
                    (wall - 8000 for src, wall in d["frames"] if src >= t), prev
                )

            def dist(t):
                return round(min(abs(s - t) for s in starts))

            new = display(b) if ok else prev
            print(
                offset,
                j,
                a,
                b,
                round(c.get("score", 0), 1),
                ok,
                dist(prev),
                dist(new),
                g["vad"],
            )
            allrows.append(
                dict(
                    segment=offset,
                    id=j,
                    phase2=dist(prev),
                    forced=dist(new),
                    hybrid=dist(prev if g["vad"] else new),
                    ok=ok,
                    vad=g["vad"],
                    score=c.get("score"),
                )
            )
    for k in ["phase2", "forced", "hybrid"]:
        v = [r[k] for r in allrows]
        print(
            k,
            len(v),
            sum(x <= 200 for x in v),
            sum(x <= 500 for x in v),
            st.median(v),
            round(st.mean(v)),
            max(v),
        )
    print("eligible", sum(x["ok"] for x in allrows))
    Path(f"local/compare{n}.json").write_text(json.dumps(allrows))


for n in sys.argv[1:] or ["4", "2"]:
    analyze(n)
