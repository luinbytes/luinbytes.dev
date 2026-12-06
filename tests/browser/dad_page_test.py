"""Birthday note at /dad: lock screen, unlock, CLK viewer controls, and mobile usability."""
import http.client
import os
import re
from contextlib import contextmanager
from urllib.parse import urlparse

from browser_test import BrowserTestCase, record_console_issue
from playwright.sync_api import Error as PlaywrightError

QUESTION = "What colour was your second quad?"
# The gate answer is never committed: set it in the shell to run the tests that unlock.
ANSWER = os.environ.get("DAD_GATE_ANSWER")
NEEDS_ANSWER = "DAD_GATE_ANSWER is not set, so the sealed note can't be opened"
NOTE_HEADING = "#dad-note-heading"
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


@contextmanager
def browser_check(message):
    """Keep Playwright failure diagnostics from exposing the note."""
    try:
        yield
    except PlaywrightError:
        raise AssertionError(message) from None


def wait_for_locator(locator, message, *, state="visible", timeout=5000):
    with browser_check(message):
        locator.wait_for(state=state, timeout=timeout)


def wait_for_attribute(locator, name, value, message):
    matching = locator.and_(locator.page.locator(f'[{name}="{value}"]'))
    wait_for_locator(matching, message, state="attached")


def wait_for_note(page):
    wait_for_locator(page.locator(NOTE_HEADING), "The unlocked note did not become visible", timeout=None)


def submit_gate_answer(page, value, *, tap=False):
    answer = page.get_by_label(QUESTION)
    with browser_check("Could not submit the gate answer"):
        if tap:
            answer.tap()
        else:
            answer.focus()
        page.keyboard.insert_text(value)
        if tap:
            page.get_by_role("button", name="Unlock").tap()
        else:
            page.keyboard.press("Enter")
    wait_for_note(page)


