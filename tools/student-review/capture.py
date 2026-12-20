"""Optional Playwright capture of the practice review journey for tasks A and D."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import shutil

from playwright.sync_api import sync_playwright


def capture(page, out, name):
    page.wait_for_timeout(1400)  # Allow UI transitions. Review freshness in the evidence.
    page.screenshot(path=str(out / f"{name}.png"))
    (out / f"{name}.txt").write_text(page.locator("body").inner_text(), encoding="utf8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    parser.add_argument("--url", default="https://astraea-5e2.pages.dev/app/")
    parser.add_argument("--width", type=int, default=1366)
    args = parser.parse_args()
    args.out.mkdir(exist_ok=False, parents=True)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=shutil.which("chromium"))
        page = browser.new_page(viewport={"width": args.width, "height": 850})
        page.set_default_timeout(30000)
        page.goto(args.url, wait_until="domcontentloaded", timeout=60000)
        page.get_by_text("Verify", exact=True).first.wait_for()
        page.wait_for_timeout(2500)
        meta = dict(url=page.url.split("?")[0].split("#")[0], width=args.width,
                    utc=datetime.now(timezone.utc).isoformat(), browser=browser.version,
                    assets=page.locator("script[src]").evaluate_all(
                        'els=>els.map(el=>el.src.split("?")[0])'))
        capture(page, args.out, "01-start")
        page.keyboard.press("Escape")
        capture(page, args.out, "02-design")
        for label, name in [("Flight", "03-flight"), ("Verify", "04-verify"), ("Build", "05-build")]:
            page.get_by_text(label, exact=True).first.click()
            capture(page, args.out, name)
        (args.out / "run.json").write_text(json.dumps(meta, indent=2), encoding="utf8")
        browser.close()


if __name__ == "__main__":
    main()
