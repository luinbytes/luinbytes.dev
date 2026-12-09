"""Guards against the pre-Ridge pond site coming back, in the source and the built export.

Names come from the pond site on `master` before the redesign: its boot script in index.html
(`data-pond-boot`, `restorePondFallback`), its CSS module classes (`pondCanvas`, `pondNote`, ...),
its data attributes (`data-pond-obscures`), its share card and its in-page routes (#top, #work, ...)."""

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCES = ("app", "components", "lib", "scripts", "tests", "public")
SOURCE_FILES = ("index.html", "privacy.html", "404.html", "package.json", "site.config.json", "vite.config.ts")
TEXT_SUFFIXES = {".css", ".html", ".js", ".json", ".mjs", ".mts", ".py", ".svg", ".ts", ".tsx", ".txt", ".xml", ".webmanifest"}

# "pond" starting a word or identifier part: pondBoot, restorePondFallback, _pondNote_x1, data-pond-boot, ...-pond.png.
# The lookbehind keeps "respond" and "correspond" out.
POND = re.compile(r"Pond|(?<![a-z])pond|(?<![A-Z])POND")
# The pond page's in-page routes and the heading ids they pointed at. #contact lives on as a Ridge stop.
POND_ROUTES = ("top", "work", "about", "spectra", "hero-title", "work-title", "about-title", "contact-title")
ROUTE = re.compile(r"""(?:\bid=|\bhref=)["']#?(%s)["']""" % "|".join(map(re.escape, POND_ROUTES)))


def files(*roots: Path):
    for root in roots:
        paths = [root] if root.is_file() else sorted(root.rglob("*"))
        for path in paths:
            if path.is_file() and "__pycache__" not in path.parts:
                yield path


class PondLeftoverTests(unittest.TestCase):
    def assert_clean(self, paths) -> None:
        problems = []
        for path in paths:
            if path == Path(__file__).resolve():
                continue
            name = path.relative_to(ROOT)
            if POND.search(path.name):
                problems.append(f"{name}: pond file name")
            if path.suffix not in TEXT_SUFFIXES:
                continue
            text = path.read_text(encoding="utf-8", errors="replace")
            for match in POND.finditer(text):
                line = text.count("\n", 0, match.start()) + 1
                problems.append(f"{name}:{line}: {text[max(0, match.start() - 20):match.end() + 20]!r}")
            if path.suffix in {".html", ".tsx"}:
                problems += [f"{name}: pond route {match[0]}" for match in ROUTE.finditer(text)]
        self.assertEqual(problems, [])

    def test_source_has_no_pond_leftovers(self) -> None:
        self.assert_clean(files(*(ROOT / name for name in SOURCES + SOURCE_FILES)))

    def test_built_export_has_no_pond_leftovers(self) -> None:
        out = ROOT / "out"
        self.assertTrue((out / "index.html").is_file(), "run the build first")
        self.assert_clean(files(out))

    def test_guard_catches_the_old_pond_names(self) -> None:
        for leftover in ('data-pond-boot="pending"', "restorePondFallback()", 'class="_pondCanvas_1x2y3"',
                         "data-pond-obscures", "/share-cards/luinbytes-dev-pond.png"):
            with self.subTest(leftover=leftover):
                self.assertRegex(leftover, POND)
        for route in ('href="#work"', 'id="top"', "href='#spectra'"):
            with self.subTest(route=route):
                self.assertRegex(route, ROUTE)
        for fine in ("respond", "Responded", "CORRESPONDING", 'href="#contact"', 'id="projects"'):
            with self.subTest(fine=fine):
                self.assertIsNone(POND.search(fine) or ROUTE.search(fine))


if __name__ == "__main__":
    unittest.main()
