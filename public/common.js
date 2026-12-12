// Общие помощники для витрины и админки

const $ = (sel, root = document) => root.querySelector(sel);

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

let CURRENCY = '₸';
const setCurrency = (c) => { CURRENCY = c || '₸'; };
const money = (n) => `${Number(n || 0).toLocaleString('ru-RU')} ${CURRENCY}`;

async function api(url, { method = 'GET', body, token, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, {
    method,
    headers,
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
  setTimeout(() => el.remove(), 2800);
}

// Пастельный фон-заглушка, стабильный для каждого товара
function phColors(seed) {
  let h = 0;
  for (const ch of String(seed)) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `--ph1:hsl(${h} 90% 93%);--ph2:hsl(${(h + 50) % 360} 90% 90%)`;
}

function productImage(product, categories) {
  if (product.image) {
    return `<img src="${esc(product.image)}" alt="${esc(product.name)}" loading="lazy">`;
  }
  const cat = categories.find((c) => c.id === product.category);
  return `<div class="placeholder" style="${phColors(product.id)}">${esc(cat?.emoji || '📦')}</div>`;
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

function adminLoginModal(onSuccess) {
  const m = openModal(`
    <form class="modal" style="max-width:380px">
      <div class="modal-head"><h2>🔐 Вход для админа</h2><button type="button" class="icon-btn" data-close>✕</button></div>
      <div class="modal-body">
        <label class="field"><span>Пароль</span>
          <input class="input" type="password" name="password" autocomplete="current-password" required autofocus>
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
