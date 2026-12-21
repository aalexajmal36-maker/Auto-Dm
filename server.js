require('dotenv').config();
const express = require('express');
const cookieParser = require('cookie-parser');
const crypto = require('crypto');
const path = require('path');
const store = require('./store');
const accounts = require('./accounts');
const ig = require('./ig');
const engine = require('./engine');

const app = express();
const PORT = process.env.PORT || 3000;
app.set('trust proxy', true);
app.use(express.json({ limit: '3mb', verify: (req, _res, buf) => { req.rawBody = buf; } }));

// Remember our public address (used for tracked links and the Instagram login redirect)
app.use((req, _res, next) => {
  const host = req.get('host');
  if (host && !/localhost|127\.0\.0\.1/.test(host) && store.main()) {
    const url = `${req.protocol}://${host}`;
    if (store.main().baseUrl !== url) { const s = store.main(); s.baseUrl = url; store.settingsCol.save(s); }
  }
  next();
});
const baseUrl = req => (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');

// ===================== Instagram webhook =====================
const verifyToken = () => process.env.WEBHOOK_VERIFY_TOKEN || store.main().verifyToken;
app.get('/webhook', (req, res) => {
  if (req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === verifyToken()) {
    store.log('system', 'Webhook verified by Meta ✅');
    return res.status(200).send(req.query['hub.challenge']);
  }
  res.sendStatus(403);
});
function signatureOk(req) {
  const secret = process.env.IG_APP_SECRET;
  if (!secret) return true;
  const sig = req.get('x-hub-signature-256') || '';
  const exp = 'sha256=' + crypto.createHmac('sha256', secret).update(req.rawBody || '').digest('hex');
  return sig.length === exp.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp));
}
app.post('/webhook', (req, res) => {
  if (!signatureOk(req)) { store.log('error', 'Rejected a webhook with a bad signature'); return res.sendStatus(401); }
  res.sendStatus(200);
  engine.handleWebhook(req.body).catch(e => store.log('error', 'Webhook crashed: ' + e.message));
});

// ===================== Ref links & QR codes =====================
// /go/<automation>?w=<workspace>&to=ig|fb|wa opens a chat with your account and starts that automation
function refTarget(flow, to) {
  const s = store.settings(), i = s.ig || {}, f = s.fb || {}, w = s.wa || {};
  if (to === 'fb' && f.pageId) return `https://m.me/${f.pageId}?ref=${flow.id}`;
  if (to === 'wa' && w.number) {
    const t = flow.trigger || {}, kw = (t.keywords || [])[0];
    return `https://wa.me/${String(w.number).replace(/\D/g, '')}?text=${encodeURIComponent(kw || flow.refText || 'Hi')}`;
  }
  const user = i.username || (store.currentWs() === 'main' ? process.env.IG_USERNAME : '');
  return user ? `https://ig.me/m/${user}?ref=${flow.id}` : null;
}
app.get('/go/:flowId', (req, res, next) => store.runAs(String(req.query.w || 'main'), next), (req, res) => {
  const flow = store.flows.get(req.params.flowId);
  const url = flow && refTarget(flow, String(req.query.to || 'ig'));
  if (!url) return res.status(404).send('<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><body style="font-family:system-ui;padding:40px 20px;text-align:center"><h2>This link isn\'t active</h2></body>');
  flow.stats = flow.stats || {}; flow.stats.linkOpens = (flow.stats.linkOpens || 0) + 1; store.flows.save(flow);
  res.redirect(302, url);
});
app.get('/go/:flowId/qr.svg', (req, res, next) => store.runAs(String(req.query.w || 'main'), next), async (req, res) => {
  const flow = store.flows.get(req.params.flowId);
  if (!flow) return res.status(404).end();
  const ws = store.currentWs(), q = new URLSearchParams({ to: String(req.query.to || 'ig') });
  if (ws !== 'main') q.set('w', ws);
  const link = `${baseUrl(req)}/go/${flow.id}?${q}`;
  const svg = await require('qrcode').toString(link, { type: 'svg', margin: 2, color: { dark: '#0F0F14', light: '#FFFFFF' } });
  res.type('image/svg+xml');
  if (req.query.download) res.set('Content-Disposition', `attachment; filename="${(flow.name || 'automation').replace(/[^\w -]/g, '').trim() || 'automation'} QR.svg"`);
  res.send(svg);
});
// ===================== Tracked links =====================
app.get('/r/:flowId/:nodeId/:btnId', (req, res, next) => store.runAs(String(req.query.w || 'main'), next), (req, res) => {
  const flow = store.flows.get(req.params.flowId);
  const node = flow && flow.nodes && flow.nodes[req.params.nodeId];
  const btn = node && (node.data.buttons || []).find(b => b.id === req.params.btnId);
  if (!btn || !btn.url) return res.status(404).send('Link not found');
  if (!/^https?:\/\/[^\s/]+\.[^\s]+/.test(btn.url)) {
    store.log('error', `"${flow.name}": the button "${btn.title}" has no real link yet. Open the automation and add one.`, { flowId: flow.id });
    return res.status(200).send('<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><body style="font-family:system-ui;padding:40px 20px;text-align:center"><h2>Link coming soon 🙏</h2><p>This link isn\'t ready yet. Please check back shortly.</p></body>');
  }
  flow.stats = flow.stats || {}; flow.stats.clicks = (flow.stats.clicks || 0) + 1;
  engine.bumpNodeClick(flow, node.id, btn.id);
  store.bumpDaily('clicks');
  const c = req.query.c && store.contacts.get(String(req.query.c));
  if (c && btn.tag) { c.tags = c.tags || []; if (!c.tags.includes(btn.tag)) c.tags.push(btn.tag); store.contacts.save(c); }
  res.redirect(302, c ? engine.fill(btn.url, c) : btn.url);
});

