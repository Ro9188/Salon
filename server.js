const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '12345';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, 'uploads');
const DATA_FILE = path.join(DATA_DIR, 'store.json');
const TOKEN_TTL = 12 * 60 * 60 * 1000; // 12 часов
const COOKIE_TTL = 400 * 24 * 60 * 60 * 1000; // ~13 месяцев
const FORGET_AFTER = 180 * 24 * 60 * 60 * 1000; // забываем пустых покупателей через полгода

// ---------- Хранилище (JSON-файл) ----------

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

function loadStore() {
  if (!fs.existsSync(DATA_FILE)) {
    const seed = require('./data/seed');
    fs.writeFileSync(DATA_FILE, JSON.stringify(seed, null, 2));
  }
  const s = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  // миграция старых файлов данных
  s.customers ||= {};
  s.tickets ||= [];
  s.orders ||= [];
  return s;
}

let store = loadStore();

// Покупатели, которые давно не заходили и ничего не заказывали/не спрашивали
for (const [id, c] of Object.entries(store.customers)) {
  const hasHistory = store.orders.some((o) => o.customerId === id) || store.tickets.some((t) => t.customerId === id);
  if (!hasHistory && Date.now() - (c.lastSeen || 0) > FORGET_AFTER) delete store.customers[id];
}

function saveStore() {
  // атомарная запись: сначала во временный файл, потом переименование
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}

const newId = (prefix) => prefix + crypto.randomBytes(5).toString('hex');

// ---------- Валидация ----------

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const str = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function num(v, { min = 0, max = 1e9, allowNull = false } = {}) {
  if (allowNull && (v === null || v === '' || v === undefined)) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) return NaN;
  return Math.round(n * 100) / 100;
}

function parseProduct(body, existing = {}) {
  const merged = { ...existing, ...body };
  const product = {
    id: existing.id || newId('p'),
    name: str(merged.name, 120),
    description: str(merged.description, 2000),
    category: str(merged.category, 60),
    price: num(merged.price),
    oldPrice: num(merged.oldPrice, { allowNull: true }),
    stock: Math.floor(num(merged.stock, { max: 1e6 })),
    image: str(merged.image, 500),
    featured: Boolean(merged.featured),
    createdAt: existing.createdAt || Date.now(),
  };
  if (!product.name) throw new HttpError(400, 'Укажите название товара');
  if (Number.isNaN(product.price)) throw new HttpError(400, 'Некорректная цена');
  if (Number.isNaN(product.oldPrice)) throw new HttpError(400, 'Некорректная старая цена');
  if (Number.isNaN(product.stock)) throw new HttpError(400, 'Некорректное количество');
  if (product.oldPrice !== null && product.oldPrice <= product.price) product.oldPrice = null;
  if (!store.categories.some((c) => c.id === product.category)) {
    throw new HttpError(400, 'Выберите существующую категорию');
  }
  if (product.image && !/^(\/uploads\/|https?:\/\/)/.test(product.image)) {
    throw new HttpError(400, 'Картинка должна быть загружена или начинаться с http(s)://');
  }
  return product;
}

// ---------- Авторизация админа ----------

const tokens = new Map(); // token -> expiresAt
const loginAttempts = new Map(); // ip -> { count, resetAt }

