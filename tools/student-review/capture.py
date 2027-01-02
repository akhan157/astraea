"""Optional Playwright capture of the practice review journey for tasks A and D."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

DEFAULT_URL = "https://astraea-5e2.pages.dev/app/"
ROUTES = {
    "classic": (
        ("Flight", "03-flight", "[data-calibrated-interval]"),
        ("Verify", "04-verify", "[data-verify-verdict]"),
        ("Build", "05-build", "[data-verification-export]"),
    ),
    "flightline": (
        ("Flight", "03-flight", "[data-calibrated-interval]"),
        ("Checks & rules", "04-verify", "[data-verify-verdict]"),
        ("Build & files", "05-build", "[data-verification-export]"),
    ),
}
READY_LABELS = {"classic": "Verify", "flightline": "Checks & rules"}


def resolve_ui(url, ui="auto"):
    if ui != "auto":
        return ui
    params = dict(parse_qsl(urlsplit(url).query, keep_blank_values=True))
    return "flightline" if params.get("ui") in ("flightline", "neon5") else "classic"


def target_url(url, ui):
    parts = urlsplit(url)
    params = parse_qsl(parts.query, keep_blank_values=True)
    if ui == "flightline":
        params = [(k, v) for k, v in params if k != "ui"] + [("ui", "flightline")]
        return urlunsplit(parts._replace(query=urlencode(params)))
    if any(k == "ui" and v not in ("current", "") for k, v in params):
        params = [(k, v) for k, v in params if k != "ui"] + [("ui", "current")]
        return urlunsplit(parts._replace(query=urlencode(params)))
    return url


def launch_kwargs(executable_path=None):
    return {"executable_path": executable_path} if executable_path else {}


def settle(page):
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")


def capture(page, out, name, ready_selector=None):
    if ready_selector:
        page.locator(ready_selector).first.wait_for(state="visible")
    settle(page)
    page.screenshot(path=str(out / f"{name}.png"))
    (out / f"{name}.txt").write_text(page.locator("body").inner_text(), encoding="utf8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    parser.add_argument("--url", default=DEFAULT_URL)
    parser.add_argument(
        "--ui",
        choices=("auto", "classic", "flightline"),
        default="auto",
        help="Frontend layout to capture (auto detects ?ui=flightline)",
    )
    parser.add_argument("--width", type=int, default=1366)
    parser.add_argument(
        "--executable-path",
        default=None,
        help="Optional custom Chromium binary (defaults to Playwright's bundled browser)",
    )
    args = parser.parse_args()
    ui = resolve_ui(args.url, args.ui)
    url = target_url(args.url, ui)
    args.out.mkdir(exist_ok=False, parents=True)

    from playwright.sync_api import sync_playwright

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(**launch_kwargs(args.executable_path))
        try:
            page = browser.new_page(viewport={"width": args.width, "height": 850})
            page.set_default_timeout(30000)
            page.goto(url, wait_until="domcontentloaded", timeout=60000)
            page.locator('[data-run-status="ok"]').first.wait_for(state="visible")
            meta = dict(
                url=page.url.split("?")[0].split("#")[0],
                ui=ui,
                width=args.width,
                utc=datetime.now(timezone.utc).isoformat(),
                browser=browser.version,
                assets=page.locator("script[src]").evaluate_all(
                    "els=>els.map(el=>el.src.split('?')[0])"
                ),
            )
            capture(page, args.out, "01-start")
            dialog = page.locator('[role="dialog"]').first
            if dialog.is_visible():
                page.keyboard.press("Escape")
                dialog.wait_for(state="hidden")
            page.get_by_role("button", name=READY_LABELS[ui], exact=True).first.wait_for(state="visible")
            capture(page, args.out, "02-design")
            for label, name, ready_selector in ROUTES[ui]:
                page.get_by_role("button", name=label, exact=True).first.click()
                capture(page, args.out, name, ready_selector=ready_selector)
            (args.out / "run.json").write_text(json.dumps(meta, indent=2), encoding="utf8")
        finally:
            browser.close()


if __name__ == "__main__":
    main()
