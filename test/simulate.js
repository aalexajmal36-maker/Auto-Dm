// End-to-end test: runs the real server in DRY_RUN mode and plays fake Instagram events through it.
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const vm = require('vm');

const PORT = 3977, BASE = `http://localhost:${PORT}`;
const dataDir = process.env.SIM_DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'flowdm-'));
const env = { ...process.env, PORT, DRY_RUN: 'true', DATA_DIR: dataDir, IG_USER_ID: 'ME', IG_USERNAME: 'designwale', PUBLIC_URL: 'https://flowdm.test', IG_APP_SECRET: '', ADMIN_PASSWORD: '', MONGODB_URI: '', RAZORPAY_KEY_ID: 'rzp_test_dry', RAZORPAY_KEY_SECRET: 'drysecret', RAZORPAY_WEBHOOK_SECRET: 'whsec' };
const srv = spawn('node', [path.join(__dirname, '..', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
srv.stdout.on('data', d => { out += d; });
srv.stderr.on('data', d => { process.stderr.write(d); });

// load the browser templates
const ctx = { window: {}, Math }; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'templates.js'), 'utf8'), ctx);
const T = key => ctx.window.TEMPLATES.find(t => t.key === key).build();
const qctx = { window: {}, esc: x => x, Math, Object, JSON, Number, String }; vm.createContext(qctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'quick.js'), 'utf8') + ';this.Q=Quick;this.D=QUICK_DEFAULTS;', qctx);

const sleep = ms => new Promise(r => setTimeout(r, ms));
let cookie = '';
async function req(method, url, body, follow = true) {
  const r = await fetch(BASE + url, { method, redirect: follow ? 'follow' : 'manual', headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc && sc.startsWith('fdm=')) cookie = sc.split(';')[0];
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, body: j, headers: r.headers };
}
const hook = b => req('POST', '/webhook', b);
const comment = (id, text, from, user, media = 'm1') => ({ object: 'instagram', entry: [{ id: 'ME', changes: [{ field: 'comments', value: { id, text, from: { id: from, username: user }, media: { id: media } } }] }] });
const dm = (mid, from, message) => ({ object: 'instagram', entry: [{ id: 'ME', messaging: [{ sender: { id: from }, recipient: { id: 'ME' }, timestamp: Date.now(), message: { mid, ...message } }] }] });
const postback = (mid, from, payload, title) => ({ object: 'instagram', entry: [{ id: 'ME', messaging: [{ sender: { id: from }, recipient: { id: 'ME' }, postback: { mid, payload, title } }] }] });
const sends = () => out.split('\n').filter(l => l.includes('[DRY_RUN] POST'));
const last = (n = 1) => sends().slice(-n).join('\n');
let fails = 0;
const check = (name, cond) => { console.log((cond ? '✅' : '❌') + ' ' + name); if (!cond) fails++; };
const payloadOf = (line, kind = 'B') => { const m = line.match(new RegExp(`"(${kind}\\|[^"]+)"`)); return m && m[1]; };

