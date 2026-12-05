const express = require('express');
const mongoose = require('mongoose');
const crypto = require('crypto');
const path = require('path');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_ID = String(process.env.ADMIN_ID || '');
const MONGO_URI = process.env.MONGO_URI || process.env.MONGODB_URI;
const ADMIN_USERNAME = process.env.ADMIN_USERNAME;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const PUBLIC_URL = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, '');
const COINGECKO_API_KEY = process.env.COINGECKO_API_KEY || '';
const CRYPTOCOMPARE_API_KEY = process.env.CRYPTOCOMPARE_API_KEY || '';

if (!BOT_TOKEN || !MONGO_URI || !ADMIN_USERNAME || !ADMIN_PASSWORD || !ADMIN_ID) {
    console.error('❌ Missing env: BOT_TOKEN, MONGO_URI, ADMIN_USERNAME, ADMIN_PASSWORD, ADMIN_ID required.');
    process.exit(1);
}

const WEBHOOK_SECRET = crypto.createHash('sha256').update('wh' + BOT_TOKEN).digest('hex').slice(0, 32);

// =====================================================
// $CAT COIN - PRICING MODEL
//  - 1 $CAT = 1 BabyDoge ki live USD price (screen par price show nahi hoti).
//  - Sab rewards (tap, task, ad, referral, join, check-in) BabyDoge amounts hain => $CAT me 1:1 credit (price ki zaroorat nahi).
//  - Convert: coinAmount = CAT x BabyDogeUSD / coinUSD  (USDT / SHIB / BABYDOGE)  -> server apni live price se.
//  - Minimum withdraw: 60,000,000 BabyDoge ki USD value, har coin me BabyDoge live price se.
//  - Har coin ka balance alag hai (zex(=CAT), usdt, shib, babydoge). Withdraw usi coin ke balance se hota hai.
//  - NOTE: internal key 'zex' ka matlab ab $CAT hai (database/API compatibility ke liye naam same rakha).
// =====================================================
const BOT_USERNAME = 'CatCoinAirdropTG_Bot';
const COIN = '$CAT';

// Balance database me INTEGER micro-units me (1 coin = 1,000,000) taake float ki galti na ho.
const U = 1e6;
const toMicro = x => Math.round(Number(x) * U);
const fromMicro = m => Math.round(Number(m) || 0) / U;

const COINS = {
    zex: { sym: '$CAT', dp: 2 },
    usdt: { sym: 'USDT', dp: 6, net: 'BEP-20 (BSC)' },
    shib: { sym: 'SHIB', dp: 2, net: 'BEP-20 (BSC)' },
    babydoge: { sym: 'BabyDoge', dp: 0, net: 'BEP-20 (BSC)' }
};
const WD_COINS = ['usdt', 'shib', 'babydoge'];
const balField = c => (c === 'zex' ? 'balance' : 'bal.' + c);
const getBal = (u, c) => (c === 'zex' ? Number(u.balance) : Number(u.bal && u.bal[c])) || 0;
const fmtC = (m, c) => (Number(m) / U).toLocaleString('en-US', { maximumFractionDigits: (COINS[c] || COINS.zex).dp });
const fmtD = m => fmtC(m, 'zex');
const floorDp = (n, d) => { const f = Math.pow(10, d); return Math.floor((Number(n) || 0) * f + 1e-9) / f; };
const ceilDp = (n, d) => { const f = Math.pow(10, d); return Math.ceil((Number(n) || 0) * f - 1e-9) / f; };

// Rewards (BabyDoge amount = $CAT amount, 1:1)
const TASK_REWARD = 5e6 * U;         // 5M per task
const REF_BONUS = 10e6 * U;          // 10M per verified referral
const JOIN_BONUS = 0.5e6 * U;        // 500K joining bonus (pehli baar verify par)
const MIN_WITHDRAW_BD = 60e6;        // 60M BabyDoge (USD value har coin me convert hoti hai)
const CHECKIN_ZEX = [50000, 75000, 100000, 125000, 150000, 200000, 300000].map(x => x * U);   // 7 din = 1,000,000

// ---------- WATCH ADS (Monetag baad me lagega; flow server par ready hai) ----------
const AD_REWARD = 1e6 * U;             // 1M $CAT per ad
const AD_MIN_WATCH_MS = 15 * 1000;     // Open ke baad itna time guzarna lazmi
const AD_TOKEN_TTL_MS = 10 * 60 * 1000;
const MIN_REFS = 4;                    // withdraw ke liye kam az kam itne VERIFIED referrals
const MIN_ADS = 4;                     // withdraw ke liye kam az kam itne Watch-Ads

// ---------- TAP SYSTEM (frontend constants se match) ----------
const TAP_TARGET = 30;
const ROUNDS_PER_DAY = 10;
const ROUND_REWARD = 0.1e6 * U;        // 100K per line (10 lines = 1M / din)
const COOLDOWN = 0;
const MAX_TPS = 14;

const YT_CLAIM_DELAY = 10 * 1000;

// ---------- CHANNELS ----------
const CHANNEL_UPDATES = { id: '@updatechanneluta', name: 'Official Updates Channel', url: 'https://t.me/updatechanneluta' };
// Start verification: dono join karna lazmi (YouTube verify nahi hota)
const CHANNEL_PAYMENTS = { id: '@freeappsairdrops', name: 'Payments Channel', url: 'https://t.me/freeappsairdrops' };
const VERIFY_CHANNELS = [CHANNEL_UPDATES, CHANNEL_PAYMENTS];

// Withdraw posts is group me jayengi. Bot ko is group/channel me ADMIN banana zaroori hai.
const PAYMENT_GROUP = { id: '@freeappsairdrops', url: 'https://t.me/freeappsairdrops' };
const POST_ON_REQUEST = true;    // true = withdraw request karte hi group me post | false = sirf paid hone par

const TG_TASKS = {
    tg2: { id: '@cryptotech16', name: 'Telegram Task Channel', url: 'https://t.me/cryptotech16' }
};
const YT_TASKS = ['yt1', 'yt2'];

// Welcome image (DIRECT link). Env WELCOME_IMG se badal sakte ho. '' = sirf text.
const WELCOME_IMG = process.env.WELCOME_IMG !== undefined
    ? process.env.WELCOME_IMG
    : 'https://i.ibb.co/MxgRYNdb/file-000000005638820b9fa51ec564b6d610.png';

const WELCOME_TEXT = 'Hello, welcome to <b>$CAT COIN</b>! 🚀 Get ready for an exciting earning experience!\n\n' +
    'Join us, tap the coin, complete daily challenges, watch ads and invite your friends to earn $CAT! ' +
    'Convert your $CAT to USDT, SHIB or BabyDoge and withdraw.\n\n' +
    '🔥 <b>Let\'s earn with $CAT COIN!</b>';

// ---------- DATABASE ----------
// FRESH START: MONGO_URI me NAYA database name do (e.g. .../catcoin) to sab data 0 se start hoga.
async function connectDB() {
    try {
        await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 15000 });
        console.log('✅ MongoDB connected');
    } catch (err) {
        console.error('❌ MongoDB error:', err.message, '- retrying in 10s');
        setTimeout(connectDB, 10000);
    }
}
connectDB();
const dbReady = () => mongoose.connection.readyState === 1;

const UserSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    username: { type: String, default: 'User' },
    balance: { type: Number, default: 0 },                // $CAT (micro-units)
    bal: {                                                // baaki coins (micro-units)
        usdt: { type: Number, default: 0 },
        shib: { type: Number, default: 0 },
        babydoge: { type: Number, default: 0 }
    },
    isVerified: { type: Boolean, default: false },
    isBanned: { type: Boolean, default: false },
    deviceOk: { type: Boolean, default: false },
    tasks: {
        tg2: { type: Boolean, default: false },
        tg3: { type: Boolean, default: false },
        yt1: { type: Boolean, default: false },
        yt2: { type: Boolean, default: false }
    },
    tapDay: { type: String, default: '' },
    tapDone: { type: Number, default: 0 },
    tapLine: { type: Number, default: 0 },
    tapNext: { type: Number, default: 0 },
    lastTapAt: { type: Number, default: 0 },
    // daily check-in (7 din streak). ckLast format: 'YYYY-M-D' (UTC)
    ckDay: { type: Number, default: 0 },
    ckLast: { type: String, default: '' },
    wallet: { type: String, default: null },
    referredBy: { type: String, default: null },
    refCredited: { type: Boolean, default: false },
    joinBonus: { type: Boolean, default: false },
    referrals: { type: Array, default: [] },
    adTok: { type: String, default: '' },
    adTokAt: { type: Number, default: 0 },
    adLastClaim: { type: Number, default: 0 },
    adsWatched: { type: Number, default: 0 },
    adsDay: { type: String, default: '' },
    adsToday: { type: Number, default: 0 },
    withdrawals: { type: Array, default: [] },
    createdAt: { type: Number, default: Date.now }
});
UserSchema.index({ referredBy: 1 });
const User = mongoose.model('User', UserSchema);

// Transaction history (90 din baad apne aap delete). amount / from / to micro-units me.
const TxSchema = new mongoose.Schema({
    userId: { type: String, required: true },
    type: { type: String, required: true },     // tap task ad referral bonus checkin convert withdraw refund admin
    dir: { type: String, default: 'in' },
    coin: { type: String, default: 'zex' },
    amount: { type: Number, default: 0 },
    from: { type: mongoose.Schema.Types.Mixed, default: null },
    to: { type: mongoose.Schema.Types.Mixed, default: null },
    status: { type: String, default: '' },
    reqId: { type: String, default: '' },
    date: { type: Number, default: Date.now },
    exp: { type: Date, default: Date.now, expires: 90 * 24 * 3600 }
});
TxSchema.index({ userId: 1, date: -1 });
const Tx = mongoose.model('Tx', TxSchema);
const logTx = (userId, type, coin, amount, extra) =>
    Tx.create(Object.assign({ userId: String(userId), type, coin, amount, dir: 'in', date: Date.now() }, extra || {}))
        .catch(e => console.log('logTx error:', e.message));
async function logTap(userId, credit) {
    const now = Date.now();
    try {
        const r = await Tx.findOneAndUpdate(
            { userId, type: 'tap', date: { $gte: now - 60000 } },
            { $inc: { amount: credit }, $set: { date: now } },
            { sort: { date: -1 } }
        );
        if (!r) await Tx.create({ userId, type: 'tap', dir: 'in', coin: 'zex', amount: credit, date: now });
    } catch (e) { console.log('logTap error:', e.message); }
}

// ek user ki ek waqt me sirf ek pending withdrawal
const PendingRequest = mongoose.model('PendingRequest', new mongoose.Schema({
    reqId: { type: String, required: true, unique: true },
    userId: { type: String, required: true, unique: true },
    coin: { type: String, default: 'babydoge' },
    amount: { type: Number, required: true },           // micro-units (usi coin ke)
    address: { type: String, required: true }
}));

