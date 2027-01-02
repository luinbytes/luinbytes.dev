import datetime
import http.client
import json
import os
import re
import select
import signal
import socket
import subprocess
import tempfile
import time
import unittest
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import Page, expect, sync_playwright


STOPS = ("Home", "Activity", "Projects", "Contact")
SEARCH_LABEL = "Search projects, sections and months"
PALETTE_CHUNK = re.compile(r"/assets/command-palette-dialog-[^/]+\.js$")
MAC_USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/149.0.0.0 Safari/537.36"
WINDOWS_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/149.0.0.0 Safari/537.36"
EMAIL = "0x6c75@gmail.com"
CONTACTS = {
    "github.com/luinbytes": "https://github.com/luinbytes",
    "Book a call": "https://cal.com/luinbytes",
    "Buy me a coffee": "https://buymeacoffee.com/luinbytes",
    "x.com/x6c75": "https://x.com/x6c75",
}


GITHUB_API = "https://api.github.com/**"
SNAPSHOT = json.loads((Path(__file__).resolve().parents[2] / "data" / "github.json").read_text(encoding="utf-8"))


def fulfill_github(route, repos=None, status=200, headers=None, body=None) -> None:
    """Answer a GitHub REST request with `repos` (snapshot-shaped dicts) as the API would return them."""
    if body is None:
        body = json.dumps([{
            "name": repo["name"], "private": False, "description": repo["description"],
            "language": repo["language"], "pushed_at": repo["pushedAt"], "html_url": repo["url"],
        } for repo in (SNAPSHOT["repos"] if repos is None else repos)])
    route.fulfill(status=status, content_type="application/json", body=body, headers={
        "Access-Control-Allow-Origin": "*",
        # GitHub exposes these to page scripts; the client reads them for its ETag and rate-limit cooldown.
        "Access-Control-Expose-Headers": "ETag, Retry-After, X-RateLimit-Reset",
        **(headers or {}),
    })


def stub_github_api(page: Page) -> None:
    """Browser tests never reach the real GitHub API: by default it answers with the committed snapshot."""
    page.route(GITHUB_API, lambda route: fulfill_github(route))


def pin_sky(page: Page, scheme: str) -> None:
    """Holds the clock where the sky is exactly Dusk or Dawn; timers and animation still run."""
    page.clock.set_fixed_time(datetime.datetime.combine(
        datetime.date.today(), datetime.time(18, 30) if scheme == "dark" else datetime.time(6, 15)))


def test_port() -> int:
    configured_port = os.environ.get("E2E_PORT")
    if configured_port:
        return int(configured_port)
    with socket.socket() as available_port:
        available_port.bind(("127.0.0.1", 0))
        return available_port.getsockname()[1]


def wait_for_preview(server: subprocess.Popen, base_url: str) -> None:
    ready = f"Ready at {base_url}".encode()
    output = b""
    deadline = time.monotonic() + 15
    while ready not in output:
        remaining = max(0, deadline - time.monotonic())
        if not select.select([server.stdout], [], [], remaining)[0]:
            break
        chunk = os.read(server.stdout.fileno(), 4096)
        if not chunk:
            break
        output += chunk
    if ready not in output:
        raise RuntimeError(f"Preview did not start at {base_url}:\n{output.decode(errors='replace')}")


class GeneratedArtifactTests(unittest.TestCase):
    def test_global_styles_load_first_without_luin_sans_preload(self) -> None:
        for name in ("index", "privacy", "moonjump", "404"):
            with self.subTest(page=name):
                html = Path(f"out/{name}.html").read_text()
                styles = re.findall(r'<link rel="stylesheet"[^>]+href="([^"]+)"', html)
                self.assertRegex(styles[0], r"^/assets/globals-[^/]+\.css$")
                self.assertNotRegex(html, r'<link rel="preload"[^>]+luin-sans-[^"]+\.woff2')

    def test_prerender_omits_keyboard_hints(self) -> None:
        html = Path("out/index.html").read_text()
        for hint in ("⌘", "Ctrl K", "aria-keyshortcuts", "or → for the next section"):
            with self.subTest(hint=hint):
                self.assertNotIn(hint, html)

    def test_exported_internal_links_resolve(self) -> None:
        class Links(HTMLParser):
            def __init__(self):
                super().__init__()
                self.hrefs = []
                self.ids = set()

            def handle_starttag(self, tag, attrs):
                attrs = dict(attrs)
                if attrs.get("id"):
                    self.ids.add(attrs["id"])
                if tag == "a" and attrs.get("href"):
                    self.hrefs.append(attrs["href"])

        root = Path("out")
        documents = {}
        for path in root.glob("*.html"):
            document = Links()
            document.feed(path.read_text())
            documents[path] = document

        for source, document in documents.items():
            for href in document.hrefs:
                url = urlparse(href)
                if url.scheme or url.netloc:
                    continue
                target = root / (url.path.lstrip("/") or source.name)
                if url.path == "/":
                    target = root / "index.html"
                elif url.path and not target.suffix:
                    target = target.with_suffix(".html")
                with self.subTest(source=source, href=href):
                    self.assertTrue(target.is_file())
                    if url.fragment:
                        self.assertIn(url.fragment, documents[target].ids)

    def test_sitemap_lists_only_indexable_pages(self) -> None:
        root = ET.parse("out/sitemap.xml").getroot()
        namespace = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        self.assertEqual(
            [location.text for location in root.findall("s:url/s:loc", namespace)],
            ["https://luinbytes.dev", "https://luinbytes.dev/moonjump"],
        )
        self.assertEqual(root.findall(".//s:lastmod", namespace), [])


