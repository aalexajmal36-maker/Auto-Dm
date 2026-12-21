// Paid plans with Razorpay Subscriptions (monthly auto-renew by UPI Autopay or card),
// plus the owner's admin page: every customer, their plan, usage, and manual plan changes.
//
// Render environment:
//   RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET   API keys (Razorpay Dashboard → Account & Settings → API keys)
//   RAZORPAY_WEBHOOK_SECRET                the secret you type when adding the webhook in Razorpay
//   RAZORPAY_PLAN_PRO, RAZORPAY_PLAN_BUSINESS   optional: existing plan ids (otherwise created automatically)
const crypto = require('crypto');
const store = require('./store');

const PRICES = {
  pro: { amount: 9900, label: '₹99', name: 'AutoDM Pro – Pro plan', desc: 'Unlimited automations, 10,000 DMs a month' },
  business: { amount: 49900, label: '₹499', name: 'AutoDM Pro – Business plan', desc: 'Unlimited automations, 50,000 DMs a month' },
};
const KEY = () => process.env.RAZORPAY_KEY_ID || '';
const SECRET = () => process.env.RAZORPAY_KEY_SECRET || '';
const ready = () => Boolean(KEY() && SECRET());
const FAKE = () => String(process.env.DRY_RUN).toLowerCase() === 'true' && KEY().startsWith('rzp_test_dry');
const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');
const safeEq = (a, b) => { a = Buffer.from(String(a || '')); b = Buffer.from(String(b || '')); return a.length === b.length && crypto.timingSafeEqual(a, b); };
const engine = () => require('./engine');

async function rzp(method, path, body) {
  if (FAKE()) {
    if (path === '/plans') return { id: 'plan_' + crypto.randomBytes(5).toString('hex') };
    if (path === '/subscriptions') return { id: 'sub_' + crypto.randomBytes(6).toString('hex'), status: 'created', short_url: 'https://rzp.io/i/test' };
    if (path.endsWith('/cancel')) return { id: path.split('/')[2], status: body && body.cancel_at_cycle_end ? 'active' : 'cancelled' };
    return {};
  }
  const r = await fetch('https://api.razorpay.com/v1' + path, {
    method,
    headers: { 'content-type': 'application/json', authorization: 'Basic ' + Buffer.from(KEY() + ':' + SECRET()).toString('base64') },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.description) || `Razorpay error ${r.status}`);
  return j;
}

// Razorpay plan for Pro / Business: env id, or created once and remembered (per API key, so test and live keys don't mix)
async function planIdFor(plan) {
  const env = process.env['RAZORPAY_PLAN_' + plan.toUpperCase()];
  if (env) return env;
  const m = store.ensureSettings('main'), key = plan + ':' + KEY();
  m.rzpPlans = m.rzpPlans || {};
  if (m.rzpPlans[key]) return m.rzpPlans[key];
  const p = PRICES[plan];
  const j = await rzp('POST', '/plans', { period: 'monthly', interval: 1, item: { name: p.name, amount: p.amount, currency: 'INR', description: p.desc } });
  m.rzpPlans[key] = j.id; store.settingsCol.save(m);
  return j.id;
}

// Turn a paid plan on (or extend it) after Razorpay confirms a payment
function activate(s, plan, subId, endMs) {
  const prev = s.billing || {};
  const old = prev.subId && prev.subId !== subId && prev.status === 'active' ? prev.subId : null;
  s.plan = plan;
  s.planUntil = new Date(endMs).toISOString();
  s.billing = { ...prev, subId, plan, status: 'active', currentEnd: s.planUntil, pending: null, updatedAt: new Date().toISOString() };
  store.settingsCol.save(s);
  if (!prev.subId || prev.subId !== subId || prev.status !== 'active') store.log('system', `${PRICES[plan] ? plan[0].toUpperCase() + plan.slice(1) : plan} plan is active. Thank you! 🎉`);
  // switching plan: stop the old subscription so they aren't charged twice
  if (old) rzp('POST', `/subscriptions/${old}/cancel`, { cancel_at_cycle_end: 0 }).catch(e => store.log('error', 'Could not cancel old subscription: ' + e.message));
}

function billingView(s) {
  const b = s.billing || {};
  return {
    ready: ready(), key: KEY(),
    plan: engine().planId(s), planUntil: s.planUntil || null,
    status: b.status || null, subPlan: b.plan || null, cancelAtEnd: Boolean(b.cancelAtEnd),
    prices: { pro: PRICES.pro.label, business: PRICES.business.label },
  };
}

