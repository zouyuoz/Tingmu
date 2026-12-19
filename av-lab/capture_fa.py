from playwright.sync_api import sync_playwright
from pathlib import Path
import base64, json, time


def capture(b, start, seconds):
    p = b.new_page()
    p.goto(
        f"https://www.youtube.com/watch?v=eNZuRxFAI8w&t={start-6}s",
        wait_until="domcontentloaded",
    )
    p.wait_for_selector("#movie_player video")
    p.wait_for_timeout(3000)
    p.evaluate(
        """async()=>{const v=document.querySelector('#movie_player video'),ctx=new AudioContext({sampleRate:16000}),tap=ctx.createScriptProcessor(512,1,1),q=[];
 ctx.createMediaElementSource(v).connect(tap).connect(ctx.destination);
 tap.onaudioprocess=e=>{const raw=Int16Array.from(e.inputBuffer.getChannelData(0),x=>Math.max(-32768,Math.min(32767,x*32768)));q.push([v.currentTime,btoa(String.fromCharCode(...new Uint8Array(raw.buffer)))]);};
 window.drain=()=>q.splice(0);await ctx.resume();await v.play()}"""
    )
    frames = []
    end = time.monotonic() + 80
    while time.monotonic() < end:
        p.wait_for_timeout(200)
        frames.extend(
            [f for f in p.evaluate("drain()") if start - 1 < f[0] < start + seconds + 3]
        )
        if frames and frames[-1][0] > start + seconds + 1:
            break
    print(start, len(frames), frames[0][0], frames[-1][0], flush=True)
    assert frames[0][0] < start and frames[-1][0] > start + seconds
    Path(f"local/{start}.pcm").write_bytes(
        b"".join(base64.b64decode(f[1]) for f in frames)
    )
    Path(f"local/{start}-clock.json").write_text(json.dumps([f[0] for f in frames]))
    p.close()


with sync_playwright() as pw:
    b = pw.chromium.launch(
        channel="chrome",
        args=["--autoplay-policy=no-user-gesture-required", "--mute-audio"],
    )
    import sys

    for start in map(int, sys.argv[1:] or [116, 400]):
        capture(b, start, 35)
    b.close()
