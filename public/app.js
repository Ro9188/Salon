// ---------- Витрина магазина ----------

const S = {
  settings: {},
  categories: [],
  products: [],
  cart: JSON.parse(localStorage.getItem('cart') || '{}'), // { productId: qty }
  me: { known: false, profile: {}, orders: [], tickets: [] }, // то, что сайт помнит о человеке
  filters: { q: '', cats: new Set(), min: '', max: '', inStock: false, onSale: false, featured: false, sort: 'popular' },
  freshOrder: null,
};

const view = $('#view');
let cartModal = null;
let lastRoute = null;

const discount = (p) => (p.oldPrice ? Math.round((1 - p.price / p.oldPrice) * 100) : 0);
const catName = (id) => S.categories.find((c) => c.id === id)?.name || '';
const byId = (id) => S.products.find((p) => p.id === id);
const ACTIVE = ['new', 'processing', 'shipped'];

// ---------- Загрузка ----------

async function init() {
  readFiltersFromUrl();
  try {
    const [store, me] = await Promise.all([api('/api/store'), api('/api/me')]);
    Object.assign(S, store);
    S.me = me;
    setCurrency(S.settings.currency);
    // Если сайт уже знает этого человека, его корзина хранится на сервере и переживает обновление страницы
    if (me.known) S.cart = me.cart;
    const pushNeeded = !me.known && Object.keys(S.cart).length > 0;
    sanitizeCart(pushNeeded);
  } catch {
    view.innerHTML = `<div class="empty"><h3>Не удалось загрузить магазин</h3><p>Обновите страницу через минуту.</p></div>`;
    return;
  }
  renderChrome();
  route();
  setInterval(poll, 15000);
}

async function reloadStore() {
  try {
    const store = await api('/api/store');
    Object.assign(S, store);
    setCurrency(S.settings.currency);
    sanitizeCart(true);
  } catch { /* оставим что есть */ }
}

function renderChrome() {
  const s = S.settings;
  document.title = s.shopName;
  $('#shopName').textContent = s.shopName;
  $('#footerName').textContent = s.shopName;
  $('#footerPhone').textContent = s.phone || '';
  $('#year').textContent = new Date().getFullYear();
  renderCartCount();
  renderBadges();
}

function renderBadges() {
  const active = S.me.orders.filter((o) => ACTIVE.includes(o.status)).length;
  const unread = S.me.tickets.filter((t) => t.unread).length;
  for (const [id, n] of [['ordersBadge', active], ['supportBadge', unread]]) {
    const el = $(`#${id}`);
    el.textContent = n;
    el.classList.toggle('hidden', !n);
  }
}

// ---------- Маршрутизация ----------

function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  return { name: parts[0] || 'catalog', a: parts[1], b: parts[2], c: parts[3] };
}

function route() {
  const r = parseRoute();
  if (!['catalog', 'orders', 'support'].includes(r.name)) r.name = 'catalog';
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === r.name));
  if (r.name !== lastRoute) window.scrollTo(0, 0);
  lastRoute = r.name;
  if (r.name === 'orders') renderOrders();
  else if (r.name === 'support') renderSupport(r);
  else renderCatalog();
}
window.addEventListener('hashchange', route);

// ---------- Каталог: фильтры ----------

function readFiltersFromUrl() {
  const q = new URLSearchParams(location.search);
  const f = S.filters;
  f.q = q.get('q') || '';
  f.cats = new Set((q.get('cat') || '').split(',').filter(Boolean));
  f.min = q.get('min') || '';
  f.max = q.get('max') || '';
  f.inStock = q.has('stock');
  f.onSale = q.has('sale');
  f.featured = q.has('hit');
  f.sort = q.get('sort') || 'popular';
}

function writeFiltersToUrl() {
  const f = S.filters;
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
  history.replaceState(null, '', (s ? `?${s}` : location.pathname) + location.hash);
}

