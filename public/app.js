// AutoDM Pro web app
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };

window.api = window.api || (async function (method, url, body) {
  const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401 && !url.startsWith('/api/auth')) { App.auth(); throw new Error('Please log in'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Something went wrong');
  return j;
});

function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 2600); }
function ago(iso) {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 60) return 'now'; if (s < 3600) return Math.floor(s / 60) + 'm'; if (s < 86400) return Math.floor(s / 3600) + 'h';
  if (s < 7 * 86400) return Math.floor(s / 86400) + 'd';
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
const initials = c => esc((c.name || c.username || '?').replace('@', '').slice(0, 1).toUpperCase());
const avatar = (c, size = 36) => c.pic ? `<img class="av" src="${esc(c.pic)}" style="width:${size}px;height:${size}px" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'av',textContent:'${initials(c)}'}))">` : `<div class="av" style="width:${size}px;height:${size}px">${initials(c)}</div>`;
const cname = c => c.username ? '@' + c.username : (c.name || (String(c.id).startsWith('fb_') ? 'Facebook user' : String(c.id).startsWith('wa_') ? '+' + String(c.id).slice(3) : 'Instagram user'));
const chtag = c => String(c.id).startsWith('fb_') ? ' <span class="fbtag">Facebook</span>' : String(c.id).startsWith('wa_') ? ' <span class="fbtag watag">WhatsApp</span>' : '';
const TRIG = {
  comment: { e: '💬', t: 'Comment on post or reel' }, dm: { e: '✉️', t: 'DM keyword' }, story_reply: { e: '📸', t: 'Story reply' },
  story_mention: { e: '📣', t: 'Story mention' }, welcome: { e: '👋', t: 'Welcome (first DM)' }, default: { e: '🤖', t: 'Default reply' }, none: { e: '🔗', t: 'No trigger (used by buttons, broadcasts)' },
};
const DOT = { run: '#e6286f', lead: '#14935f', error: '#d93a42', skip: '#c4c4cc', system: '#b26a00', handoff: '#0f0f14', broadcast: '#6b6b76' };

// ---------- Plans & payments (Razorpay) ----------
const PLAN_INFO = {
  pro: { name: 'Pro', price: '₹99', points: ['Unlimited live automations', '10,000 DMs a month', 'Instagram, Facebook and WhatsApp'] },
  business: { name: 'Business', price: '₹499', points: ['Everything in Pro', '50,000 DMs a month', 'Priority support'] },
};
const fmtDate = d => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
function planCardHtml(me, bill, bar) {
  const b = bill || {}, cur = me.plan.id, st = b.status;
  const line = cur === 'free' ? 'Free plan. Upgrade anytime, cancel anytime.'
    : b.cancelAtEnd ? `Cancelled. ${me.plan.name} stays on until ${fmtDate(b.planUntil)}.`
    : st === 'active' ? `Renews automatically on ${fmtDate(b.planUntil)}.`
    : st === 'pending' ? 'Your last payment failed. Razorpay will retry, so check your UPI app or card.'
    : st === 'halted' ? 'Payments failed. Upgrade again below to keep your plan.'
    : b.planUntil ? `Paid until ${fmtDate(b.planUntil)}.` : `${me.plan.name} plan.`;
  const opt = k => {
    const p = PLAN_INFO[k], isCur = cur === k && st !== 'halted';
    return `<div class="planopt ${isCur ? 'cur' : ''}"><div class="row"><b class="grow">${p.name}</b>${isCur ? '<span class="chip ok">Current</span>' : ''}</div>
      <div class="pp"><span>${p.price}</span>/month</div><ul>${p.points.map(x => `<li>${x}</li>`).join('')}</ul>
      ${isCur ? (st === 'active' && !b.cancelAtEnd ? '<button class="btn sm" id="billcancel">Cancel subscription</button>' : '') : `<button class="btn ${k === 'pro' ? 'pink' : 'primary'}" data-upgrade="${k}">${cur === 'free' ? 'Upgrade to ' + p.name : 'Switch to ' + p.name}</button>`}</div>`;
  };
  return `<div class="card sect"><div class="hd"><h3>Your plan: ${esc(me.plan.name)}</h3><div class="small muted">${esc(line)}</div></div><div class="bd">
      <div class="row" style="gap:24px;align-items:flex-start;flex-wrap:wrap;margin-top:4px">
        <div class="grow" style="min-width:200px"><div class="small muted">DMs this month</div><b>${me.usage.dmsThisMonth.toLocaleString('en-IN')}${me.plan.dmsPerMonth ? ' / ' + me.plan.dmsPerMonth.toLocaleString('en-IN') : ''}</b>${bar(me.usage.dmsThisMonth, me.plan.dmsPerMonth)}</div>
        <div class="grow" style="min-width:200px"><div class="small muted">Live automations</div><b>${me.usage.liveFlows}${me.plan.liveFlows ? ' / ' + me.plan.liveFlows : ''}</b>${bar(me.usage.liveFlows, me.plan.liveFlows)}</div>
      </div>
      <div class="planopts">${opt('pro')}${opt('business')}</div>
      <div class="small muted" style="margin-top:10px">${b.ready ? 'Pay by UPI Autopay, card or netbanking through Razorpay. Renews monthly, cancel anytime.' : 'Online payments open very soon.'}</div>
    </div></div>`;
}
function loadScript(src) {
  return new Promise((ok, bad) => { if ([...document.scripts].some(x => x.src === src)) return ok(); const t = document.createElement('script'); t.src = src; t.onload = ok; t.onerror = () => bad(new Error("Couldn't open the payment window. Check your internet and try again.")); document.head.appendChild(t); });
}
async function checkout(plan) {
  try {
    const r = await api('POST', '/api/billing/subscribe', { plan });
    await loadScript('https://checkout.razorpay.com/v1/checkout.js');
    const name = PLAN_INFO[plan].name;
    const rz = new Razorpay({
      key: r.key, subscription_id: r.subscriptionId, name: 'AutoDM Pro', description: `${name} plan · ${r.label}/month`,
      prefill: r.prefill, theme: { color: '#E6286F' },
      handler: async pay => {
        try { await api('POST', '/api/billing/verify', pay); toast(`Payment done. Welcome to ${name}! 🎉`); App.state.me = await api('GET', '/api/me').catch(() => App.state.me); Pages.settings($('#main')); }
        catch (e) { toast(e.message); }
      },
    });
    rz.on('payment.failed', x => toast((x.error && x.error.description) || 'Payment failed. Try another method.'));
    rz.open();
  } catch (e) { toast(e.message); }
}

// Ref link + QR code for one automation, per connected channel
async function shareLinks(f) {
  const r = await api('GET', `/api/flows/${f.id}/links`);
  if (!r.links.length) return modal('Share link', '<p class="muted">Connect Instagram, a Facebook Page or WhatsApp in Settings first.</p><br><a class="btn primary" href="#/settings" data-x>Open Settings</a>');
  const body = h(`<div><p class="muted small" style="margin:0 0 14px">Anyone who opens this link or scans the QR code starts a chat with you, and <b>${esc(f.name)}</b> runs straight away${f.enabled ? '' : ' <span style="color:var(--err)">(turn the automation on first)</span>'}. Put it in your bio, YouTube descriptions, stories or posters.</p>
    ${r.links.length > 1 ? `<div class="seg" id="shch" style="margin-bottom:14px">${r.links.map((l, i) => `<button data-i="${i}" class="${i ? '' : 'on'}">${l.label}</button>`).join('')}</div>` : ''}
    <div id="shbox"></div><p class="small muted" style="margin:14px 0 0">${r.stats.opens} link opens · ${r.stats.starts} chats started from links</p></div>`);
  const show = i => {
    const l = r.links[i];
    $('#shbox', body).innerHTML = `<div class="copy"><code>${esc(l.url)}</code><button class="btn sm" id="shcp">Copy</button></div>
      <div style="display:flex;gap:16px;align-items:center;margin-top:14px;flex-wrap:wrap"><img src="${esc(l.qr)}" alt="QR code" style="width:150px;height:150px;border:1px solid var(--line);border-radius:12px;padding:6px;background:#fff">
      <div><a class="btn primary" href="${esc(l.qr)}&download=1" download>Download QR code</a><div class="small muted" style="margin-top:8px;max-width:220px">SVG file, sharp at any size, ready for posters and slides.</div></div></div>`;
    $('#shcp', body).onclick = () => { navigator.clipboard.writeText(l.url); toast('Link copied'); };
    $$('#shch button', body).forEach(b => b.classList.toggle('on', +b.dataset.i === i));
  };
  modal('Share link and QR code', body);
  $$('#shch button', body).forEach(b => b.onclick = () => show(+b.dataset.i));
  show(0);
}

