const path = require('path');
const fs = require('fs');
const net = require('net');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const geoip = require('geoip-lite');

const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const UPLOAD_DIR = path.join(__dirname, 'uploads');
const MAX_VISITS = 5000; // cap stored visit log so db.json can't grow unbounded
const MAX_BOT_VISITS = 2000; // separate, smaller cap for bot/scanner traffic

// ---------------------------------------------------------------------------
// Tiny JSON file database
// ---------------------------------------------------------------------------
function loadDb() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    const defaultPassword = process.env.ADMIN_PASSWORD || 'admin123';
    const db = {
      admin: {
        username: 'admin',
        passwordHash: bcrypt.hashSync(defaultPassword, 10)
      },
      gallery: [],
      leads: [],
      visits: [],
      botTraffic: []
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
    console.log('First run: created admin account (username "admin", password "' + defaultPassword + '").');
    console.log('Change it by setting ADMIN_PASSWORD before first run, or delete data/db.json to reset.');
    return db;
  }
  const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  if (!db.visits) db.visits = []; // migrate older db.json files that predate visit tracking
  if (!db.botTraffic) db.botTraffic = []; // migrate older db.json files that predate bot separation
  return db;
}

function saveDb(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

const db = loadDb();

// ---------------------------------------------------------------------------
// App setup
// ---------------------------------------------------------------------------
const app = express();
app.set('trust proxy', true); // site runs behind nginx + Cloudflare in production; needed for req.ip
app.use(express.json());
app.use(session({
  secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, maxAge: 8 * 60 * 60 * 1000 } // 8 hours
}));

function requireAdmin(req, res, next) {
  if (req.session && req.session.isAdmin) return next();
  res.status(401).json({ error: 'Not logged in' });
}

