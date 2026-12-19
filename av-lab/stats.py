from pathlib import Path
import json, statistics as st

M = 1048576


def analyze(f):
    d = json.loads(f.read_text())
    r = d["rows"][10:41]
    assert len(r) == 31 and all(
        i["width"] == i["vw"] == 1920
        and i["height"] == i["vh"] == 1080
        and i["visible"]
        for i in r
    )
    assert not d["errors"]
    if d["lags"]:
        assert all(i["cw"] == 1920 and i["ch"] == 1080 for i in r)
    adapter = max(
        (key for key in r[0] if key.startswith("gpu_")), key=lambda k: r[0][k]
    ).replace("gpu_", "adapter_")
    a, b = r[0], r[-1]
    dt = (b["ms"] - a["ms"]) / 1000

    def rate(k):
        return round((b[k] - a[k]) / dt, 2)

    print(
        f,
        d["version"],
        d["cores"],
        a["media"],
        b["media"],
        min(i["width"] for i in r),
        min(i["height"] for i in r),
        all(i["visible"] for i in r),
    )
    print(
        "fps",
        [
            (k, rate(k))
            for k in ["total", "lost", "received", "rendered", "dropped", "skipped"]
        ],
    )
    print("cpu", round(100 * (b["cpuSeconds"] - a["cpuSeconds"]) / dt / d["cores"], 2))
    for k in b:
        if k in ("private", "rss", "shared", "bytes", adapter) or "engtype" in k:
            s = [i.get(k, 0) / (1 if "engtype" in k else M) for i in r]
            if max(s) > 0.01:
                print(k, *[round(x, 2) for x in [s[0], st.mean(s), max(s), s[-1]]])
    print("peak buffer", d["peak"] / M)
    if d["lags"]:
        print(
            "lag median/p95", st.median(d["lags"]), st.quantiles(d["lags"], n=100)[94]
        )
    # Estimate audio delay by normalised cross correlation of RMS envelopes.
    audio = d["audio"]
    print("audio peaks", max(x for t, x, y in audio), max(y for t, x, y in audio))
    if max(y for t, x, y in audio) > 0:
        from bisect import bisect_left

        times = [t for t, x, y in audio]

        def corr(lag):
            def closest(t):
                j = bisect_left(times, t)
                return audio[j if t - times[j - 1] > times[j] - t else j - 1][1]

            pairs = [(closest(t - lag), y) for t, x, y in audio if t > 10000]
            return st.correlation(*zip(*pairs))

        print("rms correlation", max((corr(n), n) for n in range(0, 8500, 10)))


for p in sorted(Path(".").glob("full-*.json")):
    analyze(p)
