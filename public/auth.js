// AutoDM Pro sign-in (Google or mobile OTP via Firebase), used as a pop-up on the website and on /login.
(function () {
  const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';
  const css = `
  .ax-overlay{position:fixed;inset:0;z-index:1000;background:rgba(12,10,14,.55);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);display:grid;place-items:center;padding:20px;animation:axfade .2s ease-out}
  @keyframes axfade{from{opacity:0}to{opacity:1}}
  .ax-modal{position:relative;width:100%;max-width:440px;max-height:calc(100svh - 40px);overflow:auto;background:#fff;border-radius:24px;padding:36px 32px 28px;box-shadow:0 30px 80px rgba(0,0,0,.3);animation:axrise .25s ease-out}
  @keyframes axrise{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
  .ax-close{position:absolute;top:14px;right:14px;width:36px;height:36px;border-radius:50%;border:0;background:var(--mist,#f6f6f8);font-size:20px;line-height:1;cursor:pointer;color:var(--ink,#0f0f14)}
  .ax h2{font-size:28px;letter-spacing:-.035em;margin:0;font-weight:650}
  .ax .ax-sub{color:var(--grey,#6e6e7a);margin:8px 0 24px;font-size:16px}
  .ax-g{width:100%;justify-content:center;gap:12px;background:#fff!important;color:var(--ink,#0f0f14)!important;box-shadow:inset 0 0 0 1px var(--line,#e9e9ee);padding:15px 20px}
  .ax-g:hover{background:var(--mist,#f6f6f8)!important}
  .ax-or{display:flex;align-items:center;gap:14px;color:var(--grey,#6e6e7a);font-size:14px;margin:20px 0}
  .ax-or::before,.ax-or::after{content:"";flex:1;height:1px;background:var(--line,#e9e9ee)}
  .ax form{display:grid;gap:12px}
  .ax label{display:grid;gap:7px;font-size:14px;font-weight:500;color:var(--ink-2,#3a3a44)}
  .ax-row{display:flex;gap:8px}.ax-cc{flex:none;width:78px;text-align:center}
  .ax form .btn{width:100%}
  .ax-msg{min-height:1.5em;font-size:15px;font-weight:500;margin:12px 0 0}
  .ax-msg.err{color:#C11A59}.ax-msg.ok{color:var(--green,#17a36b)}
  .ax-note{font-size:13px;color:var(--grey,#6e6e7a);margin:18px 0 0;line-height:1.5}.ax-note a{color:var(--ink-2,#3a3a44)}
  .ax-link{background:none;border:0;padding:0;color:var(--ink-2,#3a3a44);font:inherit;font-size:14px;text-decoration:underline;cursor:pointer;justify-self:start}
  .ax-hidden{display:none!important}`;
  const G = '<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
  const F = '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#1877F2"/><path fill="#fff" d="M13.4 19.5v-6.2h2.1l.3-2.4h-2.4V9.4c0-.7.2-1.2 1.2-1.2h1.3V6.1c-.2 0-1-.1-1.9-.1-1.9 0-3.2 1.2-3.2 3.3v1.7H8.7v2.4h2.1v6.2z"/></svg>';
  const html = (title) => `
    <h2 id="ax-title">${title}</h2>
    <p class="ax-sub">Use your Google account or mobile number. New here? We'll create your free account.</p>
    <button class="btn ax-g" type="button" data-ax="google">${G} Continue with Google</button>
    <button class="btn ax-g ax-hidden" type="button" data-ax="facebook">${F} Continue with Facebook</button>
    <div class="ax-or">or use your mobile number</div>
    <form data-ax="phone-form" novalidate>
      <label>Mobile number
        <span class="ax-row"><input class="field ax-cc" data-ax="cc" value="+91" aria-label="Country code" inputmode="tel" maxlength="5"><input class="field" data-ax="phone" type="tel" inputmode="numeric" autocomplete="tel-national" placeholder="98765 43210" maxlength="14"></span>
      </label>
      <button class="btn" data-ax="send" type="submit">Send OTP</button>
    </form>
    <form data-ax="code-form" class="ax-hidden" novalidate>
      <label>Enter the 6-digit code sent to <span data-ax="sent-to"></span>
        <input class="field" data-ax="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••"></label>
      <button class="btn" type="submit">Verify and continue</button>
      <button class="ax-link" type="button" data-ax="change">Change number</button>
    </form>
    <p class="ax-msg" data-ax="msg" role="status"></p>
    <p class="ax-note">By continuing you agree to our <a href="/terms">Terms</a> and <a href="/privacy">Privacy policy</a>. After logging in you'll connect Instagram in a small Instagram window. We never see your Instagram password.</p>
    <div data-ax="recaptcha"></div>`;

  let ready, auth;
  const loadScript = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
  function boot() {
    if (ready) return ready;
    ready = (async () => {
      const cfg = await fetch('/api/public-config').then(r => r.json()).catch(() => ({}));
      if (!cfg.firebase) throw new Error('Login is being set up. Please check back in a few minutes.');
      if (!window.firebase) { await loadScript(FB + 'firebase-app-compat.js'); await loadScript(FB + 'firebase-auth-compat.js'); }
      if (!firebase.apps.length) firebase.initializeApp(cfg.firebase);
      auth = firebase.auth(); auth.useDeviceLanguage();
      return auth;
    })();
    ready.catch(() => { ready = null; });
    return ready;
  }
  const friendly = e => ({
    'auth/popup-closed-by-user': 'The Google window was closed. Try again when you are ready.',
    'auth/cancelled-popup-request': 'The Google window was closed. Try again when you are ready.',
    'auth/invalid-phone-number': 'That mobile number looks wrong. Check it and try again.',
    'auth/too-many-requests': 'Too many tries. Please wait a few minutes and try again.',
    'auth/invalid-verification-code': "That code didn't match. Check the SMS and try again.",
    'auth/code-expired': 'That code expired. Tap "Change number" and send a new one.',
    'auth/network-request-failed': 'No internet connection. Check it and try again.',
    'auth/operation-not-allowed': 'This login option is not switched on yet. Please use the other one.',
    'auth/billing-not-enabled': 'Mobile login is not switched on yet. Please continue with Google.',
    'auth/unauthorized-domain': 'Login is not allowed on this web address yet.',
  }[e && e.code] || (e && e.message) || 'Something went wrong. Please try again.');

  // Wire the form inside `root` (a modal or the /login page)
  function wire(root) {
    const q = k => root.querySelector(`[data-ax="${k}"]`), msgEl = q('msg');
    const say = (t, cls) => { msgEl.textContent = t; msgEl.className = 'ax-msg' + (cls ? ' ' + cls : ''); };
    let confirmation, verifier;
    async function finish(user) {
      say('Signing you in…');
      const idToken = await user.getIdToken();
      const r = await fetch('/api/auth/firebase', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "We couldn't sign you in. Please try again.");
      say('Welcome! Opening your dashboard…', 'ok');
      let plan = ''; try { plan = sessionStorage.getItem('adm-plan') || ''; sessionStorage.removeItem('adm-plan'); } catch (_) {}
      location.href = plan ? '/app#/settings?upgrade=' + encodeURIComponent(plan) : (j.isNew ? '/app#/settings' : '/app');
    }
    boot().then(a => a.getRedirectResult()).then(r => { try { sessionStorage.removeItem('adm-redirect'); } catch (_) {} return r && r.user && finish(r.user); }).catch(e => say(friendly(e), 'err'));
    const social = make => async () => {
      try {
        const a = await boot();
        const provider = make();
        try { const r = await a.signInWithPopup(provider); await finish(r.user); }
        catch (e) {
          if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') { try { sessionStorage.setItem('adm-redirect', '1'); } catch (_) {} return a.signInWithRedirect(provider); }
          throw e;
        }
      } catch (e) { say(friendly(e), 'err'); }
    };
    q('google').addEventListener('click', social(() => { const p = new firebase.auth.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' }); return p; }));
    q('facebook').addEventListener('click', social(() => new firebase.auth.FacebookAuthProvider()));
    fetch('/api/public-config').then(r => r.json()).then(c => { if (c.facebookLogin) q('facebook').classList.remove('ax-hidden'); }).catch(() => {});
    q('phone-form').addEventListener('submit', async e => {
      e.preventDefault();
      const digits = q('phone').value.replace(/\D/g, ''), number = '+' + q('cc').value.replace(/\D/g, '') + digits;
      if (digits.length < 7) { say('Enter your mobile number.', 'err'); q('phone').focus(); return; }
      q('send').disabled = true; say('Sending code…');
      try {
        const a = await boot();
        verifier = verifier || new firebase.auth.RecaptchaVerifier(q('recaptcha'), { size: 'invisible' });
        confirmation = await a.signInWithPhoneNumber(number, verifier);
        q('sent-to').textContent = number;
        q('phone-form').classList.add('ax-hidden'); q('code-form').classList.remove('ax-hidden'); q('code').focus();
        say('Code sent. It can take up to a minute to arrive.', 'ok');
      } catch (err) { say(friendly(err), 'err'); try { verifier && verifier.clear(); } catch (_) {} verifier = null; }
      q('send').disabled = false;
    });
    q('code-form').addEventListener('submit', async e => {
      e.preventDefault();
      const code = q('code').value.replace(/\D/g, '');
      if (code.length !== 6) { say('Enter the 6-digit code.', 'err'); return; }
      try { const r = await confirmation.confirm(code); await finish(r.user); } catch (err) { say(friendly(err), 'err'); }
    });
    q('change').addEventListener('click', () => { q('code-form').classList.add('ax-hidden'); q('phone-form').classList.remove('ax-hidden'); say(''); q('phone').focus(); });
  }

  function addCss() { if (!document.getElementById('ax-css')) { const s = document.createElement('style'); s.id = 'ax-css'; s.textContent = css; document.head.appendChild(s); } }

  // Pop-up on top of the current page
  function open(title = 'Log in or sign up') {
    addCss();
    let ov = document.querySelector('.ax-overlay');
    if (ov) return;
    const last = document.activeElement;
    ov = document.createElement('div'); ov.className = 'ax-overlay';
    ov.innerHTML = `<div class="ax-modal ax" role="dialog" aria-modal="true" aria-labelledby="ax-title"><button class="ax-close" type="button" aria-label="Close">×</button>${html(title)}</div>`;
    document.body.appendChild(ov); document.body.style.overflow = 'hidden';
    const close = () => { ov.remove(); document.body.style.overflow = ''; document.removeEventListener('keydown', onKey); last && last.focus && last.focus(); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    ov.addEventListener('click', e => { if (e.target === ov) close(); });
    ov.querySelector('.ax-close').addEventListener('click', close);
    wire(ov);
    ov.querySelector('[data-ax="google"]').focus();
  }
  // Inline (the /login page)
  function mount(el, title) { addCss(); el.classList.add('ax'); el.innerHTML = html(title || 'Log in or sign up'); wire(el); }

  window.AutoDMAuth = { open, mount };
  // any link/button with data-login opens the pop-up
  document.addEventListener('click', e => {
    const pl = e.target.closest && e.target.closest('[data-plan]'); if (pl) { try { sessionStorage.setItem('adm-plan', pl.dataset.plan); } catch (_) {} }
    const t = e.target.closest('[data-login]');
    if (!t) return;
    e.preventDefault(); open(t.getAttribute('data-login') || undefined);
  });
  // /?login opens it straight away (handy for links from Instagram bio)
  let back = false; try { back = sessionStorage.getItem('adm-redirect') === '1'; } catch (_) {}
  if ((/[?&]login\b/.test(location.search) || back) && !document.getElementById('auth-mount')) addEventListener('DOMContentLoaded', () => open());
})();
