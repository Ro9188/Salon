// Общие помощники для витрины и админки

const $ = (sel, root = document) => root.querySelector(sel);

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

let CURRENCY = '₸';
const setCurrency = (c) => { CURRENCY = c || '₸'; };
const money = (n) => `${Number(n || 0).toLocaleString('ru-RU')} ${CURRENCY}`;

async function api(url, { method = 'GET', body, token, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, {
    method,
    headers,
    credentials: 'same-origin',
    body: form || (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Ошибка ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function toast(text, type = '') {
  let box = $('.toasts');
  if (!box) {
    box = document.createElement('div');
    box.className = 'toasts';
    document.body.append(box);
  }
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = text;
  box.append(el);
  setTimeout(() => el.remove(), 3000);
}

// ---------- Заглушка вместо фото ----------
// Спокойные геометрические композиции в приглушённых тонах. Для одного товара всегда одна и та же.

function hash(s) {
  let h = 2166136261;
  for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  // финальное перемешивание, чтобы похожие id давали разные картинки
  h ^= h >>> 16; h = Math.imul(h, 2246822507); h ^= h >>> 13; h = Math.imul(h, 3266489909); h ^= h >>> 16;
  return h >>> 0;
}

const TONES = [
  ['#e6dcc8', '#bfa77a', '#1a1814'],
  ['#dde3d8', '#8fa58c', '#1a1814'],
  ['#e9d9d2', '#c58b78', '#1a1814'],
  ['#d9dfe4', '#8499ad', '#1a1814'],
  ['#ece3c6', '#d1a931', '#1a1814'],
  ['#e1dcd8', '#7d746a', '#1a1814'],
];

function placeholder(p) {
  const h = hash(p.id || p.name);
  const [bg, mid, ink] = TONES[h % TONES.length];
  const kind = Math.floor(h / 7) % 4;
  const flip = Math.floor(h / 29) % 2;
  let shapes = '';
  if (kind === 0) {
    shapes = `<circle cx="${flip ? 38 : 62}" cy="52" r="26" fill="${mid}"/><rect x="14" y="92" width="72" height="3" fill="${ink}"/>`;
  } else if (kind === 1) {
    shapes = `<path d="M18 96 A32 32 0 0 1 82 96 Z" fill="${mid}"/><circle cx="${flip ? 28 : 72}" cy="26" r="7" fill="${ink}"/>`;
  } else if (kind === 2) {
    shapes = `<rect x="${flip ? 16 : 40}" y="22" width="44" height="64" fill="${mid}"/><rect x="${flip ? 40 : 16}" y="40" width="44" height="64" fill="none" stroke="${ink}" stroke-width="1.5"/>`;
  } else {
    shapes = `<rect x="18" y="30" width="64" height="14" fill="${mid}"/><rect x="${flip ? 18 : 36}" y="54" width="46" height="14" fill="${ink}"/><rect x="18" y="78" width="64" height="14" fill="${mid}"/>`;
  }
  return `<svg viewBox="0 0 100 125" preserveAspectRatio="xMidYMid slice" role="img" aria-label="${esc(p.name)}"><rect width="100" height="125" fill="${bg}"/><g transform="translate(0 4)">${shapes}</g></svg>`;
}

function productImage(product) {
  if (product.image) return `<img src="${esc(product.image)}" alt="${esc(product.name)}" loading="lazy">`;
  return placeholder(product);
}

// Модальное окно: возвращает { el, close }
function openModal(html, { drawer = false, onClose } = {}) {
  const overlay = document.createElement('div');
  overlay.className = `overlay${drawer ? ' drawer-overlay' : ''}`;
  overlay.innerHTML = html;
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    if (!$('.overlay')) document.body.style.overflow = '';
    onClose?.();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
  overlay.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  document.body.append(overlay);
  document.body.style.overflow = 'hidden';
  return { el: overlay, close };
}

function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

const fmtDate = (ts) => new Date(ts).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

function adminLoginModal(onSuccess) {
  const m = openModal(`
    <form class="modal" style="max-width:400px">
      <div class="modal-head"><h2>Вход для администратора</h2><button type="button" class="x" data-close aria-label="Закрыть">×</button></div>
      <div class="modal-body">
        <label class="field"><span>Пароль</span>
          <input class="input" type="password" name="password" autocomplete="current-password" required>
        </label>
        <p class="error-text"></p>
        <button class="btn btn-block">Войти</button>
      </div>
    </form>`);
  const form = $('form', m.el);
  $('input', form).focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button.btn', form);
    btn.disabled = true;
    try {
      const { token } = await api('/api/admin/login', { method: 'POST', body: { password: form.password.value } });
      sessionStorage.setItem('adminToken', token);
      m.close();
      onSuccess(token);
    } catch (err) {
      $('.error-text', form).textContent = err.message;
      form.password.select();
    } finally {
      btn.disabled = false;
    }
  });
}
