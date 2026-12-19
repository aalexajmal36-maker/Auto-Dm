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
const SELF = () => MODE() === 'facebook' ? '/' + (igs().userId || process.env.IG_USER_ID) : '/me';
const DRY = () => String(process.env.DRY_RUN).toLowerCase() === 'true';
const token = () => (store.settings().ig && store.settings().ig.token) || process.env.IG_ACCESS_TOKEN || '';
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

// recipient: { id } for a normal DM, { comment_id } for a private reply to a comment
const send = (recipient, message) => call('POST', SELF() + '/messages', { recipient, message });
const sendAction = (id, action) => call('POST', SELF() + '/messages', { recipient: { id }, sender_action: action }).catch(() => {});
const replyToComment = (commentId, text) => call('POST', `/${commentId}/replies`, { message: text });

async function profile(igsid) {
  if (DRY()) return {};
  try { return await call('GET', `/${igsid}?fields=name,username,profile_pic,is_user_follow_business,follower_count`); }
  catch (e) { return {}; }
}
async function isFollower(igsid) {
  if (DRY()) return null;
  const p = await profile(igsid);
  return typeof p.is_user_follow_business === 'boolean' ? p.is_user_follow_business : null;
}
const listMedia = () => DRY() ? Promise.resolve({ data: [] })
  : call('GET', SELF() + '/media?fields=id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp&limit=40');

const me = t => call('GET', '/me?fields=user_id,username,name,profile_picture_url,account_type,followers_count', null, { token: t, real: true, mode: 'instagram' });
const subscribe = t => call('POST', '/me/subscribed_apps?subscribed_fields=comments,messages,messaging_postbacks,messaging_seen', null, { token: t, real: true, mode: 'instagram' });

// Unified login: find which Instagram account a business token can manage
async function discoverFacebook(t) {
  const opts = { token: t, real: true, mode: 'facebook' };
  const appTok = process.env.IG_APP_ID && process.env.IG_APP_SECRET ? `${process.env.IG_APP_ID}|${process.env.IG_APP_SECRET}` : t;
  let igId = null;
  try {
    const d = await call('GET', `/debug_token?input_token=${encodeURIComponent(t)}&access_token=${encodeURIComponent(appTok)}`, null, opts);
    const scopes = (d.data && d.data.granular_scopes) || [];
    const hit = scopes.find(x => /^instagram_(basic|manage_messages|manage_comments)$/.test(x.scope) && (x.target_ids || []).length);
    if (hit) igId = String(hit.target_ids[0]);
  } catch (e) { }
  if (!igId) {
    try {
      const a = await call('GET', '/me/accounts?fields=instagram_business_account', null, opts);
      const pg = (a.data || []).find(x => x.instagram_business_account);
      if (pg) igId = String(pg.instagram_business_account.id);
    } catch (e) { }
  }
  if (!igId) throw new Error('No Instagram account found for this login. Make sure you picked your Instagram account when logging in.');
  const p = await call('GET', `/${igId}?fields=id,username,name,profile_picture_url,followers_count`, null, opts);
  return { user_id: igId, username: p.username, name: p.name, profile_picture_url: p.profile_picture_url };
}
const subscribeFacebook = (t, igId) => call('POST', `/${igId}/subscribed_apps?subscribed_fields=comments,messages,messaging_postbacks,messaging_seen`, null, { token: t, real: true, mode: 'facebook' });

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
async function refreshToken(t) {
  const q = new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: t });
  const l = await (await fetch('https://graph.instagram.com/refresh_access_token?' + q)).json();
  if (!l.access_token) throw new Error((l.error && l.error.message) || 'refresh failed');
  return { token: l.access_token, expiresAt: Date.now() + (l.expires_in || 5184000) * 1000 };
}

module.exports = { MODE, discoverFacebook, subscribeFacebook, authUrlFacebook, exchangeCodeFacebook, call, send, sendAction, replyToComment, profile, isFollower, listMedia, me, subscribe, setIceBreakers, authUrl, exchangeCode, refreshToken, sent, DRY };
