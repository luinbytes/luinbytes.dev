"""Review screenshots for the /dad CLK viewer (not a test: the name avoids *_test.py discovery).

Usage (from the repo root):
    PATH="$PWD/.venv/bin:$PATH" python tests/browser/dad_car_shots.py
    python tests/browser/dad_car_shots.py --base-url http://127.0.0.1:5199 --out /tmp/shots --no-pages
    python tests/browser/dad_car_shots.py --refs DIR --compare-out DIR   # side-by-side sheets, never committed
    python tests/browser/dad_car_shots.py --perf                         # drag frame time, 4x CPU throttle
    python tests/browser/dad_car_shots.py --turntable --no-pages --no-variants --views   # 16 stops round the car
    python tests/browser/dad_car_shots.py --spa-only --no-pages          # just the Spa backdrop previews

Reference views run in the press studio (--query defaults to '&studio=1'); spa-*.jpg show the default Spa backdrop.

Without --base-url it builds the site and serves out/ itself. Every wait is on a page attribute; no sleeps.
"""
import argparse
import base64
import json
import os
import re
import socket
import subprocess
import sys
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright
from dad_page_test import browser_check, submit_gate_answer

ROOT = Path(__file__).resolve().parents[2]
VIEWS = ("front34", "side", "rear", "rear34", "front")
# View name -> reference photo file, for the comparison sheets (bonnet-right comes from the turntable set).
REFERENCES = {"front34": "ref_10.jpg", "side": "ref_02.jpg", "rear": "ref_07.jpg", "rear34": "ref_08.jpg", "front": "ref_09.jpg",
              "bonnet-right": "ref_02.jpg"}