// ---------------------------------------------------------------------------
// Visit logging. This is a single-page site, so a real visitor only ever
// requests "/" or "/index.html" via a real browser. Anything else (paths like
// /.env, /.aws/credentials, /success.txt, or a request from a script/crawler
// UA even on "/") is internet background-noise bot/scanner traffic, not a
// customer — it's kept, but routed into a separate bot log instead of
// polluting the real visitor analytics.
// ---------------------------------------------------------------------------
const LOGGED_PAGES = new Set(['/', '/index.html']);
const STATIC_ASSET_RE = /\.(css|js|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|map|json)$/i;
const BOT_UA_RE = /bot|crawl|spider|slurp|curl\/|wget\/|python-requests|python-urllib|scrapy|headless|phantomjs|selenium|puppeteer|playwright|go-http-client|okhttp|libwww-perl|httpclient|axios\/|node-fetch|postman|insomnia|masscan|nmap|nikto|sqlmap|dirbuster|gobuster|zgrab|censys|shodan/i;
// Exploit/injection payloads that attackers stuff into headers (Referer, User-Agent) rather
// than the path — a legit browser never sends any of these. `\$\{` alone catches Log4Shell/JNDI
// probes even when obfuscated with ${env:...} substitution tricks, since real referrers/UAs
// never contain a literal "${". This app isn't Java/Log4j so none of these are exploitable here
// — they're just internet-wide scanner noise that would otherwise slip into real visitor data.
const ATTACK_PAYLOAD_RE = /\$\{|<script|union\s+select|\.\.\/\.\.\/|\/etc\/passwd|base64_decode|eval\(|javascript:|onerror=|onload=|jndi:/i;

function isLikelyBot(ua, path, referrer) {
  if (!ua) return true; // real browsers always send a User-Agent
  if (BOT_UA_RE.test(ua)) return true;
  if (!LOGGED_PAGES.has(path)) return true; // no human navigates to a made-up path
  if (ATTACK_PAYLOAD_RE.test(ua) || ATTACK_PAYLOAD_RE.test(referrer)) return true;
  return false;
}

function clientIp(req) {
  // Cloudflare sets this to the real visitor IP regardless of proxy hops in between —
  // but anyone who connects to the origin directly (its IP is not secret) can forge this
  // header with arbitrary text, so it must be validated as a real IP before being trusted.
  // Caught in production: an attacker set it to a Log4Shell/JNDI injection payload, which
  // would otherwise have been stored verbatim as the visitor's "ip".
  const cf = req.headers['cf-connecting-ip'];
  if (cf && net.isIP(cf.trim())) return cf.trim();
  return (req.ip || '').replace(/^::ffff:/, '');
}

function parseUserAgent(ua) {
  ua = ua || '';
  let device = 'Desktop';
  if (/tablet|ipad/i.test(ua)) device = 'Tablet';
  else if (/mobile|iphone|android/i.test(ua)) device = 'Mobile';

  let browser = 'Other';
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/chrome\//i.test(ua)) browser = 'Chrome';
  else if (/safari\//i.test(ua) && !/chrome/i.test(ua)) browser = 'Safari';
  else if (/firefox\//i.test(ua)) browser = 'Firefox';

  return { device, browser };
}

const PRIVATE_IP_RE = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|fc|fe80:)/i;
const geoCache = new Map(); // ip -> { city, region, country }, cached for the process lifetime

// Live lookup for richer state/city data than the offline dataset gives for Malaysia.
// Best-effort: on failure/timeout/rate-limit, the offline geoip-lite fallback is used instead.
// Uses ip-api.com (HTTP only on the free tier) rather than an HTTPS provider like ipapi.co —
// ipapi.co's free tier silently rate-limits server-side Node clients (fetch and the core
// https module both got blocked while curl succeeded, most likely TLS-fingerprint based)
// while ip-api.com works cleanly and has a more generous no-signup quota (45 req/min).
async function lookupGeoLive(ip) {
  if (geoCache.has(ip)) return geoCache.get(ip);
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch('http://ip-api.com/json/' + encodeURIComponent(ip), { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    if (data.status !== 'success') return null; // e.g. rate-limited or invalid IP
    const geo = { city: data.city || '', region: data.regionName || '', country: data.countryCode || '' };
    geoCache.set(ip, geo);
    return geo;
  } catch {
    return null; // network error/timeout — fall back to offline lookup, don't cache the failure
  }
}

function offlineGeo(ip) {
  const geo = geoip.lookup(ip);
  return geo ? { city: geo.city || '', region: geo.region || '', country: geo.country || '' } : null;
}

// Enriches a visit's location after the response has already been sent, so the
// external lookup never adds latency to the visitor's page load.
async function enrichVisitGeo(visitId, ip) {
  const geo = (await lookupGeoLive(ip)) || offlineGeo(ip);
  if (!geo) return;
  const visit = db.visits.find(v => v.id === visitId);
  if (!visit) return; // trimmed by the MAX_VISITS cap already
  visit.city = geo.city;
  visit.region = geo.region;
  visit.country = geo.country;
  saveDb(db);
}

function logVisit(req) {
  const ip = clientIp(req);
  const ua = req.headers['user-agent'] || '';
  const referrer = (req.headers['referer'] || req.headers['referrer'] || '').slice(0, 300);
  const { device, browser } = parseUserAgent(ua);
  const bot = isLikelyBot(ua, req.path, referrer);
  const visit = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    ip,
    city: '',
    region: '',
    country: '',
    page: req.path,
    referrer,
    device,
    browser,
    duration: null, // seconds spent on the page; filled in later by /api/visit-duration, if reported
    visitorId: null, // persistent localStorage id; filled in later by /api/visit-identify, if reported
    isReturning: null, // true/false once identified; null if never identified (JS blocked, bot, etc.)
    conversions: [] // { type: 'phone'|'whatsapp'|'form', timestamp } — appended by /api/visit-conversion
  };

  if (bot) {
    // Offline lookup only for bot traffic — fast, free, no need to spend the
    // live-lookup quota on scan traffic where precision doesn't matter.
    const geo = ip ? offlineGeo(ip) : null;
    if (geo) Object.assign(visit, geo);
    db.botTraffic.push(visit);
    if (db.botTraffic.length > MAX_BOT_VISITS) db.botTraffic.splice(0, db.botTraffic.length - MAX_BOT_VISITS);
    saveDb(db);
    return null;
  }

  db.visits.push(visit);
  if (db.visits.length > MAX_VISITS) db.visits.splice(0, db.visits.length - MAX_VISITS);
  saveDb(db);
  if (ip && !PRIVATE_IP_RE.test(ip)) enrichVisitGeo(visit.id, ip);
  return visit.id;
}

app.use((req, res, next) => {
  if (req.method === 'GET' && !LOGGED_PAGES.has(req.path) && !req.path.startsWith('/api') &&
      !req.path.startsWith('/admin') && !req.path.startsWith('/uploads') && !STATIC_ASSET_RE.test(req.path)) {
    logVisit(req);
  }
  next();
});

// "/" and "/index.html" are served through a route (not the static middleware below) so the
// just-created visit id can be stamped into the page — main.js reads window.__VISIT_ID__ to
// report time-on-page back via /api/visit-duration. Bot-classified requests get no id (null),
// so the tracking script simply does nothing for them.
app.get(['/', '/index.html'], (req, res) => {
  const visitId = logVisit(req);
  fs.readFile(path.join(__dirname, 'public', 'index.html'), 'utf8', (err, html) => {
    if (err) return res.status(500).end();
    const tagged = visitId
      ? html.replace('<head>', '<head>\n  <script>window.__VISIT_ID__ = ' + JSON.stringify(visitId) + ';</script>')
      : html;
    res.type('html').send(tagged);
  });
});

app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(UPLOAD_DIR));

// Image uploads: images only, max 10 MB
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const safeExt = (path.extname(file.originalname) || '.jpg').toLowerCase();
    cb(null, Date.now() + '-' + crypto.randomBytes(4).toString('hex') + safeExt);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (/^image\/(jpeg|png|gif|webp)$/.test(file.mimetype)) return cb(null, true);
    cb(new Error('Only image files (jpg, png, gif, webp) are allowed'));
  }
});

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------
app.get('/api/gallery', (req, res) => {
  res.json(db.gallery.slice().reverse());
});

