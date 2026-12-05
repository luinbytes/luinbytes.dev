from urllib.parse import urlparse

import browser_test
from playwright.sync_api import expect

TEXTURES = ("pixel-pond-world", "pixel-koi-atlas", "pixel-pond-foreground", "pixel-pond-water-layer")


class MobileTextureTests(browser_test.BrowserTestCase):
    def test_pixel_view_requests_textures_for_the_viewport(self) -> None:
        browser = self.playwright.chromium.launch()
        self.addCleanup(browser.close)
        for width, height, suffix, other in ((390, 844, "-mobile", ""), (1440, 900, "", "-mobile")):
            with self.subTest(width=width):
                page = self.pond_page(browser, viewport={"width": width, "height": height})
                try:
                    requested = []
                    page.on("request", lambda request: requested.append(urlparse(request.url).path.rsplit("/", 1)[-1]))
                    page.goto(f"{self.base_url}/?pond-seed=mobile-textures", wait_until="networkidle")
                    pond = page.locator("[data-pond-state]")
                    with page.expect_response(lambda response: response.url.endswith(f"/pixel-pond-water-layer{suffix}.webp")):
                        page.get_by_role("radio", name="Pixel").check()
                    expect(page.locator("[data-view]")).to_have_attribute("data-view", "pixel")
                    expect(pond).to_have_attribute("data-pond-state", "running")
                    expect(page.locator("[data-renderer]")).to_have_attribute("data-renderer", "three")
                    for texture in TEXTURES:
                        self.assertIn(f"{texture}{suffix}.webp", requested)
                        self.assertNotIn(f"{texture}{other}.webp", requested)
                finally:
                    page.close()
