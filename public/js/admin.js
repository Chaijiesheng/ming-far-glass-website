const loginView = document.getElementById('login-view');
const dashView = document.getElementById('dash-view');
const logoutBtn = document.getElementById('logout-btn');

function setStatus(id, msg, ok) {
  const el = document.getElementById(id);
  el.textContent = msg;
  el.className = 'form-status ' + (msg ? (ok ? 'ok' : 'err') : '');
}

async function api(url, opts = {}) {
  const res = await fetch(url, opts);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || ('Request failed (' + res.status + ')'));
  return body;
}

// ---------- View switching ----------
async function showCorrectView() {
  try {
    const me = await api('/api/admin/me');
    if (me.loggedIn) {
      loginView.hidden = true;
      dashView.hidden = false;
      logoutBtn.hidden = false;
      loadAdminGallery();
      loadLeads();
      loadVisitors();
      loadBotVisits();
    } else {
      loginView.hidden = false;
      dashView.hidden = true;
      logoutBtn.hidden = true;
    }
  } catch {
    loginView.hidden = false;
  }
}

// ---------- Login / logout ----------
document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  setStatus('login-status', 'Signing in...', true);
  try {
    await api('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: e.target.username.value.trim(),
        password: e.target.password.value
      })
    });
    setStatus('login-status', '', true);
    showCorrectView();
  } catch (err) {
    setStatus('login-status', err.message, false);
  }
});

logoutBtn.addEventListener('click', async () => {
  await api('/api/admin/logout', { method: 'POST' }).catch(() => {});
  showCorrectView();
});

// ---------- Tabs ----------
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(btn.dataset.tab).classList.add('active');
    if (btn.dataset.tab === 'tab-visitors') { loadVisitors(); loadBotVisits(); }
    if (btn.dataset.tab === 'tab-leads') loadLeads();
    if (btn.dataset.tab === 'tab-gallery') loadAdminGallery();
  });
});

// ---------- Upload ----------
const fileInput = document.querySelector('#upload-form input[type="file"]');
const fileLabel = document.getElementById('file-label');
const preview = document.getElementById('upload-preview');

fileInput.addEventListener('change', () => {
  const f = fileInput.files[0];
  if (f) {
    fileLabel.textContent = f.name;
    preview.src = URL.createObjectURL(f);
    preview.hidden = false;
  } else {
    fileLabel.textContent = 'Click to choose an image…';
    preview.hidden = true;
  }
});

document.getElementById('upload-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  if (!fileInput.files[0]) {
    setStatus('upload-status', 'Please choose an image first.', false);
    return;
  }
  const fd = new FormData();
  fd.append('image', fileInput.files[0]);
  fd.append('caption', form.caption.value.trim());
  setStatus('upload-status', 'Uploading...', true);
  try {
    await api('/api/admin/upload', { method: 'POST', body: fd });
    setStatus('upload-status', 'Uploaded! It now appears on the website.', true);
    form.reset();
    fileLabel.textContent = 'Click to choose an image…';
    preview.hidden = true;
    loadAdminGallery();
  } catch (err) {
    setStatus('upload-status', err.message, false);
  }
});

// ---------- Gallery management ----------
async function loadAdminGallery() {
  const wrap = document.getElementById('admin-gallery');
  const items = await api('/api/gallery').catch(() => []);
  wrap.innerHTML = '';
  if (!items.length) {
    wrap.innerHTML = '<p class="muted">No photos yet. Upload your first one!</p>';
    return;
  }
  items.forEach(item => {
    const card = document.createElement('div');
    card.className = 'admin-gallery-item';

    const img = document.createElement('img');
    img.src = '/uploads/' + item.filename;
    img.alt = item.caption || '';

    const body = document.createElement('div');
    body.className = 'item-body';

    const cap = document.createElement('div');
    cap.className = 'item-caption';
    cap.textContent = item.caption || '(no caption)';

    const del = document.createElement('button');
    del.className = 'btn-danger';
    del.textContent = 'Delete';
    del.addEventListener('click', async () => {
      if (!confirm('Delete this photo from the website?')) return;
      await api('/api/admin/gallery/' + item.id, { method: 'DELETE' }).catch(err => alert(err.message));
      loadAdminGallery();
    });

    body.appendChild(cap);
    body.appendChild(del);
    card.appendChild(img);
    card.appendChild(body);
    wrap.appendChild(card);
  });
}

