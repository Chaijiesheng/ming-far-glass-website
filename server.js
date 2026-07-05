const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const multer = require('multer');
const bcrypt = require('bcryptjs');

const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const UPLOAD_DIR = path.join(__dirname, 'uploads');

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
      leads: []
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
    console.log('First run: created admin account (username "admin", password "' + defaultPassword + '").');
    console.log('Change it by setting ADMIN_PASSWORD before first run, or delete data/db.json to reset.');
    return db;
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

function saveDb(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

const db = loadDb();

// ---------------------------------------------------------------------------
// App setup
// ---------------------------------------------------------------------------
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(UPLOAD_DIR));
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

app.listen(PORT, () => {
  console.log('Ming Far Glass & Aluminium website running at http://localhost:' + PORT);
  console.log('Admin page: http://localhost:' + PORT + '/admin.html');
});
