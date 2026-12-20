// Official Instagram API (Business Login for Instagram, graph.instagram.com)
const store = require('./store');

const V = () => process.env.IG_API_VERSION || 'v23.0';
// Two kinds of connection:
//  - 'instagram': Instagram login (older apps) → graph.instagram.com, Instagram user token (60 days, renewable)
//  - 'facebook' : Unified login (new apps, 2026+) → graph.facebook.com, business system-user token (never expires)
const igs = () => store.settings().ig || {};
const MODE = () => igs().mode || process.env.IG_API_MODE || 'instagram';
const HOST = m => (m || MODE()) === 'facebook' ? 'https://graph.facebook.com' : 'https://graph.instagram.com';
const GRAPH = m => `${HOST(m)}/${V()}`;
const SELF = () => MODE() === 'facebook' ? '/' + (igs().userId || (store.currentWs() === 'main' ? process.env.IG_USER_ID : '')) : '/me';
const DRY = () => String(process.env.DRY_RUN).toLowerCase() === 'true';
const token = () => (store.settings().ig && store.settings().ig.token) || (store.currentWs() === 'main' ? process.env.IG_ACCESS_TOKEN : '') || '';
const sent = []; // last dry-run payloads (used by tests)

async function call(method, path, body, opts = {}) {
  const url = path.startsWith('http') ? path : GRAPH(opts.mode) + path;
  if (DRY() && !opts.real) {
    const entry = { method, url, body };
    sent.push(entry); if (sent.length > 500) sent.shift();
    console.log('[DRY_RUN]', method, url, JSON.stringify(body || ''));
    return { dry: true, message_id: 'dry_' + Date.now() + Math.random().toString(36).slice(2, 6), recipient_id: 'x' };
  }
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${opts.token || token()}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    const e = json.error || {};
    const err = new Error(e.message ? `${e.message} (code ${e.code}${e.error_subcode ? '/' + e.error_subcode : ''})` : `HTTP ${res.status}`);
    err.code = e.code; throw err;
  }
  return json;
}

// ---- Facebook Page (Messenger) ----
// Facebook contacts are stored as "fb_<PSID>"; Facebook posts and comments have ids like "<page>_<post>".
// Every helper below checks the id and talks to the right API, so the engine treats both channels the same.
const fbs = () => store.settings().fb || {};
const isFb = id => String(id || '').startsWith('fb_');
const isFbObj = id => /^\d+_\d+$/.test(String(id || ''));
const raw = id => String(id).replace(/^fb_/, '');
const PAGE = () => '/' + (fbs().pageId || '');
const fbCall = (method, path, body, opts = {}) => call(method, path, body, { ...opts, mode: 'facebook', token: opts.token || fbs().token });