// ===================== Auth =====================
const secret = () => store.main().sessionSecret;
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex');
function passwordOk(pw) {
  if (process.env.ADMIN_PASSWORD) {
    const a = Buffer.from(String(pw)), b = Buffer.from(process.env.ADMIN_PASSWORD);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  const s = store.main();
  return Boolean(s.passwordHash) && hashPw(String(pw), s.passwordSalt) === s.passwordHash;
}
const needsSetup = () => !process.env.ADMIN_PASSWORD && !store.main().passwordHash;
const sessionValue = () => crypto.createHmac('sha256', secret()).update('admin:' + (process.env.ADMIN_PASSWORD || store.main().passwordHash || '')).digest('hex');
app.use((req, _res, next) => cookieParser(secret())(req, _res, next));
// Who is this? The owner (password login) works in the 'main' workspace; customers (Google / mobile) in their own.
app.use((req, _res, next) => {
  if (req.signedCookies && req.signedCookies.fdm === sessionValue()) req.ws = 'main';
  else { const u = accounts.userWs(req); if (u) { req.ws = u.ws; req.uid = u.uid; } }
  store.runAs(req.ws || 'main', next);
});
const loggedIn = req => Boolean(req.ws);
function setSession(req, res) {
  res.cookie('fdm', sessionValue(), { signed: true, httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 60 * 864e5 });
}
function auth(req, res, next) { if (loggedIn(req)) return next(); res.status(401).json({ error: 'Please log in' }); }

app.get('/api/auth/status', (req, res) => res.json({ needsSetup: needsSetup(), loggedIn: loggedIn(req), storage: store.storageStatus() }));
app.post('/api/auth/setup', (req, res) => {
  if (!needsSetup()) return res.status(400).json({ error: 'Already set up' });
  const pw = String(req.body.password || '');
  if (pw.length < 6) return res.status(400).json({ error: 'Use at least 6 characters' });
  const s = store.main();
  s.passwordSalt = crypto.randomBytes(16).toString('hex');
  s.passwordHash = hashPw(pw, s.passwordSalt);
  store.settingsCol.save(s);
  setSession(req, res); res.json({ ok: true });
});
const attempts = new Map();
app.post('/api/auth/login', (req, res) => {
  const ip = req.ip, a = attempts.get(ip) || { n: 0, t: Date.now() };
  if (Date.now() - a.t > 15 * 60e3) { a.n = 0; a.t = Date.now(); }
  if (a.n >= 10) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes.' });
  if (!passwordOk(req.body.password || '')) { a.n++; attempts.set(ip, a); return res.status(401).json({ error: 'Wrong password' }); }
  attempts.delete(ip); setSession(req, res); res.json({ ok: true });
});
app.post('/api/auth/logout', (_req, res) => { res.clearCookie('fdm'); res.clearCookie('fdu'); res.json({ ok: true }); });
accounts.mount(app, { secret });
require('./billing').mount(app, { auth });

// ===================== Overview / analytics =====================
app.get('/api/overview', auth, (_req, res) => {
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const day = new Date(Date.now() + 5.5 * 3600e3 - i * 864e5).toISOString().slice(0, 10);
    days.push({ day, ...(store.daily.get(day) || {}) });
  }
  const sum = k => days.reduce((s, d) => s + (d[k] || 0), 0);
  const contacts = store.contacts.all();
  const flows = store.flows.all().map(f => ({ id: f.id, name: f.name, enabled: f.enabled, type: f.trigger && f.trigger.type, ...(f.stats || {}) }))
    .sort((a, b) => (b.runs || 0) - (a.runs || 0)).slice(0, 6);
  res.json({
    totals: {
      contacts: contacts.length, active24h: contacts.filter(engine.inWindow).length,
      sent14: sum('sent'), clicks14: sum('clicks'), leads14: sum('leads'), comments14: sum('comments'), newContacts14: sum('contacts'),
      needsHuman: contacts.filter(c => c.needsHuman).length, unread: contacts.filter(c => c.unread > 0).length,
    },
    days, flows, connected: connection(),
    logs: store.logs.all().sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12),
  });
});
app.get('/api/logs', auth, (_req, res) => res.json(store.logs.all().sort((a, b) => b.at.localeCompare(a.at)).slice(0, 300)));

