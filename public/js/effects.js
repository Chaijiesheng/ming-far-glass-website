// Visual effects: hero slideshow, particles, scroll reveals, tilt cards,
// count-up stats, header state, scroll progress. Respects reduced-motion.
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- Hero background slideshow (Ken Burns) ----------
function startHeroSlideshow(items) {
  const bg = document.getElementById('hero-bg');
  if (!bg || !items.length) return;
  const picks = items.slice(0, 5);
  const slides = picks.map((item, i) => {
    const div = document.createElement('div');
    div.className = 'slide';
    div.style.backgroundImage = 'url(/uploads/' + item.filename + ')';
    bg.appendChild(div);
    return div;
  });
  let current = 0;
  slides[0].classList.add('active');
  if (slides.length < 2 || reducedMotion) return;
  setInterval(() => {
    slides[current].classList.remove('active');
    current = (current + 1) % slides.length;
    slides[current].classList.add('active');
  }, 6000);
}

if (window.galleryItems) startHeroSlideshow(window.galleryItems);
else document.addEventListener('galleryloaded', e => startHeroSlideshow(e.detail), { once: true });

// ---------- Floating glass shards in hero ----------
(function makeParticles() {
  if (reducedMotion) return;
  const wrap = document.getElementById('hero-particles');
  if (!wrap) return;
  const count = window.innerWidth < 600 ? 7 : 14;
  for (let i = 0; i < count; i++) {
    const s = document.createElement('span');
    const size = 10 + Math.random() * 34;
    s.style.width = size + 'px';
    s.style.height = size * (0.6 + Math.random() * 0.8) + 'px';
    s.style.left = Math.random() * 100 + '%';
    s.style.animationDuration = 9 + Math.random() * 14 + 's';
    s.style.animationDelay = -Math.random() * 20 + 's';
    s.style.setProperty('--drift', (Math.random() * 60 - 30) + 'px');
    wrap.appendChild(s);
  }
})();

// ---------- Scroll reveal ----------
const revealObserver = new IntersectionObserver(entries => {
  entries.forEach(en => {
    if (en.isIntersecting) {
      en.target.classList.add('visible');
      revealObserver.unobserve(en.target);
    }
  });
}, { threshold: 0.12 });

function makeRevealable(el, delayMs) {
  if (reducedMotion) return;
  el.classList.add('reveal');
  if (delayMs) el.style.transitionDelay = delayMs + 'ms';
  revealObserver.observe(el);
}

document.querySelectorAll('.section .eyebrow, .section h2, .section-sub, .about-text, .contact-info, .contact-form')
  .forEach(el => makeRevealable(el, 0));
document.querySelectorAll('.service-card').forEach((el, i) => makeRevealable(el, (i % 4) * 90));
document.querySelectorAll('.stat').forEach((el, i) => makeRevealable(el, i * 120));

// Gallery items are added dynamically
function revealGallery() {
  document.querySelectorAll('.gallery-item').forEach((el, i) => makeRevealable(el, (i % 3) * 100));
}
if (window.galleryItems) revealGallery();
document.addEventListener('galleryloaded', revealGallery);

// ---------- Count-up stats ----------
const statObserver = new IntersectionObserver(entries => {
  entries.forEach(en => {
    if (!en.isIntersecting) return;
    statObserver.unobserve(en.target);
    const el = en.target;
    const match = el.textContent.trim().match(/^(\d+)(.*)$/);
    if (!match) return;
    const target = parseInt(match[1], 10);
    const suffix = match[2] || '';
    if (reducedMotion || target <= 1) return;
    const t0 = performance.now();
    const dur = 1400;
    (function tick(now) {
      const p = Math.min((now - t0) / dur, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(target * eased) + suffix;
      if (p < 1) requestAnimationFrame(tick);
    })(t0);
  });
}, { threshold: 0.6 });
document.querySelectorAll('.stat-num').forEach(el => statObserver.observe(el));

// ---------- 3D tilt on cards ----------
if (!reducedMotion && matchMedia('(hover: hover)').matches) {
  document.querySelectorAll('.service-card, .hero-card-body').forEach(card => {
    card.addEventListener('mousemove', e => {
      const r = card.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      card.style.transform = 'perspective(700px) rotateY(' + (x * 8) + 'deg) rotateX(' + (-y * 8) + 'deg) translateY(-4px)';
    });
    card.addEventListener('mouseleave', () => { card.style.transform = ''; });
  });
}

// ---------- Mobile hamburger navigation ----------
(function mobileNav() {
  const toggle = document.getElementById('nav-toggle');
  const links = document.getElementById('nav-links');
  const backdrop = document.getElementById('nav-backdrop');
  if (!toggle || !links) return;

  function openMenu() {
    links.classList.add('open');
    toggle.setAttribute('aria-expanded', 'true');
    toggle.setAttribute('aria-label', 'Close menu');
    document.body.classList.add('nav-open');
    if (backdrop) { backdrop.hidden = false; requestAnimationFrame(() => backdrop.classList.add('show')); }
  }
  function closeMenu() {
    links.classList.remove('open');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', 'Open menu');
    document.body.classList.remove('nav-open');
    if (backdrop) { backdrop.classList.remove('show'); setTimeout(() => { backdrop.hidden = true; }, 300); }
  }
  function isOpen() { return links.classList.contains('open'); }

  toggle.addEventListener('click', () => (isOpen() ? closeMenu() : openMenu()));
  if (backdrop) backdrop.addEventListener('click', closeMenu);
  // Close when a nav link (including Get a Quote) is tapped
  links.querySelectorAll('a').forEach(a => a.addEventListener('click', closeMenu));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen()) closeMenu(); });
  // Reset when returning to desktop width
  window.addEventListener('resize', () => { if (window.innerWidth > 760 && isOpen()) closeMenu(); });
})();

// ---------- Reliable smooth-scroll for in-page links ----------
// Handles the hero buttons, nav links, and brand logo explicitly instead of
// depending only on native anchor navigation, which can be unreliable on
// some mobile browsers (e.g. when combined with a sticky header offset).
document.querySelectorAll('a[href^="#"]').forEach(a => {
  a.addEventListener('click', e => {
    const id = a.getAttribute('href').slice(1);
    const target = document.getElementById(id);
    if (!target) return;
    e.preventDefault();
    target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
    history.pushState(null, '', '#' + id);
  });
});

// ---------- Header state + scroll progress ----------
const header = document.querySelector('.site-header');
const progress = document.getElementById('scroll-progress');
function onScroll() {
  if (header) header.classList.toggle('scrolled', window.scrollY > 24);
  if (progress) {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    progress.style.width = (max > 0 ? (window.scrollY / max) * 100 : 0) + '%';
  }
}
document.addEventListener('scroll', onScroll, { passive: true });
onScroll();
