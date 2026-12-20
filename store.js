// Storage layer. Everything lives in memory and is saved in the background:
//   - MongoDB when MONGODB_URI is set (free Atlas works, survives restarts on free hosting)
//   - JSON files in DATA_DIR otherwise (local use / hosts with a persistent disk)
// Each "collection" is a Map of id -> object. Call col.save(obj) after changing an object.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
let mongoDb = null;
const collections = {};

class Collection {
  constructor(name) { this.name = name; this.map = new Map(); this.dirty = new Set(); this.removed = new Set(); }
  get(id) { return this.map.get(String(id)); }
  all() { return [...this.map.values()]; }
  save(obj) {
    if (!obj.id) obj.id = newId();
    obj.id = String(obj.id);
    this.map.set(obj.id, obj); this.dirty.add(obj.id); this.removed.delete(obj.id);
    schedule(); return obj;
  }
  remove(id) { id = String(id); this.map.delete(id); this.dirty.delete(id); this.removed.add(id); schedule(); }
  async load() {
    if (mongoDb) {
      const docs = await mongoDb.collection(this.name).find({}).toArray();
      for (const d of docs) { d.id = d._id; delete d._id; this.map.set(String(d.id), d); }
    } else {
      const f = path.join(DATA_DIR, this.name + '.json');
      if (fs.existsSync(f)) for (const d of JSON.parse(fs.readFileSync(f, 'utf8'))) this.map.set(String(d.id), d);
    }
  }
  async flush() {
    if (!this.dirty.size && !this.removed.size) return;
    const dirty = [...this.dirty], removed = [...this.removed];
    this.dirty.clear(); this.removed.clear();
    if (mongoDb) {
      const ops = [
        ...dirty.filter(id => this.map.has(id)).map(id => {
          const { id: _x, ...rest } = this.map.get(id);
          return { replaceOne: { filter: { _id: id }, replacement: rest, upsert: true } };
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
  for (const n of ['settings', 'flows', 'contacts', 'jobs', 'logs', 'daily', 'broadcasts', 'waitlist']) {
    collections[n] = new Collection(n);
    await collections[n].load();
  }
  // single settings document
  if (!collections.settings.get('main')) collections.settings.save({ id: 'main' });
  const s = collections.settings.get('main');
  if (!s.sessionSecret) s.sessionSecret = crypto.randomBytes(32).toString('hex');
  if (!s.verifyToken) s.verifyToken = 'fdm_' + crypto.randomBytes(8).toString('hex');
  if (!s.ai) s.ai = { enabled: false, baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash', apiKey: '', instructions: '' };
  if (!s.defaultReply) s.defaultReply = { mode: 'none', flowId: '' };
  if (!s.processed) s.processed = [];
  if (!s.sentPairs) s.sentPairs = [];
  if (!s.tags) s.tags = [];
  if (!s.fields) s.fields = ['email', 'phone'];
  if (!s.iceBreakers) s.iceBreakers = [];
  collections.settings.save(s);
}

const settings = () => collections.settings.get('main');

// ---- small helpers used everywhere ----
function log(type, message, extra = {}) {
  const c = collections.logs;
  c.save({ id: Date.now().toString(36) + newId().slice(0, 4), at: new Date().toISOString(), type, message, ...extra });
  if (c.map.size > 600) {
    const old = c.all().sort((a, b) => a.at.localeCompare(b.at)).slice(0, c.map.size - 500);
    old.forEach(o => c.remove(o.id));
  }
}

function bumpDaily(key, n = 1) {
  const day = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); // IST day
  const d = collections.daily.get(day) || { id: day };
  d[key] = (d[key] || 0) + n;
  collections.daily.save(d);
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
  init, flushAll, newId, log, bumpDaily, once, settings,
  get flows() { return collections.flows; },
  get contacts() { return collections.contacts; },
  get jobs() { return collections.jobs; },
  get logs() { return collections.logs; },
  get daily() { return collections.daily; },
  get broadcasts() { return collections.broadcasts; },
  get waitlist() { return collections.waitlist; },
  get settingsCol() { return collections.settings; },
};
