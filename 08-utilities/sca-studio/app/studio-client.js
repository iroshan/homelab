(() => {
  const expiredListeners = new Set();
  const episodeListeners = new Set();
  let authBanner = null;

  function hideAuthBanner() {
    if (authBanner) { authBanner.remove(); authBanner = null; }
  }

  function showAuthBanner({ url, port }) {
    hideAuthBanner();
    const p = port || 1455;
    const sshCmd = `ssh -L ${p}:127.0.0.1:${p} main`;
    const box = document.createElement('div');
    box.id = 'web-auth-banner';
    box.style.cssText = 'position:fixed;right:20px;bottom:20px;max-width:460px;z-index:9999;background:#fff;border:2px solid #1f5f5b;border-radius:12px;padding:16px 18px;box-shadow:0 12px 32px rgba(0,0,0,.18);font:14px/1.45 system-ui,sans-serif;color:#1b2422;';
    const title = document.createElement('strong');
    title.textContent = 'Finish ChatGPT Sign-In (one-time SSH tunnel)';
    title.style.cssText = 'display:block;font-size:15px;margin-bottom:8px;';
    const step1 = document.createElement('p');
    step1.style.cssText = 'margin:0 0 8px;';
    step1.textContent = '1. On your PC, run this in a terminal (keep it open for 15 seconds while signing in):';
    const pre = document.createElement('code');
    pre.textContent = sshCmd;
    pre.style.cssText = 'display:block;background:#f3f5f4;padding:8px 10px;border-radius:6px;margin:0 0 10px;user-select:all;font-family:ui-monospace,Consolas,monospace;font-size:13px;';
    const step2 = document.createElement('p');
    step2.style.cssText = 'margin:0 0 12px;';
    step2.textContent = '2. Then click below to sign in with ChatGPT. Once complete, you can close the SSH tunnel — tokens refresh automatically on the server.';
    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;';
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Open ChatGPT Sign-In';
    link.style.cssText = 'background:#1f5f5b;color:#fff;text-decoration:none;padding:8px 14px;border-radius:8px;font-weight:600;';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Copy SSH command';
    copy.style.cssText = 'background:#eef2f1;color:#1b2422;border:1px solid #cbd5d2;padding:8px 12px;border-radius:8px;cursor:pointer;';
    copy.onclick = () => {
      navigator.clipboard?.writeText(sshCmd).then(() => { copy.textContent = 'Copied!'; setTimeout(() => { copy.textContent = 'Copy SSH command'; }, 1800); }).catch(() => {});
    };
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Dismiss';
    close.style.cssText = 'background:transparent;color:#52615e;border:none;padding:8px;cursor:pointer;margin-left:auto;';
    close.onclick = hideAuthBanner;
    actions.append(link, copy, close);
    box.append(title, step1, pre, step2, actions);
    document.body.appendChild(box);
    authBanner = box;
  }

  function connectEvents() {
    const es = new EventSource('/api/events');
    es.addEventListener('expired', () => {
      for (const fn of expiredListeners) { try { fn(); } catch {} }
    });
    es.addEventListener('auth-url', (ev) => {
      try {
        const info = JSON.parse(ev.data);
        if (info?.url) showAuthBanner(info);
      } catch {}
    });
    es.addEventListener('auth-done', hideAuthBanner);
    es.addEventListener('episode-update', (ev) => {
      try {
        const info = JSON.parse(ev.data);
        for (const fn of episodeListeners) { try { fn(info); } catch {} }
      } catch {}
    });
  }
  connectEvents();

  window.studio = {
    isWeb: true,
    onExpired(fn) {
      expiredListeners.add(fn);
    },
    onEpisodeEvent(fn) {
      episodeListeners.add(fn);
      return () => episodeListeners.delete(fn);
    },
    async call(op, args = {}) {
      if (op === 'audioChunk') {
        const res = await fetch('/api/audio-chunk/' + encodeURIComponent(args.key), {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: args.bytes,
        });
        if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
        return res.json();
      }
      const res = await fetch('/api/studio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op, args }),
      });
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
      const data = await res.json();
      if (op === 'usage' && data?.ok && data.value?.url) {
        window.open(data.value.url, '_blank', 'noopener,noreferrer');
      }
      if (op === 'connect' || op === 'cancelLogin') hideAuthBanner();
      return data;
    },
  };
})();
