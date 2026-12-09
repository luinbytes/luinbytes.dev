---
name: site-verification
description: Verify luinbytes.dev route, metadata, interaction, and responsive UI changes against its Vite static export and Python Playwright suite.
---

# Site verification

- Run the gate from `AGENTS.md` after the final implementation.

  ```sh
  npm audit --audit-level=high
  npm run lint
  npm run test:unit
  PATH="$PWD/.venv/bin:$PATH" npm run test:e2e
  ```

- Install `requirements-test.txt` and Playwright Chromium in the repo-local `.venv`. The browser suite builds the production export and owns its loopback preview server. Do not rebuild `out` while a verification server serves it.
- Inspect fresh screenshots from `test-results/` at desktop and mobile sizes after the last visual edit. Check at least 320px, 390px, and 1440px widths, readable copy, focus, overflow, reduced motion, and content without JavaScript. Record PASS, REVISE, or BLOCK with the evidence and remaining manual acceptance.
- Verify Ridge navigation, palette repo expansion, and all four stops without JavaScript. Check exported `out/privacy.html`, canonical and social metadata, and `public/share-cards/luinbytes-dev-ridge.png`. The sitemap lists `/`, and `/privacy` has `noindex`.
- The test harness stops its own preview server. Stop any additional servers or browsers you start; retain only intentional evidence and remove temporary validation environments/scripts. Report exact working-tree state.
