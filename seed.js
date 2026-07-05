// One-time helper: fills the website gallery with photos of finished work.
// Run with: node seed.js
// Re-running replaces previously seeded photos (photos uploaded via the admin
// page are kept).
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const UPLOAD_DIR = path.join(__dirname, 'uploads');

// Photos of finished products/installations shown to customers, best first.
const SEED_IMAGES = [
  { dir: 'Product Image', file: '1551843529723.jpg', caption: 'Frameless tempered glass balcony railing for a double-storey bungalow' },
  { dir: 'Product Image', file: '1551843678343.jpg', caption: 'Curved tinted glass feature window for a shopfront' },
  { dir: 'Product Image', file: '1551843586365.jpg', caption: 'Aluminium-framed door with frosted decorative glass panels' },
  { dir: 'shop image', file: 'IMG_20201201_123209.jpg', caption: 'Custom aluminium-framed multi-pane window, fabricated in our workshop' },
  { dir: 'Product Image', file: 'IMG_20140227_130221.jpg', caption: 'Glass display cabinets with polished shelves for a living room feature wall' },
  { dir: 'Product Image', file: 'IMG_20131012_180733.jpg', caption: 'Framed glass display niches along a staircase wall' },
  { dir: 'Product Image', file: 'IMG_20140426_104828.jpg', caption: 'Aluminium-framed kitchen cabinet doors, made to measure' },
  { dir: 'Product Image', file: 'IMG_20140702_140647.jpg', caption: 'Kitchen wall cabinets with aluminium-framed doors' },
  { dir: 'Product Image', file: 'IMG_20131211_172120.jpg', caption: 'Aluminium locker cabinets with individual locks' }
];

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

let db;
if (fs.existsSync(DB_FILE)) {
  db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
} else {
  const defaultPassword = process.env.ADMIN_PASSWORD || 'admin123';
  db = {
    admin: { username: 'admin', passwordHash: bcrypt.hashSync(defaultPassword, 10) },
    gallery: [],
    leads: []
  };
  console.log('Created admin account (username "admin", password "' + defaultPassword + '").');
}

// Remove previously seeded items (marked with seeded: true) and their files,
// but keep photos uploaded through the admin page.
const kept = [];
for (const item of db.gallery) {
  if (item.seeded) {
    fs.rmSync(path.join(UPLOAD_DIR, path.basename(item.filename)), { force: true });
    console.log('Removed old seeded photo: ' + (item.caption || item.filename));
  } else {
    kept.push(item);
  }
}
db.gallery = kept;

let added = 0;
// The website shows newest photos first, so insert in reverse to keep the
// SEED_IMAGES best-first order on screen.
for (const seed of SEED_IMAGES.slice().reverse()) {
  const src = path.join(__dirname, seed.dir, seed.file);
  if (!fs.existsSync(src)) { console.warn('Skipped (not found): ' + seed.dir + '/' + seed.file); continue; }
  const filename = Date.now() + '-' + crypto.randomBytes(4).toString('hex') + '.jpg';
  fs.copyFileSync(src, path.join(UPLOAD_DIR, filename));
  db.gallery.push({
    id: crypto.randomUUID(),
    filename,
    caption: seed.caption,
    uploadedAt: new Date().toISOString(),
    seeded: true
  });
  added++;
}

fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
console.log('Done. Gallery now has ' + db.gallery.length + ' photo(s), ' + added + ' newly seeded.');
