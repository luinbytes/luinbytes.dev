# Public response headers

The local preview and the live site send different security headers. This page
lists both, for issue [#88](https://github.com/luinbytes/luinbytes.dev/issues/88).

The live values come from GET requests on 27 December 2026 to `/`, `/privacy`,
`/patter/privacy.html` and a route that does not exist. All four sent the same
headers.

| Policy | Local preview | Live site |
| --- | --- | --- |
| Content-Security-Policy | `contentSecurityPolicy` from `scripts/security-policy.mjs`, plus `frame-ancestors 'none'` | See below |
| X-Frame-Options | `DENY` | `DENY` |
| X-Content-Type-Options | `nosniff` | `nosniff` |
| Referrer-Policy | `no-referrer` | `strict-origin-when-cross-origin` |
| Strict-Transport-Security | Not sent (HTTP) | `max-age=31536000; includeSubDomains` |
| Permissions-Policy | Not sent | `camera=(), microphone=(), geolocation=(), payment=(), usb=()` |

The live response CSP also has `frame-ancestors 'none'`. It differs from the
preview's in these ways:

- `img-src` also allows `data:`.
- `base-uri` and `form-action` are `'self'`, not `'none'`.
- It has no `frame-src`, `worker-src`, `manifest-src`, `media-src` or
  `require-trusted-types-for`.

Home, privacy and the 404 page also carry the full `contentSecurityPolicy` and
`no-referrer` as meta tags, so the stricter policy applies there too.
`/patter/privacy.html` has neither tag, so only the response headers cover it.
A meta CSP cannot set `frame-ancestors`; the response header does that.

If `scripts/security-policy.mjs` changes, check the Cloudflare policy as well.

To repeat the check, run these commands for each route:

```bash
curl --silent --show-error --dump-header - --output /dev/null https://luinbytes.dev/privacy
curl --silent --show-error --head https://luinbytes.dev/privacy
```

## Hosting boundary

The Pages workflow uploads static files from `out`. It does not run
`scripts/serve-preview.mjs` in production. GitHub Pages has no supported custom
response header configuration. Adding `_headers`, `.htaccess`, or headers to the
local Node server does not configure Pages responses. See
[GitHub's response about custom headers](https://github.com/orgs/community/discussions/54257).
Cloudflare supports [response header transforms](https://developers.cloudflare.com/rules/transform/response-header-modification/),
but this repository does not hold the account's rules.

## Email links without JavaScript

`privacy.html` places `<!--email_off-->` and `<!--/email_off-->` outside the
React root. Cloudflare skips email obfuscation within these markers,
so the exported links retain their `mailto:` targets. Cloudflare also skips
obfuscation with `Cache-Control: no-transform`, which requires a production
response header. [Cloudflare Email Address Obfuscation docs](https://developers.cloudflare.com/waf/tools/scrape-shield/email-address-obfuscation/)

To disable email obfuscation across the zone, open `luinbytes.dev` in the
Cloudflare dashboard. Go to **Security > Settings**, filter by **Client-side
abuse**, and switch **Email Address Obfuscation** to **Off**.

To scope the setting to `luinbytes.dev`, go to **Rules > Overview** and select
**Create rule > Configuration Rule**. Match `http.host eq "luinbytes.dev"` and
set **Email Obfuscation** to **Off**. [Cloudflare configuration rules](https://developers.cloudflare.com/rules/configuration-rules/create-dashboard/)
