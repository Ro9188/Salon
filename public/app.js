// ---------- Витрина магазина ----------

const state = {
  settings: {},
  categories: [],
  products: [],
  filters: { q: '', cats: new Set(), min: '', max: '', inStock: false, onSale: false, featured: false, sort: 'popular' },
  cart: JSON.parse(localStorage.getItem('cart') || '{}'), // { productId: qty }
};

let cartModal = null;

const discount = (p) => (p.oldPrice ? Math.round((1 - p.price / p.oldPrice) * 100) : 0);
const catName = (id) => state.categories.find((c) => c.id === id)?.name || '';
const byId = (id) => state.products.find((p) => p.id === id);

// ---------- Загрузка ----------

async function loadStore() {
  try {
    const data = await api('/api/store');
    Object.assign(state, data);
    setCurrency(state.settings.currency);
    sanitizeCart();
    renderAll();
  } catch {
    $('#grid').innerHTML = `<div class="empty" style="grid-column:1/-1"><div class="big">⚠️</div><p>Не удалось загрузить каталог. Обновите страницу.</p></div>`;
  }
}

function renderAll() {
  const s = state.settings;
  document.title = `${s.shopName} — интернет-магазин`;
  $('#shopName').textContent = s.shopName;
  $('#heroTitle').textContent = `Добро пожаловать в «${s.shopName}»`;
  $('#tagline').textContent = s.tagline || '';
  $('#footerName').textContent = s.shopName;
  $('#footerPhone').textContent = s.phone ? `📞 ${s.phone}` : '';
  $('#year').textContent = new Date().getFullYear();
  document.querySelectorAll('.cur').forEach((el) => { el.textContent = s.currency; });
  $('#statProducts').textContent = state.products.length;
  $('#statCats').textContent = state.categories.length;
  $('#statSale').textContent = state.products.filter((p) => p.oldPrice).length;
  renderCategoryControls();
  renderGrid();
  renderCartCount();
}

// ---------- Фильтры ----------

function readFiltersFromUrl() {
  const q = new URLSearchParams(location.search);
  const f = state.filters;
  f.q = q.get('q') || '';
  f.cats = new Set((q.get('cat') || '').split(',').filter(Boolean));
  f.min = q.get('min') || '';
  f.max = q.get('max') || '';
  f.inStock = q.has('stock');
  f.onSale = q.has('sale');
  f.featured = q.has('hit');
  f.sort = q.get('sort') || 'popular';

  $('#search').value = f.q;
  $('#priceMin').value = f.min;
  $('#priceMax').value = f.max;
  $('#inStock').checked = f.inStock;
  $('#onSale').checked = f.onSale;
  $('#featured').checked = f.featured;
  $('#sort').value = f.sort;
}

function writeFiltersToUrl() {
  const f = state.filters;
  const q = new URLSearchParams();
  if (f.q) q.set('q', f.q);
  if (f.cats.size) q.set('cat', [...f.cats].join(','));
  if (f.min) q.set('min', f.min);
  if (f.max) q.set('max', f.max);
  if (f.inStock) q.set('stock', '');
  if (f.onSale) q.set('sale', '');
  if (f.featured) q.set('hit', '');
  if (f.sort !== 'popular') q.set('sort', f.sort);
  const s = q.toString().replace(/=(?=&|$)/g, '');
  history.replaceState(null, '', s ? `?${s}` : location.pathname);
}

function filteredProducts() {
  const f = state.filters;
  const q = f.q.trim().toLowerCase();
  const min = f.min === '' ? -Infinity : Number(f.min);
  const max = f.max === '' ? Infinity : Number(f.max);

  const list = state.products.filter((p) => {
    if (q && !`${p.name} ${p.description} ${catName(p.category)}`.toLowerCase().includes(q)) return false;
    if (f.cats.size && !f.cats.has(p.category)) return false;
    if (p.price < min || p.price > max) return false;
    if (f.inStock && p.stock <= 0) return false;
    if (f.onSale && !p.oldPrice) return false;
    if (f.featured && !p.featured) return false;
    return true;
  });

  const sorters = {
    popular: (a, b) => (b.featured - a.featured) || ((b.stock > 0) - (a.stock > 0)) || (b.createdAt - a.createdAt),
    new: (a, b) => b.createdAt - a.createdAt,
    cheap: (a, b) => a.price - b.price,
    expensive: (a, b) => b.price - a.price,
    discount: (a, b) => discount(b) - discount(a),
    name: (a, b) => a.name.localeCompare(b.name, 'ru'),
  };
  return list.sort(sorters[f.sort] || sorters.popular);
}