function checkPassword(input) {
  const a = crypto.createHash('sha256').update(String(input)).digest();
  const b = crypto.createHash('sha256').update(ADMIN_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}

function requireAdmin(req, _res, next) {
  const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const exp = tokens.get(token);
  if (!exp || exp < Date.now()) {
    tokens.delete(token);
    throw new HttpError(401, 'Требуется вход администратора');
  }
  next();
}

// ---------- Покупатель: «запоминаем» человека по cookie ----------

function identify(req, res, next) {
  const m = /(?:^|;\s*)sid=([a-f0-9]{48})(?:;|$)/.exec(req.headers.cookie || '');
  let sid = m && m[1];
  if (!sid) {
    sid = crypto.randomBytes(24).toString('hex');
    res.cookie('sid', sid, { httpOnly: true, sameSite: 'lax', maxAge: COOKIE_TTL, path: '/' });
  }
  req.sid = sid;
  next();
}

function customerOf(sid, create = false) {
  let c = store.customers[sid];
  if (!c && create) {
    c = store.customers[sid] = { name: '', phone: '', address: '', cart: {}, createdAt: Date.now(), lastSeen: 0 };
  }
  if (c) c.lastSeen = Date.now();
  return c;
}

function cleanCart(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const [id, q] of Object.entries(input).slice(0, 100)) {
    const p = store.products.find((x) => x.id === id);
    const qty = Math.floor(Number(q));
    if (!p || p.stock <= 0 || !(qty >= 1)) continue;
    out[id] = Math.min(qty, p.stock, 99);
  }
  return out;
}

const publicOrder = ({ customerId, ...o }) => o;
const myOrders = (sid) => store.orders.filter((o) => o.customerId === sid).map(publicOrder);

function publicTicket(t) {
  return {
    id: t.id,
    number: t.number,
    productId: t.productId,
    productName: t.productName,
    status: t.status,
    unread: t.unreadCustomer,
    messages: t.messages,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}
const myTickets = (sid) =>
  store.tickets
    .filter((t) => t.customerId === sid)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(publicTicket);

// Не больше 15 сообщений в поддержку в час с одного покупателя
const supportLog = new Map();
function supportRateLimit(sid) {
  const now = Date.now();
  const list = (supportLog.get(sid) || []).filter((t) => now - t < 3600_000);
  if (list.length >= 15) throw new HttpError(429, 'Слишком много сообщений. Попробуйте через час.');
  list.push(now);
  supportLog.set(sid, list);
}

// ---------- Приложение ----------

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '200kb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d' }));
app.use('/api', identify);
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// --- Публичное API ---

app.get('/api/store', (_req, res) => {
  res.json({
    settings: store.settings,
    categories: store.categories,
    products: store.products,
  });
});

// Всё, что сайт помнит про этого человека
app.get('/api/me', (req, res) => {
  const c = customerOf(req.sid);
  res.json({
    known: Boolean(c),
    profile: { name: c?.name || '', phone: c?.phone || '', address: c?.address || '' },
    cart: c ? cleanCart(c.cart) : {},
    orders: myOrders(req.sid),
    tickets: myTickets(req.sid),
  });
});

app.put('/api/me/cart', (req, res) => {
  const c = customerOf(req.sid, true);
  c.cart = cleanCart(req.body?.cart);
  saveStore();
  res.json({ cart: c.cart });
});

app.put('/api/me/profile', (req, res) => {
  const c = customerOf(req.sid, true);
  c.name = str(req.body?.name, 100);
  c.phone = str(req.body?.phone, 40);
  c.address = str(req.body?.address, 300);
  saveStore();
  res.json({ name: c.name, phone: c.phone, address: c.address });
});

app.post('/api/orders', (req, res) => {
  const c = req.body?.customer || {};
  const customer = {
    name: str(c.name, 100),
    phone: str(c.phone, 40),
    address: str(c.address, 300),
    comment: str(c.comment, 1000),
  };
  if (!customer.name) throw new HttpError(400, 'Укажите имя');
  if (!/^[\d\s()+-]{6,}$/.test(customer.phone)) throw new HttpError(400, 'Укажите корректный телефон');

  const rawItems = Array.isArray(req.body?.items) ? req.body.items.slice(0, 100) : [];
  if (!rawItems.length) throw new HttpError(400, 'Корзина пуста');

  // Цены и наличие берём только с сервера, а не из запроса
  const items = [];
  for (const it of rawItems) {
    const product = store.products.find((p) => p.id === it.id);
    const qty = Math.floor(Number(it.qty));
    if (!product) throw new HttpError(400, 'Один из товаров больше не продаётся');
    if (!(qty >= 1)) throw new HttpError(400, 'Некорректное количество');
    if (qty > product.stock) {
      throw new HttpError(409, `«${product.name}»: в наличии только ${product.stock} шт.`);
    }
    items.push({ id: product.id, name: product.name, price: product.price, qty });
  }

  for (const it of items) store.products.find((p) => p.id === it.id).stock -= it.qty;

  const order = {
    id: newId('o'),
    number: store.orders.reduce((m, o) => Math.max(m, o.number || 0), 1000) + 1,
    customerId: req.sid,
    customer,
    items,
    total: items.reduce((s, i) => s + i.price * i.qty, 0),
    status: 'new',
    createdAt: Date.now(),
  };
  store.orders.unshift(order);

  // запоминаем контакты и очищаем корзину
  const me = customerOf(req.sid, true);
  me.name = customer.name;
  me.phone = customer.phone;
  me.address = customer.address;
  me.cart = {};

  saveStore();
  res.status(201).json({ number: order.number, total: order.total, order: publicOrder(order) });
});

