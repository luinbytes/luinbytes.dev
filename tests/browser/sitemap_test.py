import unittest
import xml.etree.ElementTree as ET
from pathlib import Path


class SitemapTest(unittest.TestCase):
    def test_only_indexable_homepage_without_lastmod(self):
        root = ET.parse(Path("public/sitemap.xml")).getroot()
        namespace = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        urls = root.findall("s:url", namespace)
        self.assertEqual([url.findtext("s:loc", namespaces=namespace) for url in urls],
                         ["https://luinbytes.dev"])
        self.assertEqual(root.findall(".//s:lastmod", namespace), [])


if __name__ == "__main__":
    unittest.main()