// ---------- Leads ----------
async function loadLeads() {
  const tbody = document.querySelector('#leads-table tbody');
  const empty = document.getElementById('leads-empty');
  const leads = await api('/api/admin/leads').catch(() => []);
  document.getElementById('lead-count').textContent = leads.length;
  tbody.innerHTML = '';
  empty.hidden = leads.length > 0;
  leads.forEach(lead => {
    const tr = document.createElement('tr');

    const date = document.createElement('td');
    date.textContent = new Date(lead.createdAt).toLocaleString();

    const name = document.createElement('td');
    name.textContent = lead.name;

    const phone = document.createElement('td');
    const tel = document.createElement('a');
    tel.href = 'tel:' + lead.phone.replace(/\s+/g, '');
    tel.textContent = lead.phone;
    phone.appendChild(tel);

    const email = document.createElement('td');
    email.textContent = lead.email || '—';

    const msg = document.createElement('td');
    msg.className = 'msg';
    msg.textContent = lead.message || '—';

    const actions = document.createElement('td');
    const del = document.createElement('button');
    del.className = 'btn-danger';
    del.textContent = 'Delete';
    del.addEventListener('click', async () => {
      if (!confirm('Delete this enquiry?')) return;
      await api('/api/admin/leads/' + lead.id, { method: 'DELETE' }).catch(err => alert(err.message));
      loadLeads();
    });
    actions.appendChild(del);

    tr.append(date, name, phone, email, msg, actions);
    tbody.appendChild(tr);
  });
}

// ---------- Visitors ----------
const visitFilters = { device: '', browser: '', country: '', visitor: '', converted: false, from: '', to: '', q: '', page: 1 };
let botsPage = 1;
const barCharts = { locations: null, sources: null, convertingLocations: null };

function locationLabel(v) {
  return [v.city, v.region, v.country].filter(Boolean).join(', ') || 'Unknown';
}

function formatDuration(seconds) {
  if (seconds == null) return '—';
  if (seconds < 60) return seconds + 's';
  return Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's';
}

function renderBarChart(key, canvasId, emptyId, rows) {
  const canvas = document.getElementById(canvasId);
  const empty = document.getElementById(emptyId);
  empty.hidden = rows.length > 0;
  canvas.hidden = rows.length === 0;

  // Rebuilt on every load rather than updated in place: the chart is often first created
  // while its tab is still hidden (display: none), which sizes the canvas to 0x0 and a
  // manual .resize() call doesn't reliably recover from that — recreating it fresh once
  // the tab is actually visible is cheap at this data size and always sizes correctly.
  if (barCharts[key]) { barCharts[key].destroy(); barCharts[key] = null; }
  if (!rows.length) return;

  // Chart.js draws horizontal bars with array index 0 at the top; rows is already
  // sorted highest-count-first, so using it as-is puts the highest count on top.
  const labels = rows.map(r => r.key);
  const counts = rows.map(r => r.count);

  barCharts[key] = new Chart(canvas, {
    type: 'bar',
    data: { labels, datasets: [{ data: counts, backgroundColor: '#0e7ec2', borderRadius: 4, maxBarThickness: 22 }] },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (ctx) => ctx.parsed.x + ' visit' + (ctx.parsed.x === 1 ? '' : 's') } }
      },
      scales: {
        x: { beginAtZero: true, ticks: { precision: 0, color: '#46586a' }, grid: { color: '#e8eef3' } },
        y: { ticks: { color: '#16232e' }, grid: { display: false } }
      }
    }
  });
}