// Покупатель может отменить заказ, пока его не начали собирать
app.post('/api/orders/:id/cancel', (req, res) => {
  const order = store.orders.find((o) => o.id === req.params.id && o.customerId === req.sid);
  if (!order) throw new HttpError(404, 'Заказ не найден');
  if (order.status !== 'new') throw new HttpError(409, 'Заказ уже в работе. Напишите нам в поддержку.');
  adjustStock(order, +1);
  order.status = 'cancelled';
  saveStore();
  res.json(publicOrder(order));
});

// --- Поддержка (вопросы по товарам) ---

function ownTicket(req) {
  const t = store.tickets.find((x) => x.id === req.params.id && x.customerId === req.sid);
  if (!t) throw new HttpError(404, 'Обращение не найдено');
  return t;
}

app.post('/api/tickets', (req, res) => {
  const text = str(req.body?.message, 2000);
  if (text.length < 2) throw new HttpError(400, 'Напишите ваш вопрос');
  const own = store.tickets.filter((t) => t.customerId === req.sid);
  if (own.length >= 50) throw new HttpError(429, 'Слишком много обращений. Продолжите в одном из существующих.');
  supportRateLimit(req.sid);

  const productId = str(req.body?.productId, 40);
  const product = productId ? store.products.find((p) => p.id === productId) : null;
  if (productId && !product) throw new HttpError(400, 'Товар не найден');

  const me = customerOf(req.sid, true);
  const name = str(req.body?.name, 100);
  const phone = str(req.body?.phone, 40);
  if (name) me.name = name;
  if (phone) me.phone = phone;

  const now = Date.now();
  const ticket = {
    id: newId('t'),
    number: store.tickets.reduce((m, t) => Math.max(m, t.number || 0), 0) + 1,
    customerId: req.sid,
    productId: product ? product.id : null,
    productName: product ? product.name : '',
    status: 'open',
    messages: [{ from: 'customer', text, at: now }],
    unreadAdmin: true,
    unreadCustomer: false,
    createdAt: now,
    updatedAt: now,
  };
  store.tickets.push(ticket);
  saveStore();
  res.status(201).json(publicTicket(ticket));
});

app.post('/api/tickets/:id/messages', (req, res) => {
  const t = ownTicket(req);
  const text = str(req.body?.text, 2000);
  if (text.length < 1) throw new HttpError(400, 'Напишите сообщение');
  if (t.messages.length >= 200) throw new HttpError(429, 'В обращении слишком много сообщений. Создайте новое.');
  supportRateLimit(req.sid);
  t.messages.push({ from: 'customer', text, at: Date.now() });
  t.status = 'open';
  t.unreadAdmin = true;
  t.updatedAt = Date.now();
  saveStore();
  res.status(201).json(publicTicket(t));
});

app.post('/api/tickets/:id/read', (req, res) => {
  const t = ownTicket(req);
  if (t.unreadCustomer) {
    t.unreadCustomer = false;
    saveStore();
  }
  res.json({ ok: true });
});