const PendingClaim = mongoose.model('PendingClaim', new mongoose.Schema({
    userId: { type: String, required: true, unique: true },
    task: { type: String, required: true },
    createdAt: { type: Number, default: Date.now }
}));

// ---------- LIVE PRICES (server snapshot, USD) ----------
// CoinGecko free limit bachane ke liye: har 3 minute me ek baar refresh, snapshot 15 minute tak valid.
const PRICE_REFRESH = 3 * 60 * 1000;
const PRICE_MAX_AGE = 15 * 60 * 1000;
let PX = { shib: 0, babydoge: 0, usdt: 0, at: 0, src: '' };
const validPx = p => !!p && [p.shib, p.babydoge, p.usdt].every(v => Number.isFinite(+v) && +v > 0);
const pxFresh = () => validPx(PX) && Date.now() - PX.at < PRICE_MAX_AGE;
async function getJSON(url, headers) {
    const r = await fetch(url, { headers: headers || {}, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
}
let pxBusy = false;
const setPx = (p, src) => {
    if (!validPx(p)) return false;
    PX = { shib: +p.shib, babydoge: +p.babydoge, usdt: +p.usdt, at: Date.now(), src };
    return true;
};
// Price sources (upar se neeche try hote hain, jo pehle chal jaye wahi use hota hai).
// MEXC / Gate.io / Binance-style APIs ko key nahi chahiye. USDT = 1 USD (stablecoin) in sources ke liye.
const PRICE_SOURCES = [
    {
        name: 'MEXC',
        run: async () => {
            const j = await getJSON('https://api.mexc.com/api/v3/ticker/price?symbols=%5B%22SHIBUSDT%22,%22BABYDOGEUSDT%22%5D');
            const m = {};
            (Array.isArray(j) ? j : []).forEach(x => { m[x.symbol] = Number(x.price); });
            return { shib: m.SHIBUSDT, babydoge: m.BABYDOGEUSDT, usdt: 1 };
        }
    },
    {
        name: 'Gate.io',
        run: async () => {
            const [a, b] = await Promise.all([
                getJSON('https://api.gateio.ws/api/v4/spot/tickers?currency_pair=SHIB_USDT'),
                getJSON('https://api.gateio.ws/api/v4/spot/tickers?currency_pair=BABYDOGE_USDT')
            ]);
            return { shib: Number(a[0] && a[0].last), babydoge: Number(b[0] && b[0].last), usdt: 1 };
        }
    },
    {
        name: 'KuCoin',
        run: async () => {
            const [a, b] = await Promise.all([
                getJSON('https://api.kucoin.com/api/v1/market/orderbook/level1?symbol=SHIB-USDT'),
                getJSON('https://api.kucoin.com/api/v1/market/orderbook/level1?symbol=BABYDOGE-USDT')
            ]);
            return { shib: Number(a.data && a.data.price), babydoge: Number(b.data && b.data.price), usdt: 1 };
        }
    },
    {
        name: 'CoinGecko',
        run: async () => {
            const j = await getJSON(
                'https://api.coingecko.com/api/v3/simple/price?ids=shiba-inu,baby-doge-coin,tether&vs_currencies=usd',
                COINGECKO_API_KEY ? { 'x-cg-demo-api-key': COINGECKO_API_KEY } : {}
            );
            return { shib: j['shiba-inu'] && j['shiba-inu'].usd, babydoge: j['baby-doge-coin'] && j['baby-doge-coin'].usd, usdt: j.tether && j.tether.usd };
        }
    }
];
if (CRYPTOCOMPARE_API_KEY) {
    PRICE_SOURCES.push({
        name: 'CryptoCompare',
        run: async () => {
            const j = await getJSON('https://min-api.cryptocompare.com/data/pricemulti?fsyms=SHIB,BABYDOGE,USDT&tsyms=USD',
                { authorization: 'Apikey ' + CRYPTOCOMPARE_API_KEY });
            return { shib: j.SHIB && j.SHIB.USD, babydoge: j.BABYDOGE && j.BABYDOGE.USD, usdt: j.USDT && j.USDT.USD };
        }
    });
}
async function fetchPrices() {
    if (pxBusy) return;
    pxBusy = true;
    try {
        for (const src of PRICE_SOURCES) {
            try {
                const p = await src.run();
                if (setPx(p, src.name)) return;
                console.log(src.name + ' price error: invalid data');
            } catch (e) { console.log(src.name + ' price error:', e.message); }
        }
        console.log('⚠️ Live price update failed (old snapshot', PX.at ? Math.round((Date.now() - PX.at) / 1000) + 's old' : 'none', ')');
    } finally { pxBusy = false; }
}
fetchPrices();
setInterval(fetchPrices, PRICE_REFRESH).unref();
const coinUsd = c => (c === 'zex' ? PX.babydoge : PX[c]);

// Minimum withdraw (micro-units, usi coin ke). 0 = price available nahi.
function minWdMicro(c) {
    if (c === 'babydoge') return Math.round(MIN_WITHDRAW_BD * U);
    if (!pxFresh()) return 0;
    return Math.round(ceilDp(MIN_WITHDRAW_BD * PX.babydoge / PX[c], COINS[c].dp) * U);
}

// ---------- MULTIPLE ACCOUNT DETECTION (1 device = 1 account) ----------
const DEVICE_LOCK = true;
const FP_LOCK = true;

const Device = mongoose.model('Device', new mongoose.Schema({
    deviceId: { type: String, required: true, unique: true },
    userId: { type: String, required: true, index: true },
    fp: { type: String, default: '', index: true },
    fp2: { type: String, default: '', index: true },
    ip: { type: String, default: '' },
    createdAt: { type: Number, default: Date.now },
    lastSeen: { type: Number, default: Date.now }
}));
const conflictLogged = new Set();

function normIp(ip) {
    ip = String(ip || '').replace(/^::ffff:/, '');
    if (ip.includes(':')) return ip.split(':').slice(0, 4).join(':');
    return ip;
}

async function deviceConflict(userId, deviceId, fp, fp2, ip, skipFp) {
    if (!deviceId || deviceId.length < 8 || deviceId.length > 100) return 'missing';
    const or = [{ deviceId }];
    if (FP_LOCK && !skipFp && fp && fp2 && ip) or.push({ fp, fp2, ip });
    const others = await Device.find({ userId: { $ne: userId }, $or: or }, { userId: 1, deviceId: 1, createdAt: 1 });
    const mine = await Device.findOne({ deviceId, userId });
    if (others.length) {
        const oldestOther = Math.min(...others.map(o => o.createdAt));
        if (!mine || mine.createdAt >= oldestOther) {
            const first = others.find(o => o.createdAt === oldestOther) || others[0];
            const lk = userId + '>' + first.userId;
            if (!conflictLogged.has(lk)) {
                if (conflictLogged.size > 5000) conflictLogged.clear();
                conflictLogged.add(lk);
                console.log(`🚫 Multi-account: user ${userId} blocked, matches older user ${first.userId}`);
            }
            return 'conflict';
        }
    }
    if (!mine) {
        try { await Device.create({ deviceId, userId, fp, fp2, ip }); }
        catch (e) {
            const d = await Device.findOne({ deviceId });
            if (d && d.userId !== userId) return 'conflict';
        }
    } else if (mine.fp !== fp || mine.fp2 !== fp2 || mine.ip !== ip) {
        await Device.updateOne({ deviceId, userId }, { $set: { fp, fp2, ip, lastSeen: Date.now() } });
    }
    return null;
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const wrap = fn => (req, res, next) => fn(req, res, next).catch(e => {
    console.log('Error:', e);
    res.status(500).json({ ok: false, error: 'Server error' });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const utcDay = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);
// Frontend dateKey ke same format: 'YYYY-M-D' (UTC, bina zero padding)
const dayKey = (ms = Date.now()) => { const d = new Date(ms); return d.getUTCFullYear() + '-' + (d.getUTCMonth() + 1) + '-' + d.getUTCDate(); };

// ---------- RATE LIMIT / REPLAY PROTECTION / LOCKS ----------
const rlMap = new Map();
function rl(key, max, win) {
    const now = Date.now();
    let e = rlMap.get(key);
    if (!e || now - e.t > win) { e = { n: 0, t: now }; rlMap.set(key, e); }
    e.n++;
    return e.n <= max;
}
const nonces = new Map();
const guardAt = new Map();
const meCheckAt = new Map();
const NONCE_TTL = 20 * 60 * 1000;

setInterval(() => {
    const now = Date.now();
    for (const [k, e] of rlMap) if (now - e.t > 120000) rlMap.delete(k);
    for (const [k, t] of nonces) if (t < now) nonces.delete(k);
    for (const [k, t] of guardAt) if (now - t > 3600000) guardAt.delete(k);
    for (const [k, t] of meCheckAt) if (now - t > 3600000) meCheckAt.delete(k);
}, 60000).unref();

const locks = new Map();
async function withLock(key, fn) {
    const prev = locks.get(key) || Promise.resolve();
    let release;
    const cur = new Promise(r => { release = r; });
    const chain = prev.then(() => cur);
    locks.set(key, chain);
    await prev;
    try { return await fn(); }
    finally { release(); if (locks.get(key) === chain) locks.delete(key); }
}

async function tg(method, body) {
    try {
        const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(8000)
        });
        return await r.json();
    } catch (e) {
        console.log('Telegram error:', method, e.message);
        return { ok: false, description: e.message };
    }
}
const sendMsg = (chat_id, text, reply_markup, html = true) =>
    tg('sendMessage', { chat_id, text, reply_markup, ...(html ? { parse_mode: 'HTML' } : {}) });

async function sendWelcome(chatId, reply_markup) {
    if (WELCOME_IMG) {
        const isGif = /\.(gif|mp4)(\?.*)?$/i.test(WELCOME_IMG);
        const r = await tg(isGif ? 'sendAnimation' : 'sendPhoto', {
            chat_id: chatId,
            [isGif ? 'animation' : 'photo']: WELCOME_IMG,
            caption: WELCOME_TEXT,
            parse_mode: 'HTML',
            reply_markup
        });
        if (r.ok) return r;
        console.log('Welcome image failed, sending text only:', r.description || '');
    }
    return sendMsg(chatId, WELCOME_TEXT, reply_markup);
}

// FIX: Telegram check fail ho to 1 baar dobara try karta hai (temporary network/timeout masle ke liye)
async function isMember(channel, userId) {
    let r = null;
    for (let i = 0; i < 2; i++) {
        r = await tg('getChatMember', { chat_id: channel, user_id: Number(userId) });
        if (r.ok) break;
        if (i === 0) await sleep(400);
    }
    if (!r.ok) { console.log('getChatMember failed for', channel, r.description || ''); return null; }
    const s = r.result.status;
    return ['member', 'administrator', 'creator'].includes(s) || (s === 'restricted' && r.result.is_member === true);
}

async function checkVerifyChannels(userId) {
    const results = await Promise.all(VERIFY_CHANNELS.map(ch => isMember(ch.id, userId)));
    if (results.some(m => m === null)) return { error: 'Channel check failed' };
    const missing = VERIFY_CHANNELS.filter((ch, i) => !results[i]).map(ch => ch.name);
    return { ok: missing.length === 0, missing };
}

// FIX: Agar Telegram check hi fail ho jaye (bot admin nahi / network masla), to already verified user ko
// block NAHI karte (fail-open). Sirf tab block hota hai jab pakka pata chale ke user ne channel chhod diya.
async function telegramGuard(user) {
    if (!user.isVerified) return 'Please verify channels first.';
    const c = await checkVerifyChannels(user.id);
    if (c.error) return null;
    if (!c.ok) {
        await User.updateOne({ id: user.id }, { isVerified: false });
        guardAt.delete(user.id);
        return 'Must join all channels and tap Check again.';
    }
    return null;
}
async function guardCached(user) {
    if (Date.now() - (guardAt.get(user.id) || 0) < 5 * 60 * 1000) return null;
    const g = await telegramGuard(user);
    if (!g) guardAt.set(user.id, Date.now());
    return g;
}

function validateInitData(initData) {
    if (!initData || initData.length > 4096) return null;
    const p = new URLSearchParams(initData);
    const hash = p.get('hash');
    if (!hash) return null;
    p.delete('hash');
    const str = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
    const secret = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
    const calc = crypto.createHmac('sha256', secret).update(str).digest('hex');
    const a = Buffer.from(calc), b = Buffer.from(hash);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    if (Date.now() / 1000 - Number(p.get('auth_date') || 0) > 86400) return null;
    try { return JSON.parse(p.get('user')); } catch (e) { return null; }
}
function displayName(u) { return u.username ? `@${u.username}` : (u.first_name || 'User'); }

async function auth(req, res, next) {
    try {
        if (!dbReady()) return res.status(503).json({ ok: false, error: 'DB not ready (503)' });
        if (!rl('ip:' + req.ip, 600, 60000)) return res.status(429).json({ ok: false, error: 'Too many requests. Please slow down.' });

        const u = validateInitData(req.headers['x-init-data']);
        if (!u || !u.id) return res.status(401).json({ ok: false, error: 'Please open via bot.' });
        const id = String(u.id);

        const ts = Number(req.headers['x-ts']);
        const nonce = String(req.headers['x-nonce'] || '');
        if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 15 * 60 * 1000) {
            return res.status(400).json({ ok: false, error: 'Please set your phone date & time to automatic and reopen the app.' });
        }
        if (nonce.length < 8 || nonce.length > 64 || nonces.has(id + ':' + nonce) || nonces.size > 300000) {
            return res.status(400).json({ ok: false, error: 'Invalid request. Please reopen the app.' });
        }
        nonces.set(id + ':' + nonce, Date.now() + NONCE_TTL);

        if (!rl('u:' + id, 150, 60000)) return res.status(429).json({ ok: false, error: 'Too many requests. Please slow down.' });

        let user;
        try {
            user = await User.findOneAndUpdate({ id }, { $set: { username: displayName(u) } },
                { upsert: true, new: true, setDefaultsOnInsert: true });
        } catch (e) {
            if (e && e.code === 11000) user = await User.findOneAndUpdate({ id }, { $set: { username: displayName(u) } }, { new: true });
            else throw e;
        }
        if (!user) return res.status(500).json({ ok: false, error: 'Server error' });
        if (user.isBanned) return res.status(403).json({ ok: false, banned: true, error: 'Your account is banned.' });

        if (DEVICE_LOCK) {
            const dev = await deviceConflict(
                id,
                String(req.headers['x-device-id'] || '').trim(),
                String(req.headers['x-device-fp'] || '').trim().slice(0, 64),
                String(req.headers['x-device-fp2'] || '').trim().slice(0, 64),
                normIp(req.ip),
                !!user.deviceOk
            );
            if (dev === 'conflict') return res.status(403).json({ ok: false, code: 'MULTI_ACCOUNT', error: 'Multiple account detected. Only one account per device is allowed.' });
            if (dev === 'missing') return res.status(400).json({ ok: false, error: 'Please reopen the app from the bot.' });
        }
        req.user = user;
        next();
    } catch (e) {
        console.log('Auth error:', e);
        res.status(500).json({ ok: false, error: 'Server error' });
    }
}

function tapState(u) {
    const same = u.tapDay === utcDay();
    return { done: same ? u.tapDone : 0, line: same ? u.tapLine : 0, next: same ? u.tapNext : 0 };
}

function cleanReferrals(list) {
    return (Array.isArray(list) ? list : []).map(r => {
        r = r || {};
        const id = r.id || r.userId || r.uid || r.user;
        if (!id) return null;
        const bonus = Number(r.bonus || r.amount);
        const b = Number.isFinite(bonus) && bonus > 0 ? bonus : fromMicro(REF_BONUS);
        return { id: String(id), date: r.date || r.createdAt || r.time || null, bonus: b, bonusZex: b, status: 'COMPLETED' };
    }).filter(Boolean);
}

function publicUser(u, pending) {
    const t = tapState(u);
    const today = utcDay();
    const minWd = {};
    WD_COINS.forEach(c => { const m = minWdMicro(c); if (m) minWd[c] = fromMicro(m); });
    const view = {
        id: u.id,
        username: u.username,
        serverTime: Date.now(),
        isVerified: u.isVerified,
        balances: {
            zex: fromMicro(u.balance),
            usdt: fromMicro(u.bal && u.bal.usdt),
            shib: fromMicro(u.bal && u.bal.shib),
            babydoge: fromMicro(u.bal && u.bal.babydoge)
        },
        rules: { minRefs: MIN_REFS, minAds: MIN_ADS, minWithdraw: minWd, checkin: CHECKIN_ZEX.map(x => x / U) },
        // Reward amounts BabyDoge units me (= $CAT 1:1). App yahi dikhata hai.
        rewardsBD: {
            task: TASK_REWARD / U,
            ref: REF_BONUS / U,
            join: JOIN_BONUS / U,
            ad: AD_REWARD / U,
            round: ROUND_REWARD / U,
            dayMax: ROUND_REWARD * ROUNDS_PER_DAY / U
        },
        tasks: {
            tg2: !!(u.tasks && u.tasks.tg2), tg3: !!(u.tasks && u.tasks.tg3),
            yt1: !!(u.tasks && u.tasks.yt1), yt2: !!(u.tasks && u.tasks.yt2)
        },
        taskLinks: { tg2: TG_TASKS.tg2.url },
        tap: {
            done: t.done, max: ROUNDS_PER_DAY, target: TAP_TARGET,
            perTap: ROUND_REWARD / TAP_TARGET / U,
            lineTaps: t.line, cooldown: COOLDOWN, nextTime: t.next
        },
        checkin: { day: Number(u.ckDay) || 0, last: u.ckLast || '' },
        ads: {
            reward: AD_REWARD / U,
            watched: Number(u.adsWatched) || 0,
            earnedZex: (Number(u.adsWatched) || 0) * AD_REWARD / U,
            today: u.adsDay === today ? (Number(u.adsToday) || 0) : 0
        },
        proof: pending ? { task: pending.task, status: 'ready' } : null,
        referrals: cleanReferrals(u.referrals),
        withdrawals: (Array.isArray(u.withdrawals) ? u.withdrawals : []).slice(0, 50)
    };
    if (pxFresh()) view.prices = { shib: PX.shib, babydoge: PX.babydoge, usdt: PX.usdt, at: PX.at };
    return view;
}

async function userView(u) {
    const [p, txs] = await Promise.all([
        PendingClaim.findOne({ userId: u.id }),
        Tx.find({ userId: u.id }).sort({ date: -1 }).limit(100).lean()
    ]);
    const view = publicUser(u, p);
    view.transactions = txs.map(t => {
        const o = { type: t.type, dir: t.dir, coin: t.coin, amount: fromMicro(t.amount), date: t.date };
        if (t.status) o.status = t.status;
        if (t.from) o.from = { coin: t.from.coin, amount: fromMicro(t.from.amount) };
        if (t.to) o.to = { coin: t.to.coin, amount: fromMicro(t.to.amount) };
        return o;
    });
    const paid = new Map(cleanReferrals(u.referrals).map(r => [r.id, r]));
    const team = await User.find({ referredBy: u.id, isVerified: true }, { id: 1, createdAt: 1 })
        .sort({ createdAt: -1 }).limit(500).lean();
    const seen = new Set();
    const list = [];
    team.forEach(t => {
        seen.add(t.id);
        const r = paid.get(t.id);
        list.push({ id: t.id, date: r ? r.date : t.createdAt, bonus: r ? r.bonus : 0, bonusZex: r ? r.bonusZex : 0, status: 'COMPLETED' });
    });
    paid.forEach((r, id) => { if (!seen.has(id)) list.push(r); });
    view.referrals = list;
    return view;
}

// ---------- USER STATS (admin ko withdraw request me dikhane ke liye) ----------
async function userStats(userId) {
    const id = String(userId);
    const [refs, u] = await Promise.all([
        User.countDocuments({ referredBy: id, isVerified: true }),
        User.findOne({ id }, { withdrawals: 1, adsWatched: 1 }).lean()
    ]);
    const w = (Array.isArray(u && u.withdrawals) ? u.withdrawals : []).filter(x => x && String(x.status).toUpperCase() === 'PAID');
    const by = {};
    w.forEach(x => { const c = COINS[x.coin] ? x.coin : 'babydoge'; by[c] = (by[c] || 0) + Number(x.amount || 0); });
    return { refs, ads: (u && Number(u.adsWatched)) || 0, paidCount: w.length, by };
}
const paidText = by => {
    const k = Object.keys(by || {});
    return k.length ? k.map(c => `${Number(by[c]).toLocaleString('en-US', { maximumFractionDigits: COINS[c].dp })} ${COINS[c].sym}`).join(', ') : '0';
};
const statsLine = s =>
    `👥 Verified Referrals: <b>${s.refs}</b>\n` +
    `🎬 Ads Watched: <b>${s.ads || 0}</b>\n` +
    `📤 Total Withdrawn: <b>${esc(paidText(s.by))}</b> (${s.paidCount} paid)`;

// ---------- REFERRAL CREDIT ----------
async function creditReferral(userId) {
    const u = await User.findOne({ id: String(userId) });
    if (!u || !u.isVerified || !u.referredBy || u.referredBy === u.id) return false;
    const refId = u.referredBy;

    await User.collection.updateOne({ id: refId, referrals: { $not: { $type: 'array' } } }, { $set: { referrals: [] } });
    const refDoc = await User.findOne({ id: refId }, { referrals: 1 }).lean();
    if (!refDoc) return false;
    const inList = (Array.isArray(refDoc.referrals) ? refDoc.referrals : []).some(r => r && String(r.id) === u.id);
    if (inList) {
        if (!u.refCredited) await User.updateOne({ id: u.id }, { $set: { refCredited: true } });
        return false;
    }
    const claim = await User.findOneAndUpdate({ id: u.id, refCredited: { $ne: true } }, { $set: { refCredited: true } });
    if (!claim) return false;

    try {
        const ref = await User.findOneAndUpdate({ id: refId }, {
            $inc: { balance: REF_BONUS },
            $push: { referrals: { id: u.id, date: new Date().toISOString(), bonus: fromMicro(REF_BONUS), bonusZex: fromMicro(REF_BONUS), status: 'COMPLETED' } }
        }, { new: true });
        if (!ref) throw new Error('referrer not found');
        logTx(ref.id, 'referral', 'zex', REF_BONUS);
        console.log(`✅ Referral credited: ${u.id} -> ${ref.id}`);
        sendMsg(ref.id,
            `🎉 <b>New Referral Joined!</b>\n\n` +
            `👥 A new user has successfully joined through your referral link.\n\n` +
            `💰 <b>${REF_BONUS / U / 1e6}M ${COIN}</b> has been added to your balance!\n\n` +
            `🚀 Keep inviting friends and earn more ${COIN}!`
        ).then(r => { if (!r.ok) console.log('Referral notify failed:', r.description || ''); });
        return true;
    } catch (e) {
        await User.updateOne({ id: u.id }, { $set: { refCredited: false } });
        throw e;
    }
}
async function creditPendingForReferrer(refId) {
    const kids = await User.find({ referredBy: String(refId), isVerified: true }, { id: 1 }).limit(500).lean();
    if (!kids.length) return;
    const me = await User.findOne({ id: String(refId) }, { referrals: 1 }).lean();
    const have = new Set(cleanReferrals(me && me.referrals).map(r => r.id));
    for (const k of kids) if (!have.has(k.id)) await creditReferral(k.id);
}

// CORS
app.use('/api', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-init-data, x-device-id, x-device-fp, x-device-fp2, x-ts, x-nonce');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
});
app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: false, limit: '10kb' }));
app.use((req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });
// index.html ko cache na karo taake Telegram hamesha naya version le
app.use(express.static(path.join(__dirname, 'public'), {
    setHeaders: (res, filePath) => {
        if (/\.html?$/i.test(filePath)) res.setHeader('Cache-Control', 'no-store, must-revalidate');
    }
}));
app.get('/health', (req, res) => res.send(dbReady() ? 'OK' : 'OK (database connecting)'));
app.get('/api/ping', (req, res) => res.json({ ok: true, db: dbReady(), priceOk: pxFresh(), version: 'cat-coin-v1' }));

