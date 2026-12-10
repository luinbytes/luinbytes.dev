"""Regression tests for the Ridge review fixes. Stops are addressed by index, not name."""

import os
import re
import signal
import subprocess
import unittest
from pathlib import Path

from playwright.sync_api import Page, expect, sync_playwright

from browser_test import (
    GITHUB_API, LEGACY_HASHES, MAC_USER_AGENT, SNAPSHOT, fulfill_github, stub_github_api, test_port, wait_for_preview,
)

SHORT_VIEWPORTS = ((844, 390), (667, 375), (568, 320))
WEEKS = [sum(SNAPSHOT["calendar"]["days"][i:i + 7]) for i in range(0, len(SNAPSHOT["calendar"]["days"]), 7)]
# Copy that only holds once the script has drawn the range and turned repos into disclosures.
WORKSPACE_COPY = ("The mountains in front", "Point at or tap any peak", "Open one to read more")


def contributions(count: int) -> str:
    return f"{count:,} contribution{'' if count == 1 else 's'}"

# Focuses every visible focusable in the active stop and reports any that end up off screen,
# under the header or the waypoints, or covered by something else.
CHECK_STOP_FOCUS = """(i) => {
  const stop = document.querySelector(`main section[data-stop="${i}"]`);
  const header = document.querySelector('header').getBoundingClientRect();
  const nav = document.querySelector('nav').getBoundingClientRect();
  const problems = [];
  const targets = [...stop.querySelectorAll('a[href], button, [tabindex]')]
    .filter((el) => el.getClientRects().length && el.getAttribute('role') !== 'slider');
  for (const el of targets) {
    el.focus();
    const name = `${el.tagName} ${el.textContent.trim().slice(0, 30)}`;
    if (document.activeElement !== el) { problems.push(`${name}: not focusable`); continue; }
    const r = el.getBoundingClientRect();
    if (r.top < header.bottom - 0.5 || r.bottom > nav.top + 0.5 || r.left < 0 || r.right > innerWidth + 0.5) {
      problems.push(`${name}: ${Math.round(r.top)}..${Math.round(r.bottom)} outside ${Math.round(header.bottom)}..${Math.round(nav.top)}`);
      continue;
    }
    const hit = document.elementFromPoint(r.left + Math.min(r.width / 2, 20), r.top + r.height / 2);
    if (!hit || !el.contains(hit)) problems.push(`${name}: covered by ${hit && hit.tagName}`);
  }
  return { checked: targets.length, problems };
}"""

# Measure text boxes after scrollport clipping, before the fixed chrome can cover them.
CHECK_CHROME_OVERLAP = """(end) => {
  const stop = document.querySelector('main section:not([inert])');
  stop.scrollTop = end ? stop.scrollHeight : 0;
  const chrome = [...document.querySelectorAll('header, nav')];
  const overlaps = [];
  for (const el of document.querySelectorAll('[data-home] *')) {
    if (el.closest('header, nav') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const label = [...el.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent.trim()).join(' ').trim();
    if (!label) continue;
    const box = el.getBoundingClientRect();
    if (box.right <= 0 || box.left >= innerWidth) continue;
    let top = Math.max(0, box.top);
    let bottom = Math.min(innerHeight, box.bottom);
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      if (getComputedStyle(parent).overflowY === 'visible') continue;
      const edge = parent.getBoundingClientRect().top + parent.clientTop;
      top = Math.max(top, edge);
      bottom = Math.min(bottom, edge + parent.clientHeight);
    }
    if (top >= bottom) continue;
    for (const bar of chrome) {
      const edge = bar.getBoundingClientRect();
      if (top < edge.bottom && bottom > edge.top) overlaps.push(`${label} overlaps ${bar.localName}`);
    }
  }
  return overlaps;
}"""


class RidgeFixesTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        port = test_port()
        cls.base_url = f"http://127.0.0.1:{port}"
        server = subprocess.Popen(
            ["npm", "run", "preview", "--", "--host", "127.0.0.1", "--port", str(port)],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        cls.addClassCleanup(server.stdout.close)
        cls.addClassCleanup(cls.stop_preview, server)
        wait_for_preview(server, cls.base_url)
        playwright = sync_playwright().start()
        cls.addClassCleanup(playwright.stop)
        cls.browser = playwright.chromium.launch()
        cls.addClassCleanup(cls.browser.close)

    @staticmethod
    def stop_preview(server: subprocess.Popen) -> None:
        if server.poll() is None:
            os.killpg(server.pid, signal.SIGTERM)
            try:
                server.wait(timeout=10)
            except subprocess.TimeoutExpired:
                os.killpg(server.pid, signal.SIGKILL)
                server.wait(timeout=10)

    def new_page(self, **options) -> Page:
        page = self.browser.new_page(**options)
        self.addCleanup(page.close)
        stub_github_api(page)
        return page

    def goto_home(self, page: Page, fragment: str = "") -> None:
        response = page.goto(f"{self.base_url}/{fragment}")
        self.assertEqual(response.status, 200)
        expect(page.locator("[data-home][data-ready]")).to_have_count(1)
        expect(page.locator("main section[inert]")).to_have_count(3)

    @staticmethod
    def stop(page: Page, index: int):
        return page.locator(f'main section[data-stop="{index}"]')

    def walk(self, page: Page, index: int) -> None:
        page.keyboard.press(str(index + 1))
        expect(page.locator(f'main section[data-stop="{index}"]:not([inert])')).to_have_count(1)
        expect(page.locator("main section:not([inert])")).to_have_count(1)

    @staticmethod
    def point_on_graph(page: Page) -> dict:
        """A viewport point where the week explorer (the range itself) is the topmost element."""
        point = page.evaluate("""() => {
          for (let fy = 0.92; fy > 0.45; fy -= 0.01) for (let fx = 0.3; fx < 0.9; fx += 0.05) {
            const x = innerWidth * fx, y = innerHeight * fy;
            if (document.elementFromPoint(x, y)?.hasAttribute('data-graph')) return { x, y };
          }
          return null;
        }""")
        assert point, "no part of the range is uncovered"
        return point

    # 1. Short viewports scroll the active stop and keep focused content clear of the chrome.
    def test_short_viewports_reach_every_control_in_every_stop(self) -> None:
        for width, height in SHORT_VIEWPORTS:
            page = self.new_page(viewport={"width": width, "height": height}, is_mobile=True, has_touch=True, reduced_motion="reduce")
            self.goto_home(page)
            for index in range(4):
                with self.subTest(viewport=f"{width}x{height}", stop=index):
                    self.walk(page, index)
                    result = page.evaluate(CHECK_STOP_FOCUS, index)
                    self.assertGreater(result["checked"], 0)
                    self.assertEqual(result["problems"], [])
                    # The stop's last link or control can be scrolled fully above the waypoints.
                    clear = page.evaluate("""(i) => {
                      const stop = document.querySelector(`main section[data-stop="${i}"]`);
                      stop.scrollTop = stop.scrollHeight;
                      const last = [...stop.querySelectorAll('a[href], button, [tabindex="0"]')].filter((el) => el.getClientRects().length).at(-1);
                      return last.getBoundingClientRect().bottom <= document.querySelector('nav').getBoundingClientRect().top + 0.5;
                    }""", index)
                    self.assertTrue(clear)

    def test_short_viewport_chrome_clears_text_at_rest_and_scroll_end(self) -> None:
        for width, height in SHORT_VIEWPORTS:
            for scheme in ("dark", "light"):
                page = self.new_page(viewport={"width": width, "height": height}, is_mobile=True, has_touch=True,
                                     color_scheme=scheme, reduced_motion="reduce")
                self.goto_home(page)
                page.evaluate("() => document.fonts.ready")
                for index in range(4):
                    self.walk(page, index)
                    for end in (False, True):
                        with self.subTest(viewport=f"{width}x{height}", scheme=scheme, stop=index, end=end):
                            self.assertEqual(page.evaluate(CHECK_CHROME_OVERLAP, end), [])

    def test_wheel_scrolls_a_tall_stop_instead_of_walking(self) -> None:
        page = self.new_page(viewport={"width": 844, "height": 390}, reduced_motion="reduce")
        self.goto_home(page)
        self.walk(page, 3)
        hash_before = page.evaluate("location.hash")
        page.mouse.move(422, 200)
        page.mouse.wheel(0, 240)
        page.wait_for_function("() => document.querySelector('main section[data-stop=\"3\"]').scrollTop > 0")
        self.assertEqual(page.evaluate("location.hash"), hash_before)
        expect(page.locator('main section[data-stop="3"]:not([inert])')).to_have_count(1)

    # 2. The header home link hands focus to the first stop's heading.
    def test_home_link_moves_focus_to_the_first_heading(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        self.goto_home(page)
        self.walk(page, 3)
        mark = page.locator("header a[href]")
        mark.focus()
        page.keyboard.press("Enter")
        expect(self.stop(page, 0).get_by_role("heading")).to_be_focused()
        expect(mark).not_to_be_focused()

    # 3. A direct jump leaves the stops it passes inert.
    def test_direct_jump_keeps_passed_stops_inert(self) -> None:
        page = self.new_page(reduced_motion="no-preference")
        self.goto_home(page)
        page.evaluate("""() => {
          window.liveStops = [];
          new MutationObserver((records) => {
            for (const r of records) if (!r.target.inert) window.liveStops.push(r.target.dataset.stop);
          }).observe(document.querySelector('main'), { subtree: true, attributes: true, attributeFilter: ['inert'] });
        }""")
        page.keyboard.press("4")
        expect(page.locator('main section[data-stop="3"]:not([inert])')).to_have_count(1)
        self.assertEqual(page.evaluate("window.liveStops"), ["3"])

    # 5. Weekly values have a text equivalent, a keyboard control and tap support.
    # Expectations come from the snapshot, so any busiest week (first, last or between) and any count work.
    def test_biggest_week_is_text_and_weeks_step_by_keyboard(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        self.goto_home(page)
        self.walk(page, 1)
        ridge = self.stop(page, 1)
        peak = WEEKS.index(max(WEEKS))
        biggest = re.search(r"Biggest week: ([\d,]+), week of ([^.]+)\.", ridge.inner_text())
        self.assertIsNotNone(biggest)
        self.assertEqual(biggest[1], f"{WEEKS[peak]:,}")
        label = biggest[2]
        slider = ridge.get_by_role("slider", name="Weekly contributions")
        hash_before = page.evaluate("location.hash")
        slider.focus()
        expect(slider).to_have_attribute("aria-valuenow", str(peak + 1))
        expect(slider).to_have_attribute("aria-valuemax", str(len(WEEKS)))
        expect(slider).to_have_attribute("aria-valuetext", f"Week of {label}: {contributions(WEEKS[peak])}")
        tip = page.locator("[data-tip]")
        expect(tip).to_have_css("opacity", "1")
        expect(tip).to_contain_text(f"Week of {label}")

        # Step away from the peak in whichever direction has a week.
        key, step = ("ArrowLeft", -1) if peak > 0 else ("ArrowRight", 1)
        page.keyboard.press(key)
        expect(slider).to_have_attribute("aria-valuenow", str(peak + step + 1))
        text = slider.get_attribute("aria-valuetext")
        week, count = text.split(": ")
        self.assertEqual(count, contributions(WEEKS[peak + step]))
        expect(tip).to_contain_text(week)
        expect(tip).to_contain_text(count)
        page.keyboard.press("End")
        expect(slider).to_have_attribute("aria-valuenow", str(len(WEEKS)))
        page.keyboard.press("Home")
        expect(slider).to_have_attribute("aria-valuenow", "1")
        expect(slider).to_have_attribute("aria-valuetext", re.compile(f": {re.escape(contributions(WEEKS[0]))}$"))
        # The arrows stepped weeks, not stops.
        self.assertEqual(page.evaluate("location.hash"), hash_before)
        expect(page.locator('main section[data-stop="1"]:not([inert])')).to_have_count(1)

    def test_tapping_the_range_names_its_week(self) -> None:
        page = self.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, reduced_motion="reduce")
        self.goto_home(page)
        self.walk(page, 1)
        tip = page.locator("[data-tip]")
        expect(tip).to_have_css("opacity", "0")
        point = self.point_on_graph(page)
        page.touchscreen.tap(point["x"], point["y"])
        expect(tip).to_have_css("opacity", "1")
        slider = self.stop(page, 1).get_by_role("slider", name="Weekly contributions")
        week, count = slider.get_attribute("aria-valuetext").split(": ")
        expect(tip).to_contain_text(week)
        expect(tip).to_contain_text(count)

    # 6. Without the script, the prerendered page is a readable static layout.
    def test_failed_script_leaves_a_static_readable_page(self) -> None:
        page = self.new_page()
        page.route(re.compile(r".*\.js(\?.*)?$"), lambda route: route.abort())
        response = page.goto(f"{self.base_url}/#camp")
        self.assertEqual(response.status, 200)
        expect(page.locator("[data-home]:not([data-ready])")).to_have_count(1)
        sections = page.locator("main section")
        expect(sections).to_have_count(4)
        for index in range(4):
            with self.subTest(stop=index):
                section = self.stop(page, index)
                self.assertEqual(section.evaluate("(el) => [getComputedStyle(el).opacity, getComputedStyle(el).position]"), ["1", "static"])
                heading = section.get_by_role("heading")
                heading.scroll_into_view_if_needed()
                expect(heading).to_be_in_viewport()
        expect(page.locator("nav [aria-current]")).to_have_count(0)
        expect(page.locator("[aria-expanded]")).to_have_count(0)
        contact = self.stop(page, 3).get_by_role("link").last
        contact.scroll_into_view_if_needed()
        expect(contact).to_be_in_viewport()

    def test_no_javascript_shows_repo_details_as_plain_content(self) -> None:
        page = self.new_page(java_script_enabled=False)
        response = page.goto(f"{self.base_url}/")
        self.assertEqual(response.status, 200)
        self.assertNotIn("Invalid Date", Path("out/index.html").read_text(encoding="utf-8"))
        self.assertNotIn("Invalid Date", page.locator("body").inner_text())
        repos = self.stop(page, 2).locator("li")
        count = repos.count()
        self.assertGreater(count, 0)
        expect(repos.locator("time")).to_have_count(count)
        expect(page.locator("[aria-expanded]")).to_have_count(0)
        expect(page.get_by_role("link", name="View on GitHub")).to_have_count(count)
        for index in range(count):
            expect(page.get_by_role("link", name="View on GitHub").nth(index)).to_be_visible()

    def test_mounted_page_turns_repos_into_disclosures(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        self.goto_home(page)
        repos = self.stop(page, 2).locator("li")
        expect(self.stop(page, 2).locator('button[aria-expanded="false"]')).to_have_count(repos.count())
        expect(page.get_by_role("link", name="View on GitHub")).to_have_count(0)
        expect(repos.first.locator("time")).to_have_text(re.compile(r"^(today|yesterday|\d+ days ago|\d{1,2} [A-Za-z]+)$"))

    # 7. Prerendered markup is inserted literally, `$` patterns included.
    def test_prerender_slots_keep_dollar_patterns_literal(self) -> None:
        payload = "$$ $& $' $` $1 $<x>"
        entry = (Path(__file__).resolve().parents[2] / ".prerender" / "entry-server.js").as_uri()
        script = (
            f"import {{ fillSlot }} from {entry!r};"
            f"process.stdout.write(fillSlot('<p><!--s--></p>', '<!--s-->', {payload!r}));"
        )
        result = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True, check=True)
        self.assertEqual(result.stdout, f"<p>{payload}</p>")

    # 9. The week tooltip clears once the camera leaves the stop.
    def test_week_tooltip_clears_when_leaving_by_keyboard(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        self.goto_home(page)
        self.walk(page, 1)
        point = self.point_on_graph(page)
        page.mouse.move(point["x"], point["y"])
        tip = page.locator("[data-tip]")
        expect(tip).to_have_css("opacity", "1")
        self.walk(page, 2)
        expect(tip).to_have_css("opacity", "0")

    # 10. Modified waypoint clicks keep native link behaviour.
    def test_modified_waypoint_clicks_are_left_to_the_browser(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        self.goto_home(page)
        page.evaluate("""() => {
          window.waypointClicks = [];
          window.addEventListener('click', (e) => {
            if (!e.target.closest('nav a')) return;
            window.waypointClicks.push(e.defaultPrevented);
            e.preventDefault(); // Keep the test in this tab.
          });
        }""")
        waypoint = page.locator("nav a").nth(2)
        for modifier in ("Shift", "ControlOrMeta"):
            waypoint.click(modifiers=[modifier])
        page.wait_for_function("() => window.waypointClicks.length === 2")
        self.assertEqual(page.evaluate("window.waypointClicks"), [False, False])
        expect(page.locator('main section[data-stop="0"]:not([inert])')).to_have_count(1)
        waypoint.click()
        page.wait_for_function("() => window.waypointClicks.length === 3")
        self.assertEqual(page.evaluate("window.waypointClicks"), [False, False, True])
        expect(page.locator('main section[data-stop="2"]:not([inert])')).to_have_count(1)


    # Live repo list (GitHub REST, refreshed after mount). Routes registered here override the default stub.

    def console_errors(self, page: Page) -> list:
        """Page errors and console errors, minus Chromium's own network log line for a non-2xx GitHub answer:
        the browser writes that for every failed fetch and page code cannot suppress it."""
        errors = []

        def on_console(message) -> None:
            browser_network_log = (
                message.text.startswith("Failed to load resource: the server responded with a status of")
                and message.location.get("url", "").startswith("https://api.github.com/")
            )
            if message.type == "error" and not browser_network_log:
                errors.append(message.text)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("console", on_console)
        return errors

    def repo_names(self, page: Page) -> list:
        return page.locator("[data-repo]").evaluate_all("rows => rows.map((row) => row.dataset.repo)")

    def test_live_repos_replace_the_snapshot_in_projects_and_the_palette(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        errors = self.console_errors(page)
        fresh = {
            "name": "fresh-repo", "description": "<img src=x onerror=alert(1)> new", "language": "Zig",
            "pushedAt": "2099-01-01T00:00:00Z", "url": "https://github.com/luinbytes/fresh-repo",
        }
        page.route(GITHUB_API, lambda route: fulfill_github(route, [fresh, *SNAPSHOT["repos"]]))
        self.goto_home(page, "#projects")
        expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "live")
        names = [fresh["name"]] + [repo["name"] for repo in SNAPSHOT["repos"][:13]]
        self.assertEqual(self.repo_names(page), names)
        # GitHub strings render as text, never markup.
        expect(page.get_by_text(fresh["description"], exact=True)).to_be_visible()
        expect(page.locator("[data-repos] img")).to_have_count(0)

        page.keyboard.press("/")
        palette = page.get_by_role("dialog", name="Go anywhere")
        search = palette.get_by_role("combobox")
        search.press_sequentially("fresh-repo")
        expect(palette.get_by_role("option", selected=True).locator("b")).to_have_text("fresh-repo")
        # The repo the live list dropped is no longer a result, even searched by its own name.
        dropped = SNAPSHOT["repos"][13]["name"]
        search.fill(dropped)
        expect(palette.get_by_role("status")).to_have_text(re.compile(re.escape(dropped)))
        expect(palette.get_by_role("option").locator("b").filter(
            has_text=re.compile(rf"^{re.escape(dropped)}$"))).to_have_count(0)
        self.assertEqual(errors, [])

    def test_live_repos_keep_the_open_repo_and_focus(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        pending = []
        page.route(GITHUB_API, lambda route: pending.append(route))
        with page.expect_request(GITHUB_API):
            self.goto_home(page, "#projects")
        moved = SNAPSHOT["repos"][5]
        button = page.locator(f'[data-repo="{moved["name"]}"] button')
        button.click()
        expect(button).to_have_attribute("aria-expanded", "true")
        button.focus()
        # The open repo gets the newest push, so the swap moves its row to the top.
        live = [{**moved, "pushedAt": "2099-01-01T00:00:00Z"}, *SNAPSHOT["repos"][:5], *SNAPSHOT["repos"][6:]]
        self.assertEqual(len(pending), 1)
        fulfill_github(pending[0], live)
        expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "live")
        self.assertEqual(self.repo_names(page)[0], moved["name"])
        expect(button).to_have_attribute("aria-expanded", "true")
        expect(button).to_be_focused()

    def hold_github(self, page: Page, fragment: str) -> list:
        """Loads the page with GitHub's answer held back; returns the held route."""
        pending = []
        page.route(GITHUB_API, lambda route: pending.append(route))
        with page.expect_request(GITHUB_API):
            self.goto_home(page, fragment)
        self.assertEqual(len(pending), 1)
        return pending

    def test_live_repos_keep_the_palette_selection_on_the_same_repo(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        pending = self.hold_github(page, "")
        page.keyboard.press("/")
        palette = page.get_by_role("dialog", name="Go anywhere")
        expect(palette.get_by_role("combobox")).to_be_focused()
        selected = palette.get_by_role("option", selected=True).locator("b")
        target = SNAPSHOT["repos"][2]["name"]
        for _ in range(6):  # Past the four sections to the third project.
            page.keyboard.press("ArrowDown")
        expect(selected).to_have_text(target)
        fresh = {**SNAPSHOT["repos"][0], "name": "fresh-repo", "url": "https://github.com/luinbytes/fresh-repo",
                 "pushedAt": "2099-01-01T00:00:00Z"}
        fulfill_github(pending[0], [fresh, *SNAPSHOT["repos"][:13]])
        # The new repo shifts every project down a row while the palette is open.
        expect(palette.get_by_role("option").locator("b").filter(has_text="fresh-repo")).to_have_count(1)
        expect(selected).to_have_text(target)
        page.keyboard.press("Enter")
        expect(palette).to_have_count(0)
        expect(page.locator(f'[data-repo="{target}"]')).to_have_attribute("data-open", "true")
        expect(page.locator('[data-repo][data-open="true"]')).to_have_count(1)

    def test_live_repos_scroll_a_focused_row_moved_to_the_end_into_the_list(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        pending = self.hold_github(page, "#projects")
        moved = SNAPSHOT["repos"][0]
        button = page.locator(f'[data-repo="{moved["name"]}"] button')
        button.click()
        expect(button).to_have_attribute("aria-expanded", "true")
        expect(button).to_be_focused()
        # Its push becomes the oldest, so the swap moves the row from first to last.
        fulfill_github(pending[0], [*SNAPSHOT["repos"][1:], {**moved, "pushedAt": "2000-01-01T00:00:00Z"}])
        expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "live")
        self.assertEqual(self.repo_names(page)[-1], moved["name"])
        expect(button).to_be_focused()
        expect(button).to_have_attribute("aria-expanded", "true")
        place = button.evaluate("""(button) => {
          const list = button.closest('[data-scroll]');
          const box = button.getBoundingClientRect();
          const top = list.getBoundingClientRect().top + list.clientTop;
          return {
            inside: box.top >= top - 0.5 && box.bottom <= top + list.clientHeight + 0.5,
            listScroll: list.scrollTop,
            stopScroll: button.closest('section').scrollTop,
            pageScroll: document.scrollingElement.scrollTop,
          };
        }""")
        # React keeps focus on the moved row but resets the list's scroll to 0, leaving the row below its fold.
        self.assertTrue(place["inside"], place)
        self.assertGreater(place["listScroll"], 0, place)
        self.assertEqual((place["stopScroll"], place["pageScroll"]), (0, 0), place)

    def test_live_repos_move_focus_to_the_heading_when_the_focused_repo_leaves(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        pending = self.hold_github(page, "#projects")
        gone = SNAPSHOT["repos"][13]
        button = page.locator(f'[data-repo="{gone["name"]}"] button')
        button.click()
        expect(button).to_be_focused()
        fulfill_github(pending[0], SNAPSHOT["repos"][:13])
        expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "live")
        expect(page.locator(f'[data-repo="{gone["name"]}"]')).to_have_count(0)
        heading = self.stop(page, 2).locator("h2")
        expect(heading).to_be_focused()
        expect(heading).to_be_in_viewport()

    def test_rate_limit_cooldown_skips_the_request_on_reload(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        requests = []
        def answer(route) -> None:
            requests.append(route.request.url)
            fulfill_github(route, status=429, body="", headers={"Retry-After": "120"})
        page.route(GITHUB_API, answer)
        self.goto_home(page, "#projects")
        expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "fallback")
        wait = page.evaluate("JSON.parse(sessionStorage.getItem('luinbytes:live-repos:cooldown:v1')) - Date.now()")
        self.assertTrue(100_000 < wait <= 120_000, wait)
        page.reload()
        expect(page.locator("[data-home][data-ready]")).to_have_count(1)
        # Fallback is decided after the cooldown check, so by now the reload has chosen not to ask.
        expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "fallback")
        self.assertEqual(len(requests), 1)
        self.assertEqual(self.repo_names(page), [repo["name"] for repo in SNAPSHOT["repos"]])

    def test_rate_limited_live_repos_keep_the_snapshot_quietly(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        errors = self.console_errors(page)
        page.route(GITHUB_API, lambda route: fulfill_github(
            route, status=403, body='{"message":"API rate limit exceeded"}',
            headers={"X-RateLimit-Remaining": "0"},
        ))
        self.goto_home(page, "#projects")
        expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "fallback")
        self.assertEqual(self.repo_names(page), [repo["name"] for repo in SNAPSHOT["repos"]])
        self.assertEqual(errors, [])

    def test_slow_live_repos_time_out_to_the_snapshot(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        errors = self.console_errors(page)
        pending = []
        page.route(GITHUB_API, lambda route: pending.append(route))  # Never answered: the client's 5 s abort ends it.
        self.goto_home(page, "#projects")
        expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "fallback", timeout=10_000)
        self.assertEqual(len(pending), 1)
        self.assertEqual(self.repo_names(page), [repo["name"] for repo in SNAPSHOT["repos"]])
        self.assertEqual(errors, [])
        page.unroute_all(behavior="ignoreErrors")  # Release the request the client already gave up on.

    def test_cached_live_repos_skip_the_request_on_reload(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        requests = []
        def answer(route) -> None:
            requests.append(route.request.url)
            fulfill_github(route, headers={"ETag": 'W/"snapshot"'})
        page.route(GITHUB_API, answer)
        self.goto_home(page, "#projects")
        expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "live")
        page.reload()
        expect(page.locator("[data-home][data-ready]")).to_have_count(1)
        expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "live")
        self.assertEqual(requests, [
            "https://api.github.com/users/luinbytes/repos?type=owner&sort=pushed&direction=desc&per_page=100",
        ])
        cached = page.evaluate("JSON.parse(sessionStorage.getItem('luinbytes:live-repos:v1'))")
        self.assertEqual(cached["etag"], 'W/"snapshot"')

    def test_prerendered_projects_list_is_the_snapshot(self) -> None:
        page = self.new_page()
        html = page.request.get(f"{self.base_url}/").text()
        self.assertIn('data-repos="snapshot"', html)
        self.assertEqual(re.findall(r'data-repo="([^"]+)"', html), [repo["name"] for repo in SNAPSHOT["repos"]])


    # F8 1. Going Home hides the header mark; focus on it moves to Home's heading without scrolling.
    def test_going_home_moves_focus_off_the_hidden_mark(self) -> None:
        for motion in ("reduce", "no-preference"):
            for how in ("1 key", "history back"):
                with self.subTest(motion=motion, how=how):
                    page = self.new_page(reduced_motion=motion)
                    self.goto_home(page)
                    self.walk(page, 3)
                    mark = page.locator("header a[href]")
                    mark.focus()
                    expect(mark).to_be_focused()
                    if how == "1 key":
                        page.keyboard.press("1")
                    else:
                        page.go_back()
                    expect(self.stop(page, 0).get_by_role("heading")).to_be_focused()
                    expect(mark).to_have_attribute("aria-hidden", "true")
                    self.assertEqual(page.evaluate("""() => [scrollX, scrollY,
                      ...[...document.querySelectorAll('[data-home], main section')].map((el) => el.scrollTop)]"""), [0] * 7)

    # F8 2. Old fragment links land on their stop in the static page, and the mounted page drops the anchors.
    def test_legacy_fragments_land_on_their_stop_without_javascript(self) -> None:
        for index, legacy in enumerate(LEGACY_HASHES):
            with self.subTest(fragment=legacy):
                page = self.new_page(java_script_enabled=False)
                response = page.goto(f"{self.base_url}/{legacy}")
                self.assertEqual(response.status, 200)
                expect(self.stop(page, index).get_by_role("heading")).to_be_in_viewport()
                if index:
                    self.assertGreater(page.evaluate("scrollY"), 0)
                    expect(self.stop(page, index - 1).get_by_role("heading")).not_to_be_in_viewport()
        page = self.new_page(reduced_motion="reduce")
        self.goto_home(page)
        for legacy in LEGACY_HASHES:
            expect(page.locator(legacy)).to_have_count(0)

    # F8 3. Before mount the page claims only what a plain scrolling page does.
    def test_static_page_labels_and_copy_match_a_plain_page(self) -> None:
        page = self.new_page(java_script_enabled=False)
        page.goto(f"{self.base_url}/")
        mark = page.locator("header a[href]")
        expect(mark).not_to_have_attribute("aria-hidden", "true")
        expect(mark).not_to_have_attribute("tabindex", "-1")
        page.keyboard.press("Tab")
        expect(page.get_by_role("link", name="Skip to content")).to_be_focused()
        page.keyboard.press("Tab")
        expect(mark).to_be_focused()
        expect(page.get_by_role("slider")).to_have_count(0)
        expect(page.locator("[aria-current], [aria-keyshortcuts], [aria-expanded]")).to_have_count(0)
        text = page.locator("body").inner_text()
        for copy in WORKSPACE_COPY:
            with self.subTest(static=copy):
                self.assertNotIn(copy, text)
        self.assertIn("The last 12 months", text)

        page = self.new_page(reduced_motion="reduce")
        self.goto_home(page)
        mark = page.locator("header a[href]")
        expect(mark).to_have_attribute("aria-hidden", "true")
        expect(mark).to_have_attribute("tabindex", "-1")
        expect(page.get_by_role("slider", name="Weekly contributions")).to_have_count(1)
        for copy in WORKSPACE_COPY:
            with self.subTest(mounted=copy):
                expect(page.locator("main").get_by_text(copy)).to_have_count(1)

    # F8 4. A touch-first device with a trackpad or mouse attached still gets keyboard hints.
    def test_hybrid_touch_device_with_a_fine_pointer_shows_key_hints(self) -> None:
        page = self.new_page(viewport={"width": 1280, "height": 800}, has_touch=True,
                             user_agent=MAC_USER_AGENT, reduced_motion="reduce")
        # Chromium cannot emulate a second pointer, so any-hover/any-pointer queries answer as a touch laptop would:
        # it has both kinds, so every any-* value matches. Primary pointer queries stay emulated touch.
        page.add_init_script("""(() => {
          const real = window.matchMedia.bind(window);
          const anyOnly = /^\\s*\\(any-(hover|pointer): [a-z]+\\)(\\s*,\\s*\\(any-(hover|pointer): [a-z]+\\))*\\s*$/;
          window.matchMedia = (query) => {
            const list = real(query);
            if (anyOnly.test(query)) Object.defineProperty(list, 'matches', { value: true });
            return list;
          };
        })()""")
        self.goto_home(page)
        self.assertTrue(page.evaluate("matchMedia('(hover: none) and (pointer: coarse)').matches"))
        expect(page.get_by_role("button", name="Search", exact=True)).to_have_text("⌘K")
        expect(page.get_by_role("button", name=re.compile("Search projects")).locator("kbd")).to_have_text("⌘K")


if __name__ == "__main__":
    unittest.main()
