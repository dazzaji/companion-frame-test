// The hosted page. It shows the dashboard that the companion serves on this Mac, inside a frame.
//
// It never reads the dashboard. The browser keeps a framed page from another address private from the page around
// it, so the checklist, files and conversation stay between the Mac and its own page. The only facts this page gets
// from the Mac are: the companion is running, its build, and its contract number.
(() => {
  const C = window.FF_SHELL;
  const $ = id => document.getElementById(id);
  const companionOrigin = new URL(C.companion).origin;
  const S = { permission: 'unknown', mac: 'checking', frame: 'none', companion: null, error: '', busy: false, clicked: false };
  const lines = [];

  function note(line) {
    lines.push(new Date().toISOString().slice(11, 19) + ' ' + line);
    $('log').textContent = lines.slice(-60).join('\n');
  }

  // Chrome calls the permission 'loopback-network'. A browser that doesn't know the name throws; that's "can't tell".
  async function permission() {
    try { return (await navigator.permissions.query({ name: 'loopback-network' })).state; }
    catch { return 'unsupported'; }
  }

  // Ask the Mac whether the companion is running. 'loopback' tells Chrome the request is meant for this computer;
  // Chrome then asks the person once for permission. The answer holds a build and a contract number, nothing else.
  async function probe() {
    const r = await fetch(C.companion + '/api/companion', { mode: 'cors', cache: 'no-store', credentials: 'omit', targetAddressSpace: 'loopback' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    if (d.lane !== 'ff5-claude') throw new Error('something else is answering on that port');
    return d;
  }

  // The probe failed. Is something answering on the port anyway? Then the companion runs there, started for another website.
  async function answering() {
    try { await fetch(C.companion + '/api/status', { mode: 'no-cors', cache: 'no-store', targetAddressSpace: 'loopback' }); return true; }
    catch { return false; }
  }

  const MAC = {
    checking: ['wait', 'Checking…', ''],
    ask: ['wait', 'Needs your permission',
      'To show your dashboard here, this page needs your permission to reach the companion on this Mac. Your browser will ask once.'],
    running: ['ok', 'the companion is running', ''],
    'not-running': ['bad', 'Not running',
      'the companion isn’t running on this Mac. Click the the companion Web icon to start it. This page will find it by itself.'],
    blocked: ['bad', 'Blocked by the browser',
      'This browser is set to block this page from reaching the companion on this Mac. In Chrome, click the icon at the left of the address bar, open Site settings, set “Loopback network” to Allow, and reload. Or use the dashboard in its own tab.'],
    unreachable: ['bad', 'Can’t be reached from this page',
      'This page couldn’t reach the companion on this Mac. Either it isn’t running, or this browser doesn’t let a website reach a program on your own computer. Use the dashboard in its own tab.'],
    mismatch: ['bad', 'Different version', ''],
    'wrong-site': ['bad', 'Started for another website',
      'the companion is running on this Mac, but it wasn’t started for this website. Stop it, then click the the companion Web icon.'],
  };

  function render() {
    document.body.dataset.mac = S.mac; document.body.dataset.frame = S.frame; document.body.dataset.permission = S.permission;
    const [dot, value, words] = MAC[S.mac];
    const set = (id, s, text) => { const li = $(id); li.dataset.s = s; li.querySelector('.value').textContent = text; };
    set('st-signin', C.signIn ? 'ok' : '', C.signIn ? 'Signed in as ' + C.account : 'Not part of this test build');
    set('st-mac', dot, value);
    set('st-provider', S.frame === 'shown' ? 'ok' : '', S.frame === 'shown' ? 'Shown in the dashboard below' : '—');
    $('builds').textContent = 'Page ' + C.build + ' · Mac ' + (S.companion ? S.companion.build : '—');
    let text = words;
    if (S.mac === 'mismatch') {
      text = 'This page and the the companion on this Mac are different versions (this page speaks contract ' + C.webContract
        + ', the Mac speaks ' + S.companion.web_contract + '). Update the companion on this Mac and start it again, then reload this page. Meanwhile the dashboard works in its own tab.';
    } else if (S.mac === 'running' && S.frame === 'failed') {
      text = 'the companion is running, but this browser didn’t show its dashboard inside this page. Use the dashboard in its own tab.';
    }
    $('notice').hidden = !text;
    $('notice-text').textContent = text;
    $('connect').hidden = S.mac !== 'ask';
    $('retry').hidden = !['not-running', 'unreachable', 'blocked'].includes(S.mac) && !(S.mac === 'running' && S.frame === 'failed');
    $('local-tab').hidden = S.mac === 'ask' || S.mac === 'checking';
  }

  function dropFrame() { $('stage').replaceChildren(); S.frame = 'none'; }

  function showFrame() {
    if (S.frame !== 'none') return;          // one frame at a time; Try again clears a failed one first
    const f = document.createElement('iframe');
    f.title = 'the companion dashboard, served by this Mac';
    // The dashboard needs the microphone for a voice call, and it talks to the companion's own parts on this Mac.
    f.allow = 'microphone; clipboard-write; local-network; loopback-network';
    f.src = C.companion + '/';
    $('stage').replaceChildren(f);
    S.frame = 'loading'; note('frame: loading ' + f.src);
    const mine = f;
    setTimeout(() => {
      if (S.frame === 'loading' && $('stage').firstChild === mine) { S.frame = 'failed'; note('frame: no hello from the dashboard after 8 s'); render(); }
    }, 8000);
  }

  // The framed dashboard says one thing to this page: that it is showing. Only the current frame counts.
  addEventListener('message', e => {
    const f = $('stage').querySelector('iframe');
    if (!f || e.source !== f.contentWindow) return;
    if (e.origin !== companionOrigin || !e.data || e.data.focusflow !== 'dashboard-shown') return;
    if (S.frame !== 'shown') { S.frame = 'shown'; note('frame: the dashboard says it is showing'); render(); }
  });

  async function check(fromClick) {
    if (S.busy) return;
    S.busy = true;
    if (fromClick) S.clicked = true;
    try {
      S.permission = await permission();
      if (S.permission === 'denied') { S.mac = 'blocked'; S.companion = null; return; }
      // Don't make the browser ask out of the blue: wait for the person to choose Connect. A browser that can't say
      // whether it would ask is treated the same way until the person has clicked once.
      if (!fromClick && (S.permission === 'prompt' || (S.permission === 'unsupported' && !S.clicked))) { S.mac = 'ask'; return; }
      const was = S.mac;
      try {
        S.companion = await probe(); S.error = '';
        S.mac = S.companion.web_contract === C.webContract ? 'running' : 'mismatch';
      } catch (e) {
        S.error = ((e && e.name) || 'Error') + ': ' + ((e && e.message) || e);
        S.companion = null;
        S.permission = await permission();
        S.mac = { denied: 'blocked', granted: 'not-running', prompt: 'ask' }[S.permission] || 'unreachable';
        if (['not-running', 'unreachable'].includes(S.mac) && await answering()) S.mac = 'wrong-site';
      }
      if (S.mac !== was) note('mac: ' + S.mac + (S.error ? ' (' + S.error + ')' : '') + ', permission ' + S.permission);
      if (S.mac === 'running') showFrame();
    } finally {
      // Not running: no dashboard stays on screen. When the companion comes back, a fresh frame shows its fresh page.
      if (S.mac !== 'running' && S.frame !== 'none') { dropFrame(); note('frame: removed'); }
      S.busy = false; render();
    }
  }

  document.title = C.name; $('name').textContent = C.name;
  for (const id of ['local-tab', 'local-tab-foot']) $(id).href = C.companion + '/';
  $('connect').addEventListener('click', () => check(true));
  $('retry').addEventListener('click', () => { if (S.frame === 'failed') dropFrame(); check(true); });
  if (C.signIn) {
    // Signing out ends the session on the server too; the reload then shows the sign-in page.
    $('sign-out').hidden = false;
    $('sign-out').addEventListener('click', async () => {
      $('sign-out').disabled = true;
      try { await fetch('/api/sign-out', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); }
      finally { location.reload(); }
    });
  }
  note(navigator.userAgent);
  note('page build ' + C.build + ', contract ' + C.webContract + ', companion ' + C.companion + ', secure context ' + isSecureContext);
  render();
  check(false);
  setInterval(() => check(false), 5000);
})();
