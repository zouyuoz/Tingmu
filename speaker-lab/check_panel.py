"""Run with uv run --with playwright python check_panel.py (Chromium installed)."""
import json
import tempfile
import shutil
from pathlib import Path
from playwright.sync_api import sync_playwright

ext = Path(__file__).resolve().parent / "annotator"
with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp, sync_playwright() as pw:
    ext = shutil.copytree(ext, Path(tmp) / "ext")
    manifest = json.loads((ext / "manifest.json").read_text(encoding="utf8"))
    manifest["host_permissions"] = ["https://www.youtube.com/*"]
    (ext / "manifest.json").write_text(json.dumps(manifest), encoding="utf8")
    ctx = pw.chromium.launch_persistent_context(tmp, channel="chromium", headless=True,
        args=[f"--disable-extensions-except={ext}", f"--load-extension={ext}"])
    worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
    page = ctx.pages[0]
    page.set_default_timeout(5000)
    page.route("**/*", lambda route: route.fulfill(content_type="text/html", body="""
        <div id="movie_player"><video></video></div><input id="search">
        <script>
        const v=document.querySelector('video'); v.play=async()=>{};
        window.presses=0; document.addEventListener('keydown',()=>presses++);
        </script>"""))
    page.goto("https://www.youtube.com/watch?v=abcdefghijk")
    worker.evaluate("""async () => {
        const [tab] = await chrome.tabs.query({url:"https://www.youtube.com/*"});
        await chrome.scripting.executeScript({target:{tabId:tab.id},files:["panel.js"]});
    }""")
    page.wait_for_timeout(150)
    panel = page.locator("#speaker-lab")
    def seek(t):
        page.evaluate("t=>v.currentTime=t", t)
    seek(1)
    page.keyboard.down("2")
    seek(3.5)
    page.keyboard.up("2")
    assert page.evaluate("presses") == 0
    panel.locator("#mode").select_option("tap")
    page.keyboard.press("1")
    seek(6)
    page.keyboard.press("3")
    seek(9)
    page.keyboard.press("3")
    assert panel.locator("article").count() == 3
    with page.expect_download() as d:
        panel.locator("#export").click()
    data = json.loads(d.value.path().read_text())
    assert data["segments"][0] == dict(start_ms=1000,end_ms=3500,speaker="Haewon"), data
    assert data["segments"][2]["start_ms"] == 6000
    page.evaluate("history.pushState({},'', '?v=12345678901')")
    page.wait_for_timeout(180)
    assert panel.locator("article").count() == 0
    data["video_id"]="12345678901"
    for s in data["segments"]:
        s["speaker"]=None
    panel.locator("input").set_input_files(dict(name="test.json",mimeType="application/json",
                                               buffer=json.dumps(data).encode()))
    panel.locator("#next").click()
    page.keyboard.press("6")
    assert "Kyujin" in panel.locator("article").first.inner_text()
    assert page.evaluate("v.currentTime") == 3.5
    page.keyboard.press("x")
    assert panel.locator("article").count()==2
    panel.locator("#undo").click()
    assert panel.locator("article").count()==3
    page.locator("#search").fill("1")
    page.keyboard.press("2")
    assert page.locator("#search").input_value()=="12"
    page.evaluate("history.pushState({},'', '?v=abcdefghijk')")
    page.wait_for_timeout(180)
    assert "Haewon" in panel.locator("article").first.inner_text()
    panel.locator("#close").click()
    assert not panel.count()
    ctx.close()
    print("Panel checks passed")