function renderCategoryControls() {
  const counts = {};
  for (const p of state.products) counts[p.category] = (counts[p.category] || 0) + 1;
  const f = state.filters;
  // убираем из фильтра удалённые категории
  for (const id of f.cats) if (!state.categories.some((c) => c.id === id)) f.cats.delete(id);

  const single = f.cats.size === 1 ? [...f.cats][0] : null;
  $('#chips').innerHTML = [
    `<button class="chip ${f.cats.size === 0 ? 'active' : ''}" data-cat="">🛍️ Все <small>${state.products.length}</small></button>`,
    ...state.categories.map((c) => `
      <button class="chip ${single === c.id ? 'active' : ''}" data-cat="${esc(c.id)}">
        ${esc(c.emoji)} ${esc(c.name)} <small>${counts[c.id] || 0}</small>
      </button>`),
  ].join('');

  $('#catChecks').innerHTML = state.categories.map((c) => `
    <label class="check"><input type="checkbox" value="${esc(c.id)}" ${f.cats.has(c.id) ? 'checked' : ''}>
      ${esc(c.emoji)} ${esc(c.name)} <span class="stock-note">(${counts[c.id] || 0})</span></label>`).join('');
}

function onFiltersChanged() {
  writeFiltersToUrl();
  renderCategoryControls();
  renderGrid();
}

// ---------- Каталог ----------

function cardActions(p) {
  if (p.stock <= 0) return `<button class="btn btn-ghost btn-block" disabled>Нет в наличии</button>`;
  const qty = state.cart[p.id] || 0;
  if (!qty) return `<button class="btn btn-block" data-act="add" data-id="${esc(p.id)}">В корзину</button>`;
  return `
    <div class="qty">
      <button data-act="dec" data-id="${esc(p.id)}" aria-label="Меньше">−</button>
      <span>${qty}</span>
      <button data-act="inc" data-id="${esc(p.id)}" aria-label="Больше" ${qty >= p.stock ? 'disabled' : ''}>+</button>
    </div>`;
}

function stockNote(p) {
  if (p.stock <= 0) return '';
  if (p.stock <= 5) return `<span class="stock-note low">Осталось ${p.stock} шт.</span>`;
  return `<span class="stock-note">В наличии</span>`;
}

function labels(p) {
  const out = [];
  if (p.stock <= 0) out.push('<span class="label out">Нет в наличии</span>');
  if (p.oldPrice) out.push(`<span class="label">−${discount(p)}%</span>`);
  if (p.featured) out.push('<span class="label hit">🔥 Хит</span>');
  return `<div class="labels">${out.join('')}</div>`;
}

function renderGrid() {
  const list = filteredProducts();
  $('#resultCount').textContent = `Найдено: ${list.length} ${plural(list.length, 'товар', 'товара', 'товаров')}`;

  if (!list.length) {
    $('#grid').innerHTML = `
      <div class="empty" style="grid-column:1/-1">
        <div class="big">🔎</div>
        <p>По вашему запросу ничего не найдено.</p>
        <button class="btn btn-ghost" data-act="reset">Сбросить фильтры</button>
      </div>`;
    return;
  }

  $('#grid').innerHTML = list.map((p) => `
    <article class="card" data-card="${esc(p.id)}">
      <div class="card-img" data-act="open" data-id="${esc(p.id)}">
        ${productImage(p, state.categories)}
        ${labels(p)}
      </div>
      <div class="card-body">
        <span class="card-cat">${esc(catName(p.category))}</span>
        <h3 class="card-title" data-act="open" data-id="${esc(p.id)}">${esc(p.name)}</h3>
        ${stockNote(p)}
        <div class="price"><b>${money(p.price)}</b>${p.oldPrice ? `<s>${money(p.oldPrice)}</s>` : ''}</div>
        <div class="card-actions">${cardActions(p)}</div>
      </div>
    </article>`).join('');
}

// Точечно обновить кнопки у одного товара (без перерисовки всей сетки)
function refreshProduct(id) {
  const p = byId(id);
  const card = document.querySelector(`[data-card="${CSS.escape(id)}"] .card-actions`);
  if (p && card) card.innerHTML = cardActions(p);
  const pv = document.querySelector(`[data-pv="${CSS.escape(id)}"]`);
  if (p && pv) pv.innerHTML = cardActions(p);
}

function openProduct(id) {
  const p = byId(id);
  if (!p) return;
  openModal(`
    <div class="modal wide">
      <div class="modal-head"><span class="card-cat">${esc(catName(p.category))}</span><button class="icon-btn" data-close>✕</button></div>
      <div class="modal-body product-view">
        <div class="pv-img" style="position:relative">${productImage(p, state.categories)}${labels(p)}</div>
        <div>
          <h2>${esc(p.name)}</h2>
          <div class="price"><b>${money(p.price)}</b>${p.oldPrice ? `<s>${money(p.oldPrice)}</s>` : ''}</div>
          ${p.oldPrice ? `<p style="color:var(--success);margin:4px 0 0">Экономия ${money(p.oldPrice - p.price)}</p>` : ''}
          <p>${esc(p.description || 'Описание пока не добавлено.')}</p>
          ${stockNote(p)}
          <div style="margin-top:16px" data-pv="${esc(p.id)}">${cardActions(p)}</div>
        </div>
      </div>
    </div>`);
}

