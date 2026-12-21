// AutoDM Pro engine: turns Instagram events into flow runs.
const store = require('./store');
const ig = require('./ig');

const DAY = 24 * 3600e3;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_RE = /(\+?\d[\d\s-]{7,15}\d)/;
const ownId = () => String((store.settings().ig && store.settings().ig.userId) || (store.currentWs() === 'main' ? process.env.IG_USER_ID : '') || '');

// ---- plans ----
const PLANS = {
  owner: { name: 'Owner', liveFlows: Infinity, dmsPerMonth: Infinity },
  free: { name: 'Free', liveFlows: 3, dmsPerMonth: 300 },
  pro: { name: 'Pro', liveFlows: Infinity, dmsPerMonth: 10000 },
  business: { name: 'Business', liveFlows: Infinity, dmsPerMonth: 50000 },
};
// A paid plan runs until planUntil (+3 days grace for a late renewal), then falls back to Free
const GRACE = 3 * 864e5;
function planId(s = store.settings()) {
  const p = s.plan || 'free';
  if (p !== 'owner' && p !== 'free' && s.planUntil && Date.parse(s.planUntil) + GRACE < Date.now()) return 'free';
  return PLANS[p] ? p : 'free';
}
const planOf = () => PLANS[planId()];
function dmsThisMonth() {
  const month = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 7);
  return store.daily.all().filter(d => String(d.id).startsWith(month)).reduce((n, d) => n + (d.sent || 0), 0);
}
// Which workspace owns this Instagram account (for incoming webhooks)
function wsForIg(igId) {
  igId = String(igId || '');
  for (const ws of store.workspaces()) {
    const s = store.ensureSettings(ws);
    if (s.disabled) continue;
    if (s.ig && String(s.ig.userId || '') === igId && s.ig.token) return ws;
  }
  const m = store.main(), mine = String((m.ig && m.ig.userId) || process.env.IG_USER_ID || '');
  if (!igId || !mine || mine === igId) return 'main';
  return null;
}
const baseUrl = () => (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || store.main().baseUrl || '').replace(/\/$/, '');
const norm = s => String(s || '').toLowerCase().trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const STEP_GAP = () => (ig.DRY() ? 0 : 900); // natural pause between bubbles

// ---------------- contacts ----------------
function getContact(id, extra = {}) {
  id = String(id);
  let c = store.contacts.get(id);
  const isNew = !c;
  if (!c) {
    c = { id, username: '', name: '', pic: '', tags: [], fields: {}, messages: [], fired: [], firstSeen: new Date().toISOString(), unread: 0, paused: false, unsubscribed: false };
    store.bumpDaily('contacts');
  }
  if (extra.username && !c.username) c.username = extra.username;
  if (extra.name && !c.name) c.name = extra.name;
  if (String(id).startsWith('fb_')) c.ch = 'fb';
  if (String(id).startsWith('wa_')) c.ch = 'wa';
  store.contacts.save(c);
  return { c, isNew };
}
// Where to send a DM. Facebook contacts who came from a comment get their Messenger id from the first private reply.
const rcpt = c => ({ id: c.psid ? 'fb_' + c.psid : c.id });
async function enrich(c) {
  const p = await ig.profile(c.id);
  if (p.username) c.username = p.username;
  if (p.name) c.name = p.name;
  if (p.profile_pic) c.pic = p.profile_pic;
  if (typeof p.is_user_follow_business === 'boolean') c.follows = p.is_user_follow_business;
  store.contacts.save(c);
}
function addMessage(c, m) {
  c.messages = c.messages || [];
  c.messages.push({ id: store.newId(), at: new Date().toISOString(), ...m });
  if (c.messages.length > 150) c.messages.splice(0, c.messages.length - 150);
  c.lastAt = new Date().toISOString();
  c.lastText = (m.dir === 'out' ? 'You: ' : '') + (m.text || '[' + (m.kind || 'media') + ']');
  store.contacts.save(c);
}
// Instagram gives the same message two differently encoded ids (send API vs echo webhook).
// Both decode to text ending in the same long number, so compare that.
function midKey(mid) {
  if (!mid) return '';
  try {
    // Instagram escapes "Z" in these ids: ZA = Z, ZB = +, ZC = /, ZD = =
    const b64 = String(mid).replace(/Z([A-D])/g, (_, x) => ({ A: 'Z', B: '+', C: '/', D: '=' })[x])
      .replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
    const s = Buffer.from(b64, 'base64').toString('latin1');
    const runs = s.match(/\d{20,}/g);
    return runs ? runs[runs.length - 1] : '';
  } catch { return ''; }
}
const inWindow = c => c.lastInbound && Date.now() - new Date(c.lastInbound).getTime() < DAY;