addEventListener('hashchange', () => $$('.modal').forEach(m => m.remove()));
addEventListener('keydown', e => { if (e.key === 'Escape') { const m = $$('.modal').pop(); if (m) m.remove(); } });
function modal(title, body, { wide, footer } = {}) {
  const m = h(`<div class="modal"><div class="box ${wide ? 'wide' : ''}"><div class="mh"><h2>${title}</h2><button class="btn icon" data-x>✕</button></div><div class="mb"></div>${footer ? '<div class="mf"></div>' : ''}</div></div>`);
  if (typeof body === 'string') $('.mb', m).innerHTML = body; else $('.mb', m).append(body);
  if (footer) { if (typeof footer === 'string') $('.mf', m).innerHTML = footer; else $('.mf', m).append(footer); }
  const close = () => m.remove();
  m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-x]')) close(); });
  document.body.append(m);
  m.close = close;
  return m;
}
function confirmBox(text, yes = 'Delete') {
  return new Promise(res => {
    const m = modal('Are you sure?', `<p style="margin:14px 0 0">${text}</p>`, { footer: `<button class="btn" data-x>Cancel</button><button class="btn primary" data-ok>${yes}</button>` });
    $('[data-ok]', m).onclick = () => { m.close(); res(true); };
    m.addEventListener('click', e => { if (e.target.closest('[data-x]') || e.target === m) res(false); });
  });
}
function tagInput(values, suggestions, onChange) {
  const wrap = h(`<div><div class="row" style="flex-wrap:wrap;gap:6px" data-chips></div><div class="row" style="margin-top:8px"><input class="inp" list="tagsugg" placeholder="Add tag…"><button class="btn sm" type="button">Add</button></div><datalist id="tagsugg">${(suggestions || []).map(s => `<option value="${esc(s)}">`).join('')}</datalist></div>`);
  let vals = [...values];
  const draw = () => {
    $('[data-chips]', wrap).innerHTML = vals.map((v, i) => `<span class="chip brand">${esc(v)}<span class="x" data-i="${i}">✕</span></span>`).join('') || '<span class="muted small">No tags</span>';
  };
  wrap.addEventListener('click', e => { const x = e.target.closest('.x'); if (x) { vals.splice(+x.dataset.i, 1); draw(); onChange(vals); } });
  const add = () => { const inp = $('input', wrap); const v = inp.value.trim(); if (v && !vals.includes(v)) { vals.push(v); draw(); onChange(vals); } inp.value = ''; };
  $('button', wrap).onclick = add;
  $('input', wrap).onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
  draw();
  return wrap;
}

const ICON = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const IC = {
  home: ICON('M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z'),
  auto: ICON('M13 2 4 14h7l-1 8 9-12h-7z'),
  chat: ICON('M21 12a8.5 8.5 0 0 1-12.4 7.6L3 21l1.4-5.2A8.5 8.5 0 1 1 21 12z'),
  users: ICON('M16 20v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 20v-1a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8'),
  cast: ICON('M3 11v2a1 1 0 0 0 1 1h3l5 4V6L7 10H4a1 1 0 0 0-1 1zM16 8.5a5 5 0 0 1 0 7M19 5.5a9 9 0 0 1 0 13'),
  gear: ICON('M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6'),
  out: ICON('M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9'),
  shield: ICON('M12 3l8 3v6c0 4.6-3.4 8.3-8 9-4.6-.7-8-4.4-8-9V6zM9 12l2 2 4-4'),
};
const NAV = [
  ['dashboard', IC.home, 'Home'], ['automations', IC.auto, 'Automations'], ['chat', IC.chat, 'Live Chat'],
  ['contacts', IC.users, 'Contacts'], ['broadcasts', IC.cast, 'Broadcasting'], ['settings', IC.gear, 'Settings'],
];

const App = {
  state: { settings: null, unread: 0 },
  async boot() {
    try {
      const s = await api('GET', '/api/auth/status');
      if (!s.loggedIn) {
        // customers log in with Google or mobile on /login; the owner's password login stays at /app?owner
        if (s.needsSetup || /[?&]owner\b/.test(location.search)) return App.auth(s.needsSetup);
        return location.replace('/login');
      }
      App.start();
    } catch (e) { App.auth(); }
  },
  auth(setup) {
    $('#shell').classList.add('hidden'); $('#builder').classList.add('hidden');
    const a = $('#auth'); a.classList.remove('hidden');
    a.innerHTML = `<div class="card">
      <div class="brand" style="padding:0 0 18px"><div class="mark">⚡</div>AutoDM Pro</div>
      <h2 style="margin:0 0 6px;font-size:20px">${setup ? 'Create your password' : 'Welcome back'}</h2>
      <p class="muted" style="margin:0 0 8px">${setup ? 'Set a password to protect your dashboard. You\'ll use it to log in from any browser.' : 'Log in to manage your Instagram automations.'}</p>
      <label class="f">Password</label><input type="password" class="inp" id="pw" autocomplete="${setup ? 'new-password' : 'current-password'}">
      <button class="btn grad" style="width:100%;justify-content:center;margin-top:16px;padding:11px" id="go">${setup ? 'Create & continue' : 'Log in'}</button>
      <p id="aerr" style="color:var(--err);font-size:13px;min-height:18px"></p></div>`;
    const go = async () => {
      try { await api('POST', setup ? '/api/auth/setup' : '/api/auth/login', { password: $('#pw').value }); a.classList.add('hidden'); App.start(); }
      catch (e) { $('#aerr').textContent = e.message; }
    };
    $('#go').onclick = go; $('#pw').onkeydown = e => { if (e.key === 'Enter') go(); }; $('#pw').focus();
  },
  async start() {
    $('#auth').classList.add('hidden'); $('#shell').classList.remove('hidden');
    try { App.state.settings = await api('GET', '/api/settings'); } catch (e) { }
    try { App.state.me = await api('GET', '/api/me'); } catch (e) { App.state.me = null; }
    App.drawNav();
    window.onhashchange = () => App.route();
    App.route();
    clearInterval(App._poll);
    App._poll = setInterval(App.pollUnread, 15000); App.pollUnread();
  },
  drawNav() {
    const cur = (location.hash.slice(2).split(/[/?]/)[0]) || 'dashboard';
    const nav = (App.state.me || {}).owner ? [...NAV.slice(0, 5), ['admin', IC.shield, 'Customers'], NAV[5]] : NAV;
    const items = nav.map(([k, ic, t]) => `<a href="#/${k}" class="${cur === k ? 'on' : ''}">${ic}${t}${k === 'chat' && App.state.unread ? `<span class="badge">${App.state.unread}</span>` : ''}</a>`).join('');
    $('#nav').innerHTML = items;
    const cc = (App.state.settings || {}).connection || {};
    $('#mtop').innerHTML = `<a class="brand" href="#/dashboard"><div class="mark">A</div>AutoDM <span class="pro">Pro</span></a><a class="mtacct" href="#/settings">${cc.connected ? (cc.pic ? `<img src="${esc(cc.pic)}">` : '<div class="av">IG</div>') + `<span>@${esc(cc.username || '')}</span>` : '<span>Connect Instagram</span>'}</a><button class="mtout" onclick="App.logout()" aria-label="Log out">${IC.out}</button>`;
    $('#bottomnav').innerHTML = NAV.filter(n => n[0] !== 'broadcasts').map(([k, ic, t]) => `<a href="#/${k}" class="${cur === k ? 'on' : ''}">${ic}${t.replace('Live ', '')}${k === 'chat' && App.state.unread ? `<span class="badge">${App.state.unread}</span>` : ''}</a>`).join('');
    const c = (App.state.settings || {}).connection || {};
    $('#acct').outerHTML = c.connected
      ? `<a id="acct" class="acct" href="#/settings">${c.pic ? `<img src="${esc(c.pic)}">` : '<div class="av">IG</div>'}<div class="grow"><b>@${esc(c.username || 'connected')}</b><div class="muted"><span class="dot-ok"></span>Instagram</div></div></a>`
      : `<a id="acct" class="acct" href="#/settings"><div class="av">IG</div><div class="grow"><b>Connect Instagram</b><div class="muted"><span class="dot-off"></span>Not connected</div></div></a>`;
    const me = App.state.me || {}, u = me.usage || {}, plan = me.plan || {};
    const lim = plan.dmsPerMonth || 0, used = u.dmsThisMonth || 0;
    $('#sidefoot').innerHTML = (me.owner ? '' : `<div class="planbox"><b>${esc(plan.name || 'Free')} plan</b>${lim ? `<div class="meter"><i style="width:${Math.min(100, Math.round(used / lim * 100))}%"></i></div><span class="muted">${used.toLocaleString()} of ${lim.toLocaleString()} DMs this month</span>` : ''}</div>`)
      + `<button class="sidelink" onclick="App.logout()">${IC.out}Log out</button>`;
  },
  async pollUnread() {
    try { const r = await api('GET', '/api/contacts?filter=unread'); if (r.total !== App.state.unread) { App.state.unread = r.total; App.drawNav(); } } catch (e) { }
  },
  async logout() { await api('POST', '/api/auth/logout'); location.href = '/login'; },
  route() {
    const [path, query] = location.hash.slice(2).split('?');
    const [page, id] = (path || 'dashboard').split('/');
    const params = new URLSearchParams(query || '');
    App.drawNav();
    clearInterval(App._chatPoll);
    if (page === 'flow' && id) { $('#builder').classList.remove('hidden'); return Builder.open(id); }
    if (page === 'quick') { $('#builder').classList.add('hidden'); const m = $('#main'); m.scrollTop = 0; return Quick.open(m, id || 'new'); }
    $('#builder').classList.add('hidden');
    const main = $('#main'); main.scrollTop = 0;
    (Pages[page] || Pages.dashboard)(main, id, params);
  },
};