// --- Вход админа ---

app.post('/api/admin/login', (req, res) => {
  const ip = req.ip;
  const now = Date.now();
  const a = loginAttempts.get(ip) || { count: 0, resetAt: now + 15 * 60_000 };
  if (a.resetAt < now) Object.assign(a, { count: 0, resetAt: now + 15 * 60_000 });
  if (a.count >= 10) throw new HttpError(429, 'Слишком много попыток. Подождите 15 минут.');

  if (!checkPassword(req.body?.password ?? '')) {
    a.count++;
    loginAttempts.set(ip, a);
    throw new HttpError(401, 'Неверный пароль');
  }
  loginAttempts.delete(ip);
  const token = crypto.randomBytes(24).toString('hex');
  tokens.set(token, now + TOKEN_TTL);
  res.json({ token });
});

app.post('/api/admin/logout', (req, res) => {
  tokens.delete((req.get('authorization') || '').replace(/^Bearer\s+/i, ''));
  res.json({ ok: true });
});

const admin = express.Router();
admin.use(requireAdmin);

admin.get('/check', (_req, res) => res.json({ ok: true }));

// Товары
admin.post('/products', (req, res) => {
  const product = parseProduct(req.body);
  store.products.unshift(product);
  saveStore();
  res.status(201).json(product);
});

admin.put('/products/:id', (req, res) => {
  const i = store.products.findIndex((p) => p.id === req.params.id);
  if (i < 0) throw new HttpError(404, 'Товар не найден');
  store.products[i] = parseProduct(req.body, store.products[i]);
  saveStore();
  res.json(store.products[i]);
});

admin.delete('/products/:id', (req, res) => {
  const i = store.products.findIndex((p) => p.id === req.params.id);
  if (i < 0) throw new HttpError(404, 'Товар не найден');
  const [removed] = store.products.splice(i, 1);
  removeUpload(removed.image);
  saveStore();
  res.json({ ok: true });
});

// Категории
admin.post('/categories', (req, res) => {
  const name = str(req.body?.name, 60);
  if (!name) throw new HttpError(400, 'Укажите название категории');
  if (store.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
    throw new HttpError(409, 'Такая категория уже есть');
  }
  const cat = { id: newId('c'), name };
  store.categories.push(cat);
  saveStore();
  res.status(201).json(cat);
});

admin.put('/categories/:id', (req, res) => {
  const cat = store.categories.find((c) => c.id === req.params.id);
  if (!cat) throw new HttpError(404, 'Категория не найдена');
  const name = str(req.body?.name, 60);
  if (!name) throw new HttpError(400, 'Укажите название категории');
  cat.name = name;
  saveStore();
  res.json(cat);
});

admin.delete('/categories/:id', (req, res) => {
  const used = store.products.filter((p) => p.category === req.params.id).length;
  if (used) throw new HttpError(409, `В категории ${used} товар(ов). Сначала перенесите или удалите их.`);
  store.categories = store.categories.filter((c) => c.id !== req.params.id);
  saveStore();
  res.json({ ok: true });
});

// Заказы
const ORDER_STATUSES = ['new', 'processing', 'shipped', 'done', 'cancelled'];

admin.get('/orders', (_req, res) => res.json(store.orders.map(publicOrder)));

admin.put('/orders/:id', (req, res) => {
  const order = store.orders.find((o) => o.id === req.params.id);
  if (!order) throw new HttpError(404, 'Заказ не найден');
  const status = req.body?.status;
  if (!ORDER_STATUSES.includes(status)) throw new HttpError(400, 'Неизвестный статус');
  // при отмене возвращаем товар на склад, при снятии отмены — списываем снова
  if (status === 'cancelled' && order.status !== 'cancelled') adjustStock(order, +1);
  if (status !== 'cancelled' && order.status === 'cancelled') adjustStock(order, -1);
  order.status = status;
  saveStore();
  res.json(publicOrder(order));
});

