"""Birthday note at /dad: lock screen, unlock, CLK viewer controls, and mobile usability."""
import http.client
import re
from urllib.parse import urlparse

from browser_test import BrowserTestCase, expect, record_console_issue

QUESTION = "What colour was your second quad?"
NOTE_HEADING = "Happy Birthday, Dad"
IPHONE = {
    "viewport": {"width": 390, "height": 844},
    "device_scale_factor": 3,
    "is_mobile": True,
    "has_touch": True,
}
NO_WEBGL = """(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
        return /webgl/.test(type) ? null : original.call(this, type, ...rest);
    };
})()"""


class DadPageTests(BrowserTestCase):
    def open_page(self, browser, **options):
        context = browser.new_context(**options)
        self.addCleanup(context.close)
        page = context.new_page()
        issues = []
        page.on("console", lambda message: record_console_issue(issues, message))
        page.on("pageerror", lambda error: issues.append(f"pageerror: {error}"))
        response = page.goto(f"{self.base_url}/dad", wait_until="networkidle")
        self.assertEqual(response.status, 200)
        return page, issues

    def unlock(self, page, *, tap=False):
        answer = page.get_by_label(QUESTION)
        if tap:
            answer.tap()
            page.keyboard.type("Yellow")
            page.get_by_role("button", name="Unlock").tap()
        else:
            answer.fill("Yellow")
            answer.press("Enter")
        heading = page.get_by_role("heading", name=NOTE_HEADING)
        expect(heading).to_be_visible()
        return heading

    def wait_for_car(self, page):
        stage = page.locator("[data-car-state]")
        expect(stage).to_have_attribute("data-car-state", re.compile("^(ready|fallback)$"))
        if stage.get_attribute("data-car-state") == "ready":
            expect(page.locator("[data-car-frames]")).to_have_attribute("data-car-frames", re.compile(r"^[1-9]"))
        return stage

    def swipe(self, session, x, y, dx, dy, steps=10):
        session.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
        for step in range(1, steps + 1):
            session.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x + dx * step, "y": y + dy * step}]})
        session.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})

    def assert_no_horizontal_overflow(self, page):
        width = page.evaluate("window.innerWidth")
        self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), width)

    def test_export_serves_only_the_lock_screen(self) -> None:
        parsed = urlparse(self.base_url)
        for path in ("/dad", "/dad.html"):
            with self.subTest(path=path):
                connection = http.client.HTTPConnection(parsed.hostname, parsed.port, timeout=10)
                try:
                    connection.request("GET", path)
                    response = connection.getresponse()
                    html = response.read().decode()
                finally:
                    connection.close()
                self.assertEqual(response.status, 200)
                self.assertIn('<meta name="robots" content="noindex"/>', html.replace(" />", "/>"))
                self.assertIn(QUESTION, html)
                body = html.split('<div id="root">', 1)[1]
                self.assertNotIn(NOTE_HEADING, body)
                self.assertNotIn("Thank you for every lift", html)
                self.assertNotIn("yellow", html.lower())

    def test_wrong_answer_stays_locked_and_correct_answer_unlocks(self) -> None:
        browser = self.playwright.chromium.launch()
        self.addCleanup(browser.close)
        page, issues = self.open_page(browser, viewport={"width": 1280, "height": 900})
        root = page.locator("[data-dad-state]")
        answer = page.get_by_label(QUESTION)
        answer.fill("red")
        answer.press("Enter")
        message = page.get_by_role("status")
        expect(message).to_have_text(re.compile(r"\S"))
        self.assertEqual(message.get_attribute("aria-live"), "polite")
        expect(answer).to_have_attribute("aria-invalid", "true")
        expect(root).to_have_attribute("data-dad-state", "locked")
        expect(page.get_by_role("heading", name=NOTE_HEADING)).to_have_count(0)

        heading = self.unlock(page)
        expect(root).to_have_attribute("data-dad-state", "unlocked")
        expect(heading).to_be_focused()
        self.assertGreaterEqual(page.locator("[data-star-badge]").count(), 1)
        expect(page.get_by_text("— Lu")).to_be_visible()

        page.reload(wait_until="networkidle")
        expect(page.get_by_role("heading", name=NOTE_HEADING)).to_be_visible()
        self.assertEqual(issues, [])

    def test_car_controls_work_without_console_errors(self) -> None:
        browser = self.playwright.chromium.launch()
        self.addCleanup(browser.close)
        page, issues = self.open_page(browser, viewport={"width": 1280, "height": 900})
        self.unlock(page)
        stage = self.wait_for_car(page)
        if stage.get_attribute("data-car-state") == "ready":
            expect(page.locator("[data-car-canvas]")).to_be_visible()
        expect(stage).to_have_attribute("data-paint", "gloss-black")

        headlights = page.get_by_role("button", name=re.compile("^Headlights"))
        headlights.click()
        expect(headlights).to_have_attribute("aria-pressed", "true")
        expect(stage).to_have_attribute("data-headlights", "on")
        for label, paint in (("Brilliant Silver", "silver"), ("Yellow", "yellow"), ("Gloss black (Dad's)", "gloss-black")):
            button = page.get_by_role("button", name=label)
            button.click()
            expect(button).to_have_attribute("aria-pressed", "true")
            expect(stage).to_have_attribute("data-paint", paint)
        page.get_by_role("button", name="Rev it").click()
        expect(stage).to_have_attribute("data-rev-count", "1")
        self.assertEqual(issues, [])

    def test_fallback_without_webgl_keeps_controls(self) -> None:
        browser = self.playwright.chromium.launch()
        self.addCleanup(browser.close)
        context = browser.new_context(viewport={"width": 390, "height": 844})
        self.addCleanup(context.close)
        context.add_init_script(NO_WEBGL)
        page = context.new_page()
        issues = []
        page.on("console", lambda message: record_console_issue(issues, message))
        page.goto(f"{self.base_url}/dad", wait_until="networkidle")
        self.unlock(page)
        stage = page.locator("[data-car-state]")
        expect(stage).to_have_attribute("data-car-state", "fallback")
        expect(stage.locator("svg").first).to_be_visible()
        page.get_by_role("button", name="Rev it").click()
        expect(stage).to_have_attribute("data-rev-count", "1")
        page.get_by_role("button", name="Brilliant Silver").click()
        expect(stage).to_have_attribute("data-paint", "silver")
        self.assertEqual(issues, [])

    def test_mobile_portrait_is_fully_usable(self) -> None:
        browser = self.playwright.chromium.launch()
        self.addCleanup(browser.close)
        page, issues = self.open_page(browser, **IPHONE)
        answer = page.get_by_label(QUESTION)
        self.assertGreaterEqual(answer.evaluate("e => parseFloat(getComputedStyle(e).fontSize)"), 16)
        for attribute, value in (("autocapitalize", "none"), ("autocorrect", "off"), ("spellcheck", "false"), ("enterkeyhint", "go")):
            self.assertEqual(answer.get_attribute(attribute), value)
        submit = page.get_by_role("button", name="Unlock")
        self.assertGreaterEqual(submit.bounding_box()["height"], 44)
        self.assert_no_horizontal_overflow(page)

        self.unlock(page, tap=True)
        stage = self.wait_for_car(page)
        self.assert_no_horizontal_overflow(page)
        for button in stage.get_by_role("button").all():
            box = button.bounding_box()
            with self.subTest(button=button.inner_text()):
                self.assertGreaterEqual(box["width"], 44)
                self.assertGreaterEqual(box["height"], 44)
                self.assertTrue(button.inner_text().strip())

        # A vertical swipe that starts on the car must still scroll the page.
        viewer = page.locator('[role="img"][aria-label^="Mercedes-Benz CLK"]')
        viewer.scroll_into_view_if_needed()
        box = viewer.bounding_box()
        before = page.evaluate("window.scrollY")
        self.assertGreater(before, 50)
        session = page.context.new_cdp_session(page)
        centre_x = box["x"] + box["width"] / 2
        centre_y = box["y"] + box["height"] / 2
        self.swipe(session, centre_x, centre_y, 0, 20)
        page.wait_for_function("before => window.scrollY < before", arg=before)

        if stage.get_attribute("data-car-state") == "ready":
            # A horizontal one-finger drag turns the car instead, without scrolling.
            viewer.scroll_into_view_if_needed()
            box = viewer.bounding_box()
            scroll = page.evaluate("window.scrollY")
            frames = page.locator("[data-car-frames]").get_attribute("data-car-frames")
            self.swipe(session, box["x"] + box["width"] * 0.8, box["y"] + box["height"] / 2, -20, 0)
            page.wait_for_function(
                "frames => document.querySelector('[data-car-frames]').dataset.carFrames !== frames",
                arg=frames,
            )
            self.assertEqual(page.evaluate("window.scrollX"), 0)
            self.assertEqual(page.evaluate("window.scrollY"), scroll)

        page.get_by_role("button", name="Rev it").tap()
        expect(stage).to_have_attribute("data-rev-count", "1")
        self.assertEqual(issues, [])

    def test_narrow_and_landscape_layouts(self) -> None:
        browser = self.playwright.chromium.launch()
        self.addCleanup(browser.close)
        for width, height in ((320, 568), (390, 844), (430, 932), (844, 390)):
            with self.subTest(width=width, height=height):
                page, issues = self.open_page(browser, **{**IPHONE, "viewport": {"width": width, "height": height}})
                self.assert_no_horizontal_overflow(page)
                self.unlock(page)
                stage = self.wait_for_car(page)
                self.assert_no_horizontal_overflow(page)
                viewer = page.locator('[role="img"][aria-label^="Mercedes-Benz CLK"]')
                self.assertLess(viewer.bounding_box()["height"], height)
                rev = page.get_by_role("button", name="Rev it")
                rev.scroll_into_view_if_needed()
                expect(rev).to_be_in_viewport(ratio=1)
                self.assertGreaterEqual(rev.bounding_box()["height"], 44)
                self.assertEqual(stage.get_attribute("data-paint"), "gloss-black")
                self.assertEqual(issues, [])
                page.context.close()