// ======================== PAGES ========================
const Pages = {};

// ---------- Owner: customers ----------
Pages.admin = async (el) => {
  if (!(App.state.me || {}).owner) { location.hash = '#/dashboard'; return; }
  el.innerHTML = '<div class="page"><div class="spin"></div></div>';
  const d = await api('GET', '/api/admin/customers');
  const t = d.totals;
  const tag = r => [r.instagram && '@' + esc(r.instagram), r.facebook && 'FB: ' + esc(r.facebook), r.whatsapp && 'WA: +' + esc(r.whatsapp)].filter(Boolean).join('<br>') || '<span class="muted">Not connected</span>';
  el.innerHTML = `<div class="page">
    <div class="ph"><div><h1>Customers</h1><p>Everyone who signed up, their plan and usage. Change a plan by hand after a UPI or bank payment.</p></div></div>
    ${d.razorpay.ready ? (d.razorpay.webhook ? '' : '<div class="banner warn"><div class="grow small"><b>Razorpay webhook secret missing.</b> Renewals and failed payments won\'t update plans until RAZORPAY_WEBHOOK_SECRET is set in Render.</div></div>') : '<div class="banner info"><div class="grow small"><b>Online payments are off.</b> Add your Razorpay keys in Render to turn them on. Until then, upgrade customers here after they pay you.</div></div>'}
    <div class="grid kpis"><div class="card kpi"><div class="l">Customers</div><div class="v">${t.customers}</div></div><div class="card kpi"><div class="l">Paying</div><div class="v">${t.paid}</div></div><div class="card kpi"><div class="l">Monthly revenue</div><div class="v">₹${t.mrr.toLocaleString('en-IN')}</div><div class="s muted">from active plans</div></div></div>
    <div class="card" style="margin-top:12px;overflow:auto">${d.customers.length ? `<table class="t"><tr><th>Customer</th><th>Plan</th><th>Paid until</th><th class="hide-m">Connected</th><th class="hide-m">DMs this month</th><th class="hide-m">Joined</th><th></th></tr>
      ${d.customers.map(r => `<tr data-uid="${esc(r.uid)}"><td><b style="font-weight:600">${esc(r.name || r.email || r.phone || 'Customer')}</b><div class="small muted">${esc([r.email, r.phone].filter(x => x && x !== (r.name || r.email || r.phone)).join(' · '))}</div>${r.disabled ? '<span class="chip">Turned off</span>' : ''}${r.billing ? `<div class="small muted">Razorpay: ${esc(r.billing.status)}${r.billing.cancelAtEnd ? ', cancels at end' : ''}</div>` : ''}</td>
        <td><select class="inp sm" data-f="plan">${['free', 'pro', 'business'].map(p => `<option value="${p}" ${r.setPlan === p ? 'selected' : ''}>${p[0].toUpperCase() + p.slice(1)}</option>`).join('')}</select>${r.plan !== r.setPlan ? `<div class="small" style="color:var(--err)">Expired → Free</div>` : ''}</td>
        <td><input class="inp sm" type="date" data-f="until" value="${r.planUntil ? new Date(new Date(r.planUntil).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10) : ''}"></td>
        <td class="hide-m small">${tag(r)}</td><td class="hide-m">${r.dmsThisMonth.toLocaleString('en-IN')}</td><td class="hide-m small muted">${r.createdAt ? fmtDate(r.createdAt) : ''}</td>
        <td style="white-space:nowrap"><button class="btn sm primary" data-save>Save</button> <button class="btn sm" data-off>${r.disabled ? 'Turn on' : 'Turn off'}</button></td></tr>`).join('')}</table>`
      : '<div class="empty">No customers yet. Share your website to get your first sign-ups.</div>'}</div>
    <div class="card sect" style="margin-top:12px"><div class="hd"><h3>Owner Google login</h3><div class="small muted">Google emails that open this owner dashboard instead of a new customer account.</div></div><div class="bd">
      ${d.ownerEmailsFromEnv ? '<div class="small muted" style="margin-top:10px">Set by OWNER_EMAILS in Render.</div>' : `<div class="row" style="margin-top:10px"><input class="inp" id="ownem" type="email" placeholder="you@gmail.com" value="${esc(d.ownerEmails)}"><button class="btn primary" id="ownsave">Save</button></div>`}
    </div></div></div>`;
  $$('[data-save]', el).forEach(b => b.onclick = async () => {
    const tr = b.closest('tr');
    try { await api('POST', `/api/admin/customers/${tr.dataset.uid}`, { plan: $('[data-f=plan]', tr).value, planUntil: $('[data-f=until]', tr).value }); toast('Saved'); Pages.admin(el); } catch (e) { toast(e.message); }
  });
  $$('[data-off]', el).forEach(b => b.onclick = async () => {
    const tr = b.closest('tr'), r = d.customers.find(x => x.uid === tr.dataset.uid);
    if (!r.disabled && !(await confirmBox('They will be logged out and their automations stop replying until you turn them back on.', 'Turn off'))) return;
    await api('POST', `/api/admin/customers/${tr.dataset.uid}`, { disabled: !r.disabled }); Pages.admin(el);
  });
  if ($('#ownsave', el)) $('#ownsave', el).onclick = async () => { try { const r = await api('POST', '/api/admin/owner-emails', { emails: $('#ownem', el).value }); toast(r.ownerEmails ? 'Saved' : 'Cleared'); } catch (e) { toast(e.message); } };
};


