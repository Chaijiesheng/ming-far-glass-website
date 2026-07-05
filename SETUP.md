# Ming Far Glass & Aluminium — Website

A simple website for the shop with:

- **Public page** (`/`) — services, gallery of work photos, and a contact form where customers leave their name and phone number.
- **Admin page** (`/admin.html`) — the shop owner logs in to upload work photos and view/call back customer enquiries.

No external database needed — everything is stored in `data/db.json` and uploaded photos in `uploads/`.

## Getting started

```bash
npm install        # first time only
node seed.js       # optional, first time only: pre-loads the gallery with shop photos
npm start          # starts the site at http://localhost:3000
```

Then open:

- Website: http://localhost:3000
- Admin: http://localhost:3000/admin.html

## Admin login

- Username: `admin`
- Password: `admin123` (default)

**Change the password right away** from the admin page → Settings tab. To pick a different initial password, set the `ADMIN_PASSWORD` environment variable before the first run (before `data/db.json` is created).

## Where things are stored

| What | Where |
|---|---|
| Customer enquiries & gallery info | `data/db.json` |
| Uploaded photos | `uploads/` |

Back up those two locations and you have everything.

## Things to update before going live

1. **Shop address, phone number, and opening hours** — in `public/js/i18n.js`, look for the `contact.address`, `contact.call` (the phone link is also hardcoded in `public/index.html`, search for `tel:`), and `contact.hours` keys in each language (`en`, `ms`, `zh`).
2. Set a strong `SESSION_SECRET` environment variable in production, e.g. `SESSION_SECRET=<random text> npm start`, so admin logins survive server restarts.

## Live deployment

The production site runs on an Oracle Cloud VM as a systemd service (`glass-website`) behind an nginx reverse proxy, with Cloudflare in front for TLS and CDN. See the deployment history in this project's chat log for the exact steps (Node 20 via `dnf`, nginx reverse-proxy config, SELinux `restorecon`/`setsebool` for the proxy and service unit, firewalld rules for HTTP/HTTPS).
