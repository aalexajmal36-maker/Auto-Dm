// Public website: landing page, waitlist, and legal/contact pages (Razorpay needs Terms, Refunds, Privacy, Contact).
const path = require('path');
const store = require('./store');

const PUB = path.join(__dirname, 'public');
const UPDATED = '20 December 2026';
const OPERATOR = 'AutoDM Pro is operated by Ajmal Hasnain, Gurugram, Haryana, India';

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function sitePage(title, body, { description = '' } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} | AutoDM Pro: Instagram auto DM tool</title>${description ? `<meta name="description" content="${esc(description)}">` : ''}
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/site.css">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='9' fill='%23F0287A'/%3E%3Crect x='9' y='11' width='14' height='3' rx='1.5' fill='white'/%3E%3Crect x='9' y='17' width='14' height='3' rx='1.5' fill='white'/%3E%3C/svg%3E">
</head><body>
<header class="page-head"><div class="wrap"><nav class="nav" aria-label="Main">
<a class="logo" href="/" aria-label="AutoDM Pro home"><span class="logo-mark" aria-hidden="true"></span>AutoDM<span class="logo-pro">Pro</span></a>
<div class="nav-links"><a href="/#features">Features</a><a href="/#examples">Examples</a><a href="/#pricing">Pricing</a><a href="/#faq">FAQ</a></div>
<div class="nav-right"><a class="nav-login" href="/login" data-login>Log in</a><a class="btn btn-sm" href="/login" data-login="Create your free account">Get started</a></div>
</nav></div></header>
<main class="wrap"><article class="doc"><h1>${esc(title)}</h1>${body}</article></main>
<footer><div class="wrap">
<div class="foot-grid">
<div><a class="logo" href="/" aria-label="AutoDM Pro home"><span class="logo-mark" aria-hidden="true"></span>AutoDM<span class="logo-pro">Pro</span></a><p>Instagram comment-to-DM automation for creators and small businesses.</p></div>
<div><h4>Product</h4><a href="/#features">Features</a><a href="/#examples">Examples</a><a href="/#pricing">Pricing</a><a href="/login" data-login>Log in</a></div>
<div><h4>Help</h4><a href="/#faq">FAQ</a><a href="/contact">Contact</a><a href="/data-deletion">Data deletion</a></div>
<div><h4>Legal</h4><a href="/privacy">Privacy policy</a><a href="/terms">Terms of service</a><a href="/refunds">Refund policy</a></div>
</div>
<div class="foot-bottom"><span>© ${new Date().getFullYear()} AutoDM Pro</span><span>Made in India</span></div>
</div></footer><script src="/auth.js" defer></script></body></html>`;
}

const updated = `<p class="updated">Last updated ${UPDATED}</p>`;

const PAGES = {
  privacy: ['Privacy policy', `${updated}
<p>This policy explains what AutoDM Pro collects and why. ${OPERATOR}. If anything here is unclear, write to us from the <a href="/contact">contact page</a>.</p>
<h2>If you use AutoDM Pro (our customers)</h2>
<p>When you join the waitlist or create an account, we collect your email, your Instagram handle, and the plan you choose. When you connect Instagram, we store the access Instagram gives us so AutoDM Pro can read comments and send DMs for your account, along with the automations you create.</p>
<p>Payments are handled by Razorpay. We never see or store your full card or bank details; Razorpay shares only the payment status and the last digits we need for receipts.</p>
<h2>If you message an account that uses AutoDM Pro</h2>
<p>When you comment on or message an Instagram account that uses AutoDM Pro, we process your Instagram username, your comments and messages, and anything you choose to share (like your email) so that account can reply to you. We do this on behalf of that account.</p>
<h2>What we don't do</h2>
<p>We never sell personal data. We don't use your messages to advertise to you, and we only share data with the services that run AutoDM Pro (hosting, database, Razorpay and Instagram itself).</p>
<h2>How long we keep it</h2>
<p>We keep data while your account is active. When you delete your account or disconnect Instagram, we delete your data within 30 days, unless the law requires us to keep billing records.</p>
<h2>Deleting your data</h2>
<p>You can ask us to delete your data at any time. See the <a href="/data-deletion">data deletion page</a>.</p>`],

  terms: ['Terms of service', `${updated}
