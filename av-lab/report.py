from inspect_run import read, spans
from schedule import cues
from html import escape
import statistics as st
from math import ceil
from pathlib import Path
import sys

html = """<!doctype html><meta charset=utf-8><title>聽幕 · 八秒延遲實測</title>
<style>body{font:15px/1.6 system-ui;color:#172d3e;margin:3% auto;max-width:1080px;padding:0 18px}td,th{text-align:left;padding:6px 10px;border-bottom:1px solid #ddd}th{color:#305972}small{color:#506777}table{width:100%;font-variant-numeric:tabular-nums}summary{cursor:pointer;color:#136f70}svg{width:100%;background:#eff5f6}b{color:#05775b}</style>
<h1>聽幕 · 八秒延遲實測</h1>
<p>時間從每段擷取起點算起，單位為秒。綠色為 Silero VAD 語音區間，藍點為字幕在延遲畫面對應的原音位置。將滑鼠移到點上可看文字。<br>餘裕＝首次顯示時間減去該句最後一個文字片段抵達時間。末欄為相對另一次播放最近 VAD 起點的差值，負值代表較早。命中 VAD 不等於人名、句意或開口時間正確。</p>"""
all_shown = []
for arg in sys.argv[1:]:
    d = read(arg + "-show")

    def origin(data):
        return st.median(m * 1000 - t for t, m, _, _ in data["pcm"])

    ref = read(arg)
    ref_start = origin(ref)
    ref_times = [
        a + ref_start for a, b in spans(ref["pcm"]) if a < ref["duration"] * 1000
    ]
    rows = d["pcm"]
    end = d["duration"] * 1000
    intervals = spans([r for r in rows if r[0] < end])
    events = d["events"]
    groups = cues(events, rows)
    shown = d["shown"]
    print(
        arg, len(events), len(d["frames"]), rows[0], rows[-1], len(shown), len(groups)
    )
    html += f'<h2>影片 {int(arg)//60}:{int(arg)%60:02d}　<small>擷取起點 {rows[0][1]:.2f} 秒附近</small></h2><svg viewBox="0 0 1000 60">'
    for a, b in intervals:
        html += f'<rect x="{a*1000/end}" y="5" width="{(b-a)*1000/end}" height="16" fill="#339883"><title>{a}–{b} ms</title></rect>'
    for i in range(0, d["duration"], 5):
        html += f'<text x="{i*1e6/end}" y="56" font-size="12">{i}s</text>'
    for g in shown:
        html += f'<circle cx="{g["source"]*1000/end}" cy="31" r="5" fill="#235599"><title>{escape(g["text"])}</title></circle>'
    html += "</svg><table><tr><th>首次顯示文字</th><th>排程依據</th><th>預估開口</th><th>譯文首段</th><th>實際寫入</th><th>餘裕</th><th>另輪 VAD 差 (ms)</th></tr>"
    for g in shown:
        actual = g["wall"] - 8000 + origin(d)
        delta = (
            actual - min(ref_times, key=lambda t: abs(t - actual))
            if ref_times
            else float("inf")
        )
        g["delta"] = delta
        final = groups[g["id"]]
        g["matches_final"] = g["text"] == final["text"] and g["start"] == final["start"]
        all_shown.append(g)
        lag = g["wall"] - 8000 - g["start"]
        print(
            g["id"],
            g["start"],
            int(lag),
            g["vad"],
            g["first"],
            final["last"],
            final["complete"],
            g["text"] == final["text"],
            g["text"],
        )
        why = "<b>VAD</b>" if g["vad"] else "估算"
        html += f"""<tr><td>{escape(g['text'])}</td><td>{why}</td><td>{g['start']/1000:.2f}</td><td>{g['first']/1000:.2f}</td><td>{g['wall']/1000:.2f}</td><td>{(g['wall']-final['last'])/1000:.2f}</td><td>{delta:+.0f}</td></tr>"""
    html += "</table><details><summary>原文、譯文回傳紀錄</summary><table>"
    for t, k, s, _ in events:
        if s.strip():
            html += f'<tr><td>{t/1000:.3f}</td><td>{"原文" if k=="inp" else "譯文"}</td><td>{escape(s)}</td></tr>'
    html += "</table></details>"
Path("local/timeline.html").write_text(html, encoding="utf8")

if all_shown:
    lags = sorted(g["wall"] - 8000 - g["start"] for g in all_shown)
    print(
        "shown, VAD, punctuation, matches final:",
        len(lags),
        sum(g["vad"] for g in all_shown),
        sum(g["complete"] for g in all_shown),
        sum(g["matches_final"] for g in all_shown),
    )
    print(
        "scheduler residual ms, median, nearest-rank P95, max:",
        st.median(lags),
        lags[ceil(len(lags) * 0.95) - 1],
        max(lags),
    )
    print(
        "time left after last displayed delta ms:",
        min(g["start"] + 8000 - g["last"] for g in all_shown),
    )

    for limit in (200, 500):
        print(limit, sum(abs(g["delta"]) <= limit for g in all_shown))