function filteredProducts() {
  const f = S.filters;
  const q = f.q.trim().toLowerCase();
  const min = f.min === '' ? -Infinity : Number(f.min);
  const max = f.max === '' ? Infinity : Number(f.max);
  const list = S.products.filter((p) => {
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

function renderCatalog() {
  const f = S.filters;
  view.innerHTML = `
    <section class="page-head">
      <div>
        <h1>Каталог</h1>
        ${S.settings.tagline ? `<p class="lede">${esc(S.settings.tagline)}</p>` : ''}
      </div>
      <label class="searchbox"><input id="search" type="search" placeholder="Найти товар" autocomplete="off" value="${esc(f.q)}"></label>
    </section>
    <div class="shop">
      <aside class="filters" id="filters">
        <div class="group"><h4>Категория</h4><div id="catChecks"></div></div>
        <div class="group">
          <h4>Цена, ${esc(S.settings.currency)}</h4>
          <div class="price-range">
            <input class="input" id="priceMin" type="number" min="0" placeholder="от" value="${esc(f.min)}">
            <span>—</span>
            <input class="input" id="priceMax" type="number" min="0" placeholder="до" value="${esc(f.max)}">
          </div>
        </div>
        <div class="group">
          <h4>Показать</h4>
          <label class="check"><input type="checkbox" id="inStock" ${f.inStock ? 'checked' : ''}> Только в наличии</label>
          <label class="check"><input type="checkbox" id="onSale" ${f.onSale ? 'checked' : ''}> Со скидкой</label>
          <label class="check"><input type="checkbox" id="featured" ${f.featured ? 'checked' : ''}> Хиты</label>
        </div>
        <button class="link muted" data-act="reset">Сбросить фильтры</button>
        <button class="btn btn-block filters-close" data-act="closeFilters">Показать товары</button>
      </aside>
      <div class="listing">
        <div class="toolbar">
          <div class="toolbar-left"><button class="link filters-open" data-act="openFilters">Фильтры</button><span id="resultCount"></span></div>
          <select class="input" id="sort" aria-label="Сортировка">
            ${[['popular', 'Сначала популярные'], ['new', 'Сначала новые'], ['cheap', 'Сначала дешёвые'], ['expensive', 'Сначала дорогие'], ['discount', 'По размеру скидки'], ['name', 'По названию']]
              .map(([v, t]) => `<option value="${v}" ${f.sort === v ? 'selected' : ''}>${t}</option>`).join('')}
          </select>
        </div>
        <div class="grid" id="grid"></div>
      </div>
    </div>`;
  renderCategoryChecks();
  renderGrid();
}

function renderCategoryChecks() {
  const counts = {};
  for (const p of S.products) counts[p.category] = (counts[p.category] || 0) + 1;
  for (const id of S.filters.cats) if (!S.categories.some((c) => c.id === id)) S.filters.cats.delete(id);
  $('#catChecks').innerHTML = S.categories.map((c) => `
    <label class="check"><input type="checkbox" value="${esc(c.id)}" ${S.filters.cats.has(c.id) ? 'checked' : ''}>
      ${esc(c.name)} <span class="n num">${counts[c.id] || 0}</span></label>`).join('');
}

function onFiltersChanged() {
  writeFiltersToUrl();
  renderGrid();
}

function resetFilters() {
  Object.assign(S.filters, { q: '', cats: new Set(), min: '', max: '', inStock: false, onSale: false, featured: false, sort: 'popular' });
  writeFiltersToUrl();
  renderCatalog();
}

// ---------- Каталог: карточки ----------

function cardActions(p) {
  if (p.stock <= 0) return `<button class="btn btn-line btn-block" disabled>Нет в наличии</button>`;
  const qty = S.cart[p.id] || 0;
  if (!qty) return `<button class="btn btn-line btn-block" data-act="add" data-id="${esc(p.id)}">В корзину</button>`;
  return `
    <div class="qty">
      <button data-act="dec" data-id="${esc(p.id)}" aria-label="Меньше">−</button>
      <span>${qty}</span>
      <button data-act="inc" data-id="${esc(p.id)}" aria-label="Больше" ${qty >= p.stock ? 'disabled' : ''}>+</button>
    </div>`;
}

function tags(p) {
  const out = [];
  if (p.oldPrice) out.push(`<span class="tag sale">−${discount(p)}%</span>`);
  if (p.featured) out.push('<span class="tag">Хит</span>');
  if (p.stock <= 0) out.push('<span class="tag out">Нет в наличии</span>');
  return out.length ? `<div class="tags">${out.join('')}</div>` : '';
}

const priceHtml = (p) => `<div class="price"><b>${money(p.price)}</b>${p.oldPrice ? `<s>${money(p.oldPrice)}</s>` : ''}</div>`;

function renderGrid() {
  const grid = $('#grid');
  if (!grid) return;
  const list = filteredProducts();
  $('#resultCount').textContent = `${list.length} ${plural(list.length, 'товар', 'товара', 'товаров')}`;
  if (!list.length) {
    grid.innerHTML = `<div class="empty" style="grid-column:1/-1">
      <h3>Ничего не нашлось</h3><p>Попробуйте изменить запрос или убрать часть фильтров.</p>
      <button class="btn btn-line" data-act="reset">Сбросить фильтры</button></div>`;
    return;
  }
  grid.innerHTML = list.map((p) => `
    <article class="card" data-card="${esc(p.id)}">
      <a class="card-media" data-act="open" data-id="${esc(p.id)}" role="button" aria-label="${esc(p.name)}">${productImage(p)}${tags(p)}</a>
      <div class="card-info">
        <span class="card-cat">${esc(catName(p.category))}</span>
        <h3 class="card-name" data-act="open" data-id="${esc(p.id)}">${esc(p.name)}</h3>
        ${p.stock > 0 && p.stock <= 5 ? `<span class="stock-note low">Осталось ${p.stock} шт.</span>` : ''}
        <div class="card-foot">
          ${priceHtml(p)}
          <div class="card-actions">${cardActions(p)}</div>
        </div>
      </div>
    </article>`).join('');
}

// Точечно обновить кнопки одного товара, не перерисовывая сетку
function refreshProduct(id) {
  const p = byId(id);
  if (!p) return;
  const sel = CSS.escape(id);
  const card = document.querySelector(`[data-card="${sel}"] .card-actions`);
  if (card) card.innerHTML = cardActions(p);
  const pv = document.querySelector(`[data-pv="${sel}"]`);
  if (pv) pv.innerHTML = cardActions(p);
}

function openProduct(id) {
  const p = byId(id);
  if (!p) return;
  openModal(`
    <div class="modal wide">
      <div class="modal-head"><span class="card-cat">${esc(catName(p.category))}</span><button class="x" data-close aria-label="Закрыть">×</button></div>
      <div class="modal-body product-view">
        <div class="pv-img">${productImage(p)}${tags(p)}</div>
        <div>
          <h2>${esc(p.name)}</h2>
          ${priceHtml(p)}
          ${p.oldPrice ? `<p class="small muted" style="margin-top:4px">Экономия ${money(p.oldPrice - p.price)}</p>` : ''}
          <p class="desc">${esc(p.description || 'Описание пока не добавлено.')}</p>
          <p class="stock-note ${p.stock > 0 && p.stock <= 5 ? 'low' : ''}">${p.stock <= 0 ? 'Нет в наличии' : p.stock <= 5 ? `Осталось ${p.stock} шт.` : 'В наличии'}</p>
          <div class="buy">
            <div data-pv="${esc(p.id)}">${cardActions(p)}</div>
            <button class="btn btn-line btn-block" data-act="ask" data-id="${esc(p.id)}">Задать вопрос о товаре</button>
          </div>
        </div>
      </div>
    </div>`);
}

// ---------- Корзина (хранится в браузере и на сервере) ----------

let cartTimer;
function saveCart(push = true) {
  localStorage.setItem('cart', JSON.stringify(S.cart));
  renderCartCount();
  if (!push) return;
  clearTimeout(cartTimer);
  cartTimer = setTimeout(() => api('/api/me/cart', { method: 'PUT', body: { cart: S.cart } }).catch(() => {}), 350);
}

function sanitizeCart(push) {
  let changed = false;
  for (const [id, qty] of Object.entries(S.cart)) {
    const p = byId(id);
    const fixed = p && p.stock > 0 ? Math.min(Math.max(1, Math.floor(qty)), p.stock) : 0;
    if (!fixed) { delete S.cart[id]; changed = true; }
    else if (fixed !== qty) { S.cart[id] = fixed; changed = true; }
  }
  saveCart(push || changed);
}

function setQty(id, qty) {
  const p = byId(id);
  if (!p) return;
  if (qty > p.stock) {
    toast(`В наличии только ${p.stock} шт.`, 'error');
    qty = p.stock;
  }
  if (qty <= 0) delete S.cart[id]; else S.cart[id] = qty;
  saveCart();
  refreshProduct(id);
  if (cartModal) renderCart();
}

const cartLines = () => Object.entries(S.cart).map(([id, qty]) => ({ p: byId(id), qty })).filter((l) => l.p);

function renderCartCount() {
  $('#cartCount').textContent = Object.values(S.cart).reduce((s, q) => s + q, 0);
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
      <div class="modal-head"><h2>Корзина</h2><button class="x" data-close aria-label="Закрыть">×</button></div>
      <div class="modal-body"><div class="empty"><h3>Здесь пока пусто</h3><p>Добавьте что-нибудь из каталога.</p><button class="btn btn-line" data-close>В каталог</button></div></div>`;
    return;
  }

  drawer.innerHTML = `
    <div class="modal-head"><h2>Корзина, ${count}</h2><button class="x" data-close aria-label="Закрыть">×</button></div>
    <div class="modal-body">
      ${lines.map(({ p, qty }) => `
        <div class="cart-item">
          <div class="thumb">${productImage(p)}</div>
          <div>
            <div class="name">${esc(p.name)}</div>
            <div class="sub num">${money(p.price)} × ${qty}</div>
            <div class="line">
              <div class="qty">
                <button data-act="dec" data-id="${esc(p.id)}" aria-label="Меньше">−</button><span>${qty}</span>
                <button data-act="inc" data-id="${esc(p.id)}" aria-label="Больше" ${qty >= p.stock ? 'disabled' : ''}>+</button>
              </div>
              <b class="num">${money(p.price * qty)}</b>
            </div>
            <button class="link muted small" style="margin-top:8px" data-act="remove" data-id="${esc(p.id)}">Удалить</button>
          </div>
        </div>`).join('')}
    </div>
    <div class="modal-foot">
      <div class="total-row"><span>Итого</span><b>${money(total)}</b></div>
      <button class="btn btn-block" data-act="checkout">Оформить заказ</button>
      <button class="link muted small" data-act="clear" style="align-self:center">Очистить корзину</button>
    </div>`;
}

function renderCheckout() {
  const drawer = $('.drawer', cartModal.el);
  const total = cartLines().reduce((s, l) => s + l.p.price * l.qty, 0);
  const prof = S.me.profile || {};
  drawer.innerHTML = `
    <div class="modal-head"><h2>Оформление</h2><button class="x" data-close aria-label="Закрыть">×</button></div>
    <form class="modal-body" id="checkoutForm">
      ${prof.name ? `<p class="small muted" style="margin-bottom:16px">Мы запомнили ваши данные с прошлого раза.</p>` : ''}
      <label class="field"><span>Имя</span><input class="input" name="name" required maxlength="100" value="${esc(prof.name)}"></label>
      <label class="field"><span>Телефон</span><input class="input" name="phone" type="tel" required placeholder="+7 700 000 00 00" value="${esc(prof.phone)}"></label>
      <label class="field"><span>Адрес доставки</span><input class="input" name="address" maxlength="300" value="${esc(prof.address)}"></label>
      <label class="field"><span>Комментарий к заказу</span><textarea class="input" name="comment" maxlength="1000"></textarea></label>
      <p class="error-text"></p>
    </form>
    <div class="modal-foot">
      <div class="total-row"><span>К оплате</span><b>${money(total)}</b></div>
      <button class="btn btn-block" type="submit" form="checkoutForm">Подтвердить заказ</button>
      <button class="link muted small" data-act="back" style="align-self:center">Назад в корзину</button>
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
    const items = Object.entries(S.cart).map(([id, qty]) => ({ id, qty }));
    const res = await api('/api/orders', { method: 'POST', body: { customer, items } });
    S.cart = {};
    saveCart(false);
    S.freshOrder = res.number;
    cartModal.close();
    await Promise.all([refreshMe(), reloadStore()]);
    location.hash = '#/orders';
    toast(`Заказ №${res.number} принят`);
  } catch (err) {
    $('.error-text', form).textContent = err.message;
    if (err.status === 409 || err.status === 400) reloadStore();
  } finally {
    btn.disabled = false;
  }
}

// ---------- Заказы ----------

const STATUS = { new: 'Принят', processing: 'Собираем', shipped: 'В пути', done: 'Выполнен', cancelled: 'Отменён' };
const FLOW = ['new', 'processing', 'shipped', 'done'];

function orderHtml(o) {
  const idx = FLOW.indexOf(o.status);
  const progress = o.status === 'cancelled'
    ? `<p class="order-cancelled">Заказ отменён</p>`
    : `<ol class="steps">${FLOW.map((s, i) => `<li class="${i < idx || o.status === 'done' ? 'done' : i === idx ? 'current' : ''}">${STATUS[s]}</li>`).join('')}</ol>`;
  return `
    <article class="order ${o.number === S.freshOrder ? 'fresh' : ''}" data-order="${esc(o.id)}">
      <div class="order-top"><h3>Заказ №${o.number}</h3><span class="muted small">${fmtDate(o.createdAt)}</span></div>
      ${progress}
      <div class="order-lines">
        ${o.items.map((i) => `<div class="order-line"><span>${esc(i.name)}</span><span class="q num">${i.qty} × ${money(i.price)}</span><b class="num">${money(i.qty * i.price)}</b></div>`).join('')}
      </div>
      ${o.customer.address ? `<p class="order-meta">Доставка: ${esc(o.customer.address)}</p>` : ''}
      <div class="order-bottom">
        <span class="sum">${money(o.total)}</span>
        <div class="acts">
          <a class="link" href="#/support/new/-/${o.number}">Вопрос по заказу</a>
          ${o.status === 'new' ? `<button class="link muted" data-act="cancel-order" data-id="${esc(o.id)}">Отменить</button>` : ''}
        </div>
      </div>
    </article>`;
}

function renderOrders() {
  const orders = S.me.orders;
  view.innerHTML = `
    <section class="page-head">
      <div><h1>Заказы</h1><p class="lede">Всё, что вы заказывали в этом браузере. Сайт помнит вас, поэтому заказы не пропадут после обновления страницы.</p></div>
    </section>
    <div class="narrow" style="padding-bottom:90px">
      ${orders.length ? orders.map(orderHtml).join('') : `
        <div class="empty" style="border:1px solid var(--line)"><h3>Заказов пока нет</h3><p>Оформленные заказы появятся здесь.</p><a class="btn" href="#/">Перейти в каталог</a></div>`}
    </div>`;
}

// ---------- Поддержка ----------

const dayTime = (ts) => new Date(ts).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
let openedThread = null;

function renderSupport(r) {
  const tickets = S.me.tickets;
  const composing = r.a === 'new' || !tickets.length;
  const current = composing ? null : tickets.find((t) => t.id === r.a) || tickets[0];
  openedThread = current?.id || null;

  view.innerHTML = `
    <section class="page-head">
      <div><h1>Поддержка</h1><p class="lede">Спросите про товар или заказ. Ответ появится здесь, на этой странице.</p></div>
    </section>
    <div class="support">
      <div class="thread-list">
        <a class="btn btn-line btn-sm new-btn" href="#/support/new">Новый вопрос</a>
        ${tickets.map((t) => `
          <a class="thread-item ${current && t.id === current.id ? 'active' : ''}" href="#/support/${esc(t.id)}">
            <div class="t"><span>${esc(t.productName || 'Общий вопрос')}</span>${t.unread ? '<span class="dot" title="Есть ответ"></span>' : ''}</div>
            <div class="snip">${esc(t.messages[t.messages.length - 1].text)}</div>
            <div class="when">${dayTime(t.updatedAt)}${t.status === 'closed' ? ' · закрыт' : ''}</div>
          </a>`).join('')}
      </div>
      <div class="thread-pane" id="pane"></div>
    </div>`;

  if (composing) renderCompose(r);
  else renderThread(current);
}

function renderCompose(r) {
  const prof = S.me.profile || {};
  const productId = r.b && r.b !== '-' && byId(r.b) ? r.b : '';
  const orderNo = r.c || '';
  $('#pane').innerHTML = `
    <form class="compose" id="composeForm">
      <h3>Новый вопрос</h3>
      <p class="lede">Отвечаем в рабочее время, обычно в течение дня.</p>
      <label class="field"><span>О чём вопрос</span>
        <select class="input" name="productId">
          <option value="">Общий вопрос</option>
          ${S.products.map((p) => `<option value="${esc(p.id)}" ${p.id === productId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
        </select>
      </label>
      <label class="field"><span>Ваш вопрос</span><textarea class="input" name="message" required maxlength="2000" placeholder="Например: есть ли этот товар в другом цвете?">${orderNo ? `По заказу №${esc(orderNo)}: ` : ''}</textarea></label>
      <div class="row">
        <label class="field"><span>Имя</span><input class="input" name="name" maxlength="100" value="${esc(prof.name)}"></label>
        <label class="field"><span>Телефон, если хотите звонок</span><input class="input" name="phone" type="tel" maxlength="40" value="${esc(prof.phone)}"></label>
      </div>
      <p class="error-text"></p>
      <button class="btn">Отправить</button>
    </form>`;
  const form = $('#composeForm');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('.btn', form);
    btn.disabled = true;
    try {
      const t = await api('/api/tickets', { method: 'POST', body: Object.fromEntries(new FormData(form)) });
      S.me.tickets.unshift(t);
      await refreshMe();
      toast('Вопрос отправлен');
      location.hash = `#/support/${t.id}`;
    } catch (err) {
      $('.error-text', form).textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });
  const ta = form.message;
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}

function msgsHtml(t) {
  return t.messages.map((m) => `
    <div class="msg ${m.from === 'customer' ? 'me' : 'shop'}">
      <div class="who">${m.from === 'customer' ? 'Вы' : 'Магазин'} · ${dayTime(m.at)}</div>
      <div class="body">${esc(m.text)}</div>
    </div>`).join('');
}

function renderThread(t) {
  const product = t.productId ? byId(t.productId) : null;
  $('#pane').innerHTML = `
    <div class="thread-head">
      <div>
        <h3>${esc(t.productName || 'Общий вопрос')}</h3>
        <p class="small muted">Обращение №${t.number}${t.status === 'closed' ? ' · закрыто' : ''}</p>
      </div>
      ${product ? `<button class="link" data-act="open" data-id="${esc(product.id)}">Открыть товар</button>` : ''}
    </div>
    <div class="msgs" id="msgs">${msgsHtml(t)}</div>
    ${t.status === 'closed' ? '<p class="closed-note">Обращение закрыто. Новое сообщение откроет его снова.</p>' : ''}
    <form class="reply-form" id="replyForm" data-id="${esc(t.id)}">
      <textarea class="input" name="text" required maxlength="2000" placeholder="Ваше сообщение"></textarea>
      <button class="btn">Отправить</button>
    </form>`;
  const box = $('#msgs');
  box.scrollTop = box.scrollHeight;

  const form = $('#replyForm');
  const send = async () => {
    const text = form.text.value.trim();
    if (!text) return;
    const btn = $('.btn', form);
    btn.disabled = true;
    try {
      const updated = await api(`/api/tickets/${encodeURIComponent(t.id)}/messages`, { method: 'POST', body: { text } });
      S.me.tickets = S.me.tickets.map((x) => (x.id === updated.id ? updated : x));
      renderSupport({ a: updated.id });
    } catch (err) {
      toast(err.message, 'error');
      btn.disabled = false;
    }
  };
  form.addEventListener('submit', (e) => { e.preventDefault(); send(); });
  form.text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } });

  if (t.unread) {
    t.unread = false;
    renderBadges();
    api(`/api/tickets/${encodeURIComponent(t.id)}/read`, { method: 'POST' }).catch(() => {});
    document.querySelector(`.thread-item[href="#/support/${CSS.escape(t.id)}"] .dot`)?.remove();
  }
}