// ---------- USER API ----------
async function backgroundVerifyCheck(userId, hasReferrer) {
    try {
        const r = await checkVerifyChannels(userId);
        if (r.ok === false) {
            await User.updateOne({ id: userId }, { isVerified: false });
            guardAt.delete(userId);
        } else if (r.ok === true) {
            try {
                if (hasReferrer) await creditReferral(userId);
                await creditPendingForReferrer(userId);
            } catch (e) { console.log('Referral step error (ignored):', e.message); }
        }
    } catch (e) { console.log('Background channel check error (ignored):', e.message); }
}

app.post('/api/me', auth, wrap(async (req, res) => {
    const u = req.user;
    if (u.isVerified && Date.now() - (meCheckAt.get(u.id) || 0) > 5 * 60 * 1000) {
        meCheckAt.set(u.id, Date.now());
        backgroundVerifyCheck(u.id, !!u.referredBy);
    }
    let data;
    try { data = await userView(u); }
    catch (e) { console.log('userView error, using basic view:', e.message); data = publicUser(u, null); }
    res.json({ ok: true, data });
}));

app.post('/api/verify', auth, wrap(async (req, res) => {
    const u = req.user;
    const r = await checkVerifyChannels(u.id);
    if (r.error) return res.json({ ok: false, error: 'Could not verify right now, please try again shortly' });
    if (!r.ok) return res.json({ ok: false, missing: r.missing, error: 'Must join all channels and tap Check again.' });

    await User.updateOne({ id: u.id }, { isVerified: true });
    meCheckAt.set(u.id, Date.now());

    const jb = await User.findOneAndUpdate(
        { id: u.id, joinBonus: { $ne: true } },
        { $set: { joinBonus: true }, $inc: { balance: JOIN_BONUS } }
    );
    const gotJoin = !!jb;
    if (gotJoin) logTx(u.id, 'bonus', 'zex', JOIN_BONUS);

    try { await creditReferral(u.id); }
    catch (e) { console.log('creditReferral error (ignored):', e.message); }

    const fresh = await User.findOne({ id: u.id });
    let data;
    try { data = await userView(fresh); }
    catch (e) { console.log('userView error in verify:', e.message); data = publicUser(fresh, null); }
    res.json({ ok: true, joinBonus: gotJoin, data });
}));

