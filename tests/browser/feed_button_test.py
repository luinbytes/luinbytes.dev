import browser_test
from playwright.sync_api import expect


class FeedButtonTests(browser_test.BrowserTestCase):
    def test_keyboard_feeding_in_both_views(self) -> None:
        browser = self.playwright.chromium.launch()
        self.addCleanup(browser.close)
        for width, height, motion in ((1440, 900, "no-preference"), (390, 844, "reduce"), (320, 568, "reduce")):
            with self.subTest(width=width):
                page = self.pond_page(browser, viewport={"width": width, "height": height}, reduced_motion=motion)
                try:
                    page.goto(f"{self.base_url}/?pond-seed=keyboard-feeding")
                    page.evaluate("""() => {
                        const now = performance.now.bind(performance);
                        let offset = 0;
                        performance.now = () => now() + offset;
                        window.advanceFeedClock = ms => { offset += ms; };
                    }""")
                    pond = page.locator("[data-pond-state]")
                    view = page.locator("[data-view]")
                    button = page.get_by_role("button", name="Feed the fish")
                    for mode in ("ASCII", "Pixel"):
                        with self.subTest(mode=mode):
                            if mode == "Pixel":
                                page.get_by_role("radio", name=mode).check()
                            expect(view).to_have_attribute("data-view", mode.lower())
                            expect(button).to_be_visible()
                            expect(pond).to_have_attribute("data-motion", "reduced" if motion == "reduce" else "full")

                            page.locator("header a").first.focus()
                            for _ in range(10):
                                page.keyboard.press("Tab")
                                if button.evaluate("element => element === document.activeElement"):
                                    break
                            expect(button).to_be_focused()
                            expect(button).to_be_in_viewport(ratio=1)
                            expect(button).to_have_css("outline-style", "solid")
                            expect(button).to_have_css("outline-width", "3px")
                            page.screenshot(path=browser_test.SCREENSHOTS / f"feed-{mode.lower()}-{width}.png")

                            for count, key in enumerate(("Enter", "Space"), start=1):
                                if key == "Space":
                                    page.evaluate("window.advanceFeedClock(140)")
                                page.keyboard.press(key)
                                expect(pond).to_have_attribute("data-food-dropped-count", str(count))
                                expect(pond).to_have_attribute("data-primary-impact-count", str(count))
                                self.assertEqual(pond.get_attribute("data-food-last-drop"), pond.get_attribute("data-food-requested-at"))
                finally:
                    page.close()

    def test_rapid_feed_button_clicks_drop_food_once(self) -> None:
        browser = self.playwright.chromium.launch()
        self.addCleanup(browser.close)
        page = self.pond_page(browser, reduced_motion="reduce")
        self.addCleanup(page.close)
        page.goto(self.base_url)
        pond = page.locator("[data-pond-state]")
        button = page.get_by_role("button", name="Feed the fish")
        expect(button).to_be_visible()
        button.evaluate("""button => {
            const now = performance.now();
            performance.now = () => now;
            try {
                button.click();
                button.click();
            } finally {
                delete performance.now;
            }
        }""")
        expect(pond).to_have_attribute("data-food-dropped-count", "1")

    def test_feed_button_hidden_when_renderer_falls_back(self) -> None:
        browser = self.playwright.chromium.launch()
        self.addCleanup(browser.close)
        page = self.pond_page(browser)
        self.addCleanup(page.close)
        page.goto(self.base_url)
        pond = page.locator("[data-pond-state]")
        button = page.locator("button", has_text="Feed the fish")
        expect(button).to_be_visible()
        pond.locator("canvas").evaluate("canvas => canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))")
        expect(pond).to_have_attribute("data-pond-state", "fallback")
        expect(button).to_have_count(1)
        expect(button).to_be_hidden()
