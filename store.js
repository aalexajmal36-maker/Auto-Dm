// Storage layer. Everything lives in memory and is saved in the background:
//   - MongoDB when MONGODB_URI is set (free Atlas works, survives restarts on free hosting)
//   - JSON files in DATA_DIR otherwise (local use / hosts with a persistent disk)
// Each "collection" is a Map of id -> object. Call col.save(obj) after changing an object.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { AsyncLocalStorage } = require('async_hooks');

const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
// ---- workspaces: every customer gets one; your original data is the 'main' workspace ----
const als = new AsyncLocalStorage();
const currentWs = () => (als.getStore() && als.getStore().ws) || 'main';
const runAs = (ws, fn) => als.run({ ws: ws || 'main' }, fn);
let mongoDb = null;
const collections = {};

class Collection {
  constructor(name) { this.name = name; this.map = new Map(); this.dirty = new Set(); this.removed = new Set(); }
  get(id) { return this.map.get(String(id)); }
  all() { return [...this.map.values()]; }
  save(obj) {
    if (!obj.id) obj.id = newId();
    obj.id = String(obj.id);
    const key = obj._key || obj.id;
    this.map.set(key, obj); this.dirty.add(key); this.removed.delete(key);
    schedule(); return obj;
  }
  remove(id) { id = String(id); this.map.delete(id); this.dirty.delete(id); this.removed.add(id); schedule(); }
  async load() {
    if (mongoDb) {
      const docs = await mongoDb.collection(this.name).find({}).toArray();
      for (const d of docs) {
        const key = String(d._id); delete d._id;
        if (!d.id) d.id = key;
        if (key !== d.id) d._key = key;
        this.map.set(key, d);
      }
    } else {
      const f = path.join(DATA_DIR, this.name + '.json');
      if (fs.existsSync(f)) for (const d of JSON.parse(fs.readFileSync(f, 'utf8'))) this.map.set(String(d._key || d.id), d);
    }
  }
  async flush() {
    if (!this.dirty.size && !this.removed.size) return;
    const dirty = [...this.dirty], removed = [...this.removed];
    this.dirty.clear(); this.removed.clear();
    if (mongoDb) {
      const ops = [
        ...dirty.filter(k => this.map.has(k)).map(k => {
          const { _key, ...rest } = this.map.get(k);
          if (!_key) delete rest.id; // keep the original document shape for un-scoped records
          return { replaceOne: { filter: { _id: k }, replacement: rest, upsert: true } };
        }),
        ...removed.map(id => ({ deleteOne: { filter: { _id: id } } })),
      ];
      if (ops.length) await mongoDb.collection(this.name).bulkWrite(ops, { ordered: false });
    } else {
      const f = path.join(DATA_DIR, this.name + '.json');
      fs.writeFileSync(f + '.tmp', JSON.stringify(this.all()));
      fs.renameSync(f + '.tmp', f);
    }
  }
}

// A workspace's slice of a collection. Same API as Collection (get/all/save/remove).
class View {
  constructor(col) { this.col = col; }
  key(id, ws = currentWs()) { return ws === 'main' ? String(id) : ws + '~' + id; }
  get(id) { return this.col.map.get(this.key(id)); }
  all() { const w = currentWs(); return this.col.all().filter(o => (o.ws || 'main') === w); }
  save(obj) {
    if (!obj.id) obj.id = newId();
    obj.id = String(obj.id);
    const w = obj._key || obj.ws ? (obj.ws || 'main') : currentWs();
    if (w !== 'main') { obj.ws = w; obj._key = this.key(obj.id, w); }
    return this.col.save(obj);
  }
  remove(id) { this.col.remove(this.key(id)); }
  get size() { return this.all().length; }
}
const views = {};

function newId() { return crypto.randomBytes(6).toString('hex'); }

let timer = null, flushing = Promise.resolve();
function schedule() { clearTimeout(timer); timer = setTimeout(flushAll, 400); }
function flushAll() {
  flushing = flushing.then(async () => {
    for (const c of Object.values(collections)) {
      try { await c.flush(); } catch (e) { console.error('save failed for', c.name, e.message); }
    }
  });
  return flushing;
}

