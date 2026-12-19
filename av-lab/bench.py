from pathlib import Path
import os, json, time, sys

if os.getenv("PDHDIR"):
    dll = os.add_dll_directory(os.environ["PDHDIR"])
import win32pdh as pdh, psutil
from playwright.sync_api import sync_playwright


def run(pw, mode, seconds):
    b = pw.chromium.launch(
        channel="chrome",
        args=["--autoplay-policy=no-user-gesture-required", "--mute-audio"],
    )
    p = b.new_page(viewport={"width": 1920, "height": 1080}, locale="zh-TW")
    cdp = b.new_browser_cdp_session()
    p.goto("https://www.youtube.com/watch?v=LXb3EKWsInQ", wait_until="domcontentloaded")
    p.wait_for_timeout(5500)
    p.locator(".ytp-settings-button").first.click(force=True)
    p.wait_for_timeout(500)
    p.locator(".ytp-settings-menu .ytp-menuitem").filter(has_text="畫質").last.click(
        timeout=4500
    )
    p.wait_for_timeout(500)
    p.locator(".ytp-settings-menu .ytp-menuitem").filter(has_text="1080p60").last.click(
        timeout=4500
    )
    for _ in range(30):
        if p.evaluate("document.querySelector('video').videoWidth") == 1920:
            break
        p.wait_for_timeout(500)
    assert mode in ("track", "base", "delay", "paced")
    p.wait_for_timeout(1500)
    p.locator(".ytp-fullscreen-button").first.click(force=True)
    p.wait_for_timeout(1500)
    print(
        "Viewport",
        p.evaluate(
            "()=>[document.fullscreenElement?.id,document.querySelector('video').clientWidth]"
        ),
        flush=True,
    )
    p.evaluate(Path("probe.js").read_text(encoding="utf8"), {"mode": mode})
    q = pdh.OpenQuery()
    counters = {
        k: pdh.AddEnglishCounter(q, path)
        for k, path in {
            "engine": r"\GPU Engine(*)\Utilization Percentage",
            "adapter": r"\GPU Adapter Memory(*)\Shared Usage",
            "shared": r"\GPU Process Memory(*)\Shared Usage",
            "dedicated": r"\GPU Process Memory(*)\Dedicated Usage",
        }.items()
    }
    rows = []
    start = time.monotonic()
    for i in range(seconds + 1):
        p.wait_for_timeout(max(0, (start + i - time.monotonic()) * 1000))
        row = p.evaluate("readDelay()")
        processes = cdp.send("SystemInfo.getProcessInfo")["processInfo"]
        ids = {x["id"] for x in processes}
        row["cpuSeconds"] = sum(x["cpuTime"] for x in processes)
        row["private"] = row["rss"] = 0
        for pid in ids:
            try:
                mem = psutil.Process(pid).memory_info()
                row["private"] += mem.private
                row["rss"] += mem.rss
            except psutil.Error:
                pass
        pdh.CollectQueryData(q)
        if i:
            for k, counter in counters.items():
                for name, val in pdh.GetFormattedCounterArray(
                    counter, pdh.PDH_FMT_DOUBLE
                ).items():
                    if k == "adapter":
                        row["adapter_" + name] = val
                        continue
                    if (
                        not name.startswith("pid_")
                        or int(name.split("_")[1]) not in ids
                    ):
                        continue
                    key = name.split("_eng_")[-1] if k == "engine" else k
                    if k == "shared":
                        adapter = "gpu_" + name.split("_", 2)[2]
                        row[adapter] = row.get(adapter, 0) + val
                    row[key] = row.get(key, 0) + val
        rows.append(row)
        if row["width"] != 1920 or row["height"] != 1080 or not row["visible"]:
            print(
                "Source or layout changed",
                p.locator("#movie_player").inner_text()[:140],
            )
            break
        if i % 10 == 0:
            print(
                mode,
                i,
                round(row["media"], 2),
                row["received"],
                row["rendered"],
                int(row.get("shared", 0) / 1048576),
                flush=True,
            )
        if row["errors"]:
            raise RuntimeError(row["errors"])
    result = p.evaluate("readDelay(true)")
    result.update(rows=rows, version=b.version, cores=psutil.cpu_count())
    Path("full-" + mode + ".json").write_text(json.dumps(result))
    pdh.CloseQuery(q)
    b.close()


with sync_playwright() as pw:
    for m in sys.argv[2:]:
        run(pw, m, int(sys.argv[1]))
