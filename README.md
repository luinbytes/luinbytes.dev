# luinbytes.dev

Lu's personal site. The homepage shows Lu's GitHub activity, recent
repositories and contact links.

Use the waypoints, arrow keys, or command palette to move between stops.
The homepage follows the system colour and reduced-motion preferences. All
four stops are readable without JavaScript. The site also includes the privacy
policy at `/privacy` and a custom 404 page.

## Stack

- Vite 8 with React prerendering for GitHub Pages
- React 19 and TypeScript
- CSS Modules and a Canvas 2D renderer for the Ridge landscape
- Lucide React for interface icons

## Development

Use Node 22.

```bash
npm ci
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173).

Set up Playwright and Chromium in the repo-local Python environment.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-test.txt
.venv/bin/python -m playwright install chromium
```

Run the required checks.

```bash
npm audit --audit-level=high
npm run lint
npm run test:unit
PATH="$PWD/.venv/bin:$PATH" npm run test:e2e
```

The browser suite builds the production export and starts its own preview
server. Set `E2E_PORT` to use a specific port.

`npm run preview` serves the built `out` directory at http://127.0.0.1:3004 with
real 404 responses.

## GitHub data

The Pages build refreshes `data/github.json` on `master` pushes, manual runs, and
the 04:17 UTC daily schedule. Create the `github-stats` environment and restrict
its deployment branches to `master`. Add `GH_STATS_TOKEN` there as a classic
personal access token from Lu's GitHub account with only `read:user` so the API
can include private contribution counts. Remove any repository-level copy of
the secret. GitHub may delay or drop scheduled runs and disables scheduled
workflows after 60 days of repository inactivity.

If the token is missing or the refresh fails or returns invalid data, Pages
deploys the committed snapshot and logs a warning. Checks and tests use the
committed snapshot offline. To update that snapshot locally, sign in with `gh`
and run `npm run data:github`.

The Projects list and the search palette's repo results also refresh live in the
browser on each visit; contribution stats and the mountains stay on the daily
rebuild. The page calls GitHub's public REST API without a token
(`GET https://api.github.com/users/luinbytes/repos?type=owner&sort=pushed&direction=desc&per_page=100`)
and picks repos with the same code as the snapshot script (`lib/github-repos.ts`).
It caches the result in `sessionStorage` for 10 minutes and revalidates with the
stored ETag; without a token, 304 answers still count against the 60-requests-an-hour limit.
On a timeout (5 s), rate limit, error or malformed answer it keeps the committed
snapshot silently.

## Deployment

Pushes to `master`, manual runs, and the daily schedule deploy the static export
through GitHub Pages.
Before the artifact build, deployment runs the dependency audit, lint, and unit
tests, and the build job runs the production build. The production browser
suite runs in `.github/workflows/checks.yml` on pull requests into `master` or
`nightly` and on pushes to `nightly`. On pushes to `master` it runs in the
Deploy workflow instead, as its own job, in parallel with the rest of the
pipeline. Deployment depends on both the build and that browser job, so a
failed or cancelled verification or browser suite prevents deployment.

Verification and artifact build both check out the event's immutable
`github.sha`, including when a branch advances during a run. Pull requests
verify their synthetic merge commit; deployment verifies the commit for its
push, manual run, or scheduled run, independent of any earlier PR result.

Successful local checks do not establish a successful Actions run. Runner
availability, billing, and the Pages environment can still prevent deployment.

## Social preview

Open Graph and Twitter large-image cards use the checked-in 1200 x 630 PNG
`public/share-cards/luinbytes-dev-ridge.png`.

Edit the layout in `scripts/share-card.html`. After setting up Playwright,
regenerate the PNG and run the browser suite.

```bash
.venv/bin/python scripts/generate-share-card.py
PATH="$PWD/.venv/bin:$PATH" npm run test:e2e
```

The generator renders offline with local fonts and checks a 32px text-safe
inset. Review the PNG at full size and at typical embed size. The browser suite
checks the exported metadata and image dimensions. Vite copies the checked-in
PNG into the static export.

## Credits

- Built by Lu
- Powered by caffeine and spite

## Security and page loading

Home, privacy, and the 404 page have separate HTML and client entries. Vite generates
their stylesheet and preload links. Run `node scripts/measure-page-assets.mjs`
after a build to inspect each page's initial uncompressed JavaScript and CSS.

Each production page contains a meta Content Security Policy. The policy limits
scripts, styles, and images to the same origin and connections to the same
origin plus `https://api.github.com`. It blocks inline JavaScript and inline
style elements and attributes, embedded frames, plugins, workers, media,
manifests, and form submissions, and requires Trusted Types for script sinks
such as `innerHTML`. Every page also carries
`<meta name="referrer" content="no-referrer">`. The site loads no third-party
scripts, styles, or fonts, so it needs no subresource integrity hashes.
A meta policy cannot set `frame-ancestors`, so framing protection depends on
the response headers below.

The local preview sends the full CSP from `scripts/security-policy.mjs` plus
`frame-ancestors 'none'`, `X-Frame-Options: DENY`,
`X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`.
It runs over HTTP and sends no HSTS header.

GitHub Pages serves the static export through Cloudflare. On 9 November 2026 at
09:04:41 UTC, fresh public GET and HEAD samples for `/` and `/privacy` returned
`Content-Security-Policy: frame-ancestors 'none'`, `X-Frame-Options: DENY`,
`X-Content-Type-Options: nosniff`, and
`Strict-Transport-Security: max-age=86400`. Both pages retained the full meta CSP.
Production therefore has a response CSP limited to framing plus the full meta
policy, while preview also sends the full policy as a response header.
The QA report did not record production `Referrer-Policy`, so response header parity
with preview's `no-referrer` is unverified. See the [dated public header evidence and policy
differences](docs/security-headers.md) for earlier observations and coverage limits.

On 9 December 2026, `https://luinbytes.dev/` sent the same response security
headers and no `Referrer-Policy`, `Permissions-Policy`, or cross-origin isolation
headers. GitHub Pages reported `https_enforced: false` and no certificate for the
custom domain. Cloudflare redirects visitors from HTTP to HTTPS, but the Pages
origin answered plain HTTP for `luinbytes.dev` with 200 and its HTTPS certificate
did not cover the domain, so the Cloudflare-to-GitHub hop may be unencrypted.
These headers and that hop are configured in Cloudflare and GitHub Pages
settings, not in this repository.

Pull requests and pushes to `nightly` run dependency auditing, lint, unit tests,
and the production browser suite. Deployment actions use pinned commits, and
only the deployment job receives Pages write and identity-token permissions.

<p align="center">
  <a href="https://luinbytes.dev"><img src=".github/luinbytes-88x31.gif" width="88" height="31" alt="luinbytes.dev"></a>
</p>