let storageError = '';
function mongoUri() {
  let uri = (process.env.MONGODB_URI || '').trim();
  const pw = (process.env.MONGODB_PASSWORD || '').trim();
  // The password can be its own setting, so nobody has to edit the middle of the link
  if (pw) uri = uri.replace(/<db_password>|<password>|PASSWORD/, encodeURIComponent(pw));
  return uri;
}
async function init() {
  const uri = mongoUri();
  if (uri && /<db_password>|<password>/.test(uri)) {
    storageError = 'The MongoDB link still says <db_password>. Add your database password as MONGODB_PASSWORD in Render.';
  } else if (uri) {
    try {
      const { MongoClient } = require('mongodb');
      const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
      await client.connect();
      mongoDb = client.db(process.env.MONGODB_DB || 'flowdm');
      console.log('Storage: MongoDB');
    } catch (e) {
      mongoDb = null;
      storageError = /auth/i.test(e.message)
        ? 'MongoDB said the password is wrong. Check MONGODB_PASSWORD in Render matches the database user password.'
        : 'Could not reach MongoDB: ' + e.message;
    }
  }
  if (!mongoDb) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    console.log('Storage: files in ' + DATA_DIR + (storageError ? ' — ' + storageError : ''));
  }
  for (const n of ['settings', 'flows', 'contacts', 'jobs', 'logs', 'daily', 'broadcasts', 'waitlist', 'users']) {
    collections[n] = new Collection(n);
    await collections[n].load();
  }
  for (const n of SCOPED) views[n] = new View(collections[n]);
  const s = ensureSettings('main');
  if (!s.sessionSecret) s.sessionSecret = crypto.randomBytes(32).toString('hex');
  if (!s.verifyToken) s.verifyToken = 'fdm_' + crypto.randomBytes(8).toString('hex');
  collections.settings.save(s);
}
const SCOPED = ['flows', 'contacts', 'jobs', 'logs', 'daily', 'broadcasts'];

const settingsId = ws => ws === 'main' ? 'main' : 'ws:' + ws;
function ensureSettings(ws) {
  const id = settingsId(ws);
  let s = collections.settings.get(id), changed = false;
  if (!s) { s = { id, createdAt: new Date().toISOString() }; changed = true; }
  const def = (k, v) => { if (s[k] === undefined) { s[k] = v; changed = true; } };
  def('ai', { enabled: false, baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash', apiKey: '', instructions: '' });
  def('defaultReply', { mode: 'none', flowId: '' });
  def('processed', []); def('sentPairs', []); def('tags', []); def('fields', ['email', 'phone']); def('iceBreakers', []);
  def('plan', ws === 'main' ? 'owner' : 'free');
  if (changed) collections.settings.save(s);
  return s;
}
// this workspace's settings (Instagram connection, plan, AI…)
const settings = () => ensureSettings(currentWs());
// app-wide settings (session secret, webhook verify token, owner password) always live on 'main'
const main = () => collections.settings.get('main');
const workspaces = () => collections.settings.all().map(s => s.id === 'main' ? 'main' : String(s.id).startsWith('ws:') ? s.id.slice(3) : null).filter(Boolean);

// ---- small helpers used everywhere ----
function log(type, message, extra = {}) {
  const c = views.logs;
  c.save({ id: Date.now().toString(36) + newId().slice(0, 4), at: new Date().toISOString(), type, message, ...extra });
  const all = c.all();
  if (all.length > 600) all.sort((a, b) => a.at.localeCompare(b.at)).slice(0, all.length - 500).forEach(o => c.remove(o.id));
}

function bumpDaily(key, n = 1) {
  const day = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); // IST day
  const d = views.daily.get(day) || { id: day };
  d[key] = (d[key] || 0) + n;
  views.daily.save(d);
}

function once(key) {
  const s = settings();
  if (s.processed.includes(key)) return false;
  s.processed.push(key);
  if (s.processed.length > 5000) s.processed.splice(0, 1000);
  collections.settings.save(s);
  return true;
}

module.exports = {
  storageStatus: () => ({ mongo: Boolean(mongoDb), error: storageError, configured: Boolean(process.env.MONGODB_URI) }),
  init, flushAll, newId, log, bumpDaily, once, settings, main, ensureSettings, workspaces, runAs, currentWs,
  get flows() { return views.flows; },
  get contacts() { return views.contacts; },
  get jobs() { return views.jobs; },
  get logs() { return views.logs; },
  get daily() { return views.daily; },
  get broadcasts() { return views.broadcasts; },
  get waitlist() { return collections.waitlist; },
  get users() { return collections.users; },
  get settingsCol() { return collections.settings; },
};