// ---------- TAP ----------
app.post('/api/tap', auth, wrap(async (req, res) => {
    const id = req.user.id;
    const taps = Math.floor(Number(req.body.taps));
    if (!Number.isFinite(taps) || taps < 1 || taps > 60) return res.json({ ok: false, error: 'Invalid request' });

    const r = await withLock(id, async () => {
        const u = await User.findOne({ id });
        if (!u || !u.isVerified) return { error: 'Please verify channels first.' };
        const g = await guardCached(u);
        if (g) return { error: g };

        const now = Date.now();
        const t = tapState(u);
        if (t.done >= ROUNDS_PER_DAY) return { error: 'Daily limit reached. Come back tomorrow!', u };
        if (now < t.next) return { error: 'Wait for the next line.', u };

        const elapsed = Math.min(now - (u.lastTapAt || 0), 10000);
        const allowed = Math.floor(elapsed / 1000 * MAX_TPS) + 5;
        const n = Math.min(taps, allowed, TAP_TARGET - t.line);
        if (n <= 0) return { u };

        const newLine = t.line + n;
        const credit = Math.floor(newLine * ROUND_REWARD / TAP_TARGET) - Math.floor(t.line * ROUND_REWARD / TAP_TARGET);
        const completed = newLine >= TAP_TARGET;

        const upd = await User.findOneAndUpdate(
            { id },
            {
                $set: {
                    tapDay: utcDay(now),
                    tapDone: completed ? t.done + 1 : t.done,
                    tapLine: completed ? 0 : newLine,
                    tapNext: completed ? now + COOLDOWN : t.next,
                    lastTapAt: now
                },
                $inc: { balance: credit }
            },
            { new: true }
        );
        if (credit > 0) await logTap(id, credit);
        return { u: upd };
    });

    if (r.error) return res.json({ ok: false, error: r.error, ...(r.u ? { data: await userView(r.u) } : {}) });
    res.json({ ok: true, data: await userView(r.u) });
}));

// ---------- DAILY CHECK-IN (7 din streak = 1,000,000 $CAT) ----------
app.post('/api/checkin', auth, wrap(async (req, res) => {
    const u0 = req.user;
    if (!u0.isVerified) return res.json({ ok: false, error: 'Please verify channels first.' });
    const guard = await guardCached(u0);
    if (guard) return res.json({ ok: false, error: guard });

    const r = await withLock(u0.id, async () => {
        const u = await User.findOne({ id: u0.id });
        const now = Date.now(), today = dayKey(now), yest = dayKey(now - 864e5);
        if (u.ckLast === today) return { error: 'Already checked in today. Come back tomorrow!', u };
        const day = (u.ckLast === yest && (Number(u.ckDay) || 0) < 7) ? (Number(u.ckDay) || 0) + 1 : 1;
        const amt = CHECKIN_ZEX[day - 1];
        const done = await User.findOneAndUpdate(
            { id: u.id, ckLast: { $ne: today } },
            { $set: { ckDay: day, ckLast: today }, $inc: { balance: amt } },
            { new: true }
        );
        if (!done) return { error: 'Already checked in today. Come back tomorrow!', u };
        logTx(u.id, 'checkin', 'zex', amt);
        return { u: done, day, amt };
    });
    if (r.error) return res.json({ ok: false, error: r.error, data: await userView(r.u) });
    res.json({ ok: true, reward: r.amt / U, day: r.day, data: await userView(r.u) });
}));

// ---------- TELEGRAM TASKS (tg2 + tg3) ----------
app.post('/api/task', auth, wrap(async (req, res) => {
    const u = req.user;
    const taskId = String(req.body.taskId || '');
    const task = TG_TASKS[taskId];
    if (!task) return res.json({ ok: false, error: 'Invalid task' });
    if (!u.isVerified) return res.json({ ok: false, error: 'Please verify channels first.' });

    const m = await isMember(task.id, u.id);
    if (m === null) return res.json({ ok: false, error: 'Could not verify right now, please try again shortly' });
    if (!m) return res.json({ ok: false, error: 'Please join the channel first!' });

    const key = `tasks.${taskId}`;
    const done = await User.findOneAndUpdate(
        { id: u.id, [key]: { $ne: true } },
        { $set: { [key]: true }, $inc: { balance: TASK_REWARD } },
        { new: true }
    );
    if (!done) return res.json({ ok: false, error: 'Task already claimed.' });
    logTx(u.id, 'task', 'zex', TASK_REWARD);
    res.json({ ok: true, data: await userView(done) });
}));

// ---------- WATCH ADS: start / claim ----------
app.post('/api/ad/start', auth, wrap(async (req, res) => {
    const u = req.user;
    if (!u.isVerified) return res.json({ ok: false, error: 'Please verify channels first.' });
    const guard = await telegramGuard(u);
    if (guard) return res.json({ ok: false, error: guard });

    const tok = crypto.randomBytes(16).toString('hex');
    await User.updateOne({ id: u.id }, { $set: { adTok: tok, adTokAt: Date.now() } });
    res.json({ ok: true, token: tok, reward: AD_REWARD / U, minWatch: AD_MIN_WATCH_MS });
}));

