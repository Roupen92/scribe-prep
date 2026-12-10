import tempfile
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

EXT = str(Path(__file__).resolve().parents[2] / "extension")


@pytest.fixture
def ext():
    """Chromium with the extension loaded and its panel open in a tab. Fresh profile per test."""
    with sync_playwright() as p, tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as prof:
        ctx = p.chromium.launch_persistent_context(
            prof, channel="chromium", headless=True,
            args=[f"--disable-extensions-except={EXT}", f"--load-extension={EXT}"])
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
        ext_id = sw.url.split("/")[2]
        page = ctx.new_page()
        page.goto(f"chrome-extension://{ext_id}/panel.html")
        yield page, sw
        ctx.close()
