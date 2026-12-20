// Ready-made automations (like ManyChat templates)
window.nid = () => Math.random().toString(36).slice(2, 9);
(function () {
  const id = window.nid;
  const msg = (x, y, text, extra = {}) => ({ id: id(), type: 'message', x, y, data: { text, image: '', buttons: [], quick: [], ...extra } });
  const btn = (title, type = 'step', url = '') => ({ id: id(), title, type, url, next: null });
  const qr = title => ({ id: id(), title, next: null });
  const pack = (name, trigger, nodes, start) => {
    const map = {}; nodes.forEach(n => { map[n.id] = n; });
    return { name, enabled: false, trigger: { keywords: [], match: 'contains', posts: 'all', mediaIds: [], publicReplies: [], oncePerUser: true, ...trigger }, nodes: map, start: start ? start.id : (nodes[0] && nodes[0].id) };
  };
  const replies = ['Sent you a DM {username} 📩', 'Check your inbox! 🔥', 'Just DMed you ✨'];

  window.TEMPLATES = [
    {
      key: 'comment_link', emoji: '💬', title: 'Comment → send link', desc: 'People comment a keyword on your reel and get your link in DMs. The most popular automation.',
      build() {
        const b = btn('Send me the link');
        const a = msg(380, 80, "Hey {first_name}! 👋 Thanks for commenting.\nTap below and I'll send it right over 👇", { buttons: [b] });
        const l = btn('Open link', 'url', 'https://');
        const c = msg(720, 80, "Here you go 🎁\nEnjoy, and follow for more!", { buttons: [l] });
        b.next = c.id;
        return pack('Comment → send link', { type: 'comment', keywords: ['LINK'], publicReplies: replies }, [a, c]);
      },
    },
    {
      key: 'sell_dm', emoji: '💳', title: 'Sell from DM (Razorpay / UPI)', desc: 'Comment a keyword, get the product details and a Pay button. Paste your Razorpay payment link.',
      build() {
        const b = btn('Show me');
        const a = msg(380, 80, "Hey {first_name}! 👋 Here's what you get:\n\n✅ Point one\n✅ Point two\n✅ Point three\n\nPrice: ₹499 (instant access)", { buttons: [b] });
        const pay = btn('Pay ₹499', 'url', 'https://rzp.io/');
        const c = msg(720, 80, 'Pay securely by UPI or card 👇\nYou get access right after payment.', { buttons: [pay] });
        b.next = c.id;
        return pack('Sell from DM', { type: 'comment', keywords: ['BUY'], publicReplies: replies }, [a, c]);
      },
    },
    {
      key: 'comment_email', emoji: '📧', title: 'Comment → collect email → link', desc: 'Grow your email list: ask for an email in DMs before sending the freebie.',
      build() {
        const b = btn('Yes, send it!');
        const a = msg(380, 60, "Hey {first_name}! Want the free resource? 🎁", { buttons: [b] });
        const i = { id: id(), type: 'input', x: 720, y: 60, data: { question: "Awesome! What's your best email? I'll send it there too 📩", field: 'email', kind: 'email', retry: '', quick: [] } };
        const t = { id: id(), type: 'action', x: 1060, y: 60, data: { addTags: ['lead'], removeTags: [], fieldKey: '', fieldValue: '', webhook: '' } };
        const l = btn('Get it here', 'url', 'https://');
        const d = msg(1400, 60, 'Thanks {first_name}! Here it is 👇', { buttons: [l] });
        b.next = i.id; i.next = t.id; t.next = d.id;
        return pack('Comment → email → link', { type: 'comment', keywords: ['FREE'], publicReplies: replies }, [a, i, t, d]);
      },
    },
    {
      key: 'follow_gate', emoji: '🔒', title: 'Follow-to-unlock freebie', desc: 'Only sends the link if they follow you, otherwise asks them to follow first.',
      build() {
        const b = btn('Get it 🎁');
        const a = msg(380, 120, "Hey {first_name}! Let me check something real quick 👀", { buttons: [b] });
        const cond = { id: id(), type: 'condition', x: 720, y: 120, data: { match: 'all', rules: [{ kind: 'follows', op: 'is', key: '', value: '' }] } };
        const l = btn('Open link', 'url', 'https://');
        const yes = msg(1060, 20, "You're a follower 🙌 Here's your link:", { buttons: [l] });
        const again = btn("I've followed ✅");
        const no = msg(1060, 300, "Almost there! Follow my account first, then tap below to unlock it 🔓", { buttons: [again] });
        b.next = cond.id; cond.yes = yes.id; cond.no = no.id; again.next = cond.id;
        return pack('Follow-to-unlock freebie', { type: 'comment', keywords: ['GUIDE'], publicReplies: replies }, [a, cond, yes, no]);
      },
    },
    {
      key: 'welcome', emoji: '👋', title: 'Welcome menu', desc: 'First-time DMs get a friendly menu: services, pricing or talk to a human.',
      build() {
        const q1 = qr('Services'), q2 = qr('Pricing'), q3 = qr('Talk to a human');
        const a = msg(380, 160, "Hey {first_name}, thanks for reaching out! 👋\nWhat can I help you with?", { quick: [q1, q2, q3] });
        const s = msg(720, 0, "I do brand design, UI/UX, motion graphics and video editing ✨\nSee my work here 👇", { buttons: [btn('Portfolio', 'url', 'https://')] });
        const p = msg(720, 200, "Projects start from ₹X. Tell me about your project and I'll share a custom quote 💬");
        const h = { id: id(), type: 'action', x: 720, y: 380, data: { addTags: ['wants-human'], removeTags: [], handoff: true, fieldKey: '', fieldValue: '', webhook: '' } };
        const hm = msg(1060, 380, "Got it! I'll reply personally very soon 🙏");
        q1.next = s.id; q2.next = p.id; q3.next = h.id; h.next = hm.id;
        return pack('Welcome menu', { type: 'welcome' }, [a, s, p, h, hm]);
      },
    },
    {
      key: 'lead_qualify', emoji: '🎯', title: 'Client lead qualifier', desc: 'Someone DMs "hire": ask name, email and budget, tag them and alert you.',
      build() {
        const n = { id: id(), type: 'input', x: 380, y: 100, data: { question: "Love that you want to work together! 🙌 What's your name?", field: 'full_name', kind: 'text', quick: [] } };
        const e = { id: id(), type: 'input', x: 720, y: 100, data: { question: 'Nice to meet you {full_name}! Your email?', field: 'email', kind: 'email', quick: [] } };
        const qa = qr('Under ₹25k'), qb = qr('₹25k–1L'), qc = qr('₹1L+');
        const bud = { id: id(), type: 'input', x: 1060, y: 100, data: { question: "What's your budget?", field: 'budget', kind: 'any', quick: [qa, qb, qc] } };
        const t = { id: id(), type: 'action', x: 1400, y: 100, data: { addTags: ['client-lead'], removeTags: [], handoff: true, fieldKey: '', fieldValue: '', webhook: '' } };
        const done = msg(1740, 100, "Perfect, thanks {first_name}! I'll get back to you within 24 hours 🚀");
        n.next = e.id; e.next = bud.id; bud.next = t.id; t.next = done.id;
        return pack('Client lead qualifier', { type: 'dm', keywords: ['hire', 'project', 'quote'] }, [n, e, bud, t, done]);
      },
    },
    {
      key: 'story_mention', emoji: '📣', title: 'Story mention thank-you', desc: 'Auto-thank everyone who tags you in their story.',
      build() {
        const a = msg(380, 100, 'Thanks so much for the shoutout {first_name}! 🙏💜');
        return pack('Story mention thank-you', { type: 'story_mention' }, [a]);
      },
    },
    {
      key: 'story_reply', emoji: '📸', title: 'Story reply → link', desc: 'Anyone who replies to your story with a keyword gets the link.',
      build() {
        const a = msg(380, 100, 'Here you go {first_name} 👇', { buttons: [btn('Open link', 'url', 'https://')] });
        return pack('Story reply → link', { type: 'story_reply', keywords: ['LINK'] }, [a]);
      },
    },
    {
      key: 'dm_keyword', emoji: '🔑', title: 'DM keyword reply', desc: 'Instant answer when a DM contains a keyword, e.g. "price".',
      build() {
        const a = msg(380, 100, 'Here are my rates 👇', { buttons: [btn('See pricing', 'url', 'https://')] });
        return pack('DM keyword reply', { type: 'dm', keywords: ['price', 'rates', 'pricing'] }, [a]);
      },
    },
    {
      key: 'ai_default', emoji: '🤖', title: 'AI assistant (default reply)', desc: "When no keyword matches, AI answers like you. Needs a free AI key in Settings.",
      build() {
        const a = { id: id(), type: 'ai', x: 380, y: 100, data: { prompt: 'Answer questions about my design services. If they want to hire me, ask them to type "hire".' } };
        return pack('AI assistant', { type: 'default' }, [a]);
      },
    },
    {
      key: 'blank', emoji: '✨', title: 'Start from scratch', desc: 'An empty automation with one message.',
      build() {
        const a = msg(380, 100, 'Hey {first_name}! 👋');
        return pack('Untitled automation', { type: 'comment', keywords: [] }, [a]);
      },
    },
  ];
})();
