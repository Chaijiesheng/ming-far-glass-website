// ---------- Gallery ----------
window.galleryItems = null;

async function loadGallery() {
  const grid = document.getElementById('gallery-grid');
  try {
    const res = await fetch('/api/gallery');
    const items = await res.json();
    if (!Array.isArray(items) || items.length === 0) return;
    window.galleryItems = items;
    grid.innerHTML = '';
    items.forEach((item, idx) => {
      const fig = document.createElement('figure');
      fig.className = 'gallery-item';
      const img = document.createElement('img');
      img.src = '/uploads/' + item.filename;
      img.alt = item.caption || 'Our work';
      img.loading = 'lazy';
      fig.appendChild(img);
      if (item.caption) {
        const cap = document.createElement('figcaption');
        cap.className = 'gallery-caption';
        cap.textContent = item.caption;
        fig.appendChild(cap);
      }
      fig.addEventListener('click', () => openLightbox(idx));
      grid.appendChild(fig);
    });
    document.dispatchEvent(new CustomEvent('galleryloaded', { detail: items }));
  } catch (e) {
    // leave placeholder text in place
  }
}

// ---------- Lightbox with prev/next ----------
const lightbox = document.getElementById('lightbox');
const lightboxImg = document.getElementById('lightbox-img');
const lightboxCaption = document.getElementById('lightbox-caption');
let lightboxIndex = 0;

function showLightboxItem(idx) {
  const items = window.galleryItems || [];
  if (!items.length) return;
  lightboxIndex = (idx + items.length) % items.length;
  const item = items[lightboxIndex];
  lightboxImg.src = '/uploads/' + item.filename;
  lightboxCaption.textContent = item.caption || '';
}

function openLightbox(idx) {
  showLightboxItem(idx);
  lightbox.hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeLightbox() {
  lightbox.hidden = true;
  lightboxImg.src = '';
  document.body.style.overflow = '';
}

document.getElementById('lightbox-close').addEventListener('click', closeLightbox);
document.getElementById('lightbox-prev').addEventListener('click', e => { e.stopPropagation(); showLightboxItem(lightboxIndex - 1); });
document.getElementById('lightbox-next').addEventListener('click', e => { e.stopPropagation(); showLightboxItem(lightboxIndex + 1); });
lightbox.addEventListener('click', (e) => { if (e.target === lightbox) closeLightbox(); });
document.addEventListener('keydown', (e) => {
  if (lightbox.hidden) return;
  if (e.key === 'Escape') closeLightbox();
  if (e.key === 'ArrowLeft') showLightboxItem(lightboxIndex - 1);
  if (e.key === 'ArrowRight') showLightboxItem(lightboxIndex + 1);
});

// ---------- Contact form ----------
document.getElementById('contact-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const status = document.getElementById('form-status');
  const btn = form.querySelector('button[type="submit"]');
  const data = {
    name: form.name.value.trim(),
    phone: form.phone.value.trim(),
    email: form.email.value.trim(),
    message: form.message.value.trim()
  };
  if (!data.name || !data.phone) {
    status.textContent = t('form.errRequired');
    status.className = 'form-status err';
    return;
  }
  btn.disabled = true;
  status.textContent = t('form.sending');
  status.className = 'form-status';
  try {
    const res = await fetch('/api/contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || t('form.errFail'));
    status.textContent = t('form.success');
    status.className = 'form-status ok';
    form.reset();
    trackConversion('form');
  } catch (err) {
    status.textContent = err.message || t('form.errFail');
    status.className = 'form-status err';
  } finally {
    btn.disabled = false;
  }
});

// ---------- Conversion tracking (phone / WhatsApp clicks, contact form submits) ----------
// window.__VISIT_ID__ is stamped server-side per page load (see server.js); it's absent for
// requests already classified as bot traffic, so this quietly does nothing for those.
function trackConversion(type) {
  if (!window.__VISIT_ID__) return;
  const payload = new Blob([JSON.stringify({ id: window.__VISIT_ID__, type })], { type: 'application/json' });
  navigator.sendBeacon('/api/visit-conversion', payload);
}
document.querySelectorAll('a[href^="tel:"]').forEach(a => {
  a.addEventListener('click', () => trackConversion('phone'));
});
document.querySelectorAll('a[href*="wa.me"], a[href*="whatsapp.com"]').forEach(a => {
  a.addEventListener('click', () => trackConversion('whatsapp'));
});

// ---------- Misc ----------
document.getElementById('year').textContent = new Date().getFullYear();
loadGallery();

// ---------- Time on page & returning-visitor identification ----------
// window.__VISIT_ID__ is stamped server-side per page load (see server.js); it's absent for
// requests the server already classified as bot traffic, so this simply does nothing for those.
if (window.__VISIT_ID__) {
  // A persistent anonymous id in localStorage (not a cookie, no fingerprinting) — lets the
  // dashboard tell new visitors from returning ones. IP alone both undercounts (shared
  // mobile-carrier IPs) and overcounts (same person on wifi then mobile) as "unique".
  let visitorId = localStorage.getItem('mfVisitorId');
  if (!visitorId) {
    visitorId = crypto.randomUUID();
    localStorage.setItem('mfVisitorId', visitorId);
  }
  fetch('/api/visit-identify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: window.__VISIT_ID__, visitorId })
  }).catch(() => {});

  const pageOpenedAt = Date.now();
  let reported = false;
  function reportTimeOnPage() {
    if (reported) return;
    const seconds = Math.round((Date.now() - pageOpenedAt) / 1000);
    if (seconds < 1) return;
    reported = true;
    const payload = new Blob([JSON.stringify({ id: window.__VISIT_ID__, seconds })], { type: 'application/json' });
    navigator.sendBeacon('/api/visit-duration', payload);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') reportTimeOnPage();
  });
  window.addEventListener('pagehide', reportTimeOnPage);
}
