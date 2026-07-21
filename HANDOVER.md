# Ming Far Glass & Aluminium Website — Engineering Handover

A single document for an engineer taking over this project: what it is, how it
is built, how to run and deploy it, and what to check before a release.
User-facing quick start lives in [SETUP.md](SETUP.md); this file goes deeper
into architecture and operations.

> Environment-specific values (server address, SSH key location, deploy
> one-liners) are deliberately **not** in this public document. They live in
> `HANDOVER.private.md`, which is gitignored — obtain it from the project
> owner.

---

## 1. Project overview

A trilingual (EN/MS/ZH) marketing site for Ming Far Glass & Aluminium, a
Malaysian glass/aluminium/picture-framing workshop. Public visitors browse a
photo gallery of past work and submit a contact form (name + phone + optional
email/message). The shop owner logs into `/admin.html` to upload new work
photos, manage the gallery, view/call back customer enquiries, and — as of
2026-07 — see visitor analytics (rough location, device, pages viewed) to
gauge geographic interest.

## 2. Technology stack

| Layer | Technology |
|---|---|
| Backend | Node.js, Express 4 |
| Storage | Flat JSON file (`data/db.json`) — no database server |
| Sessions | `express-session` (in-memory store; single-instance only) |
| Auth | `bcryptjs` password hashing, session-cookie admin login |
| File uploads | `multer` (gallery photos, disk storage) |
| Visitor geolocation | `geoip-lite` (offline MaxMind-Lite lookup — no visitor data sent to a third party) |
| Frontend | Static HTML/CSS/vanilla JS, no build step, no framework |
| Deployment | Plain Node process under systemd — no Docker |

## 3. Architecture summary

```
Browser
  │ HTTPS
  ▼
Cloudflare — proxied DNS, TLS (Flexible mode), CDN, sets CF-Connecting-IP
  │ HTTP
  ▼
Host nginx on the VM — reverse proxy → 127.0.0.1:3000
  │
  ▼
systemd service "glass-website" — node server.js (Express)
  ├─ data/db.json  (admin creds, gallery metadata, leads, visit log)
  └─ uploads/      (gallery photo files)
```

The same VM also hosts an unrelated project. Its nginx vhost and systemd unit
are separate — never touch them from here, and vice versa.

### Key design decisions

1. **No database server, on purpose.** Traffic and data volume are small
   (single shop, hundreds of visits/enquiries at most); a JSON file keeps
   ops trivial. `loadDb()`/`saveDb()` in `server.js` read/write the whole
   file synchronously on every mutation — acceptable at this scale, would
   need revisiting if traffic grew substantially.
2. **Visitor location: live lookup with an offline fallback.** IP →
   city/region/country calls `ip-api.com` (better state/city resolution for
   Malaysia than the bundled offline dataset — correctly resolves state, e.g.
   "Selangor"), falling back to `geoip-lite` on failure/timeout/rate-limit.
   `ip-api.com`'s free tier is HTTP only (not HTTPS) and was chosen over
   `ipapi.co` after `ipapi.co`'s free tier turned out to silently rate-limit
   Node server-side clients specifically — both `fetch` and Node's core
   `https` module got blocked while `curl` from the same host succeeded,
   most likely TLS-fingerprint-based anti-scraping to push users to a paid
   plan; `ip-api.com` has no such issue and a more generous no-signup quota
   (45 req/min). The lookup runs **after** the response is already sent
   (`enrichVisitGeo()` in `server.js`, not awaited in the request path) so it
   never adds latency to a visitor's page load, and it patches the stored
   visit record once resolved. This means visitor IPs ARE shared with
   `ip-api.com` for this purpose — disclosed in the admin Visitors tab copy.
   Private/loopback IPs skip the live lookup entirely (`PRIVATE_IP_RE`).
