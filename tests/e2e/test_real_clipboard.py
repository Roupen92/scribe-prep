"""Real macOS clipboard and real OCR, with Chrome in the background (Finder in front), the way a doctor
works: copy from the EMR, screenshot to clipboard. Opens a visible Chromium window, so it only runs
when asked: REAL_CLIPBOARD=1 pytest tests/e2e/test_real_clipboard.py. The clipboard's text is restored."""
import os
import re
import subprocess
import tempfile
from pathlib import Path

import pytest
from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import expect, sync_playwright

pytestmark = pytest.mark.skipif(os.environ.get("REAL_CLIPBOARD") != "1", reason="set REAL_CLIPBOARD=1")
EXT = str(Path(__file__).resolve().parents[2] / "extension")
SHOT_LINES = ["PATHOLOGY REPORT", "Patient: FAKEPERSON, Dana   DOB: 03-Apr-1958   PHN: 9123 456 798",
              "Final diagnosis: Adenocarcinoma of the pancreas, ductal type.",
              "Specimen collected 2026-11-20. Tumour size 3.1 cm."]


def screenshot_png(path):
    font = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial.ttf", 28)
    img = Image.new("RGB", (1400, 60 + 50 * len(SHOT_LINES)), "white")
    d = ImageDraw.Draw(img)
    for i, line in enumerate(SHOT_LINES):
        d.text((30, 30 + 50 * i), line, fill="black", font=font)
    img.save(path)


def to_background():
    subprocess.run(["osascript", "-e", 'tell application "Finder" to activate'], check=True)


def test_copy_and_screenshot_while_chrome_is_in_the_background():
    before = subprocess.run(["pbpaste"], capture_output=True, text=True).stdout
    try:
        with sync_playwright() as p, tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as prof:
            ctx = p.chromium.launch_persistent_context(
                prof, channel="chromium", headless=False,
                args=[f"--disable-extensions-except={EXT}", f"--load-extension={EXT}"])
            sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
            page = ctx.new_page()
            page.goto(f"chrome-extension://{sw.url.split('/')[2]}/panel.html")
            subprocess.run(["pbcopy"], input="already on the clipboard before Start", text=True)
            page.get_by_role("button", name="Start capture").click()
            expect(page.get_by_role("button", name="Stop capture")).to_be_visible()
            page.wait_for_timeout(1200)            # let the first poll see the old clipboard (not captured)
            to_background()

            subprocess.run(["pbcopy"], input="Mr. Fakeperson reports back pain. CA 19-9 was 812 on 2026-11-18.",
                           text=True)
            preview = page.get_by_label("What the scribe will see")
            expect(preview).to_contain_text("CA 19-9 was 812 on 2026-11-18", timeout=10000)
            expect(preview).not_to_contain_text("already on the clipboard")

            png = Path(prof) / "shot.png"
            screenshot_png(png)
            subprocess.run(["osascript", "-e", f'set the clipboard to (read (POSIX file "{png}") as «class PNGf»)'],
                           check=True)
            expect(preview).to_contain_text(re.compile(r"[Aa]denocarcinoma of the pancreas"), timeout=60000)
            page.get_by_text("Captures", exact=True).click()
            expect(page.get_by_text("Screenshot 2")).to_be_visible()
            expect(page.get_by_role("img")).to_have_count(0)        # the image itself is not kept
            text = preview.inner_text()
            for leak in ("FAKEPERSON", "Fakeperson", "Dana", "1958", "9123"):
                assert leak not in text, text
            assert "2026-11-20" in text
            page.get_by_role("button", name="Stop capture").click()
            ctx.close()
    finally:
        subprocess.run(["pbcopy"], input=before, text=True)