// ---------------- text helpers ----------------
function fill(text, c) {
  const val = k => {
    if (k === 'first_name') return (c.name || c.username || '').split(' ')[0];
    if (k === 'name') return c.name || c.username || '';
    if (k === 'username') return c.username ? '@' + c.username : '';
    if (c.fields && c.fields[k] !== undefined) return String(c.fields[k]);
    return '';
  };
  // an empty variable also drops the space before it: "Thanks {first_name}!" → "Thanks!"
  return String(text || '').replace(/(\s?)\{(\w+)\}/g, (m, sp, k) => { const v = val(k); return v ? sp + v : ''; });
}
function keywordHit(trigger, text) {
  if (trigger.match === 'any') return true;
  const t = norm(text);
  if (!t) return false;
  return (trigger.keywords || []).some(k => {
    const kw = norm(k);
    if (!kw) return false;
    if (trigger.match === 'exact') return t === kw;
    const esc = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^\\p{L}\\p{N}])${esc}($|[^\\p{L}\\p{N}])`, 'iu').test(t);
  });
}
function findFlow(type, text, mediaId) {
  const list = store.flows.all().filter(f => f.enabled && f.trigger && f.trigger.type === type);
  // specific-post automations win over "all posts"
  list.sort((a, b) => (b.trigger.posts !== 'all') - (a.trigger.posts !== 'all'));
  return list.find(f => {
    const t = f.trigger;
    if (type === 'comment' && (t.posts === 'specific' || t.posts === 'next') && !(t.mediaIds || []).includes(String(mediaId))) return false;
    if (['welcome', 'default', 'story_mention'].includes(type)) return true;
    return keywordHit(t, text);
  });
}

// ---------------- building Instagram messages ----------------
function tracked(flowId, nodeId, btnId, url, c) {
  const b = baseUrl();
  const ws = store.currentWs();
  return b ? `${b}/r/${flowId}/${nodeId}/${btnId}?c=${encodeURIComponent(c.id)}${ws === 'main' ? '' : '&w=' + encodeURIComponent(ws)}` : url;
}
function buildMessage(flow, node, c, { single } = {}) {
  const d = node.data || {};
  const text = fill(d.text, c).slice(0, 1000) || ' ';
  const buttons = (d.buttons || []).filter(b => b.title).slice(0, 3).map(b => b.type === 'url'
    ? { type: 'web_url', url: tracked(flow.id, node.id, b.id, fill(b.url, c), c), title: b.title.slice(0, 20) }
    : { type: 'postback', title: b.title.slice(0, 20), payload: `B|${flow.id}|${node.id}|${b.id}` });
  const out = [];
  if (d.image && (buttons.length || single)) {
    out.push({ attachment: { type: 'template', payload: { template_type: 'generic', elements: [{
      title: text.slice(0, 80), subtitle: text.length > 80 ? text.slice(80, 160) : undefined, image_url: d.image,
      buttons: buttons.length ? buttons : undefined,
    }] } } });
  } else {
    if (d.image) out.push({ attachment: { type: 'image', payload: { url: d.image } } });
    if (buttons.length) out.push({ attachment: { type: 'template', payload: { template_type: 'button', text: text.slice(0, 640), buttons } } });
    else out.push({ text });
  }
  const quick = (d.quick || []).filter(q => q.title).slice(0, 13);
  if (quick.length) {
    const last = out[out.length - 1];
    last.quick_replies = quick.map(q => ({ content_type: 'text', title: q.title.slice(0, 20), payload: `Q|${flow.id}|${node.id}|${q.id}` }));
  }
  return out;
}

// Sends one or more bubbles. In a comment context the very first bubble must be a private reply.
async function deliver(c, msgs, ctx, meta) {
  const plan = planOf();
  if (dmsThisMonth() + msgs.length > plan.dmsPerMonth) {
    const e = new Error(`Your ${plan.name} plan's ${plan.dmsPerMonth} DMs this month are used up. Upgrade your plan to keep sending.`);
    e.code = 'PLAN_LIMIT'; throw e;
  }
  for (const m of msgs) {
    let res;
    if (ctx.commentId && !ctx.privateReplyUsed) {
      res = await ig.send({ comment_id: ctx.commentId }, m);
      ctx.privateReplyUsed = true;
      if (c.ch === 'fb' && res && res.recipient_id && res.recipient_id !== 'x' && !c.psid && 'fb_' + res.recipient_id !== c.id) { c.psid = String(res.recipient_id); store.contacts.save(c); }
    } else {
      res = await ig.send(rcpt(c), m);
    }
    const text = m.text || (m.attachment && m.attachment.payload && (m.attachment.payload.text || (m.attachment.payload.elements || [{}])[0].title)) || '';
    addMessage(c, { dir: 'out', text, kind: m.text ? 'text' : (m.attachment && m.attachment.type), mid: res && res.message_id, flowId: meta.flowId });
    store.bumpDaily('sent');
  }
}