Pages.dashboard = async (el) => {
  el.innerHTML = '<div class="page"><div class="spin"></div></div>';
  const d = await api('GET', '/api/overview');
  const t = d.totals, max = Math.max(1, ...d.days.map(x => x.sent || 0));
  const ctr = t.sent14 ? Math.round((t.clicks14 / t.sent14) * 100) : 0;
  const c = (App.state.settings || {}).connection || {};
  const me = App.state.me || {}, u = me.user || {};
  const first = u.name && u.name !== 'Owner' ? u.name.split(' ')[0] : '';
  const hour = new Date().getHours(), hi = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const hasFlow = d.flows.length > 0, hasLive = d.flows.some(f => f.enabled);
  const steps = [
    [c.connected || d.connected.connected, 'Connect Instagram', 'Link the account you want to automate.', '#/settings'],
    [hasFlow, 'Create an automation', 'Pick a template, like comment to DM.', '#/automations?new=1'],
    [hasLive, 'Go live', 'Turn it on and watch the DMs go out.', '#/automations'],
  ];
  const total14 = d.days.reduce((sum, x) => sum + (x.sent || 0), 0);
  el.innerHTML = `<div class="page">
    <div class="ph"><div><h1 class="greet">${hi}${first ? ', ' + esc(first) : ''}</h1><p>${c.connected ? `Here's how <b>@${esc(c.username)}</b> did in the last 14 days.` : 'Set up your first Instagram automation in a few minutes.'}</p></div><a class="btn primary" href="#/automations?new=1">New automation</a></div>
    ${d.connected.storage && !d.connected.storage.mongo ? `<div class="banner err"><div class="grow"><b>Your data isn't being saved permanently.</b><div class="small">${esc(d.connected.storage.error || 'Add MONGODB_URI in Render so AutoDM Pro remembers everything after restarts.')}</div></div></div>` : ''}
    ${d.connected.dryRun ? `<div class="banner info"><div class="grow small"><b>Test mode is on.</b> Messages are logged, not really sent.</div></div>` : ''}
    ${t.needsHuman ? `<div class="banner ok"><div class="grow"><b>${t.needsHuman} ${t.needsHuman === 1 ? 'person wants' : 'people want'} to talk to you.</b></div><a class="btn" href="#/chat?filter=human">Open Live Chat</a></div>` : ''}
    ${steps.every(x => x[0]) ? '' : `<div class="getstart">${steps.map(([done, title, text, href], i) => `<a class="card gs ${done ? 'done' : ''}" href="${href}"><div class="n">${done ? '✓' : i + 1}</div><div><b>${title}</b><span>${text}</span></div></a>`).join('')}</div>`}
    <div class="grid kpis">
      ${[['Contacts', t.contacts, t.newContacts14 ? `+${t.newContacts14} in 14 days` : 'No new contacts yet', t.newContacts14], ['DMs sent', t.sent14, `${t.comments14} comments replied to`], ['Link clicks', t.clicks14, `${ctr}% click rate`], ['Leads', t.leads14, 'Emails and phone numbers']]
        .map(([l, v, sub, up]) => `<div class="card kpi"><div class="l">${l}</div><div class="v">${Number(v || 0).toLocaleString()}</div><div class="s ${up ? 'up' : 'muted'}">${sub}</div></div>`).join('')}
    </div>
    <div class="grid two" style="margin-top:12px">
      <div class="card pad"><div class="row"><h3 class="grow">DMs sent</h3><span class="muted small">${total14.toLocaleString()} in 14 days</span></div>
        <div class="bars">${d.days.map(x => `<div class="b" title="${x.day}: ${x.sent || 0} sent, ${x.clicks || 0} clicks"><i class="${x.sent ? '' : 'zero'}" style="height:${x.sent ? Math.max(3, Math.round(((x.sent || 0) / max) * 100)) : 1}%"></i><span>${x.day.slice(8)}</span></div>`).join('')}</div></div>
      <div class="card pad"><div class="row"><h3 class="grow">Recent activity</h3><a class="small" href="#/settings/activity" style="color:var(--mute)">See all</a></div>
        ${d.logs.length ? d.logs.slice(0, 6).map(l => `<div class="log"><span class="dot" style="background:${DOT[l.type] || '#999'}"></span><div class="grow">${esc(l.message)}</div><time>${ago(l.at)}</time></div>`).join('') : '<div class="empty" style="padding:28px 0">Activity shows up here once your automations run.</div>'}</div>
    </div>
    <div class="card" style="margin-top:12px;overflow:hidden">
      <div class="pad row" style="padding-bottom:14px"><h3 class="grow">Automations</h3><a class="small" href="#/automations" style="color:var(--mute)">View all</a></div>
      ${d.flows.length ? `<table class="t"><tr><th>Name</th><th>Runs</th><th>Sent</th><th class="hide-m">Clicks</th><th class="hide-m">CTR</th></tr>${d.flows.map(f => `<tr class="click" onclick="location.hash='#/flow/${f.id}'"><td><b style="font-weight:600">${esc(f.name)}</b> ${f.enabled ? '<span class="chip ok">Live</span>' : '<span class="chip">Off</span>'}</td><td>${f.runs || 0}</td><td>${f.sent || 0}</td><td class="hide-m">${f.clicks || 0}</td><td class="hide-m">${f.sent ? Math.round(((f.clicks || 0) / f.sent) * 100) + '%' : '—'}</td></tr>`).join('')}</table>`
        : `<div class="empty">No automations yet.<br><br><a class="btn primary" href="#/automations?new=1">Create your first automation</a></div>`}
    </div></div>`;
};

Pages.automations = async (el, _id, params) => {
  el.innerHTML = '<div class="page"><div class="spin"></div></div>';
  const flows = await api('GET', '/api/flows');
  const draw = (filter = 'all') => {
    const list = flows.filter(f => filter === 'all' || (filter === 'live' ? f.enabled : !f.enabled));
    el.innerHTML = `<div class="page">
      <div class="ph"><div><h1>Automations</h1><p>Triggers and the conversations they start</p></div><button class="btn primary" id="newf">+ New automation</button></div>
      <div class="row" style="margin-bottom:12px"><div class="seg" id="seg">${['all', 'live', 'off'].map(k => `<button data-k="${k}" class="${filter === k ? 'on' : ''}">${{ all: 'All', live: 'Live', off: 'Off' }[k]}</button>`).join('')}</div></div>
      <div class="card">${list.length ? `<table class="t"><tr><th></th><th>Automation</th><th class="hide-m">Runs</th><th>Sent</th><th>CTR</th><th class="hide-m"></th></tr>${list.map(f => {
        const tr = TRIG[f.trigger.type] || TRIG.none, st = f.stats || {};
        const kw = f.trigger.type === 'story_mention' || f.trigger.type === 'welcome' || f.trigger.type === 'default' || f.trigger.type === 'none' ? '' : (f.trigger.match === 'any' ? ' · any text' : f.trigger.keywords.length ? ' · ' + esc(f.trigger.keywords.join(', ')) : ' · <span style="color:var(--err)">no keyword</span>');
        return `<tr class="flowrow"><td><label class="switch" onclick="event.stopPropagation()"><input type="checkbox" data-tog="${f.id}" ${f.enabled ? 'checked' : ''}><span></span></label></td>
        <td class="click" onclick="location.hash='${f.quick ? '#/quick/' : '#/flow/'}${f.id}'" style="cursor:pointer"><div class="fname">${esc(f.name)}</div><div class="ttype">${tr.e} ${tr.t}${kw}</div></td>
        <td class="hide-m">${st.runs || 0}</td><td>${st.sent || 0}</td><td>${st.sent ? Math.round(((st.clicks || 0) / st.sent) * 100) + '%' : '—'}</td>
        <td style="text-align:right;white-space:nowrap"><button class="btn sm" data-share="${f.id}" title="Link and QR code">Share link</button> <span class="hide-m"><button class="btn sm icon" data-dup="${f.id}" title="Duplicate">⧉</button> <button class="btn sm icon danger" data-del="${f.id}" title="Delete">🗑</button></span></td></tr>`;
      }).join('')}</table>` : `<div class="empty"><div class="big">⚡</div>${filter === 'all' ? 'No automations yet. Start from a template, it takes 1 minute.' : 'Nothing here'}<br><br><button class="btn primary" onclick="Pages.newFlow()">Browse templates</button></div>`}</div></div>`;
    $('#newf').onclick = () => Pages.newFlow();
    $$('#seg button').forEach(b => b.onclick = () => draw(b.dataset.k));
    $$('[data-tog]').forEach(i => i.onchange = async () => {
      const f = flows.find(x => x.id === i.dataset.tog);
      if (i.checked && !f.start) { i.checked = false; return toast('Add at least one step first'); }
      const badLink = i.checked && Object.values(f.nodes || {}).some(n => (n.data && n.data.buttons || []).some(b => b.type === 'url' && !/^https?:\/\/[^\s/]+\.[^\s]+/.test(b.url || '')));
      if (badLink) { i.checked = false; return toast('A link button has no real link yet. Open the automation and add it.'); }
      f.enabled = i.checked; await api('PUT', '/api/flows/' + f.id, { enabled: f.enabled }); toast(f.enabled ? 'Automation is live ✅' : 'Automation paused');
    });
    $$('[data-share]').forEach(b => b.onclick = e => { e.stopPropagation(); shareLinks(flows.find(x => x.id === b.dataset.share)); });
    $$('[data-dup]').forEach(b => b.onclick = async () => { const c = await api('POST', `/api/flows/${b.dataset.dup}/duplicate`); flows.unshift(c); draw(filter); toast('Duplicated'); });
    $$('[data-del]').forEach(b => b.onclick = async () => {
      if (!(await confirmBox('This automation and its stats will be deleted.'))) return;
      await api('DELETE', '/api/flows/' + b.dataset.del); flows.splice(flows.findIndex(x => x.id === b.dataset.del), 1); draw(filter);
    });
  };
  draw();
  if (params && params.get('new')) Pages.newFlow();
};

Pages.newFlow = () => {
  const m = modal('New automation', `<p class="muted" style="margin:14px 0 0">Start with a Quick Automation, or pick a template for the flow builder.</p><div class="tpls"><div class="tpl feature" data-quick="1"><div class="e">⚡</div><b>Quick Automation: comment → DM</b><p>The ManyChat-style 4-step setup: pick a post, set keywords, write your DMs and links, with a live phone preview. Includes follow-to-unlock, email capture and follow-ups.</p></div>${TEMPLATES.map(t => `<div class="tpl" data-k="${t.key}"><div class="e">${t.emoji}</div><b>${t.title}</b><p>${t.desc}</p></div>`).join('')}</div>`, { wide: true });
  $$('.tpl', m).forEach(x => x.onclick = async () => {
    if (x.dataset.quick) { m.close(); location.hash = '#/quick/new'; return; }
    const t = TEMPLATES.find(z => z.key === x.dataset.k);
    const f = await api('POST', '/api/flows', t.build());
    m.close(); location.hash = '#/flow/' + f.id;
  });
};

// ---------- Live chat ----------
Pages.chat = async (el, id, params) => {
  const filter = (params && params.get('filter')) || 'all';
  el.innerHTML = `<div class="chat ${id ? 'open' : ''}">
    <div class="list"><div class="top"><div class="row" style="margin-bottom:10px"><h2 style="margin:0;font-size:18px" class="grow">Live Chat</h2></div>
      <input class="inp" id="cq" placeholder="Search people…">
      <div class="seg" style="margin-top:10px;width:100%" id="cf">${[['all', 'All'], ['unread', 'Unread'], ['human', 'Needs you']].map(([k, t]) => `<button style="flex:1" data-k="${k}" class="${filter === k ? 'on' : ''}">${t}</button>`).join('')}</div></div>
      <div class="items" id="citems"><div class="empty"><div class="spin"></div></div></div></div>
    <div class="conv" id="conv"><div class="empty" style="margin:auto"><div class="big">💬</div>Pick a conversation</div></div>
    <div class="info" id="cinfo"></div></div>`;
  let q = '';
  const loadList = async () => {
    const r = await api('GET', `/api/contacts?filter=${filter === 'all' ? 'chats' : filter}&q=${encodeURIComponent(q)}`);
    $('#citems').innerHTML = r.items.length ? r.items.map(c => `<div class="citem ${c.id === id ? 'on' : ''}" onclick="location.hash='#/chat/${c.id}?filter=${filter}'">${avatar(c, 40)}<div class="grow"><div class="nm">${esc(cname(c))}${chtag(c)}${c.needsHuman ? '<span class="chip warn">needs you</span>' : c.paused ? '<span class="chip">paused</span>' : ''}</div><div class="lt">${esc(c.lastText || '')}</div></div><div style="text-align:right"><div class="small muted">${ago(c.lastAt)}</div>${c.unread ? '<div class="un" style="margin:6px 0 0 auto"></div>' : ''}</div></div>`).join('')
      : `<div class="empty">${filter === 'all' ? 'No conversations yet.<br>They show up here when people DM you or trigger an automation.' : 'All caught up 🎉'}</div>`;
  };
  $('#cq').oninput = e => { q = e.target.value; clearTimeout(el._qt); el._qt = setTimeout(loadList, 250); };
  $$('#cf button').forEach(b => b.onclick = () => { location.hash = `#/chat${id ? '/' + id : ''}?filter=${b.dataset.k}`; });
  await loadList();
  if (id) await Pages.openChat(id, filter, loadList);
  App._chatPoll = setInterval(async () => { await loadList(); if (id) Pages.refreshMsgs(id); }, 5000);
};
Pages.openChat = async (id, filter, reloadList) => {
  const c = await api('GET', '/api/contacts/' + id);
  if (c.unread) { api('PATCH', '/api/contacts/' + id, { read: true }); App.state.unread = Math.max(0, App.state.unread - 1); App.drawNav(); }
  const flows = await api('GET', '/api/flows');
  const conv = $('#conv');
  conv.innerHTML = `<div class="head"><a class="btn icon sm" href="#/chat?filter=${filter}" style="${innerWidth > 820 ? 'display:none' : ''}">←</a>${avatar(c, 34)}<div class="grow"><b>${esc(cname(c))}</b>${chtag(c)}<div class="small muted">${c.inWindow ? '<span style="color:var(--ok)">●</span> Can reply (24h window open)' : '○ Window closed, waiting for them to message'}</div></div>
    <button class="btn sm" id="pz">${c.paused ? '▶ Resume bot' : '⏸ Pause bot'}</button></div>
    <div class="msgs" id="msgs"></div>
    <div class="composer">${c.inWindow ? `<div class="row"><textarea class="inp grow" id="ct" rows="1" placeholder="Type a reply… (the bot stays paused while you chat)"></textarea><button class="btn primary" id="cs">Send</button></div>
      <div class="row" style="margin-top:8px"><select class="inp" id="cflow" style="max-width:260px"><option value="">Send an automation…</option>${flows.map(f => `<option value="${f.id}">${esc(f.name)}</option>`).join('')}</select></div>`
      : `<div class="small muted" style="padding:6px 2px">🔒 Instagram only allows replies within 24 hours of their last message. You can reply once they message you again.</div>`}</div>`;
  Pages.drawMsgs(c.messages);
  $('#pz').onclick = async () => { await api('PATCH', '/api/contacts/' + id, { paused: !c.paused }); toast(c.paused ? 'Bot resumed for this person' : 'Bot paused, you\'re in control'); Pages.openChat(id, filter, reloadList); reloadList(); };
  if (c.inWindow) {
    const send = async () => {
      const ta = $('#ct'), text = ta.value.trim(); if (!text) return;
      ta.value = ''; ta.disabled = true;
      try {
        if (!c.paused) await api('PATCH', '/api/contacts/' + id, { paused: true });
        await api('POST', `/api/contacts/${id}/send`, { text }); await Pages.refreshMsgs(id);
      } catch (e) { toast(e.message); ta.value = text; }
      ta.disabled = false; ta.focus();
    };
    $('#cs').onclick = send;
    $('#ct').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } };
    $('#cflow').onchange = async e => { if (!e.target.value) return; try { await api('POST', `/api/flows/${e.target.value}/send`, { contactId: id }); toast('Automation sent'); setTimeout(() => Pages.refreshMsgs(id), 800); } catch (er) { toast(er.message); } e.target.value = ''; };
  }
  Pages.drawInfo(c);
};
Pages.drawMsgs = (msgs) => {
  const box = $('#msgs'); if (!box) return;
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  let lastDay = '';
  box.innerHTML = (msgs || []).map(m => {
    const day = new Date(m.at).toDateString();
    const sep = day !== lastDay ? `<div class="daysep">${new Date(m.at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</div>` : '';
    lastDay = day;
    return sep + `<div class="bub ${m.dir} ${m.manual || m.flowId === 'manual' ? 'man' : ''}">${esc(m.text || '[' + (m.kind || 'media') + ']')}<div class="meta">${new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${m.dir === 'out' ? (m.flowId === 'manual' || m.manual ? ' · you' : ' · bot') : ''}</div></div>`;
  }).join('') || '<div class="empty">No messages yet</div>';
  if (atBottom || !box._init) box.scrollTop = box.scrollHeight;
  box._init = true;
};
Pages.refreshMsgs = async (id) => { try { const c = await api('GET', '/api/contacts/' + id); Pages.drawMsgs(c.messages); } catch (e) { } };
Pages.drawInfo = (c) => {
  const info = $('#cinfo'); if (!info) return;
  info.innerHTML = `<div style="text-align:center">${avatar(c, 64).replace('class="av"', 'class="av" style="margin:0 auto;width:64px;height:64px;font-size:22px"')}<h3 style="margin-top:10px">${esc(c.name || cname(c))}</h3>${c.username ? `<a class="small" target="_blank" href="https://instagram.com/${esc(c.username)}">@${esc(c.username)} ↗</a>` : ''}
    <div style="margin-top:8px">${c.follows === true ? '<span class="chip ok">Follows you</span>' : c.follows === false ? '<span class="chip">Not following</span>' : ''} ${c.unsubscribed ? '<span class="chip err">Unsubscribed</span>' : ''}</div></div>
    <label class="f">Tags</label><div id="itags"></div>
    <label class="f">Details</label>${Object.keys(c.fields || {}).length ? Object.entries(c.fields).map(([k, v]) => `<div class="small" style="padding:4px 0"><span class="muted">${esc(k)}</span><br><b>${esc(v)}</b></div>`).join('') : '<div class="small muted">Nothing collected yet</div>'}
    <label class="f">First seen</label><div class="small">${c.firstSeen ? new Date(c.firstSeen).toLocaleString() : ''}</div>`;
  $('#itags').append(tagInput(c.tags, (App.state.settings || {}).tags, async v => { await api('PATCH', '/api/contacts/' + c.id, { tags: v }); }));
};

