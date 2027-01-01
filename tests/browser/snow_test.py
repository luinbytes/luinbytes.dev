"""The hidden snow (lib/ridge/snow.ts) on the production export, mostly under a December clock."""

import datetime
import unittest

from playwright.sync_api import expect

import browser_test

# The moon (or sun) stands at its highest half an hour past midnight and noon, clear of the ranges on phones too.
CHRISTMAS = datetime.datetime(2026, 12, 25, 0, 30)
JUNE = datetime.datetime(2027, 6, 15, 12, 30)

CANVAS = "document.querySelector('canvas').toDataURL()"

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

# The share of the search bar's width with snow in the canvas row it stands on.
LYING_ON_BAR = """() => {
  const canvas = document.querySelector('canvas');
  const bar = document.querySelector('[data-stop="0"] button').getBoundingClientRect();
  const scale = canvas.width / innerWidth;
  const left = Math.ceil(bar.left * scale) + 4, width = Math.floor(bar.width * scale) - 8;
  const d = canvas.getContext('2d').getImageData(left, Math.floor(bar.top * canvas.height / innerHeight), width, 1).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (Math.min(d[i], d[i + 1], d[i + 2]) > 130) n++;
  return n / width;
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


class SnowTests(unittest.TestCase):
    # Borrowed through the module, so unittest does not collect that suite again from here.
    setUpClass = browser_test.ProductionTests.__dict__["setUpClass"]
    stop_preview = browser_test.ProductionTests.__dict__["stop_preview"]
    new_page = browser_test.ProductionTests.new_page
    goto_home = browser_test.ProductionTests.goto_home

    def quiet(self, at=CHRISTMAS, **options):
        """The home page with its snow still off. Under reduced motion, the default here, the snow comes and goes at once."""
        options = {"viewport": {"width": 1440, "height": 900}, "color_scheme": "dark", "reduced_motion": "reduce", **options}
        page = self.new_page(**options)
        page.clock.set_fixed_time(at)
        self.goto_home(page)
        page.evaluate("async () => { await document.fonts.ready; }")
        if options["reduced_motion"] == "reduce":
            page.evaluate(AT_REST)  # The idle drift never rests.
        return page

    def december(self, **options):
        page = self.quiet(**options)
        self.press_moon(page)
        expect(page.locator("[data-hat]")).to_have_css("opacity", "1")
        return page

    def press_moon(self, page, times=3) -> None:
        width, height = page.evaluate("[innerWidth, innerHeight]")
        x, y = width * 0.74, height * (0.15 + 0.4 * max(0, 1 - width / height))
        touch = page.evaluate("navigator.maxTouchPoints > 0")
        for _ in range(times):
            (page.touchscreen.tap if touch else page.mouse.click)(x, y)

    def test_three_presses_on_the_moon_turn_the_snow_on_and_off(self) -> None:
        page = self.quiet(reduced_motion="reduce")
        hat, home = page.locator("[data-hat]"), page.locator("[data-home]")
        clear = page.evaluate(CANVAS)
        self.press_moon(page, 2)
        page.evaluate(AT_REST)
        self.assertTrue(page.evaluate(CANVAS) == clear, "two presses changed the scene")
        expect(hat).to_have_count(0)
        self.assertEqual(home.evaluate("el => getComputedStyle(el).cursor"), "auto")
        self.press_moon(page, 1)
        expect(hat).to_have_count(1)
        expect(page.get_by_role("heading", name="Lu", exact=True)).to_be_visible()
        page.evaluate(AT_REST)
        self.assertTrue(page.evaluate(CANVAS) != clear, "three presses started no snow")
        self.assertEqual(page.evaluate("getSelection().toString()"), "")
        self.press_moon(page)
        expect(hat).to_have_count(0)
        page.evaluate(AT_REST)
        self.assertTrue(page.evaluate(CANVAS) == clear, "three more presses left snow behind")

    def test_with_motion_the_snow_builds_up_turns_around_and_melts_away(self) -> None:
        page = self.quiet(reduced_motion="no-preference")
        hat = page.locator("[data-hat]")
        # The moment the hat mounts the snow has only begun: none has settled on the bar, and the hat is still unseen.
        self.press_moon(page)
        expect(hat).to_have_count(1)
        self.assertLess(page.evaluate(LYING_ON_BAR), 0.1)
        expect(hat).to_have_css("opacity", "0")
        expect(hat).to_have_css("opacity", "1", timeout=30_000)
        self.assertGreater(page.evaluate(LYING_ON_BAR), 0.8)
        self.press_moon(page)
        expect(hat).to_have_css("opacity", "0", timeout=30_000)
        # It is still melting: three more presses bring it back, hat and all, without starting over.
        self.press_moon(page)
        expect(hat).to_have_css("opacity", "1", timeout=30_000)
        self.press_moon(page)
        expect(hat).to_have_count(0, timeout=30_000)
        self.assertLess(page.evaluate(LYING_ON_BAR), 0.1)

    def test_a_press_elsewhere_or_a_drag_starts_the_count_again(self) -> None:
        page = self.quiet(reduced_motion="reduce")
        clear = page.evaluate(CANVAS)
        self.press_moon(page, 2)
        page.mouse.click(700, 120)
        self.press_moon(page, 2)
        page.mouse.down()
        page.mouse.move(1000, 300)
        page.mouse.up()
        self.press_moon(page, 2)
        page.evaluate(AT_REST)
        self.assertTrue(page.evaluate(CANVAS) == clear, "the snow started early")

    def test_the_sun_starts_it_too_without_the_hat_outside_december(self) -> None:
        page = self.quiet(JUNE, reduced_motion="reduce")
        clear = page.evaluate(CANVAS)
        self.press_moon(page)
        page.evaluate(AT_REST)
        self.assertTrue(page.evaluate(CANVAS) != clear, "the sun started no snow")
        expect(page.locator("[data-hat]")).to_have_count(0)

    def test_the_404_page_has_it_too(self) -> None:
        page = self.new_page(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True, reduced_motion="reduce")
        page.clock.set_fixed_time(CHRISTMAS)
        page.goto(f"{self.base_url}/nowhere")
        page.evaluate("async () => { await document.fonts.ready; }")
        page.wait_for_function("() => document.querySelector('canvas').width !== 300")
        clear = page.evaluate(CANVAS)
        self.press_moon(page, 2)
        self.assertTrue(page.evaluate(CANVAS) == clear, "two presses changed the scene")
        self.press_moon(page, 1)
        page.evaluate(AT_REST)
        self.assertTrue(page.evaluate(CANVAS) != clear, "three presses started no snow")
        self.press_moon(page)
        page.evaluate(AT_REST)
        self.assertTrue(page.evaluate(CANVAS) == clear, "three more presses left snow behind")

    def test_the_mouse_rolls_a_snowball_that_can_be_picked_up(self) -> None:
        page = self.december(reduced_motion="reduce")
        bar = page.locator('[data-stop="0"] button').bounding_box()
        y = bar["y"] - 6
        self.assertLess(page.evaluate(SNOW_ABOVE_BAR), 5)  # at most a passing flake
        page.mouse.move(bar["x"] + 20, y)
        page.mouse.move(bar["x"] + 130, y, steps=30)
        # A function, not an expression: the site's policy refuses the eval that polling an expression takes.
        page.wait_for_function(f"() => ({SNOW_ABOVE_BAR})() > 10")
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

    def test_snow_settles_on_the_repo_list_and_the_section_lines(self) -> None:
        page = self.december(reduced_motion="reduce")
        page.evaluate("location.hash = 'projects'")
        expect(page.locator('[data-stop="2"]:not([inert])')).to_have_count(1)
        home = page.locator("[data-home]")
        for surface in (page.locator("[data-repos]"), page.locator("[data-track]").nth(1)):
            box = surface.bounding_box()
            page.mouse.move(box["x"] + 20, box["y"] - 60)
            page.mouse.move(box["x"] + 20, box["y"] - 5)
            page.mouse.move(box["x"] + 100, box["y"] - 5, steps=25)
            page.evaluate(AT_REST)
            cursors = set()
            for x in range(int(box["x"]) + 60, int(box["x"]) + 280, 8):
                page.mouse.move(x, box["y"] - 20)
                cursors.add(home.evaluate("el => el.style.cursor"))
            self.assertIn("grab", cursors)

    def test_the_hat_sits_on_the_l_at_every_size(self) -> None:
        # The L's stem spans .065em to .242em of the heading and its top is .097em down.
        for width, height in ((1440, 900), (1024, 768), (390, 844)):
            with self.subTest(width=width):
                page = self.december(viewport={"width": width, "height": height})
                heading = page.get_by_role("heading", name="Lu", exact=True)
                em = heading.evaluate("el => parseFloat(getComputedStyle(el).fontSize)")
                box, hat = heading.bounding_box(), page.locator("[data-hat]").bounding_box()
                brim = hat["x"] + hat["width"] * 7.5 / 18
                self.assertAlmostEqual(brim, box["x"] + em * 0.1535, delta=1.5)
                top = box["y"] + em * 0.097
                self.assertTrue(hat["y"] < top < hat["y"] + hat["height"])

    def test_a_finger_rolls_snow_without_changing_section(self) -> None:
        page = self.december(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True, reduced_motion="reduce")
        bar = page.locator('[data-stop="0"] button').bounding_box()
        cdp = page.context.new_cdp_session(page)

        def swipe(y):
            cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": 330, "y": y}]})
            for x in range(320, 60, -10):
                cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x, "y": y}]})
            cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})

        current = page.locator("nav a[aria-current]")
        # Under reduced motion nothing but a rolled ball redraws the canvas.
        page.evaluate(AT_REST)
        untouched = page.evaluate(CANVAS)
        swipe(bar["y"] - 12)
        expect(current).to_have_text("Home")
        page.evaluate(AT_REST)
        self.assertTrue(page.evaluate(CANVAS) != untouched, "the finger rolled no snow")
        swipe(bar["y"] - 120)
        expect(current).to_have_text("Activity")

    def test_the_hat_keeps_its_size_without_css_round(self) -> None:
        page = self.new_page(viewport={"width": 1440, "height": 900}, color_scheme="dark", reduced_motion="reduce")
        page.clock.set_fixed_time(CHRISTMAS)

        def without_round(route) -> None:
            response = route.fetch()
            route.fulfill(response=response, body=response.text().replace("round(", "unsupported("))

        page.route("**/*.css", without_round)
        self.goto_home(page)
        self.press_moon(page)
        em = page.get_by_role("heading", name="Lu", exact=True).evaluate("el => parseFloat(getComputedStyle(el).fontSize)")
        self.assertAlmostEqual(page.locator("[data-hat]").bounding_box()["width"], em * 0.277, delta=0.5)


if __name__ == "__main__":
    unittest.main()
