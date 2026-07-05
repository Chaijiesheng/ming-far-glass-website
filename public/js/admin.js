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