app.post('/api/ad/claim', auth, wrap(async (req, res) => {
    const u = req.user;
    const tok = String(req.body.token || '');
    if (!tok || tok.length > 64) return res.json({ ok: false, error: 'Invalid ad session.' });
    const guard = await telegramGuard(u);
    if (guard) return res.json({ ok: false, error: guard });

    const now = Date.now(), today = utcDay(now);
    const sameDay = u.adsDay === today;
    const update = {
        $set: Object.assign({ adTok: '', adLastClaim: now }, sameDay ? {} : { adsDay: today, adsToday: 1 }),
        $inc: Object.assign({ balance: AD_REWARD, adsWatched: 1 }, sameDay ? { adsToday: 1 } : {})
    };
    const done = await User.findOneAndUpdate(
        { id: u.id, adTok: tok, adTokAt: { $lte: now - AD_MIN_WATCH_MS, $gte: now - AD_TOKEN_TTL_MS } },
        update,
        { new: true }
    );
    if (!done) {
        const f = await User.findOne({ id: u.id }).select('adTok adTokAt').lean();
        let msg = 'Ad was not completed. Please try again.';
        if (!f || f.adTok !== tok) msg = 'Invalid or expired ad session. Please tap Open again.';
        else {
            const watched = now - (Number(f.adTokAt) || 0);
            if (watched < AD_MIN_WATCH_MS) msg = `Too early: watch the full ad. ${Math.ceil((AD_MIN_WATCH_MS - watched) / 1000)}s remaining.`;
            else if (watched > AD_TOKEN_TTL_MS) msg = 'Ad session expired. Please tap Open again.';
        }
        return res.json({ ok: false, error: msg });
    }
    logTx(u.id, 'ad', 'zex', AD_REWARD);
    res.json({ ok: true, data: await userView(done), reward: AD_REWARD / U, rewardZex: AD_REWARD / U });
}));

// ---------- YOUTUBE TASKS (Open -> Submit -> Claim) ----------
async function ytSubmit(req, res) {
    const u = req.user;
    const taskId = String(req.body.taskId || '');
    if (!YT_TASKS.includes(taskId)) return res.json({ ok: false, error: 'Invalid task' });
    const guard = await telegramGuard(u);
    if (guard) return res.json({ ok: false, error: guard });
    if (u.tasks && u.tasks[taskId]) return res.json({ ok: false, error: 'Task already claimed.' });

    const existing = await PendingClaim.findOne({ userId: u.id });
    if (existing) {
        if (existing.task === taskId) return res.json({ ok: true, alreadySubmitted: true, data: await userView(u) });
        return res.json({ ok: false, error: 'Please claim your pending reward first.', data: await userView(u) });
    }
    try { await PendingClaim.create({ userId: u.id, task: taskId, createdAt: Date.now() }); }
    catch (e) { return res.json({ ok: false, error: 'Please claim your pending reward first.' }); }
    res.json({ ok: true, data: await userView(u) });
}
async function ytClaim(req, res) {
    const u = req.user;
    const guard = await telegramGuard(u);
    if (guard) return res.json({ ok: false, error: guard });

    const pending = await PendingClaim.findOne({ userId: u.id });
    if (!pending) return res.json({ ok: false, error: 'Submit the task first' });
    const wait = pending.createdAt + YT_CLAIM_DELAY - Date.now();
    if (wait > 0) return res.json({ ok: false, error: `Please wait ${Math.ceil(wait / 1000)}s and try again.` });

    const pr = await PendingClaim.findOneAndDelete({ userId: u.id, task: pending.task });
    if (!pr) return res.json({ ok: false, error: 'Submit the task first' });

    const key = `tasks.${pr.task}`;
    const done = await User.findOneAndUpdate(
        { id: u.id, [key]: { $ne: true } },
        { $set: { [key]: true }, $inc: { balance: TASK_REWARD } },
        { new: true }
    );
    if (!done) return res.json({ ok: false, error: 'Task already claimed.' });
    logTx(u.id, 'task', 'zex', TASK_REWARD);
    res.json({ ok: true, data: await userView(done) });
}
app.post('/api/yt/submit', auth, wrap(ytSubmit));
app.post('/api/yt/claim', auth, wrap(ytClaim));

// ---------- CONVERT ($CAT -> USDT / SHIB / BabyDoge) ----------
// Server apni live price snapshot se calculate karta hai. Atomic: -CAT, +coin.
app.post('/api/convert', auth, wrap(async (req, res) => {
    const u = req.user;
    if (!rl('cv:' + u.id, 20, 60000)) return res.json({ ok: false, error: 'Too many attempts. Please wait a minute.' });
    if (!u.isVerified) return res.json({ ok: false, error: 'Please verify channels first.' });

    const c = String(req.body.coin || '');
    if (!WD_COINS.includes(c)) return res.json({ ok: false, error: 'Invalid coin' });
    if (!pxFresh()) return res.json({ ok: false, error: 'Live price unavailable. Please try again.' });

    const zMicro = Math.floor(Number(req.body.zex) * 100 + 1e-9) * 10000;     // 2 decimal tak
    if (!Number.isFinite(zMicro) || zMicro <= 0) return res.json({ ok: false, error: 'Enter a valid $CAT amount' });

    const q = req.body.quote;
    if (q && Number(q.coin) > 0 && Math.abs(Number(q.coin) - PX[c]) / PX[c] > 0.02) {
        return res.json({ ok: false, error: 'Price changed. Please try again.' });
    }

    const amt = c === 'babydoge' ? zMicro : Math.floor(zMicro * PX.babydoge / PX[c]);
    if (!(amt > 0)) return res.json({ ok: false, error: 'Amount too small' });

    const done = await User.findOneAndUpdate(
        { id: u.id, balance: { $gte: zMicro } },
        { $inc: { balance: -zMicro, ['bal.' + c]: amt } },
        { new: true }
    );
    if (!done) return res.json({ ok: false, error: 'Insufficient $CAT balance' });

    logTx(u.id, 'convert', 'zex', zMicro, { dir: 'out', from: { coin: 'zex', amount: zMicro }, to: { coin: c, amount: amt } });
    res.json({ ok: true, result: { zex: zMicro / U, coin: c, amount: amt / U }, data: await userView(done) });
}));

// ---------- WITHDRAW (user coin select karta hai; usi coin ka balance + address) ----------
const adminButtons = reqId => ({ inline_keyboard: [[{ text: '✅ Approve', callback_data: `approve_${reqId}` }, { text: '❌ Reject', callback_data: `reject_${reqId}` }]] });

async function notifyAdminRequest(reqId, user, coin, amt, address) {
    let st = '';
    try { st = '\n' + statsLine(await userStats(user.id)); } catch (e) { console.log('userStats error:', e.message); }
    await sendMsg(ADMIN_ID,
        `📤 <b>New Withdraw Request</b>\n\n` +
        `👤 User: <b>${esc(user.username || 'User')}</b>\n` +
        `🆔 User ID: <code>${esc(user.id)}</code>\n` +
        `🪙 Coin: <b>${COINS[coin].sym}</b>\n` +
        `💰 Amount: <b>${fmtC(amt, coin)} ${COINS[coin].sym}</b>\n` +
        `🌐 Network: ${COINS[coin].net}\n` +
        `🏦 Address: <code>${esc(address)}</code>` + st,
        adminButtons(reqId)
    );
}

// Group post: withdraw request (pending) ya paid
function groupPost(kind, pr, username, txHash) {
    const paid = kind === 'paid';
    return sendMsg(PAYMENT_GROUP.id,
        (paid ? `✅ <b>New Payment Sent!</b>` : `📤 <b>New Withdrawal Request</b>`) + `\n\n` +
        `👤 User: <b>${esc(username || 'User')}</b>\n` +
        `🆔 ID: <code>${esc(pr.userId)}</code>\n` +
        `🪙 Coin: <b>${COINS[pr.coin].sym}</b>\n` +
        `💰 Amount: <b>${fmtC(pr.amount, pr.coin)} ${COINS[pr.coin].sym}</b>\n` +
        `🌐 Network: ${COINS[pr.coin].net}\n` +
        `🏦 Address: <code>${esc(pr.address)}</code>\n` +
        (paid && txHash ? `🧾 BSC Hash: <code>${esc(txHash)}</code>\n🔗 <a href="https://bscscan.com/tx/${esc(txHash)}">View on BscScan</a>\n` : '') +
        (paid ? `✅ Status: <b>Paid</b>` : `⏳ Status: <b>Pending</b>`) +
        `\n\n🚀 Earn free ${COIN} with @${BOT_USERNAME}`
    ).then(r => { if (!r.ok) console.log('Group post failed:', r.description || ''); return r; });
}

app.post('/api/withdraw', auth, wrap(async (req, res) => {
    const u = req.user;
    if (!rl('wd:' + u.id, 5, 60000)) return res.json({ ok: false, error: 'Too many attempts. Please wait a minute.' });

    const coin = String(req.body.coin || '');
    if (!WD_COINS.includes(coin)) return res.json({ ok: false, error: 'Invalid coin' });
    const amt = toMicro(req.body.amount);
    const address = String(req.body.address || '').trim();

    if (!u.isVerified) return res.json({ ok: false, error: 'Please verify channels first.' });
    if (!/^0x[a-fA-F0-9]{40}$/.test(address)) return res.json({ ok: false, error: 'Invalid wallet address' });

    const mn = minWdMicro(coin);
    if (!mn) return res.json({ ok: false, error: 'Live price unavailable. Please try again.' });
    if (!Number.isFinite(amt) || amt < mn) return res.json({ ok: false, error: `Minimum withdrawal is ${fmtC(mn, coin)} ${COINS[coin].sym}` });

    const refCount = await User.countDocuments({ referredBy: u.id, isVerified: true });
    if (refCount < MIN_REFS) return res.json({ ok: false, error: `You need at least ${MIN_REFS} verified referrals to withdraw. You have ${refCount}.` });

    const adsDone = Number(u.adsWatched) || 0;
    if (adsDone < MIN_ADS) return res.json({ ok: false, error: `Watch at least ${MIN_ADS} ads before withdraw. You watched ${adsDone}.` });

    const guard = await telegramGuard(u);
    if (guard) return res.json({ ok: false, error: guard });

    if (getBal(u, coin) < amt) return res.json({ ok: false, error: `Insufficient ${COINS[coin].sym} balance` });

    try { await User.updateOne({ id: u.id }, { $set: { wallet: address.toLowerCase() } }); } catch (e) { /* ignore */ }

    const reqId = 'wd_' + crypto.randomBytes(6).toString('hex');
    try { await PendingRequest.create({ reqId, userId: u.id, coin, amount: amt, address }); }
    catch (e) { return res.json({ ok: false, error: 'You already have a pending withdrawal request.' }); }

    const f = balField(coin);
    let upd;
    try {
        upd = await User.findOneAndUpdate(
            { id: u.id, [f]: { $gte: amt } },
            {
                $inc: { [f]: -amt },
                $push: { withdrawals: { $each: [{ id: reqId, coin, amount: fromMicro(amt), address, status: 'PENDING', date: new Date().toISOString() }], $position: 0 } }
            },
            { new: true }
        );
    } catch (e) {
        await PendingRequest.deleteOne({ reqId });
        throw e;
    }
    if (!upd) {
        await PendingRequest.deleteOne({ reqId });
        return res.json({ ok: false, error: `Insufficient ${COINS[coin].sym} balance` });
    }

    await logTx(u.id, 'withdraw', coin, amt, { dir: 'out', status: 'PENDING', reqId });
    const view = await userView(upd);
    res.json({ ok: true, data: view });

    // Admin ko request + group me post (response ke baad, user ko wait nahi)
    notifyAdminRequest(reqId, u, coin, amt, address).catch(e => console.log('notifyAdminRequest error:', e.message));
    if (POST_ON_REQUEST) groupPost('request', { userId: u.id, coin, amount: amt, address }, u.username).catch(() => {});
}));