<p>These terms apply when you use AutoDM Pro. ${OPERATOR}. By creating an account or joining the waitlist, you agree to them.</p>
<h2>What AutoDM Pro does</h2>
<p>AutoDM Pro sends automatic replies and direct messages from your Instagram professional account, using Instagram's official API, based on the automations you set up.</p>
<h2>Your account and content</h2>
<p>You're responsible for the automations you create and the messages they send. You must follow Instagram's terms and community guidelines, and you may not use AutoDM Pro to send spam, misleading content, or anything illegal. We may pause or close accounts that do.</p>
<h2>Plans and billing</h2>
<p>Paid plans are billed monthly in Indian rupees through Razorpay and renew automatically until you cancel. You can cancel anytime from your account; your plan stays active until the end of the period you've paid for. Each plan has the limits shown on our pricing page. If we change prices, we'll tell you by email at least 14 days before the change applies to you.</p>
<h2>Availability</h2>
<p>We work hard to keep AutoDM Pro running, but it depends on Instagram's API, which Instagram can change or limit at any time. We can't guarantee the service will be uninterrupted or that every message will be delivered.</p>
<h2>Liability</h2>
<p>To the extent the law allows, AutoDM Pro isn't liable for indirect losses, such as lost sales or followers. Our total liability for any claim is limited to the amount you paid us in the 3 months before it.</p>
<h2>Ending your account</h2>
<p>You can stop using AutoDM Pro and delete your account at any time. We may end the service with 30 days' notice, and immediately if these terms are seriously broken.</p>
<h2>Changes and law</h2>
<p>We may update these terms and will email you about important changes. These terms are governed by the laws of India, and the courts of Gurugram, Haryana have jurisdiction.</p>`],

  refunds: ['Refund and cancellation policy', `${updated}
<p>${OPERATOR}. Payments are processed by Razorpay.</p>
<h2>Cancelling</h2>
<p>You can cancel your subscription anytime from your account. Cancelling stops the next renewal; your plan stays active until the end of the period you've already paid for.</p>
<h2>Refunds</h2>
<p>If you're not happy with your first payment for a paid plan, ask for a refund within 7 days of that payment and we'll refund it in full. After that, payments aren't refundable, including for unused parts of a month.</p>
<p>If you were charged twice or charged by mistake, we'll refund the extra charge in full, whenever you tell us.</p>
<h2>How refunds are paid</h2>
<p>Approved refunds go back to the original payment method through Razorpay within 5–7 business days. Your bank may take a few extra days to show it.</p>
<h2>How to ask</h2>
<p>Send us a message from the <a href="/contact">contact page</a> with the email on your account and the payment date.</p>`],

  'data-deletion': ['Data deletion', `${updated}
<h2>If you messaged an account that uses AutoDM Pro</h2>
<p>Send a DM to that Instagram account saying <b>delete my data</b>. We'll remove your contact record, messages and any details you shared within 7 days and confirm by DM.</p>
<h2>If you're a AutoDM Pro customer</h2>
<p>Delete your account from Settings, or ask us from the <a href="/contact">contact page</a>. We'll delete your data within 30 days, except billing records the law requires us to keep.</p>`],

  contact: ['Contact us', `<p class="updated">Questions about AutoDM Pro, billing or your data? Send us a message and we'll reply by email within 2 working days.</p>
<p>${OPERATOR}.</p>
<form id="contact" novalidate>
<label>Your email<input class="field" type="email" name="email" autocomplete="email" required></label>
<label>Message<textarea class="field" name="message" maxlength="3000" required></textarea></label>
<input class="hp" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
<button class="btn btn-black" type="submit">Send message</button>
<p class="form-note" role="status"></p>
</form>
<script>
const f = document.getElementById('contact'), n = f.querySelector('.form-note');
f.addEventListener('submit', async e => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(f)); d.kind = 'contact';
  if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$/.test(d.email || '')) { n.textContent = 'Enter an email like name@gmail.com.'; f.email.focus(); return; }
  if (!String(d.message || '').trim()) { n.textContent = 'Write a message first.'; f.message.focus(); return; }
  const b = f.querySelector('button'); b.disabled = true;
  try {
    const r = await fetch('/api/waitlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Something went wrong. Try again in a minute.');
    n.textContent = 'Message sent. We\\'ll reply by email.'; f.reset();
  } catch (err) { n.textContent = err.message; }
  b.disabled = false;
});
</script>`],
};

