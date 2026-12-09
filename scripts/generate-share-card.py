"""Render the Ridge share card with the site's own landscape and font.

Run npm ci and set up the repo's Playwright Chromium before running
`python3 scripts/generate-share-card.py`. Rendering is offline.
"""

import argparse
import hashlib
import json
import mimetypes
import subprocess
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
CARD = ROOT / "public/share-cards/luinbytes-dev-ridge.png"
WIDTH, HEIGHT = 1200, 630
ORIGIN = "https://share-card.invalid"


def build_card() -> dict[str, str]:
    result = subprocess.run(
        ["node", "--input-type=module", "-e", """
            import { build } from "vite";
            const { output } = await build({
              configFile: false,
              publicDir: false,
              logLevel: "silent",
              build: {
                write: false,
                assetsInlineLimit: Infinity,
                rolldownOptions: { input: "scripts/share-card.html" },
              },
            });
            process.stdout.write(JSON.stringify(Object.fromEntries(
              output.map(file => ["/" + file.fileName, file.type === "chunk" ? file.code : file.source])
            )));
        """],
        cwd=ROOT,
        check=True,
        stdout=subprocess.PIPE,
        text=True,
    )
    return json.loads(result.stdout)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=CARD)
    args = parser.parse_args()
    files = build_card()
    args.output.parent.mkdir(parents=True, exist_ok=True)

    def serve_card(route) -> None:
        url = urlparse(route.request.url)
        if url.netloc != "share-card.invalid" or url.path not in files:
            route.abort()
            return
        route.fulfill(body=files[url.path], content_type=mimetypes.guess_type(url.path)[0])

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            page = browser.new_page(
                viewport={"width": WIDTH, "height": HEIGHT},
                device_scale_factor=1,
                reduced_motion="reduce",
            )
            page.route("**/*", serve_card)
            page.goto(f"{ORIGIN}/scripts/share-card.html")
            expect(page.locator("canvas[width][height]")).to_have_count(1)
            page.evaluate("document.fonts.ready")
            if not page.evaluate("""() => [...document.fonts].some(
                font => font.family === 'Mona Sans Variable' && font.status === 'loaded'
            )"""):
                raise RuntimeError("Mona Sans did not load")

            boxes = page.locator("[data-copy]").evaluate_all("""
                nodes => nodes.map(node => ({text: node.textContent, ...node.getBoundingClientRect().toJSON()}))
            """)
            for box in boxes:
                if not (32 <= box["left"] < box["right"] <= WIDTH - 32
                        and 32 <= box["top"] < box["bottom"] <= HEIGHT - 32):
                    raise RuntimeError(f"Text exceeds the 32px crop-safe inset: {box}")
            png = page.screenshot(path=str(args.output), type="png", animations="disabled")
        finally:
            browser.close()

    print(json.dumps({
        "output": str(args.output.resolve()),
        "dimensions": [WIDTH, HEIGHT],
        "bytes": len(png),
        "sha256": hashlib.sha256(png).hexdigest(),
        "copy": [box["text"] for box in boxes],
    }, indent=2))


if __name__ == "__main__":
    main()