// ---------- WITHDRAW RESOLVE ----------
async function markPaid(pr, txHash) {
    const set = { 'withdrawals.$[w].status': 'PAID' };
    if (txHash) set['withdrawals.$[w].tx'] = txHash;
    const paidUser = await User.findOneAndUpdate(
        { id: pr.userId },
        { $set: set },
        { arrayFilters: [{ 'w.id': pr.reqId }], new: true }
    );
    await Tx.updateOne({ reqId: pr.reqId }, { $set: { status: 'PAID' } }).catch(() => {});
    sendMsg(pr.userId, `✅ Your withdrawal of <b>${fmtC(pr.amount, pr.coin)} ${COINS[pr.coin].sym}</b> has been paid!` +
        (txHash ? `\n🔗 <a href="https://bscscan.com/tx/${esc(txHash)}">View transaction</a>` : ''));
    groupPost('paid', pr, paidUser && paidUser.username, txHash);
}

async function resolveWithdraw(reqId, approve) {
    const pr = await PendingRequest.findOneAndDelete({ reqId: String(reqId) });
    if (!pr) return { ok: false, message: 'Request already handled / not found' };
    const coin = COINS[pr.coin] ? pr.coin : 'babydoge';
    const full = { reqId: String(reqId), userId: pr.userId, coin, amount: pr.amount, address: pr.address };

    if (approve) {
        // Manual system: admin pehle khud payment bhejta hai, phir Approve dabata hai
        await markPaid(full, null);
    } else {
        await User.updateOne(
            { id: pr.userId },
            { $set: { 'withdrawals.$[w].status': 'DECLINED' }, $inc: { [balField(coin)]: pr.amount } },
            { arrayFilters: [{ 'w.id': String(reqId) }] }
        );
        await Tx.updateOne({ reqId: String(reqId) }, { $set: { status: 'DECLINED' } }).catch(() => {});
        logTx(pr.userId, 'refund', coin, pr.amount);
        sendMsg(pr.userId, `❌ Your withdrawal of <b>${fmtC(pr.amount, coin)} ${COINS[coin].sym}</b> was declined and the amount was refunded.`);
    }
    return { ok: true, pr: full };
}

// ---------- TELEGRAM WEBHOOK ----------
app.post('/api/webhook', async (req, res) => {
    if (req.headers['x-telegram-bot-api-secret-token'] !== WEBHOOK_SECRET) return res.sendStatus(403);
    res.sendStatus(200);
    try {
        const update = req.body;
        if (update.message && update.message.text !== undefined) {
            const msg = update.message;
            const chatId = String(msg.chat.id);
            const text = msg.text || '';
            if (msg.chat.type !== 'private') return;

            const known = await User.findOne({ id: chatId });
            if (known && known.isBanned) return sendMsg(chatId, '⚠️ <b>Access Denied:</b> Your account has been banned.');

            if (text.startsWith('/start')) {
                const m = text.match(/^\/start(?:@\w+)?\s+(?:ref_?)?(\d{1,20})\s*$/i);
                let referrer = m ? m[1] : null;
                if (referrer === chatId) referrer = null;
                if (referrer && !(await User.exists({ id: referrer }))) {
                    console.log('Referral: referrer not found in DB', referrer);
                    referrer = null;
                }
                const name = displayName(msg.from);
                let user;
                try {
                    user = await User.findOneAndUpdate({ id: chatId }, { $set: { username: name } },
                        { upsert: true, new: true, setDefaultsOnInsert: true });
                } catch (e) {
                    if (e && e.code === 11000) user = await User.findOneAndUpdate({ id: chatId }, { $set: { username: name } }, { new: true });
                    else throw e;
                }
                if (referrer && user && !user.referredBy && !user.isVerified) {
                    await User.updateOne({ id: chatId, referredBy: null }, { $set: { referredBy: referrer } });
                    console.log(`Referral linked: ${chatId} <- ${referrer}`);
                }
                const kb = [
                    [{ text: '📢 Official Updates Channel', url: CHANNEL_UPDATES.url }],
                    [{ text: '💬 Payments Group', url: PAYMENT_GROUP.url }]
                ];
                await sendWelcome(chatId, { inline_keyboard: kb });
            } else if (text === '/admin' && chatId === ADMIN_ID) {
                await sendMsg(chatId, '👑 <b>$CAT COIN Admin</b>',
                    PUBLIC_URL ? { inline_keyboard: [[{ text: '🔐 Admin Login Panel', url: `${PUBLIC_URL}/admin/login` }]] } : undefined);
            }
        } else if (update.callback_query) {
            const q = update.callback_query;
            const chatId = String(q.message.chat.id);
            const data = q.data || '';
            const m = data.match(/^(approve|reject)_(wd_[a-f0-9]+)$/);
            if (!m) return;
            if (chatId !== ADMIN_ID) return tg('answerCallbackQuery', { callback_query_id: q.id, text: 'Unauthorized!' });

            const approve = m[1] === 'approve';
            const r = await resolveWithdraw(m[2], approve);
            if (!r.ok) return tg('answerCallbackQuery', { callback_query_id: q.id, text: String(r.message || 'Already handled!').slice(0, 190), show_alert: true });

            tg('editMessageText', {
                chat_id: chatId,
                message_id: q.message.message_id,
                parse_mode: 'HTML',
                text: `${approve ? '✅ <b>Approved</b>' : '❌ <b>Rejected</b>'}\nUser ID: ${esc(r.pr.userId)}\nAmount: ${fmtC(r.pr.amount, r.pr.coin)} ${COINS[r.pr.coin].sym}`
            });
            tg('answerCallbackQuery', { callback_query_id: q.id, text: 'Done!' });
        }
    } catch (e) {
        console.log('Webhook error:', e);
    }
});

// ---------- ADMIN PANEL ----------
const sessions = new Map();
const attempts = new Map();
const parseCookies = h => Object.fromEntries(
    (h || '').split(';').map(c => c.trim().split('=')).filter(p => p[0]).map(p => [p[0], decodeURIComponent(p.slice(1).join('='))])
);
const safeEq = (a, b) => {
    const x = crypto.createHash('sha256').update(String(a)).digest();
    const y = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(x, y);
};

// ADMIN 2FA (TOTP)
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32decode(str) {
    let bits = '';
    for (const c of str) { const i = B32.indexOf(c); if (i < 0) return null; bits += i.toString(2).padStart(5, '0'); }
    const bytes = [];
    for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
    return Buffer.from(bytes);
}
function b32encode(buf) {
    let bits = '', out = '';
    for (const b of buf) bits += b.toString(2).padStart(8, '0');
    for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
    return out;
}
function totpAt(key, step) {
    const buf = Buffer.alloc(8);
    buf.writeBigUInt64BE(BigInt(step));
    const h = crypto.createHmac('sha1', key).update(buf).digest();
    const o = h[h.length - 1] & 15;
    const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
    return String(n % 1000000).padStart(6, '0');
}
const ADMIN_TOTP_SECRET = (process.env.ADMIN_TOTP_SECRET || '').replace(/[\s=-]/g, '').toUpperCase();
if (ADMIN_TOTP_SECRET && !(b32decode(ADMIN_TOTP_SECRET) || []).length) {
    console.error('❌ ADMIN_TOTP_SECRET invalid (base32 A-Z, 2-7 hona chahiye).');
    process.exit(1);
}
const TOTP_ON = !!ADMIN_TOTP_SECRET;
const setupSecret = b32encode(crypto.randomBytes(20));
let lastTotpStep = 0;
function verifyTotp(secret, code) {
    const key = b32decode(secret);
    code = String(code || '').replace(/\s/g, '');
    if (!key || !key.length || !/^\d{6}$/.test(code)) return false;
    const cur = Math.floor(Date.now() / 30000);
    for (let d = -1; d <= 1; d++) {
        const st = cur + d;
        if (st > lastTotpStep && safeEq(totpAt(key, st), code)) { lastTotpStep = st; return true; }
    }
    return false;
}

function checkAdmin(req, res, next) {
    const t = parseCookies(req.headers.cookie).admin_session;
    if (t && sessions.has(t) && sessions.get(t) > Date.now()) return next();
    if (req.method === 'GET') return res.redirect('/admin/login');
    return res.status(401).json({ ok: false, message: 'Not logged in' });
}

app.get('/admin/login', (req, res) => {
    res.send(`<!DOCTYPE html><html><head><title>Admin Login</title><meta name="viewport" content="width=device-width, initial-scale=1.0">
<style>*{box-sizing:border-box;font-family:'Segoe UI',sans-serif}body{background:#05080f;color:#fff;display:flex;justify-content:center;align-items:center;height:100vh;margin:0}.c{background:#0c121d;border:1px solid #1d2a40;padding:30px;border-radius:16px;width:90%;max-width:360px;text-align:center}h2{color:#f7b928}input{width:100%;padding:12px;margin-bottom:12px;background:#05080f;border:1px solid #2a3a55;color:#fff;border-radius:8px}button{width:100%;padding:12px;background:#f7b928;color:#241700;font-weight:bold;border:none;border-radius:8px;cursor:pointer}</style></head>
<body><div class="c"><h2>🔐 $CAT COIN Admin</h2><form action="/admin/login" method="POST"><input name="username" placeholder="Username" required><input type="password" name="password" placeholder="Password" required>${TOTP_ON ? '<input name="code" placeholder="2FA Code (6 digits)" inputmode="numeric" autocomplete="one-time-code" maxlength="8" required>' : ''}<button>Login</button></form></div></body></html>`);
});

app.post('/admin/login', (req, res) => {
    const ip = req.ip;
    const a = attempts.get(ip) || { n: 0, t: Date.now() };
    if (Date.now() - a.t > 15 * 60 * 1000) { a.n = 0; a.t = Date.now(); }
    if (a.n >= 5) return res.status(429).send('Too many attempts. Try again in 15 minutes.');

    const { username = '', password = '', code = '' } = req.body;
    const passOk = safeEq(username, ADMIN_USERNAME) & safeEq(password, ADMIN_PASSWORD);
    const codeOk = !TOTP_ON || verifyTotp(ADMIN_TOTP_SECRET, code);
    if (passOk && codeOk) {
        attempts.delete(ip);
        const token = crypto.randomBytes(32).toString('hex');
        sessions.set(token, Date.now() + 24 * 3600 * 1000);
        res.setHeader('Set-Cookie',
            `admin_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=86400${PUBLIC_URL.startsWith('https') ? '; Secure' : ''}`);
        return res.redirect('/admin/dashboard');
    }
    a.n++;
    attempts.set(ip, a);
    res.send(`<script>alert('Invalid Credentials!');location.href='/admin/login'</script>`);
});

