// Quick Automation: ManyChat-style "comment → DM" builder in 4 steps, with a live phone preview.
// It writes a normal flow (nodes) under the hood, so it can still be opened in the flow builder.
const QUICK_DEFAULTS = () => ({
  posts: 'specific', mediaIds: [],
  match: 'contains', keywords: [],
  publicReply: true, publicReplies: ['Sent you a DM 📩', 'Check your DMs 😉', 'Just sent it 🔥'],
  opening: { on: true, text: "Hey there! I'm so happy you're here, thanks so much for your interest 😊\n\nClick below and I'll send you the link in just a sec ✨", button: 'Send me the link' },
  followGate: { on: false, text: "Oh no! It looks like you're not following me yet 👀 It would mean a lot if you visit my profile and hit follow 😊\n\nOnce you've followed, tap below and the link is yours ✨", button: "I'm following ✅" },
  email: { on: false, text: 'Before I send it, what\'s your best email? 📩' },
  final: { text: "Here's the link you asked for ✨", links: [{ title: 'Open link', url: '' }] },
  followUp: { on: false, hours: 2, text: "Hey! Just checking you got the link 👀 Here it is again:" },
});
const URL_OK = u => /^https?:\/\/[^\s/]+\.[^\s]+/.test(u || '');

const Quick = {
  // ---------- turn the simple settings into a real flow ----------
  compile(q, flowId) {
    const nodes = {}, X = i => 380 + i * 340;
    const tag = 'clicked:' + (flowId || 'new').slice(0, 6);
    const linkBtns = pre => q.final.links.filter(l => l.title || l.url).slice(0, 3).map((l, i) => ({ id: pre + i, title: (l.title || 'Open link').slice(0, 20), type: 'url', url: l.url.trim(), tag, next: null }));
    const finalId = 'q_final', emailId = 'q_email', gateId = 'q_gate';
    const afterGate = q.email.on ? emailId : finalId;
    const afterOpen = q.followGate.on ? gateId : afterGate;
    let col = 0;
    if (q.opening.on) nodes.q_open = { id: 'q_open', type: 'message', x: X(col++), y: 120, data: { text: q.opening.text, image: '', buttons: [{ id: 'open_btn', title: (q.opening.button || 'Send me the link').slice(0, 20), type: 'step', url: '', next: afterOpen }], quick: [] }, next: null };
    if (q.followGate.on) {
      nodes[gateId] = { id: gateId, type: 'condition', x: X(col), y: 120, data: { match: 'all', rules: [{ kind: 'follows', op: 'is', key: '', value: '' }] }, yes: afterGate, no: 'q_gate_no' };
      nodes.q_gate_no = { id: 'q_gate_no', type: 'message', x: X(col), y: 380, data: { text: q.followGate.text, image: '', buttons: [{ id: 'gate_btn', title: (q.followGate.button || "I'm following ✅").slice(0, 20), type: 'step', url: '', next: gateId }], quick: [] }, next: null };
      col++;
    }
    if (q.email.on) nodes[emailId] = { id: emailId, type: 'input', x: X(col++), y: 120, data: { question: q.email.text, field: 'email', kind: 'email', retry: '', quick: [] }, next: finalId };
    const hasLinks = linkBtns('link_').length > 0;
    nodes[finalId] = { id: finalId, type: 'message', x: X(col++), y: 120, data: { text: q.final.text, image: '', buttons: linkBtns('link_'), quick: [] }, next: q.followUp.on && hasLinks ? 'q_delay' : null };
    if (q.followUp.on && hasLinks) {
      nodes.q_delay = { id: 'q_delay', type: 'delay', x: X(col++), y: 120, data: { amount: Math.min(23, Math.max(1, Number(q.followUp.hours) || 2)), unit: 'hours' }, next: 'q_check' };
      nodes.q_check = { id: 'q_check', type: 'condition', x: X(col++), y: 120, data: { match: 'all', rules: [{ kind: 'tag', op: 'not', key: '', value: tag }] }, yes: 'q_follow', no: null };
      nodes.q_follow = { id: 'q_follow', type: 'message', x: X(col++), y: 120, data: { text: q.followUp.text, image: '', buttons: linkBtns('flink_'), quick: [] }, next: null };
    }
    const start = q.opening.on ? 'q_open' : afterOpen;
    return { nodes, start };
  },
  problems(q) {
    const p = [];
    if (q.posts === 'specific' && !q.mediaIds.length) p.push('Pick the post or reel people will comment on');
    if (q.match !== 'any' && !q.keywords.length) p.push('Add at least one keyword (or choose "any word")');
    if (q.opening.on && !q.opening.text.trim()) p.push('Write the opening DM');
    const links = q.final.links.filter(l => l.title || l.url);
    for (const l of links) if (!URL_OK(l.url)) p.push(`The link "${l.title || 'Open link'}" needs a full address starting with https://, or remove it`);
    if (!q.final.text.trim()) p.push('Write the message they will get');
    if (links.length && q.final.text.length > 640) p.push('With link buttons, the message can be up to 640 characters (Instagram limit). Shorten it or remove the links.');
    return p;
  },

  // ---------- page ----------
  async open(el, id) {
    el.innerHTML = '<div class="page"><div class="spin"></div></div>';
    let flow = null;
    if (id && id !== 'new') { try { flow = await api('GET', '/api/flows/' + id); } catch (e) { } }
    const q = Object.assign(QUICK_DEFAULTS(), flow && flow.quick ? JSON.parse(JSON.stringify(flow.quick)) : {});
    Quick.st = { flow, q, name: flow ? flow.name : '', tab: 'post', media: null, showAll: false, el };
    Quick.render();
    try { Quick.st.media = (await api('GET', '/api/media')).data || []; } catch (e) { Quick.st.media = []; }
    Quick.renderMedia(); Quick.preview();
  },
  render() {
    const { q, flow, el } = Quick.st;
    const live = flow && flow.enabled;
    const sw = (k, on, label, extra = '') => `<label class="qtog"><span>${label}</span><span class="switch"><input type="checkbox" data-tog="${k}" ${on ? 'checked' : ''}><span></span></span></label>${extra}`;
    el.innerHTML = `<div class="quick">
      <div class="qtop"><a class="btn icon sm" href="#/automations">←</a><input class="inp qname" id="qname" placeholder="Name this automation" value="${esc(Quick.st.name)}">
        <span class="small muted hide-m" id="qsave">${flow ? (live ? '● Live' : 'Draft') : 'New'}</span>
        ${flow ? `<a class="btn sm hide-m" href="#/flow/${flow.id}">Open in flow builder</a>` : ''}
        <button class="btn sm" id="qdraft">Save draft</button><button class="btn grad sm" id="qlive">${live ? 'Update' : 'Go Live'}</button></div>
      <div class="qbody"><div class="qform">
        <section><h2>When someone comments on</h2>
          <div class="qopt ${q.posts === 'specific' ? 'on' : ''}"><label class="qrad"><input type="radio" name="posts" value="specific" ${q.posts === 'specific' ? 'checked' : ''}> a specific post or reel</label><div id="qmedia"></div></div>
          <label class="qopt qrad ${q.posts === 'all' ? 'on' : ''}"><input type="radio" name="posts" value="all" ${q.posts === 'all' ? 'checked' : ''}> any post or reel</label>
          <label class="qopt qrad ${q.posts === 'next' ? 'on' : ''}"><input type="radio" name="posts" value="next" ${q.posts === 'next' ? 'checked' : ''}> next post or reel <span class="small muted">(the next one you publish)</span></label>
        </section>
        <section><h2>And this comment has</h2>
          <div class="qopt ${q.match !== 'any' ? 'on' : ''}"><label class="qrad"><input type="radio" name="match" value="contains" ${q.match !== 'any' ? 'checked' : ''}> a specific word or words</label>
            ${q.match !== 'any' ? `<input class="inp" id="qkw" style="margin-top:8px" placeholder="Enter a word or multiple" value="${esc(q.keywords.join(', '))}"><div class="small muted" style="margin-top:6px">Use commas to separate words</div><div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap"><span class="small muted">For example:</span>${['Price', 'Link', 'Shop', 'Guide'].map(w => `<button class="chip qex" data-w="${w}" style="border:0;cursor:pointer">${w}</button>`).join('')}</div>` : ''}</div>
          <label class="qopt qrad ${q.match === 'any' ? 'on' : ''}"><input type="radio" name="match" value="any" ${q.match === 'any' ? 'checked' : ''}> any word</label>
          <div class="qopt">${sw('publicReply', q.publicReply, 'reply to their comments under the post', q.publicReply ? `<textarea class="inp" id="qpr" style="margin-top:8px;min-height:70px" placeholder="One reply per line, picked at random">${esc(q.publicReplies.join('\n'))}</textarea>` : '')}</div>
        </section>
        <section><h2>They will get</h2>
          <div class="qopt">${sw('opening', q.opening.on, 'an opening DM', q.opening.on ? `<textarea class="inp" id="qot" maxlength="1000" style="margin-top:8px">${esc(q.opening.text)}</textarea><div class="small muted" style="text-align:right">${1000 - q.opening.text.length}</div><input class="inp" id="qob" maxlength="20" value="${esc(q.opening.button)}" placeholder="Button text"><div class="hint">Why an opening DM? Instagram lets you send one DM to a commenter until they reply. When they tap this button, the chat opens and the rest can be sent.</div>` : '')}</div>
          <div class="qopt">${sw('followGate', q.followGate.on, 'a DM asking to follow you before they get the link', q.followGate.on ? `<textarea class="inp" id="qft" style="margin-top:8px">${esc(q.followGate.text)}</textarea><input class="inp" id="qfb" maxlength="20" value="${esc(q.followGate.button)}" placeholder="Button text" style="margin-top:6px">` : '')}</div>
          <div class="qopt">${sw('email', q.email.on, 'a DM asking for their email', q.email.on ? `<textarea class="inp" id="qet" style="margin-top:8px;min-height:60px">${esc(q.email.text)}</textarea><div class="small muted">Emails are saved to Contacts and can be exported.</div>` : '')}</div>
        </section>
        <section><h2>And then, they will get</h2>
          <div class="qopt"><div style="font-weight:600;margin-bottom:4px">a DM with your message${q.final.links.length ? ' and link' : ''}</div><div class="small muted" style="margin-bottom:8px">Send text only (like a prompt or tips), or add link buttons.</div>
            <textarea class="inp" id="qlt" maxlength="1000" style="min-height:120px" placeholder="Write the message they get, e.g. your prompt">${esc(q.final.text)}</textarea><div class="small muted" style="text-align:right">${(q.final.links.length ? 640 : 1000) - q.final.text.length}</div>
            <div id="qlinks"></div>
            ${q.final.links.length < 3 ? `<button class="btn" id="qaddl" style="width:100%;justify-content:center;margin-top:8px">＋ Add ${q.final.links.length ? 'another' : 'A'} Link</button>` : '<div class="small muted" style="margin-top:6px">Instagram allows up to 3 links per message.</div>'}
          </div>
          <div class="qopt" style="${q.final.links.length ? '' : 'display:none'}">${sw('followUp', q.followUp.on, "a follow up DM if they don't click the link", q.followUp.on ? `<div class="row" style="margin-top:8px"><span class="small">Send after</span><input class="inp" type="number" min="1" max="23" id="qfuh" value="${q.followUp.hours}" style="width:80px"><span class="small">hours</span></div><textarea class="inp" id="qfut" style="margin-top:8px;min-height:60px">${esc(q.followUp.text)}</textarea>` : '')}</div>
        </section>
        <div id="qerr"></div>
        <button class="btn grad" id="qlive2" style="width:100%;justify-content:center;padding:12px;margin:6px 0 30px">${live ? 'Update automation' : 'Go Live 🚀'}</button>
      </div>
      <div class="qprev"><div class="small muted" style="align-self:flex-start;margin-bottom:10px">Preview</div><div class="phone"><div class="pscreen" id="pscreen"></div></div>
        <div class="seg" id="ptabs" style="margin-top:14px">${[['post', 'Post'], ['comments', 'Comments'], ['dm', 'DM']].map(([k, t]) => `<button data-t="${k}" class="${Quick.st.tab === k ? 'on' : ''}">${t}</button>`).join('')}</div></div>
      </div></div>`;
    Quick.bind();
    Quick.renderLinks(); Quick.renderMedia(); Quick.preview();
  },
  bind() {
    const { q, el } = Quick.st;
    const $q = s => $(s, el);
    const up = (fn, rerender) => e => { fn(e); rerender ? Quick.render() : Quick.preview(); };
    $q('#qname').oninput = e => { Quick.st.name = e.target.value; };
    $$('input[name=posts]', el).forEach(r => r.onchange = up(() => { q.posts = r.value; Quick.st.tab = 'post'; }, true));
    $$('input[name=match]', el).forEach(r => r.onchange = up(() => { q.match = r.value; Quick.st.tab = 'comments'; }, true));
    if ($q('#qkw')) $q('#qkw').oninput = up(e => { q.keywords = e.target.value.split(',').map(s => s.trim()).filter(Boolean); Quick.st.tab = 'comments'; });
    $$('.qex', el).forEach(b => b.onclick = () => { if (!q.keywords.map(k => k.toLowerCase()).includes(b.dataset.w.toLowerCase())) q.keywords.push(b.dataset.w); Quick.st.tab = 'comments'; Quick.render(); });
    $$('[data-tog]', el).forEach(t => t.onchange = up(() => {
      const k = t.dataset.tog;
      if (k === 'publicReply') q.publicReply = t.checked; else q[k].on = t.checked;
      Quick.st.tab = k === 'publicReply' ? 'comments' : 'dm';
    }, true));
    const bindText = (sel, fn, tab) => { if ($q(sel)) $q(sel).oninput = up(e => { fn(e.target.value); Quick.st.tab = tab; }); };
    bindText('#qpr', v => { q.publicReplies = v.split('\n').map(s => s.trim()).filter(Boolean); }, 'comments');
    bindText('#qot', v => { q.opening.text = v; }, 'dm');
    bindText('#qob', v => { q.opening.button = v; }, 'dm');
    bindText('#qft', v => { q.followGate.text = v; }, 'dm');
    bindText('#qfb', v => { q.followGate.button = v; }, 'dm');
    bindText('#qet', v => { q.email.text = v; }, 'dm');
    bindText('#qlt', v => { q.final.text = v; }, 'dm');
    bindText('#qfut', v => { q.followUp.text = v; }, 'dm');
    if ($q('#qfuh')) $q('#qfuh').oninput = e => { q.followUp.hours = Number(e.target.value) || 2; };
    if ($q('#qaddl')) $q('#qaddl').onclick = () => { q.final.links.push({ title: '', url: '' }); Quick.st.tab = 'dm'; Quick.render(); };
    $$('#ptabs button', el).forEach(b => b.onclick = () => { Quick.st.tab = b.dataset.t; $$('#ptabs button', el).forEach(x => x.classList.toggle('on', x === b)); Quick.preview(); });
    $q('#qdraft').onclick = () => Quick.save(false);
    $q('#qlive').onclick = $q('#qlive2').onclick = () => Quick.save(true);
  },
  renderLinks() {
    const { q, el } = Quick.st;
    const box = $('#qlinks', el); if (!box) return;
    box.innerHTML = q.final.links.map((l, i) => `<div class="subbox"><div class="row"><input class="inp" data-lt="${i}" maxlength="20" placeholder="Button text, e.g. Get the guide" value="${esc(l.title)}"><button class="btn icon sm" data-lr="${i}" title="Remove link">✕</button></div><input class="inp" data-lu="${i}" style="margin-top:6px" placeholder="https://your-link.com" value="${esc(l.url)}">${l.url && !URL_OK(l.url) ? '<div class="small" style="color:var(--err);margin-top:4px">Use a full link starting with https://</div>' : ''}</div>`).join('');
    $$('[data-lt]', box).forEach(x => x.oninput = () => { q.final.links[x.dataset.lt].title = x.value; Quick.st.tab = 'dm'; Quick.preview(); });
    $$('[data-lu]', box).forEach(x => { x.oninput = () => { q.final.links[x.dataset.lu].url = x.value.trim(); Quick.st.tab = 'dm'; Quick.preview(); }; x.onblur = () => Quick.renderLinks(); });
    $$('[data-lr]', box).forEach(x => x.onclick = () => { q.final.links.splice(+x.dataset.lr, 1); Quick.render(); });
  },
  renderMedia() {
    const { q, el, media } = Quick.st;
    const box = $('#qmedia', el); if (!box) return;
    if (q.posts !== 'specific') { box.innerHTML = ''; return; }
    if (!media) { box.innerHTML = '<div class="spin" style="margin:10px 0"></div>'; return; }
    if (!media.length) { box.innerHTML = '<div class="hint">Connect Instagram in Settings to see your posts here.</div>'; return; }
    const list = Quick.st.showAll ? media : media.slice(0, 4);
    box.innerHTML = `<div class="qgrid">${list.map(m => `<div class="qthumb ${q.mediaIds.includes(m.id) ? 'on' : ''}" data-m="${m.id}" title="${esc((m.caption || '').slice(0, 80))}" style="background-image:url('${esc(m.thumbnail_url || m.media_url || '')}')">${q.mediaIds.includes(m.id) ? '<span>✓</span>' : ''}${m.platform === 'facebook' ? '<i class="fbmark">f</i>' : ''}</div>`).join('')}</div>${media.length > 4 ? `<a class="small" href="javascript:void 0" id="qall">${Quick.st.showAll ? 'Show less' : 'Show All'}</a>` : ''}`;
    $$('[data-m]', box).forEach(d => d.onclick = () => {
      const i = q.mediaIds.indexOf(d.dataset.m);
      i >= 0 ? q.mediaIds.splice(i, 1) : q.mediaIds.push(d.dataset.m);
      Quick.st.tab = 'post'; Quick.renderMedia(); Quick.preview();
    });
    if ($('#qall', box)) $('#qall', box).onclick = () => { Quick.st.showAll = !Quick.st.showAll; Quick.renderMedia(); };
  },

  // ---------- phone preview ----------
  preview() {
    const { q, el, media, tab } = Quick.st;
    const scr = $('#pscreen', el); if (!scr) return;
    $$('#ptabs button', el).forEach(x => x.classList.toggle('on', x.dataset.t === tab));
    const conn = (App.state.settings && App.state.settings.connection) || {};
    const me = conn.username || 'your.account', pic = conn.pic;
    const av = pic ? `<img src="${esc(pic)}" class="pav">` : '<span class="pav"></span>';
    const post = (media || []).find(m => q.mediaIds.includes(m.id)) || (q.posts === 'specific' ? null : (media || [])[0]);
    const img = q.posts === 'next' ? '' : (post ? (post.thumbnail_url || post.media_url || '') : '');
    const kw = q.match === 'any' ? 'Love this! 🔥' : (q.keywords[0] || 'LINK');
    const head = (t, sub) => `<div class="phead"><span>‹</span><div style="text-align:center;flex:1"><div class="psub">${esc(sub || '')}</div><b>${esc(t)}</b></div><span style="width:12px"></span></div>`;
    const postImg = `<div class="pimg" style="${img ? `background-image:url('${esc(img)}')` : ''}">${!img ? `<div class="pph">${q.posts === 'next' ? '📸 Your next post' : q.posts === 'all' ? '🖼️ Any of your posts' : 'Pick a post on the left'}</div>` : ''}</div>`;
    if (tab === 'post') {
      scr.innerHTML = head('Posts', me.toUpperCase()) + `<div class="prow">${av}<b>${esc(me)}</b><span style="margin-left:auto">···</span></div>${postImg}<div class="pact">♡ 💬 ➤</div><div class="pcap"><b>${esc(me)}</b> ${esc((post && post.caption || 'Comment ' + kw.toUpperCase() + ' to get the link 👇').slice(0, 120))}</div>`;
    } else if (tab === 'comments') {
      scr.innerHTML = head('Posts', me.toUpperCase()) + `<div style="opacity:.35">${postImg}</div><div class="psheet"><div class="pgrab"></div><b style="text-align:center;display:block;margin-bottom:12px">Comments</b>
        <div class="pcm"><span class="pav"></span><div><b>Username</b> <span class="psub">now</span><div>${esc(kw)}</div><div class="psub">Reply</div></div></div>
        ${q.publicReply ? `<div class="pcm" style="margin-left:28px">${av}<div><b>${esc(me)}</b> <span class="psub">now</span><div>${esc((q.publicReplies[0] || 'Sent you a DM 📩').replace('{username}', '@username'))}</div></div></div>` : ''}
        <div class="pemoji">❤️ 🙌 🔥 👏 😢 😍 😮 😂</div></div>`;
    } else {
      const b = (t, btns, who = 'in') => `<div class="pb ${who}">${who === 'in' ? av : ''}<div class="pbody"><div class="ptxt">${esc(t || '…').replace(/\n/g, '<br>')}</div>${(btns || []).map(x => `<div class="pbtn">${esc(x || 'Button')}</div>`).join('')}</div></div>`;
      const me2 = t => `<div class="pb out"><div class="pbody"><div class="ptxt">${esc(t)}</div></div></div>`;
      const links = q.final.links.filter(l => l.title || l.url).map(l => (l.url ? '🔗 ' : '') + (l.title || 'Open link'));
      let h = '';
      if (q.opening.on) h += b(q.opening.text, [q.opening.button]) + me2(q.opening.button || 'Send me the link');
      if (q.followGate.on) h += b(q.followGate.text, [q.followGate.button]) + me2(q.followGate.button || "I'm following ✅");
      if (q.email.on) h += b(q.email.text) + me2('name@gmail.com');
      h += b(q.final.text, links);
      if (q.followUp.on && links.length) h += `<div class="psub" style="text-align:center;margin:8px 0">${q.followUp.hours}h later, if not clicked</div>` + b(q.followUp.text, links);
      scr.innerHTML = head(me) + `<div class="pchat">${h}</div><div class="pinput">Message…</div>`;
      const c = $('.pchat', scr); c.scrollTop = c.scrollHeight;
    }
  },

  // ---------- save ----------
  async save(goLive) {
    const st = Quick.st, q = st.q;
    const errs = goLive ? Quick.problems(q) : [];
    $('#qerr', st.el).innerHTML = errs.length ? `<div class="banner err" style="display:block"><b>Almost there:</b><ul style="margin:6px 0 0;padding-left:18px">${errs.map(e => `<li>${esc(e)}</li>`).join('')}</ul></div>` : '';
    if (errs.length) { $('#qerr', st.el).scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    const name = st.name.trim() || (q.match === 'any' ? 'Comment → DM (any word)' : 'Comment: ' + (q.keywords.join(', ') || 'keyword'));
    const body = {
      name, quick: q, enabled: goLive ? true : (st.flow ? st.flow.enabled : false),
      trigger: { type: 'comment', posts: q.posts, mediaIds: q.posts === 'specific' ? q.mediaIds : (st.flow && st.flow.trigger.posts === 'next' && q.posts === 'next' ? st.flow.trigger.mediaIds : []), keywords: q.keywords, match: q.match, publicReplies: q.publicReply ? q.publicReplies : [], oncePerUser: true },
    };
    try {
      let f = st.flow;
      if (!f) f = await api('POST', '/api/flows', { ...body, enabled: false });
      Object.assign(body, Quick.compile(q, f.id));
      f = await api('PUT', '/api/flows/' + f.id, body);
      st.flow = f; st.name = f.name;
      toast(goLive ? 'Live! Comments will now get your DM 🚀' : 'Draft saved');
      if (location.hash !== '#/quick/' + f.id) history.replaceState(null, '', '#/quick/' + f.id);
      Quick.render();
    } catch (e) { toast(e.message); }
  },
};
window.Quick = Quick;