// ---------- Contacts ----------
Pages.contacts = async (el) => {
  const st = { q: '', tag: '', page: 0 };
  const settings = App.state.settings || await api('GET', '/api/settings');
  el.innerHTML = `<div class="page"><div class="ph"><div><h1>Contacts</h1><p id="ctot">Everyone who interacted with your automations</p></div><a class="btn" href="/api/contacts.csv">⬇ Export CSV</a></div>
    <div class="row" style="margin-bottom:12px;flex-wrap:wrap"><input class="inp grow" id="q" placeholder="Search name, username, email…" style="min-width:200px"><select class="inp" id="tg" style="width:180px"><option value="">All tags</option>${(settings.tags || []).map(t => `<option>${esc(t)}</option>`).join('')}</select></div>
    <div class="card" id="ctable"></div><div class="row" style="justify-content:center;margin-top:12px" id="pager"></div></div>`;
  const load = async () => {
    const r = await api('GET', `/api/contacts?q=${encodeURIComponent(st.q)}&tag=${encodeURIComponent(st.tag)}&page=${st.page}&sort=new`);
    $('#ctot').textContent = `${r.total.toLocaleString()} ${r.total === 1 ? 'person' : 'people'}`;
    const flds = (settings.fields || []).slice(0, 2);
    $('#ctable').innerHTML = r.items.length ? `<table class="t"><tr><th>Person</th><th>Tags</th>${flds.map(f => `<th>${esc(f)}</th>`).join('')}<th>Last active</th></tr>${r.items.map(c => `<tr class="click" data-id="${c.id}"><td><div class="row">${avatar(c, 32)}<div><b>${esc(cname(c))}</b>${chtag(c)}${c.name && c.username ? `<div class="small muted">${esc(c.name)}</div>` : ''}</div></div></td><td>${(c.tags || []).slice(0, 3).map(t => `<span class="chip brand">${esc(t)}</span>`).join(' ')}</td>${flds.map(f => `<td class="small">${esc((c.fields || {})[f] || '')}</td>`).join('')}<td class="small muted">${ago(c.lastAt) || '—'}</td></tr>`).join('')}</table>`
      : '<div class="empty"><div class="big">👥</div>No contacts yet. People appear here when they comment a keyword or DM you.</div>';
    $$('#ctable tr[data-id]').forEach(tr => tr.onclick = () => Pages.contactDrawer(tr.dataset.id, load));
    const pages = Math.ceil(r.total / 50);
    $('#pager').innerHTML = pages > 1 ? `<button class="btn sm" ${st.page ? '' : 'disabled'} id="pp">← Prev</button><span class="small muted">Page ${st.page + 1} of ${pages}</span><button class="btn sm" ${st.page + 1 < pages ? '' : 'disabled'} id="pn">Next →</button>` : '';
    if ($('#pp')) { $('#pp').onclick = () => { st.page--; load(); }; $('#pn').onclick = () => { st.page++; load(); }; }
  };
  $('#q').oninput = e => { st.q = e.target.value; st.page = 0; clearTimeout(el._t); el._t = setTimeout(load, 250); };
  $('#tg').onchange = e => { st.tag = e.target.value; st.page = 0; load(); };
  load();
};
Pages.contactDrawer = async (id, reload) => {
  const c = await api('GET', '/api/contacts/' + id);
  const s = App.state.settings || {};
  const body = h(`<div><div class="row" style="margin-top:14px">${avatar(c, 52)}<div class="grow"><h3 style="font-size:17px">${esc(c.name || cname(c))}</h3>${c.username ? `<a class="small" target="_blank" href="https://instagram.com/${esc(c.username)}">@${esc(c.username)} ↗</a>` : ''}</div><a class="btn sm" href="#/chat/${c.id}">💬 Open chat</a></div>
    <div style="margin-top:10px">${c.follows === true ? '<span class="chip ok">Follows you</span>' : ''} ${c.inWindow ? '<span class="chip ok">Can message now</span>' : '<span class="chip">24h window closed</span>'} ${c.unsubscribed ? '<span class="chip err">Unsubscribed from broadcasts</span>' : ''}</div>
    <label class="f">Tags</label><div id="dtags"></div>
    <label class="f">Details <small>(custom fields)</small></label><div id="dfields"></div>
    <div class="small muted" style="margin-top:14px">First seen ${c.firstSeen ? new Date(c.firstSeen).toLocaleString() : '—'} · ${c.messages.length} messages</div></div>`);
  let tags = c.tags, fields = { ...c.fields };
  $('#dtags', body).append(tagInput(tags, s.tags, v => { tags = v; }));
  const keys = [...new Set([...(s.fields || []), ...Object.keys(fields)])];
  $('#dfields', body).innerHTML = keys.map(k => `<div class="row" style="margin-top:6px"><span class="small" style="width:90px;color:var(--mute)">${esc(k)}</span><input class="inp" data-k="${esc(k)}" value="${esc(fields[k] || '')}"></div>`).join('');
  const m = modal('Contact', body, { footer: `<button class="btn danger" data-del style="margin-right:auto">Delete</button><button class="btn" data-x>Cancel</button><button class="btn primary" data-save>Save</button>` });
  $('[data-save]', m).onclick = async () => {
    $$('[data-k]', m).forEach(i => { if (i.value.trim()) fields[i.dataset.k] = i.value.trim(); else delete fields[i.dataset.k]; });
    await api('PATCH', '/api/contacts/' + id, { tags, fields }); m.close(); toast('Saved'); reload && reload();
  };
  $('[data-del]', m).onclick = async () => { if (await confirmBox('Delete this contact and their chat history?')) { await api('DELETE', '/api/contacts/' + id); m.close(); reload && reload(); } };
};