// ---------- Обновление «в фоне» ----------

async function refreshMe() {
  const me = await api('/api/me');
  S.me = me;
  renderBadges();
}

async function poll() {
  if (document.hidden) return;
  const before = JSON.stringify([S.me.orders, S.me.tickets]);
  try { await refreshMe(); } catch { return; }
  if (JSON.stringify([S.me.orders, S.me.tickets]) === before) return;

  const r = parseRoute();
  if (r.name === 'orders' && !$('.overlay')) renderOrders();
  if (r.name === 'support') {
    const t = S.me.tickets.find((x) => x.id === openedThread);
    const typing = document.activeElement?.closest?.('form');
    // Если человек сейчас печатает, обновляем только переписку и список, а не форму
    if (t && typing) {
      const box = $('#msgs');
      if (box) { box.innerHTML = msgsHtml(t); box.scrollTop = box.scrollHeight; }
    } else if (!typing) {
      renderSupport(r);
    }
  }
}

// ---------- События ----------

document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const id = t.dataset.id;
  switch (t.dataset.act) {
    case 'open': openProduct(id); break;
    case 'ask':
      document.querySelectorAll('.overlay').forEach((o) => o.remove());
      document.body.style.overflow = '';
      location.hash = `#/support/new/${id}`;
      break;
    case 'add': setQty(id, 1); break;
    case 'inc': setQty(id, (S.cart[id] || 0) + 1); break;
    case 'dec': setQty(id, (S.cart[id] || 0) - 1); break;
    case 'remove': setQty(id, 0); break;
    case 'clear': {
      const ids = Object.keys(S.cart);
      S.cart = {};
      saveCart();
      ids.forEach(refreshProduct);
      renderCart();
      break;
    }
    case 'checkout': renderCheckout(); break;
    case 'back': renderCart(); break;
    case 'reset': resetFilters(); break;
    case 'openFilters': $('#filters').classList.add('open'); break;
    case 'closeFilters': $('#filters').classList.remove('open'); break;
    case 'cancel-order':
      if (!confirm('Отменить заказ?')) break;
      try {
        await api(`/api/orders/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
        await Promise.all([refreshMe(), reloadStore()]);
        renderOrders();
        toast('Заказ отменён');
      } catch (err) { toast(err.message, 'error'); }
      break;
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

// Фильтры (делегирование: каталог перерисовывается при переходах между вкладками)
let searchTimer;
view.addEventListener('input', (e) => {
  const f = S.filters;
  if (e.target.id === 'search') {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { f.q = e.target.value; onFiltersChanged(); }, 200);
  } else if (e.target.id === 'priceMin') { f.min = e.target.value; onFiltersChanged(); }
  else if (e.target.id === 'priceMax') { f.max = e.target.value; onFiltersChanged(); }
});

view.addEventListener('change', (e) => {
  const f = S.filters;
  const el = e.target;
  if (el.closest('#catChecks')) {
    if (el.checked) f.cats.add(el.value); else f.cats.delete(el.value);
    onFiltersChanged();
  } else if (el.id === 'inStock') { f.inStock = el.checked; onFiltersChanged(); }
  else if (el.id === 'onSale') { f.onSale = el.checked; onFiltersChanged(); }
  else if (el.id === 'featured') { f.featured = el.checked; onFiltersChanged(); }
  else if (el.id === 'sort') { f.sort = el.value; onFiltersChanged(); }
});

// Корзина синхронизируется между вкладками
window.addEventListener('storage', (e) => {
  if (e.key !== 'cart') return;
  S.cart = JSON.parse(e.newValue || '{}');
  renderCartCount();
  if (parseRoute().name === 'catalog') renderGrid();
  if (cartModal) renderCart();
});

document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

init();