// ===================== Automations (flows) =====================
function cleanFlow(b, old = {}) {
  const list = v => (Array.isArray(v) ? v : String(v || '').split(/[,\n]/)).map(s => String(s).trim()).filter(Boolean);
  const t = b.trigger || old.trigger || {};
  return {
    ...old,
    name: String(b.name ?? old.name ?? 'Untitled automation').slice(0, 100),
    enabled: b.enabled !== undefined ? Boolean(b.enabled) : (old.enabled ?? false),
    folder: String(b.folder ?? old.folder ?? ''),
    trigger: {
      type: ['comment', 'dm', 'story_reply', 'story_mention', 'welcome', 'default', 'none'].includes(t.type) ? t.type : 'none',
      keywords: list(t.keywords), match: ['contains', 'exact', 'any'].includes(t.match) ? t.match : 'contains',
      posts: ['specific', 'next'].includes(t.posts) ? t.posts : 'all', mediaIds: list(t.mediaIds),
      nextAfter: t.posts === 'next' ? (t.nextAfter || (old.trigger && old.trigger.posts === 'next' && old.trigger.nextAfter) || Date.now()) : undefined,
      publicReplies: (Array.isArray(t.publicReplies) ? t.publicReplies : String(t.publicReplies || '').split('\n')).map(x => String(x).trim()).filter(Boolean).slice(0, 20),
      oncePerUser: t.oncePerUser !== false,
    },
    nodes: b.nodes && typeof b.nodes === 'object' ? b.nodes : (old.nodes || {}),
    start: b.start !== undefined ? b.start : old.start,
    triggerPos: b.triggerPos || old.triggerPos,
    quick: b.quick !== undefined ? b.quick : old.quick,
    updatedAt: new Date().toISOString(),
  };
}
app.get('/api/flows', auth, (_req, res) => res.json(store.flows.all().sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))));
app.get('/api/flows/:id/links', auth, (req, res) => {
  const flow = store.flows.get(req.params.id);
  if (!flow) return res.status(404).json({ error: 'Not found' });
  const s = store.settings(), ws = store.currentWs(), out = [];
  const add = (to, label, ok) => { if (!ok) return; const q = new URLSearchParams({ to }); if (ws !== 'main') q.set('w', ws); out.push({ to, label, url: `${baseUrl(req)}/go/${flow.id}?${q}`, qr: `/go/${flow.id}/qr.svg?${q}` }); };
  add('ig', 'Instagram', (s.ig || {}).username || (ws === 'main' && process.env.IG_USERNAME));
  add('fb', 'Facebook Messenger', (s.fb || {}).pageId);
  add('wa', 'WhatsApp', (s.wa || {}).number);
  res.json({ links: out, stats: { opens: (flow.stats || {}).linkOpens || 0, starts: (flow.stats || {}).refStarts || 0 } });
});

app.get('/api/flows/:id', auth, (req, res) => { const f = store.flows.get(req.params.id); f ? res.json(f) : res.sendStatus(404); });
// When a post automation goes live, also send to people who already commented (within Instagram's 7-day limit)
const catchUpSoon = f => { if (f && f.enabled && f.trigger && f.trigger.type === 'comment' && (f.trigger.mediaIds || []).length) setTimeout(() => engine.catchUp({ flowId: f.id }).catch(() => {}), 1500); return f; };
app.post('/api/flows', auth, (req, res, next) => { const l = overLiveLimit(null, req.body && req.body.enabled === true); return l ? res.status(403).json({ error: l, upgrade: true }) : next(); });
app.post('/api/flows', auth, (req, res) => res.json(catchUpSoon(store.flows.save({ id: store.newId(), createdAt: new Date().toISOString(), stats: {}, ...cleanFlow(req.body) }))));
// Free plan: only a few automations can be live at once
function overLiveLimit(flowId, enabling) {
  if (!enabling) return null;
  const plan = engine.planOf();
  const live = store.flows.all().filter(f => f.enabled && f.id !== flowId).length;
  return live >= plan.liveFlows ? `The ${plan.name} plan can have ${plan.liveFlows} live automations. Turn one off or upgrade to go live with more.` : null;
}
app.put('/api/flows/:id', auth, (req, res) => {
  const old = store.flows.get(req.params.id);
  if (!old) return res.sendStatus(404);
  const limit = overLiveLimit(old.id, req.body && req.body.enabled === true && !old.enabled);
  if (limit) return res.status(403).json({ error: limit, upgrade: true });
  res.json(catchUpSoon(store.flows.save(cleanFlow(req.body, old))));
});
app.post('/api/catchup', auth, async (req, res) => res.json(await engine.catchUp({ flowId: req.body && req.body.flowId })));
app.post('/api/flows/:id/duplicate', auth, (req, res) => {
  const old = store.flows.get(req.params.id);
  if (!old) return res.sendStatus(404);
  const copy = JSON.parse(JSON.stringify(old));
  copy.id = store.newId(); copy.name = old.name + ' (copy)'; copy.enabled = false; copy.stats = {}; copy.createdAt = copy.updatedAt = new Date().toISOString();
  res.json(store.flows.save(copy));
});
app.delete('/api/flows/:id', auth, (req, res) => { store.flows.remove(req.params.id); res.json({ ok: true }); });
app.post('/api/flows/:id/send', auth, async (req, res) => {
  const f = store.flows.get(req.params.id), c = store.contacts.get(String(req.body.contactId));
  if (!f || !c) return res.status(404).json({ error: 'Not found' });
  if (!engine.inWindow(c)) return res.status(400).json({ error: 'Instagram only allows messages within 24 hours of their last message.' });
  engine.startFlow(f, c, { reason: 'sent manually', force: true }); res.json({ ok: true });
});