// ---------- Broadcasts ----------
Pages.broadcasts = async (el) => {
  const [list, flows] = await Promise.all([api('GET', '/api/broadcasts'), api('GET', '/api/flows')]);
  const s = App.state.settings || {};
  el.innerHTML = `<div class="page"><div class="ph"><div><h1>Broadcasting</h1><p>Send a message to many contacts at once</p></div><button class="btn primary" id="nb">+ New broadcast</button></div>
    <div class="banner info"><span>ℹ️</span><div class="small">Instagram only allows messages to people who messaged you in the <b>last 24 hours</b>. Broadcasts go to those people automatically, and anyone who sends STOP is skipped. A good trick: post a story saying "reply 🔥 to get X", then broadcast to everyone who replied.</div></div>
    <div class="card">${list.length ? `<table class="t"><tr><th>Broadcast</th><th>Status</th><th>Sent</th><th>When</th></tr>${list.map(b => `<tr><td><b>${esc(b.name)}</b><div class="small muted">${esc((b.text || (flows.find(f => f.id === b.flowId) || {}).name || '').slice(0, 70))}</div></td><td><span class="chip ${b.status === 'sent' ? 'ok' : 'warn'}">${b.status}</span></td><td>${b.sent || 0}/${b.total || 0}${b.failed ? ` <span class="small" style="color:var(--err)">(${b.failed} failed)</span>` : ''}</td><td class="small muted">${ago(b.createdAt)}</td></tr>`).join('')}</table>`
      : '<div class="empty"><div class="big">📢</div>No broadcasts yet</div>'}</div></div>`;
  $('#nb').onclick = () => {
    let tags = [];
    const body = h(`<div><label class="f">Name <small>(only you see this)</small></label><input class="inp" id="bn" placeholder="e.g. New template drop">
      <label class="f">Audience</label><div class="row"><div class="seg" id="bm"><button class="on" data-k="any">Has any tag</button><button data-k="all">Has all tags</button></div></div><div id="btags" style="margin-top:8px"></div>
      <div class="hint" id="best">Counting…</div>
      <label class="f">What to send</label><div class="seg" id="bt"><button class="on" data-k="msg">Message</button><button data-k="flow">An automation</button></div>
      <div id="bmsg"><label class="f">Message</label><textarea class="inp" id="btx" placeholder="Hey {first_name}! New free template just dropped 🎁"></textarea>
        <div class="row"><div class="grow"><label class="f">Button link <small>(optional)</small></label><input class="inp" id="blu" placeholder="https://"></div><div style="width:140px"><label class="f">Button text</label><input class="inp" id="bbt" maxlength="20" placeholder="Get it"></div></div>
        <label class="f">Image URL <small>(optional)</small></label><input class="inp" id="bim" placeholder="https://…jpg"></div>
      <div id="bflow" class="hidden"><label class="f">Automation</label><select class="inp" id="bfl">${flows.map(f => `<option value="${f.id}">${esc(f.name)}</option>`).join('')}</select></div></div>`);
    let match = 'any', kind = 'msg';
    const est = async () => { const r = await api('POST', '/api/broadcasts/estimate', { tags, tagMatch: match }); $('#best', body).innerHTML = `📬 Will reach <b>${r.count}</b> ${r.count === 1 ? 'person' : 'people'} right now.`; };
    $('#btags', body).append(tagInput([], s.tags, v => { tags = v; est(); }));
    $$('#bm button', body).forEach(b => b.onclick = () => { match = b.dataset.k; $$('#bm button', body).forEach(x => x.classList.toggle('on', x === b)); est(); });
    $$('#bt button', body).forEach(b => b.onclick = () => { kind = b.dataset.k; $$('#bt button', body).forEach(x => x.classList.toggle('on', x === b)); $('#bmsg', body).classList.toggle('hidden', kind !== 'msg'); $('#bflow', body).classList.toggle('hidden', kind !== 'flow'); });
    est();
    const m = modal('New broadcast', body, { footer: '<button class="btn" data-x>Cancel</button><button class="btn primary" data-send>Send now</button>' });
    $('[data-send]', m).onclick = async () => {
      const payload = { name: $('#bn', m).value || 'Broadcast', tags, tagMatch: match };
      if (kind === 'msg') Object.assign(payload, { text: $('#btx', m).value, linkUrl: $('#blu', m).value, buttonTitle: $('#bbt', m).value, image: $('#bim', m).value });
      else payload.flowId = $('#bfl', m).value;
      try { await api('POST', '/api/broadcasts', payload); m.close(); toast('Broadcast is sending 🚀'); setTimeout(() => Pages.broadcasts(el), 1200); } catch (e) { toast(e.message); }
    };
  };
};

