import re

from browser_test import BrowserTestCase, expect


class EmailLinksTests(BrowserTestCase):
    def test_export_keeps_email_links_available_without_javascript(self):
        browser = self.playwright.chromium.launch()
        self.addCleanup(browser.close)
        page = browser.new_page(java_script_enabled=False)
        address = "0x6c75@gmail.com"

        for path in ("/", "/privacy", "/404"):
            with self.subTest(path=path):
                response = page.goto(self.base_url + path)
                html = response.text()
                unprotected_html = re.sub(
                    r"<!--email_off-->.*?<!--/email_off-->", "", html, flags=re.DOTALL
                )
                self.assertNotRegex(
                    unprotected_html,
                    r"(?i)mailto:|[\w.%+-]+@[\w.-]+\.[a-z]{2,}",
                )

                if path != "/404":
                    link = page.get_by_role("link", name=address, exact=True)
                    expect(link).to_be_visible()
                    expect(link).to_have_attribute("href", f"mailto:{address}")
