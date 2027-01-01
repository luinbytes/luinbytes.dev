# luinbytes.dev

## Layout
- `app/`: application and rendering entries; `components/`: UI components; `lib/`: shared logic.
- `public/`: static assets; `scripts/`: generation, prerendering, and preview serving.
- `tests/`: Node unit tests and Playwright browser tests.
- Configuration: `site.config.json`, `vite.config.ts`, and `eslint.config.mjs`.

## Setup
Use Node 22 and a repo-local Python environment for browser tests:

```sh
npm ci
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-test.txt
.venv/bin/python -m playwright install chromium
```

CI's `.github/workflows/checks.yml` runs the same Python command with the runner-only `--with-deps` addition: `.venv/bin/python -m playwright install --with-deps chromium`. This installs system packages through sudo apt on the runner. Local/CLI setup must not use `--with-deps`. If Chromium still cannot start because system libraries are missing, those libraries are a host prerequisite; do not install them with sudo or apt as part of repo commands.

## Workflow and completion
- Work on a task branch cut from `nightly` and open PRs against `nightly`; never commit to `master` or `nightly` directly.
- Use repo-local environments and dependencies; do not install packages or toolchains globally.
- Never print, log, or commit secrets, tokens, credentials, or auth-file contents.
- Before claiming done, run the required checks below from the repo root and report results and any blocked or skipped checks.
- Timing-sensitive tests must use a handshake or event, never sleep, extra retries, or a longer timeout to make a test pass.

## Required checks
All required checks must pass:

```sh
npm audit --audit-level=high
npm run lint
npm run test:unit
PATH="$PWD/.venv/bin:$PATH" npm run test:e2e
```

`test:e2e` already runs `npm run build` before the Python browser suite; a successful full gate covers the build without repeating it.

## Development and gotchas
```sh
npm run dev
npm run build
npm run preview
```

The build runs TypeScript checking, Vite client/SSR builds, and prerendering. Preview serves `out/` at http://127.0.0.1:3004 with real 404 responses; browser tests use this production export.

`npm run build` regenerates `public/sitemap.xml` with `node scripts/generate-sitemap.js`. The generator produces the same file on each build and excludes `/privacy` because the route is `noindex`. If the build changes the sitemap, check the generator or route changes and commit the diff deliberately.

The default branch is `master`. Pushes to `master` run checks, then build and deploy to GitHub Pages. `nightly` is the integration branch and never deploys; promotion is one PR from `nightly` into `master`.

- Pages refreshes GitHub stats on `master` using `GH_STATS_TOKEN`. Create the `github-stats` environment, restrict its deployment branches to `master`, and add `GH_STATS_TOKEN` there as a classic personal access token from Lu's account with only `read:user`. Remove any repository-level copy of the secret. GitHub may delay or drop scheduled runs and disables scheduled workflows after 60 days of repository inactivity. A missing token, failed fetch, or invalid snapshot logs a warning and deploys the committed `data/github.json`. Run `npm run data:github` to update that snapshot locally.
- The Projects list and the palette's repo results refresh live on each visit from GitHub's public REST API (`GET https://api.github.com/users/luinbytes/repos?type=owner&sort=pushed&direction=desc&per_page=100`, no token), selected by `lib/github-repos.ts`, the same code the snapshot script uses. The result is cached in `sessionStorage` for 10 minutes and revalidated with its ETag. Any timeout (5 s), rate limit, error or malformed answer keeps the committed snapshot silently. Browser tests stub `https://api.github.com/**` and never reach the real API.

- The sky follows the visitor's local clock (`lib/ridge/sky.ts`). Browser tests pin the clock with `pin_sky` so the canvas is exactly Dusk or Dawn; a test that reads canvas colours needs it.
- The snow (`lib/ridge/snow.ts`) is off until a visitor finds it, and lasts until they turn it off or reload. Nothing a visitor can see may hint at it: no cursor, label, copy or console message. `tests/browser/snow_test.py` covers it.

<!-- workflow:begin (written by luinbytes/workflow sync.py) -->
## Workflow

Work with pstack, as `~/.agents/AGENTS.md` says. If `~/.local/share/pstack` is missing, as in a cloud session, first run `git clone --depth 1 https://github.com/luinbytes/workflow /tmp/workflow && /tmp/workflow/install.sh`. Stop at a verified pull request: only Lu merges. This repo's values:

- Release branch: `master`. Integration branch: `nightly`. Open PRs against `nightly`.
- Required CI checks: `verify`.
- Changelog: none yet.
<!-- workflow:end -->
