require('dotenv').config();
const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const path = require('path');

const { openStore } = require('./lib/store');
const { openMedia, kindOf, contentType } = require('./lib/media');
const EXAMPLES = require('./lib/examples');

const PORT = process.env.PORT || 3000;
const PASSWORD = process.env.APP_PASSWORD;
if (!PASSWORD) {
  console.error('APP_PASSWORD is missing. Copy .env.example to .env and set it.');
  process.exit(1);
}
const SECRET = process.env.SESSION_SECRET || crypto.createHash('sha256').update('bollywood-mania:' + PASSWORD).digest('hex');
const MAX_MB = Number(process.env.MAX_UPLOAD_MB) || 30;
const SESSION_DAYS = 7;

const DEFAULT_SETTINGS = {
  pmode: 'players', timer: 60, perTurn: 6,
  points: { r1: 10, r2: 10, r3: 10, r4: 5 },
  used: [],
};
const ROUNDS = ['r1', 'r2', 'r3'];

/* ---------- small helpers ---------- */
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const safeEqual = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v, min, max, fallback) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback; };
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const mediaUrl = (p) => '/media/' + p.split('/').map(encodeURIComponent).join('/');
const outQuestion = (q) => ({ id: q.id, round: q.round, answer: q.answer || '', name: q.name || '', url: q.mediaPath ? mediaUrl(q.mediaPath) : null });

function sign(exp) { return crypto.createHmac('sha256', SECRET).update(String(exp)).digest('hex'); }
function makeToken() { const exp = Date.now() + SESSION_DAYS * 864e5; return `${exp}.${sign(exp)}`; }
function validToken(t) {
  if (!t) return false;
  const [exp, sig] = t.split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const good = Buffer.from(sign(exp)); const got = Buffer.from(sig);
  return good.length === got.length && crypto.timingSafeEqual(good, got);
}
function cookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); });
  return out;
}
const isAuthed = (req) => validToken(cookies(req).bm_session);

/* simple login throttle: 10 tries per 10 minutes per IP */
const tries = new Map();
function throttled(ip) {
  const now = Date.now(); const t = tries.get(ip);
  if (!t || t.reset < now) { tries.set(ip, { n: 0, reset: now + 600000 }); return false; }
  return t.n >= 10;
}