// ---------- Корзина ----------

function saveCart() {
  localStorage.setItem('cart', JSON.stringify(state.cart));
  renderCartCount();
}

function sanitizeCart() {
  for (const [id, qty] of Object.entries(state.cart)) {
    const p = byId(id);
    if (!p || p.stock <= 0) delete state.cart[id];
    else state.cart[id] = Math.min(Math.max(1, Math.floor(qty)), p.stock);
  }
  saveCart();
}

function setQty(id, qty) {
  const p = byId(id);
  if (!p) return;
  if (qty > p.stock) {
    toast(`В наличии только ${p.stock} шт.`, 'error');
    qty = p.stock;
  }
  if (qty <= 0) delete state.cart[id];
  else state.cart[id] = qty;
  saveCart();
  refreshProduct(id);
  if (cartModal) renderCart();
}

function cartLines() {
  return Object.entries(state.cart)
    .map(([id, qty]) => ({ p: byId(id), qty }))
    .filter((l) => l.p);
}

function renderCartCount() {
  const n = Object.values(state.cart).reduce((s, q) => s + q, 0);
  const el = $('#cartCount');
  el.textContent = n;
  el.classList.toggle('hidden', !n);
}

function openCart() {
  cartModal = openModal(`<div class="drawer"></div>`, { drawer: true, onClose: () => { cartModal = null; } });
  renderCart();
}

function renderCart() {
  const drawer = $('.drawer', cartModal.el);
  const lines = cartLines();
  const total = lines.reduce((s, l) => s + l.p.price * l.qty, 0);
  const count = lines.reduce((s, l) => s + l.qty, 0);

  if (!lines.length) {
    drawer.innerHTML = `
      <div class="modal-head"><h2>Корзина</h2><button class="icon-btn" data-close>✕</button></div>
      <div class="modal-body"><div class="empty" style="box-shadow:none"><div class="big">🛒</div><p>Корзина пуста</p>
      <button class="btn" data-close>Перейти к покупкам</button></div></div>`;
    return;
  }

  drawer.innerHTML = `
    <div class="modal-head"><h2>Корзина · ${count} ${plural(count, 'товар', 'товара', 'товаров')}</h2><button class="icon-btn" data-close>✕</button></div>
    <div class="modal-body">
      ${lines.map(({ p, qty }) => `
        <div class="cart-item">
          <div class="thumb">${productImage(p, state.categories)}</div>
          <div>
            <div class="name">${esc(p.name)}</div>
            <div class="sub">${money(p.price)} × ${qty}</div>
          </div>
          <div class="right">
            <b>${money(p.price * qty)}</b>
            <div class="qty">
              <button data-act="dec" data-id="${esc(p.id)}">−</button><span>${qty}</span>
              <button data-act="inc" data-id="${esc(p.id)}" ${qty >= p.stock ? 'disabled' : ''}>+</button>
            </div>
            <button class="link-btn" data-act="remove" data-id="${esc(p.id)}">Удалить</button>
          </div>
        </div>`).join('')}
    </div>
    <div class="modal-foot" style="flex-direction:column;align-items:stretch">
      <div class="total-row"><span>Итого</span><b>${money(total)}</b></div>
      <button class="btn btn-block" data-act="checkout">Оформить заказ</button>
      <button class="link-btn" data-act="clear" style="align-self:center;margin-top:6px">Очистить корзину</button>
    </div>`;
}

function renderCheckout() {
  const drawer = $('.drawer', cartModal.el);
  const total = cartLines().reduce((s, l) => s + l.p.price * l.qty, 0);
  const saved = JSON.parse(localStorage.getItem('customer') || '{}');
  drawer.innerHTML = `
    <div class="modal-head"><h2>Оформление заказа</h2><button class="icon-btn" data-close>✕</button></div>
    <form class="modal-body" id="checkoutForm">
      <label class="field"><span>Имя *</span><input class="input" name="name" required maxlength="100" value="${esc(saved.name)}"></label>
      <label class="field"><span>Телефон *</span><input class="input" name="phone" type="tel" required placeholder="+7 900 000-00-00" value="${esc(saved.phone)}"></label>
      <label class="field"><span>Адрес доставки</span><input class="input" name="address" maxlength="300" value="${esc(saved.address)}"></label>
      <label class="field"><span>Комментарий</span><textarea class="input" name="comment" maxlength="1000"></textarea></label>
      <p class="error-text"></p>
    </form>
    <div class="modal-foot" style="flex-direction:column;align-items:stretch">
      <div class="total-row"><span>К оплате</span><b>${money(total)}</b></div>
      <button class="btn btn-block" type="submit" form="checkoutForm">Подтвердить заказ</button>
      <button class="link-btn" data-act="back" style="align-self:center;margin-top:6px">← Вернуться в корзину</button>
    </div>`;
  $('#checkoutForm').addEventListener('submit', submitOrder);
}

