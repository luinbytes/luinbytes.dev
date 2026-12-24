"""The Christmas theme (lib/ridge/snow.ts) on the production export, under a December clock."""

import datetime
import unittest

from playwright.sync_api import expect

import browser_test
from browser_test import pin_sky

CHRISTMAS = datetime.datetime(2026, 12, 24, 21, 0)

# The canvas pixels above the search bar that are snow (near white, brighter than any sky, moon or range there).
SNOW_ABOVE_BAR = """() => {
  const canvas = document.querySelector('canvas');
  const bar = document.querySelector('[data-stop="0"] button').getBoundingClientRect();
  const scale = canvas.width / innerWidth;
  const top = Math.floor((bar.top - 60) * scale), bottom = Math.floor((bar.top - 18) * scale);
  const left = Math.floor(bar.left * scale), width = Math.floor(220 * scale);
  const d = canvas.getContext('2d').getImageData(left, top, width, bottom - top).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (Math.min(d[i], d[i + 1], d[i + 2]) > 225) n++;
  return n;
}"""

# Under reduced motion only a moving ball redraws the canvas, so ten frames without a draw mean it has come to rest.
AT_REST = """async () => {
  const context = CanvasRenderingContext2D.prototype, put = context.putImageData;
  let draws = 0;
  context.putImageData = function (...args) { draws++; return put.apply(this, args); };
  for (let quiet = 0; quiet < 10;) {
    const before = draws;
    await new Promise(requestAnimationFrame);
    quiet = draws === before ? quiet + 1 : 0;
  }
  context.putImageData = put;
}"""


class ChristmasTests(unittest.TestCase):
    # Borrowed through the module, so unittest does not collect that suite again from here.
    setUpClass = browser_test.ProductionTests.__dict__["setUpClass"]
    stop_preview = browser_test.ProductionTests.__dict__["stop_preview"]
    new_page = browser_test.ProductionTests.new_page
    goto_home = browser_test.ProductionTests.goto_home

    def december(self, **options):
        page = self.new_page(**{"viewport": {"width": 1440, "height": 900}, "color_scheme": "dark", **options})
        page.clock.set_fixed_time(CHRISTMAS)
        self.goto_home(page)
        return page

    def test_the_hat_is_seasonal_and_leaves_the_heading_alone(self) -> None:
        page = self.december()
        expect(page.locator("[data-hat]")).to_have_count(1)
        expect(page.get_by_role("heading", name="Lu", exact=True)).to_be_visible()
        pin_sky(page, "dark")
        page.reload()
        expect(page.locator("main section[inert]")).to_have_count(3)
        expect(page.locator("[data-hat]")).to_have_count(0)

    def test_the_mouse_rolls_a_snowball_that_can_be_picked_up(self) -> None:
        page = self.december(reduced_motion="reduce")
        bar = page.locator('[data-stop="0"] button').bounding_box()
        y = bar["y"] - 6
        self.assertLess(page.evaluate(SNOW_ABOVE_BAR), 5)  # at most a passing flake
        page.mouse.move(bar["x"] + 20, y)
        page.mouse.move(bar["x"] + 130, y, steps=30)
        page.wait_for_function(f"({SNOW_ABOVE_BAR})() > 10")
        page.evaluate(AT_REST)
        # Find the resting ball by the cursor it gives, then carry it away.
        home = page.locator("[data-home]")
        for x in range(int(bar["x"]) + 60, int(bar["x"]) + 640, 12):
            page.mouse.move(x, bar["y"] - 24)
            if home.evaluate("el => el.style.cursor") == "grab":
                break
        self.assertEqual(home.evaluate("el => el.style.cursor"), "grab")
        page.mouse.down()
        self.assertEqual(home.evaluate("el => el.style.cursor"), "grabbing")
        page.mouse.move(bar["x"] + 500, bar["y"] - 200, steps=5)
        page.mouse.up()
        self.assertNotEqual(home.evaluate("el => el.style.cursor"), "grabbing")
        self.assertEqual(page.evaluate("getSelection().toString()"), "")

    def test_a_finger_rolls_snow_without_changing_section(self) -> None:
        page = self.december(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
        bar = page.locator('[data-stop="0"] button').bounding_box()
        cdp = page.context.new_cdp_session(page)

        def swipe(y):
            cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": 330, "y": y}]})
            for x in range(320, 60, -10):
                cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x, "y": y}]})
            cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})

        current = page.locator("nav a[aria-current]")
        swipe(bar["y"] - 12)
        expect(current).to_have_text("Home")
        swipe(bar["y"] - 120)
        expect(current).to_have_text("Activity")


if __name__ == "__main__":
    unittest.main()