// ---- WhatsApp (Cloud API) ----
// Contacts are "wa_<phone>". Messenger-style messages (text, buttons, quick replies, images) are converted to WhatsApp's format.
const was = () => store.settings().wa || {};
const isWa = id => String(id || '').startsWith('wa_');
const waCall = (method, path, body, opts = {}) => call(method, path, body, { ...opts, mode: 'facebook', token: opts.token || was().token });
const cut = (t, n) => String(t || '').slice(0, n);
function toWhatsApp(m) {
  const qr = (m.quick_replies || []).map(q => ({ id: q.payload, title: q.title }));
  const p = m.attachment && m.attachment.payload;
  let body = m.text || '', image = '', buttons = [...qr], urls = [];
  if (m.attachment && m.attachment.type === 'image') image = p.url;
  if (p && p.template_type === 'button') { body = p.text; }
  if (p && p.template_type === 'generic') { const e = p.elements[0] || {}; body = [e.title, e.subtitle].filter(Boolean).join(''); image = e.image_url || ''; p.buttons = e.buttons; }
  for (const b of (p && p.buttons) || []) {
    if (b.type === 'web_url') urls.push(b); else buttons.push({ id: b.payload, title: b.title });
  }
  if (image && !body && !buttons.length && !urls.length) return { type: 'image', image: { link: image } };
  const header = image ? { type: 'image', image: { link: image } } : undefined;
  // One link and no reply buttons: a proper link button
  if (urls.length === 1 && !buttons.length) return { type: 'interactive', interactive: { type: 'cta_url', header, body: { text: cut(body || ' ', 1024) }, action: { name: 'cta_url', parameters: { display_text: cut(urls[0].title, 20), url: urls[0].url } } } };
  // Other links go into the text
  if (urls.length) body = [body, ...urls.map(u => `${u.title}: ${u.url}`)].filter(Boolean).join('\n\n');
  if (buttons.length) return { type: 'interactive', interactive: { type: 'button', header, body: { text: cut(body || ' ', 1024) }, action: { buttons: buttons.slice(0, 3).map(b => ({ type: 'reply', reply: { id: cut(b.id, 256), title: cut(b.title, 20) } })) } } };
  if (image) return { type: 'image', image: { link: image, caption: cut(body, 1024) } };
  return { type: 'text', text: { body: cut(body || ' ', 4096), preview_url: /https?:\/\//.test(body) } };
}
async function sendWa(to, m) {
  const j = await waCall('POST', `/${was().phoneId}/messages`, { messaging_product: 'whatsapp', recipient_type: 'individual', to: raw(to).replace(/^wa_/, ''), ...toWhatsApp(m) });
  return { ...j, message_id: (j.messages && j.messages[0] && j.messages[0].id) || j.message_id };
}

// recipient: { id } for a normal DM, { comment_id } for a private reply to a comment
const send = (recipient, message) => {
  if (isWa(recipient.id)) return sendWa(recipient.id, message);
  if (isFb(recipient.id)) return fbCall('POST', PAGE() + '/messages', { recipient: { id: raw(recipient.id) }, messaging_type: 'RESPONSE', message });
  if (isFbObj(recipient.comment_id)) return fbCall('POST', PAGE() + '/messages', { recipient: { comment_id: recipient.comment_id }, message });
  return call('POST', SELF() + '/messages', { recipient, message });
};
const sendAction = (id, action) => isWa(id) ? Promise.resolve() : (isFb(id)
  ? fbCall('POST', PAGE() + '/messages', { recipient: { id: raw(id) }, sender_action: action })
  : call('POST', SELF() + '/messages', { recipient: { id }, sender_action: action })).catch(() => {});
const replyToComment = (commentId, text) => isFbObj(commentId)
  ? fbCall('POST', `/${commentId}/comments`, { message: text })
  : call('POST', `/${commentId}/replies`, { message: text });

async function profile(igsid) {
  if (DRY() || isWa(igsid)) return {};
  if (isFb(igsid)) {
    try { const p = await fbCall('GET', `/${raw(igsid)}?fields=first_name,last_name,profile_pic`); return { name: [p.first_name, p.last_name].filter(Boolean).join(' '), profile_pic: p.profile_pic }; }
    catch (e) { return {}; }
  }
  try { return await call('GET', `/${igsid}?fields=name,username,profile_pic,is_user_follow_business,follower_count`); }
  catch (e) { return {}; }
}
async function isFollower(igsid) {
  if (DRY() || isFb(igsid) || isWa(igsid)) return null;
  const p = await profile(igsid);
  return typeof p.is_user_follow_business === 'boolean' ? p.is_user_follow_business : null;
}
async function mediaTime(id) {
  if (DRY()) return Date.now();
  if (isFbObj(id)) { try { const m = await fbCall('GET', `/${id}?fields=created_time`); return m.created_time ? new Date(m.created_time).getTime() : 0; } catch (e) { return 0; } }
  try { const m = await call('GET', `/${id}?fields=timestamp`); return m.timestamp ? new Date(m.timestamp).getTime() : 0; } catch (e) { return 0; }
}
const listMedia = () => DRY() ? Promise.resolve({ data: [] })
  : call('GET', SELF() + '/media?fields=id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp&limit=40');
// Facebook Page posts, shaped like Instagram media so the post picker can show both
async function listPosts() {
  if (DRY() || !fbs().token) return [];
  const j = await fbCall('GET', PAGE() + '/posts?fields=id,message,full_picture,permalink_url,created_time&limit=25');
  return (j.data || []).map(p => ({ id: p.id, caption: p.message || '', media_type: 'IMAGE', media_url: p.full_picture, thumbnail_url: p.full_picture, permalink: p.permalink_url, timestamp: p.created_time, platform: 'facebook' }));
}

// All comments on a post (newest pages first), for catching up on comments the webhook missed
async function listComments(mediaId, maxPages = 10) {
  if (DRY()) { // tests only: DATA_DIR/fake-comments.json = { mediaId: [{ id, text, timestamp, from }] }
    try { return JSON.parse(require('fs').readFileSync(require('path').join(process.env.DATA_DIR || 'data', 'fake-comments.json'), 'utf8'))[mediaId] || []; }
    catch { return []; }
  }
  if (isFbObj(mediaId)) {
    const out = [], page = fbs().pageId;
    let url = `/${mediaId}/comments?fields=id,message,from,created_time&filter=stream&limit=100`;
    for (let i = 0; url && i < maxPages; i++) {
      const j = await fbCall('GET', url);
      for (const cm of j.data || []) if (cm.from && String(cm.from.id) !== String(page)) out.push({ id: cm.id, text: cm.message || '', timestamp: cm.created_time, from: { id: 'fb_' + cm.from.id, name: cm.from.name } });
      url = j.paging && j.paging.next;
    }
    return out.reverse(); // newest first, like Instagram
  }
  const out = [];
  let url = `/${mediaId}/comments?fields=id,text,timestamp,username,from&limit=50`;
  for (let i = 0; url && i < maxPages; i++) {
    const j = await call('GET', url);
    out.push(...(j.data || []));
    url = j.paging && j.paging.next;
  }
  return out;
}

const me = t => call('GET', '/me?fields=user_id,username,name,profile_picture_url,account_type,followers_count', null, { token: t, real: true, mode: 'instagram' });
const subscribe = t => call('POST', '/me/subscribed_apps?subscribed_fields=comments,messages,messaging_postbacks,messaging_seen,messaging_referral', null, { token: t, real: true, mode: 'instagram' });

// Unified login: find which Instagram account a business token can manage.
// Meta sometimes leaves the account out of the token (e.g. app and account in the same business portfolio),
// so we try several lookups, then fall back to an account ID the user gives us.
async function igProfile(id, t) {
  const p = await call('GET', `/${id}?fields=id,username,name,profile_picture_url`, null, { token: t, real: true, mode: 'facebook' });
  if (!p.username) throw new Error('not an Instagram account');
  return { user_id: String(p.id || id), username: p.username, name: p.name, profile_picture_url: p.profile_picture_url };
}
async function discoverFacebook(t, fallbackId, all) {
  const opts = { token: t, real: true, mode: 'facebook' };
  const appTok = process.env.IG_APP_ID && process.env.IG_APP_SECRET ? `${process.env.IG_APP_ID}|${process.env.IG_APP_SECRET}` : t;
  const ids = [], notes = [];
  const add = x => { if (x && !ids.includes(String(x))) ids.push(String(x)); };
  let biz = null;
  try {
    const d = (await call('GET', `/debug_token?input_token=${encodeURIComponent(t)}&access_token=${encodeURIComponent(appTok)}`, null, opts)).data || {};
    biz = d.client_business_id || null;
    notes.push(`token type ${d.type || '?'}, scopes: ${(d.scopes || []).join(' ')}`);
    for (const g of d.granular_scopes || []) if (/^instagram_/.test(g.scope)) (g.target_ids || []).forEach(add);
  } catch (e) { notes.push('debug_token: ' + e.message); }
  const tryList = async (path, pick) => { try { ((await call('GET', path, null, opts)).data || []).forEach(x => add(pick(x))); } catch (e) { notes.push(path.split('?')[0] + ': ' + e.message); } };
  if (!ids.length) await tryList('/me/assigned_instagram_accounts?fields=id,username', x => x.id);
  if (!ids.length) await tryList('/me/accounts?fields=instagram_business_account', x => x.instagram_business_account && x.instagram_business_account.id);
  if (!ids.length && biz) await tryList(`/${biz}/owned_instagram_accounts?fields=id,username`, x => x.id);
  if (!ids.length && biz) await tryList(`/${biz}/instagram_accounts?fields=id,username`, x => x.id);
  if (fallbackId) ids.unshift(String(fallbackId));
  if (process.env.IG_USER_ID) add(process.env.IG_USER_ID);
  if (all) {
    // also look through every list, so the user can choose between several accounts
    await tryList('/me/assigned_instagram_accounts?fields=id,username', x => x.id);
    if (biz) await tryList(`/${biz}/owned_instagram_accounts?fields=id,username`, x => x.id);
    const out = [];
    for (const id of ids) { try { out.push(await igProfile(id, t)); } catch (e) { } }
    return out;
  }
  for (const id of ids) { try { return await igProfile(id, t); } catch (e) { notes.push(`${id}: ${e.message}`); } }
  const err = new Error('NO_IG_ACCOUNT');
  err.notes = notes.join(' | ');
  throw err;
}
const subscribeFacebook = (t, igId) => call('POST', `/${igId}/subscribed_apps?subscribed_fields=comments,messages,messaging_postbacks,messaging_seen,messaging_referral`, null, { token: t, real: true, mode: 'facebook' });

function setIceBreakers(items) {
  if (!items.length) return call('DELETE', SELF() + '/messenger_profile', { fields: ['ice_breakers'], platform: 'instagram' });
  return call('POST', SELF() + '/messenger_profile', {
    platform: 'instagram',
    ice_breakers: [{ locale: 'default', call_to_actions: items.map(i => ({ question: i.question.slice(0, 80), payload: 'IB|' + i.flowId })) }],
  });
}

// ---- OAuth (Connect Instagram button) ----
const SCOPES = 'instagram_business_basic,instagram_business_manage_messages,instagram_business_manage_comments';
function authUrl(redirectUri, state) {
  const q = new URLSearchParams({ client_id: process.env.IG_APP_ID, redirect_uri: redirectUri, response_type: 'code', scope: SCOPES, state, enable_fb_login: '0', force_authentication: '1' });
  return 'https://www.instagram.com/oauth/authorize?' + q;
}
async function exchangeCode(code, redirectUri) {
  const form = new URLSearchParams({ client_id: process.env.IG_APP_ID, client_secret: process.env.IG_APP_SECRET, grant_type: 'authorization_code', redirect_uri: redirectUri, code });
  const r = await fetch('https://api.instagram.com/oauth/access_token', { method: 'POST', body: form });
  let j = await r.json();
  if (j.data && j.data[0]) j = j.data[0];
  if (!j.access_token) throw new Error(j.error_message || (j.error && j.error.message) || 'Could not get token');
  const q = new URLSearchParams({ grant_type: 'ig_exchange_token', client_secret: process.env.IG_APP_SECRET, access_token: j.access_token });
  const l = await (await fetch('https://graph.instagram.com/access_token?' + q)).json();
  if (!l.access_token) throw new Error((l.error && l.error.message) || 'Could not get long-lived token');
  return { token: l.access_token, expiresAt: Date.now() + (l.expires_in || 5184000) * 1000 };
}
// Facebook Login for Business (Unified login). Needs IG_CONFIG_ID: the login configuration made in the Meta app.
function authUrlFacebook(redirectUri, state) {
  const q = new URLSearchParams({ client_id: process.env.IG_APP_ID, redirect_uri: redirectUri, state, config_id: process.env.IG_CONFIG_ID, response_type: 'code', override_default_response_type: 'true' });
  return `https://www.facebook.com/${V()}/dialog/oauth?` + q;
}
async function exchangeCodeFacebook(code, redirectUri) {
  const q = new URLSearchParams({ client_id: process.env.IG_APP_ID, client_secret: process.env.IG_APP_SECRET, redirect_uri: redirectUri, code });
  const j = await (await fetch(`https://graph.facebook.com/${V()}/oauth/access_token?` + q)).json();
  if (!j.access_token) throw new Error((j.error && j.error.message) || 'Could not get token');
  return { token: j.access_token, expiresAt: j.expires_in ? Date.now() + j.expires_in * 1000 : null };
}
// Facebook Login for the "Connect Facebook Page" button. FB_CONFIG_ID = a Facebook Login for Business configuration with Page permissions.
const FB_SCOPES = 'pages_show_list,pages_messaging,pages_manage_metadata,pages_read_engagement,pages_read_user_content,pages_manage_engagement,business_management';
function authUrlPage(redirectUri, state) {
  const q = new URLSearchParams({ client_id: process.env.IG_APP_ID, redirect_uri: redirectUri, state, response_type: 'code' });
  if (process.env.FB_CONFIG_ID) { q.set('config_id', process.env.FB_CONFIG_ID); q.set('override_default_response_type', 'true'); }
  else q.set('scope', FB_SCOPES);
  return `https://www.facebook.com/${V()}/dialog/oauth?` + q;
}
// code → long-lived user token → the Pages this person manages (each with a Page token that doesn't expire)
async function pagesFromCode(code, redirectUri) {
  const { token } = await exchangeCodeFacebook(code, redirectUri);
  const q = new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: process.env.IG_APP_ID, client_secret: process.env.IG_APP_SECRET, fb_exchange_token: token });
  const l = await (await fetch(`https://graph.facebook.com/${V()}/oauth/access_token?` + q)).json();
  const userToken = l.access_token || token;
  const j = await call('GET', '/me/accounts?fields=id,name,access_token,picture{url}&limit=50', null, { token: userToken, real: true, mode: 'facebook' });
  return (j.data || []).filter(p => p.access_token).map(p => ({ pageId: String(p.id), name: p.name, token: p.access_token, pic: p.picture && p.picture.data && p.picture.data.url }));
}
const subscribePage = (pageId, t) => call('POST', `/${pageId}/subscribed_apps?subscribed_fields=feed,messages,messaging_postbacks,message_echoes,messaging_referrals`, null, { token: t, real: true, mode: 'facebook' });