function fillSelectOptions(select, values, current) {
  const keep = select.querySelector('option[value=""]');
  select.innerHTML = '';
  select.appendChild(keep);
  values.forEach(v => {
    const opt = document.createElement('option');
    opt.value = v;
    opt.textContent = v;
    select.appendChild(opt);
  });
  select.value = values.includes(current) ? current : '';
}

function setPagination(prefix, page, pageSize, total) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  document.getElementById(prefix + '-page-info').textContent =
    total === 0 ? 'No results' : `Page ${page} of ${totalPages} (${total} total)`;
  document.getElementById(prefix + '-prev').disabled = page <= 1;
  document.getElementById(prefix + '-next').disabled = page >= totalPages;
}

const CONVERSION_LABELS = { phone: 'Phone', whatsapp: 'WhatsApp', form: 'Form' };
const CONVERSION_ACTION_LABELS = { phone: 'call', whatsapp: 'WhatsApp click', form: 'form submission' };

function conversionLabel(v) {
  if (!v.conversions || !v.conversions.length) return '—';
  const types = [...new Set(v.conversions.map(c => c.type))];
  return types.map(t => CONVERSION_LABELS[t] || t).join(', ');
}

function formatConversionsByType(rows) {
  if (!rows.length) return '';
  return rows
    .map(r => {
      const label = CONVERSION_ACTION_LABELS[r.key] || (r.key + ' click');
      return `${r.count} ${label}${r.count === 1 ? '' : 's'}`;
    })
    .join(' · ');
}

async function loadVisitors() {
  const params = new URLSearchParams({ page: visitFilters.page, pageSize: 20 });
  if (visitFilters.device) params.set('device', visitFilters.device);
  if (visitFilters.browser) params.set('browser', visitFilters.browser);
  if (visitFilters.country) params.set('country', visitFilters.country);
  if (visitFilters.visitor) params.set('visitor', visitFilters.visitor);
  if (visitFilters.converted) params.set('converted', 'true');
  if (visitFilters.from) params.set('from', visitFilters.from);
  if (visitFilters.to) params.set('to', visitFilters.to);
  if (visitFilters.q) params.set('q', visitFilters.q);

  const data = await api('/api/admin/visits?' + params.toString()).catch(() => null);
  if (!data) return;
  const { summary, filterOptions, items, total, page, pageSize } = data;

  document.getElementById('stat-total').textContent = summary.totalVisits;
  document.getElementById('stat-unique').textContent = summary.uniqueVisitors;
  document.getElementById('stat-returning').textContent = summary.returningVisitors;
  document.getElementById('stat-conversions').textContent = summary.totalConversions;
  document.getElementById('stat-conversion-rate').textContent = summary.conversionRate + '%';
  document.getElementById('stat-today').textContent = summary.todayVisits;
  document.getElementById('stat-week').textContent = summary.weekVisits;
  document.getElementById('stat-avg-duration').textContent = formatDuration(summary.avgDuration);
  document.getElementById('conversions-by-type').textContent = formatConversionsByType(summary.conversionsByType);

  fillSelectOptions(document.getElementById('filter-device'), filterOptions.devices, visitFilters.device);
  fillSelectOptions(document.getElementById('filter-browser'), filterOptions.browsers, visitFilters.browser);
  fillSelectOptions(document.getElementById('filter-country'), filterOptions.countries, visitFilters.country);

  renderBarChart('locations', 'locations-chart', 'locations-empty', summary.topLocations);
  renderBarChart('sources', 'sources-chart', 'sources-empty', summary.topSources);
  renderBarChart('convertingLocations', 'converting-locations-chart', 'converting-locations-empty', summary.topConvertingLocations);

  const visBody = document.querySelector('#visits-table tbody');
  const visEmpty = document.getElementById('visits-empty');
  visBody.innerHTML = '';
  visEmpty.hidden = items.length > 0;
  items.forEach(v => {
    const tr = document.createElement('tr');

    const date = document.createElement('td');
    date.textContent = new Date(v.timestamp).toLocaleString();

    const loc = document.createElement('td');
    loc.textContent = locationLabel(v);

    const device = document.createElement('td');
    device.textContent = v.device;

    const browser = document.createElement('td');
    browser.textContent = v.browser;

    const visitorType = document.createElement('td');
    visitorType.textContent = v.isReturning === true ? 'Returning' : v.isReturning === false ? 'New' : '—';

    const converted = document.createElement('td');
    converted.textContent = conversionLabel(v);

    const duration = document.createElement('td');
    duration.textContent = formatDuration(v.duration);

    const ref = document.createElement('td');
    ref.className = 'referrer';
    ref.textContent = v.referrer || '—';
    ref.title = v.referrer || '';

    tr.append(date, loc, device, browser, visitorType, converted, duration, ref);
    visBody.appendChild(tr);
  });

  setPagination('visits', page, pageSize, total);
}