PAGE_VIEWPORTS = {
    "desktop1280x900": {"viewport": {"width": 1280, "height": 900}},
    "mobile390x844": {"viewport": {"width": 390, "height": 844}, "device_scale_factor": 3, "is_mobile": True, "has_touch": True},
    "landscape844x390": {"viewport": {"width": 844, "height": 390}, "device_scale_factor": 3, "is_mobile": True, "has_touch": True},
}
VIEWER = '[role="img"][aria-label^="Mercedes-Benz CLK"]'
SPA_VIEWS = ("front34", "side", "rear34")


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def start_preview(build: bool):
    if build:
        subprocess.run(["npm", "run", "build"], cwd=ROOT, check=True)
    port = free_port()
    server = subprocess.Popen(
        ["node", "scripts/serve-preview.mjs", "--host", "127.0.0.1", "--port", str(port)],
        cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    # The preview server prints its URL once it listens; read lines until then.
    for line in server.stdout:
        if str(port) in line:
            break
    base_url = f"http://127.0.0.1:{port}"
    urllib.request.urlopen(base_url, timeout=10).close()
    return server, base_url


def unlock(page, base_url):
    page.goto(f"{base_url}/dad", wait_until="networkidle")
    submit_gate_answer(page, gate_answer())


def gate_answer() -> str:
    # The gate answer is never committed: export DAD_GATE_ANSWER in the shell first.
    answer = os.environ.get("DAD_GATE_ANSWER")
    if not answer:
        sys.exit("Set DAD_GATE_ANSWER to the /dad gate answer to unlock the page.")
    return answer


def wait_ready(page):
    with browser_check("Could not scroll to the car"):
        page.locator(VIEWER).scroll_into_view_if_needed()
    stage = page.locator("[data-car-state]")
    with browser_check("The car did not reach a renderable state"):
        page.wait_for_function("() => /^(ready|fallback)$/.test(document.querySelector('[data-car-state]')?.dataset.carState ?? '')")
        fallback = stage.get_attribute("data-car-state") == "fallback"
    if fallback:
        sys.exit("3D viewer fell back to the SVG: WebGL is unavailable here, so no car screenshots were taken.")
    with browser_check("The car did not render its first frame"):
        page.wait_for_function("() => Number(document.querySelector('[data-car-frames]')?.dataset.carFrames) > 0")


def set_headlights(page, want: str):
    """Toggle the headlights and wait until the button, the stage and a rendered frame all show the wanted state."""
    with browser_check("The headlights did not reach the requested state"):
        page.get_by_role("button", name=re.compile("^Headlights")).click()
        page.wait_for_function(
            """want => {
                const button = [...document.querySelectorAll('button[aria-pressed]')].find(b => b.textContent.includes('Headlights'));
                return button?.getAttribute('aria-pressed') === String(want === 'on')
                    && document.querySelector('[data-headlights]')?.dataset.headlights === want
                    && document.querySelector('[data-car-lights]')?.dataset.carLights === want;
            }""",
            arg=want,
        )


def car_shots(browser, base_url, out: Path, views, variants: bool, query=""):
    context = browser.new_context(viewport={"width": 1280, "height": 900}, device_scale_factor=2)
    page = context.new_page()
    issues = []
    page.on("console", lambda message: message.type in ("error", "warning") and issues.append(message.type))
    page.on("pageerror", lambda _: issues.append("pageerror"))
    unlock(page, base_url)
    metrics = {}
    for view in views:
        page.goto(f"{base_url}/dad?view={view}{query}", wait_until="networkidle")
        wait_ready(page)
        viewer = page.locator(VIEWER)
        host = page.locator("[data-car-frames]")
        metrics = {"triangles": host.get_attribute("data-car-triangles"), "calls": host.get_attribute("data-car-calls"),
                   "buildMs": host.get_attribute("data-car-build-ms")}
        viewer.screenshot(path=out / f"car-{view}-gloss-black.jpg", type="jpeg", quality=88)
        if view == "front34" and variants:
            set_headlights(page, "on")
            viewer.screenshot(path=out / "car-front34-headlights.jpg", type="jpeg", quality=88)
            set_headlights(page, "off")
    context.close()
    return metrics, issues


def spa_shots(browser, base_url, out: Path):
    """The default Spa backdrop (no studio=1) from the reference camera rows: spa-front34.jpg, spa-side.jpg, spa-rear34.jpg."""
    context = browser.new_context(viewport={"width": 1280, "height": 900}, device_scale_factor=2)
    page = context.new_page()
    issues = []
    page.on("console", lambda message: message.type in ("error", "warning") and issues.append(message.type))
    page.on("pageerror", lambda _: issues.append("pageerror"))
    unlock(page, base_url)
    metrics = {}
    for view in SPA_VIEWS:
        page.goto(f"{base_url}/dad?view={view}", wait_until="networkidle")
        wait_ready(page)
        viewer = page.locator(VIEWER)
        host = page.locator("[data-car-frames]")
        metrics = {"triangles": host.get_attribute("data-car-triangles"), "calls": host.get_attribute("data-car-calls"),
                   "buildMs": host.get_attribute("data-car-build-ms"), "backdropMs": host.get_attribute("data-car-backdrop-ms")}
        viewer.screenshot(path=out / f"spa-{view}.jpg", type="jpeg", quality=88)
    context.close()
    return metrics, issues


def page_shots(browser, base_url, out: Path):
    for name, options in PAGE_VIEWPORTS.items():
        context = browser.new_context(**options)
        page = context.new_page()
        page.goto(f"{base_url}/dad", wait_until="networkidle")
        page.screenshot(path=out / f"dad-{name}-locked.jpg", type="jpeg", quality=82)
        submit_gate_answer(page, gate_answer())
        wait_ready(page)
        # Crop to the car section so neither the note nor the footer can appear in the screenshot.
        car = page.locator('section[aria-labelledby="dad-car-heading"]')
        car.screenshot(path=out / f"dad-{name}-unlocked-car.jpg", type="jpeg", quality=82,
                       style=".skip-link { visibility: hidden; }")
        context.close()


def compare_sheets(browser, renders: dict, refs: Path, out: Path):
    out.mkdir(parents=True, exist_ok=True)
    page = browser.new_page(viewport={"width": 2400, "height": 1000})
    for view, render in renders.items():
        photo = refs / REFERENCES[view]
        if not render.exists() or not photo.exists():
            continue
        data = lambda path: "data:image/jpeg;base64," + base64.b64encode(path.read_bytes()).decode()
        page.set_content(
            "<body style='margin:0;background:#111;display:flex;gap:12px;align-items:center;padding:12px;"
            "font:16px system-ui;color:#ccc'>"
            f"<figure style='margin:0;flex:1'><img src='{data(render)}' style='width:100%;display:block'>"
            f"<figcaption>render: {view}</figcaption></figure>"
            f"<figure style='margin:0;flex:1'><img src='{data(photo)}' style='width:100%;display:block'>"
            f"<figcaption>photo: {photo.name}</figcaption></figure></body>"
        )
        with browser_check("The comparison images did not load"):
            page.wait_for_function("() => [...document.images].every(image => image.complete && image.naturalWidth)")
        page.screenshot(path=out / f"compare-{view}.jpg", type="jpeg", quality=85, full_page=True)
    page.close()


TURN_STEPS = 16
# Additional views after the 16 stops: across the bonnet from each side, then near orthographic
# top-down and straight-rear views (nothing may sit aft of the rear bumper).
CHECK_VIEWS = ("bonnet-left", "bonnet-right", "plan", "rear-straight")
TURN_WIDTH = 960


def turntable(browser, base_url, out: Path, query=""):
    """16 views every 22.5 degrees at eye level, same distance and framing: turn-000.jpg (nose on) to turn-337.jpg,
    camera azimuth increasing toward the car's right side; the CHECK_VIEWS (bonnet-left.jpg, bonnet-right.jpg,
    plan.jpg, rear-straight.jpg); and a labelled 4x4 contact sheet of the turntable stops."""
    out.mkdir(parents=True, exist_ok=True)
    context = browser.new_context(viewport={"width": 1280, "height": 900}, device_scale_factor=1)
    page = context.new_page()
    unlock(page, base_url)
    raw = []
    angles = [step * 360 / TURN_STEPS for step in range(TURN_STEPS)]
    stops = [(f"turn-{int(a):03d}", f"turn&az={a}", f"{a:g}&deg;") for a in angles]
    stops += [(name, name, name) for name in CHECK_VIEWS]
    for name, view, label in stops:
        page.goto(f"{base_url}/dad?view={view}{query}", wait_until="networkidle")
        wait_ready(page)
        viewer = page.locator(VIEWER)
        path = out / f".raw-{name}.png"
        viewer.screenshot(path=path)
        raw.append((name, label, path))
    sheet = context.new_page()
    tiles = []
    for name, label, path in raw:
        target = out / f"{name}.jpg"
        data = "data:image/png;base64," + base64.b64encode(path.read_bytes()).decode()
        sheet.set_content(f"<body style='margin:0'><img src='{data}' style='width:{TURN_WIDTH}px;display:block'></body>")
        with browser_check("The turntable image did not load"):
            sheet.wait_for_function("() => document.images[0].complete && document.images[0].naturalWidth")
        sheet.locator("img").screenshot(path=target, type="jpeg", quality=80)
        path.unlink()
        tiles.append((label, target))
    cells = "".join(
        f"<figure style='margin:0;position:relative'><img src='data:image/jpeg;base64,{base64.b64encode(t.read_bytes()).decode()}'"
        f" style='width:100%;display:block'><figcaption style='position:absolute;left:8px;top:6px'>{label}</figcaption></figure>"
        for label, t in tiles[:TURN_STEPS]
    )
    sheet.set_viewport_size({"width": TURN_WIDTH, "height": 200})
    sheet.set_content(
        "<body style='margin:0;background:#111;font:600 18px system-ui;color:#fff'>"
        f"<div style='display:grid;grid-template-columns:repeat(4,1fr);gap:4px;padding:4px'>{cells}</div></body>"
    )
    with browser_check("The contact sheet images did not load"):
        sheet.wait_for_function("() => [...document.images].every(image => image.complete && image.naturalWidth)")
    sheet.screenshot(path=out / "contact-sheet.jpg", type="jpeg", quality=80, full_page=True)
    context.close()


DRAG_PROBE = """async () => {
    const host = document.querySelector('[data-car-frames]');
    const canvas = host.querySelector('canvas');
    const box = canvas.getBoundingClientRect();
    const times = [];
    const observer = new MutationObserver(() => times.push(performance.now()));
    observer.observe(host, { attributes: true, attributeFilter: ['data-car-frames'] });
    const at = (x) => ({ pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, bubbles: true,
        clientX: box.left + x, clientY: box.top + box.height / 2 });
    canvas.dispatchEvent(new PointerEvent('pointerdown', at(box.width * 0.2)));
    const start = performance.now();
    await new Promise((resolve) => {
        const step = (now) => {
            const t = (now - start) / 3000;
            canvas.dispatchEvent(new PointerEvent('pointermove', at(box.width * (0.2 + 0.6 * Math.sin(t * Math.PI * 4) ** 2))));
            if (t < 1) requestAnimationFrame(step); else resolve();
        };
        requestAnimationFrame(step);
    });
    canvas.dispatchEvent(new PointerEvent('pointerup', at(0)));
    observer.disconnect();
    const deltas = times.slice(1).map((time, i) => time - times[i]).slice(5);
    deltas.sort((a, b) => a - b);
    const mean = deltas.reduce((sum, value) => sum + value, 0) / deltas.length;
    return { frames: deltas.length, meanMs: mean, p95Ms: deltas[Math.floor(deltas.length * 0.95)],
        pixelRatio: host.dataset.carPixelRatio };
}"""


def drag_perf(browser, base_url, query=""):
    context = browser.new_context(**PAGE_VIEWPORTS["mobile390x844"])
    page = context.new_page()
    unlock(page, base_url)
    if query:
        page.goto(f"{base_url}/dad?{query}", wait_until="networkidle")
    wait_ready(page)
    session = context.new_cdp_session(page)
    session.send("Emulation.setCPUThrottlingRate", {"rate": 4})
    result = page.evaluate(DRAG_PROBE)
    session.send("Emulation.setCPUThrottlingRate", {"rate": 1})
    context.close()
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base-url")
    parser.add_argument("--no-build", action="store_true", help="serve the existing out/ without rebuilding")
    parser.add_argument("--out", type=Path, default=ROOT / "review-previews" / "dad")
    parser.add_argument("--views", nargs="*", default=list(VIEWS))
    parser.add_argument("--no-variants", action="store_true", help="skip the headlights shot")
    parser.add_argument("--no-pages", action="store_true", help="skip the six dad-* page previews")
    parser.add_argument("--refs", type=Path)
    parser.add_argument("--compare-out", type=Path)
    parser.add_argument("--perf", action="store_true")
    parser.add_argument("--turntable", type=Path, nargs="?", const=ROOT / "review-previews" / "dad" / "turntable",
                        help="also render the 16-stop turntable set (default review-previews/dad/turntable)")
    parser.add_argument("--query", default="&studio=1", help="extra query string for the reference views (default: the studio)")
    parser.add_argument("--spa-only", action="store_true", help="skip the studio reference views; take only the spa-*.jpg previews")
    args = parser.parse_args()
    if args.compare_out and args.compare_out.resolve().is_relative_to(ROOT):
        sys.exit("Comparison sheets contain press photos: write them outside the repository.")

    server = None
    base_url = args.base_url
    if not base_url:
        server, base_url = start_preview(build=not args.no_build)
    args.out.mkdir(parents=True, exist_ok=True)
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(args=["--use-angle=metal", "--enable-gpu"] if sys.platform == "darwin" else [])
            try:
                if not args.spa_only:
                    with browser_check("Could not capture the studio previews"):
                        metrics, issues = car_shots(browser, base_url, args.out, args.views, not args.no_variants, args.query)
                    print(json.dumps({"studio": metrics, "console": issues}))
                    if args.turntable:
                        with browser_check("Could not capture the turntable previews"):
                            turntable(browser, base_url, args.turntable, args.query)
                with browser_check("Could not capture the Spa previews"):
                    metrics, issues = spa_shots(browser, base_url, args.out)
                print(json.dumps({"spa": metrics, "console": issues}))
                if not args.no_pages:
                    with browser_check("Could not capture the page previews"):
                        page_shots(browser, base_url, args.out)
                if args.refs and args.compare_out:
                    renders = {view: args.out / f"car-{view}-gloss-black.jpg" for view in args.views}
                    if args.turntable:
                        renders["bonnet-right"] = args.turntable / "bonnet-right.jpg"
                    with browser_check("Could not capture the comparison sheets"):
                        compare_sheets(browser, renders, args.refs, args.compare_out)
                if args.perf:
                    with browser_check("Could not measure the viewer drag"):
                        print(json.dumps({"drag spa": drag_perf(browser, base_url)}))
                        print(json.dumps({"drag studio": drag_perf(browser, base_url, "studio=1")}))
            finally:
                browser.close()
    finally:
        if server:
            server.terminate()
            server.wait(timeout=10)


if __name__ == "__main__":
    main()