// WhatsApp: check the number with the given token, and subscribe our app to the WhatsApp Business Account
async function waConnect({ phoneId, wabaId, token: t }) {
  if (DRY() && t === 'watest') return { phoneId, wabaId, token: t, number: '919876543210', name: 'Test Business' };
  const p = await call('GET', `/${phoneId}?fields=display_phone_number,verified_name`, null, { token: t, real: true, mode: 'facebook' });
  await call('POST', `/${wabaId}/subscribed_apps`, null, { token: t, real: true, mode: 'facebook' });
  return { phoneId: String(phoneId), wabaId: String(wabaId), token: t, number: String(p.display_phone_number || '').replace(/\D/g, ''), name: p.verified_name || '' };
}

async function refreshToken(t) {
  const q = new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: t });
  const l = await (await fetch('https://graph.instagram.com/refresh_access_token?' + q)).json();
  if (!l.access_token) throw new Error((l.error && l.error.message) || 'refresh failed');
  return { token: l.access_token, expiresAt: Date.now() + (l.expires_in || 5184000) * 1000 };
}

module.exports = { isWa, toWhatsApp, waConnect, isFb, isFbObj, listPosts, authUrlPage, pagesFromCode, subscribePage, listComments, mediaTime, MODE, discoverFacebook, subscribeFacebook, authUrlFacebook, exchangeCodeFacebook, call, send, sendAction, replyToComment, profile, isFollower, listMedia, me, subscribe, setIceBreakers, authUrl, exchangeCode, refreshToken, sent, DRY };