['filter-device', 'filter-browser', 'filter-country', 'filter-visitor', 'filter-from', 'filter-to'].forEach(id => {
  document.getElementById(id).addEventListener('change', (e) => {
    const key = id.replace('filter-', '');
    visitFilters[key] = e.target.value;
    visitFilters.page = 1;
    loadVisitors();
  });
});

let searchDebounce = null;
document.getElementById('filter-search').addEventListener('input', (e) => {
  clearTimeout(searchDebounce);
  const value = e.target.value;
  searchDebounce = setTimeout(() => {
    visitFilters.q = value;
    visitFilters.page = 1;
    loadVisitors();
  }, 350);
});

document.getElementById('filter-converted').addEventListener('change', (e) => {
  visitFilters.converted = e.target.checked;
  visitFilters.page = 1;
  loadVisitors();
});

document.getElementById('filter-clear').addEventListener('click', () => {
  visitFilters.device = visitFilters.browser = visitFilters.country = visitFilters.visitor =
    visitFilters.from = visitFilters.to = visitFilters.q = '';
  visitFilters.converted = false;
  visitFilters.page = 1;
  document.getElementById('filter-from').value = '';
  document.getElementById('filter-to').value = '';
  document.getElementById('filter-search').value = '';
  document.getElementById('filter-converted').checked = false;
  loadVisitors();
});

document.getElementById('visits-prev').addEventListener('click', () => {
  visitFilters.page = Math.max(1, visitFilters.page - 1);
  loadVisitors();
});
document.getElementById('visits-next').addEventListener('click', () => {
  visitFilters.page += 1;
  loadVisitors();
});

// ---------- Bot & scanner traffic ----------
async function loadBotVisits() {
  const params = new URLSearchParams({ page: botsPage, pageSize: 20 });
  const data = await api('/api/admin/bot-visits?' + params.toString()).catch(() => null);
  if (!data) return;
  const { items, total, page, pageSize } = data;

  const body = document.querySelector('#bots-table tbody');
  const empty = document.getElementById('bots-empty');
  body.innerHTML = '';
  empty.hidden = items.length > 0;
  items.forEach(v => {
    const tr = document.createElement('tr');

    const date = document.createElement('td');
    date.textContent = new Date(v.timestamp).toLocaleString();

    const loc = document.createElement('td');
    loc.textContent = locationLabel(v);

    const p = document.createElement('td');
    p.className = 'path';
    p.textContent = v.page;
    p.title = v.page;

    const device = document.createElement('td');
    device.textContent = v.device;

    const browser = document.createElement('td');
    browser.textContent = v.browser;

    tr.append(date, loc, p, device, browser);
    body.appendChild(tr);
  });

  setPagination('bots', page, pageSize, total);
}

document.getElementById('bots-prev').addEventListener('click', () => {
  botsPage = Math.max(1, botsPage - 1);
  loadBotVisits();
});
document.getElementById('bots-next').addEventListener('click', () => {
  botsPage += 1;
  loadBotVisits();
});

// ---------- Change password ----------
document.getElementById('password-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/admin/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newPassword: e.target.newPassword.value })
    });
    setStatus('password-status', 'Password changed.', true);
    e.target.reset();
  } catch (err) {
    setStatus('password-status', err.message, false);
  }
});

showCorrectView();
