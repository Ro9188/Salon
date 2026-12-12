// ---------- Админ-панель ----------

let token = sessionStorage.getItem('adminToken');
const db = { settings: {}, categories: [], products: [], orders: [] };

const STATUSES = {
  new: { name: 'Новый', cls: 'red' },
  processing: { name: 'В работе', cls: 'yellow' },
  shipped: { name: 'Отправлен', cls: '' },
  done: { name: 'Выполнен', cls: 'green' },
  cancelled: { name: 'Отменён', cls: '' },
};

const adminApi = (url, opts = {}) => api(url, { ...opts, token }).catch((err) => {
  if (err.status === 401) showLogin();
  throw err;
});

const catName = (id) => db.categories.find((c) => c.id === id)?.name || '—';
const fmtDate = (ts) => new Date(ts).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

// ---------- Вход / выход ----------

function showLogin() {
  token = null;
  sessionStorage.removeItem('adminToken');
  $('#app').classList.add('hidden');
  $('#login').classList.remove('hidden');
  document.querySelectorAll('.overlay').forEach((o) => o.remove());
  document.body.style.overflow = '';
  $('#loginForm').password.focus();
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  try {
    ({ token } = await api('/api/admin/login', { method: 'POST', body: { password: form.password.value } }));
    sessionStorage.setItem('adminToken', token);
    form.reset();
    $('.error-text', form).textContent = '';
    start();
  } catch (err) {
    $('.error-text', form).textContent = err.message;
    form.password.select();
  }
});

$('#logoutBtn').addEventListener('click', async () => {
  await api('/api/admin/logout', { method: 'POST', token }).catch(() => {});
  showLogin();
});

async function start() {
  try {
    const [store, orders] = await Promise.all([api('/api/store'), adminApi('/api/admin/orders')]);
    Object.assign(db, store, { orders });
  } catch {
    return; // 401 уже показал форму входа
  }
  setCurrency(db.settings.currency);
  $('#login').classList.add('hidden');
  $('#app').classList.remove('hidden');
  renderAll();
}

function renderAll() {
  $('#shopName').textContent = db.settings.shopName;
  renderStats();
  renderProducts();
  renderCategories();
  renderOrders();
  renderSettings();
}

// ---------- Статистика ----------

function renderStats() {
  const active = db.orders.filter((o) => o.status !== 'cancelled');
  const revenue = active.reduce((s, o) => s + o.total, 0);
  const newCount = db.orders.filter((o) => o.status === 'new').length;
  const outOfStock = db.products.filter((p) => p.stock <= 0).length;
  const stats = [
    ['📦 Товаров', db.products.length],
    ['⚠️ Нет в наличии', outOfStock],
    ['🧾 Новых заказов', newCount],
    ['💰 Сумма заказов', money(revenue)],
  ];
  $('#stats').innerHTML = stats.map(([k, v]) => `<div class="stat"><span>${k}</span><b>${esc(v)}</b></div>`).join('');
  $('#newOrdersBadge').innerHTML = newCount ? `<span class="badge-inline">${newCount}</span>` : '';
}

// ---------- Вкладки ----------

$('#tabs').addEventListener('click', (e) => {
  const tab = e.target.closest('.tab');
  if (!tab) return;
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
  document.querySelectorAll('[data-panel]').forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== tab.dataset.tab));
  if (tab.dataset.tab === 'orders') refreshOrders();
});

// ---------- Товары ----------