app.get('/admin/2fa-setup', checkAdmin, (req, res) => {
    const label = encodeURIComponent('CAT COIN Admin');
    const uri = `otpauth://totp/${label}?secret=${setupSecret}&issuer=${label}&digits=6&period=30`;
    const body = TOTP_ON
        ? `<h2>✅ 2FA is ON</h2><p>Login par ab password ke saath authenticator ka 6-digit code lagta hai.</p>`
        : `<h2>🔐 2FA Setup</h2>
<p><b>Step 1:</b> Google Authenticator / Authy me "Enter setup key" chuno aur ye key daalo (Time based):</p>
<p><code style="font-size:16px;word-break:break-all">${setupSecret}</code></p>
<p>Ya phone par ye link tap karo: <a href="${uri}">Open in Authenticator</a></p>
<p><b>Step 2:</b> Render → Environment me variable banao:<br><code>ADMIN_TOTP_SECRET</code> = <code>${setupSecret}</code></p>
<p><b>Step 3:</b> Redeploy karo. Uske baad login par 2FA code maanga jayega.</p>
<p style="color:#f59e0b">Dhyan: Step 2 karne se pehle ye page band na karo, nahi to key badal jayegi.</p>`;
    res.send(`<!DOCTYPE html><html><head><title>2FA Setup</title><meta name="viewport" content="width=device-width, initial-scale=1.0">
<style>body{background:#05080f;color:#f3f4f6;font-family:'Segoe UI',sans-serif;padding:20px;line-height:1.6}h2{color:#f7b928}code{background:#0c121d;padding:3px 6px;border-radius:6px;color:#f7b928}a{color:#f7b928}</style></head>
<body>${body}<p><a href="/admin/dashboard">← Back to dashboard</a></p></body></html>`);
});

app.get('/admin/logout', (req, res) => {
    const t = parseCookies(req.headers.cookie).admin_session;
    if (t) sessions.delete(t);
    res.setHeader('Set-Cookie', 'admin_session=; Path=/; HttpOnly; Max-Age=0');
    res.redirect('/admin/login');
});

