"""Chromium regression test for Windows with the local Noto Sans TC variable font."""
from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chromium")
    page = browser.new_page()
    page.set_content('<div style="width:360px;height:52px;color:white;background:black"></div>')
    page.add_script_tag(path=Path(__file__).resolve().parents[1] / "extension/appearance.js")
    page.evaluate("""() => {
        const root = document.querySelector('div').attachShadow({mode:'open'});
        const span = document.createElement('span');
        span.textContent = '聽幕字幕測試 今天的直播';
        root.append(span);
    }""")
    for size in (18, 30):
        images = set()
        for weight in range(300, 901, 100):
            page.evaluate("""async ([size, fontWeight]) => {
                const span = document.querySelector('div').shadowRoot.firstChild;
                span.style.fontSize = size + 'px';
                captionAppearance.apply(span, {fontWeight, backgroundAlpha:75});
                await captionAppearance.localTC.load();
                await document.fonts.ready;
            }""", [size, weight])
            pixels = page.locator("div").screenshot()
            assert pixels not in images, (size, weight)
            images.add(pixels)
        print(size, "px:", len(images), "distinct weights")
    browser.close()