function mount(app, { auth }) {
  const ownerOnly = (req, res, next) => req.ws === 'main' ? next() : res.status(403).json({ error: 'Owner only' });

  app.get('/api/billing', auth, (req, res) => res.json(billingView(store.settings())));

  // Start a subscription; the browser then opens Razorpay Checkout with the returned id
  app.post('/api/billing/subscribe', auth, async (req, res) => {
    const plan = String((req.body || {}).plan || '');
    if (!PRICES[plan]) return res.status(400).json({ error: 'Pick Pro or Business.' });
    if (req.ws === 'main') return res.status(400).json({ error: "The owner account doesn't need a plan." });
    if (!ready()) return res.status(503).json({ error: 'Online payments are being set up. Please try again soon.' });
    const s = store.settings(), b = s.billing || {};
    if (b.status === 'active' && b.plan === plan && !b.cancelAtEnd && engine().planId(s) === plan) return res.status(400).json({ error: `You're already on ${plan === 'pro' ? 'Pro' : 'Business'}.` });
    try {
      const sub = await rzp('POST', '/subscriptions', { plan_id: await planIdFor(plan), total_count: 120, quantity: 1, customer_notify: 1, notes: { ws: store.currentWs(), plan } });
      s.billing = { ...b, pending: { subId: sub.id, plan, at: new Date().toISOString() } };
      store.settingsCol.save(s);
      const u = req.uid ? store.users.get(req.uid) : null;
      res.json({ key: KEY(), subscriptionId: sub.id, plan, label: PRICES[plan].label, prefill: u ? { name: u.name || '', email: u.email || '', contact: u.phone || '' } : {} });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // Checkout finished: check Razorpay's signature, then turn the plan on straight away
  app.post('/api/billing/verify', auth, (req, res) => {
    const b = req.body || {}, s = store.settings(), pend = (s.billing || {}).pending;
    if (!pend || pend.subId !== b.razorpay_subscription_id) return res.status(400).json({ error: 'Payment not recognised. If money was taken, it will be activated automatically within minutes.' });
    if (!safeEq(hmac(SECRET(), `${b.razorpay_payment_id}|${b.razorpay_subscription_id}`), b.razorpay_signature)) return res.status(400).json({ error: "We couldn't confirm the payment. Contact us and we'll fix it." });
    activate(s, pend.plan, pend.subId, Date.now() + 31 * 864e5); // the webhook later sets the exact renewal date
    res.json({ ok: true, ...billingView(s) });
  });

  // Cancel: keeps the plan until the end of the paid month
  app.post('/api/billing/cancel', auth, async (req, res) => {
    const s = store.settings(), b = s.billing || {};
    if (!b.subId || b.status !== 'active') return res.status(400).json({ error: 'No active subscription.' });
    try {
      await rzp('POST', `/subscriptions/${b.subId}/cancel`, { cancel_at_cycle_end: 1 });
      s.billing = { ...b, cancelAtEnd: true }; store.settingsCol.save(s);
      store.log('system', `Subscription cancelled. ${b.plan === 'business' ? 'Business' : 'Pro'} stays on until ${new Date(s.planUntil).toDateString()}.`);
      res.json({ ok: true, ...billingView(s) });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // Razorpay webhook: renewals, failed payments, cancellations
  app.post('/webhook/razorpay', (req, res) => {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET || '';
    if (!secret || !safeEq(hmac(secret, req.rawBody || ''), req.get('x-razorpay-signature'))) return res.sendStatus(400);
    const ev = req.body || {}, sub = ev.payload && ev.payload.subscription && ev.payload.subscription.entity;
    res.sendStatus(200);
    if (!sub || !sub.notes || !sub.notes.ws) return;
    if (!store.once('rzp:' + (req.get('x-razorpay-event-id') || `${ev.event}:${sub.id}:${sub.paid_count}:${sub.status}`))) return;
    store.runAs(String(sub.notes.ws), () => {
      const s = store.settings(), b = s.billing || {};
      const mine = sub.id === b.subId || (b.pending && sub.id === b.pending.subId);
      if (!mine) return;
      const plan = sub.notes.plan || b.plan, end = sub.current_end ? sub.current_end * 1000 : Date.now() + 31 * 864e5;
      if (ev.event === 'subscription.activated' || ev.event === 'subscription.charged' || ev.event === 'subscription.resumed') activate(s, plan, sub.id, end);
      else if (sub.id === b.subId) {
        if (ev.event === 'subscription.pending') { s.billing = { ...b, status: 'pending' }; store.log('error', 'Your plan payment failed. Razorpay will retry; check your UPI app or card.'); }
        if (ev.event === 'subscription.halted') { s.billing = { ...b, status: 'halted' }; s.planUntil = new Date(Math.min(Date.parse(s.planUntil || 0) || Date.now(), Date.now())).toISOString(); store.log('error', 'Payments failed, so your plan will move to Free in 3 days. Upgrade again in Settings to keep it.'); }
        if (ev.event === 'subscription.cancelled' || ev.event === 'subscription.completed') { s.billing = { ...b, status: 'cancelled' }; store.log('system', 'Subscription ended. Your plan moves to Free after the paid period.'); }
        store.settingsCol.save(s);
      }
    });
  });

  // ---------- Owner admin ----------
  app.get('/api/admin/customers', auth, ownerOnly, (_req, res) => {
    const E = engine();
    const rows = store.users.all().filter(u => u.ws !== 'main').map(u => store.runAs(u.ws, () => {
      const s = store.ensureSettings(u.ws), b = s.billing || {};
      return {
        uid: u.id, ws: u.ws, name: u.name || '', email: u.email || '', phone: u.phone || '', createdAt: u.createdAt, lastLogin: u.lastLogin, disabled: Boolean(u.disabled),
        plan: E.planId(s), setPlan: s.plan || 'free', planUntil: s.planUntil || null, billing: b.status ? { status: b.status, plan: b.plan, cancelAtEnd: Boolean(b.cancelAtEnd) } : null,
        instagram: (s.ig || {}).username || '', facebook: (s.fb || {}).name || '', whatsapp: (s.wa || {}).number || '',
        dmsThisMonth: E.dmsThisMonth(), liveFlows: store.flows.all().filter(f => f.enabled).length,
      };
    })).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const price = { pro: 99, business: 499 };
    res.json({
      customers: rows,
      totals: { customers: rows.length, paid: rows.filter(r => price[r.plan]).length, mrr: rows.reduce((n, r) => n + (price[r.plan] && (!r.billing || r.billing.status === 'active') ? price[r.plan] : 0), 0) },
      ownerEmails: store.ensureSettings('main').ownerEmails || '', ownerEmailsFromEnv: Boolean(process.env.OWNER_EMAILS || process.env.OWNER_EMAIL),
      razorpay: { ready: ready(), webhook: Boolean(process.env.RAZORPAY_WEBHOOK_SECRET) },
    });
  });

  // Manual change: plan (free/pro/business), paid until (date, or empty for no end), turn account off/on
  app.post('/api/admin/customers/:uid', auth, ownerOnly, (req, res) => {
    const u = store.users.get(req.params.uid), b = req.body || {};
    if (!u || u.ws === 'main') return res.status(404).json({ error: 'Customer not found' });
    if (b.plan !== undefined && !['free', 'pro', 'business'].includes(b.plan)) return res.status(400).json({ error: 'Plan must be free, pro or business' });
    if (b.disabled !== undefined) { u.disabled = Boolean(b.disabled); store.users.save(u); }
    store.runAs(u.ws, () => {
      const s = store.ensureSettings(u.ws);
      if (b.disabled !== undefined) s.disabled = Boolean(b.disabled);
      if (b.plan !== undefined) s.plan = b.plan;
      if (b.planUntil !== undefined) s.planUntil = b.planUntil ? new Date(b.planUntil + (String(b.planUntil).length === 10 ? 'T23:59:59+05:30' : '')).toISOString() : null;
      store.settingsCol.save(s);
      if (b.plan) store.log('system', `Your plan was changed to ${b.plan[0].toUpperCase() + b.plan.slice(1)}.`);
    });
    res.json({ ok: true });
  });

  app.post('/api/admin/owner-emails', auth, ownerOnly, (req, res) => {
    const m = store.ensureSettings('main');
    m.ownerEmails = String((req.body || {}).emails || '').toLowerCase().split(/[\s,]+/).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).join(', ');
    store.settingsCol.save(m);
    res.json({ ok: true, ownerEmails: m.ownerEmails });
  });
}

module.exports = { mount, ready, PRICES };