app.get('/admin/dashboard', checkAdmin, wrap(async (req, res) => {
    const [totalUsers, verified, pending, agg, paidAgg] = await Promise.all([
        User.countDocuments(),
        User.countDocuments({ isVerified: true }),
        PendingRequest.find({}).sort({ _id: -1 }),
        User.aggregate([{ $group: {
            _id: null,
            zex: { $sum: '$balance' },
            usdt: { $sum: '$bal.usdt' },
            shib: { $sum: '$bal.shib' },
            babydoge: { $sum: '$bal.babydoge' },
            ads: { $sum: '$adsWatched' }
        } }]),
        User.aggregate([
            { $unwind: '$withdrawals' },
            { $match: { 'withdrawals.status': 'PAID' } },
            { $group: { _id: '$withdrawals.coin', total: { $sum: '$withdrawals.amount' }, n: { $sum: 1 } } }
        ])
    ]);
    const s = agg[0] || { zex: 0, usdt: 0, shib: 0, babydoge: 0, ads: 0 };
    const totalAds = Number(s.ads) || 0;
    const paidBy = {};
    paidAgg.forEach(p => { paidBy[COINS[p._id] ? p._id : 'babydoge'] = p; });

    const whi = await tg('getWebhookInfo', {});
    const wh = whi.ok ? whi.result : {};
    const q = String(req.query.search || '').trim().slice(0, 64);
    const found = q ? await User.findOne({ $or: [{ id: q }, { username: q.startsWith('@') ? q : '@' + q }] }) : null;

    const pStats = await Promise.all(pending.map(r =>
        userStats(r.userId).catch(() => ({ refs: 0, ads: 0, paidCount: 0, by: {} }))
    ));
    const cs = c => (COINS[c] ? COINS[c].sym : c);

    const reqRows = pending.map((r, i) => `<tr><td>${esc(r.userId)}</td><td><b>${esc(cs(r.coin))}</b></td><td><b>${fmtC(r.amount, r.coin)}</b></td><td>${pStats[i].refs}</td><td>${pStats[i].ads}</td><td>${esc(paidText(pStats[i].by))} (${pStats[i].paidCount})</td><td><code>${esc(r.address)}</code></td>
<td><button class="b g" data-act="req" data-do="approve" data-id="${esc(r.reqId)}">Approve</button> <button class="b r" data-act="req" data-do="reject" data-id="${esc(r.reqId)}">Reject</button></td></tr>`).join('');

    let userBox = '';
    if (found) {
        const ts = tapState(found);
        const fs = await userStats(found.id).catch(() => ({ refs: 0, by: {} }));
        userBox = `<div class="box">
<p>👤 <b>${esc(found.username)}</b> | ID: <code>${esc(found.id)}</code></p>
<p>💰 $CAT: <b>${fmtC(found.balance, 'zex')}</b> | USDT: <b>${fmtC(found.bal && found.bal.usdt, 'usdt')}</b> | SHIB: <b>${fmtC(found.bal && found.bal.shib, 'shib')}</b> | BabyDoge: <b>${fmtC(found.bal && found.bal.babydoge, 'babydoge')}</b></p>
<p>📤 Total Withdrawn: <b>${esc(paidText(fs.by))}</b></p>
<p>✅ Verified: ${found.isVerified ? 'Yes' : 'No'} | 🚫 Banned: ${found.isBanned ? 'Yes' : 'No'} | 👥 Referrals (verified): ${fs.refs} | Referred by: ${esc(found.referredBy || 'Direct')} | Ref credited: ${found.refCredited ? 'Yes' : 'No'} | Device allowed: ${found.deviceOk ? 'Yes' : 'No'}</p>
<p>👆 Today's lines: ${ts.done} / ${ROUNDS_PER_DAY} | 🎬 Ads watched: ${Number(found.adsWatched) || 0} | 📅 Check-in day: ${Number(found.ckDay) || 0}/7 | 🏦 Last wallet: <code>${esc(found.wallet || 'not linked')}</code></p>
<div class="row"><select id="coin"><option value="zex">$CAT</option><option value="usdt">USDT</option><option value="shib">SHIB</option><option value="babydoge">BabyDoge</option></select><input type="number" step="any" id="amt" placeholder="Amount">
<button class="b g" data-act="bal" data-do="add" data-uid="${esc(found.id)}">+ Add</button>
<button class="b r" data-act="bal" data-do="cut" data-uid="${esc(found.id)}">- Cut</button>
<button class="b r" data-act="ban" data-do="ban" data-uid="${esc(found.id)}">Ban</button>
<button class="b g" data-act="ban" data-do="unban" data-uid="${esc(found.id)}">Unban</button>
<button class="b" data-act="dev" data-uid="${esc(found.id)}">Reset Device</button>
<button class="b" data-act="wal" data-uid="${esc(found.id)}">Reset Wallet</button>
<button class="b g" data-act="allowdev" data-uid="${esc(found.id)}">Allow Device</button>
<button class="b g" data-act="cref" data-uid="${esc(found.id)}">Credit Referral</button></div>
<div class="row"><input id="smsg" placeholder="Message to this user"><button class="b" data-act="msg" data-uid="${esc(found.id)}">Send</button></div></div>`;
    } else if (q) {
        userBox = '<p style="color:#ef4444">User not found!</p>';
    }

    const pxLine = pxFresh()
        ? `Live price (${esc(PX.src)}): BabyDoge $${PX.babydoge} | SHIB $${PX.shib} | USDT $${PX.usdt} | ${Math.round((Date.now() - PX.at) / 1000)}s ago`
        : '<span style="color:#ef4444">Live price NOT available (convert / withdraw band)</span>';

    res.send(`<!DOCTYPE html><html><head><title>$CAT COIN Admin</title><meta name="viewport" content="width=device-width, initial-scale=1.0">
<style>*{box-sizing:border-box;font-family:'Segoe UI',sans-serif}body{background:#05080f;color:#f3f4f6;margin:0;padding:16px}h1{color:#f7b928;font-size:22px;margin:0}.top{display:flex;justify-content:space-between;align-items:center;margin-bottom:16px}
.lo{background:#ef4444;color:#fff;padding:6px 12px;border-radius:6px;text-decoration:none;font-size:12px;font-weight:bold}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:16px}
.st{background:#0c121d;border:1px solid #1d2a40;border-radius:12px;padding:14px}.st small{color:#7e8ba3;font-size:11px;text-transform:uppercase}.st div{font-size:18px;font-weight:bold;color:#f7b928;margin-top:6px;word-break:break-all}
.card{background:#0c121d;border:1px solid #1d2a40;border-radius:12px;padding:16px;margin-bottom:16px;overflow-x:auto}.card h3{color:#f7b928;margin:0 0 10px;font-size:15px}
input,textarea,select{background:#05080f;border:1px solid #2a3a55;color:#fff;padding:10px;border-radius:8px;width:100%;font-size:14px}.row{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}.row input,.row select{flex:1;min-width:110px}
.b{background:#f7b928;color:#241700;border:none;font-weight:bold;padding:9px 14px;border-radius:8px;cursor:pointer}.b.g{background:#22c55e;color:#fff}.b.r{background:#ef4444;color:#fff}
table{width:100%;border-collapse:collapse}th,td{padding:8px;text-align:left;border-bottom:1px solid #1d2a40;font-size:12px;word-break:break-all}th{color:#7e8ba3}.box{background:#05080f;padding:12px;border-radius:8px;border:1px solid #1d2a40;margin-top:10px;font-size:13px;line-height:1.8}</style></head><body>
<div class="top"><h1>👑 $CAT COIN Admin</h1><a class="lo" href="/admin/logout">Logout</a></div>
<p style="font-size:12px;margin-bottom:6px">${TOTP_ON ? '🔒 2FA: <b>ON</b>' : '⚠️ 2FA: <b style="color:#f59e0b">OFF</b> - <a href="/admin/2fa-setup" style="color:#f7b928">Enable now</a>'}</p>
<p style="font-size:12px;color:#7e8ba3;margin-bottom:6px;word-break:break-all">Withdrawals: <b>Manual</b> (pehle payment bhejo, phir Approve dabao) | Group posts: <b>${esc(PAYMENT_GROUP.id)}</b> (${POST_ON_REQUEST ? 'request + paid' : 'sirf paid'})</p>
<p style="font-size:12px;color:#7e8ba3;margin-bottom:6px;word-break:break-all">${pxLine}</p>
<p style="font-size:12px;color:#7e8ba3;margin-bottom:12px;word-break:break-all">Webhook: <code>${esc(wh.url || 'NOT SET')}</code> | Pending: ${esc(wh.pending_update_count || 0)}${wh.last_error_message ? ' | <span style="color:#ef4444">Last error: ' + esc(wh.last_error_message) + '</span>' : ''} | Server: ${esc(PUBLIC_URL || 'PUBLIC_URL not set')} | Bot: @${esc(BOT_USERNAME)}</p>
<div class="grid">
<div class="st"><small>Total Users</small><div>${totalUsers}</div></div>
<div class="st"><small>Verified Users</small><div>${verified}</div></div>
<div class="st"><small>Pending Requests</small><div>${pending.length}</div></div>
<div class="st"><small>🎬 Total Ads Watched</small><div>${totalAds.toLocaleString('en-US')}</div></div></div>
<div class="card"><h3>💰 Users' Balances (by coin)</h3>
<table><tr><th>Coin</th><th>Users' Balance</th><th>Paid Out</th><th>Paid #</th></tr>
<tr><td>$CAT</td><td><b>${fmtC(s.zex, 'zex')}</b></td><td>-</td><td>-</td></tr>
${WD_COINS.map(c => `<tr><td>${COINS[c].sym}</td><td><b>${fmtC(s[c], c)}</b></td><td><b>${paidBy[c] ? Number(paidBy[c].total).toLocaleString('en-US', { maximumFractionDigits: COINS[c].dp }) : 0}</b></td><td>${paidBy[c] ? paidBy[c].n : 0}</td></tr>`).join('')}
</table></div>
<div class="card"><h3>⏳ Pending Withdrawal Requests</h3>${pending.length ? `<table><tr><th>User ID</th><th>Coin</th><th>Amount</th><th>Verified Refs</th><th>Ads</th><th>Total Withdrawn (paid #)</th><th>Wallet (BEP-20)</th><th>Action</th></tr>${reqRows}</table>` : '<p style="color:#7e8ba3;font-size:12px">No pending requests.</p>'}</div>
<div class="card"><h3>🔍 Search & Manage User</h3><form method="GET" class="row"><input name="search" placeholder="Telegram ID or @username" value="${esc(q)}"><button class="b">Search</button></form>${userBox}</div>
<div class="card"><h3>🛠 Referral Repair</h3><p style="font-size:12px;color:#7e8ba3;margin-bottom:10px">Missed referrals (user verified but referrer got no bonus) ko ek click me theek karo.</p><button class="b g" style="width:100%" data-act="rep">Repair All Referrals</button></div>
<div class="card"><h3>📢 Broadcast</h3><textarea id="bc" rows="3" placeholder="Message to all users..."></textarea><button class="b" style="margin-top:10px;width:100%" data-act="bc">Send Broadcast</button></div>
<script>
async function post(u,b){const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});const d=await r.json();alert(d.message||'Done');return d}
document.addEventListener('click',async e=>{const b=e.target.closest('[data-act]');if(!b)return;const a=b.dataset.act;let d;
if(a==='req')d=await post('/admin/action',{reqId:b.dataset.id,action:b.dataset.do});
else if(a==='bal'){const amount=document.getElementById('amt').value;const coin=document.getElementById('coin').value;if(!amount)return alert('Enter amount');d=await post('/admin/balance',{userId:b.dataset.uid,amount,coin,action:b.dataset.do})}
else if(a==='ban')d=await post('/admin/ban',{userId:b.dataset.uid,action:b.dataset.do});
else if(a==='dev'){if(!confirm('Reset device lock for this user?'))return;d=await post('/admin/resetdevice',{userId:b.dataset.uid})}
else if(a==='wal'){if(!confirm('Unlink wallet for this user?'))return;d=await post('/admin/resetwallet',{userId:b.dataset.uid})}
else if(a==='rep'){if(!confirm('Repair all missed referrals?'))return;d=await post('/admin/repairrefs',{})}
else if(a==='cref'){d=await post('/admin/creditref',{userId:b.dataset.uid})}
else if(a==='allowdev'){if(!confirm('Allow this user (skip fingerprint/IP matching)?'))return;d=await post('/admin/allowdevice',{userId:b.dataset.uid})}
else if(a==='msg'){const message=document.getElementById('smsg').value;if(!message)return;d=await post('/admin/msg',{userId:b.dataset.uid,message})}
else if(a==='bc'){const message=document.getElementById('bc').value;if(!message)return;if(!confirm('Send to all users?'))return;d=await post('/admin/broadcast',{message})}
if(a!=='msg'&&a!=='bc')location.reload()});
</script></body></html>`);
}));

app.post('/admin/action', checkAdmin, wrap(async (req, res) => {
    const { reqId, action } = req.body;
    if (!['approve', 'reject'].includes(action)) return res.json({ ok: false, message: 'Invalid action' });
    const r = await resolveWithdraw(reqId, action === 'approve');
    if (!r.ok) return res.json({ ok: false, message: r.message });
    res.json({ ok: true, message: `Request ${action}d!` });
}));

app.post('/admin/balance', checkAdmin, wrap(async (req, res) => {
    const { userId, action } = req.body;
    const coin = String(req.body.coin || 'zex');
    if (!COINS[coin]) return res.json({ ok: false, message: 'Invalid coin' });
    const amt = toMicro(req.body.amount);
    if (!Number.isFinite(amt) || amt <= 0 || amt > 1e9 * U) return res.json({ ok: false, message: 'Invalid amount' });

    const f = balField(coin);
    let u;
    if (action === 'add') {
        u = await User.findOneAndUpdate({ id: String(userId) }, { $inc: { [f]: amt } }, { new: true });
    } else {
        u = await User.findOneAndUpdate({ id: String(userId), [f]: { $gte: amt } }, { $inc: { [f]: -amt } }, { new: true });
    }
    if (!u) return res.json({ ok: false, message: 'User not found or balance too low' });
    logTx(u.id, 'admin', coin, amt, { dir: action === 'add' ? 'in' : 'out' });

    sendMsg(u.id, action === 'add'
        ? `🎁 Admin added +${fmtC(amt, coin)} ${COINS[coin].sym} to your balance!`
        : `⚠️ Admin deducted ${fmtC(amt, coin)} ${COINS[coin].sym} from your balance.`);
    res.json({ ok: true, message: `Done. New ${COINS[coin].sym} balance: ${fmtC(getBal(u, coin), coin)}` });
}));

app.post('/admin/ban', checkAdmin, wrap(async (req, res) => {
    const ban = req.body.action === 'ban';
    const u = await User.findOneAndUpdate({ id: String(req.body.userId) }, { isBanned: ban }, { new: true });
    if (!u) return res.json({ ok: false, message: 'User not found' });
    sendMsg(u.id, ban ? '🚫 <b>Account Banned</b> by admin.' : '✅ <b>Account Unbanned</b> by admin.');
    res.json({ ok: true, message: ban ? 'User banned' : 'User unbanned' });
}));

app.post('/admin/resetdevice', checkAdmin, wrap(async (req, res) => {
    const r = await Device.deleteMany({ userId: String(req.body.userId) });
    res.json({ ok: true, message: `Device lock reset (${r.deletedCount} device removed).` });
}));

app.post('/admin/resetwallet', checkAdmin, wrap(async (req, res) => {
    const u = await User.findOneAndUpdate({ id: String(req.body.userId) }, { $set: { wallet: null } }, { new: true });
    if (!u) return res.json({ ok: false, message: 'User not found' });
    res.json({ ok: true, message: 'Wallet info cleared.' });
}));

app.post('/admin/allowdevice', checkAdmin, wrap(async (req, res) => {
    const u = await User.findOneAndUpdate({ id: String(req.body.userId) }, { $set: { deviceOk: true } }, { new: true });
    if (!u) return res.json({ ok: false, message: 'User not found' });
    res.json({ ok: true, message: 'Device allowed. User can open the app again.' });
}));

app.post('/admin/creditref', checkAdmin, wrap(async (req, res) => {
    const u = await User.findOne({ id: String(req.body.userId) });
    if (!u) return res.json({ ok: false, message: 'User not found' });
    if (!u.referredBy) return res.json({ ok: false, message: 'This user has no referrer (Referred by = Direct). The /start link did not reach the bot.' });
    if (!u.isVerified) return res.json({ ok: false, message: 'User is not verified yet.' });
    const done = await creditReferral(u.id);
    res.json({ ok: done, message: done ? 'Referral credited and referrer notified.' : 'Nothing to credit: already in referrer list, or referrer not found in DB.' });
}));

app.post('/admin/repairrefs', checkAdmin, wrap(async (req, res) => {
    const users = await User.find({ isVerified: true, referredBy: { $ne: null } }, { id: 1 });
    let n = 0, failed = 0;
    for (const x of users) {
        try { if (await creditReferral(x.id)) n++; }
        catch (e) { failed++; console.log('Repair error for', x.id, e.message); }
    }
    res.json({ ok: true, message: `Repaired ${n} missed referral(s) out of ${users.length} referred users.` + (failed ? ` Failed: ${failed}` : '') });
}));

app.post('/admin/msg', checkAdmin, wrap(async (req, res) => {
    const u = await User.findOne({ id: String(req.body.userId) });
    if (!u) return res.json({ ok: false, message: 'User not found' });
    await sendMsg(u.id, `📩 Message from Admin:\n\n${String(req.body.message).slice(0, 3000)}`, undefined, false);
    res.json({ ok: true, message: 'Message sent!' });
}));

app.post('/admin/broadcast', checkAdmin, wrap(async (req, res) => {
    const message = String(req.body.message || '').slice(0, 3500);
    if (!message.trim()) return res.json({ ok: false, message: 'Empty message' });
    const ids = (await User.find({ isBanned: false }, { id: 1 })).map(u => u.id);
    res.json({ ok: true, message: `Broadcast started for ${ids.length} users.` });
    for (const id of ids) {
        await sendMsg(id, message, undefined, false);
        await sleep(60);
    }
}));

app.use('/api', (req, res) => res.status(404).json({ ok: false, error: 'Not found' }));

// ---------- START ----------
const PORT = process.env.PORT || 3000;
app.listen(PORT, async () => {
    console.log(`Server running on port ${PORT}`);
    if (PUBLIC_URL.startsWith('https://')) {
        const r = await tg('setWebhook', {
            url: `${PUBLIC_URL}/api/webhook`,
            secret_token: WEBHOOK_SECRET,
            allowed_updates: ['message', 'callback_query']
        });
        console.log(r.ok ? '✅ Telegram webhook set' : '❌ Webhook failed', r.description || '');
        // KEEP-ALIVE: Render free server 15 min idle par so jata hai.
        setInterval(() => {
            fetch(PUBLIC_URL + '/health', { signal: AbortSignal.timeout(10000) }).catch(() => {});
        }, 10 * 60 * 1000).unref();
    } else {
        console.log('⚠️ PUBLIC_URL (https) not set - webhook not configured.');
    }
});
