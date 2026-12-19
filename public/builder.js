// Visual flow builder (drag nodes, connect ports, edit in side panel)
const TYPES = {
  message: { icon: '💬', bg: '#efebff', label: 'Send message', desc: 'Text, image, buttons, quick replies' },
  input: { icon: '✍️', bg: '#e4f6ee', label: 'Collect input', desc: 'Ask for email, phone or an answer' },
  condition: { icon: '🔀', bg: '#fff4dd', label: 'Condition', desc: 'Split by tag, field or follower' },
  action: { icon: '🏷️', bg: '#e6f1ff', label: 'Action', desc: 'Tag, save field, notify, hand off' },
  delay: { icon: '⏱️', bg: '#f0f0f6', label: 'Delay', desc: 'Wait before the next step' },
  random: { icon: '🎲', bg: '#fdeaf2', label: 'Randomizer', desc: 'A/B test different paths' },
  ai: { icon: '🤖', bg: '#efe9ff', label: 'AI reply', desc: 'Let AI answer their message' },
  goto: { icon: '↪️', bg: '#eef0f3', label: 'Start automation', desc: 'Jump to another automation' },
};
const VARS = ['first_name', 'name', 'username'];

const Builder = {
  async open(id) {
    if (Builder.dirty) { clearTimeout(Builder._t); await Builder.save(); }
    const root = $('#builder');
    root.innerHTML = '<div style="margin:auto"><div class="spin"></div></div>';
    try {
      const [flow, flows, settings] = await Promise.all([api('GET', '/api/flows/' + id), api('GET', '/api/flows'), App.state.settings ? Promise.resolve(App.state.settings) : api('GET', '/api/settings')]);
      Object.assign(Builder, { flow, flows: flows.filter(f => f.id !== id), settings, sel: null, media: null, saving: false, dirty: false });
      flow.triggerPos = flow.triggerPos || { x: 40, y: 100 };
      Builder.view = { x: innerWidth < 820 ? 10 : 30, y: 30, z: innerWidth < 820 ? 0.7 : 1 };
      Builder.render();
      if (innerWidth >= 820) Builder.select('trigger');
    } catch (e) { root.innerHTML = `<div class="empty" style="margin:auto">${esc(e.message)}<br><br><a class="btn" href="#/automations">Back</a></div>`; }
  },

  render() {
    const f = Builder.flow;
    $('#builder').innerHTML = `
      <div class="btop">
        <a class="btn icon" href="#/automations" title="Back">←</a>
        <input class="nm" id="fname" value="${esc(f.name)}">
        <span class="small muted hide-m" id="savest">Saved</span>
        <div style="margin-left:auto" class="row">
          <span class="small hide-m" style="font-weight:600">${f.enabled ? 'Live' : 'Off'}</span>
          <label class="switch"><input type="checkbox" id="fen" ${f.enabled ? 'checked' : ''}><span></span></label>
          <button class="btn primary" id="fsave">Save</button>
        </div>
      </div>
      <div class="bwrap">
        <div id="canvas"><div id="world"><svg id="wires" width="1" height="1"></svg></div>
          <div class="zoom"><button class="btn icon sm" data-z="1.15">＋</button><button class="btn icon sm" data-z="0.87">－</button><button class="btn icon sm" data-z="fit" title="Fit">⤢</button></div>
          <div class="addbar"><button class="btn grad" id="addstep" style="box-shadow:0 6px 20px rgba(107,78,255,.35);padding:10px 18px">＋ Add step</button></div>
        </div>
        <div id="panel" class="hidden"></div>
      </div>`;
    $('#fname').oninput = e => { f.name = e.target.value; Builder.changed(); };
    $('#fen').onchange = e => {
      const problems = Builder.problems();
      if (e.target.checked && problems.length) { e.target.checked = false; return toast(problems[0]); }
      f.enabled = e.target.checked; Builder.save(true).then(() => toast(f.enabled ? 'Automation is live ✅' : 'Automation paused')); Builder.render(); Builder.select(Builder.sel);
    };
    $('#fsave').onclick = () => Builder.save(true).then(() => toast('Saved ✅'));
    $('#addstep').onclick = e => { e.stopPropagation(); Builder.addMenu(e.clientX, e.clientY - 330, null); };
    $$('[data-z]').forEach(b => b.onclick = () => b.dataset.z === 'fit' ? Builder.fit() : Builder.zoomBy(Number(b.dataset.z)));
    Builder.drawNodes();
    Builder.bindCanvas();
  },

  problems() {
    const f = Builder.flow, t = f.trigger, p = [];
    if (['comment', 'dm', 'story_reply'].includes(t.type) && t.match !== 'any' && !t.keywords.length) p.push('Add at least one keyword to the trigger');
    if (t.type === 'comment' && t.posts === 'specific' && !t.mediaIds.length) p.push('Pick at least one post, or choose "Any post"');
    if (!f.start || !f.nodes[f.start]) p.push('Connect the trigger to a first step');
    for (const n of Object.values(f.nodes)) {
      if (n.type === 'message') {
        if (!(n.data.text || '').trim() && !n.data.image) p.push('A message step is empty');
        for (const b of n.data.buttons || []) if (b.type === 'url' && !/^https?:\/\/.+\..+/.test(b.url || '')) p.push(`Button "${b.title || 'untitled'}" needs a valid link`);
      }
    }
    return p;
  },

  // ---------------- nodes ----------------
  outputs(n) {
    if (n === 'trigger') return [{ key: 'start', label: 'Then' }];
    const d = n.data || {};
    switch (n.type) {
      case 'message': {
        const o = [];
        (d.buttons || []).forEach(b => o.push(b.type === 'url' ? { key: 'u:' + b.id, label: '🔗 ' + (b.title || 'Link'), noport: true, clicks: (n.clicks || {})[b.id] } : { key: 'b:' + b.id, label: b.title || 'Button', clicks: (n.clicks || {})[b.id] }));
        (d.quick || []).forEach(q => o.push({ key: 'q:' + q.id, label: '⚡ ' + (q.title || 'Quick reply'), clicks: (n.clicks || {})[q.id] }));
        const waits = (d.buttons || []).some(b => b.type !== 'url') || (d.quick || []).length;
        if (!waits) o.push({ key: 'next', label: 'Next step', plain: true });
        return o;
      }
      case 'condition': return [{ key: 'yes', label: '✅ Yes' }, { key: 'no', label: '❌ No' }];
      case 'random': return (d.variants || []).map((v, i) => ({ key: 'v:' + v.id, label: `${String.fromCharCode(65 + i)} · ${v.weight || 1} parts` }));
      case 'goto': return [];
      case 'input': return [{ key: 'next', label: 'After they answer', plain: true }];
      default: return [{ key: 'next', label: 'Next step', plain: true }];
    }
  },
  getT(n, key) {
    if (n === 'trigger') return Builder.flow.start;
    if (key === 'next' || key === 'yes' || key === 'no') return n[key];
    const [k, id] = key.split(':');
    const list = k === 'b' || k === 'u' ? n.data.buttons : k === 'q' ? n.data.quick : n.data.variants;
    const it = (list || []).find(x => x.id === id); return it && it.next;
  },
  setT(n, key, target) {
    if (n === 'trigger') { Builder.flow.start = target; return; }
    if (key === 'next' || key === 'yes' || key === 'no') { n[key] = target; return; }
    const [k, id] = key.split(':');
    const list = k === 'b' ? n.data.buttons : k === 'q' ? n.data.quick : n.data.variants;
    const it = (list || []).find(x => x.id === id); if (it) it.next = target;
  },
  preview(n) {
    const d = n.data || {};
    switch (n.type) {
      case 'message': return `${d.image ? `<div class="img" style="background-image:url('${esc(d.image)}')"></div>` : ''}<div class="prev">${esc(d.text || '') || '<span class="muted">Empty message, click to write</span>'}</div>`;
      case 'input': return `<div class="prev">${esc(d.question || 'Ask something…')}</div><div class="small muted" style="margin-top:6px">Saves to <b>${esc(d.field || '—')}</b> · ${d.kind || 'any'}</div>${(d.quick || []).length ? `<div style="margin-top:6px">${d.quick.map(q => `<span class="chip">${esc(q.title)}</span>`).join(' ')}</div>` : ''}`;
      case 'condition': return (d.rules || []).length ? d.rules.map(r => `<div>• ${r.kind === 'follows' ? (r.op === 'not' ? "Doesn't follow you" : 'Follows you') : r.kind === 'tag' ? `${r.op === 'not' ? 'Has no' : 'Has'} tag <b>${esc(r.value)}</b>` : `${esc(r.key)} ${r.op === 'empty' ? 'is empty' : r.op === 'filled' ? 'is filled' : r.op + ' ' + esc(r.value)}`}</div>`).join('') + `<div class="small muted">${d.match === 'any' ? 'Any' : 'All'} must match</div>` : '<span class="muted">Add a rule</span>';
      case 'action': {
        const parts = [];
        if ((d.addTags || []).length) parts.push('Add tag ' + d.addTags.map(t => `<b>${esc(t)}</b>`).join(', '));
        if ((d.removeTags || []).length) parts.push('Remove tag ' + d.removeTags.map(t => `<b>${esc(t)}</b>`).join(', '));
        if (d.fieldKey) parts.push(`Set <b>${esc(d.fieldKey)}</b> = ${esc(d.fieldValue)}`);
        if (d.handoff) parts.push('🙋 Hand off to you (pause bot)');
        if (d.unsubscribe) parts.push('Unsubscribe from broadcasts');
        if (d.webhook) parts.push('Send to webhook');
        return parts.length ? parts.map(p => `<div>• ${p}</div>`).join('') : '<span class="muted">Choose actions</span>';
      }
      case 'delay': return `Wait <b>${d.amount || 1} ${d.unit || 'minutes'}</b>`;
      case 'random': return `<span class="muted">Splits people randomly</span>`;
      case 'ai': return `<div class="prev">${esc(d.prompt || 'Replies using your AI settings')}</div>`;
      case 'goto': { const t = Builder.flows.find(x => x.id === d.flowId); return t ? `→ <b>${esc(t.name)}</b>` : '<span class="muted">Pick an automation</span>'; }
    }
    return '';
  },
  triggerPreview() {
    const t = Builder.flow.trigger, T = TRIG[t.type] || TRIG.none;
    let s = `<div style="font-weight:600">${T.e} ${T.t}</div>`;
    if (['comment', 'dm', 'story_reply'].includes(t.type)) s += `<div style="margin-top:6px">${t.match === 'any' ? '<span class="chip">any text</span>' : t.keywords.length ? t.keywords.map(k => `<span class="chip brand">${esc(k)}</span>`).join(' ') : '<span class="chip err">add keyword</span>'}</div>`;
    if (t.type === 'comment') s += `<div class="small muted" style="margin-top:6px">${t.posts === 'specific' ? `${t.mediaIds.length} selected post${t.mediaIds.length === 1 ? '' : 's'}` : 'Any post or reel'}${t.publicReplies.length ? ' · replies publicly' : ''}</div>`;
    return s;
  },
  nodeHtml(n) {
    const isT = n === 'trigger';
    const T = isT ? { icon: '⚡', bg: '#ffe3ed', label: 'When…' } : TYPES[n.type];
    const pos = isT ? Builder.flow.triggerPos : n;
    const outs = Builder.outputs(n);
    const id = isT ? 'trigger' : n.id;
    return `<div class="node ${isT ? 'trigger' : ''} ${Builder.sel === id ? 'sel' : ''}" data-node="${id}" style="left:${pos.x}px;top:${pos.y}px">
      ${isT ? '' : '<span class="inport"></span>'}
      <div class="nh"><span class="ni" style="background:${T.bg}">${T.icon}</span>${T.label}${isT ? '' : `<span style="margin-left:auto;font-weight:500" class="small muted">${n.type === 'message' && Builder.flow.start === n.id ? 'first' : ''}</span>`}</div>
      <div class="nb">${isT ? Builder.triggerPreview() : Builder.preview(n)}</div>
      ${outs.length ? `<div class="outs">${outs.map(o => `<div class="nout ${o.plain ? 'plain' : ''}"><span>${esc(o.label)}</span>${o.clicks ? `<span class="clk">${o.clicks} click${o.clicks === 1 ? '' : 's'}</span>` : ''}${o.noport ? '' : `<span class="port ${Builder.getT(n, o.key) ? 'on' : ''}" data-port="${esc(o.key)}" data-from="${id}"></span>`}</div>`).join('')}</div>` : ''}
    </div>`;
  },
  drawNodes() {
    const world = $('#world');
    $$('.node', world).forEach(n => n.remove());
    world.insertAdjacentHTML('beforeend', Builder.nodeHtml('trigger') + Object.values(Builder.flow.nodes).map(Builder.nodeHtml).join(''));
    Builder.applyView();
    requestAnimationFrame(Builder.drawWires);
  },
  redrawNode(id) {
    const old = $(`.node[data-node="${id}"]`);
    const n = id === 'trigger' ? 'trigger' : Builder.flow.nodes[id];
    if (!old || !n) return Builder.drawNodes();
    old.outerHTML = Builder.nodeHtml(n);
    requestAnimationFrame(Builder.drawWires);
  },
  portPos(el) {
    const w = $('#world').getBoundingClientRect(), r = el.getBoundingClientRect(), z = Builder.view.z;
    return { x: (r.left + r.width / 2 - w.left) / z, y: (r.top + r.height / 2 - w.top) / z };
  },
  curve(a, b) {
    const dx = Math.max(50, Math.abs(b.x - a.x) / 2);
    return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`;
  },
  drawWires() {
    const svg = $('#wires'); if (!svg) return;
    let paths = '';
    $$('.port').forEach(p => {
      const from = p.dataset.from, n = from === 'trigger' ? 'trigger' : Builder.flow.nodes[from];
      const t = n && Builder.getT(n, p.dataset.port);
      const target = t && $(`.node[data-node="${t}"] .inport`);
      if (target) paths += `<path d="${Builder.curve(Builder.portPos(p), Builder.portPos(target))}"/>`;
    });
    svg.innerHTML = paths + (Builder.temp ? `<path class="temp" d="${Builder.temp}"/>` : '');
  },

  // ---------------- view & input ----------------
  applyView() { const v = Builder.view; $('#world').style.transform = `translate(${v.x}px,${v.y}px) scale(${v.z})`; },
  zoomBy(f, cx, cy) {
    const v = Builder.view, c = $('#canvas').getBoundingClientRect();
    cx = cx ?? c.width / 2; cy = cy ?? c.height / 2;
    const nz = Math.min(1.6, Math.max(0.3, v.z * f));
    v.x = cx - (cx - v.x) * (nz / v.z); v.y = cy - (cy - v.y) * (nz / v.z); v.z = nz;
    Builder.applyView();
  },
  fit() {
    const all = [Builder.flow.triggerPos, ...Object.values(Builder.flow.nodes)];
    const minX = Math.min(...all.map(p => p.x)), minY = Math.min(...all.map(p => p.y));
    const maxX = Math.max(...all.map(p => p.x)) + 280, maxY = Math.max(...all.map(p => p.y)) + 260;
    const c = $('#canvas').getBoundingClientRect();
    const z = Math.min(1.2, Math.max(0.3, Math.min(c.width / (maxX - minX + 80), c.height / (maxY - minY + 120))));
    Builder.view = { z, x: -minX * z + 40, y: -minY * z + 30 };
    Builder.applyView(); requestAnimationFrame(Builder.drawWires);
  },
  toWorld(cx, cy) { const c = $('#canvas').getBoundingClientRect(), v = Builder.view; return { x: (cx - c.left - v.x) / v.z, y: (cy - c.top - v.y) / v.z }; },
  bindCanvas() {
    const canvas = $('#canvas');
    let mode = null, start = null, moved = false, target = null, orig = null;
    canvas.addEventListener('pointerdown', e => {
      if (e.target.closest('.zoom,.addbar,.menu')) return;
      $$('.menu').forEach(m => m.remove());
      const port = e.target.closest('.port');
      const node = e.target.closest('.node');
      start = { x: e.clientX, y: e.clientY }; moved = false;
      if (port) { mode = 'wire'; target = port; }
      else if (node) { mode = 'node'; target = node.dataset.node; const p = target === 'trigger' ? Builder.flow.triggerPos : Builder.flow.nodes[target]; orig = { x: p.x, y: p.y }; }
      else { mode = 'pan'; orig = { x: Builder.view.x, y: Builder.view.y }; canvas.classList.add('panning'); }
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
      if (!mode) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) moved = true;
      if (!moved) return;
      if (mode === 'pan') { Builder.view.x = orig.x + dx; Builder.view.y = orig.y + dy; Builder.applyView(); }
      else if (mode === 'node') {
        const p = target === 'trigger' ? Builder.flow.triggerPos : Builder.flow.nodes[target];
        p.x = Math.round(orig.x + dx / Builder.view.z); p.y = Math.round(orig.y + dy / Builder.view.z);
        const el = $(`.node[data-node="${target}"]`); el.style.left = p.x + 'px'; el.style.top = p.y + 'px';
        Builder.drawWires();
      } else if (mode === 'wire') {
        Builder.temp = Builder.curve(Builder.portPos(target), Builder.toWorld(e.clientX, e.clientY));
        Builder.drawWires();
      }
    });
    const end = e => {
      if (!mode) return;
      canvas.classList.remove('panning');
      if (mode === 'node') { if (moved) Builder.changed(); else Builder.select(target); }
      else if (mode === 'pan' && !moved) Builder.select(null);
      else if (mode === 'wire') {
        Builder.temp = null;
        const from = target.dataset.from, key = target.dataset.port;
        const n = from === 'trigger' ? 'trigger' : Builder.flow.nodes[from];
        if (!moved) { Builder.select(from); }
        else {
          const under = document.elementFromPoint(e.clientX, e.clientY);
          const tn = under && under.closest('.node');
          if (tn && tn.dataset.node !== 'trigger' && tn.dataset.node !== from) { Builder.setT(n, key, tn.dataset.node); Builder.changed(); Builder.redrawNode(from); }
          else if (!tn) Builder.addMenu(e.clientX, e.clientY, { n, key, from, at: Builder.toWorld(e.clientX, e.clientY) });
          Builder.drawWires();
        }
      }
      mode = null;
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) { const c = canvas.getBoundingClientRect(); Builder.zoomBy(e.deltaY < 0 ? 1.08 : 0.93, e.clientX - c.left, e.clientY - c.top); }
      else { Builder.view.x -= e.deltaX; Builder.view.y -= e.deltaY; Builder.applyView(); }
    }, { passive: false });
    addEventListener('resize', Builder.drawWires);
  },
  addMenu(x, y, link) {
    $$('.menu').forEach(m => m.remove());
    const m = h(`<div class="menu">${Object.entries(TYPES).map(([k, t]) => `<button data-t="${k}"><span class="ni" style="background:${t.bg}">${t.icon}</span><span>${t.label}<small>${t.desc}</small></span></button>`).join('')}</div>`);
    const c = $('#canvas').getBoundingClientRect();
    m.style.left = Math.max(8, Math.min(x - c.left, c.width - 240)) + 'px';
    m.style.top = Math.max(8, Math.min(y - c.top, c.height - 420)) + 'px';
    $('#canvas').append(m);
    m.addEventListener('pointerdown', e => e.stopPropagation());
    $$('button', m).forEach(b => b.onclick = () => {
      m.remove();
      let at = link && link.at;
      if (!at) { const cc = $('#canvas').getBoundingClientRect(); at = Builder.toWorld(cc.left + cc.width / 2 - 130, cc.top + 80); }
      const n = Builder.newNode(b.dataset.t, at.x, at.y);
      if (link) { Builder.setT(link.n, link.key, n.id); }
      else if (!Builder.flow.start) Builder.flow.start = n.id;
      Builder.changed(); Builder.drawNodes(); Builder.select(n.id);
    });
  },
  newNode(type, x, y) {
    const id = nid();
    const data = {
      message: { text: '', image: '', buttons: [], quick: [] },
      input: { question: '', field: 'email', kind: 'email', retry: '', quick: [] },
      condition: { match: 'all', rules: [{ kind: 'tag', op: 'is', key: '', value: '' }] },
      action: { addTags: [], removeTags: [], fieldKey: '', fieldValue: '', webhook: '', handoff: false },
      delay: { amount: 5, unit: 'minutes' },
      random: { variants: [{ id: nid(), weight: 1, next: null }, { id: nid(), weight: 1, next: null }] },
      ai: { prompt: '' },
      goto: { flowId: '' },
    }[type];
    const n = { id, type, x: Math.round(x), y: Math.round(y), data, next: null };
    Builder.flow.nodes[id] = n;
    return n;
  },
  removeNode(id) {
    const f = Builder.flow;
    delete f.nodes[id];
    if (f.start === id) f.start = null;
    for (const n of Object.values(f.nodes)) {
      ['next', 'yes', 'no'].forEach(k => { if (n[k] === id) n[k] = null; });
      [...(n.data.buttons || []), ...(n.data.quick || []), ...(n.data.variants || [])].forEach(b => { if (b.next === id) b.next = null; });
    }
    Builder.sel = null; Builder.changed(); Builder.drawNodes(); $('#panel').classList.add('hidden');
  },
  duplicateNode(id) {
    const o = Builder.flow.nodes[id], copy = JSON.parse(JSON.stringify(o));
    copy.id = nid(); copy.x += 40; copy.y += 40; copy.next = copy.yes = copy.no = null; delete copy.clicks;
    [...(copy.data.buttons || []), ...(copy.data.quick || []), ...(copy.data.variants || [])].forEach(b => { b.id = nid(); b.next = null; });
    Builder.flow.nodes[copy.id] = copy; Builder.changed(); Builder.drawNodes(); Builder.select(copy.id);
  },

  // ---------------- saving ----------------
  changed() {
    Builder.dirty = true;
    const s = $('#savest'); if (s) s.textContent = 'Saving…';
    clearTimeout(Builder._t); Builder._t = setTimeout(() => Builder.save(), 900);
  },
  async save(force) {
    if (!Builder.dirty && !force) return;
    const f = Builder.flow;
    try {
      await api('PUT', '/api/flows/' + f.id, { name: f.name, enabled: f.enabled, trigger: f.trigger, nodes: f.nodes, start: f.start || null, triggerPos: f.triggerPos });
      Builder.dirty = false; const s = $('#savest'); if (s) s.textContent = 'Saved';
    } catch (e) { toast('Could not save: ' + e.message); }
  },

  // ---------------- side panel ----------------
  select(id) {
    Builder.sel = id;
    $$('.node').forEach(n => n.classList.toggle('sel', n.dataset.node === id));
    const p = $('#panel');
    if (!id) { p.classList.add('hidden'); return; }
    p.classList.remove('hidden');
    if (id === 'trigger') return Builder.triggerPanel(p);
    const n = Builder.flow.nodes[id];
    if (!n) return p.classList.add('hidden');
    const T = TYPES[n.type];
    p.innerHTML = `<div class="phd"><span class="ni" style="background:${T.bg};width:28px;height:28px;border-radius:8px;display:grid;place-items:center">${T.icon}</span><b class="grow">${T.label}</b>
      <button class="btn icon sm" data-dup title="Duplicate">⧉</button><button class="btn icon sm danger" data-del title="Delete">🗑</button><button class="btn icon sm" data-close>✕</button></div><div class="pbd"></div>`;
    $('[data-close]', p).onclick = () => Builder.select(null);
    $('[data-del]', p).onclick = () => Builder.removeNode(id);
    $('[data-dup]', p).onclick = () => Builder.duplicateNode(id);
    const body = $('.pbd', p);
    const up = () => { Builder.changed(); Builder.redrawNode(id); };
    const again = () => { up(); Builder.select(id); };
    (Builder.panels[n.type] || (() => { }))(body, n, n.data, up, again);
    Builder.outputsUI(body, n, again);
  },
  outputsUI(body, n, again) {
    const outs = Builder.outputs(n).filter(o => !o.noport);
    if (!outs.length) return;
    const nodes = Object.values(Builder.flow.nodes).filter(x => x.id !== n.id);
    const label = x => `${TYPES[x.type].icon} ${(x.type === 'message' ? (x.data.text || 'Message') : x.type === 'input' ? (x.data.question || 'Collect input') : TYPES[x.type].label).slice(0, 34)}`;
    const box = h(`<div><label class="f" style="margin-top:20px">Where to go next</label>${outs.map(o => `<div class="row" style="margin-top:6px"><span class="small" style="width:120px;flex:none;font-weight:600">${esc(o.label)}</span><select class="inp" data-out="${esc(o.key)}"><option value="">— nothing (end) —</option>${nodes.map(x => `<option value="${x.id}" ${Builder.getT(n, o.key) === x.id ? 'selected' : ''}>${esc(label(x))}</option>`).join('')}<option value="__new">＋ New step…</option></select></div>`).join('')}<div class="hint">Tip: you can also drag from a ● dot on the canvas to another step.</div></div>`);
    $$('[data-out]', box).forEach(s => s.onchange = () => {
      if (s.value === '__new') {
        const r = s.getBoundingClientRect();
        const at = { x: (n.x || Builder.flow.triggerPos.x) + 340, y: (n.y || Builder.flow.triggerPos.y) + 40 };
        Builder.addMenu(r.left - 260, r.top - 200, { n, key: s.dataset.out, from: n.id || 'trigger', at });
        return;
      }
      Builder.setT(n, s.dataset.out, s.value || null); again();
    });
    body.append(box);
  },
  varChips(textarea, extra) {
    const vars = [...VARS, ...((Builder.settings.fields) || [])];
    const w = h(`<div class="row" style="flex-wrap:wrap;gap:5px;margin-top:6px">${vars.map(v => `<button type="button" class="chip" style="border:0;cursor:pointer" data-v="${v}">{${v}}</button>`).join('')}</div>`);
    $$('[data-v]', w).forEach(b => b.onclick = () => {
      const t = textarea, s = t.selectionStart ?? t.value.length;
      t.value = t.value.slice(0, s) + `{${b.dataset.v}}` + t.value.slice(t.selectionEnd ?? s);
      t.dispatchEvent(new Event('input')); t.focus();
    });
    return w;
  },

  triggerPanel(p) {
    const t = Builder.flow.trigger;
    p.innerHTML = `<div class="phd"><span class="ni" style="background:#ffe3ed;width:28px;height:28px;border-radius:8px;display:grid;place-items:center">⚡</span><b class="grow">Trigger</b><button class="btn icon sm" data-close>✕</button></div><div class="pbd"></div>`;
    $('[data-close]', p).onclick = () => Builder.select(null);
    const body = $('.pbd', p);
    const up = () => { Builder.changed(); Builder.redrawNode('trigger'); };
    const again = () => { up(); Builder.triggerPanel(p); };
    body.innerHTML = `<label class="f">Start this automation when…</label><select class="inp" id="tt">${Object.entries(TRIG).map(([k, v]) => `<option value="${k}" ${t.type === k ? 'selected' : ''}>${v.e} ${v.t}</option>`).join('')}</select><div id="tb"></div>`;
    $('#tt', body).onchange = e => { t.type = e.target.value; again(); };
    const tb = $('#tb', body);
    const info = {
      story_mention: 'Runs when someone tags you in their story.',
      welcome: 'Runs the first time a new person DMs you, if no keyword matched.',
      default: 'Runs when a DM matches no other automation (max once per 12h per person).',
      none: "Doesn't start on its own. Use it from buttons, conversation starters, broadcasts or Live Chat.",
    }[t.type];
    if (info) tb.innerHTML = `<div class="hint">${info}</div>`;
    if (['comment', 'dm', 'story_reply'].includes(t.type)) {
      tb.innerHTML = `<label class="f">${t.type === 'comment' ? 'Comment' : 'Message'} contains</label><div class="seg" id="tm">${[['contains', 'Keyword'], ['exact', 'Exact match'], ['any', 'Any text']].map(([k, l]) => `<button data-k="${k}" class="${t.match === k ? 'on' : ''}">${l}</button>`).join('')}</div><div id="kw" style="margin-top:8px"></div>`;
      $$('#tm button', tb).forEach(b => b.onclick = () => { t.match = b.dataset.k; again(); });
      if (t.match !== 'any') $('#kw', tb).append(tagInput(t.keywords, [], v => { t.keywords = v; up(); }));
      if (t.match === 'contains') tb.insertAdjacentHTML('beforeend', '<div class="hint">Matches whole words, any letter case: <b>link</b> fires on "send LINK pls" but not "blinking". Hindi and emoji work too.</div>');
    }
    if (t.type === 'comment') {
      tb.insertAdjacentHTML('beforeend', `<label class="f">On which posts?</label><div class="seg" id="tp"><button data-k="all" class="${t.posts !== 'specific' ? 'on' : ''}">Any post or reel</button><button data-k="specific" class="${t.posts === 'specific' ? 'on' : ''}">Specific posts</button></div><div id="media"></div>
        <label class="f">Reply publicly under the comment <small>(one per line, picked at random)</small></label><textarea class="inp" id="pr" placeholder="Sent you a DM {username} 📩">${esc(t.publicReplies.join('\n'))}</textarea>
        <label class="check"><input type="checkbox" id="opu" ${t.oncePerUser !== false ? 'checked' : ''}> Only once per person per post</label>
        <div class="hint">💡 Instagram lets you send <b>one</b> DM to a commenter until they reply. Put a <b>button</b> in your first message ("Send me the link"). When they tap it, the conversation opens and the rest of your flow runs, just like ManyChat.</div>`);
      $$('#tp button', tb).forEach(b => b.onclick = () => { t.posts = b.dataset.k; again(); });
      $('#pr', tb).oninput = e => { t.publicReplies = e.target.value.split('\n').map(s => s.trim()).filter(Boolean); up(); };
      $('#opu', tb).onchange = e => { t.oncePerUser = e.target.checked; up(); };
      if (t.posts === 'specific') Builder.mediaPicker($('#media', tb), t, up);
    }
  },
  async mediaPicker(el, t, up) {
    el.innerHTML = '<div class="spin" style="margin-top:10px"></div>';
    if (!Builder.media) { try { Builder.media = (await api('GET', '/api/media')).data || []; } catch (e) { Builder.media = []; } }
    const draw = () => {
      el.innerHTML = (Builder.media.length ? `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:10px">${Builder.media.map(m => {
        const on = t.mediaIds.includes(m.id);
        return `<div data-m="${m.id}" title="${esc((m.caption || '').slice(0, 80))}" style="aspect-ratio:1;border-radius:8px;background:#ddd url('${esc(m.thumbnail_url || m.media_url || '')}') center/cover;cursor:pointer;position:relative;outline:${on ? '3px solid var(--brand)' : 'none'};outline-offset:-3px">${on ? '<span style="position:absolute;top:4px;right:4px;background:var(--brand);color:#fff;border-radius:50%;width:20px;height:20px;display:grid;place-items:center;font-size:11px">✓</span>' : ''}</div>`;
      }).join('')}</div>` : '<div class="hint">Connect Instagram to pick posts here, or paste post IDs below.</div>') +
        `<label class="f">Post IDs <small>(${t.mediaIds.length} selected)</small></label><input class="inp" id="mids" value="${esc(t.mediaIds.join(', '))}">`;
      $$('[data-m]', el).forEach(d => d.onclick = () => { const i = t.mediaIds.indexOf(d.dataset.m); i >= 0 ? t.mediaIds.splice(i, 1) : t.mediaIds.push(d.dataset.m); up(); draw(); });
      $('#mids', el).onchange = e => { t.mediaIds = e.target.value.split(',').map(s => s.trim()).filter(Boolean); up(); draw(); };
    };
    draw();
  },

  panels: {
    message(body, n, d, up, again) {
      body.innerHTML = `<label class="f">Message</label><textarea class="inp" id="mt" rows="4" maxlength="1000" placeholder="Hey {first_name}! 👋">${esc(d.text)}</textarea><div id="vars"></div>
        <label class="f">Image URL <small>(optional)</small></label><input class="inp" id="mi" value="${esc(d.image || '')}" placeholder="https://…/image.jpg">
        <label class="f">Buttons <small>(up to 3)</small></label><div id="bl"></div>
        <button class="btn sm" id="ab" style="margin-top:8px" ${(d.buttons || []).length >= 3 || (d.quick || []).length ? 'disabled' : ''}>＋ Add button</button>
        <label class="f">Quick replies <small>(tap-to-answer chips, up to 13)</small></label><div id="ql"></div>
        <button class="btn sm" id="aq" style="margin-top:8px" ${(d.quick || []).length >= 13 || (d.buttons || []).length ? 'disabled' : ''}>＋ Add quick reply</button>
        ${(d.buttons || []).length || (d.quick || []).length ? '' : '<div class="hint">Use either buttons or quick replies in one message, not both.</div>'}`;
      const mt = $('#mt', body);
      mt.oninput = () => { d.text = mt.value; up(); };
      $('#vars', body).append(Builder.varChips(mt));
      $('#mi', body).oninput = e => { d.image = e.target.value.trim(); up(); };
      $('#bl', body).innerHTML = (d.buttons || []).map((b, i) => `<div class="subbox"><div class="row"><input class="inp" data-bt="${i}" maxlength="20" value="${esc(b.title)}" placeholder="Button text"><button class="btn icon sm" data-br="${i}">✕</button></div>
        <div class="seg" style="margin-top:8px"><button data-bk="${i}" data-k="step" class="${b.type !== 'url' ? 'on' : ''}">Go to a step</button><button data-bk="${i}" data-k="url" class="${b.type === 'url' ? 'on' : ''}">Open a link</button></div>
        ${b.type === 'url' ? `<input class="inp" data-bu="${i}" style="margin-top:8px" value="${esc(b.url || '')}" placeholder="https://"><input class="inp" data-btag="${i}" style="margin-top:6px" value="${esc(b.tag || '')}" placeholder="Tag people who click (optional)">` : ''}</div>`).join('');
      $$('[data-bt]', body).forEach(x => x.oninput = () => { d.buttons[x.dataset.bt].title = x.value; up(); });
      $$('[data-bu]', body).forEach(x => x.oninput = () => { d.buttons[x.dataset.bu].url = x.value.trim(); up(); });
      $$('[data-btag]', body).forEach(x => x.oninput = () => { d.buttons[x.dataset.btag].tag = x.value.trim(); up(); });
      $$('[data-bk]', body).forEach(x => x.onclick = () => { const b = d.buttons[x.dataset.bk]; b.type = x.dataset.k; if (b.type === 'url') b.next = null; again(); });
      $$('[data-br]', body).forEach(x => x.onclick = () => { d.buttons.splice(+x.dataset.br, 1); again(); });
      $('#ab', body).onclick = () => { d.buttons = d.buttons || []; d.buttons.push({ id: nid(), title: '', type: 'step', url: '', next: null }); again(); };
      $('#ql', body).innerHTML = (d.quick || []).map((q, i) => `<div class="listitem"><input class="inp" data-qt="${i}" maxlength="20" value="${esc(q.title)}" placeholder="e.g. Yes please"><button class="btn icon sm" data-qr="${i}">✕</button></div>`).join('');
      $$('[data-qt]', body).forEach(x => x.oninput = () => { d.quick[x.dataset.qt].title = x.value; up(); });
      $$('[data-qr]', body).forEach(x => x.onclick = () => { d.quick.splice(+x.dataset.qr, 1); again(); });
      $('#aq', body).onclick = () => { d.quick = d.quick || []; d.quick.push({ id: nid(), title: '', next: null }); again(); };
    },
    input(body, n, d, up, again) {
      const fields = [...new Set([...(Builder.settings.fields || []), d.field].filter(Boolean))];
      body.innerHTML = `<label class="f">Question</label><textarea class="inp" id="iq" placeholder="What's your email? 📩">${esc(d.question)}</textarea><div id="vars"></div>
        <label class="f">Expect</label><select class="inp" id="ik">${[['email', 'Email'], ['phone', 'Phone number'], ['number', 'Number'], ['text', 'Text'], ['any', 'Anything']].map(([k, l]) => `<option value="${k}" ${d.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <label class="f">Save answer to field</label><div class="row"><select class="inp" id="if">${fields.map(f => `<option ${d.field === f ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select><button class="btn sm" id="inf">New</button></div>
        <label class="f">If the answer looks wrong, say <small>(asked once, then the flow moves on)</small></label><input class="inp" id="ir" value="${esc(d.retry || '')}" placeholder="Hmm, that doesn't look right. Try again?">
        <label class="f">Suggested answers <small>(optional quick replies)</small></label><div id="iql"></div><button class="btn sm" id="iaq" style="margin-top:8px">＋ Add answer</button>`;
      const iq = $('#iq', body); iq.oninput = () => { d.question = iq.value; up(); };
      $('#vars', body).append(Builder.varChips(iq));
      $('#ik', body).onchange = e => { d.kind = e.target.value; up(); };
      $('#if', body).onchange = e => { d.field = e.target.value; up(); };
      $('#inf', body).onclick = () => { const v = prompt('New field name (e.g. city, budget)'); if (v) { const k = v.trim().toLowerCase().replace(/\s+/g, '_'); d.field = k; if (!Builder.settings.fields.includes(k)) Builder.settings.fields.push(k); api('PUT', '/api/settings', { fields: Builder.settings.fields }); again(); } };
      $('#ir', body).oninput = e => { d.retry = e.target.value; up(); };
      $('#iql', body).innerHTML = (d.quick || []).map((q, i) => `<div class="listitem"><input class="inp" data-qt="${i}" maxlength="20" value="${esc(q.title)}"><button class="btn icon sm" data-qr="${i}">✕</button></div>`).join('');
      $$('[data-qt]', body).forEach(x => x.oninput = () => { d.quick[x.dataset.qt].title = x.value; up(); });
      $$('[data-qr]', body).forEach(x => x.onclick = () => { d.quick.splice(+x.dataset.qr, 1); again(); });
      $('#iaq', body).onclick = () => { d.quick = d.quick || []; d.quick.push({ id: nid(), title: '' }); again(); };
    },
    condition(body, n, d, up, again) {
      const fields = Builder.settings.fields || [];
      body.innerHTML = `<label class="f">Go to "Yes" if</label><div class="seg" id="cm"><button data-k="all" class="${d.match !== 'any' ? 'on' : ''}">All rules match</button><button data-k="any" class="${d.match === 'any' ? 'on' : ''}">Any rule matches</button></div><div id="rules"></div><button class="btn sm" id="ar" style="margin-top:10px">＋ Add rule</button>`;
      $$('#cm button', body).forEach(b => b.onclick = () => { d.match = b.dataset.k; again(); });
      $('#rules', body).innerHTML = (d.rules || []).map((r, i) => `<div class="subbox"><div class="row"><select class="inp" data-rk="${i}"><option value="tag" ${r.kind === 'tag' ? 'selected' : ''}>Tag</option><option value="field" ${r.kind === 'field' ? 'selected' : ''}>Field</option><option value="follows" ${r.kind === 'follows' ? 'selected' : ''}>Follows me</option></select><button class="btn icon sm" data-rr="${i}">✕</button></div>
        ${r.kind === 'tag' ? `<div class="row" style="margin-top:6px"><select class="inp" data-ro="${i}" style="width:120px"><option value="is" ${r.op !== 'not' ? 'selected' : ''}>has</option><option value="not" ${r.op === 'not' ? 'selected' : ''}>doesn't have</option></select><input class="inp" data-rv="${i}" list="tagl" value="${esc(r.value)}" placeholder="tag"></div>` : ''}
        ${r.kind === 'field' ? `<div class="row" style="margin-top:6px"><select class="inp" data-rkey="${i}">${fields.map(f => `<option ${r.key === f ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select><select class="inp" data-ro="${i}" style="width:120px">${[['is', 'is'], ['contains', 'contains'], ['filled', 'is filled'], ['empty', 'is empty']].map(([k, l]) => `<option value="${k}" ${r.op === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>${['filled', 'empty'].includes(r.op) ? '' : `<input class="inp" data-rv="${i}" style="margin-top:6px" value="${esc(r.value)}" placeholder="value">`}` : ''}
        ${r.kind === 'follows' ? `<select class="inp" data-ro="${i}" style="margin-top:6px"><option value="is" ${r.op !== 'not' ? 'selected' : ''}>Follows my account</option><option value="not" ${r.op === 'not' ? 'selected' : ''}>Doesn't follow my account</option></select>` : ''}</div>`).join('') + `<datalist id="tagl">${(Builder.settings.tags || []).map(t => `<option value="${esc(t)}">`).join('')}</datalist>`;
      $$('[data-rk]', body).forEach(x => x.onchange = () => { const r = d.rules[x.dataset.rk]; r.kind = x.value; r.op = 'is'; r.key = fields[0] || ''; again(); });
      $$('[data-ro]', body).forEach(x => x.onchange = () => { d.rules[x.dataset.ro].op = x.value; again(); });
      $$('[data-rv]', body).forEach(x => x.oninput = () => { d.rules[x.dataset.rv].value = x.value; up(); });
      $$('[data-rkey]', body).forEach(x => x.onchange = () => { d.rules[x.dataset.rkey].key = x.value; up(); });
      $$('[data-rr]', body).forEach(x => x.onclick = () => { d.rules.splice(+x.dataset.rr, 1); again(); });
      $('#ar', body).onclick = () => { d.rules = d.rules || []; d.rules.push({ kind: 'tag', op: 'is', key: '', value: '' }); again(); };
    },
    action(body, n, d, up) {
      const fields = Builder.settings.fields || [];
      body.innerHTML = `<label class="f">Add tags</label><div id="at"></div><label class="f">Remove tags</label><div id="rt"></div>
        <label class="f">Set a field</label><div class="row"><select class="inp" id="fk"><option value="">—</option>${fields.map(f => `<option ${d.fieldKey === f ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select><input class="inp" id="fv" value="${esc(d.fieldValue || '')}" placeholder="value"></div>
        <label class="check"><input type="checkbox" id="ho" ${d.handoff ? 'checked' : ''}> 🙋 Hand off to me: pause the bot and flag the chat in Live Chat</label>
        <label class="check"><input type="checkbox" id="us" ${d.unsubscribe ? 'checked' : ''}> Unsubscribe from broadcasts</label>
        <label class="f">Send contact to a webhook <small>(Make, Zapier, Google Sheets…)</small></label><input class="inp" id="wh" value="${esc(d.webhook || '')}" placeholder="https://hook…">`;
      $('#at', body).append(tagInput(d.addTags || [], Builder.settings.tags, v => { d.addTags = v; up(); }));
      $('#rt', body).append(tagInput(d.removeTags || [], Builder.settings.tags, v => { d.removeTags = v; up(); }));
      $('#fk', body).onchange = e => { d.fieldKey = e.target.value; up(); };
      $('#fv', body).oninput = e => { d.fieldValue = e.target.value; up(); };
      $('#ho', body).onchange = e => { d.handoff = e.target.checked; up(); };
      $('#us', body).onchange = e => { d.unsubscribe = e.target.checked; up(); };
      $('#wh', body).oninput = e => { d.webhook = e.target.value.trim(); up(); };
    },
    delay(body, n, d, up) {
      body.innerHTML = `<label class="f">Wait</label><div class="row"><input class="inp" type="number" min="1" id="da" value="${d.amount || 1}" style="width:110px"><select class="inp" id="du">${['seconds', 'minutes', 'hours', 'days'].map(u => `<option ${d.unit === u ? 'selected' : ''}>${u}</option>`).join('')}</select></div>
        <div class="hint">Instagram only lets you message people within 24 hours of their last message, so keep delays under a day.</div>`;
      $('#da', body).oninput = e => { d.amount = Number(e.target.value) || 1; up(); };
      $('#du', body).onchange = e => { d.unit = e.target.value; up(); };
    },
    random(body, n, d, up, again) {
      body.innerHTML = `<label class="f">Paths <small>(higher weight = more people)</small></label><div id="vl"></div><button class="btn sm" id="av" style="margin-top:8px">＋ Add path</button>`;
      $('#vl', body).innerHTML = d.variants.map((v, i) => `<div class="listitem"><b style="width:24px">${String.fromCharCode(65 + i)}</b><input class="inp" type="number" min="1" data-w="${i}" value="${v.weight || 1}"><button class="btn icon sm" data-vr="${i}" ${d.variants.length <= 2 ? 'disabled' : ''}>✕</button></div>`).join('');
      $$('[data-w]', body).forEach(x => x.oninput = () => { d.variants[x.dataset.w].weight = Number(x.value) || 1; up(); });
      $$('[data-vr]', body).forEach(x => x.onclick = () => { d.variants.splice(+x.dataset.vr, 1); again(); });
      $('#av', body).onclick = () => { d.variants.push({ id: nid(), weight: 1, next: null }); again(); };
    },
    ai(body, n, d, up) {
      const ok = Builder.settings.ai && Builder.settings.ai.apiKey;
      body.innerHTML = `${ok ? '' : '<div class="banner warn" style="margin-top:12px"><div class="small">Add a free AI key in <a href="#/settings">Settings → AI replies</a> first.</div></div>'}
        <label class="f">Extra instructions for this step <small>(optional)</small></label><textarea class="inp" id="ap" placeholder="Answer questions about my Figma course. Keep it under 2 sentences.">${esc(d.prompt || '')}</textarea>
        <div class="hint">The AI reads the last few messages and your "About you" notes from Settings, then replies in the same language they use.</div>`;
      $('#ap', body).oninput = e => { d.prompt = e.target.value; up(); };
    },
    goto(body, n, d, up) {
      body.innerHTML = `<label class="f">Start this automation</label><select class="inp" id="gf"><option value="">—</option>${Builder.flows.map(f => `<option value="${f.id}" ${d.flowId === f.id ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select>`;
      $('#gf', body).onchange = e => { d.flowId = e.target.value; up(); };
    },
  },
};
window.Builder = Builder;
window.addEventListener('beforeunload', () => { if (Builder.dirty) Builder.save(); });