6. **Bot/scanner traffic is logged separately, not discarded.** Discovered in
   production that internet background-noise bot scanning for exposed
   secrets (`/.env`, `/.aws/credentials`, `/actuator/env`, etc.) made up
   **75% of logged "visits"** (180 of 238) — those requests all correctly
   404 (no `.env` file exists on the server; only `public/` is served), so
   nothing was ever exposed, but they were badly polluting the real-visitor
   analytics. `isLikelyBot()` in `server.js` classifies each logged GET
   request: no User-Agent, a UA matching `BOT_UA_RE` (curl, python-requests,
   headless browsers, known crawlers, etc.), or a path outside
   `LOGGED_PAGES` (`/` and `/index.html` — this is a single-page site, so a
   human never navigates anywhere else) all route to `db.botTraffic`
   (capped separately at `MAX_BOT_VISITS = 2000`) instead of `db.visits`.
   Bot entries get offline-only geo (`offlineGeo()`, not the live lookup —
   no need to spend that quota on scan traffic). The admin Visitors tab
   shows both as separate tables so real customer analytics stay clean while
   scan activity is still visible. If new real pages are added later, add
   them to `LOGGED_PAGES`.
   Also discovered a live Log4Shell/JNDI injection probe (`${${env:...}ndi...}`
   in the Referer header) that hit `/` with a normal Chrome UA — passed the
   UA/path checks and landed in real visitor data. Not exploitable here (this
   app is Node, not Java/Log4j) but confirmed the classifier needed a payload
   check, not just UA/path. `ATTACK_PAYLOAD_RE` now flags common
   injection/exploit markers (`${`, `<script`, `union select`, path traversal,
   `/etc/passwd`, etc.) in the UA or referrer as bot traffic — `\$\{` alone
   catches Log4Shell even through `${env:...}` obfuscation, since a real
   referrer never contains a literal `${`.