async function main() {
  const store = await openStore();
  const media = openMedia();
  console.log('Database :', store.kind);
  console.log('Media    :', media.kind);

  // first run: settings + example couples
  let settings = await store.getSettings();
  if (!settings.pmode) {
    settings = { ...DEFAULT_SETTINGS };
    await store.saveSettings(settings);
    for (const [a, b] of EXAMPLES) await store.insert('couples', { a, b });
  }

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
    });
    next();
  });
  app.use(express.json({ limit: '200kb' }));
  app.use(express.static(path.join(__dirname, 'public')));
  app.get('/healthz', (req, res) => res.json({ ok: true }));

  /* ----- auth ----- */
  app.post('/api/login', (req, res) => {
    if (throttled(req.ip)) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
    const t = tries.get(req.ip); t.n++;
    if (typeof req.body.password !== 'string' || !safeEqual(req.body.password, PASSWORD)) return res.status(401).json({ error: 'Wrong password.' });
    tries.delete(req.ip);
    res.cookie('bm_session', makeToken(), { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: SESSION_DAYS * 864e5, path: '/' });
    res.json({ ok: true });
  });
  app.post('/api/logout', (req, res) => { res.clearCookie('bm_session', { path: '/' }); res.json({ ok: true }); });
  app.get('/api/me', (req, res) => {
    if (!isAuthed(req)) return res.json({ authed: false });
    res.json({ authed: true, storage: { db: store.kind, media: media.kind } });
  });

  // everything below needs the password
  const gate = (req, res, next) => (isAuthed(req) ? next() : res.status(401).json({ error: 'Please log in.' }));
  app.use('/api', gate);
  app.use('/media', gate);

  /* ----- media ----- */
  app.get('/media/*', wrap(async (req, res) => {
    const p = req.params[0];
    if (!p || p.includes('..')) return res.sendStatus(400);
    const buf = await media.get(p);
    if (!buf) return res.sendStatus(404);
    const type = contentType(p);
    res.set({ 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=31536000, immutable' });
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (m && (m[1] || m[2])) {
      let start = m[1] ? parseInt(m[1], 10) : buf.length - parseInt(m[2], 10);
      let end = m[1] && m[2] ? parseInt(m[2], 10) : buf.length - 1;
      end = Math.min(end, buf.length - 1);
      if (start > end || start < 0) return res.status(416).set('Content-Range', `bytes */${buf.length}`).end();
      res.status(206).set({ 'Content-Range': `bytes ${start}-${end}/${buf.length}`, 'Content-Length': end - start + 1 });
      return res.end(buf.subarray(start, end + 1));
    }
    res.set('Content-Length', buf.length);
    res.end(buf);
  }));

  /* ----- full state ----- */
  app.get('/api/state', wrap(async (req, res) => {
    const [s, questions, couples, players, awards, r4] = await Promise.all([
      store.getSettings(), store.list('questions'), store.list('couples'), store.list('players'), store.list('awards'), store.list('r4'),
    ]);
    res.json({
      settings: { ...DEFAULT_SETTINGS, ...s, points: { ...DEFAULT_SETTINGS.points, ...(s.points || {}) } },
      questions: questions.map(outQuestion),
      couples: couples.map((c) => ({ id: c.id, a: c.a || '', b: c.b || '' })),
      players: players.map((p) => ({ id: p.id, name: p.name || '' })),
      awards: awards.map((a) => ({ questionId: a.questionId, playerId: a.playerId })),
      r4: r4.map((r) => ({ playerId: r.playerId, matched: r.matched, timeMs: r.timeMs == null ? null : r.timeMs })),
    });
  }));

  /* ----- settings ----- */
  async function patchSettings(patch) {
    const cur = { ...DEFAULT_SETTINGS, ...(await store.getSettings()) };
    const next = { ...cur, ...patch, points: { ...cur.points, ...(patch.points || {}) } };
    await store.saveSettings(next);
    return next;
  }
  app.put('/api/settings', wrap(async (req, res) => {
    const b = req.body || {}; const patch = {};
    if (b.pmode === 'players' || b.pmode === 'teams') patch.pmode = b.pmode;
    if (b.timer !== undefined) patch.timer = Math.round(num(b.timer, 5, 3600, 60));
    if (b.perTurn !== undefined) patch.perTurn = Math.round(num(b.perTurn, 2, 30, 6));
    if (b.points && typeof b.points === 'object') {
      patch.points = {};
      ['r1', 'r2', 'r3', 'r4'].forEach((k) => { if (b.points[k] !== undefined) patch.points[k] = num(b.points[k], 0, 1000, 0); });
    }
    res.json(await patchSettings(patch));
  }));
  app.put('/api/used', wrap(async (req, res) => {
    const used = Array.isArray(req.body.used) ? req.body.used.filter((x) => typeof x === 'string').slice(0, 1000) : [];
    await patchSettings({ used });
    res.json({ ok: true });
  }));

  /* ----- questions (rounds 1 to 3) ----- */
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_MB * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => (kindOf(file.originalname) ? cb(null, true) : cb(new Error('Only images (jpg, png, webp, gif) and audio (mp3, wav, ogg, m4a, aac) are allowed.'))),
  });
  const wantKind = (round) => (round === 'r2' ? 'audio' : 'image');
  async function saveFile(round, file) {
    if (kindOf(file.originalname) !== wantKind(round)) throw Object.assign(new Error(round === 'r2' ? 'Round 2 needs an audio file.' : 'This round needs an image.'), { status: 400 });
    return media.put(file.buffer, file.originalname);
  }
  async function dropMedia(mediaPath) {
    if (!mediaPath) return;
    const still = (await store.list('questions')).some((q) => q.mediaPath === mediaPath);
    if (!still) await media.remove(mediaPath).catch((e) => console.warn('Could not delete media:', e.message));
  }

  app.post('/api/questions', upload.single('file'), wrap(async (req, res) => {
    const round = req.body.round;
    if (!ROUNDS.includes(round)) return res.status(400).json({ error: 'Unknown round.' });
    let mediaPath = null; let name = '';
    if (req.file) { mediaPath = await saveFile(round, req.file); name = req.file.originalname.slice(0, 120); }
    const q = await store.insert('questions', { round, answer: str(req.body.answer, 200), mediaPath, name });
    res.json(outQuestion(q));
  }));
  app.put('/api/questions/:id', upload.single('file'), wrap(async (req, res) => {
    const q = await store.get('questions', req.params.id);
    if (!q) return res.status(404).json({ error: 'Not found.' });
    const patch = {};
    if (req.body.answer !== undefined) patch.answer = str(req.body.answer, 200);
    if (req.file) { patch.mediaPath = await saveFile(q.round, req.file); patch.name = req.file.originalname.slice(0, 120); }
    const next = await store.update('questions', q.id, patch);
    if (patch.mediaPath) await dropMedia(q.mediaPath);
    res.json(outQuestion(next));
  }));
  app.delete('/api/questions/:id', wrap(async (req, res) => {
    const q = await store.get('questions', req.params.id);
    if (!q) return res.json({ ok: true });
    await store.remove('questions', q.id);
    await store.removeWhere('awards', { questionId: q.id });
    await dropMedia(q.mediaPath);
    res.json({ ok: true });
  }));

  /* ----- couples ----- */
  app.post('/api/couples', wrap(async (req, res) => {
    const c = await store.insert('couples', { a: str(req.body.a, 80), b: str(req.body.b, 80) });
    res.json({ id: c.id, a: c.a, b: c.b });
  }));
  app.put('/api/couples/:id', wrap(async (req, res) => {
    const patch = {};
    if (req.body.a !== undefined) patch.a = str(req.body.a, 80);
    if (req.body.b !== undefined) patch.b = str(req.body.b, 80);
    const c = await store.update('couples', req.params.id, patch);
    if (!c) return res.status(404).json({ error: 'Not found.' });
    res.json({ id: c.id, a: c.a, b: c.b });
  }));
  app.delete('/api/couples/:id', wrap(async (req, res) => {
    await store.remove('couples', req.params.id);
    const s = await store.getSettings();
    if ((s.used || []).includes(req.params.id)) await patchSettings({ used: s.used.filter((x) => x !== req.params.id) });
    res.json({ ok: true });
  }));
  app.post('/api/couples/seed', wrap(async (req, res) => {
    const key = (a, b) => `${a}|${b}`.trim().toLowerCase();
    const have = new Set((await store.list('couples')).map((c) => key(c.a || '', c.b || '')));
    for (const [a, b] of EXAMPLES) if (!have.has(key(a, b))) await store.insert('couples', { a, b });
    res.json((await store.list('couples')).map((c) => ({ id: c.id, a: c.a, b: c.b })));
  }));

  /* ----- players or groups ----- */
  app.post('/api/players', wrap(async (req, res) => {
    const p = await store.insert('players', { name: str(req.body.name, 80) });
    res.json({ id: p.id, name: p.name });
  }));
  app.put('/api/players/:id', wrap(async (req, res) => {
    const p = await store.update('players', req.params.id, { name: str(req.body.name, 80) });
    if (!p) return res.status(404).json({ error: 'Not found.' });
    res.json({ id: p.id, name: p.name });
  }));
  app.delete('/api/players/:id', wrap(async (req, res) => {
    await store.remove('players', req.params.id);
    await store.removeWhere('awards', { playerId: req.params.id });
    await store.removeWhere('r4', { playerId: req.params.id });
    res.json({ ok: true });
  }));

  /* ----- scores ----- */
  app.put('/api/awards', wrap(async (req, res) => {
    const { questionId, playerId, on } = req.body || {};
    if (typeof questionId !== 'string' || typeof playerId !== 'string') return res.status(400).json({ error: 'questionId and playerId are required.' });
    if (on) await store.upsert('awards', { questionId, playerId }, {});
    else await store.removeWhere('awards', { questionId, playerId });
    res.json({ ok: true });
  }));
  app.put('/api/r4', wrap(async (req, res) => {
    const { playerId, matched, timeMs } = req.body || {};
    if (typeof playerId !== 'string') return res.status(400).json({ error: 'playerId is required.' });
    await store.upsert('r4', { playerId }, { matched: Math.round(num(matched, 0, 1000, 0)), timeMs: timeMs == null ? null : Math.round(num(timeMs, 0, 36e5, 0)) });
    res.json({ ok: true });
  }));
  app.delete('/api/scores', wrap(async (req, res) => {
    await store.removeWhere('awards', {});
    await store.removeWhere('r4', {});
    await patchSettings({ used: [] });
    res.json({ ok: true });
  }));

  /* ----- errors ----- */
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    let status = err.status || 500; let message = err.message || 'Something went wrong.';
    if (err.code === 'LIMIT_FILE_SIZE') { status = 413; message = `File is too large (limit ${MAX_MB} MB).`; }
    else if (err instanceof multer.MulterError) status = 400;
    else if (/^Only images/.test(message)) status = 400;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: message });
  });

  app.listen(PORT, () => console.log(`Bollywood Mania running on http://localhost:${PORT}`));
}

main().catch((e) => { console.error('Failed to start:', e.message); process.exit(1); });