// ---------------- the runner ----------------
const SENDS = ['message', 'input', 'ai'];
async function run(flow, nodeId, c, ctx = {}, depth = 0) {
  if (!flow || !nodeId || depth > 40) return;
  const node = flow.nodes && flow.nodes[nodeId];
  if (!node) return;
  if (c.paused && !ctx.force) return;

  // After a private reply Instagram waits for the person to answer before we can send more.
  if (ctx.privateReplyUsed && SENDS.includes(node.type)) {
    c.session = { kind: 'resume', flowId: flow.id, nodeId, at: Date.now() };
    store.contacts.save(c);
    return;
  }
  if (depth > 0 && SENDS.includes(node.type)) await sleep(STEP_GAP());
  const d = node.data || {};
  flow.stats = flow.stats || {};
  const save = () => store.flows.save(flow);

  try {
    switch (node.type) {
      case 'message': {
        const single = Boolean(ctx.commentId && !ctx.privateReplyUsed);
        await deliver(c, buildMessage(flow, node, c, { single }), ctx, { flowId: flow.id });
        flow.stats.sent = (flow.stats.sent || 0) + 1; save();
        const waits = (d.buttons || []).some(b => b.type !== 'url' && b.title) || (d.quick || []).some(q => q.title);
        if (!waits) return run(flow, node.next, c, ctx, depth + 1);
        return;
      }
      case 'input': {
        const msg = { text: fill(d.question, c) || 'Please reply 🙂' };
        const quick = (d.quick || []).filter(q => q.title);
        if (quick.length) msg.quick_replies = quick.map(q => ({ content_type: 'text', title: q.title.slice(0, 20), payload: `Q|${flow.id}|${node.id}|${q.id}` }));
        await deliver(c, [msg], ctx, { flowId: flow.id });
        c.session = { kind: 'input', flowId: flow.id, nodeId: node.id, tries: 0, at: Date.now() };
        store.contacts.save(c);
        return;
      }
      case 'condition': {
        const results = [];
        for (const r of d.rules || []) results.push(await checkRule(r, c));
        const ok = !results.length ? true : (d.match === 'any' ? results.some(Boolean) : results.every(Boolean));
        return run(flow, ok ? node.yes : node.no, c, ctx, depth + 1);
      }
      case 'action': {
        c.tags = c.tags || [];
        for (const t of d.addTags || []) if (t && !c.tags.includes(t)) c.tags.push(t);
        c.tags = c.tags.filter(t => !(d.removeTags || []).includes(t));
        if (d.fieldKey) { c.fields = c.fields || {}; c.fields[d.fieldKey] = fill(d.fieldValue, c); }
        if (d.handoff) { c.paused = true; c.needsHuman = true; store.log('handoff', `${who(c)} wants to talk to a human`, { contactId: c.id }); }
        if (d.unsubscribe) c.unsubscribed = true;
        store.contacts.save(c);
        const s = store.settings();
        for (const t of d.addTags || []) if (t && !s.tags.includes(t)) s.tags.push(t);
        store.settingsCol.save(s);
        if (d.webhook) postWebhook(d.webhook, { event: 'flow_action', flow: flow.name, contact: publicContact(c) });
        // after a hand-off, still finish this flow (e.g. "I'll reply personally soon"), then stay quiet
        return run(flow, node.next, c, d.handoff ? { ...ctx, force: true } : ctx, depth + 1);
      }
      case 'delay': {
        const mult = { seconds: 1e3, minutes: 60e3, hours: 3600e3, days: DAY }[d.unit || 'minutes'] || 60e3;
        store.jobs.save({ id: store.newId(), at: Date.now() + Math.max(1, Number(d.amount) || 1) * mult, flowId: flow.id, nodeId: node.next, contactId: c.id, commentId: ctx.commentId, privateReplyUsed: ctx.privateReplyUsed });
        return;
      }
      case 'random': {
        const vs = (d.variants || []).filter(v => v.next);
        if (!vs.length) return;
        const total = vs.reduce((s, v) => s + (Number(v.weight) || 1), 0);
        let r = Math.random() * total;
        const pick = vs.find(v => (r -= (Number(v.weight) || 1)) < 0) || vs[0];
        return run(flow, pick.next, c, ctx, depth + 1);
      }
      case 'ai': {
        const reply = await aiReply(c, d.prompt);
        if (reply) await deliver(c, [{ text: reply.slice(0, 1000) }], ctx, { flowId: flow.id });
        return run(flow, node.next, c, ctx, depth + 1);
      }
      case 'goto': {
        const target = store.flows.get(d.flowId);
        if (target && target.id !== flow.id) return run(target, target.start, c, ctx, depth + 1);
        return;
      }
      default: return;
    }
  } catch (e) {
    ctx.error = e;
    store.log('error', `"${flow.name}" → ${who(c)}: ${e.message}`, { flowId: flow.id, contactId: c.id });
  }
}

async function checkRule(r, c) {
  const v = norm(r.value);
  switch (r.kind) {
    case 'tag': { const has = (c.tags || []).map(norm).includes(v); return r.op === 'not' ? !has : has; }
    case 'field': {
      const fv = norm(c.fields && c.fields[r.key]);
      if (r.op === 'empty') return !fv;
      if (r.op === 'filled') return Boolean(fv);
      if (r.op === 'contains') return fv.includes(v);
      return fv === v;
    }
    case 'follows': {
      const f = await ig.isFollower(c.id);
      if (f !== null) { c.follows = f; store.contacts.save(c); }
      const val = f === null ? Boolean(c.follows) : f;
      return r.op === 'not' ? !val : val;
    }
    default: return false;
  }
}

async function startFlow(flow, c, ctx = {}) {
  if (!flow || !flow.start) return;
  flow.stats = flow.stats || {};
  flow.stats.runs = (flow.stats.runs || 0) + 1;
  store.flows.save(flow);
  store.log('run', `"${flow.name}" started for ${who(c)}${ctx.reason ? ' (' + ctx.reason + ')' : ''}`, { flowId: flow.id, contactId: c.id });
  await run(flow, flow.start, c, ctx);
}