class ProductionTests(unittest.TestCase):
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
        pin_sky(page, options.get("color_scheme", "light"))
        return page

    def goto_home(self, page: Page, fragment: str = "") -> None:
        response = page.goto(f"{self.base_url}/{fragment}")
        self.assertEqual(response.status, 200)
        # Canvas sizing and inert stops are set on mount, after the HTML arrives.
        expect(page.locator("canvas[width][height]")).to_have_count(1)
        expect(page.locator("main section[inert]")).to_have_count(3)

    def assert_stop(self, page: Page, name: str, *, fragment: str | None = None) -> None:
        stop = page.get_by_role("region", name=name, exact=True)
        waypoint = page.get_by_role("navigation", name="Sections").get_by_role("link", name=name, exact=True)
        expect(stop.get_by_role("heading")).to_be_visible()
        expect(stop).not_to_have_attribute("inert", "")
        expect(waypoint).to_have_attribute("aria-current", "step")
        expected_fragment = f"#{name.lower()}" if fragment is None else fragment
        expect(page).to_have_url(f"{self.base_url}/{expected_fragment}")
        expect(page.locator("main section:not([inert])")).to_have_count(1)

    def test_home_loads_without_console_errors_or_csp_violations(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        console_errors = []
        page.on("pageerror", lambda error: console_errors.append(str(error)))
        page.on("console", lambda message: console_errors.append(message.text) if message.type == "error" else None)
        page.add_init_script("""
            window.cspViolations = [];
            document.addEventListener('securitypolicyviolation', event => {
                window.cspViolations.push(event.effectiveDirective);
            });
        """)
        self.goto_home(page)
        expect(page.get_by_role("heading", name="Lu", exact=True)).to_be_visible()
        self.assertTrue(page.evaluate("""async () => {
            await document.fonts.ready;
            return [...document.fonts].some(font =>
                font.family === 'Luin Sans' && font.status === 'loaded');
        }"""))
        # Walk every stop and the palette after the live repo swap, so runtime styling runs under the policy.
        expect(page.locator("[data-repos='live']")).to_have_count(1)
        for stop in ("Activity", "Projects", "Contact", "Home"):
            page.evaluate("stop => { location.hash = stop; }", stop.lower())
            self.assert_stop(page, stop)
        page.keyboard.press("Control+k")
        palette = page.get_by_role("dialog", name="Go anywhere")
        expect(palette).to_be_visible()
        page.keyboard.press("Escape")
        expect(palette).to_be_hidden()
        self.assertEqual(page.evaluate("window.cspViolations"), [])
        self.assertEqual(console_errors, [])

    def test_keyboard_reaches_each_stop(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        self.goto_home(page)
        for key, name in (
            ("ArrowRight", "Activity"), ("]", "Projects"), ("4", "Contact"),
            ("[", "Projects"), ("ArrowLeft", "Activity"), ("1", "Home"),
            ("2", "Activity"), ("3", "Projects"),
        ):
            with self.subTest(key=key, stop=name):
                page.keyboard.press(key)
                self.assert_stop(page, name)

    def test_waypoints_reach_each_stop_and_restore_history(self) -> None:
        page = self.new_page()
        self.goto_home(page)
        self.assert_stop(page, "Home", fragment="")
        navigations = []
        page.on("request", lambda request: navigations.append(request.url) if request.is_navigation_request() else None)
        waypoints = page.get_by_role("navigation", name="Sections")
        stops = ("Projects", "Activity", "Contact", "Home")
        for name in stops:
            with self.subTest(waypoint=name):
                link = waypoints.get_by_role("link", name=name, exact=True)
                expect(link).to_have_attribute("href", f"#{name.lower()}")
                link.click()
                self.assert_stop(page, name)
        for name in reversed(stops[:-1]):
            page.go_back()
            self.assert_stop(page, name)
        page.go_back()
        self.assert_stop(page, "Home", fragment="")
        for name in stops:
            page.go_forward()
            self.assert_stop(page, name)
        self.assertEqual(navigations, [])

    def test_each_stop_has_a_direct_hash_link(self) -> None:
        for name in STOPS:
            with self.subTest(stop=name):
                page = self.new_page(reduced_motion="reduce")
                self.goto_home(page, f"#{name.lower()}")
                self.assert_stop(page, name)

    def test_mixed_case_hashes_are_replaced_in_browser_history(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        self.goto_home(page, "#Home")
        self.assert_stop(page, "Home")
        for name in ("Activity", "Projects", "Contact"):
            with self.subTest(stop=name):
                page.evaluate("(hash) => { window.location.hash = hash; }", f"#{name}")
                self.assert_stop(page, name)
        for name in ("Projects", "Activity", "Home"):
            page.go_back()
            self.assert_stop(page, name)
        for name in ("Activity", "Projects", "Contact"):
            page.go_forward()
            self.assert_stop(page, name)

    def test_keyboard_hints_follow_the_platform(self) -> None:
        for user_agent, platform, text, aria in (
            (MAC_USER_AGENT, "macOS", "⌘K", "Meta+K"),
            (WINDOWS_USER_AGENT, "Windows", "Ctrl K", "Control+K"),
        ):
            with self.subTest(platform=platform):
                page = self.new_page(reduced_motion="reduce")
                cdp = page.context.new_cdp_session(page)
                cdp.send("Emulation.setUserAgentOverride", {
                    "userAgent": user_agent,
                    "platform": "Win32" if platform == "macOS" else "MacIntel",
                    "userAgentMetadata": {
                        "platform": platform, "platformVersion": "", "architecture": "", "model": "", "mobile": False,
                    },
                })
                self.goto_home(page)
                horizon = page.get_by_role("button", name=re.compile(SEARCH_LABEL))
                expect(horizon.locator("kbd")).to_have_text(text)
                expect(horizon.get_by_text("or → for the next section")).to_be_visible()
                expect(horizon).to_have_attribute("aria-keyshortcuts", aria)

                palette = page.get_by_role("dialog", name="Go anywhere")
                for chord in ("Meta+k", "Control+k"):
                    page.keyboard.press(chord)
                    expect(palette).to_be_visible()
                    expect(palette.locator("kbd").filter(has_text=re.compile(f"^{re.escape(text)}$"))).to_be_visible()
                    sections = palette.get_by_role("group", name="Sections")
                    for name in STOPS:
                        expect(sections.get_by_role("option", name=name, exact=True)).to_be_visible()
                    expect(palette.get_by_text("#home", exact=True)).to_be_visible()
                    page.keyboard.press(chord)
                    expect(palette).to_be_hidden()

    def test_keyboard_hints_fall_back_to_apple_user_agent(self) -> None:
        page = self.new_page(user_agent=MAC_USER_AGENT, reduced_motion="reduce")
        page.add_init_script("""
            Object.defineProperties(navigator, {
                userAgentData: { value: undefined },
                platform: { value: '' },
            });
        """)
        self.goto_home(page)
        horizon = page.get_by_role("button", name=re.compile(SEARCH_LABEL))
        expect(horizon.locator("kbd")).to_have_text("⌘K")

    def test_touch_search_works_without_showing_keyboard_hints(self) -> None:
        # The wide touch viewport exercises the palette footer as well.
        for width, height in ((390, 844), (844, 390), (900, 800)):
            with self.subTest(viewport=f"{width}x{height}"):
                page = self.new_page(viewport={"width": width, "height": height}, is_mobile=True, has_touch=True,
                                     user_agent=MAC_USER_AGENT, reduced_motion="reduce")
                self.goto_home(page)
                self.assertTrue(page.evaluate("matchMedia('(hover: none) and (pointer: coarse)').matches"))
                horizon = page.get_by_role("button", name=f"{SEARCH_LABEL}…", exact=True)
                expect(page.locator("[aria-keyshortcuts], kbd")).to_have_count(0)
                expect(page.get_by_text("or → for the next section")).to_have_count(0)

                palette = page.get_by_role("dialog", name="Go anywhere")
                horizon.tap()
                expect(palette).to_be_visible()
                expect(palette.locator("kbd")).to_have_count(0)
                expect(palette.get_by_text("Keys", exact=True)).to_have_count(0)
                if width == 900:
                    expect(palette.get_by_text(re.compile(r"^\d+ results$"))).to_be_visible()
                close = palette.get_by_role("button", name="Close search", exact=True)
                expect(close).not_to_have_attribute("aria-keyshortcuts", re.compile("."))
                close.tap()
                expect(palette).to_be_hidden()

    def test_palette_shortcut_opens_a_repo_in_projects(self) -> None:
        expected_repo = max(SNAPSHOT["repos"], key=lambda repo: len(repo["name"]))
        name = expected_repo["name"]
        page = self.new_page(reduced_motion="reduce")
        with page.expect_request(PALETTE_CHUNK):
            self.goto_home(page)
        page.keyboard.press("Control+k")
        palette = page.get_by_role("dialog", name="Go anywhere")
        expect(palette).to_be_visible()
        search = palette.get_by_role("combobox", name=SEARCH_LABEL)
        expect(search).to_be_focused()
        search.press_sequentially(name)
        expect(palette.get_by_role("option", selected=True).locator("b")).to_have_text(name)
        expect(palette.locator('dt:text-is("Opens in") + dd')).to_have_text("Projects")
        search.press("Enter")
        expect(palette).to_be_hidden()
        self.assert_stop(page, "Projects")
        repo = page.get_by_role("button").filter(has=page.get_by_text(name, exact=True))
        expect(repo).to_have_attribute("aria-expanded", "true")
        link = page.get_by_role("link", name="View on GitHub")
        expect(link).to_be_visible()
        expect(link).to_have_attribute("href", expected_repo["url"])

    def test_palette_keys_while_the_dialog_chunk_loads(self) -> None:
        for cancel in (False, True):
            with self.subTest(cancel=cancel):
                page = self.new_page(reduced_motion="reduce")
                held = []
                page.route(PALETTE_CHUNK, lambda route: held.append(route))
                page.add_init_script("""window.requestIdleCallback = callback => {
                    window.runIdle = callback;
                    return 1;
                };""")
                page.goto(f"{self.base_url}/", wait_until="domcontentloaded")
                expect(page.locator("[data-home][data-ready]")).to_have_count(1)
                page.wait_for_function("() => typeof window.runIdle === 'function'")
                self.assertEqual(held, [])
                with page.expect_request(PALETTE_CHUNK) as chunk:
                    page.evaluate("window.runIdle()")

                palette = page.get_by_role("dialog", name="Go anywhere")
                search = palette.get_by_role("combobox", name=SEARCH_LABEL)
                page.keyboard.press("/")
                for key in "rust":
                    page.keyboard.press(key)
                expect(palette).to_have_count(0)
                if cancel:
                    page.keyboard.press("Escape")
                held[0].continue_()

                if cancel:
                    # Wait for the held module to resolve and React to paint before checking for a late open.
                    page.evaluate("""async url => {
                        await import(url);
                        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                    }""", chunk.value.url)
                    expect(palette).to_have_count(0)
                    page.keyboard.press("Meta+k")
                expect(search).to_be_focused()
                expect(search).to_have_value("" if cancel else "rust")

    def test_privacy_ships_no_scripts(self) -> None:
        page = self.new_page()
        page.goto(f"{self.base_url}/privacy")
        expect(page.locator("script, link[rel=modulepreload]")).to_have_count(0)

    def test_missing_page_draws_the_ridge_without_react(self) -> None:
        page = self.new_page()
        page.goto(f"{self.base_url}/missing")
        expect(page.locator("script")).to_have_count(1)
        expect(page.locator('link[rel=modulepreload][href*="/react-"]')).to_have_count(0)
        page.wait_for_function("""() => {
          const canvas = document.querySelector("canvas[data-sky]");
          if (!canvas || !canvas.width) return false;
          const [r, g, b, a] = canvas.getContext("2d").getImageData(0, 0, 1, 1).data;
          return a === 255 && r + g + b > 0;
        }""")

    def test_contact_shows_links(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        self.goto_home(page, "#contact")
        self.assert_stop(page, "Contact")
        contact = page.get_by_role("region", name="Contact")
        for label, href in CONTACTS.items():
            with self.subTest(label=label):
                link = contact.get_by_role("link", name=label, exact=True)
                expect(link).to_be_visible()
                expect(link).to_have_text(label)
                expect(link).to_have_attribute("href", href)
        expect(contact.locator('a[href^="mailto:"]')).to_have_count(0)

    def test_projects_heading_fits_beside_the_repo_list(self) -> None:
        page = self.new_page(viewport={"width": 1024, "height": 800}, reduced_motion="reduce")
        self.goto_home(page, "#projects")
        self.assert_stop(page, "Projects")
        page.evaluate("document.fonts.ready")
        heading_right = page.get_by_role("heading", name="Projects", exact=True).evaluate("""heading => {
            const text = document.createRange();
            text.selectNodeContents(heading);
            return text.getBoundingClientRect().right;
        }""")
        list_left = page.get_by_role("region", name="Projects").get_by_role("list").bounding_box()["x"]
        self.assertLess(heading_right, list_left)

    def test_360px_has_no_horizontal_scroll(self) -> None:
        page = self.new_page(viewport={"width": 360, "height": 800}, is_mobile=True, has_touch=True, reduced_motion="reduce")
        self.goto_home(page)
        for number, name in enumerate(STOPS, start=1):
            with self.subTest(stop=name):
                page.keyboard.press(str(number))
                self.assert_stop(page, name)
                self.assertEqual(page.evaluate("""() => ({
                    viewport: window.innerWidth,
                    document: document.documentElement.scrollWidth,
                    body: document.body.scrollWidth,
                })"""), {"viewport": 360, "document": 360, "body": 360})
                # The stops clip what is too wide instead of scrolling the page, so measure the boxes and the text themselves.
                self.assertEqual(page.evaluate("""() => {
                    const outside = ({ width, left, right }) => width > 0 && (left < -0.5 || right > innerWidth + 0.5);
                    const text = document.createRange();
                    return [...document.querySelectorAll('header, header *, nav, nav *, main section:not([inert]) *')].filter(el => {
                        text.selectNodeContents(el);
                        return outside(el.getBoundingClientRect()) || (el.closest('section') && outside(text.getBoundingClientRect()));
                    }).map(el => `${el.localName}: ${el.textContent.trim().slice(0, 30)}`);
                }"""), [])

    def test_skip_link_is_first_and_focuses_home(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        self.goto_home(page)
        page.keyboard.press("Tab")
        skip = page.get_by_role("link", name="Skip to content")
        expect(skip).to_be_focused()
        skip.press("Enter")
        expect(page.get_by_role("heading", name="Lu", exact=True)).to_be_focused()

    def test_no_javascript_shows_all_four_stops(self) -> None:
        page = self.new_page(java_script_enabled=False)
        response = page.goto(f"{self.base_url}/")
        self.assertEqual(response.status, 200)
        for name, copy in (
            ("Home", "Writing Linux, Android and Rust software on GitHub"),
            ("Activity", "Pull requests"),
            ("Projects", "Repos by most recent push"),
            ("Contact", "Book a call"),
        ):
            with self.subTest(stop=name):
                stop = page.get_by_role("region", name=name, exact=True)
                expect(stop.get_by_role("heading")).to_be_visible()
                expect(stop.get_by_text(copy, exact=False)).to_be_visible()
        expect(page.get_by_role("link", name="Book a call", exact=True)).to_have_attribute("href", "https://cal.com/luinbytes")

    def test_moonjump_page_reads_and_installs_without_scripts(self) -> None:
        for width in (320, 390, 1440):
            with self.subTest(width=width):
                page = self.new_page(viewport={"width": width, "height": 800}, java_script_enabled=False)
                errors = []
                page.on("console", lambda message: errors.append(message.text))
                response = page.goto(f"{self.base_url}/moonjump")
                self.assertEqual(response.status, 200)
                expect(page.get_by_role("heading", name="Moonjump", level=1)).to_be_visible()
                expect(page.get_by_text("/luma/plugins/default.3gx")).to_be_visible()
                expect(page.locator('link[rel="canonical"]')).to_have_attribute("href", "https://luinbytes.dev/moonjump")
                card = page.locator('meta[property="og:image"]').get_attribute("content")
                self.assertTrue(Path("out" + urlparse(card).path).is_file())
                for image in page.locator("main img").all():
                    self.assertTrue(Path("out" + image.get_attribute("src")).is_file())
                box = page.locator("main").bounding_box()
                self.assertLessEqual(box["x"] + box["width"], width)
                self.assertEqual(errors, [])

    def test_moonjump_sky_drifts_only_while_the_hero_shows(self) -> None:
        sky = "canvas[data-sky]"
        frame = "c => c.toDataURL()"
        for width in (390, 1440):
            with self.subTest(width=width):
                page = self.new_page(viewport={"width": width, "height": 800})
                # A running loop always has its next frame queued, so none queued means it has stopped.
                page.add_init_script("""
                    window.queuedFrames = 0;
                    const request = window.requestAnimationFrame.bind(window);
                    window.requestAnimationFrame = (run) => {
                        window.queuedFrames++;
                        return request((now) => { window.queuedFrames--; run(now); });
                    };
                """)
                page.goto(f"{self.base_url}/moonjump")
                page.wait_for_function("document.querySelector('canvas[data-sky]').width !== 300")
                box = page.locator(sky).bounding_box()
                self.assertEqual((box["x"], box["y"], box["width"]), (0, 0, width))
                first = page.locator(sky).evaluate(frame)
                page.wait_for_function("f => document.querySelector('canvas[data-sky]').toDataURL() !== f", arg=first)
                page.evaluate("scrollTo(0, document.documentElement.scrollHeight)")
                page.wait_for_function("() => window.queuedFrames === 0", polling=50)
                away = page.locator(sky).evaluate(frame)
                page.evaluate("scrollTo(0, 0)")
                page.wait_for_function("f => document.querySelector('canvas[data-sky]').toDataURL() !== f", arg=away)

    def test_privacy_renders_its_policy(self) -> None:
        page = self.new_page()
        response = page.goto(f"{self.base_url}/privacy")
        self.assertEqual(response.status, 200)
        expect(page).to_have_title("Privacy Policy | Lu")
        expect(page.get_by_role("heading", name="Privacy Policy")).to_be_visible()
        expect(page.get_by_role("heading", name="Lumi Health")).to_have_count(0)
        expect(page.get_by_text("27 Dec 2026")).to_be_visible()
        expect(page.get_by_text(re.compile(r"watch faces for Wear OS collect nothing"))).to_be_visible()
        watch_faces = page.locator("section#watch-faces h2")
        expect(watch_faces).to_be_visible()
        expect(watch_faces).to_have_text("Bitcrush and Afterglow watch faces")
        expect(page.get_by_role("link", name="Patter privacy page")).to_have_attribute("href", "/patter/privacy.html")
        expect(page.get_by_role("link", name=EMAIL)).to_have_attribute("href", f"mailto:{EMAIL}")
        expect(page.locator('meta[name="robots"]')).to_have_attribute("content", "noindex")
        expect(page.locator('link[rel="canonical"]')).to_have_attribute("href", "https://luinbytes.dev/privacy")

    def test_missing_returns_404(self) -> None:
        page = self.new_page()
        response = page.goto(f"{self.base_url}/missing")
        self.assertEqual(response.status, 404)
        expect(page.get_by_role("heading", name="Off the map")).to_be_visible()
        expect(page.get_by_role("link", name="Back to the ridge")).to_have_attribute("href", "/")
        waypoints = page.get_by_role("navigation", name="Sections").get_by_role("link")
        expect(waypoints).to_have_count(4)
        for link, stop in zip(waypoints.all(), ("home", "activity", "projects", "contact")):
            expect(link).to_have_attribute("href", f"/#{stop}")

    def test_exported_share_card_matches_metadata(self) -> None:
        page = self.new_page()
        card_path = "/share-cards/luinbytes-dev-ridge.png"
        card_url = f"https://luinbytes.dev{card_path}"
        for path in ("/", "/privacy", "/missing"):
            with self.subTest(path=path):
                page.goto(f"{self.base_url}{path}")
                for key, content in (
                    ("image", card_url), ("image:width", "1200"), ("image:height", "630"), ("image:type", "image/png")
                ):
                    expect(page.locator(f'meta[property="og:{key}"]')).to_have_attribute("content", content)
                expect(page.locator('meta[name="twitter:image"]')).to_have_attribute("content", card_url)
                expect(page.locator('meta[name="twitter:card"]')).to_have_attribute("content", "summary_large_image")
                alt = page.locator('meta[property="og:image:alt"]').get_attribute("content")
                self.assertIn("dithered mountains", alt)
                expect(page.locator('meta[name="twitter:image:alt"]')).to_have_attribute("content", alt)

        response = page.request.get(f"{self.base_url}{card_path}")
        self.assertEqual(response.status, 200)
        self.assertEqual(response.headers["content-type"], "image/png")
        png = response.body()
        self.assertEqual(png[:8], b"\x89PNG\r\n\x1a\n")
        self.assertEqual(png[12:16], b"IHDR")
        self.assertEqual(tuple(int.from_bytes(png[i:i+4], "big") for i in (16, 20)), (1200, 630))
        self.assertLess(len(png), 5 * 1024 * 1024)

    def test_export_blocks_inline_scripts_styles_and_external_connections(self) -> None:
        def serve_without_policy_header(route):
            response = route.fetch()
            headers = dict(response.headers)
            headers.pop("content-security-policy", None)
            # A parser-inserted inline script: only script-src can stop it, not Trusted Types.
            body = response.text().replace("</body>", "<script>window.inlineScriptRan = true</script></body>", 1)
            route.fulfill(response=response, headers=headers, body=body)

        for path in ("/", "/privacy", "/missing"):
            with self.subTest(path=path):
                page = self.new_page(reduced_motion="reduce")
                page.route(f"{self.base_url}{path}", serve_without_policy_header)
                page.route("https://blocked.invalid/probe", lambda route: route.fulfill(
                    status=200, headers={"Access-Control-Allow-Origin": "*"}
                ))
                page.goto(f"{self.base_url}{path}")
                self.assertEqual(page.locator('meta[name="referrer"]').get_attribute("content"), "no-referrer")
                result = page.evaluate("""async () => {
                    window.cspViolations = new Set();
                    document.addEventListener('securitypolicyviolation', event => {
                        window.cspViolations.add(event.effectiveDirective);
                    });
                    // Trusted Types rejects the string before the script can be appended.
                    let trustedTypesBlocked = false;
                    try {
                        const script = document.createElement('script');
                        script.textContent = 'window.inlineScriptRan = true';
                        document.body.append(script);
                    } catch (error) {
                        trustedTypesBlocked = error instanceof TypeError;
                    }
                    const style = document.createElement('style');
                    style.textContent = 'body { outline: 7px solid red; }';
                    document.head.append(style);
                    const inlineStyleApplied = getComputedStyle(document.body).outlineWidth === '7px';
                    const connectionBlocked = await fetch('https://blocked.invalid/probe').then(
                        () => false, () => true
                    );
                    const githubAllowed = await fetch('https://api.github.com/users/luinbytes/repos').then(
                        (response) => response.ok, () => false
                    );
                    return {
                        injected: [...document.scripts].some(script => script.text.includes('inlineScriptRan')),
                        ran: window.inlineScriptRan === true, trustedTypesBlocked,
                        inlineStyleApplied, connectionBlocked, githubAllowed,
                    };
                }""")
                self.assertEqual(result, {
                    "injected": True, "ran": False, "trustedTypesBlocked": True, "inlineStyleApplied": False,
                    "connectionBlocked": True, "githubAllowed": True,
                })
                policy = page.locator('meta[http-equiv="Content-Security-Policy"]').get_attribute("content")
                header_policy = self.request(path)[1]["Content-Security-Policy"]
                for csp in (policy, header_policy):
                    directives = {directive.strip() for directive in csp.split(";")}
                    # GitHub's REST API is the only origin outside 'self', and only for connections.
                    self.assertIn("connect-src 'self' https://api.github.com", directives)
                    self.assertEqual(re.findall(r"https?://[^\s;]+", csp), ["https://api.github.com"])
                    self.assertNotIn("'unsafe-inline'", csp)
                    self.assertIn("require-trusted-types-for 'script'", directives)
                    self.assertIn("img-src 'self'", directives)
                    self.assertIn("media-src 'none'", directives)
                    self.assertIn("manifest-src 'none'", directives)
                    self.assertNotIn("upgrade-insecure-requests", csp)
                page.wait_for_function("""() =>
                    window.cspViolations.has('require-trusted-types-for') &&
                    window.cspViolations.has('style-src-elem') &&
                    window.cspViolations.has('connect-src')
                """)

    def request(self, path, method="GET"):
        parsed = urlparse(self.base_url)
        connection = http.client.HTTPConnection(parsed.hostname, parsed.port, timeout=10)
        try:
            connection.request(method, path)
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def test_preview_rejects_escape_paths_and_unsupported_methods(self) -> None:
        for path in ("/%", "/%00", "/%5cprivate", "/%2e%2e%2fpackage.json"):
            with self.subTest(path=path):
                status, headers, _ = self.request(path)
                self.assertEqual(status, 400)
                self.assertEqual(headers.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(self.request("/", "POST")[0], 405)
        status, headers, _ = self.request("/privacy", "HEAD")
        self.assertEqual(status, 200)
        self.assertGreater(int(headers["Content-Length"]), 0)
        for path in ("/404", "/404.html", "/missing/nested/page"):
            self.assertEqual(self.request(path)[0], 404)
        self.assertEqual(self.request("/privacy///")[0], 200)

    def test_preview_does_not_follow_symlinks_outside_the_export(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            outside = Path(directory) / "outside.txt"
            outside.write_text("outside-export-sentinel")
            with tempfile.TemporaryDirectory(dir="out", prefix="boundary-") as exported:
                link = Path(exported) / "escape.txt"
                link.symlink_to(outside)
                status, _, body = self.request("/" + str(link.absolute().relative_to(Path("out").resolve())))
                self.assertEqual(status, 403)
                self.assertNotIn(b"outside-export-sentinel", body)

    def test_preview_keeps_the_path_after_a_double_slash(self) -> None:
        status, _, body = self.request("//privacy")
        self.assertEqual(status, 200)
        self.assertTrue(b"<title>Privacy Policy | Lu</title>" in body)
        self.assertEqual(self.request("//missing")[0], 404)

    def test_patter_privacy_page_keeps_its_styles_under_the_policy(self) -> None:
        page = self.new_page()
        errors = []
        page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
        page.goto(f"{self.base_url}/patter/privacy.html")
        expect(page.get_by_role("heading", name="Patter Privacy Policy")).to_be_visible()
        # 42em at the default 16px.
        expect(page.locator("body")).to_have_css("max-width", "672px")
        self.assertEqual(errors, [])

    def test_home_links_outside_the_home_take_a_44px_tap(self) -> None:
        page = self.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        for path in ("/privacy", "/missing"):
            with self.subTest(path=path):
                page.goto(f"{self.base_url}{path}")
                link = page.get_by_role("link", name="Lu", exact=True)
                self.assertGreaterEqual(link.bounding_box()["height"], 44)
                self.assertTrue(link.evaluate("""el => {
                    const { left, right, top, bottom } = el.getBoundingClientRect();
                    return [top + 1, bottom - 1].every(y => document.elementFromPoint((left + right) / 2, y) === el);
                }"""))

    def test_glass_blurs_what_is_behind_it(self) -> None:
        page = self.new_page(color_scheme="light")
        page.goto(f"{self.base_url}/missing")
        expect(page.get_by_role("link", name="Back to the ridge")).to_have_css("backdrop-filter", "blur(16px)")
        self.goto_home(page)
        expect(page.locator("[data-tip]")).to_have_css("backdrop-filter", "blur(16px)")
        expect(page.locator("nav a span").first).to_have_css("backdrop-filter", "blur(12px)")

    def test_section_titles_share_one_size_cap_on_short_wide_screens(self) -> None:
        page = self.new_page(viewport={"width": 1280, "height": 450}, reduced_motion="reduce")
        self.goto_home(page)
        for name in ("Projects", "Contact"):
            expect(page.locator("main h2", has_text=name)).to_have_css("font-size", "99px")

    def test_palette_marks_the_word_that_matched(self) -> None:
        page = self.new_page(viewport={"width": 1280, "height": 800}, reduced_motion="reduce")
        repo = {**SNAPSHOT["repos"][0], "name": "mixer", "description": "PipeWire + WirePlumber",
                "url": "https://github.com/luinbytes/mixer"}
        page.route(GITHUB_API, lambda route: fulfill_github(route, [repo]))
        self.goto_home(page)
        expect(page.locator("[data-repos='live']")).to_have_count(1)
        page.keyboard.press("/")
        page.get_by_role("combobox", name=SEARCH_LABEL).fill("wire")
        mark = page.get_by_role("option", selected=True).locator("small mark")
        expect(mark).to_have_text("Wire")
        self.assertEqual(mark.evaluate("el => el.previousSibling.data"), "PipeWire + ")

    def test_palette_closes_on_a_scrim_click_but_not_on_a_drag_out_of_the_panel(self) -> None:
        page = self.new_page(viewport={"width": 1280, "height": 800}, reduced_motion="reduce")
        self.goto_home(page)
        page.keyboard.press("/")
        search = page.get_by_role("combobox", name=SEARCH_LABEL)
        search.fill("rust")
        box = search.bounding_box()
        page.mouse.move(box["x"] + 60, box["y"] + box["height"] / 2)
        page.mouse.down()
        page.mouse.move(40, box["y"] + box["height"] / 2, steps=4)
        page.mouse.up()
        expect(search).to_have_value("rust")
        page.mouse.click(40, 400)
        expect(page.get_by_role("dialog", name="Go anywhere")).to_have_count(0)

    def test_a_search_that_cannot_load_says_so_and_opens_after_a_reload(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        page.add_init_script("window.requestIdleCallback = () => 1;")
        page.route(PALETTE_CHUNK, lambda route: route.abort())
        self.goto_home(page)
        notice = page.get_by_role("alert")
        expect(notice).to_have_count(0)
        page.keyboard.press("Control+k")
        expect(notice).to_have_text("Search could not load. Reload the page to try again.")
        page.unroute(PALETTE_CHUNK)
        # Some Chromium versions keep a failed module for the life of the document, so only a reload is sure to work.
        page.reload()
        expect(page.locator("[data-home][data-ready]")).to_have_count(1)
        page.keyboard.press("Control+k")
        expect(page.get_by_role("dialog", name="Go anywhere")).to_be_visible()
        expect(notice).to_have_count(0)