admin.delete('/orders/:id', (req, res) => {
  store.orders = store.orders.filter((o) => o.id !== req.params.id);
  saveStore();
  res.json({ ok: true });
});

function adjustStock(order, sign) {
  for (const it of order.items) {
    const p = store.products.find((x) => x.id === it.id);
    if (p) p.stock = Math.max(0, p.stock + sign * it.qty);
  }
}

// Вопросы покупателей
const adminTicket = (t) => ({
  ...publicTicket(t),
  unread: t.unreadAdmin,
  customer: {
    name: store.customers[t.customerId]?.name || '',
    phone: store.customers[t.customerId]?.phone || '',
  },
});

admin.get('/tickets', (_req, res) => {
  res.json([...store.tickets].sort((a, b) => b.updatedAt - a.updatedAt).map(adminTicket));
});

function findTicket(req) {
  const t = store.tickets.find((x) => x.id === req.params.id);
  if (!t) throw new HttpError(404, 'Обращение не найдено');
  return t;
}

admin.post('/tickets/:id/messages', (req, res) => {
  const t = findTicket(req);
  const text = str(req.body?.text, 2000);
  if (!text) throw new HttpError(400, 'Напишите ответ');
  t.messages.push({ from: 'admin', text, at: Date.now() });
  t.unreadCustomer = true;
  t.unreadAdmin = false;
  t.updatedAt = Date.now();
  saveStore();
  res.status(201).json(adminTicket(t));
});

admin.post('/tickets/:id/read', (req, res) => {
  const t = findTicket(req);
  t.unreadAdmin = false;
  saveStore();
  res.json(adminTicket(t));
});

admin.put('/tickets/:id', (req, res) => {
  const t = findTicket(req);
  if (!['open', 'closed'].includes(req.body?.status)) throw new HttpError(400, 'Неизвестный статус');
  t.status = req.body.status;
  saveStore();
  res.json(adminTicket(t));
});

admin.delete('/tickets/:id', (req, res) => {
  findTicket(req);
  store.tickets = store.tickets.filter((t) => t.id !== req.params.id);
  saveStore();
  res.json({ ok: true });
});

// Настройки магазина
admin.put('/settings', (req, res) => {
  const b = req.body || {};
  store.settings = {
    shopName: str(b.shopName, 60) || store.settings.shopName,
    tagline: str(b.tagline, 160),
    phone: str(b.phone, 40),
    currency: str(b.currency, 5) || '₸',
  };
  saveStore();
  res.json(store.settings);
});

// Загрузка картинок
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (_req, file, cb) => {
      const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' }[file.mimetype];
      cb(null, crypto.randomBytes(8).toString('hex') + ext);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.mimetype);
    cb(ok ? null : new HttpError(400, 'Можно загружать только JPG, PNG, WEBP или GIF'), ok);
  },
});

admin.post('/upload', upload.single('image'), (req, res) => {
  if (!req.file) throw new HttpError(400, 'Файл не получен');
  res.status(201).json({ url: '/uploads/' + req.file.filename });
});

function removeUpload(url) {
  if (!url || !url.startsWith('/uploads/')) return;
  if (store.products.some((p) => p.image === url)) return;
  const file = path.join(UPLOAD_DIR, path.basename(url));
  fs.rm(file, { force: true }, () => {});
}

app.use('/api/admin', admin);

app.use('/api', () => {
  throw new HttpError(404, 'Не найдено');
});

// Единый обработчик ошибок
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Файл больше 5 МБ' : 'Ошибка загрузки файла';
    return res.status(400).json({ error: msg });
  }
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (status === 500) console.error(err);
  res.status(status).json({ error: status === 500 ? 'Ошибка сервера' : err.message });
});

app.listen(PORT, () => {
  console.log(`Магазин запущен: http://localhost:${PORT}`);
  if (!process.env.ADMIN_PASSWORD) {
    console.log('Пароль админа по умолчанию: 12345 (задайте ADMIN_PASSWORD, чтобы сменить)');
  }
});