// simple per-IP limit for the public form
const hits = new Map();
function limited(ip) {
  const now = Date.now(), h = (hits.get(ip) || []).filter(t => now - t < 3600e3);
  h.push(now); hits.set(ip, h);
  if (hits.size > 5000) hits.clear();
  return h.length > 12;
}

function mount(app, { loggedIn, auth }) {
  app.get('/', (req, res) => res.sendFile(path.join(PUB, loggedIn(req) ? 'index.html' : 'landing.html')));
  app.get('/app', (_req, res) => res.sendFile(path.join(PUB, 'index.html')));
  for (const [slug, [title, body]] of Object.entries(PAGES)) app.get('/' + slug, (_req, res) => res.send(sitePage(title, body)));

  app.post('/api/waitlist', (req, res) => {
    const b = req.body || {};
    if (b.website) return res.json({ ok: true }); // bot filled the hidden field
    if (limited(req.ip)) return res.status(429).json({ error: 'Too many tries. Please try again in an hour.' });
    const email = String(b.email || '').trim().toLowerCase().slice(0, 200);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return res.status(400).json({ error: 'Enter an email like name@gmail.com.' });
    const kind = b.kind === 'contact' ? 'contact' : 'waitlist';
    const clean = (v, n) => String(v || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
    if (kind === 'contact') {
      const message = clean(b.message, 3000);
      if (!message) return res.status(400).json({ error: 'Write a message first.' });
      store.waitlist.save({ id: store.newId(), kind, email, message, at: new Date().toISOString() });
      store.log('system', `New contact message from ${email}`);
      return res.json({ ok: true });
    }
    const existing = store.waitlist.all().find(w => w.kind !== 'contact' && w.email === email);
    if (existing) return res.json({ ok: true, already: true });
    const plan = ['Free', 'Pro', 'Business', 'Not sure yet'].includes(b.plan) ? b.plan : '';
    const instagram = clean(b.instagram, 40).replace(/^@?/, '@').replace(/^@$/, '');
    store.waitlist.save({ id: store.newId(), kind, email, instagram, plan, at: new Date().toISOString() });
    store.log('system', `New waitlist signup: ${email}${plan ? ' (' + plan + ')' : ''}`);
    res.json({ ok: true });
  });
  const ownerOnly = (req, res, next) => req.ws === 'main' ? next() : res.status(403).json({ error: 'Only the owner can see this' });
  app.get('/api/waitlist', auth, ownerOnly, (_req, res) => res.json(store.waitlist.all().sort((a, b) => b.at.localeCompare(a.at))));
  app.get('/api/waitlist.csv', auth, ownerOnly, (_req, res) => {
    const q = v => `"${String(v || '').replace(/"/g, '""')}"`;
    const rows = store.waitlist.all().sort((a, b) => a.at.localeCompare(b.at))
      .map(w => [w.at, w.kind, w.email, w.instagram, w.plan, w.message].map(q).join(','));
    res.type('text/csv').attachment('flowdm-waitlist.csv').send(['date,type,email,instagram,plan,message', ...rows].join('\n'));
  });
}

module.exports = { mount };