app.post('/api/contact', (req, res) => {
  const { name, phone, email, message } = req.body || {};
  if (!name || !name.trim() || !phone || !phone.trim()) {
    return res.status(400).json({ error: 'Please provide your name and phone number.' });
  }
  const lead = {
    id: crypto.randomUUID(),
    name: String(name).trim().slice(0, 100),
    phone: String(phone).trim().slice(0, 40),
    email: String(email || '').trim().slice(0, 100),
    message: String(message || '').trim().slice(0, 2000),
    createdAt: new Date().toISOString()
  };
  db.leads.push(lead);
  saveDb(db);
  res.json({ ok: true });
});

const MAX_TRACKED_SECONDS = 4 * 60 * 60; // clamp — a beacon reporting longer than this is bogus

app.post('/api/visit-duration', (req, res) => {
  const { id, seconds } = req.body || {};
  const s = Number(seconds);
  if (typeof id !== 'string' || !Number.isFinite(s) || s < 0) return res.status(400).end();
  const visit = db.visits.find(v => v.id === id);
  if (visit) {
    visit.duration = Math.min(Math.round(s), MAX_TRACKED_SECONDS);
    saveDb(db);
  }
  res.status(204).end();
});

app.post('/api/visit-identify', (req, res) => {
  const { id, visitorId } = req.body || {};
  if (typeof id !== 'string' || typeof visitorId !== 'string' || !visitorId) return res.status(400).end();
  const cleanId = visitorId.slice(0, 100);
  const visit = db.visits.find(v => v.id === id);
  if (visit) {
    visit.visitorId = cleanId;
    visit.isReturning = db.visits.some(v => v.visitorId === cleanId && v.id !== id);
    saveDb(db);
  }
  res.status(204).end();
});

const CONVERSION_TYPES = new Set(['phone', 'whatsapp', 'form']);

app.post('/api/visit-conversion', (req, res) => {
  const { id, type } = req.body || {};
  if (typeof id !== 'string' || !CONVERSION_TYPES.has(type)) return res.status(400).end();
  const visit = db.visits.find(v => v.id === id);
  if (visit) {
    if (!visit.conversions) visit.conversions = []; // migrate visits recorded before this feature
    visit.conversions.push({ type, timestamp: new Date().toISOString() });
    saveDb(db);
  }
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// Admin API
// ---------------------------------------------------------------------------
app.post('/api/admin/login', (req, res) => {
  const { username, password } = req.body || {};
  if (username === db.admin.username && bcrypt.compareSync(password || '', db.admin.passwordHash)) {
    req.session.isAdmin = true;
    return res.json({ ok: true });
  }
  res.status(401).json({ error: 'Invalid username or password' });
});

app.post('/api/admin/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get('/api/admin/me', (req, res) => {
  res.json({ loggedIn: !!(req.session && req.session.isAdmin) });
});

app.post('/api/admin/change-password', requireAdmin, (req, res) => {
  const { newPassword } = req.body || {};
  if (!newPassword || newPassword.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }
  db.admin.passwordHash = bcrypt.hashSync(newPassword, 10);
  saveDb(db);
  res.json({ ok: true });
});

app.post('/api/admin/upload', requireAdmin, (req, res) => {
  upload.single('image')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: 'No image file received.' });
    const item = {
      id: crypto.randomUUID(),
      filename: req.file.filename,
      caption: String((req.body && req.body.caption) || '').trim().slice(0, 200),
      uploadedAt: new Date().toISOString()
    };
    db.gallery.push(item);
    saveDb(db);
    res.json(item);
  });
});