async function submitOrder(e) {
  e.preventDefault();
  const form = e.target;
  const btn = $('[type=submit]', cartModal.el);
  const customer = Object.fromEntries(new FormData(form));
  btn.disabled = true;
  try {
    const items = Object.entries(state.cart).map(([id, qty]) => ({ id, qty }));
    const res = await api('/api/orders', { method: 'POST', body: { customer, items } });
    localStorage.setItem('customer', JSON.stringify({ name: customer.name, phone: customer.phone, address: customer.address }));
    state.cart = {};
    saveCart();
    $('.drawer', cartModal.el).innerHTML = `
      <div class="modal-head"><h2>Готово!</h2><button class="icon-btn" data-close>✕</button></div>
      <div class="modal-body success">
        <div class="big">🎉</div>
        <h2>Заказ №${res.number} оформлен</h2>
        <p>Сумма: <b>${money(res.total)}</b></p>
        <p style="color:var(--muted)">Мы свяжемся с вами по телефону для подтверждения.</p>
        <button class="btn" data-close>Продолжить покупки</button>
      </div>`;
    loadStore();
  } catch (err) {
    $('.error-text', form).textContent = err.message;
    if (err.status === 409 || err.status === 400) loadStore();
  } finally {
    btn.disabled = false;
  }
}

// ---------- События ----------

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const id = t.dataset.id;
  switch (t.dataset.act) {
    case 'open': openProduct(id); break;
    case 'add': setQty(id, 1); toast('Добавлено в корзину'); break;
    case 'inc': setQty(id, (state.cart[id] || 0) + 1); break;
    case 'dec': setQty(id, (state.cart[id] || 0) - 1); break;
    case 'remove': setQty(id, 0); break;
    case 'clear': {
      const ids = Object.keys(state.cart);
      state.cart = {};
      saveCart();
      ids.forEach(refreshProduct);
      renderCart();
      break;
    }
    case 'checkout': renderCheckout(); break;
    case 'back': renderCart(); break;
    case 'reset': resetFilters(); break;
  }
});

$('#cartBtn').addEventListener('click', openCart);

$('#adminBtn').addEventListener('click', async () => {
  const token = sessionStorage.getItem('adminToken');
  if (token) {
    try {
      await api('/api/admin/check', { token });
      location.href = '/admin.html';
      return;
    } catch { sessionStorage.removeItem('adminToken'); }
  }
  adminLoginModal(() => { location.href = '/admin.html'; });
});

let searchTimer;
$('#search').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { state.filters.q = e.target.value; onFiltersChanged(); }, 200);
});

$('#chips').addEventListener('click', (e) => {
  const chip = e.target.closest('.chip');
  if (!chip) return;
  state.filters.cats = new Set(chip.dataset.cat ? [chip.dataset.cat] : []);
  onFiltersChanged();
});

$('#catChecks').addEventListener('change', (e) => {
  const { value, checked } = e.target;
  if (checked) state.filters.cats.add(value); else state.filters.cats.delete(value);
  onFiltersChanged();
});

for (const [elId, key] of [['priceMin', 'min'], ['priceMax', 'max']]) {
  $(`#${elId}`).addEventListener('input', (e) => { state.filters[key] = e.target.value; onFiltersChanged(); });
}
for (const [elId, key] of [['inStock', 'inStock'], ['onSale', 'onSale'], ['featured', 'featured']]) {
  $(`#${elId}`).addEventListener('change', (e) => { state.filters[key] = e.target.checked; onFiltersChanged(); });
}
$('#sort').addEventListener('change', (e) => { state.filters.sort = e.target.value; onFiltersChanged(); });

function resetFilters() {
  history.replaceState(null, '', location.pathname);
  readFiltersFromUrl();
  onFiltersChanged();
}
$('#resetFilters').addEventListener('click', resetFilters);

$('#openFilters').addEventListener('click', () => $('#filters').classList.add('open'));
$('#closeFilters').addEventListener('click', () => $('#filters').classList.remove('open'));

// Корзина синхронизируется между вкладками
window.addEventListener('storage', (e) => {
  if (e.key !== 'cart') return;
  state.cart = JSON.parse(e.newValue || '{}');
  renderCartCount();
  renderGrid();
  if (cartModal) renderCart();
});

readFiltersFromUrl();
loadStore();
