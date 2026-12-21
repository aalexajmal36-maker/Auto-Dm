// Customer accounts: sign in with Google or a mobile OTP through Firebase Authentication.
// The browser signs in with Firebase and sends us its ID token; we check it against Google's public keys,
// then find or create the customer and their workspace and give them a session cookie.
const crypto = require('crypto');
const store = require('./store');

// Public Firebase web settings (these are meant to be public; security comes from the token check below)
// Defaults are the AutoDM Pro Firebase web app; env vars override them.
const FIREBASE = {
  apiKey: process.env.FIREBASE_API_KEY || 'AIzaSyDCqkQ2nVKNS35uxqjrEqH2kYCn1CjDMUs',
  authDomain: 'autodmprp.firebaseapp.com',
  projectId: process.env.FIREBASE_PROJECT_ID || 'autodmprp',
  appId: process.env.FIREBASE_APP_ID || '1:565518733872:web:b467034bf36b31ceeb93f5',
};
const firebaseReady = () => Boolean(FIREBASE.apiKey && FIREBASE.projectId);
// Google emails that log in to the owner's workspace: OWNER_EMAILS env, or the list saved on the admin page
const ownerEmails = () => String(process.env.OWNER_EMAILS || process.env.OWNER_EMAIL || store.main().ownerEmails || '').toLowerCase().split(/[\s,]+/).filter(Boolean);
const DRY = () => String(process.env.DRY_RUN).toLowerCase() === 'true';

let jwks;
async function verifyFirebaseToken(idToken) {
  // tests only: "test:<uid>:<email>:<phone>"
  if (DRY() && String(idToken).startsWith('test:')) {
    const [, uid, email, phone] = String(idToken).split(':');
    return { uid, email: email || '', phone: phone || '', name: '', picture: '', provider: email ? 'google.com' : 'phone' };
  }
  if (!firebaseReady()) throw Object.assign(new Error('Login is not set up yet.'), { status: 503 });
  const { jwtVerify, createRemoteJWKSet } = require('jose');
  jwks = jwks || createRemoteJWKSet(new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'));
  const { payload } = await jwtVerify(String(idToken), jwks, {
    issuer: 'https://securetoken.google.com/' + FIREBASE.projectId,
    audience: FIREBASE.projectId,
  });
  if (!payload.sub) throw new Error('Bad token');
  return {
    uid: payload.sub,
    email: payload.email_verified ? String(payload.email || '').toLowerCase() : '',
    phone: payload.phone_number || '',
    name: payload.name || '',
    picture: payload.picture || '',
    provider: (payload.firebase && payload.firebase.sign_in_provider) || '',
  };
}

function findOrCreateUser(p) {
  let u = store.users.get(p.uid);
  const now = new Date().toISOString();
  if (!u) {
    const isOwner = p.email && ownerEmails().includes(p.email);
    u = { id: p.uid, createdAt: now, ws: isOwner ? 'main' : store.newId() };
    if (!isOwner) store.runAs(u.ws, () => {
      const s = store.ensureSettings(u.ws);
      s.ownerUid = p.uid; s.name = p.name || p.email || p.phone;
      store.settingsCol.save(s);
      store.log('system', 'Welcome to AutoDM Pro 👋 Connect your Instagram in Settings to get started.');
    });
  }
  Object.assign(u, { email: p.email || u.email || '', phone: p.phone || u.phone || '', name: p.name || u.name || '', picture: p.picture || u.picture || '', provider: p.provider, lastLogin: now });
  store.users.save(u);
  return u;
}

function mount(app, { secret }) {
  const setUserSession = (req, res, uid) =>
    res.cookie('fdu', uid, { signed: true, httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 60 * 864e5 });

  // Firebase's sign-in helper pages are served from our own address, so phones that block
  // cross-site storage (Chrome, Safari) can finish the Google login.
  const FB_HOST = `https://${FIREBASE.projectId}.firebaseapp.com`;
  app.use(['/__/auth', '/__/firebase'], async (req, res) => {
    if (!firebaseReady()) return res.status(404).end();
    try {
      const r = await fetch(FB_HOST + req.originalUrl, {
        method: req.method,
        headers: { 'user-agent': req.get('user-agent') || '', accept: req.get('accept') || '*/*' },
        body: ['GET', 'HEAD'].includes(req.method) ? undefined : (req.rawBody || undefined),
        redirect: 'manual',
      });
      res.status(r.status);
      for (const h of ['content-type', 'cache-control', 'location', 'content-security-policy']) {
        const v = r.headers.get(h); if (v) res.set(h, v);
      }
      res.send(Buffer.from(await r.arrayBuffer()));
    } catch (e) { res.status(502).send('Login helper is unavailable. Please try again.'); }
  });

  app.get('/api/public-config', (req, res) => {
    if (!firebaseReady()) return res.json({ firebase: null });
    const host = req.get('host') || '';
    const own = process.env.FIREBASE_AUTH_DOMAIN || (/^(localhost|127\.)/.test(host) ? FIREBASE.authDomain : host);
    res.json({ firebase: { ...FIREBASE, authDomain: own }, facebookLogin: process.env.FACEBOOK_LOGIN === '1' });
  });

  const tries = new Map();
  app.post('/api/auth/firebase', async (req, res) => {
    const ip = req.ip, t = (tries.get(ip) || []).filter(x => Date.now() - x < 600e3);
    if (t.length > 30) return res.status(429).json({ error: 'Too many tries. Wait a few minutes.' });
    t.push(Date.now()); tries.set(ip, t);
    try {
      const p = await verifyFirebaseToken(req.body && req.body.idToken);
      const u = findOrCreateUser(p);
      if (u.disabled) return res.status(403).json({ error: 'This account is turned off. Contact us for help.' });
      setUserSession(req, res, u.id);
      res.json({ ok: true, isNew: Date.now() - new Date(u.createdAt).getTime() < 60e3 });
    } catch (e) {
      res.status(e.status || 401).json({ error: e.status ? e.message : "We couldn't sign you in. Please try again." });
    }
  });

  // who am I + plan + usage (used by the dashboard)
  app.get('/api/me', (req, res) => {
    if (!req.ws) return res.status(401).json({ error: 'Please log in' });
    const engine = require('./engine');
    const s = store.settings(), plan = engine.planOf();
    const u = req.uid ? store.users.get(req.uid) : null;
    res.json({
      owner: req.ws === 'main',
      user: u ? { name: u.name, email: u.email, phone: u.phone, picture: u.picture } : { name: 'Owner' },
      plan: { id: engine.planId(s), name: plan.name, until: s.planUntil || null, liveFlows: plan.liveFlows === Infinity ? null : plan.liveFlows, dmsPerMonth: plan.dmsPerMonth === Infinity ? null : plan.dmsPerMonth },
      usage: { dmsThisMonth: engine.dmsThisMonth(), liveFlows: store.flows.all().filter(f => f.enabled).length },
    });
  });
}

// signed-cookie user → workspace (used by the session middleware in server.js)
function userWs(req) {
  const uid = req.signedCookies && req.signedCookies.fdu;
  if (!uid) return null;
  const u = store.users.get(uid);
  return u && !u.disabled ? { ws: u.ws, uid } : null;
}

module.exports = { mount, userWs, firebaseReady, FIREBASE, ownerEmails };