// ---------------- AI ----------------
async function aiReply(c, prompt) {
  const ai = store.settings().ai || {};
  if (!ai.apiKey) { store.log('error', 'AI step skipped: add an AI API key in Settings'); return ''; }
  const history = (c.messages || []).slice(-12).map(m => ({ role: m.dir === 'in' ? 'user' : 'assistant', content: m.text || '' })).filter(m => m.content);
  const system = [ai.instructions, prompt, 'You are replying in Instagram DMs. Be brief (under 80 words), friendly and human. Reply in the same language the person uses.'].filter(Boolean).join('\n\n');
  if (ig.DRY() && ai.apiKey === 'test') return 'AI: ' + ((history.filter(m => m.role === 'user').pop() || {}).content || '');
  try {
    const r = await fetch(ai.baseUrl.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ai.apiKey },
      body: JSON.stringify({ model: ai.model, messages: [{ role: 'system', content: system }, ...history], max_tokens: 300 }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error((j.error && j.error.message) || 'HTTP ' + r.status);
    return (j.choices && j.choices[0] && j.choices[0].message.content || '').trim();
  } catch (e) { store.log('error', 'AI reply failed: ' + e.message); return ''; }
}

// ---------------- helpers ----------------
const who = c => c.username ? '@' + c.username : (c.name || c.id);
const publicContact = c => ({ id: c.id, username: c.username, name: c.name, tags: c.tags, fields: c.fields, follows: c.follows });
function postWebhook(url, body) {
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .catch(e => store.log('error', 'Webhook failed: ' + e.message));
}

// ---------------- incoming: comments ----------------
async function onComment(v) {
  const fromId = v.from && String(v.from.id);
  if (!v.id || !fromId || fromId === ownId()) return;
  if (!store.once('c:' + v.id)) return;
  const mediaId = v.media && String(v.media.id);
  const { c, isNew } = getContact(fromId, { username: v.from.username, name: v.from.name });
  store.bumpDaily('comments');
  // "Next post" automations lock onto the first post published after they went live
  for (const f of store.flows.all()) {
    const t = f.trigger || {};
    if (!f.enabled || t.type !== 'comment' || t.posts !== 'next' || (t.mediaIds || []).length || !mediaId) continue;
    const ts = await ig.mediaTime(mediaId);
    if (ts && ts >= (t.nextAfter || 0) - 60e3) { t.mediaIds = [mediaId]; store.flows.save(f); store.log('system', `"${f.name}" is now attached to your new post`, { flowId: f.id }); }
  }
  const flow = findFlow('comment', v.text, mediaId);
  if (!flow) return;
  try { await fireComment(flow, c, isNew, v, mediaId); }
  catch (e) { if (!e.rateLimited) throw e; } // will be retried by the catch-up once Meta's limit resets
}

// The first message this automation sends (to tell if someone already got it some other way)
function firstText(flow) {
  const n = flow.nodes && flow.nodes[flow.start];
  return n && n.type === 'message' && n.data && n.data.text ? n.data.text.trim() : '';
}
function alreadyGot(flow, c) {
  const t = firstText(flow);
  return !!t && (c.messages || []).some(m => m.dir === 'out' && (m.text || '').trim() === t);
}

async function fireComment(flow, c, isNew, v, mediaId, { catchUp } = {}) {
  const key = `${flow.id}:${mediaId}`;
  c.fired = c.fired || [];
  // In catch-up, "marked as sent" only counts if the message really arrived (older failed sends get retried)
  const reallyGot = !firstText(flow) || alreadyGot(flow, c);
  if (catchUp && c.fired.includes(key) && !reallyGot) c.fired = c.fired.filter(k => k !== key);
  if (flow.trigger.oncePerUser !== false && c.fired.includes(key)) {
    if (!catchUp) store.log('skip', `${who(c)} already got "${flow.name}" on this post`, { flowId: flow.id });
    return false;
  }
  c.fired.push(key); if (c.fired.length > 300) c.fired.splice(0, 100);
  store.contacts.save(c);
  if (flow.trigger.oncePerUser !== false && alreadyGot(flow, c)) {
    store.log('skip', `${who(c)} already has "${flow.name}" (sent before)`, { flowId: flow.id }); return false;
  }
  if (isNew && !catchUp) enrich(c).catch(() => {}); // catch-up skips extras to save Meta's hourly API quota

  const replies = catchUp ? [] : (flow.trigger.publicReplies || []).filter(Boolean);
  const ctx = { commentId: v.id, reason: `${catchUp ? 'missed ' : ''}comment: "${(v.text || '').slice(0, 60)}"` };
  await startFlow(flow, c, ctx);
  if (ctx.error) {
    // Didn't go through: un-mark so the catch-up retries it (up to 3 times, unless Meta just said "slow down")
    const limited = RATE_CODES.includes(ctx.error.code);
    c.fired = (c.fired || []).filter(k => k !== key);
    c.tries = c.tries || {};
    if (!limited) c.tries[key] = (c.tries[key] || 0) + 1;
    store.contacts.save(c);
    if (limited) { pauseCatchUp(); throw Object.assign(new Error('rate limited'), { rateLimited: true }); }
    return false;
  }
  if (replies.length) {
    try { await ig.replyToComment(v.id, fill(replies[Math.floor(Math.random() * replies.length)], c)); store.bumpDaily('commentReplies'); }
    catch (e) { store.log('error', 'Public comment reply failed: ' + e.message, { flowId: flow.id }); }
  }
  return true;
}

// ---------------- catch-up: comments the webhook missed ----------------
// Instagram's webhook can miss comments (server asleep, automation paused at the time, Meta hiccups).
// Every few minutes we read the comments on each live post automation and send to anyone who
// should have got it but didn't. Instagram only allows a private reply within 7 days of the comment.
const catching = new Set(); let pausedUntil = 0;
const RATE_CODES = [4, 17, 32, 613]; // Meta's "too many requests" error codes
function pauseCatchUp() {
  if (pausedUntil > Date.now()) return;
  pausedUntil = Date.now() + 30 * 60e3;
  store.log('system', "Instagram's hourly limit reached. Missed comments will continue automatically in 30 min.");
}
// every workspace (timers) or just the current one (when a customer saves an automation)
async function catchUpAll() { for (const ws of store.workspaces()) if (!store.ensureSettings(ws).disabled) await store.runAs(ws, () => catchUp()).catch(() => {}); }
async function catchUp({ flowId } = {}) {
  const ws = store.currentWs();
  if (catching.has(ws)) return { busy: true };
  if (pausedUntil > Date.now()) return { paused: true, until: new Date(pausedUntil).toISOString() };
  catching.add(ws);
  const res = { checked: 0, sent: 0, flows: 0 };
  try {
    if (!ig.DRY() && !(store.settings().ig || {}).token && !(store.settings().fb || {}).token) return res;
    const weekAgo = Date.now() - 7 * DAY + 3600e3;
    for (const flow of store.flows.all()) {
      const t = flow.trigger || {};
      if (!flow.enabled || t.type !== 'comment' || !(t.mediaIds || []).length) continue;
      if (flowId && flow.id !== flowId) continue;
      res.flows++;
      for (const mediaId of t.mediaIds) {
        let comments;
        try { comments = await ig.listComments(mediaId); }
        catch (e) { store.log('error', `Couldn't read comments for "${flow.name}": ${e.message}`, { flowId: flow.id }); continue; }
        for (const cm of comments.slice().reverse()) { // oldest first
          const from = cm.from || {};
          const fromId = from.id && String(from.id);
          if (!fromId || fromId === ownId()) continue;
          if (cm.timestamp && new Date(cm.timestamp).getTime() < weekAgo) continue;
          if (!keywordHit(t, cm.text)) continue;
          const prev = store.contacts.get(fromId);
          const k = `${flow.id}:${mediaId}`;
          if (prev && (((prev.tries || {})[k] || 0) >= 3 || ((prev.fired || []).includes(k) && (!firstText(flow) || alreadyGot(flow, prev))))) continue;
          res.checked++;
          store.once('c:' + cm.id); // so a late webhook for this comment doesn't run it again
          const { c, isNew } = getContact(fromId, { username: from.username || cm.username, name: from.name });
          try { if (await fireComment(flow, c, isNew, cm, mediaId, { catchUp: true })) res.sent++; }
          catch (e) {
            if (e.rateLimited) { res.rateLimited = true; break; }
            store.log('error', `Catch-up send to ${who(c)} failed: ${e.message}`, { flowId: flow.id });
          }
          await sleep(1500); // gentle pace
        }
        if (res.rateLimited) break;
      }
      if (res.rateLimited) break;
    }
    if (res.sent) store.log('system', `Caught up on ${res.sent} missed comment${res.sent > 1 ? 's' : ''}`);
  } finally { catching.delete(ws); }
  return res;
}
if (!ig.DRY()) {
  setTimeout(() => catchUpAll().catch(() => {}), 30e3).unref();
  setInterval(() => catchUpAll().catch(() => {}), 10 * 60e3).unref();
}

// ---------------- incoming: DMs, buttons, story replies ----------------
async function onMessaging(ev) {
  const senderId = ev.sender && String(ev.sender.id);
  const recipientId = ev.recipient && String(ev.recipient.id);
  const msg = ev.message;

  // Echo = a message sent from our account (by this app or by you in the Instagram app)
  if (msg && msg.is_echo) {
    const c = recipientId && store.contacts.get(recipientId);
    const key = midKey(msg.mid);
    const recent = Date.now() - 60000;
    const already = c && (c.messages || []).some(m => m.dir === 'out' && (
      m.mid === msg.mid || (key && midKey(m.mid) === key) ||
      (msg.text && m.text === msg.text && new Date(m.at).getTime() > recent)));
    if (c && msg.mid && !already) {
      if (store.once('m:' + msg.mid)) addMessage(c, { dir: 'out', text: msg.text || '', kind: msg.text ? 'text' : 'media', mid: msg.mid, manual: true });
    }
    return;
  }
  if (!senderId || senderId === ownId()) return;
  if (msg && (msg.is_deleted || msg.is_unsupported)) return;
  // Ref links (ig.me/m.me ...?ref=<automation id>) arrive as a referral, alone or attached to a message or postback
  const ref = String((ev.referral && ev.referral.ref) || (msg && msg.referral && msg.referral.ref) || (ev.postback && ev.postback.referral && ev.postback.referral.ref) || '');
  const dedupeId = (msg && msg.mid) || (ev.postback && ev.postback.mid) || (ref ? `ref:${senderId}:${ev.timestamp || ''}:${ref}` : null);
  if (dedupeId && !store.once('m:' + dedupeId)) return;
  if (!msg && !ev.postback && !ref) return; // reads, reactions etc.
  if (ref && !msg && !ev.postback) {
    const { c } = getContact(senderId);
    c.lastInbound = new Date().toISOString(); store.contacts.save(c);
    if (!c.username) await enrich(c).catch(() => {});
    return startRef(ref, c);
  }

  const { c, isNew } = getContact(senderId);
  c.lastInbound = new Date().toISOString();
  c.unread = (c.unread || 0) + 1;
  if (isNew || (!c.username && !c.name)) await enrich(c).catch(() => {});

  const text = msg ? (msg.text || '') : (ev.postback.title || '');
  const isMention = msg && (msg.attachments || []).some(a => a.type === 'story_mention');
  const storyReply = msg && msg.reply_to && msg.reply_to.story;
  addMessage(c, { dir: 'in', text: isMention ? '📣 Mentioned you in their story' : text, kind: isMention ? 'story_mention' : (storyReply ? 'story_reply' : (msg && msg.attachments ? 'media' : 'text')), mid: dedupeId });
  store.bumpDaily('received');

  // Data deletion request (promised on the privacy page)
  if (msg && /^delete my data$/i.test(text.trim())) {
    store.contacts.remove(c.id);
    store.log('system', `Deleted all data for ${who(c)} at their request`);
    await ig.send(rcpt(c), { text: 'Done ✅ We deleted everything we had stored about you.' }).catch(() => {});
    return;
  }
  // Unsubscribe / resubscribe
  if (msg && /^(stop|unsubscribe)$/i.test(text.trim())) {
    c.unsubscribed = true; store.contacts.save(c);
    await ig.send(rcpt(c), { text: "You're unsubscribed from updates. Send START anytime to join again." }).catch(() => {});
    return;
  }
  if (msg && /^start$/i.test(text.trim()) && c.unsubscribed) { c.unsubscribed = false; store.contacts.save(c); }

  if (c.paused) return; // a human has taken over this chat
  if (ref && await startRef(ref, c)) return;

  // Button taps / quick replies / ice breakers
  const payload = (ev.postback && ev.postback.payload) || (msg && msg.quick_reply && msg.quick_reply.payload) || '';
  if (payload) {
    const [kind, flowId, nodeId, id] = payload.split('|');
    const flow = store.flows.get(flowId);
    if (kind === 'IB' && flow) return startFlow(flow, c, { reason: 'conversation starter' });
    if (flow && flow.nodes && flow.nodes[nodeId]) {
      const node = flow.nodes[nodeId];
      if (node.type === 'input') return answerInput(flow, node, c, text);
      const item = [...(node.data.buttons || []), ...(node.data.quick || [])].find(b => b.id === id);
      c.session = null; store.contacts.save(c);
      flow.stats = flow.stats || {}; flow.stats.clicks = (flow.stats.clicks || 0) + 1; store.flows.save(flow);
      bumpNodeClick(flow, nodeId, id);
      store.bumpDaily('clicks');
      if (item && item.next) return run(flow, item.next, c, {}, 1);
      return;
    }
  }

  // Waiting for something from this person?
  const s = c.session;
  if (s && Date.now() - s.at < 7 * DAY) {
    const flow = store.flows.get(s.flowId);
    if (flow && s.kind === 'resume') { c.session = null; store.contacts.save(c); return run(flow, s.nodeId, c, {}, 1); }
    if (flow && s.kind === 'input') return answerInput(flow, flow.nodes[s.nodeId], c, text);
  }

  // Which automation fits?
  let flow = null, reason = '';
  if (isMention) { flow = findFlow('story_mention'); reason = 'story mention'; }
  else if (storyReply) { flow = findFlow('story_reply', text); reason = 'story reply'; }
  else { flow = findFlow('dm', text); reason = `DM: "${text.slice(0, 60)}"`; }
  if (!flow && isNew) { flow = findFlow('welcome'); reason = 'first message'; }
  if (!flow && !isMention) {
    const last = c.lastDefaultAt ? Date.now() - c.lastDefaultAt : Infinity;
    if (last > 12 * 3600e3) {
      const ds = store.settings().defaultReply || {};
      const df = findFlow('default');
      if (df) { flow = df; reason = 'default reply'; }
      else if (ds.mode === 'ai' && store.settings().ai && store.settings().ai.apiKey) {
        c.lastDefaultAt = Date.now(); store.contacts.save(c);
        const reply = await aiReply(c, '');
        if (reply) await deliver(c, [{ text: reply }], {}, { flowId: 'ai' });
        return;
      }
      if (flow) { c.lastDefaultAt = Date.now(); store.contacts.save(c); }
    }
  }
  if (flow) return startFlow(flow, c, { reason });
}

async function startRef(ref, c) {
  const flow = store.flows.get(String(ref).split(/[|:]/)[0]);
  if (!flow || !flow.enabled) return false;
  flow.stats = flow.stats || {}; flow.stats.refStarts = (flow.stats.refStarts || 0) + 1; store.flows.save(flow);
  await startFlow(flow, c, { reason: 'ref link' });
  return true;
}

function bumpNodeClick(flow, nodeId, btnId) {
  const n = flow.nodes[nodeId];
  if (!n) return;
  n.clicks = n.clicks || {};
  n.clicks[btnId] = (n.clicks[btnId] || 0) + 1;
  store.flows.save(flow);
}

async function answerInput(flow, node, c, text) {
  if (!node) { c.session = null; store.contacts.save(c); return; }
  const d = node.data || {};
  let value = String(text || '').trim();
  let ok = Boolean(value);
  if (d.kind === 'email') { const m = value.match(EMAIL_RE); ok = Boolean(m); if (m) value = m[0].toLowerCase(); }
  else if (d.kind === 'phone') { const m = value.match(PHONE_RE); ok = Boolean(m); if (m) value = m[0].replace(/[\s-]/g, ''); }
  else if (d.kind === 'number') { const m = value.match(/-?\d+(\.\d+)?/); ok = Boolean(m); if (m) value = m[0]; }
  const tries = (c.session && c.session.tries) || 0;
  if (!ok && tries < 1) {
    c.session = { kind: 'input', flowId: flow.id, nodeId: node.id, tries: tries + 1, at: Date.now() };
    store.contacts.save(c);
    const retry = d.retry || (d.kind === 'email' ? "Hmm, that doesn't look like an email 🤔 Try again like name@example.com" : d.kind === 'phone' ? 'Please send a valid phone number 📱' : 'Please try again 🙂');
    await deliver(c, [{ text: fill(retry, c) }], {}, { flowId: flow.id }).catch(e => store.log('error', e.message));
    return;
  }
  c.session = null;
  if (ok && d.field) {
    c.fields = c.fields || {};
    c.fields[d.field] = value;
    const s = store.settings();
    if (!s.fields.includes(d.field)) { s.fields.push(d.field); store.settingsCol.save(s); }
    store.bumpDaily('leads');
    flow.stats = flow.stats || {}; flow.stats.inputs = (flow.stats.inputs || 0) + 1; store.flows.save(flow);
    store.log('lead', `${who(c)} shared ${d.field}: ${value}`, { flowId: flow.id, contactId: c.id });
    const hook = store.settings().webhookUrl;
    if (hook) postWebhook(hook, { event: 'field_saved', field: d.field, value, flow: flow.name, contact: publicContact(c) });
  }
  store.contacts.save(c);
  return run(flow, node.next, c, {}, 1);
}

// ---------------- webhook entry ----------------
// Which workspace connected this Facebook Page
function wsForPage(pageId) {
  pageId = String(pageId || '');
  if (!pageId) return null;
  for (const ws of store.workspaces()) {
    const s = store.ensureSettings(ws);
    if (s.disabled) continue;
    if (s.fb && String(s.fb.pageId || '') === pageId && s.fb.token) return ws;
  }
  return null;
}
// Facebook Page events, reshaped into the Instagram format the rest of the engine uses
async function onFacebookEntry(entry) {
  const page = String(entry.id);
  const uid = id => {
    id = String(id || '');
    if (id === page) return page;
    const known = store.contacts.all().find(x => x.psid === id);
    return known ? known.id : 'fb_' + id;
  };
  for (const ch of entry.changes || []) {
    const v = ch.value || {};
    if (ch.field !== 'feed' || v.item !== 'comment' || v.verb !== 'add' || !v.from || String(v.from.id) === page) continue;
    await onComment({ id: v.comment_id, text: v.message || '', from: { id: 'fb_' + v.from.id, name: v.from.name }, media: { id: v.post_id } })
      .catch(e => store.log('error', 'Facebook comment handler: ' + e.message));
  }
  for (const ev of entry.messaging || []) {
    const e2 = { ...ev, sender: { id: uid(ev.sender && ev.sender.id) }, recipient: { id: uid(ev.recipient && ev.recipient.id) } };
    if (e2.sender.id === page && !(ev.message && ev.message.is_echo)) continue;
    await onMessaging(e2).catch(e => store.log('error', 'Messenger handler: ' + e.message));
  }
}

// Which workspace connected this WhatsApp number
function wsForWa(phoneId) {
  phoneId = String(phoneId || '');
  if (!phoneId) return null;
  for (const ws of store.workspaces()) {
    const s = store.ensureSettings(ws);
    if (s.disabled) continue;
    if (s.wa && String(s.wa.phoneId || '') === phoneId && s.wa.token) return ws;
  }
  return null;
}
// WhatsApp messages, reshaped into the Messenger format the engine uses
async function onWhatsAppValue(v) {
  const names = {};
  for (const ct of v.contacts || []) names[ct.wa_id] = ct.profile && ct.profile.name;
  for (const m of v.messages || []) {
    const sender = { id: 'wa_' + m.from };
    if (names[m.from]) { const { c } = getContact(sender.id, { name: names[m.from] }); c.ch = 'wa'; if (!c.name) c.name = names[m.from]; store.contacts.save(c); }
    const br = m.interactive && (m.interactive.button_reply || m.interactive.list_reply);
    let ev;
    if (br) ev = { sender, recipient: { id: 'wa' }, timestamp: m.timestamp, postback: { mid: m.id, payload: br.id, title: br.title } };
    else if (m.button) ev = { sender, recipient: { id: 'wa' }, timestamp: m.timestamp, postback: { mid: m.id, payload: m.button.payload, title: m.button.text } };
    else {
      const text = (m.text && m.text.body) || (m.image && m.image.caption) || '';
      ev = { sender, recipient: { id: 'wa' }, timestamp: m.timestamp, message: { mid: m.id, text, ...(m.type !== 'text' && !text ? { attachments: [{ type: m.type }] } : {}) } };
    }
    await onMessaging(ev).catch(e => store.log('error', 'WhatsApp handler: ' + e.message));
  }
}

async function handleWebhook(body) {
  if (body && body.object === 'whatsapp_business_account') {
    for (const entry of body.entry || []) for (const ch of entry.changes || []) {
      const v = ch.value || {}, ws = ch.field === 'messages' && wsForWa(v.metadata && v.metadata.phone_number_id);
      if (ws) await store.runAs(ws, () => onWhatsAppValue(v));
    }
    return;
  }
  if (!body || (body.object !== 'instagram' && body.object !== 'page')) return;
  for (const entry of body.entry || []) {
    const fbWs = body.object === 'page' ? wsForPage(entry.id) : null;
    if (fbWs) { await store.runAs(fbWs, () => onFacebookEntry(entry)); continue; }
    // Each customer's Instagram account belongs to one workspace; events for accounts nobody connected are ignored
    const ws = wsForIg(entry.id);
    if (!ws) continue;
    await store.runAs(ws, async () => {
      for (const ch of entry.changes || []) {
        if (ch.field === 'comments' || ch.field === 'live_comments') await onComment(ch.value || {}).catch(e => store.log('error', 'Comment handler: ' + e.message));
      }
      for (const ev of entry.messaging || []) await onMessaging(ev).catch(e => store.log('error', 'Message handler: ' + e.message));
    });
  }
}

// ---------------- delayed steps ----------------
let ticking = false;
async function tick() {
  if (ticking) return; ticking = true;
  try {
    for (const ws of store.workspaces()) if (!store.ensureSettings(ws).disabled) await store.runAs(ws, async () => {
      const due = store.jobs.all().filter(j => j.at <= Date.now());
      for (const j of due) {
        store.jobs.remove(j.id);
        const flow = store.flows.get(j.flowId), c = store.contacts.get(j.contactId);
        if (flow && c) await run(flow, j.nodeId, c, { commentId: j.commentId, privateReplyUsed: j.privateReplyUsed }, 1);
      }
    });
  } finally { ticking = false; }
}
setInterval(() => tick().catch(() => {}), 5000).unref();

// ---------------- broadcasts ----------------
function audience(b) {
  return store.contacts.all().filter(c => {
    if (c.unsubscribed || !inWindow(c)) return false;
    const tags = b.tags || [];
    if (!tags.length) return true;
    return b.tagMatch === 'all' ? tags.every(t => (c.tags || []).includes(t)) : tags.some(t => (c.tags || []).includes(t));
  });
}
async function sendBroadcast(b) {
  const list = audience(b);
  b.status = 'sending'; b.total = list.length; b.sent = 0; b.failed = 0; b.startedAt = new Date().toISOString();
  store.broadcasts.save(b);
  const flow = b.flowId ? store.flows.get(b.flowId) : null;
  for (const c of list) {
    try {
      if (flow) await run(flow, flow.start, c, { force: false });
      else {
        const node = { id: 'b_' + b.id, type: 'message', data: { text: b.text, image: b.image, buttons: b.linkUrl ? [{ id: 'l', type: 'url', title: b.buttonTitle || 'Open', url: b.linkUrl }] : [] } };
        await deliver(c, buildMessage({ id: 'broadcast' }, node, c), {}, { flowId: 'broadcast' });
      }
      b.sent++;
    } catch (e) { b.failed++; store.log('error', `Broadcast to ${who(c)} failed: ${e.message}`); }
    store.broadcasts.save(b);
    await sleep(ig.DRY() ? 0 : 350);
  }
  b.status = 'sent'; b.finishedAt = new Date().toISOString();
  store.broadcasts.save(b);
  store.log('broadcast', `Broadcast "${b.name}" sent to ${b.sent} people`);
}

// Manual message from Live Chat
async function sendManual(c, text) {
  await deliver(c, [{ text }], {}, { flowId: 'manual' });
  c.unread = 0; store.contacts.save(c);
}

module.exports = { PLANS, planId, planOf, dmsThisMonth, catchUp, catchUpAll, handleWebhook, startFlow, sendBroadcast, audience, sendManual, inWindow, keywordHit, tick, bumpNodeClick, fill };