// ===================== Contacts & Live chat =====================
const slim = c => ({ id: c.id, username: c.username, name: c.name, pic: c.pic, tags: c.tags || [], fields: c.fields || {}, follows: c.follows, firstSeen: c.firstSeen, lastAt: c.lastAt, lastInbound: c.lastInbound, lastText: c.lastText, unread: c.unread || 0, paused: !!c.paused, needsHuman: !!c.needsHuman, unsubscribed: !!c.unsubscribed, inWindow: engine.inWindow(c) });
app.get('/api/contacts', auth, (req, res) => {
  const q = String(req.query.q || '').toLowerCase(), tag = req.query.tag, filter = req.query.filter;
  let list = store.contacts.all();
  if (q) list = list.filter(c => [c.username, c.name, ...(Object.values(c.fields || {}))].some(v => String(v || '').toLowerCase().includes(q)));
  if (tag) list = list.filter(c => (c.tags || []).includes(tag));
  if (filter === 'unread') list = list.filter(c => c.unread > 0);
  if (filter === 'human') list = list.filter(c => c.needsHuman || c.paused);
  if (filter === 'chats') list = list.filter(c => (c.messages || []).length);
  const sort = req.query.sort === 'new' ? 'firstSeen' : 'lastAt';
  list.sort((a, b) => String(b[sort] || '').localeCompare(String(a[sort] || '')));
  const page = Math.max(0, Number(req.query.page) || 0), size = 50;
  res.json({ total: list.length, items: list.slice(page * size, page * size + size).map(slim) });
});
app.get('/api/contacts.csv', auth, (_req, res) => {
  const fields = store.settings().fields || [];
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['instagram_id', 'username', 'name', 'tags', 'follows_you', 'first_seen', 'last_message', ...fields],
    ...store.contacts.all().map(c => [c.id, c.username, c.name, (c.tags || []).join('; '), c.follows ?? '', c.firstSeen, c.lastInbound || '', ...fields.map(f => (c.fields || {})[f])])];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="flowdm-contacts.csv"');
  res.send('\ufeff' + rows.map(r => r.map(esc).join(',')).join('\n'));
});
app.get('/api/contacts/:id', auth, (req, res) => {
  const c = store.contacts.get(req.params.id);
  if (!c) return res.sendStatus(404);
  res.json({ ...slim(c), messages: c.messages || [] });
});
app.patch('/api/contacts/:id', auth, (req, res) => {
  const c = store.contacts.get(req.params.id);
  if (!c) return res.sendStatus(404);
  const b = req.body;
  if (Array.isArray(b.tags)) {
    c.tags = [...new Set(b.tags.map(String).filter(Boolean))];
    const s = store.settings(); c.tags.forEach(t => { if (!s.tags.includes(t)) s.tags.push(t); }); store.settingsCol.save(s);
  }
  if (b.fields && typeof b.fields === 'object') c.fields = b.fields;
  if (b.paused !== undefined) { c.paused = Boolean(b.paused); if (!c.paused) c.needsHuman = false; }
  if (b.unsubscribed !== undefined) c.unsubscribed = Boolean(b.unsubscribed);
  if (b.read) c.unread = 0;
  store.contacts.save(c);
  res.json(slim(c));
});
app.delete('/api/contacts/:id', auth, (req, res) => { store.contacts.remove(req.params.id); res.json({ ok: true }); });
app.post('/api/contacts/:id/send', auth, async (req, res) => {
  const c = store.contacts.get(req.params.id);
  const text = String(req.body.text || '').trim();
  if (!c || !text) return res.status(400).json({ error: 'Nothing to send' });
  if (!engine.inWindow(c)) return res.status(400).json({ error: 'The 24-hour window is closed. Instagram only lets you reply within 24 hours of their last message.' });
  try { await engine.sendManual(c, text.slice(0, 1000)); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// ===================== Broadcasts =====================
app.get('/api/broadcasts', auth, (_req, res) => res.json(store.broadcasts.all().sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))));
app.post('/api/broadcasts/estimate', auth, (req, res) => res.json({ count: engine.audience(req.body).length }));
app.post('/api/broadcasts', auth, (req, res) => {
  const b = req.body;
  if (!b.flowId && !String(b.text || '').trim()) return res.status(400).json({ error: 'Write a message or pick an automation' });
  const bc = store.broadcasts.save({ id: store.newId(), createdAt: new Date().toISOString(), name: String(b.name || 'Broadcast').slice(0, 80), text: String(b.text || ''), image: b.image || '', linkUrl: b.linkUrl || '', buttonTitle: b.buttonTitle || '', flowId: b.flowId || '', tags: b.tags || [], tagMatch: b.tagMatch === 'all' ? 'all' : 'any', status: 'queued' });
  engine.sendBroadcast(bc).catch(e => store.log('error', 'Broadcast failed: ' + e.message));
  res.json(bc);
});

// ===================== Settings & Instagram connection =====================
function connection() {
  const i = store.settings().ig || {};
  const f = store.settings().fb || {};
  const w = store.settings().wa || {};
  return { whatsapp: w.token ? { number: w.number, name: w.name } : null, facebook: f.token ? { pageId: f.pageId, name: f.name, pic: f.pic || '', pages: (f.pages || []).map(p => ({ pageId: p.pageId, name: p.name })) } : null,
    storage: store.storageStatus(), connected: Boolean(i.token || process.env.IG_ACCESS_TOKEN), username: i.username || '', pic: i.pic || '', userId: i.userId || process.env.IG_USER_ID || '', expiresAt: i.expiresAt || null, oauthReady: Boolean(process.env.IG_APP_ID && process.env.IG_APP_SECRET), dryRun: ig.DRY() };
}
app.get('/api/settings', auth, (req, res) => {
  const s = store.settings();
  res.json({
    connection: connection(), needsIgId: Boolean(s.pendingIg && s.pendingIg.token && !(s.ig && s.ig.token)), verifyToken: verifyToken(), webhookUrl: s.webhookUrl || '',
    callbackUrl: baseUrl(req) + '/webhook', redirectUrl: baseUrl(req) + '/auth/instagram/callback', privacyUrl: baseUrl(req) + '/privacy', deletionUrl: baseUrl(req) + '/data-deletion',
    ai: { ...s.ai, apiKey: s.ai.apiKey ? '••••' + s.ai.apiKey.slice(-4) : '' },
    defaultReply: s.defaultReply, tags: s.tags, fields: s.fields, iceBreakers: s.iceBreakers,
    passwordFromEnv: Boolean(process.env.ADMIN_PASSWORD),
  });
});
app.put('/api/settings', auth, (req, res) => {
  const s = store.settings(), b = req.body;
  if (b.ai) {
    s.ai = { ...s.ai, enabled: Boolean(b.ai.enabled), baseUrl: b.ai.baseUrl || s.ai.baseUrl, model: b.ai.model || s.ai.model, instructions: String(b.ai.instructions || '').slice(0, 4000) };
    if (b.ai.apiKey && !b.ai.apiKey.startsWith('••••')) s.ai.apiKey = b.ai.apiKey.trim();
    if (b.ai.apiKey === '') s.ai.apiKey = '';
  }
  if (b.defaultReply) s.defaultReply = { mode: ['none', 'ai'].includes(b.defaultReply.mode) ? b.defaultReply.mode : 'none' };
  if (b.webhookUrl !== undefined) s.webhookUrl = String(b.webhookUrl).trim();
  if (Array.isArray(b.tags)) s.tags = [...new Set(b.tags.map(String).filter(Boolean))];
  if (Array.isArray(b.fields)) s.fields = [...new Set(b.fields.map(x => String(x).trim().replace(/\s+/g, '_').toLowerCase()).filter(Boolean))];
  if (b.newPassword && !process.env.ADMIN_PASSWORD) {
    if (String(b.newPassword).length < 6) return res.status(400).json({ error: 'Password needs 6+ characters' });
    s.passwordSalt = crypto.randomBytes(16).toString('hex'); s.passwordHash = hashPw(String(b.newPassword), s.passwordSalt);
    store.settingsCol.save(s); setSession(req, res);
  }
  store.settingsCol.save(s);
  res.json({ ok: true });
});
app.post('/api/settings/icebreakers', auth, async (req, res) => {
  const items = (req.body.items || []).filter(i => i.question && i.flowId).slice(0, 4);
  const s = store.settings(); s.iceBreakers = items; store.settingsCol.save(s);
  try { await ig.setIceBreakers(items); res.json({ ok: true }); }
  catch (e) { res.status(400).json({ error: 'Saved, but Instagram said: ' + e.message }); }
});
async function connectWithToken(token, expiresAt, prefer, fallbackId) {
  // Works for both kinds of Meta app: Instagram login (graph.instagram.com) and Unified login (graph.facebook.com)
  let m = null, mode = prefer || 'instagram', firstErr = null;
  if (ig.DRY() && String(token).startsWith('testig:')) { const [, id, un] = String(token).split(':'); m = { user_id: id, username: un }; mode = 'instagram'; prefer = 'test'; }
  if (mode === 'instagram' && !m) { try { m = await ig.me(token); } catch (e) { firstErr = e; mode = 'facebook'; } }
  if (mode === 'facebook') {
    try { m = await ig.discoverFacebook(token, fallbackId); }
    catch (e) {
      if (e.message === 'NO_IG_ACCOUNT') {
        // keep the token so the user only has to tell us which account
        const s0 = store.settings(); s0.pendingIg = { token, expiresAt: expiresAt || null, at: Date.now() }; store.settingsCol.save(s0);
        store.log('error', 'Instagram login worked, but Meta did not say which account. Details: ' + (e.notes || ''));
        const er = new Error('Almost there! Meta did not tell AutoDM Pro which Instagram account you picked. Enter your Instagram account ID below to finish.'); er.needId = true; throw er;
      }
      throw prefer === 'facebook' ? e : (firstErr || e);
    }
  }
  // One Instagram account can only belong to one AutoDM Pro account
  const newId = String(m.user_id || m.id), here = store.currentWs();
  for (const ws of store.workspaces()) {
    if (ws === here) continue;
    const o = store.ensureSettings(ws).ig || {};
    if (o.token && String(o.userId) === newId) {
      const er = new Error(`@${m.username} is already connected to another AutoDM Pro account. Disconnect it there first, or log in with that account.`); er.taken = true; throw er;
    }
  }
  const s = store.settings();
  s.ig = { token, mode, expiresAt: mode === 'facebook' ? (expiresAt || null) : (expiresAt || Date.now() + 55 * 864e5), userId: String(m.user_id || m.id), username: m.username, name: m.name, pic: m.profile_picture_url || '' };
  delete s.pendingIg;
  store.settingsCol.save(s);
  if (prefer !== 'test') try { mode === 'facebook' ? await ig.subscribeFacebook(token, s.ig.userId) : await ig.subscribe(token); }
  catch (e) { store.log('error', 'Could not subscribe to webhooks: ' + e.message); }
  store.log('system', `Connected Instagram @${m.username} ✅`);
  return s.ig;
}
app.post('/api/settings/token', auth, async (req, res) => {
  try { const i = await connectWithToken(String(req.body.token || '').trim()); res.json({ ok: true, username: i.username }); }
  catch (e) { res.status(400).json({ error: 'Token did not work: ' + e.message }); }
});
app.post('/api/settings/igid', auth, async (req, res) => {
  const id = String(req.body.id || '').replace(/\D/g, '');
  const p = store.settings().pendingIg;
  if (!p || !p.token) return res.status(400).json({ error: 'Please click Connect Instagram again first.' });
  if (!id) return res.status(400).json({ error: 'Enter the number shown as your Instagram account ID' });
  try { const i = await connectWithToken(p.token, p.expiresAt, 'facebook', id); res.json({ ok: true, username: i.username }); }
  catch (e) { res.status(400).json({ error: e.needId ? 'That ID did not work with this login. Check the number and try again.' : e.message }); }
});
app.get('/api/settings/accounts', auth, async (_req, res) => {
  const i = store.settings().ig || {};
  if (!i.token || i.mode !== 'facebook') return res.json({ accounts: [] });
  try { res.json({ accounts: (await ig.discoverFacebook(i.token, null, true)).map(a => ({ id: a.user_id, username: a.username, pic: a.profile_picture_url || '' })), current: i.userId }); }
  catch (e) { res.json({ accounts: [], error: e.message }); }
});
app.post('/api/settings/switch', auth, async (req, res) => {
  const i = store.settings().ig || {};
  if (!i.token) return res.status(400).json({ error: 'Not connected' });
  try { const r = await connectWithToken(i.token, i.expiresAt, 'facebook', String(req.body.id || '')); res.json({ ok: true, username: r.username }); }
  catch (e) { res.status(400).json({ error: e.message }); }
});
app.post('/api/settings/disconnect', auth, (_req, res) => { const s = store.settings(); s.ig = {}; store.settingsCol.save(s); res.json({ ok: true }); });
app.get('/api/media', auth, async (_req, res) => {
  const i = store.settings().ig || {};
  const [a, b] = await Promise.allSettled([i.token || store.currentWs() === 'main' ? ig.listMedia() : Promise.resolve({ data: [] }), ig.listPosts()]);
  const data = [...((a.value && a.value.data) || []), ...(b.value || [])].sort((x, y) => String(y.timestamp || '').localeCompare(String(x.timestamp || '')));
  if (a.status === 'rejected' && b.status === 'rejected') return res.status(400).json({ error: a.reason.message, data: [] });
  res.json({ data });
});

// "Connect Facebook Page" → Facebook login → pick the Page → back here
app.get('/auth/facebook', (req, res) => {
  if (!loggedIn(req)) return res.redirect('/login');
  if (!process.env.IG_APP_ID || !process.env.IG_APP_SECRET) return connectDone(res, false, 'Facebook connection is not set up yet.');
  const state = crypto.randomBytes(12).toString('hex');
  res.cookie('fdm_state', state, { signed: true, httpOnly: true, sameSite: 'lax', maxAge: 10 * 60e3 });
  res.redirect(ig.authUrlPage(baseUrl(req) + '/auth/facebook/callback', state));
});
async function usePage(p, pages) {
  const other = store.workspaces().find(ws => ws !== store.currentWs() && ((store.ensureSettings(ws).fb || {}).pageId === p.pageId) && store.ensureSettings(ws).fb.token);
  if (other) throw new Error(`The Page "${p.name}" is already connected to another AutoDM Pro account.`);
  if (!ig.DRY()) await ig.subscribePage(p.pageId, p.token);
  const s = store.settings();
  s.fb = { pageId: p.pageId, name: p.name, pic: p.pic || '', token: p.token, pages: pages || (s.fb && s.fb.pages) || [p], connectedAt: new Date().toISOString() };
  store.settingsCol.save(s);
  store.log('system', `Connected Facebook Page "${p.name}"`);
  return s.fb;
}
app.get('/auth/facebook/callback', async (req, res) => {
  if (!loggedIn(req)) return res.redirect('/login');
  if (!req.query.code || req.query.state !== req.signedCookies.fdm_state)
    return connectDone(res, false, req.query.error_description || 'Facebook login was cancelled');
  try {
    const pages = await ig.pagesFromCode(String(req.query.code).replace(/#_$/, ''), baseUrl(req) + '/auth/facebook/callback');
    if (!pages.length) return connectDone(res, false, "No Facebook Page found. Make sure you're an admin of the Page and tick it when Facebook asks.");
    const p = await usePage(pages[0], pages);
    connectDone(res, true, `Connected Facebook Page "${p.name}"`);
  } catch (e) { connectDone(res, false, e.message); }
});
app.post('/api/facebook/page', auth, async (req, res) => {
  const f = store.settings().fb || {};
  const p = (f.pages || []).find(x => x.pageId === String(req.body.pageId || ''));
  if (!p) return res.status(400).json({ error: 'Page not found. Connect Facebook again.' });
  try { const r = await usePage(p); res.json({ ok: true, name: r.name }); } catch (e) { res.status(400).json({ error: e.message }); }
});
// WhatsApp (Cloud API): Phone number ID + WhatsApp Business Account ID + access token, typed in by the user
app.post('/api/whatsapp/connect', auth, async (req, res) => {
  const b = req.body || {}, phoneId = String(b.phoneId || '').trim(), wabaId = String(b.wabaId || '').trim(), token = String(b.token || '').trim();
  if (!/^\d{6,}$/.test(phoneId) || !/^\d{6,}$/.test(wabaId) || token.length < 20 && token !== 'watest') return res.status(400).json({ error: 'Enter the Phone number ID, WhatsApp Business Account ID and access token from Meta → WhatsApp → API setup.' });
  const other = store.workspaces().find(ws => ws !== store.currentWs() && (store.ensureSettings(ws).wa || {}).phoneId === phoneId && store.ensureSettings(ws).wa.token);
  if (other) return res.status(400).json({ error: 'This WhatsApp number is already connected to another AutoDM Pro account.' });
  try {
    const w = await ig.waConnect({ phoneId, wabaId, token });
    const s = store.settings(); s.wa = { ...w, connectedAt: new Date().toISOString() }; store.settingsCol.save(s);
    store.log('system', `Connected WhatsApp +${w.number}`);
    res.json({ ok: true, number: w.number, name: w.name });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post('/api/whatsapp/disconnect', auth, (_req, res) => { const s = store.settings(); s.wa = {}; store.settingsCol.save(s); res.json({ ok: true }); });
app.post('/api/facebook/disconnect', auth, (_req, res) => { const s = store.settings(); s.fb = {}; store.settingsCol.save(s); res.json({ ok: true }); });
// Tests (dry run only): connect a fake Page
if (ig.DRY()) app.post('/api/facebook/test-connect', auth, async (req, res) => {
  try { const p = { pageId: String(req.body.pageId), name: req.body.name || 'Test Page', token: 'fbtest' }; await usePage(p, [p]); res.json({ ok: true }); }
  catch (e) { res.status(400).json({ error: e.message }); }
});

// "Connect Instagram" button → Instagram login → back here
app.get('/auth/instagram', (req, res) => {
  if (!loggedIn(req)) return res.redirect('/');
  if (!process.env.IG_APP_ID || !process.env.IG_APP_SECRET) return res.redirect('/#/settings?err=' + encodeURIComponent('Add IG_APP_ID and IG_APP_SECRET in your hosting settings first.'));
  const state = crypto.randomBytes(12).toString('hex');
  res.cookie('fdm_state', state, { signed: true, httpOnly: true, sameSite: 'lax', maxAge: 10 * 60e3 });
  const cb = baseUrl(req) + '/auth/instagram/callback';
  res.redirect(process.env.IG_CONFIG_ID ? ig.authUrlFacebook(cb, state) : ig.authUrl(cb, state));
});
// When "Connect Instagram" opens in a pop-up, tell the dashboard and close; otherwise go back to Settings.
function connectDone(res, ok, text) {
  const payload = JSON.stringify({ type: 'ig-connect', ok, text }).replace(/</g, '\\u003c');
  const back = '/app#/settings?' + (ok ? 'ok=' : 'err=') + encodeURIComponent(text);
  res.send(`<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>Instagram</title><body style="font-family:system-ui;padding:40px 20px;text-align:center;color:#333"><p>${ok ? '✅ Connected. You can close this window.' : 'Returning to AutoDM Pro…'}</p><script>
var d=${payload};try{if(window.opener&&window.opener.location.origin===location.origin){window.opener.postMessage(d,location.origin);window.close();}else{location.replace(${JSON.stringify(back)});}}catch(e){location.replace(${JSON.stringify(back)});}
</script>`);
}
app.get('/auth/instagram/callback', async (req, res) => {
  if (!loggedIn(req)) return res.redirect('/login');
  if (!req.query.code || req.query.state !== req.signedCookies.fdm_state)
    return connectDone(res, false, req.query.error_description || 'Instagram login was cancelled');
  try {
    const cb = baseUrl(req) + '/auth/instagram/callback', code = String(req.query.code).replace(/#_$/, '');
    const fb = Boolean(process.env.IG_CONFIG_ID);
    const t = fb ? await ig.exchangeCodeFacebook(code, cb) : await ig.exchangeCode(code, cb);
    const i = await connectWithToken(t.token, t.expiresAt, fb ? 'facebook' : 'instagram');
    connectDone(res, true, 'Connected @' + i.username);
  } catch (e) { connectDone(res, false, e.message); }
});

// Keep the token fresh (Instagram tokens last 60 days; we renew them automatically)
async function refreshIfNeeded() {
  for (const ws of store.workspaces()) await store.runAs(ws, refreshOne).catch(() => {});
}
async function refreshOne() {
  const s = store.settings(), i = s.ig || {};
  if (!i.token || ig.DRY() || i.mode === 'facebook') return; // business tokens don't expire
  if (i.expiresAt && i.expiresAt - Date.now() > 20 * 864e5) return;
  try { const t = await ig.refreshToken(i.token); i.token = t.token; i.expiresAt = t.expiresAt; store.settingsCol.save(s); store.log('system', 'Instagram connection renewed automatically'); }
  catch (e) { store.log('error', 'Could not renew Instagram connection: ' + e.message + '. Reconnect in Settings.'); }
}
setInterval(() => refreshIfNeeded().catch(() => {}), 6 * 3600e3).unref();

// ===================== Public pages =====================
app.get('/health', (_req, res) => res.send('ok'));
// Render's free plan sleeps after 15 min without visitors, which would pause the missed-comment catch-up
// and make the first comment after a quiet spell wait ~1 min. Pinging our own public address keeps it awake.
const selfUrl = () => (process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_URL || store.main().baseUrl || '').replace(/\/$/, '');
if (String(process.env.DRY_RUN).toLowerCase() !== 'true') {
  setInterval(() => { const u = selfUrl(); if (u.startsWith('https://')) fetch(u + '/health').catch(() => {}); }, 10 * 60e3).unref();
}
require('./site').mount(app, { loggedIn, auth });

// ===================== Web app =====================
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'], index: false }));
app.get(/^\/(?!api|webhook|auth|r\/).*/, (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

process.on('SIGTERM', () => store.flushAll().finally(() => process.exit(0)));
store.init()
  .then(() => { app.listen(PORT, () => console.log(`AutoDM Pro running on :${PORT}${ig.DRY() ? ' (DRY RUN)' : ''}`)); refreshIfNeeded().catch(() => {}); })
  .catch(e => { console.error('Could not start storage:', e.message); process.exit(1); });

module.exports = app;