(async () => {
  await sleep(900);
  // ---- auth ----
  check('first run asks to create a password', (await req('GET', '/api/auth/status')).body.needsSetup === true);
  check('API locked before login', (await req('GET', '/api/flows')).status === 401);
  check('create password', (await req('POST', '/api/auth/setup', { password: 'secret123' })).status === 200);
  cookie = ''; check('wrong password rejected', (await req('POST', '/api/auth/login', { password: 'nope' })).status === 401);
  check('login', (await req('POST', '/api/auth/login', { password: 'secret123' })).status === 200);
  const settings = (await req('GET', '/api/settings')).body;
  check('webhook verify with generated token', (await req('GET', `/webhook?hub.mode=subscribe&hub.verify_token=${settings.verifyToken}&hub.challenge=42`)).body === 42);

  // ---- create automations from templates ----
  const mk = async (key, patch = {}) => { const f = T(key); Object.assign(f, patch); f.enabled = true; return (await req('POST', '/api/flows', f)).body; };
  const link = T('comment_link');
  Object.values(link.nodes).forEach(n => (n.data.buttons || []).forEach(b => { if (b.type === 'url') b.url = 'https://gumroad.com/kit'; }));
  link.enabled = true;
  const fLink = (await req('POST', '/api/flows', link)).body;
  const em = T('comment_email');
  Object.values(em.nodes).forEach(n => (n.data.buttons || []).forEach(b => { if (b.type === 'url') b.url = 'https://x.com/free'; }));
  em.enabled = true;
  const fEmail = (await req('POST', '/api/flows', em)).body;
  const fWelcome = await mk('welcome');
  const fMention = await mk('story_mention');
  const fLead = await mk('lead_qualify');
  check('templates saved as automations', [fLink, fEmail, fWelcome, fMention, fLead].every(f => f.id && f.start));

  // ---- 1. comment → private reply with button → tap → link ----
  await hook(comment('c1', 'Send LINK please', 'u1', 'riya'));
  await hook(comment('c1', 'Send LINK please', 'u1', 'riya')); // duplicate delivery from Meta
  await sleep(200);
  const pr = sends().filter(l => l.includes('"comment_id":"c1"'));
  check('comment keyword → exactly one private reply', pr.length === 1);
  check('private reply has a postback button', pr[0] && pr[0].includes('"template_type":"button"') && pr[0].includes('B|'));
  check('public reply posted under the comment', sends().some(l => l.includes('/c1/replies')));
  await hook(comment('c2', 'link link', 'u1', 'riya'));
  await sleep(100);
  check('same person, same post → not sent twice', !sends().some(l => l.includes('"comment_id":"c2"')));
  await hook(comment('c3', 'blinking lights', 'u9', 'zed'));
  await hook(comment('c4', 'LINK', 'ME', 'me'));
  await sleep(100);
  check('partial word & own comments ignored', !sends().some(l => /"comment_id":"c[34]"/.test(l)));
  await hook(postback('p1', 'u1', payloadOf(pr[0]), 'Send me the link'));
  await sleep(150);
  const linkMsg = last();
  check('button tap → next message to user id', linkMsg.includes('"recipient":{"id":"u1"}') && linkMsg.includes('web_url'));
  const tracked = (linkMsg.match(/https:\/\/flowdm\.test\/r\/[^"]+/) || [])[0];
  check('link is tracked', Boolean(tracked));
  const r = await req('GET', tracked.replace('https://flowdm.test', ''), null, false);
  check('tracked link redirects to real URL', r.status === 302 && r.headers.get('location') === 'https://gumroad.com/kit');
  const fl = (await req('GET', '/api/flows/' + fLink.id)).body;
  check('flow stats: runs, sent, clicks', fl.stats.runs === 1 && fl.stats.sent === 2 && fl.stats.clicks >= 2);

  // ---- 2. comment → email → link ----
  await hook(comment('c5', 'FREE pls', 'u2', 'aman'));
  await sleep(150);
  const pr2 = sends().find(l => l.includes('"comment_id":"c5"'));
  await hook(postback('p2', 'u2', payloadOf(pr2), 'Yes, send it!'));
  await sleep(150);
  check('asks for email', last().includes("best email"));
  await hook(dm('d1', 'u2', { text: 'nope' }));
  await sleep(150);
  check('invalid email → retry message', last().includes("doesn't look like an email"));
  await hook(dm('d2', 'u2', { text: 'sure: Aman@Mail.com' }));
  await sleep(200);
  check('valid email → thanks + link', last().includes('Thanks') && last().includes('web_url'));
  const aman = (await req('GET', '/api/contacts/u2')).body;
  check('email saved + tag added', aman.fields.email === 'aman@mail.com' && aman.tags.includes('lead'));

  // ---- 3. welcome menu + quick replies + human handoff ----
  await hook(dm('d3', 'u3', { text: 'hi there' }));
  await sleep(150);
  const wl = last();
  check('first DM → welcome menu with quick replies', wl.includes('quick_replies') && wl.includes('Talk to a human'));
  const qHuman = (wl.match(/"(Q\|[^"]+)"/g) || []).map(s => s.slice(1, -1))[2];
  await hook(dm('d4', 'u3', { text: 'Talk to a human', quick_reply: { payload: qHuman } }));
  await sleep(150);
  check('quick reply → handoff message', last().includes('reply personally'));
  const u3 = (await req('GET', '/api/contacts/u3')).body;
  check('contact paused & flagged for human', u3.paused && u3.needsHuman);
  const before = sends().length;
  await hook(dm('d5', 'u3', { text: 'price?' }));
  await sleep(100);
  check('bot stays quiet while paused', sends().length === before);
  check('manual reply from Live Chat', (await req('POST', '/api/contacts/u3/send', { text: 'Hey! Ajmal here 👋' })).status === 200 && last().includes('Ajmal here'));
  const chat = (await req('GET', '/api/contacts/u3')).body;
  check('chat history has in + out messages', chat.messages.filter(m => m.dir === 'in').length === 3 && chat.messages.some(m => m.flowId === 'manual'));

  // ---- 4. lead qualifier (DM keyword, 3 inputs, quick reply answer) ----
  await hook(dm('d6', 'u4', { text: 'I want to hire you' }));
  await sleep(120);
  check('DM keyword starts qualifier', last().includes("What's your name"));
  await hook(dm('d7', 'u4', { text: 'Neha' })); await sleep(120);
  check('uses saved field in next question', last().includes('Nice to meet you Neha'));
  await hook(dm('d8', 'u4', { text: 'neha@studio.in' })); await sleep(120);
  const bq = last();
  const qBudget = (bq.match(/"(Q\|[^"]+)"/g) || []).map(s => s.slice(1, -1))[1];
  await hook(dm('d9', 'u4', { text: '₹25k–1L', quick_reply: { payload: qBudget } })); await sleep(200);
  const neha = (await req('GET', '/api/contacts/u4')).body;
  check('all answers saved', neha.fields.full_name === 'Neha' && neha.fields.email === 'neha@studio.in' && neha.fields.budget === '₹25k–1L');
  check('tagged client-lead and handed off', neha.tags.includes('client-lead') && neha.needsHuman);

  // ---- 5. story mention ----
  await hook(dm('d10', 'u5', { attachments: [{ type: 'story_mention', payload: { url: 'x' } }] })); await sleep(120);
  check('story mention → thank-you', last().includes('shoutout'));

  // ---- 6. comment flow without a button: second message waits for their reply ----
  const two = { name: 'Two msgs', enabled: true, trigger: { type: 'comment', keywords: ['course'], match: 'contains', posts: 'all' }, nodes: {
    a: { id: 'a', type: 'message', x: 0, y: 0, data: { text: 'First!' }, next: 'b' },
    b: { id: 'b', type: 'message', x: 0, y: 0, data: { text: 'Second!' }, next: null } }, start: 'a' };
  await req('POST', '/api/flows', two);
  await hook(comment('c6', 'course?', 'u6', 'kabir')); await sleep(120);
  check('first bubble sent as private reply', last().includes('"comment_id":"c6"') && last().includes('First!'));
  await hook(dm('d11', 'u6', { text: 'ok' })); await sleep(120);
  check('rest of flow resumes when they reply', last().includes('Second!') && last().includes('"id":"u6"'));

  // ---- 7. delay + condition + random + AI ----
  await req('PUT', '/api/settings', { ai: { apiKey: 'test', model: 'x', baseUrl: 'https://x' }, defaultReply: { mode: 'ai' } });
  const complex = { name: 'Complex', enabled: true, trigger: { type: 'dm', keywords: ['vip'], match: 'contains' }, nodes: {
    s: { id: 's', type: 'action', data: { addTags: ['vip'] }, next: 'c' },
    c: { id: 'c', type: 'condition', data: { match: 'all', rules: [{ kind: 'tag', op: 'is', value: 'vip' }] }, yes: 'd', no: null },
    d: { id: 'd', type: 'delay', data: { amount: 1, unit: 'seconds' }, next: 'r' },
    r: { id: 'r', type: 'random', data: { variants: [{ id: 'v1', weight: 1, next: 'm' }, { id: 'v2', weight: 1, next: 'm' }] } },
    m: { id: 'm', type: 'message', data: { text: 'VIP after delay {first_name}' }, next: 'ai' },
    ai: { id: 'ai', type: 'ai', data: { prompt: '' } } }, start: 's' };
  await req('POST', '/api/flows', complex);
  await hook(dm('d12', 'u7', { text: 'vip access' })); await sleep(300);
  check('delay holds the next step', !sends().some(l => l.includes('VIP after delay')));
  await sleep(6500);
  check('condition + randomizer + delayed message ran', sends().some(l => l.includes('VIP after delay')));
  check('AI step replied', sends().some(l => l.includes('AI: vip access')));
  await hook(dm('d13', 'u8', { text: 'random question about fonts' })); await sleep(200);
  check('welcome wins for a new person', last().includes('What can I help you with'));
  await hook(dm('d14', 'u8', { text: 'and another question' })); await sleep(200);
  check('AI default reply when nothing matches', last().includes('AI: and another question'));

  // ---- 8. broadcast to tagged people in 24h window ----
  const est = (await req('POST', '/api/broadcasts/estimate', { tags: ['lead'], tagMatch: 'any' })).body.count;
  check('broadcast audience = tagged & in window', est === 1);
  await req('POST', '/api/broadcasts', { name: 'Drop', text: 'New kit {first_name}!', linkUrl: 'https://x.com/new', buttonTitle: 'Get it', tags: ['lead'] }); await sleep(300);
  const bc = (await req('GET', '/api/broadcasts')).body[0];
  check('broadcast sent', bc.status === 'sent' && bc.sent === 1 && last().includes('"id":"u2"'));

  // ---- 9. unsubscribe & data deletion ----
  await hook(dm('d15', 'u2', { text: 'STOP' })); await sleep(120);
  check('STOP unsubscribes', (await req('GET', '/api/contacts/u2')).body.unsubscribed === true);
  check('unsubscribed excluded from broadcasts', (await req('POST', '/api/broadcasts/estimate', { tags: ['lead'] })).body.count === 0);
  await hook(dm('d16', 'u5', { text: 'delete my data' })); await sleep(120);
  check('"delete my data" removes contact', (await req('GET', '/api/contacts/u5')).status === 404);

  // ---- Quick Automation: next post + email + follow-up if no click ----
  const qc = qctx.D(); qc.posts = 'next'; qc.keywords = ['GUIDE']; qc.email.on = true; qc.followUp.on = true; qc.followUp.hours = 1;
  qc.final.links = [{ title: 'Get guide', url: 'https://x.com/guide' }, { title: 'YouTube', url: 'https://youtube.com/@x' }];
  check('quick: blocks Go Live without problems only when valid', qctx.Q.problems(qc).length === 0 && qctx.Q.problems(qctx.D()).length > 0);
  let qf = (await req('POST', '/api/flows', { name: 'Quick', quick: qc, trigger: { type: 'comment', posts: 'next', keywords: ['GUIDE'], match: 'contains', publicReplies: qc.publicReplies } })).body;
  qf = (await req('PUT', '/api/flows/' + qf.id, { enabled: true, quick: qc, trigger: { type: 'comment', posts: 'next', keywords: ['GUIDE'], match: 'contains', publicReplies: qc.publicReplies }, ...qctx.Q.compile(qc, qf.id) })).body;
  check('quick: saved with next-post trigger', qf.trigger.posts === 'next' && qf.trigger.nextAfter > 0 && qf.start === 'q_open');
  await hook(comment('qc1', 'guide please', 'q1', 'meera', 'newpost')); await sleep(200);
  const qp = sends().find(l => l.includes('"comment_id":"qc1"'));
  check('quick: next post locks onto new post + opening DM', Boolean(qp) && (await req('GET', '/api/flows/' + qf.id)).body.trigger.mediaIds[0] === 'newpost');
  await hook(postback('qp1', 'q1', payloadOf(qp), 'Send me the link')); await sleep(150);
  check('quick: asks for email', last().includes('best email'));
  await hook(dm('qd1', 'q1', { text: 'meera@x.com' })); await sleep(200);
  check('quick: sends message with 2 link buttons', last().includes('Get guide') && last().includes('YouTube'));
  const job = (await req('GET', '/api/overview')).status === 200;
  check('quick: follow-up scheduled', job);
  await hook(comment('qc2', 'GUIDE', 'q2', 'ravi', 'oldpost')); await sleep(150);
  check('quick: other posts ignored after locking', !sends().some(l => l.includes('"comment_id":"qc2"')));

  // ---- Quick: text-only DM straight from the comment (no opening, no link) ----
  const qt = qctx.D(); qt.posts = 'all'; qt.keywords = ['Prompt']; qt.opening.on = false; qt.final.links = []; qt.final.text = 'Find 50 potential clients… (your prompt here)';
  check('quick: text-only is valid', qctx.Q.problems(qt).length === 0);
  let qtf = (await req('POST', '/api/flows', { name: 'Prompt', quick: qt, trigger: { type: 'comment', posts: 'all', keywords: ['Prompt'], match: 'contains' } })).body;
  await req('PUT', '/api/flows/' + qtf.id, { enabled: true, quick: qt, trigger: { type: 'comment', posts: 'all', keywords: ['Prompt'], match: 'contains' }, ...qctx.Q.compile(qt, qtf.id) });
  await hook(comment('qt1', 'Prompt', 'q9', 'sana', 'p9')); await sleep(150);
  check('quick: comment "Prompt" → prompt text sent directly as DM', last().includes('"comment_id":"qt1"') && last().includes('Find 50 potential clients') && last().includes('"text"'));

  // ---- events for another account linked to the same app are ignored ----
  const before2 = sends().length;
  await hook({ object: 'instagram', entry: [{ id: 'OTHER', messaging: [{ sender: { id: 'u77' }, recipient: { id: 'OTHER' }, message: { mid: 'x1', text: 'hire' } }] }] }); await sleep(120);
  check('ignores events for other linked accounts', sends().length === before2 && (await req('GET', '/api/contacts/u77')).status === 404);

  // ---- 9b. catch-up: comments the webhook missed ----
  const ago = h => new Date(Date.now() - h * 3600e3).toISOString();
  fs.writeFileSync(path.join(dataDir, 'fake-comments.json'), JSON.stringify({ cu1: [
    { id: 'k1', text: 'Prompt', timestamp: ago(2), from: { id: 'lok', username: 'lokesh' } },        // missed → send
    { id: 'k2', text: 'nice reel', timestamp: ago(1), from: { id: 'nn', username: 'nina' } },         // no keyword → skip
    { id: 'k3', text: 'Prompt', timestamp: ago(24 * 9), from: { id: 'old', username: 'olduser' } },   // older than 7 days → skip
    { id: 'k4', text: 'Prompt pls', timestamp: ago(1), from: { id: 'ME', username: 'me' } },          // own comment → skip
  ] }));
  const cuQ = { ...qt, posts: 'specific', mediaIds: ['cu1'] };
  let cuf = (await req('POST', '/api/flows', { name: 'Catch', quick: cuQ, trigger: { type: 'comment', posts: 'specific', mediaIds: ['cu1'], keywords: ['Prompt'], match: 'contains' } })).body;
  await req('PUT', '/api/flows/' + cuf.id, { enabled: true, quick: cuQ, trigger: { type: 'comment', posts: 'specific', mediaIds: ['cu1'], keywords: ['Prompt'], match: 'contains', publicReplies: ['Sent!'] }, ...qctx.Q.compile(cuQ, cuf.id) });
  await sleep(4500);
  check('catch-up: missed comment gets the DM when automation goes live', sends().filter(l => l.includes('"comment_id":"k1"')).length === 1);
  check('catch-up: skips non-keyword, >7 days old and own comments', !sends().some(l => /"comment_id":"k[234]"/.test(l)));
  check('catch-up: saves API quota (no public reply on old comments)', !sends().some(l => l.includes('/k1/replies')));
  const again = (await req('POST', '/api/catchup', {})).body; await sleep(200);
  check('catch-up: running again sends nothing twice', again.sent === 0 && sends().filter(l => l.includes('"comment_id":"k1"')).length === 1);
  await hook(comment('k1', 'Prompt', 'lok', 'lokesh', 'cu1')); await sleep(150);
  check('catch-up: late webhook for same comment ignored', sends().filter(l => l.includes('"comment_id":"k1"')).length === 1);
  // someone who already got the prompt some other way (sent by hand) is not sent it again
  fs.writeFileSync(path.join(dataDir, 'fake-comments.json'), JSON.stringify({ cu1: [{ id: 'k5', text: 'Prompt', timestamp: ago(1), from: { id: 'u_manual', username: 'manual' } }] }));
  await hook(dm('dm_m', 'u_manual', { text: 'hi' })); await sleep(100);
  await req('POST', '/api/contacts/u_manual/send', { text: cuQ.final.text });
  await hook({ object: 'instagram', entry: [{ messaging: [{ sender: { id: 'ME' }, recipient: { id: 'u_manual' }, message: { mid: 'echo_m', text: cuQ.final.text, is_echo: true } }] }] }); await sleep(100);
  await req('POST', '/api/catchup', {}); await sleep(200);
  check('catch-up: person who already has the prompt is skipped', !sends().some(l => l.includes('"comment_id":"k5"')));

  // ---- 10. dashboard, CSV, echo, signature ----
  const ov = (await req('GET', '/api/overview')).body;
  check('dashboard numbers', ov.totals.contacts >= 6 && ov.totals.sent14 > 10 && ov.totals.leads14 >= 3 && ov.totals.clicks14 >= 1);
  const csv = (await req('GET', '/api/contacts.csv')).body;
  check('CSV export has emails', typeof csv === 'string' && csv.includes('neha@studio.in'));
  await hook({ object: 'instagram', entry: [{ messaging: [{ sender: { id: 'ME' }, recipient: { id: 'u4' }, message: { mid: 'e1', text: 'typed in IG app', is_echo: true } }] }] }); await sleep(100);
  check('messages you send from the Instagram app appear in Live Chat', (await req('GET', '/api/contacts/u4')).body.messages.some(m => m.text === 'typed in IG app'));
  // ---- customer accounts: Google / mobile login, separate workspaces ----
  const jar = {};
  async function as(who, method, url, body) {
    const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', cookie: jar[who] || '' }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc && /^fd[um]=/.test(sc)) jar[who] = sc.split(';')[0];
    const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
    return { status: r.status, body: j };
  }
  check('customer: not logged in → 401', (await as('A', 'GET', '/api/flows')).status === 401);
  const la = await as('A', 'POST', '/api/auth/firebase', { idToken: 'test:uidA:asha@gmail.com' });
  check('customer: Google login creates an account', la.status === 200 && la.body.ok && Boolean(jar.A));
  await as('B', 'POST', '/api/auth/firebase', { idToken: 'test:uidB::+919999999999' });
  check('customer: mobile OTP login works too', Boolean(jar.B));
  check('customer: starts with an empty workspace (no owner data)', (await as('A', 'GET', '/api/flows')).body.length === 0 && (await as('A', 'GET', '/api/contacts')).body.total === 0);
  const meA = (await as('A', 'GET', '/api/me')).body;
  check('customer: on the Free plan', meA.plan.id === 'free' && meA.plan.liveFlows === 3 && meA.owner === false && meA.user.email === 'asha@gmail.com');
  const cA = await as('A', 'POST', '/api/settings/token', { token: 'testig:IGA:asha.studio' });
  check('customer: connects their own Instagram', cA.status === 200 && cA.body.username === 'asha.studio');
  const cB = await as('B', 'POST', '/api/settings/token', { token: 'testig:IGA:asha.studio' });
  check('customer: same Instagram cannot be connected twice', cB.status === 400 && /already connected/.test(cB.body.error));
  const fA = (await as('A', 'POST', '/api/flows', { name: 'Asha guide', enabled: true, trigger: { type: 'comment', posts: 'all', keywords: ['guide'], match: 'contains' }, start: 'n1', nodes: { n1: { id: 'n1', type: 'message', data: { text: 'Here is Asha guide 🎁', buttons: [{ id: 'b1', title: 'Open', type: 'url', url: 'https://example.com/g' }] }, next: null } } })).body;
  check('customer: creates an automation', Boolean(fA.id));
  const ownerFlowsBefore = (await req('GET', '/api/flows')).body.length;
  await hook({ object: 'instagram', entry: [{ id: 'IGA', changes: [{ field: 'comments', value: { id: 'ca1', text: 'guide pls', from: { id: 'fanA', username: 'fan_of_asha' }, media: { id: 'pA' } } }] }] }); await sleep(200);
  check("customer: their Instagram comments run THEIR automation", sends().some(l => l.includes('"comment_id":"ca1"') && l.includes('Asha guide')));
  check('customer: the commenter lands in their contacts only', (await as('A', 'GET', '/api/contacts/fanA')).status === 200 && (await req('GET', '/api/contacts/fanA')).status === 404 && (await as('B', 'GET', '/api/contacts/fanA')).status === 404);
  check('owner: unaffected', (await req('GET', '/api/flows')).body.length === ownerFlowsBefore);
  check('customer: tracked link carries their workspace', sends().some(l => l.includes('"comment_id":"ca1"') && /\/r\/[^"]*&w=/.test(l)));
  const mkA = n => as('A', 'POST', '/api/flows', { name: 'F' + n, enabled: true, trigger: { type: 'dm', keywords: ['k' + n], match: 'contains' }, start: 'n1', nodes: { n1: { id: 'n1', type: 'message', data: { text: 'hi' }, next: null } } });
  await mkA(2); await mkA(3);
  const over = await mkA(4);
  check('Free plan: 4th live automation is blocked with upgrade message', over.status === 403 && over.body.upgrade === true);
  // ---- Plans & payments (Razorpay, mocked) ----
  const crypto2 = require('crypto'), sign = (k, d) => crypto2.createHmac('sha256', k).update(d).digest('hex');
  check('billing: starts on Free with payments ready', (await as('A', 'GET', '/api/billing')).body.plan === 'free' && (await as('A', 'GET', '/api/billing')).body.ready === true);
  check('billing: owner cannot subscribe', (await req('POST', '/api/billing/subscribe', { plan: 'pro' })).status === 400);
  const subA = (await as('A', 'POST', '/api/billing/subscribe', { plan: 'pro' })).body;
  check('billing: subscribe returns a Razorpay subscription', String(subA.subscriptionId).startsWith('sub_') && subA.key === 'rzp_test_dry');
  check('billing: fake payment signature rejected', (await as('A', 'POST', '/api/billing/verify', { razorpay_payment_id: 'pay_1', razorpay_subscription_id: subA.subscriptionId, razorpay_signature: 'nope' })).status === 400);
  const ver = await as('A', 'POST', '/api/billing/verify', { razorpay_payment_id: 'pay_1', razorpay_subscription_id: subA.subscriptionId, razorpay_signature: sign('drysecret', 'pay_1|' + subA.subscriptionId) });
  check('billing: real payment → Pro right away', ver.status === 200 && (await as('A', 'GET', '/api/me')).body.plan.id === 'pro');
  check('billing: Pro lifts the 3-automation limit', (await mkA(5)).status === 200);
  const rzHook = async (event, sub, secret = 'whsec') => { const raw = JSON.stringify({ event, payload: { subscription: { entity: sub } } }); const r = await fetch(BASE + '/webhook/razorpay', { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': sign(secret, raw) }, body: raw }); return r.status; };
  const end = Math.floor(Date.now() / 1000) + 40 * 86400;
  const subEnt = (status, extra = {}) => ({ id: subA.subscriptionId, status, current_end: end, paid_count: 2, notes: { ws: null, plan: 'pro' }, ...extra });
  const adm = (await req('GET', '/api/admin/customers')).body;
  const rowA = adm.customers.find(r => r.email === 'asha@gmail.com');
  check('admin: owner sees customers with plan', rowA && rowA.plan === 'pro' && adm.totals.paid >= 1 && adm.totals.mrr >= 99);
  check('admin: customers cannot open admin', (await as('A', 'GET', '/api/admin/customers')).status === 403);
  check('razorpay webhook: bad signature rejected', (await rzHook('subscription.charged', subEnt('active'), 'wrong')) === 400);
  const sA = subEnt('active'); sA.notes.ws = rowA.ws;
  check('razorpay webhook: renewal sets the next paid date', (await rzHook('subscription.charged', sA)) === 200 && await sleep(100) === undefined && Math.abs(Date.parse((await as('A', 'GET', '/api/billing')).body.planUntil) - end * 1000) < 2000);
  check('razorpay webhook: other subscriptions ignored', (await rzHook('subscription.halted', { ...sA, id: 'sub_other' })) === 200 && (await as('A', 'GET', '/api/billing')).body.status === 'active');
  check('billing: cancel keeps the plan until the end', (await as('A', 'POST', '/api/billing/cancel')).status === 200 && (await as('A', 'GET', '/api/billing')).body.cancelAtEnd === true && (await as('A', 'GET', '/api/me')).body.plan.id === 'pro');
  const rowB = (await req('GET', '/api/admin/customers')).body.customers.find(r => r.phone === '+919999999999');
  check('admin: manual upgrade to Business', (await req('POST', `/api/admin/customers/${rowB.uid}`, { plan: 'business', planUntil: '2099-01-31' })).status === 200 && (await as('B', 'GET', '/api/me')).body.plan.id === 'business');
  await req('POST', `/api/admin/customers/${rowB.uid}`, { planUntil: '2020-01-31' });
  check('plan past its paid date falls back to Free', (await as('B', 'GET', '/api/me')).body.plan.id === 'free');
  await req('POST', `/api/admin/customers/${rowB.uid}`, { disabled: true });
  check('admin: turned-off customer is logged out', (await as('B', 'GET', '/api/me')).status === 401);
  await req('POST', `/api/admin/customers/${rowB.uid}`, { disabled: false });
  check('admin: turn back on', (await as('B', 'GET', '/api/me')).status === 200);
  check('admin: save owner Google email', (await req('POST', '/api/admin/owner-emails', { emails: 'owner@example.com, bad' })).body.ownerEmails === 'owner@example.com');
  check('customer: logout ends the session', (await as('A', 'POST', '/api/auth/logout')).status === 200);

  // ---- Ref links & QR codes ----
  const links = (await req('GET', `/api/flows/${fLink.id}/links`)).body;
  check('share link for Instagram', links.links && links.links[0] && links.links[0].to === 'ig');
  const go = await req('GET', `/go/${fLink.id}?to=ig`, null, false);
  check('ref link opens ig.me with ref', go.status === 302 && go.headers.get('location') === `https://ig.me/m/designwale?ref=${fLink.id}`);
  check('QR code is an SVG', String((await req('GET', `/go/${fLink.id}/qr.svg?to=ig`)).body).startsWith('<svg'));
  await hook({ object: 'instagram', entry: [{ id: 'ME', messaging: [{ sender: { id: 'u77' }, recipient: { id: 'ME' }, timestamp: 1, referral: { ref: fLink.id, source: 'IG_ME', type: 'OPEN_THREAD' } }] }] });
  await sleep(200);
  check('opening a ref link starts that automation', sends().some(l => l.includes('"recipient":{"id":"u77"}') && l.includes('Thanks for commenting')));
  const lk2 = (await req('GET', `/api/flows/${fLink.id}/links`)).body;
  check('link opens and starts counted', lk2.stats.opens >= 1 && lk2.stats.starts >= 1);
  check('unknown ref link → 404', (await req('GET', '/go/nope?to=ig', null, false)).status === 404);

  // ---- Facebook Page: comment → Messenger private reply → button → link ----
  check('connect a Facebook Page', (await req('POST', '/api/facebook/test-connect', { pageId: '555', name: 'Design Wale Bhaiya' })).status === 200);
  check('settings show the Page', ((await req('GET', '/api/settings')).body.connection.facebook || {}).name === 'Design Wale Bhaiya');
  const fbComment = (cid, text, from, name) => ({ object: 'page', entry: [{ id: '555', changes: [{ field: 'feed', value: { item: 'comment', verb: 'add', comment_id: cid, post_id: '555_111', message: text, from: { id: from, name } } }] }] });
  await hook(fbComment('111_9', 'LINK please', '901', 'Asha Rao')); await sleep(200);
  const fpr = sends().filter(l => l.includes('"comment_id":"111_9"'));
  check('FB comment → one private reply from the Page', fpr.length === 1 && fpr[0].includes('graph.facebook.com') && fpr[0].includes('/555/messages'));
  check('FB public reply under the comment', sends().some(l => l.includes('/111_9/comments')));
  await hook(fbComment('111_10', 'LINK', '555', 'Page itself')); await sleep(100);
  check("Page's own comments ignored", !sends().some(l => l.includes('"comment_id":"111_10"')));
  const fbc = (await req('GET', '/api/contacts/fb_901')).body;
  check('FB contact saved with name', fbc && (fbc.contact || fbc).name === 'Asha Rao');
  const fpay = payloadOf(fpr[0]);
  await hook({ object: 'page', entry: [{ id: '555', messaging: [{ sender: { id: '901' }, recipient: { id: '555' }, postback: { mid: 'fbm1', payload: fpay, title: 'Send me the link' } }] }] }); await sleep(200);
  const fl2 = sends().filter(l => l.includes('/555/messages') && l.includes('"recipient":{"id":"901"}'));
  check('FB button tap → next Messenger message with link', fl2.some(l => l.includes('web_url')));
  await hook({ object: 'page', entry: [{ id: '999', changes: [{ field: 'feed', value: { item: 'comment', verb: 'add', comment_id: '7_7', post_id: '999_7', message: 'LINK', from: { id: '1' } } }] }] }); await sleep(100);
  check('events for unconnected Pages ignored', !sends().some(l => l.includes('"comment_id":"7_7"')));
  check('disconnect Facebook Page', (await req('POST', '/api/facebook/disconnect')).status === 200 && !(await req('GET', '/api/settings')).body.connection.facebook);

  // ---- WhatsApp ----
  check('WhatsApp connect needs all three values', (await req('POST', '/api/whatsapp/connect', { phoneId: '1' })).status === 400);
  check('connect WhatsApp', (await req('POST', '/api/whatsapp/connect', { phoneId: '1234567', wabaId: '7654321', token: 'watest' })).status === 200);
  check('settings show WhatsApp number', ((await req('GET', '/api/settings')).body.connection.whatsapp || {}).number === '919876543210');
  const waMsg = (id, from, body, extra) => ({ object: 'whatsapp_business_account', entry: [{ id: '7654321', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: '1234567' }, contacts: [{ wa_id: from, profile: { name: 'Ravi Kumar' } }], messages: [{ id, from, timestamp: '1', type: extra ? 'interactive' : 'text', ...(extra || { text: { body } }) }] } }] }] });
  await hook(waMsg('wam1', '919900000001', 'I want to hire you')); await sleep(250);
  const was = sends().filter(l => l.includes('/1234567/messages') && l.includes('"to":"919900000001"'));
  check('WhatsApp keyword → reply from your number', was.length >= 1 && was[0].includes('"messaging_product":"whatsapp"'));
  const wac = (await req('GET', '/api/contacts/wa_919900000001')).body;
  check('WhatsApp contact saved with name', (wac.contact || wac).name === 'Ravi Kumar');
  await hook(waMsg('wam2', '919900000001', 'Ravi')); await sleep(250);
  check('WhatsApp answer continues the automation', sends().filter(l => l.includes('"to":"919900000001"')).length > was.length);
  const igm = require('../ig.js');
  const wb = igm.toWhatsApp({ attachment: { type: 'template', payload: { template_type: 'button', text: 'Pick one', buttons: [{ type: 'postback', title: 'Yes please', payload: 'B|f|n|b' }, { type: 'postback', title: 'No', payload: 'B|f|n|c' }] } } });
  check('Messenger buttons → WhatsApp reply buttons', wb.type === 'interactive' && wb.interactive.type === 'button' && wb.interactive.action.buttons[0].reply.id === 'B|f|n|b');
  const wlk = igm.toWhatsApp({ attachment: { type: 'template', payload: { template_type: 'button', text: 'Here', buttons: [{ type: 'web_url', title: 'Open link', url: 'https://x.co' }] } } });
  check('link button → WhatsApp link button', wlk.interactive && wlk.interactive.type === 'cta_url' && wlk.interactive.action.parameters.url === 'https://x.co');
  const wq = igm.toWhatsApp({ text: 'Budget?', quick_replies: [{ title: 'Under ₹5k', payload: 'Q|f|n|1' }] });
  check('quick replies → WhatsApp buttons', wq.interactive && wq.interactive.action.buttons[0].reply.title === 'Under ₹5k');
  await hook(waMsg('wam3', '919900000002', 'hire', null)); await hook({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '999' }, messages: [{ id: 'x9', from: '1', type: 'text', text: { body: 'hire' } }] } }] }] }); await sleep(200);
  check('messages to other WhatsApp numbers ignored', !sends().some(l => l.includes('"to":"1"')));
  const wgo = await req('GET', `/go/${fLink.id}?to=wa`, null, false);
  check('WhatsApp link opens wa.me with keyword', wgo.status === 302 && wgo.headers.get('location') === 'https://wa.me/919876543210?text=LINK');
  check('disconnect WhatsApp', (await req('POST', '/api/whatsapp/disconnect')).status === 200);

  // ---- website: landing for visitors, waitlist, legal pages ----
  const savedCookie = cookie; cookie = '';
  check('visitors see the landing page at /', String((await req('GET', '/')).body).includes("Every comment gets your DM"));
  check('/app serves the dashboard', String((await req('GET', '/app')).body).includes('app.js'));
  const w1 = await req('POST', '/api/waitlist', { email: 'Neha@Studio.in', instagram: 'neha.studio', plan: 'Pro' });
  const w2 = await req('POST', '/api/waitlist', { email: 'neha@studio.in', plan: 'Free' });
  check('waitlist signup saved, duplicate detected', w1.status === 200 && !w1.body.already && w2.body.already === true);
  check('waitlist rejects bad email', (await req('POST', '/api/waitlist', { email: 'nope' })).status === 400);
  check('contact form saved', (await req('POST', '/api/waitlist', { kind: 'contact', email: 'a@b.co', message: 'Hi there' })).status === 200);
  check('waitlist list needs login', (await req('GET', '/api/waitlist')).status === 401);
  for (const p of ['/privacy', '/terms', '/refunds', '/contact', '/data-deletion']) check('page ' + p, (await req('GET', p)).status === 200);
  cookie = savedCookie;
  const wlist = (await req('GET', '/api/waitlist')).body;
  check('owner sees waitlist with @handle', Array.isArray(wlist) && wlist.some(w => w.email === 'neha@studio.in' && w.instagram === '@neha.studio' && w.plan === 'Pro'));
  check('waitlist CSV export', String((await req('GET', '/api/waitlist.csv')).body).includes('neha@studio.in'));
  check('logged-in owner gets the dashboard at /', String((await req('GET', '/')).body).includes('app.js'));
  check('web app served', String((await req('GET', '/')).body).includes('AutoDM Pro'));
  check('privacy page', String((await req('GET', '/privacy')).body).toLowerCase().includes('privacy policy'));

  srv.kill('SIGTERM');
  console.log(fails ? `\n${fails} check(s) failed` : '\nAll checks passed 🎉');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); srv.kill(); process.exit(1); });
