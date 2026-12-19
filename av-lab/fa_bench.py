from pathlib import Path
import json, time, sys, threading, os, statistics
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright

if os.getenv("PDHDIR"):
    dll = os.add_dll_directory(os.environ["PDHDIR"])
import win32pdh as pdh, psutil


class Files(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/":
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.end_headers()
            self.wfile.write(b'<script src="ort.wasm.min.js"></script>')
        elif self.path in [
            "/ort.wasm.min.js",
            "/ort-wasm-simd-threaded.mjs",
            "/ort-wasm-simd-threaded.wasm",
            "/model_quantized.onnx",
        ]:
            super().do_GET()
        else:
            self.send_error(404)

    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        super().end_headers()

    def do_HEAD(self):
        self.send_error(405)

    def log_message(self, *args):
        pass


server = ThreadingHTTPServer(("127.0.0.1", 0), lambda *a: Files(*a, directory="local"))
threading.Thread(target=server.serve_forever, daemon=True).start()


def bench(pw, n):
    b = pw.chromium.launch(channel="chrome", args=["--mute-audio"])
    p = b.new_page()
    p.goto("http://127.0.0.1:%s/" % server.server_port)
    cdp = b.new_browser_cdp_session()
    q = pdh.OpenQuery()
    gpu = pdh.AddEnglishCounter(q, r"\GPU Engine(*)\Utilization Percentage")
    pdh.CollectQueryData(q)
    rows = []

    def sample():
        procs = cdp.send("SystemInfo.getProcessInfo")["processInfo"]
        ids = {x["id"] for x in procs}
        row = dict(
            time=time.monotonic(),
            cpu=sum(x["cpuTime"] for x in procs),
            mem=0,
            rss=0,
            gpu=0,
        )
        for pid in ids:
            try:
                m = psutil.Process(pid).memory_info()
                row["mem"] += m.private / 1048576
                row["rss"] += m.rss / 1048576
            except psutil.Error:
                pass
        pdh.CollectQueryData(q)
        engines = {}
        for k, v in pdh.GetFormattedCounterArray(gpu, pdh.PDH_FMT_DOUBLE).items():
            if k.startswith("pid_") and int(k.split("_")[1]) in ids:
                key = k.split("_eng_")[-1]
                engines[key] = engines.get(key, 0) + v
        row["gpu"] = max(engines.values(), default=0)
        rows.append(row)

    def wait(t):
        end = time.monotonic() + t
        while time.monotonic() < end:
            sample()
            time.sleep(0.25)

    def stats():
        cpu = (
            (rows[-1]["cpu"] - rows[0]["cpu"])
            / (rows[-1]["time"] - rows[0]["time"])
            * 100
            / psutil.cpu_count()
        )
        print(
            "CPU%,private MiB,RSS MiB,busiest GPU %,peak private",
            *[
                round(x, 2)
                for x in [cpu]
                + [statistics.mean(i[k] for i in rows) for k in ("mem", "rss", "gpu")]
                + [max(i["mem"] for i in rows)]
            ],
            flush=True,
        )
        rows.clear()

    data = json.loads(Path("local/windows.json").read_text())
    p.evaluate(Path("align.js").read_text(), data)
    wait(4)
    stats()
    start = time.monotonic()
    p.evaluate(
        "n=>{window.loaded=0;load(n).then(()=>window.loaded=1).catch(e=>window.loaded=String(e))}",
        n,
    )
    while not p.evaluate("loaded") and time.monotonic() - start < 60:
        wait(0.3)
    assert p.evaluate("loaded") == 1, p.evaluate("loaded")
    print(n, "load", time.monotonic() - start, flush=True)
    stats()
    outputs = []
    for i, window in enumerate(data):
        start = time.monotonic()
        sample()
        res = p.evaluate("i=>infer(i)", i)
        sample()
        print(i, res["ms"], res["greedy"][:60], flush=True)
        outputs.append(res)
        wait(max(0, 4 - (time.monotonic() - start)))
    stats()
    Path(f"local/out{n}.json").write_text(json.dumps(outputs))
    pdh.CloseQuery(q)
    b.close()


with sync_playwright() as pw:
    for n in sys.argv[1:] or ["4", "2"]:
        bench(pw, int(n))
server.shutdown()