// ---------- Settings ----------
const AI_PRESETS = {
  gemini: { name: 'Google Gemini (free tier)', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash', key: 'https://aistudio.google.com/apikey' },
  groq: { name: 'Groq (free tier)', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', key: 'https://console.groq.com/keys' },
  openai: { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', key: 'https://platform.openai.com/api-keys' },
};
Pages.settings = async (el, sub, params) => {
  el.innerHTML = '<div class="page"><div class="spin"></div></div>';
  const s = await api('GET', '/api/settings'); App.state.settings = s; App.drawNav();
  const flows = await api('GET', '/api/flows');
  const me = await api('GET', '/api/me').catch(() => null); App.state.me = me;
  const owner = !me || me.owner;
  const bar = (used, max) => max ? `<div style="height:6px;border-radius:9px;background:var(--soft);overflow:hidden;margin-top:6px"><div style="height:100%;width:${Math.min(100, Math.round(used / max * 100))}%;background:${used >= max ? 'var(--err)' : 'var(--accent)'}"></div></div>` : '';
  const bill = me && !me.owner ? await api('GET', '/api/billing').catch(() => null) : null;
  const planCard = me && !me.owner ? planCardHtml(me, bill, bar) : '';
  if (sub === 'activity') return Pages.activity(el);
  const c = s.connection;
  const copy = (v) => `<div class="copy"><code>${esc(v)}</code><button class="btn sm" onclick="navigator.clipboard.writeText('${esc(v)}');toast('Copied')">Copy</button></div>`;
  const msg = params && (params.get('ok') || params.get('err'));
  el.innerHTML = `<div class="page" style="max-width:820px"><div class="ph"><div><h1>Settings</h1></div><a class="btn" href="#/settings/activity">Activity log</a></div>
    ${msg ? `<div class="banner ${params.get('ok') ? 'ok' : 'err'}">${params.get('ok') ? '✅' : '⚠️'} ${esc(msg)}</div>` : ''}
    ${planCard}
    <div class="card sect"><div class="hd"><h3>Instagram account</h3><div class="small muted">AutoDM Pro uses Instagram's official API, the same one ManyChat uses.</div></div><div class="bd">
      ${c.connected ? `<div class="row" style="margin-top:12px">${c.pic ? `<img class="av" src="${esc(c.pic)}" style="width:44px;height:44px">` : '<div class="av" style="width:44px;height:44px">IG</div>'}<div class="grow"><b>@${esc(c.username)}</b><div class="small muted">Connected${c.expiresAt ? ` · renews automatically (current access valid until ${new Date(c.expiresAt).toLocaleDateString()})` : ' · access never expires'}</div></div><button class="btn danger sm" id="disc">Disconnect</button></div><div id="acctsw"></div>`
        : `<div style="margin-top:12px">${c.oauthReady ? `<a class="btn grad" href="/auth/instagram" id="igconnect" style="padding:11px 18px">📷 Connect Instagram</a><div class="small muted" style="margin-top:8px">A small Instagram window opens. Log in there and it closes by itself. We never see your Instagram password.</div>` : `<div class="banner warn" style="margin:0"><div class="small">To use the <b>Connect Instagram</b> button, add <code>IG_APP_ID</code> and <code>IG_APP_SECRET</code> in your Render environment (see the setup guide). Or paste an access token below.</div></div>`}</div>`}
      ${s.needsIgId ? `<div class="banner info" style="margin-top:14px;display:block"><b>One last step:</b> enter your Instagram account ID (a long number like 17841400000000000). You'll find it in Meta → your app → Instagram API → API setup → <i>Generate access tokens</i>, under your username.<div class="row" style="margin-top:10px"><input class="inp" id="igid" inputmode="numeric" placeholder="17841…"><button class="btn primary" id="igidb">Finish connecting</button></div></div>` : ''}
      <details style="margin-top:14px"><summary class="small" style="cursor:pointer;color:var(--brand)">Connect with an access token instead</summary>
        <label class="f">Instagram access token <small>(from Meta → Instagram → API setup → Generate token)</small></label><div class="row"><input class="inp" id="tok" placeholder="IGAA…"><button class="btn primary" id="tokb">Connect</button></div></details>
      <label class="f" style="margin-top:18px">Webhook details <small>(paste these in Meta → Instagram → API setup → Configure webhooks)</small></label>
      <div class="small muted">Callback URL</div>${copy(s.callbackUrl)}<div class="small muted" style="margin-top:8px">Verify token</div>${copy(s.verifyToken)}
      <details style="margin-top:10px"><summary class="small" style="cursor:pointer;color:var(--brand)">More URLs Meta may ask for</summary><div class="small muted" style="margin-top:8px">OAuth redirect URI</div>${copy(s.redirectUrl)}<div class="small muted" style="margin-top:8px">Privacy policy URL</div>${copy(s.privacyUrl)}<div class="small muted" style="margin-top:8px">Data deletion URL</div>${copy(s.deletionUrl)}</details>
    </div></div>

    <div class="card sect"><div class="hd"><h3>WhatsApp</h3><div class="small muted">Auto-reply to WhatsApp messages with the same automations: keywords, buttons, links and collecting details.</div></div><div class="bd">
      ${c.whatsapp ? `<div class="row" style="margin-top:12px"><div class="av" style="width:44px;height:44px;background:#e7f8ee;color:#128c4a">WA</div><div class="grow"><b>${esc(c.whatsapp.name || 'WhatsApp Business')}</b><div class="small muted">+${esc(c.whatsapp.number)} · Connected</div></div><button class="btn danger sm" id="wadisc">Disconnect</button></div>`
        : `<div class="small muted" style="margin:12px 0 10px">In Meta for Developers, open your app → <b>WhatsApp → API setup</b> and copy these three values. Use a permanent token (System user token) so it never expires.</div>
        <label class="f">Phone number ID</label><input class="inp" id="waph" inputmode="numeric" placeholder="e.g. 123456789012345">
        <label class="f">WhatsApp Business Account ID</label><input class="inp" id="wawb" inputmode="numeric" placeholder="e.g. 109876543210987">
        <label class="f">Access token</label><input class="inp" id="watk" type="password" autocomplete="off" placeholder="EAA…">
        <button class="btn primary" id="wago" style="margin-top:12px">Connect WhatsApp</button>`}
    </div></div>
    <div class="card sect"><div class="hd"><h3>Facebook Page</h3><div class="small muted">Reply to comments on your Page's posts and to Messenger messages, with the same automations.</div></div><div class="bd">
      ${c.facebook ? `<div class="row" style="margin-top:12px">${c.facebook.pic ? `<img class="av" src="${esc(c.facebook.pic)}" style="width:44px;height:44px">` : '<div class="av" style="width:44px;height:44px">FB</div>'}<div class="grow"><b>${esc(c.facebook.name)}</b><div class="small muted">Connected · Messenger and Page comments</div></div><button class="btn danger sm" id="fbdisc">Disconnect</button></div>
        ${c.facebook.pages.length > 1 ? `<label class="f">Use this Page</label><div class="row"><select class="inp" id="fbsel">${c.facebook.pages.map(p => `<option value="${esc(p.pageId)}" ${p.pageId === c.facebook.pageId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select><button class="btn primary" id="fbgo">Switch</button></div>` : ''}`
        : `<div style="margin-top:12px"><a class="btn primary" href="/auth/facebook" id="fbconnect" style="padding:11px 18px">Connect Facebook Page</a><div class="small muted" style="margin-top:8px">A Facebook window opens. Log in, tick your Page, and it closes by itself. Comment automations set to "any post" also work on your Page.</div></div>`}
    </div></div>
    <div class="card sect"><div class="hd"><h3>Conversation starters</h3><div class="small muted">Up to 4 buttons people see when they open a DM with you for the first time. Each starts an automation.</div></div><div class="bd"><div id="ibs"></div><div class="row" style="margin-top:10px"><button class="btn sm" id="iba">+ Add</button><button class="btn primary sm" id="ibsv" style="margin-left:auto">Save to Instagram</button></div></div></div>

    <div class="card sect"><div class="hd"><h3>AI replies</h3><div class="small muted">Powers AI steps and the AI default reply. Gemini and Groq have free tiers.</div></div><div class="bd">
      <label class="f">Provider</label><select class="inp" id="aip">${Object.entries(AI_PRESETS).map(([k, p]) => `<option value="${k}" ${s.ai.baseUrl === p.baseUrl ? 'selected' : ''}>${p.name}</option>`).join('')}<option value="custom" ${Object.values(AI_PRESETS).some(p => p.baseUrl === s.ai.baseUrl) ? '' : 'selected'}>Custom (OpenAI-compatible)</option></select>
      <div class="row"><div class="grow"><label class="f">API key <a class="small" id="aikl" target="_blank">get a key ↗</a></label><input class="inp" id="aik" value="${esc(s.ai.apiKey)}" placeholder="Paste key"></div><div style="width:220px"><label class="f">Model</label><input class="inp" id="aim" value="${esc(s.ai.model)}"></div></div>
      <div id="aiurlw" class="hidden"><label class="f">Base URL</label><input class="inp" id="aiu" value="${esc(s.ai.baseUrl)}"></div>
      <label class="f">About you & how to reply <small>(the AI reads this every time)</small></label><textarea class="inp" id="aii" placeholder="I'm Ajmal, a brand & UI/UX designer in Gurugram. I reply in Hinglish, friendly and short. Services: … Pricing: … Never promise discounts.">${esc(s.ai.instructions)}</textarea>
      <label class="check"><input type="checkbox" id="aid" ${s.defaultReply.mode === 'ai' ? 'checked' : ''}> When no automation matches a DM, let AI reply <span class="small muted">(max once per 12h per person)</span></label>
      <div class="row" style="margin-top:14px"><button class="btn primary" id="aisv">Save AI settings</button></div></div></div>

    <div class="card sect"><div class="hd"><h3>Tags & custom fields</h3></div><div class="bd"><label class="f">Tags</label><div id="stags"></div><label class="f">Custom fields <small>(where "Collect input" steps save answers)</small></label><div id="sfields"></div><button class="btn primary sm" id="tfsv" style="margin-top:12px">Save</button></div></div>

    <div class="card sect"><div class="hd"><h3>Integrations</h3><div class="small muted">Send every new lead to Google Sheets, Make, Zapier or Pabbly with a webhook URL.</div></div><div class="bd"><label class="f">Webhook URL</label><div class="row"><input class="inp" id="whu" value="${esc(s.webhookUrl)}" placeholder="https://hook.eu1.make.com/…"><button class="btn primary" id="whsv">Save</button></div></div></div>

    ${owner ? `<div class="card sect"><div class="hd"><h3>Website waitlist</h3><div class="small muted">People who joined from your website, and contact-form messages.</div></div><div class="bd" id="wlbox"><div class="small muted">Loading…</div></div></div>` : ''}

    ${s.passwordFromEnv || !owner ? '' : `<div class="card sect"><div class="hd"><h3>Password</h3></div><div class="bd"><div class="row" style="margin-top:12px"><input class="inp" type="password" id="npw" placeholder="New password"><button class="btn" id="npwb">Change</button></div></div></div>`}
    <div class="card sect"><div class="bd row" style="padding:16px 18px"><div class="grow"><b>${esc(((App.state.me || {}).user || {}).name || 'Your account')}</b><div class="small muted">${esc(((App.state.me || {}).user || {}).email || ((App.state.me || {}).user || {}).phone || 'Signed in')}</div></div><button class="btn" onclick="App.logout()">${IC.out} Log out</button></div></div>
  </div>`;

  api('GET', '/api/waitlist').then(list => {
    const box = $('#wlbox'); if (!box) return;
    const signups = list.filter(w => w.kind !== 'contact'), msgs = list.filter(w => w.kind === 'contact');
    box.innerHTML = list.length ? `<div class="row" style="justify-content:space-between;margin-bottom:10px"><b>${signups.length} signup${signups.length === 1 ? '' : 's'}${msgs.length ? `, ${msgs.length} message${msgs.length === 1 ? '' : 's'}` : ''}</b><a class="btn" href="/api/waitlist.csv">Download CSV</a></div>
      <table class="t"><tr><th>Email</th><th class="hide-m">Instagram</th><th>Plan / message</th><th class="hide-m">When</th></tr>${list.slice(0, 50).map(w => `<tr><td>${esc(w.email)}</td><td class="hide-m">${esc(w.instagram || '')}</td><td class="small">${w.kind === 'contact' ? '💬 ' + esc((w.message || '').slice(0, 120)) : esc(w.plan || '')}</td><td class="small muted hide-m">${ago(w.at)}</td></tr>`).join('')}</table>`
      : `<div class="small muted">No signups yet. Share your website link to start collecting them.</div>`;
  }).catch(() => { const box = $('#wlbox'); if (box) box.innerHTML = '<div class="small muted">Couldn\'t load the waitlist. Refresh to try again.</div>'; });
  if ($('#acctsw')) api('GET', '/api/settings/accounts').then(r => {
    if (!r.accounts || r.accounts.length < 2) return;
    $('#acctsw').innerHTML = `<label class="f">Use this Instagram account</label><div class="row"><select class="inp" id="acsel">${r.accounts.map(a => `<option value="${a.id}" ${a.id === r.current ? 'selected' : ''}>@${esc(a.username)}</option>`).join('')}</select><button class="btn primary" id="acgo">Switch</button></div>`;
    $('#acgo').onclick = async () => { try { const x = await api('POST', '/api/settings/switch', { id: $('#acsel').value }); toast('Now using @' + x.username); Pages.settings(el); } catch (e) { toast(e.message); } };
  }).catch(() => { });
  $$('[data-upgrade]').forEach(b => b.onclick = () => checkout(b.dataset.upgrade));
  if ($('#billcancel')) $('#billcancel').onclick = async () => {
    if (!(await confirmBox('Your plan stays on until the end of the month you paid for, then moves to Free. No more charges.', 'Cancel subscription'))) return;
    try { await api('POST', '/api/billing/cancel'); toast('Subscription cancelled'); Pages.settings(el); } catch (e) { toast(e.message); }
  };
  const want = params && params.get('upgrade');
  if (want && bill && ['pro', 'business'].includes(want) && bill.plan !== want) { history.replaceState(null, '', '#/settings'); checkout(want); }
  const popConnect = (url, name) => e => {
    const w = 520, h = 720, x = Math.max(0, (screen.width - w) / 2), y = Math.max(0, (screen.height - h) / 2);
    const pop = window.open(url, name, `width=${w},height=${h},left=${x},top=${y}`);
    if (!pop) return; // pop-ups blocked: the link opens normally instead
    e.preventDefault();
    const onMsg = ev => {
      if (ev.origin !== location.origin || !ev.data || ev.data.type !== 'ig-connect') return;
      window.removeEventListener('message', onMsg);
      toast((ev.data.ok ? '✅ ' : '⚠️ ') + ev.data.text);
      Pages.settings(el);
    };
    window.addEventListener('message', onMsg);
  };
  if ($('#igconnect')) $('#igconnect').onclick = popConnect('/auth/instagram', 'igconnect');
  if ($('#fbconnect')) $('#fbconnect').onclick = popConnect('/auth/facebook', 'fbconnect');
  if ($('#wago')) $('#wago').onclick = async () => {
    try { const r = await api('POST', '/api/whatsapp/connect', { phoneId: $('#waph').value, wabaId: $('#wawb').value, token: $('#watk').value }); toast('Connected WhatsApp +' + r.number); Pages.settings(el); }
    catch (e) { toast(e.message); }
  };
  if ($('#wadisc')) $('#wadisc').onclick = async () => { if (await confirmBox('WhatsApp automations will stop until you reconnect.', 'Disconnect')) { await api('POST', '/api/whatsapp/disconnect'); Pages.settings(el); } };
  if ($('#fbdisc')) $('#fbdisc').onclick = async () => { if (await confirmBox('Facebook automations will stop until you reconnect.', 'Disconnect')) { await api('POST', '/api/facebook/disconnect'); Pages.settings(el); } };
  if ($('#fbgo')) $('#fbgo').onclick = async () => { try { const x = await api('POST', '/api/facebook/page', { pageId: $('#fbsel').value }); toast('Now using ' + x.name); Pages.settings(el); } catch (e) { toast(e.message); } };
  if ($('#disc')) $('#disc').onclick = async () => { if (await confirmBox('Automations will stop until you reconnect.', 'Disconnect')) { await api('POST', '/api/settings/disconnect'); Pages.settings(el); } };
  if ($('#igidb')) $('#igidb').onclick = async () => { try { const r = await api('POST', '/api/settings/igid', { id: $('#igid').value }); toast('Connected @' + r.username + ' 🎉'); Pages.settings(el); } catch (e) { toast(e.message); } };
  $('#tokb').onclick = async () => { try { const r = await api('POST', '/api/settings/token', { token: $('#tok').value }); toast('Connected @' + r.username); Pages.settings(el); } catch (e) { toast(e.message); } };

  let ibs = [...(s.iceBreakers || [])];
  const drawIb = () => {
    $('#ibs').innerHTML = ibs.length ? ibs.map((b, i) => `<div class="listitem"><input class="inp" data-q="${i}" maxlength="80" value="${esc(b.question)}" placeholder="e.g. What services do you offer?"><select class="inp" data-f="${i}" style="max-width:200px">${flows.map(f => `<option value="${f.id}" ${b.flowId === f.id ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select><button class="btn icon sm" data-r="${i}">✕</button></div>`).join('') : '<div class="small muted" style="margin-top:10px">None yet</div>';
    $$('[data-q]').forEach(x => x.oninput = () => { ibs[x.dataset.q].question = x.value; });
    $$('[data-f]').forEach(x => x.onchange = () => { ibs[x.dataset.f].flowId = x.value; });
    $$('[data-r]').forEach(x => x.onclick = () => { ibs.splice(+x.dataset.r, 1); drawIb(); });
  };
  drawIb();
  $('#iba').onclick = () => { if (ibs.length >= 4) return toast('Instagram allows 4'); if (!flows.length) return toast('Create an automation first'); ibs.push({ question: '', flowId: flows[0].id }); drawIb(); };
  $('#ibsv').onclick = async () => { try { await api('POST', '/api/settings/icebreakers', { items: ibs }); toast('Saved ✅'); } catch (e) { toast(e.message); } };

  const syncAi = () => { const p = AI_PRESETS[$('#aip').value]; $('#aiurlw').classList.toggle('hidden', Boolean(p)); if (p) { $('#aikl').href = p.key; $('#aikl').classList.remove('hidden'); } else $('#aikl').classList.add('hidden'); };
  $('#aip').onchange = () => { const p = AI_PRESETS[$('#aip').value]; if (p) { $('#aim').value = p.model; $('#aiu').value = p.baseUrl; } syncAi(); };
  syncAi();
  $('#aisv').onclick = async () => {
    await api('PUT', '/api/settings', { ai: { enabled: true, apiKey: $('#aik').value, model: $('#aim').value, baseUrl: $('#aiu').value, instructions: $('#aii').value }, defaultReply: { mode: $('#aid').checked ? 'ai' : 'none' } });
    toast('AI settings saved');
  };
  let tags = s.tags, fields = s.fields;
  $('#stags').append(tagInput(tags, [], v => { tags = v; }));
  $('#sfields').append(tagInput(fields, [], v => { fields = v; }));
  $('#tfsv').onclick = async () => { await api('PUT', '/api/settings', { tags, fields }); toast('Saved'); App.state.settings = await api('GET', '/api/settings'); };
  $('#whsv').onclick = async () => { await api('PUT', '/api/settings', { webhookUrl: $('#whu').value }); toast('Saved'); };
  if ($('#npwb')) $('#npwb').onclick = async () => { try { await api('PUT', '/api/settings', { newPassword: $('#npw').value }); toast('Password changed'); $('#npw').value = ''; } catch (e) { toast(e.message); } };
};
Pages.activity = async (el) => {
  const logs = await api('GET', '/api/logs');
  el.innerHTML = `<div class="page" style="max-width:820px"><div class="ph"><div><a class="small" href="#/settings">← Settings</a><h1>Activity log</h1></div></div><div class="card pad">${logs.length ? logs.map(l => `<div class="log"><span class="dot" style="background:${DOT[l.type] || '#999'}"></span><div class="grow">${esc(l.message)}</div><time>${ago(l.at)}</time></div>`).join('') : '<div class="empty">Nothing yet</div>'}</div></div>`;
};

window.App = App; window.Pages = Pages;
document.addEventListener('DOMContentLoaded', () => App.boot());