app.delete('/api/admin/gallery/:id', requireAdmin, (req, res) => {
  const idx = db.gallery.findIndex(g => g.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  const [removed] = db.gallery.splice(idx, 1);
  saveDb(db);
  const filePath = path.join(UPLOAD_DIR, path.basename(removed.filename));
  fs.unlink(filePath, () => {});
  res.json({ ok: true });
});

app.get('/api/admin/leads', requireAdmin, (req, res) => {
  res.json(db.leads.slice().reverse());
});

app.delete('/api/admin/leads/:id', requireAdmin, (req, res) => {
  const idx = db.leads.findIndex(l => l.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  db.leads.splice(idx, 1);
  saveDb(db);
  res.json({ ok: true });
});

function paginate(list, req) {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize, 10) || 20));
  const total = list.length;
  const start = (page - 1) * pageSize;
  return { items: list.slice(start, start + pageSize), total, page, pageSize };
}

// Groups a raw referrer URL into a human-readable traffic source. Computed at read time
// (not stored) so it applies retroactively to every visit ever recorded, not just new ones.
const REFERRER_SOURCE_PATTERNS = [
  ['google', 'Google'],
  ['bing.com', 'Bing'],
  ['duckduckgo', 'DuckDuckGo'],
  ['yahoo', 'Yahoo'],
  ['baidu', 'Baidu'],
  ['facebook', 'Facebook'],
  ['fb.me', 'Facebook'],
  ['instagram', 'Instagram'],
  ['whatsapp', 'WhatsApp'],
  ['wa.me', 'WhatsApp'],
  ['twitter', 'Twitter/X'],
  ['x.com', 'Twitter/X'],
  ['t.co', 'Twitter/X'],
  ['tiktok', 'TikTok'],
  ['linkedin', 'LinkedIn'],
  ['youtube', 'YouTube'],
  ['youtu.be', 'YouTube'],
  ['telegram', 'Telegram'],
  ['t.me', 'Telegram']
];

function classifyReferrer(referrer, siteHost) {
  if (!referrer) return 'Direct';
  let host;
  try {
    host = new URL(referrer).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return 'Direct';
  }
  if (host === siteHost) return 'Internal'; // e.g. admin clicking "View Website" — not real acquisition
  for (const [needle, label] of REFERRER_SOURCE_PATTERNS) {
    if (host.includes(needle)) return label;
  }
  return host; // unrecognized external site — show its hostname as-is
}