class DadPageTests(BrowserTestCase):
    def open_page(self, browser, *, init_script=None, **options):
        context = browser.new_context(**options)
        self.addCleanup(context.close)
        if init_script:
            context.add_init_script(init_script)
        page = context.new_page()
        issues = []
        page.on("console", lambda message: record_console_issue(issues, message))
        page.on("pageerror", lambda error: issues.append(f"pageerror: {error}"))
        response = page.goto(f"{self.base_url}/dad", wait_until="networkidle")
        self.assertEqual(response.status, 200)
        return page, issues

    def unlock(self, page, *, tap=False):
        if not ANSWER:
            self.skipTest(NEEDS_ANSWER)
        # The note and the car mount together, and headless Chromium stalls on the car's first
        # WebGL frame. Wait on the default action timeout, as the synchronous press() used to.
        submit_gate_answer(page, ANSWER, tap=tap)
        has_heading = page.evaluate("selector => /\\S/.test(document.querySelector(selector)?.textContent ?? '')", NOTE_HEADING)
        self.assertTrue(has_heading, "Note heading is empty")

    def wait_for_car(self, page):
        # The 3D build starts only once the car scrolls into view, and under software WebGL it holds the main
        # thread for seconds, so wait for the first rendered frame (or the fallback) as a locator state.
        with browser_check("Could not scroll to the car"):
            page.locator('[role="img"][aria-label^="Mercedes-Benz CLK"]').scroll_into_view_if_needed()
        wait_for_locator(
            page.locator('[data-car-state="fallback"], [data-car-frames]'),
            "The car did not render", timeout=None,
        )
        return page.locator("[data-car-state]")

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
                self.assertTrue('<meta name="robots" content="noindex"/>' in html.replace(" />", "/>"), "Page is missing noindex")
                self.assertTrue(QUESTION in html, "Export is missing the gate question")
                body = html.split('<div id="root">', 1)[1]
                self.assertFalse("dad-note-heading" in body, "Note heading found in page HTML")
                if ANSWER:
                    self.assertFalse(ANSWER.lower() in html.lower(), "Gate answer found in page HTML")

    def test_wrong_answer_stays_locked_and_shows_no_note(self) -> None:
        browser = self.playwright.chromium.launch()
        self.addCleanup(browser.close)
        page, issues = self.open_page(browser, viewport={"width": 1280, "height": 900})
        root = page.locator("[data-dad-state]")
        answer = page.get_by_label(QUESTION)
        with browser_check("Could not submit the wrong answer"):
            answer.fill("red")
            answer.press("Enter")
        message = page.get_by_role("status")
        with browser_check("The wrong-answer status did not appear"):
            page.wait_for_function("() => /\\S/.test(document.querySelector('[role=status]')?.textContent ?? '')")
        with browser_check("Could not inspect the wrong-answer status"):
            self.assertTrue(message.get_attribute("aria-live") == "polite", "Wrong-answer status is not polite")
        wait_for_attribute(answer, "aria-invalid", "true", "Wrong answer was not marked invalid")
        wait_for_attribute(root, "data-dad-state", "locked", "The wrong answer did not leave the gate locked")
        self.assertEqual(page.locator(NOTE_HEADING).count(), 0)
        self.assertEqual(page.locator("article").count(), 0)
        self.assertEqual(page.evaluate("Object.keys(sessionStorage).length"), 0)
        self.assertFalse(bool(issues), "Browser reported console issues while the gate was locked")

    def test_corrupted_session_key_returns_to_the_lock_screen(self) -> None:
        browser = self.playwright.chromium.launch()
        self.addCleanup(browser.close)
        page, issues = self.open_page(browser, init_script="sessionStorage.setItem('dad-note-key', '%%%')")
        with browser_check("The corrupt session key was not removed"):
            page.wait_for_function("() => sessionStorage.getItem('dad-note-key') === null")
        wait_for_attribute(page.locator("[data-dad-state]"), "data-dad-state", "locked", "The corrupt key did not leave the gate locked")
        wait_for_locator(page.get_by_label(QUESTION), "The answer field did not reappear")
        self.assertFalse(bool(issues), "Browser reported console issues while restoring the gate")

    def test_correct_answer_decrypts_the_note_and_stays_unlocked(self) -> None:
        browser = self.playwright.chromium.launch()
        self.addCleanup(browser.close)
        page, issues = self.open_page(browser, viewport={"width": 1280, "height": 900})
        root = page.locator("[data-dad-state]")
        self.unlock(page)
        wait_for_attribute(root, "data-dad-state", "unlocked", "The gate did not unlock")
        with browser_check("The note heading did not receive focus"):
            page.wait_for_function("selector => document.activeElement.matches(selector)", arg=NOTE_HEADING)
        # The car below the note waits to be scrolled to, so building it can't freeze the note.
        wait_for_attribute(page.locator("[data-car-state]"), "data-car-state", "loading", "The car did not defer rendering")
        self.assertGreaterEqual(page.locator("[data-star-badge]").count(), 1)
        self.assertGreaterEqual(page.locator("article p").count(), 2)
        stored = page.evaluate("JSON.stringify(sessionStorage)").lower()
        self.assertFalse(ANSWER.lower() in stored, "Gate answer found in session storage")

        page.reload(wait_until="networkidle")
        wait_for_note(page)
        self.assertFalse(bool(issues), "Browser reported console issues while unlocking the note")

    def test_car_controls_work_without_console_errors(self) -> None:
        browser = self.playwright.chromium.launch()
        self.addCleanup(browser.close)
        page, issues = self.open_page(browser, viewport={"width": 1280, "height": 900})
        self.unlock(page)
        stage = self.wait_for_car(page)
        with browser_check("Could not inspect the car state"):
            ready = stage.get_attribute("data-car-state") == "ready"
        if ready:
            wait_for_locator(page.locator("[data-car-canvas]"), "The car canvas is not visible")

        headlights = page.get_by_role("button", name=re.compile("^Headlights"))
        with browser_check("Could not click the headlights control"):
            headlights.click()
        wait_for_attribute(headlights, "aria-pressed", "true", "Headlights control is not pressed")
        wait_for_attribute(stage, "data-headlights", "on", "The headlights did not turn on")
        # Black only: no paint swatch control.
        wait_for_locator(page.get_by_role("group", name="Paint").first, "The paint controls are present", state="detached")
        with browser_check("Could not inspect or rev the car"):
            self.assertTrue(stage.get_attribute("data-paint") is None, "The car still has a paint attribute")
            page.get_by_role("button", name="Rev it").click()
        wait_for_attribute(stage, "data-rev-count", "1", "The car did not rev once")
        self.assertFalse(bool(issues), "Browser reported console issues while using the car controls")

    def test_car_model_stays_inside_the_mobile_budget(self) -> None:
        browser = self.playwright.chromium.launch()
        self.addCleanup(browser.close)
        page, issues = self.open_page(browser, viewport={"width": 1280, "height": 900})
        self.unlock(page)
        stage = self.wait_for_car(page)
        with browser_check("Could not inspect the car state"):
            ready = stage.get_attribute("data-car-state") == "ready"
        if not ready:
            self.skipTest("WebGL unavailable: the SVG fallback has no triangle budget")
        host = page.locator("[data-car-triangles]")
        with browser_check("The car did not report its rendering budget"):
            page.wait_for_function(
                r"() => /^\d+$/.test(document.querySelector('[data-car-triangles]')?.dataset.carCalls ?? '')",
                timeout=5000,
            )
            triangles = host.get_attribute("data-car-triangles")
            calls = host.get_attribute("data-car-calls")
        self.assertTrue(bool(triangles and triangles.isdecimal()), "The triangle count is invalid")
        self.assertTrue(bool(calls and calls.isdecimal()), "The draw call count is invalid")
        # Car plus the Spa backdrop (the backdrop itself stays within 30k triangles and 8 draw calls).
        self.assertGreaterEqual(int(triangles), 60_000)
        self.assertLessEqual(int(triangles), 150_000)
        self.assertLessEqual(int(calls), 40)
        self.assertFalse(bool(issues), "Browser reported console issues while rendering the car")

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
        wait_for_attribute(stage, "data-car-state", "fallback", "The fallback car did not load")
        wait_for_locator(stage.locator("svg").first, "The fallback car SVG is not visible")
        with browser_check("Could not click the fallback rev control"):
            page.get_by_role("button", name="Rev it").click()
        wait_for_attribute(stage, "data-rev-count", "1", "The fallback car did not rev once")
        wait_for_locator(page.get_by_role("group", name="Paint").first, "The paint controls are present", state="detached")
        self.assertFalse(bool(issues), "Browser reported console issues while using the fallback car")

    def test_mobile_portrait_is_fully_usable(self) -> None:
        browser = self.playwright.chromium.launch()
        self.addCleanup(browser.close)
        page, issues = self.open_page(browser, **IPHONE)
        answer = page.get_by_label(QUESTION)
        with browser_check("Could not inspect the mobile answer field"):
            self.assertGreaterEqual(answer.evaluate("e => parseFloat(getComputedStyle(e).fontSize)"), 16)
            for attribute, value in (("autocapitalize", "none"), ("autocorrect", "off"), ("spellcheck", "false"), ("enterkeyhint", "go")):
                self.assertTrue(answer.get_attribute(attribute) == value, "The mobile answer field has an unexpected input attribute")
        submit = page.get_by_role("button", name="Unlock")
        with browser_check("Could not measure the unlock control"):
            self.assertGreaterEqual(submit.bounding_box()["height"], 44)
        self.assert_no_horizontal_overflow(page)

        self.unlock(page, tap=True)
        stage = self.wait_for_car(page)
        self.assert_no_horizontal_overflow(page)
        for index, button in enumerate(stage.get_by_role("button").all()):
            with self.subTest(button_index=index), browser_check("Could not inspect the car control"):
                box = button.bounding_box()
                self.assertGreaterEqual(box["width"], 44)
                self.assertGreaterEqual(box["height"], 44)
                self.assertTrue(bool(button.inner_text().strip()), "Car control has no text")

        # A vertical swipe that starts on the car must still scroll the page.
        viewer = page.locator('[role="img"][aria-label^="Mercedes-Benz CLK"]')
        with browser_check("Could not position the viewer for a vertical swipe"):
            viewer.scroll_into_view_if_needed()
            box = viewer.bounding_box()
        before = page.evaluate("window.scrollY")
        self.assertGreater(before, 50)
        session = page.context.new_cdp_session(page)
        centre_x = box["x"] + box["width"] / 2
        centre_y = box["y"] + box["height"] / 2
        self.swipe(session, centre_x, centre_y, 0, 20)
        with browser_check("The vertical swipe did not scroll the page"):
            page.wait_for_function("before => window.scrollY < before", arg=before)

        with browser_check("Could not inspect the car state"):
            ready = stage.get_attribute("data-car-state") == "ready"
        if ready:
            # A horizontal one-finger drag turns the car instead, without scrolling.
            with browser_check("Could not position the viewer for a horizontal swipe"):
                viewer.scroll_into_view_if_needed()
                box = viewer.bounding_box()
                scroll = page.evaluate("window.scrollY")
                frames = page.locator("[data-car-frames]").get_attribute("data-car-frames")
            self.swipe(session, box["x"] + box["width"] * 0.8, box["y"] + box["height"] / 2, -20, 0)
            with browser_check("The horizontal swipe did not turn the car"):
                page.wait_for_function(
                    "frames => document.querySelector('[data-car-frames]').dataset.carFrames !== frames",
                    arg=frames,
                )
            self.assertEqual(page.evaluate("window.scrollX"), 0)
            self.assertEqual(page.evaluate("window.scrollY"), scroll)

        with browser_check("Could not tap the mobile rev control"):
            page.get_by_role("button", name="Rev it").tap()
        wait_for_attribute(stage, "data-rev-count", "1", "The car did not rev once on mobile")
        self.assertFalse(bool(issues), "Browser reported console issues while using the car on mobile")

    def test_narrow_and_landscape_layouts(self) -> None:
        browser = self.playwright.chromium.launch()
        self.addCleanup(browser.close)
        for width, height in ((320, 568), (360, 740), (390, 844), (430, 932), (844, 390)):
            with self.subTest(width=width, height=height):
                page, issues = self.open_page(browser, **{**IPHONE, "viewport": {"width": width, "height": height}})
                self.assert_no_horizontal_overflow(page)
                self.unlock(page)
                stage = self.wait_for_car(page)
                self.assert_no_horizontal_overflow(page)
                viewer = page.locator('[role="img"][aria-label^="Mercedes-Benz CLK"]')
                with browser_check("Could not measure the car viewer"):
                    self.assertLess(viewer.bounding_box()["height"], height)
                rev = page.get_by_role("button", name="Rev it")
                with browser_check("The rev control is not fully in the viewport"):
                    rev.scroll_into_view_if_needed()
                    page.wait_for_function(
                        """button => new Promise(resolve => {
                            const observer = new IntersectionObserver(([entry]) => {
                                if (entry.intersectionRatio < 1) return;
                                observer.disconnect();
                                resolve(true);
                            }, { threshold: 1 });
                            observer.observe(button);
                        })""",
                        arg=rev.element_handle(timeout=5000),
                        timeout=5000,
                    )
                    self.assertGreaterEqual(rev.bounding_box()["height"], 44)
                credit = page.get_by_role("link", name="S63 AMG V8 Engine Revs")
                with browser_check("Could not inspect the sound credit"):
                    credit.scroll_into_view_if_needed()
                    self.assertGreaterEqual(credit.bounding_box()["height"], 44)
                    self.assertTrue(credit.evaluate("""link => {
                        const { x, y, width, height } = link.getBoundingClientRect();
                        return [y + 1, y + height - 1].every(
                            edge => document.elementFromPoint(x + width / 2, edge) === link
                        );
                    }"""), "Sound credit padding does not receive taps")
                    self.assertTrue(stage.get_attribute("data-paint") is None, "The car still has a paint attribute")
                self.assertFalse(bool(issues), "Browser reported console issues on the responsive layout")
                page.context.close()
