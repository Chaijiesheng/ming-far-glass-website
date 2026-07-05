# Ming Far Glass & Aluminium — Website

A marketing website for a family-run glass & aluminium fabrication workshop, built to turn visitors into phone calls. No database server required — a single Node.js/Express app stores everything in a JSON file and serves the site, an admin dashboard, and a public API.

**Live site:** https://mingfartrading.dpdns.org

## Features

- **Cinematic homepage** — full-screen photo slideshow hero with Ken Burns motion, floating glass-shard particles, scroll-reveal animations, 3D-tilting service cards, and animated stat counters
- **Trilingual** — instant English / Bahasa Malaysia / 中文 switching with no page reload, remembered per visitor
- **Photo gallery with lightbox** — keyboard and swipe-friendly, prev/next navigation
- **Lead capture** — a contact form that stores enquiries (name, phone, email, message) for the shop owner to call back
- **Admin dashboard** — password-protected page to upload new work photos, manage the gallery, and view/manage customer enquiries — no code or file access needed
- **Mobile-first responsive design** — dedicated hamburger navigation, compact card layouts, and touch-friendly controls on phones, without changing the desktop experience
- **Floating WhatsApp button** for one-tap contact
- Respects `prefers-reduced-motion` for accessibility

## Tech stack

- **Backend:** Node.js, Express, express-session, multer (photo uploads), bcryptjs (password hashing)
- **Frontend:** Vanilla HTML/CSS/JS — no build step, no framework
- **Storage:** Flat JSON file (`data/db.json`) + local `uploads/` folder for images
- **Deployment:** systemd service behind an nginx reverse proxy, fronted by Cloudflare (free TLS/CDN)

## Quick start

```bash
git clone https://github.com/Chaijiesheng/ming-far-glass-website.git
cd ming-far-glass-website
npm install
node seed.js     # optional: pre-loads the gallery with sample work photos
npm start
```

Then open:

- Website: http://localhost:3000
- Admin dashboard: http://localhost:3000/admin.html (default login `admin` / `admin123` — **change this immediately**, see [SETUP.md](SETUP.md))

## Project structure

```
public/
  index.html        Public marketing site
  admin.html         Admin dashboard
  css/                Styles (style.css = site, admin.css = dashboard)
  js/
    i18n.js           Translation strings + language switcher
    main.js           Gallery loading, lightbox, contact form
    effects.js         Hero slideshow, animations, mobile nav
server.js             Express app: public API + session-protected admin API
seed.js               One-time helper to seed the gallery with sample photos
data/, uploads/       Runtime data (git-ignored — created on first run)
```

## Configuration

Set these environment variables before first run to customize the initial setup:

| Variable | Purpose | Default |
|---|---|---|
| `PORT` | Port the app listens on | `3000` |
| `ADMIN_PASSWORD` | Initial admin password (only used the very first time `data/db.json` is created) | `admin123` |
| `SESSION_SECRET` | Secret used to sign admin session cookies — set a long random value in production | random per restart |

Full setup, deployment, and day-to-day operation notes (backups, changing the admin password, going live) are in [SETUP.md](SETUP.md).

## License

This project was built for a specific business and is shared for reference/portfolio purposes.