function countBy(arr, keyFn) {
  const counts = new Map();
  arr.forEach(item => {
    const key = keyFn(item);
    if (!key) return;
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  return [...counts.entries()]
    .map(([key, total]) => ({ key, count: total }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 15);
}

app.get('/api/admin/visits', requireAdmin, (req, res) => {
  const visits = db.visits;
  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;

  // Prefer the persistent visitorId (localStorage) over IP for identity — IP alone both
  // undercounts (shared mobile-carrier/office IPs) and overcounts (same person on wifi+mobile).
  // Falls back to IP for visits where the client-side identify beacon never landed (JS
  // blocked, or the visit predates this feature).
  const identityKey = v => v.visitorId || v.ip;
  const uniqueVisitors = new Set(visits.map(identityKey)).size;
  const todayCount = visits.filter(v => now - new Date(v.timestamp).getTime() < dayMs).length;
  const weekCount = visits.filter(v => now - new Date(v.timestamp).getTime() < 7 * dayMs).length;

  const topLocations = countBy(visits, v => [v.city, v.region, v.country].filter(Boolean).join(', ') || 'Unknown');
  const deviceBreakdown = countBy(visits, v => v.device);
  const durations = visits.map(v => v.duration).filter(d => typeof d === 'number');
  const avgDuration = durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null;

  // "Internal" (e.g. admin clicking "View Website") isn't a real acquisition channel — excluded
  // here so it doesn't clutter the source breakdown; it's just not what this chart is asking.
  const acquisitionVisits = visits.filter(v => classifyReferrer(v.referrer, req.hostname) !== 'Internal');
  const topSources = countBy(acquisitionVisits, v => classifyReferrer(v.referrer, req.hostname));

  // Returning is tracked per-identity, not per-pageview: someone's first-ever visit stays
  // isReturning:false forever on that record, so an identity counts as returning if ANY of
  // its visits was flagged true (i.e. they came back at least once).
  const returningIdentities = new Map();
  visits.forEach(v => {
    const key = identityKey(v);
    returningIdentities.set(key, (returningIdentities.get(key) || false) || v.isReturning === true);
  });
  const returningVisitors = [...returningIdentities.values()].filter(Boolean).length;

  // Conversion rate is per-visit (did this visit lead to any contact action), not per-click —
  // someone clicking "Call" twice is still one converting visit. conversionsByType counts raw
  // events instead, since "14 WhatsApp clicks" is a more useful engagement number than "9 visits
  // that included a WhatsApp click".
  const convertedVisits = visits.filter(v => v.conversions && v.conversions.length > 0);
  const totalConversions = convertedVisits.length;
  const conversionRate = visits.length ? Math.round((totalConversions / visits.length) * 1000) / 10 : 0;
  const conversionsByType = countBy(visits.flatMap(v => v.conversions || []), c => c.type);
  // Same shape as topLocations, but scoped to visits that actually converted — "who reached
  // out", not just "who looked".
  const topConvertingLocations = countBy(convertedVisits, v => [v.city, v.region, v.country].filter(Boolean).join(', ') || 'Unknown');

  // Filters (all optional, combine with AND)
  let filtered = visits;
  const { device, browser, country, from, to, q, visitor, converted } = req.query;
  if (device) filtered = filtered.filter(v => v.device === device);
  if (browser) filtered = filtered.filter(v => v.browser === browser);
  if (country) filtered = filtered.filter(v => v.country === country);
  if (visitor === 'returning') filtered = filtered.filter(v => v.isReturning === true);
  if (visitor === 'new') filtered = filtered.filter(v => v.isReturning === false);
  if (converted === 'true') filtered = filtered.filter(v => v.conversions && v.conversions.length > 0);
  if (from) {
    const t = new Date(from).getTime();
    if (!Number.isNaN(t)) filtered = filtered.filter(v => new Date(v.timestamp).getTime() >= t);
  }
  if (to) {
    const t = new Date(to).getTime() + dayMs - 1; // include the whole "to" day
    if (!Number.isNaN(t)) filtered = filtered.filter(v => new Date(v.timestamp).getTime() <= t);
  }
  if (q) {
    const needle = String(q).trim().toLowerCase();
    if (needle) {
      filtered = filtered.filter(v =>
        [v.city, v.region, v.country, v.device, v.browser, v.referrer, v.ip, v.page]
          .some(field => (field || '').toLowerCase().includes(needle))
      );
    }
  }

  const { items, total, page, pageSize } = paginate(filtered.slice().reverse(), req);

  res.json({
    summary: {
      totalVisits: visits.length,
      uniqueVisitors,
      returningVisitors,
      todayVisits: todayCount,
      avgDuration,
      weekVisits: weekCount,
      topLocations,
      topSources,
      topConvertingLocations,
      deviceBreakdown,
      totalConversions,
      conversionRate,
      conversionsByType
    },
    filterOptions: {
      devices: [...new Set(visits.map(v => v.device))].filter(Boolean).sort(),
      browsers: [...new Set(visits.map(v => v.browser))].filter(Boolean).sort(),
      countries: [...new Set(visits.map(v => v.country))].filter(Boolean).sort()
    },
    items,
    total,
    page,
    pageSize
  });
});

app.get('/api/admin/bot-visits', requireAdmin, (req, res) => {
  const { items, total, page, pageSize } = paginate(db.botTraffic.slice().reverse(), req);
  res.json({ items, total, page, pageSize, totalAllTime: db.botTraffic.length });
});

app.listen(PORT, () => {
  console.log('Ming Far Glass & Aluminium website running at http://localhost:' + PORT);
  console.log('Admin page: http://localhost:' + PORT + '/admin.html');
});