3. **Cloudflare-aware IP detection, with header validation.** `clientIp()` in
   `server.js` prefers the `CF-Connecting-IP` header (set by Cloudflare to
   the true visitor IP) over `req.ip`, since the VM sits behind both
   Cloudflare and nginx. `app.set('trust proxy', true)` is required for
   `req.ip` to be usable as a fallback. The header is validated with
   `net.isIP()` before being trusted — anyone who connects to the origin
   directly can forge it with arbitrary text (caught in production: an
   attacker set it to a Log4Shell payload, which would otherwise have been
   stored verbatim as the visitor's IP). The origin is also firewalled at
   the VM level to only accept web traffic from Cloudflare's own IP ranges,
   so direct connections like that shouldn't reach the app at all anymore —
   see `HANDOVER.private.md` for the firewall setup; this validation stays
   as defense-in-depth regardless.
4. **Visit log is capped** (`MAX_VISITS = 5000` in `server.js`) — oldest
   entries are trimmed on write so `db.json` can't grow unbounded.
5. **`geoip-lite@2.0.3` is pinned exactly** (not `^2.0.3`) in
   `package.json`. Its `engines` field claims Node ≥24, but it runs fine on
   the Node 20 this project (and its production VM) actually uses — pinning
   avoids an untested future minor/patch bump silently requiring a real
   Node 24 feature.
7. **Time-on-page via a stamped visit id, not request correlation.** `/` and
   `/index.html` are served through a dedicated route (`server.js`) instead
   of the static middleware, specifically so the just-logged visit's `id`
   can be injected into the HTML as `window.__VISIT_ID__` before it's sent.
   `public/js/main.js` starts a timer on load and reports elapsed seconds via
   `navigator.sendBeacon('/api/visit-duration', ...)` on `visibilitychange`
   (tab hidden) or `pagehide` (navigating away/closing) — `sendBeacon` is used
   specifically because it reliably fires even as the page is being torn
   down, unlike a normal `fetch`. Bot-classified requests get no id, so the
   tracking script does nothing for them — this was the simpler alternative
   to trying to correlate a separate beacon request back to its page-load by
   IP/time proximity, which would be racy with multiple simultaneous visitors.
   The endpoint takes an arbitrary `{id, seconds}` with no auth, but `id`s are
   `crypto.randomUUID()` (unguessable) and `seconds` is clamped
   (`MAX_TRACKED_SECONDS`), so abuse only ever inflates one already-anonymous
   visit's duration — low enough impact not to warrant more than that.
8. **Top locations render as a Chart.js horizontal bar chart** (loaded via
   CDN in `admin.html`, only on the admin page — never shipped to public
   visitors). Two non-obvious Chart.js gotchas hit during development, both
   in `renderLocationsChart()` in `admin.js`: (a) the chart is often first
   created while its tab panel is still `display: none` (Visitors isn't the
   default tab), which sizes the canvas to 0×0 — calling `.update()` or even
   an explicit `.resize()` on the existing instance does **not** reliably
   recover from this, so the chart is destroyed and rebuilt from scratch on
   every load instead (cheap at ≤15 bars); (b) Chart.js draws horizontal-bar
   array index 0 at the **top**, not the bottom — feed it data already
   sorted highest-first, don't reverse it.
9. **New vs. returning visitors via a persistent localStorage id, reported
   through the same stamped-id pattern as time-on-page.** `main.js` reads/
   creates `localStorage.mfVisitorId` (a `crypto.randomUUID()`, not a
   cookie, no fingerprinting) and POSTs it with `window.__VISIT_ID__` to
   `/api/visit-identify`, which stamps `visit.visitorId` and computes
   `visit.isReturning` by checking whether that `visitorId` already appears
   on any *other* stored visit. A visitor's first-ever visit stays
   `isReturning: false` on that record permanently — it's the identity that
   becomes "returning" on their next visit, not retroactively their first
   one. `uniqueVisitors` now dedupes on `visitorId ?? ip` instead of `ip`
   alone, since IP alone both undercounts (shared mobile-carrier IPs) and
   overcounts (same person on wifi then mobile) — falls back to `ip` for
   visits from before this feature existed or where the identify beacon
   never landed (JS blocked). "Returning visitors" in the summary counts
   unique *identities* with at least one `isReturning: true` visit, not raw
   pageviews, so one person visiting 5 times today is 1 returning visitor.
10. **Traffic sources are classified at read time, not stored.**
    `classifyReferrer()` in `server.js` buckets each visit's already-stored
    `referrer` into Google/Facebook/WhatsApp/etc. (substring match on
    hostname — deliberately loose, this is analytics not a security
    boundary), `Direct` for no referrer, `Internal` for same-host referrers
    (e.g. admin clicking "View Website" — not real acquisition, so it's
    excluded from the `topSources` breakdown entirely), or the raw hostname
    for anything unrecognized. Because it's computed from data already on
    every visit record rather than something a beacon has to report, it
    applies retroactively to visits recorded before this feature existed —
    unlike time-on-page/visitor-id, no historical data is "unknown" here.
    Rendered with the same `renderBarChart()` helper as Top locations
    (`admin.js`), now shared between both charts.
11. **Conversion tracking answers "did this visit lead to contact", not
    just "did they browse".** Three actions count as a conversion — phone
    click (`a[href^="tel:"]`), WhatsApp click (`a[href*="wa.me"]`), and a
    successful contact-form submit — each reported via the same stamped-
    `window.__VISIT_ID__` pattern as time-on-page/visitor-id, appended to
    `visit.conversions` (an array, not a single flag, so a visit that both
    called *and* submitted the form keeps both events — `{type,
    timestamp}` each). "Conversion rate" in the summary is per-visit
    (`conversions.length > 0`), not per-click, so two calls from the same
    visit still count as one converting visit; `conversionsByType` counts
    raw click/submit events instead, since "14 WhatsApp clicks" is the more
    useful engagement number there. `topConvertingLocations` mirrors
    `topLocations` but scoped to converted visits only — directly answers
    "which state actually reaches out", not just "which state looks" —
    rendered as a third chart alongside Top locations/Top sources. The
    `/api/visit-conversion` endpoint takes no message or contact details,
    only `{id, type}` — the actual enquiry content still only ever reaches
    `/api/contact` → `db.leads`, entirely separate from this.

## 4. Folder structure

```
server.js            Express app: public API, admin API, static file serving,
                      visit-logging middleware, tiny JSON "database"
seed.js               Optional one-time script to pre-load gallery photos
public/
  index.html          Public site (single page, i18n via data attributes)
  admin.html           Admin dashboard (login, upload, gallery, leads, visitors, settings)
  css/style.css        Public site styles
  css/admin.css         Admin dashboard styles
  js/main.js            Public site behavior
  js/effects.js          Scroll/nav effects (incl. mobile nav-backdrop handling)
  js/i18n.js             EN/MS/ZH translation dictionaries + language switch
  js/admin.js            Admin dashboard behavior (fetch calls to /api/admin/*)
data/                 Gitignored. db.json: admin creds, gallery, leads, visits
uploads/              Gitignored. Uploaded gallery photo files
```

## 5. Setup (local development)

```bash
npm install        # first time only
node seed.js        # optional: pre-loads the gallery with shop photos
npm start           # http://localhost:3000
```

No environment variables are required to boot. First run creates the admin
account (`admin` / `admin123` by default — see SETUP.md to change it).

## 6. Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `ADMIN_PASSWORD` | Optional | Sets the initial admin password (only read on first run, before `data/db.json` exists) |
| `SESSION_SECRET` | Recommended in production | Without it, a random secret is generated per process start, invalidating sessions on every restart |
| `PORT` | Optional | Defaults to 3000 |

## 7. Deployment

No Docker, no CI/CD pipeline — a plain Node process managed by systemd. There
is no git checkout on the VM; deploys are a file transfer of the changed
source (excluding `node_modules/`, `data/`, `uploads/`) followed by
`npm install` and a service restart. See `HANDOVER.private.md` for the exact
one-liners (VM address, key, paths).

After deploying, verify:

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://<your-domain>/     # 200
```

And check the admin panel loads and the Visitors tab shows a fresh entry
after a manual visit to the site.

## 8. Testing

There is no automated test suite. Verification is manual: run locally, click
through the public site and the admin dashboard (login, upload, gallery
delete, leads, visitors, change password), then repeat smoke checks after
deploying.

## 9. Known limitations

- **Single instance by design** — in-memory session store and a flat JSON
  file mean this cannot be horizontally scaled without rework.
- **City-level geolocation is best-effort.** `geoip-lite`'s free dataset has
  good country-level accuracy but inconsistent city-level coverage outside
  the US — expect blank `city`/`region` for a meaningful fraction of
  visitors, especially in Malaysia. Treat "Top locations" as directional,
  not precise.
- **No automated backups** beyond whatever the host/VM snapshot policy
  provides — `data/` and `uploads/` are the entire state; back them up
  manually before risky changes.
- **`admin123` fallback password** in `server.js` is a source-level default
  only used if `ADMIN_PASSWORD` isn't set before first run; the live admin
  password should always be changed via the Settings tab.

## 10. Troubleshooting

- **Visitors tab shows "Unknown" location for every entry** — likely testing
  from `localhost` or a private/reserved IP range, which has no geo data.
  Real public visitor IPs resolve correctly (verified against production
  traffic through Cloudflare).
- **New npm dependency doesn't take effect after deploy** — confirm
  `npm install` ran on the VM (not just locally) and the systemd service was
  restarted (`sudo systemctl restart glass-website`), not just the files
  copied.
- **Session invalidated after every deploy/restart** — set a stable
  `SESSION_SECRET` in the systemd unit's environment; without it a new
  random secret is generated per process start.

## 11. Release checklist

- [ ] Tested locally: public site loads, contact form submits, admin login
      works, new feature behaves as expected
- [ ] No secrets in `git status` / staged diff before any push (check
      `data/`, `.env`, `*.ppk` are not tracked)
- [ ] Deployed files exclude `node_modules/`, `data/`, `uploads/`
- [ ] `npm install` run on the VM if `package.json` changed
- [ ] Service restarted and `systemctl status glass-website` shows active
- [ ] Post-deploy smoke: site loads over HTTPS, admin panel reachable