function renderProducts() {
  const catSel = $('#productCatFilter');
  const current = catSel.value;
  catSel.innerHTML = `<option value="">Все категории</option>` +
    db.categories.map((c) => `<option value="${esc(c.id)}">${esc(c.emoji)} ${esc(c.name)}</option>`).join('');
  catSel.value = db.categories.some((c) => c.id === current) ? current : '';

  const q = $('#productSearch').value.trim().toLowerCase();
  const list = db.products.filter((p) => (!q || p.name.toLowerCase().includes(q)) && (!catSel.value || p.category === catSel.value));

  $('#productRows').innerHTML = list.length ? list.map((p) => `
    <tr>
      <td><div class="thumb">${productImage(p, db.categories)}</div></td>
      <td><b>${esc(p.name)}</b></td>
      <td>${esc(catName(p.category))}</td>
      <td style="white-space:nowrap">${money(p.price)}${p.oldPrice ? `<br><s class="stock-note">${money(p.oldPrice)}</s>` : ''}</td>
      <td><span class="pill ${p.stock <= 0 ? 'red' : p.stock <= 5 ? 'yellow' : 'green'}">${p.stock} шт.</span></td>
      <td>${p.featured ? '🔥 Хит' : ''}</td>
      <td><div class="actions">
        <button class="btn btn-ghost btn-sm" data-edit="${esc(p.id)}">✏️ Изменить</button>
        <button class="btn btn-ghost btn-sm" data-del="${esc(p.id)}" title="Удалить">🗑️</button>
      </div></td>
    </tr>`).join('') : `<tr><td colspan="7" class="empty">Товаров не найдено</td></tr>`;
}

$('#productSearch').addEventListener('input', renderProducts);
$('#productCatFilter').addEventListener('change', renderProducts);
$('#addProductBtn').addEventListener('click', () => productForm());

