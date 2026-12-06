"""Recorded engine sound on the exported birthday page."""
from browser_test import BrowserTestCase
from dad_page_test import ANSWER, IPHONE, NEEDS_ANSWER, browser_check, submit_gate_answer, wait_for_attribute, wait_for_locator


class DadSoundTests(BrowserTestCase):
    def test_rev_tap_loads_and_restarts_the_recording(self) -> None:
        if not ANSWER:
            self.skipTest(NEEDS_ANSWER)
        browser = self.playwright.chromium.launch()
        self.addCleanup(browser.close)
        page = browser.new_page(**IPHONE, reduced_motion="reduce")
        self.addCleanup(page.close)
        page.add_init_script("""
            window.revEvents = [];
            const start = AudioBufferSourceNode.prototype.start;
            const stop = AudioBufferSourceNode.prototype.stop;
            AudioBufferSourceNode.prototype.start = function (...args) {
                start.apply(this, args);
                window.revEvents.push({
                    action: "start",
                    duration: this.buffer.duration,
                    state: this.context.state,
                });
            };
            AudioBufferSourceNode.prototype.stop = function (...args) {
                stop.apply(this, args);
                window.revEvents.push({ action: "stop" });
            };
        """)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(f"{self.base_url}/dad")
        submit_gate_answer(page, ANSWER, tap=True)

        credit = page.get_by_role("link", name="S63 AMG V8 Engine Revs")
        wait_for_locator(credit, "The sound credit link is not visible")
        wait_for_attribute(
            credit, "href", "https://freesound.org/people/marcelweiss/sounds/505321/",
            "The sound credit link has the wrong destination",
        )
        wait_for_locator(
            page.get_by_text("by marcelweiss (CC0), via Freesound", exact=False),
            "The sound credit attribution is not visible",
        )
        self.assertTrue(page.evaluate("() => window.revEvents.length === 0"), "Audio played before a rev tap")

        rev = page.get_by_role("button", name="Rev it")
        with browser_check("The first rev tap did not fetch the recording"):
            with page.expect_response(f"{self.base_url}/dad/s63-rev.mp3") as response:
                rev.tap()
        self.assertEqual(response.value.status, 200)
        with browser_check("The first rev tap did not start the recording"):
            page.wait_for_function("() => window.revEvents.length === 1")
        with browser_check("The second rev tap did not restart the recording"):
            rev.tap()
            page.wait_for_function("() => window.revEvents.length === 3")

        first, stop, second = page.evaluate("window.revEvents")
        self.assertTrue(
            [first["action"], stop["action"], second["action"]] == ["start", "stop", "start"],
            "Audio events did not follow start, stop, start",
        )
        self.assertTrue(first["state"] == "running", "The audio context is not running")
        self.assertTrue(isinstance(first["duration"], (int, float)), "The recording duration is invalid")
        self.assertAlmostEqual(first["duration"], 6.2, places=1)
        self.assertTrue(second == first, "The second tap did not restart the same recording")
        self.assertFalse(bool(errors), "Browser reported errors while testing the engine sound")