$('#productRows').addEventListener('click', async (e) => {
  const edit = e.target.closest('[data-edit]');
  const del = e.target.closest('[data-del]');
  if (edit) productForm(db.products.find((p) => p.id === edit.dataset.edit));
  if (del) {
    const p = db.products.find((x) => x.id === del.dataset.del);
    if (!p || !confirm(`Удалить товар «${p.name}»?`)) return;
    try {
      await adminApi(`/api/admin/products/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
      db.products = db.products.filter((x) => x.id !== p.id);
      renderAll();
      toast('Товар удалён');
    } catch (err) { toast(err.message, 'error'); }
  }
});

function productForm(p) {
  if (!db.categories.length) {
    toast('Сначала создайте хотя бы одну категорию', 'error');
    return;
  }
  const isNew = !p;
  p = p || { name: '', description: '', category: db.categories[0].id, price: '', oldPrice: '', stock: 10, image: '', featured: false };

  const m = openModal(`
    <form class="modal wide" id="productForm">
      <div class="modal-head"><h2>${isNew ? '➕ Новый товар' : '✏️ Редактирование'}</h2><button type="button" class="icon-btn" data-close>✕</button></div>
      <div class="modal-body">
        <label class="field"><span>Название *</span><input class="input" name="name" required maxlength="120" value="${esc(p.name)}"></label>
        <label class="field"><span>Описание</span><textarea class="input" name="description" maxlength="2000">${esc(p.description)}</textarea></label>
        <div class="row">
          <label class="field"><span>Категория *</span>
            <select class="input" name="category">${db.categories.map((c) => `<option value="${esc(c.id)}" ${c.id === p.category ? 'selected' : ''}>${esc(c.emoji)} ${esc(c.name)}</option>`).join('')}</select>
          </label>
          <label class="field"><span>Остаток на складе, шт. *</span><input class="input" name="stock" type="number" min="0" step="1" required value="${esc(p.stock)}"></label>
        </div>
        <div class="row">
          <label class="field"><span>Цена, ${esc(db.settings.currency)} *</span><input class="input" name="price" type="number" min="0" step="0.01" required value="${esc(p.price)}"></label>
          <label class="field"><span>Старая цена (для скидки)</span><input class="input" name="oldPrice" type="number" min="0" step="0.01" value="${esc(p.oldPrice ?? '')}" placeholder="не обязательно"></label>
        </div>
        <div class="field"><span>Картинка</span>
          <div class="img-upload">
            <div class="preview" id="imgPreview"></div>
            <div class="controls">
              <input type="file" id="imgFile" accept="image/jpeg,image/png,image/webp,image/gif" hidden>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button type="button" class="btn btn-ghost btn-sm" id="uploadBtn">📁 Загрузить файл</button>
                <button type="button" class="btn btn-ghost btn-sm" id="clearImgBtn">Убрать</button>
              </div>
              <input class="input" name="image" placeholder="или вставьте ссылку https://…" value="${esc(p.image)}">
            </div>
          </div>
        </div>
        <label class="check"><input type="checkbox" name="featured" ${p.featured ? 'checked' : ''}> 🔥 Отметить как «Хит продаж»</label>
        <p class="error-text" style="margin-top:12px"></p>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn btn-ghost" data-close>Отмена</button>
        <button class="btn" type="submit">💾 ${isNew ? 'Создать' : 'Сохранить'}</button>
      </div>
    </form>`);

  const form = $('#productForm', m.el);
  const preview = () => {
    $('#imgPreview', form).innerHTML = productImage({ ...p, image: form.image.value.trim(), category: form.category.value }, db.categories);
  };
  preview();
  form.image.addEventListener('input', preview);
  form.category.addEventListener('change', preview);
  $('#clearImgBtn', form).addEventListener('click', () => { form.image.value = ''; preview(); });
  $('#uploadBtn', form).addEventListener('click', () => $('#imgFile', form).click());
  $('#imgFile', form).addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('image', file);
    const btn = $('#uploadBtn', form);
    btn.disabled = true;
    btn.textContent = '⏳ Загрузка…';
    try {
      const { url } = await adminApi('/api/admin/upload', { method: 'POST', form: fd });
      form.image.value = url;
      preview();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '📁 Загрузить файл';
      e.target.value = '';
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = {
      name: form.name.value,
      description: form.description.value,
      category: form.category.value,
      price: form.price.value,
      oldPrice: form.oldPrice.value || null,
      stock: form.stock.value,
      image: form.image.value.trim(),
      featured: form.featured.checked,
    };
    const submit = $('[type=submit]', form);
    submit.disabled = true;
    try {
      if (isNew) {
        const created = await adminApi('/api/admin/products', { method: 'POST', body });
        db.products.unshift(created);
      } else {
        const updated = await adminApi(`/api/admin/products/${encodeURIComponent(p.id)}`, { method: 'PUT', body });
        db.products = db.products.map((x) => (x.id === updated.id ? updated : x));
      }
      m.close();
      renderAll();
      toast(isNew ? 'Товар добавлен' : 'Изменения сохранены');
    } catch (err) {
      $('.error-text', form).textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  });
}

// ---------- Категории ----------

function renderCategories() {
  const counts = {};
  for (const p of db.products) counts[p.category] = (counts[p.category] || 0) + 1;
  $('#categoryRows').innerHTML = db.categories.length ? db.categories.map((c) => `
    <form class="cat-row" data-cat="${esc(c.id)}">
      <input class="input emoji-input" name="emoji" value="${esc(c.emoji)}" maxlength="8">
      <input class="input" name="name" value="${esc(c.name)}" required maxlength="60">
      <span class="count">${counts[c.id] || 0} ${plural(counts[c.id] || 0, 'товар', 'товара', 'товаров')}</span>
      <button class="btn btn-ghost btn-sm" title="Сохранить">💾</button>
      <button type="button" class="btn btn-ghost btn-sm" data-del-cat title="Удалить">🗑️</button>
    </form>`).join('') : '<p class="empty">Категорий пока нет</p>';
}

$('#addCategoryForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  try {
    const cat = await adminApi('/api/admin/categories', { method: 'POST', body: { name: form.name.value, emoji: form.emoji.value } });
    db.categories.push(cat);
    form.reset();
    renderAll();
    toast('Категория добавлена');
  } catch (err) { toast(err.message, 'error'); }
});

$('#categoryRows').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  try {
    const cat = await adminApi(`/api/admin/categories/${encodeURIComponent(form.dataset.cat)}`, {
      method: 'PUT', body: { name: form.name.value, emoji: form.emoji.value },
    });
    db.categories = db.categories.map((c) => (c.id === cat.id ? cat : c));
    renderAll();
    toast('Категория сохранена');
  } catch (err) { toast(err.message, 'error'); }
});

$('#categoryRows').addEventListener('click', async (e) => {
  if (!e.target.closest('[data-del-cat]')) return;
  const id = e.target.closest('[data-cat]').dataset.cat;
  if (!confirm(`Удалить категорию «${catName(id)}»?`)) return;
  try {
    await adminApi(`/api/admin/categories/${encodeURIComponent(id)}`, { method: 'DELETE' });
    db.categories = db.categories.filter((c) => c.id !== id);
    renderAll();
    toast('Категория удалена');
  } catch (err) { toast(err.message, 'error'); }
});

// ---------- Заказы ----------

async function refreshOrders() {
  try {
    const [orders, store] = await Promise.all([adminApi('/api/admin/orders'), api('/api/store')]);
    db.orders = orders;
    db.products = store.products; // остатки могли измениться после покупок
    renderAll();
  } catch { /* ошибка уже обработана */ }
}

const orderFilter = $('#orderStatusFilter');
orderFilter.innerHTML = `<option value="">Все статусы</option>` +
  Object.entries(STATUSES).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join('');
orderFilter.addEventListener('change', renderOrders);

function renderOrders() {
  const list = db.orders.filter((o) => !orderFilter.value || o.status === orderFilter.value);
  if (!list.length) {
    $('#orderList').innerHTML = `<div class="empty" style="box-shadow:none"><div class="big">🧾</div><p>Заказов пока нет</p></div>`;
    return;
  }
  $('#orderList').innerHTML = list.map((o) => `
    <div class="order" data-order="${esc(o.id)}">
      <div class="order-head">
        <h4>Заказ №${esc(o.number)} <span class="pill ${STATUSES[o.status]?.cls}">${STATUSES[o.status]?.name}</span></h4>
        <span class="stock-note">${fmtDate(o.createdAt)}</span>
      </div>
      <div class="order-meta">
        <span>👤 ${esc(o.customer.name)}</span>
        <span>📞 <a href="tel:${esc(o.customer.phone)}">${esc(o.customer.phone)}</a></span>
        ${o.customer.address ? `<span>📍 ${esc(o.customer.address)}</span>` : ''}
        ${o.customer.comment ? `<span>💬 ${esc(o.customer.comment)}</span>` : ''}
      </div>
      <ul class="order-items">
        ${o.items.map((i) => `<li>${esc(i.name)} — ${i.qty} × ${money(i.price)} = <b>${money(i.qty * i.price)}</b></li>`).join('')}
      </ul>
      <div class="order-foot">
        <b>Итого: ${money(o.total)}</b>
        <div style="display:flex;gap:8px">
          <select class="input" data-status>
            ${Object.entries(STATUSES).map(([k, v]) => `<option value="${k}" ${k === o.status ? 'selected' : ''}>${v.name}</option>`).join('')}
          </select>
          <button class="btn btn-ghost btn-sm" data-del-order title="Удалить заказ">🗑️</button>
        </div>
      </div>
    </div>`).join('');
}

$('#orderList').addEventListener('change', async (e) => {
  if (!e.target.matches('[data-status]')) return;
  const id = e.target.closest('[data-order]').dataset.order;
  try {
    await adminApi(`/api/admin/orders/${encodeURIComponent(id)}`, { method: 'PUT', body: { status: e.target.value } });
    await refreshOrders();
    toast('Статус обновлён');
  } catch (err) { toast(err.message, 'error'); renderOrders(); }
});

$('#orderList').addEventListener('click', async (e) => {
  if (!e.target.closest('[data-del-order]')) return;
  const id = e.target.closest('[data-order]').dataset.order;
  if (!confirm('Удалить заказ из списка? Остатки на складе не изменятся.')) return;
  try {
    await adminApi(`/api/admin/orders/${encodeURIComponent(id)}`, { method: 'DELETE' });
    db.orders = db.orders.filter((o) => o.id !== id);
    renderAll();
    toast('Заказ удалён');
  } catch (err) { toast(err.message, 'error'); }
});

// ---------- Настройки ----------

function renderSettings() {
  const f = $('#settingsForm');
  for (const k of ['shopName', 'tagline', 'phone', 'currency']) f[k].value = db.settings[k] || '';
}

$('#settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    db.settings = await adminApi('/api/admin/settings', {
      method: 'PUT',
      body: { shopName: f.shopName.value, tagline: f.tagline.value, phone: f.phone.value, currency: f.currency.value },
    });
    setCurrency(db.settings.currency);
    renderAll();
    toast('Настройки сохранены');
  } catch (err) { toast(err.message, 'error'); }
});

// ---------- Старт ----------

if (token) start(); else showLogin();
