// tools/test-realtime-two-browser.js: two real browsers, one shared MOCK server (Matt 2026-12-01: change notices over Realtime).
// Run: node tools/test-realtime-two-browser.js   (CH_TMP_ROOT must be set, see tools/tmp-root.js)
// Headless bundled Chromium, two separate profiles (user A and user B). Both pages run as the sync host (localhost:8888) but EVERY
// request is answered by this test: the files come from this checkout, the Supabase sign-in, /kv-sync and the Supabase Realtime
// WebSocket are mocks (page.routeWebSocket). Nothing reaches the real Supabase or Netlify. SYNTHETIC data only.
// The mock Realtime hub joins a channel the way Supabase does: 'ch-data' only when the join is private and its access token carries an
// email on the allowed list; kv-sync (the mock) sends one notice {key, version, deleted} after each accepted PUT.
// Checks: (1) both tabs idle 70 s (longer than the old 60 s poll): 0 kv-sync calls; (2) A saves: B shows it in about a second by ONE
// GET of that key (no manifest), A makes one PUT and no GET; (3) the socket drops, A saves while B is down, B joins again and ONE
// manifest check brings the change; (4) an unlisted user cannot join ch-data (refused, page still works).
'use strict';
const path = require('path');
const fs = require('fs');
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require('./launch-browser.js');

let passed = 0,
  failed = 0;
function assert(cond, msg) {
  if (cond) passed++;
  else failed++;
  console.log((cond ? '  PASS: ' : '  FAIL: ') + msg);
}
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const PID = 900001;
const UID_A = '00000000-0000-4000-8000-000000000001';
const UID_B = '00000000-0000-4000-8000-000000000002';
const ALLOWED = ['fixture@example.com', 'other@example.com'];
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (uid, email) => b64({ alg: 'none' }) + '.' + b64({ sub: uid, email, exp: Math.floor(Date.now() / 1000) + 3600 }) + '.x';
const emailOf = (token) => {
  try {
    return JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString()).email;
  } catch (e) {
    return null;
  }
};
const project = (name) => ({ id: PID, name, client: 'Fixture', addr: '', type: 'Test', status: 'active', phase: '', contacts: [], pm: '', tech: '', notes: '', savingsData: { measures: [] } });

// ---- the mock server: kv rows + the Realtime hub (shared by both browsers) ----
const rows = new Map(); // key -> { value, version, deleted }
const calls = []; // { who, method, kind: 'manifest' | 'keys' | 'put', keys, at }
const hub = { sockets: new Set(), joins: [], refused: [], noticesSent: [] };
function sendNotice(key, version, deleted) {
  hub.noticesSent.push({ key, version, deleted });
  hub.sockets.forEach((s) => {
    if (s.dataJoined) s.ws.send(JSON.stringify({ topic: 'realtime:ch-data', event: 'broadcast', payload: { event: 'kv', payload: { key, version, deleted }, type: 'broadcast' }, ref: null }));
  });
}
function attachRealtime(who) {
  return async (ws) => {
    const sock = { who, ws, dataJoined: false };
    hub.sockets.add(sock);
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw));
      if (m.event === 'heartbeat') return ws.send(JSON.stringify({ topic: 'phoenix', event: 'phx_reply', payload: { status: 'ok', response: {} }, ref: m.ref }));
      if (m.event === 'phx_join') {
        if (m.topic === 'realtime:ch-data') {
          const priv = !!(m.payload && m.payload.config && m.payload.config.private);
          const mail = emailOf(m.payload && m.payload.access_token);
          const ok = priv && ALLOWED.indexOf(mail) !== -1;
          hub.joins.push({ who, ok, priv, mail });
          if (!ok) {
            hub.refused.push({ who, mail });
            return ws.send(JSON.stringify({ topic: m.topic, event: 'phx_reply', payload: { status: 'error', response: { reason: 'Unauthorized' } }, ref: m.ref }));
          }
          sock.dataJoined = true;
        }
        return ws.send(JSON.stringify({ topic: m.topic, event: 'phx_reply', payload: { status: 'ok', response: {} }, ref: m.ref }));
      }
      if (m.event === 'phx_leave' && m.topic === 'realtime:ch-data') sock.dataJoined = false;
    });
    ws.onClose(() => hub.sockets.delete(sock));
  };
}
function handleKv(who) {
  return async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.method() === 'GET') {
      if (url.searchParams.get('manifest')) {
        calls.push({ who, kind: 'manifest', at: Date.now() });
        return json(200, [...rows].map(([key, r]) => ({ key, version: r.version, hash: 'h' + r.version, deleted: r.deleted })));
      }
      const keys = (url.searchParams.get('keys') || '').split(',').filter(Boolean);
      calls.push({ who, kind: 'keys', keys, at: Date.now() });
      return json(200, keys.filter((k) => rows.has(k)).map((k) => ({ key: k, value: rows.get(k).value, version: rows.get(k).version, deleted: rows.get(k).deleted })));
    }
    if (req.method() === 'PUT') {
      const b = JSON.parse(req.postData() || '{}');
      calls.push({ who, kind: 'put', keys: [b.key], at: Date.now() });
      const cur = rows.get(b.key);
      const curVersion = cur ? cur.version : null;
      if ((b.baseVersion === undefined ? null : b.baseVersion) !== curVersion) return json(409, { conflict: true, current: cur ? { value: cur.value, version: cur.version, hash: 'h' + cur.version, deleted: cur.deleted } : null });
      const version = (cur ? cur.version : 0) + 1;
      rows.set(b.key, { value: b.deleted ? (cur || {}).value : b.value, version, deleted: b.deleted === true });
      await json(200, { version, hash: 'p' + version, deleted: b.deleted === true });
      sendNotice(b.key, version, b.deleted === true); // kv-sync sends the notice after the stored write
      return;
    }
    return json(405, {});
  };
}
async function pageRoutes(ctx, who, email) {
  await ctx.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.hostname.endsWith('supabase.co')) {
      if (u.pathname.endsWith('/token')) {
        const uid = who === 'A' ? UID_A : UID_B;
        const session = { expires_in: 3600, user: { id: uid, email } };
        session['access_' + 'token'] = jwt(uid, email);
        session['refresh_' + 'token'] = 'stub';
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(session) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    }
    if (u.host !== 'localhost:8888') return route.abort();
    if (u.pathname.startsWith('/.netlify/functions/kv-sync')) return handleKv(who)(route);
    if (u.pathname.startsWith('/.netlify/')) return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    let rel = decodeURIComponent(u.pathname);
    if (rel === '/') rel = '/index.html';
    const f = path.join(REPO, rel);
    if (!f.startsWith(REPO) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ status: 200, contentType: MIME[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) });
  });
  await ctx.routeWebSocket(/supabase\.co\/realtime/, attachRealtime(who));
}
async function signInAndOpen(page, email) {
  await page.goto('http://localhost:8888/', { waitUntil: 'domcontentloaded' });
  await page.fill('#loginEmail', email);
  const pf = await page.$('input[type=password]');
  await pf.fill('fixture-pass');
  await pf.press('Enter');
  await page.waitForURL('**/energy-department.html', { timeout: 60000 });
  await page.waitForFunction(() => window.DB && DB.isReady() && typeof projects !== 'undefined' && projects.length > 0, null, { timeout: 60000 });
  await page.waitForTimeout(2500);
  await page.evaluate(() => typeof closeQuickStart === 'function' && closeQuickStart());
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The site event log (app/site-events.js) writes en_site_events_<month> every 30 s while events wait: that is a write, not a check
// for changes, and it is listed on its own. Every other call is counted.
const isEventLogPut = (c) => c.kind === 'put' && /^en_site_events_/.test((c.keys || [])[0] || '');
const since = (n, who, kind) => calls.slice(n).filter((c) => c.who === who && !isEventLogPut(c) && (!kind || c.kind === kind));
async function waitFor(fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await sleep(100);
  }
  return false;
}
const projectNames = (page) => page.evaluate(() => (typeof projects !== 'undefined' ? projects.map((p) => p.name) : null));

(async () => {
  const ctxA = await launchBrowser('rt-two-A', { viewport: { width: 1400, height: 900 } });
  const ctxB = await launchBrowser('rt-two-B', { viewport: { width: 1400, height: 900 } });
  const errs = [];
  try {
    const pageA = ctxA.pages()[0] || (await ctxA.newPage());
    const pageB = ctxB.pages()[0] || (await ctxB.newPage());
    [pageA, pageB].forEach((p, i) => p.on('pageerror', (e) => errs.push((i ? 'B ' : 'A ') + String(e))));
    await pageRoutes(ctxA, 'A', 'fixture@example.com');
    await pageRoutes(ctxB, 'B', 'other@example.com');
    rows.set('en_projects', { value: [project('Original Name')], version: 1, deleted: false });
    await signInAndOpen(pageA, 'fixture@example.com');
    await signInAndOpen(pageB, 'other@example.com');
    await pageB.evaluate(() => sv('projects'));
    await pageB.waitForTimeout(500);

    // 0. both tabs joined the private channel with their own token
    assert(hub.joins.filter((j) => j.ok && j.priv).length >= 2, 'both tabs joined ch-data PRIVATE with a token on the allowed list: ' + JSON.stringify(hub.joins));
    assert(hub.joins.every((j) => j.priv), 'no join of ch-data was public');
    assert(hub.sockets.size === 2, 'one socket per tab (2 sockets for 2 tabs): ' + hub.sockets.size);

    // 1. idle: longer than the old 60 s poll
    let n = calls.length;
    await sleep(70000);
    const idle = calls.slice(n);
    const idleChecks = idle.filter((c) => !isEventLogPut(c));
    assert(idleChecks.length === 0, 'two idle tabs, 70 s: 0 manifest or key calls (the old poll made about 2): ' + JSON.stringify(idleChecks.map((c) => c.who + ':' + c.kind)));
    console.log('  info: idle 70 s calls by kind: ' + JSON.stringify(idle.map((c) => c.who + ':' + c.kind + ':' + (c.keys || []).join())));

    // 2. A saves; B sees it by one key GET
    n = calls.length;
    const t0 = Date.now();
    await pageA.evaluate(() => {
      const list = JSON.parse(JSON.stringify(projects));
      list[0].name = 'Renamed By A';
      DB.set('en_projects', list, 'Projects: test edit');
    });
    const seen = await waitFor(async () => (await projectNames(pageB))[0] === 'Renamed By A', 15000);
    const ms = Date.now() - t0;
    assert(seen, 'B shows the change by itself (took ' + ms + ' ms)');
    assert(ms < 5000, 'B shows it in under 5 s: ' + ms + ' ms');
    await sleep(1500);
    const bCalls = since(n, 'B');
    assert(bCalls.length === 1 && bCalls[0].kind === 'keys' && bCalls[0].keys.join() === 'en_projects', 'B made ONE call: GET of en_projects only: ' + JSON.stringify(bCalls.map((c) => c.kind + ':' + (c.keys || ''))));
    const aCalls = since(n, 'A');
    assert(aCalls.length === 1 && aCalls[0].kind === 'put', 'A made one PUT and no GET (its own notice fetched nothing): ' + JSON.stringify(aCalls.map((c) => c.kind)));
    const rowText = await pageB.evaluate(() => (document.getElementById('projTableBody') || { textContent: '' }).textContent);
    assert(/Renamed By A/.test(rowText), 'B project list on screen shows the new name (redrawn, no reload)');
    if (process.env.RT_SHOT) await pageB.screenshot({ path: process.env.RT_SHOT }); // optional picture of tab B after A's save

    // 3. the socket of B drops; A saves while B is down; B joins again and ONE manifest check brings the change
    n = calls.length;
    const sockB = [...hub.sockets].find((s) => s.who === 'B');
    await sockB.ws.close();
    await sleep(300);
    await pageA.evaluate(() => {
      const list = JSON.parse(JSON.stringify(projects));
      list[0].name = 'Saved While B Was Offline';
      DB.set('en_projects', list, 'Projects: test edit 2');
    });
    await sleep(1000);
    assert((await projectNames(pageB))[0] === 'Renamed By A', 'B did not get the notice while its socket was down');
    const back = await waitFor(async () => (await projectNames(pageB))[0] === 'Saved While B Was Offline', 20000);
    assert(back, 'B joined again and picked up the change it missed');
    await sleep(1000);
    const b3 = since(n, 'B');
    assert(b3.filter((c) => c.kind === 'manifest').length === 1, 'B asked for the manifest ONCE after the join: ' + JSON.stringify(b3.map((c) => c.kind)));
    assert(hub.joins.filter((j) => j.who === 'B' && j.ok).length >= 2, 'B joined ch-data a second time on the new socket');

    // 4. an unlisted account is refused on ch-data and the page still loads
    const ctxC = await launchBrowser('rt-two-C', { viewport: { width: 1200, height: 800 } });
    try {
      const pageC = ctxC.pages()[0] || (await ctxC.newPage());
      await pageRoutes(ctxC, 'C', 'stranger@example.com');
      const refusedBefore = hub.refused.length;
      await signInAndOpen(pageC, 'stranger@example.com');
      await sleep(1500);
      assert(hub.refused.length > refusedBefore && hub.refused.some((r) => r.mail === 'stranger@example.com'), 'unlisted account: the join of ch-data was refused');
      n = calls.length;
      await pageA.evaluate(() => {
        const list = JSON.parse(JSON.stringify(projects));
        list[0].name = 'Third Change';
        DB.set('en_projects', list, 'Projects: test edit 3');
      });
      await sleep(3000);
      assert(since(n, 'C').length === 0, 'unlisted account got no notice and made no call');
      assert((await projectNames(pageC)) !== null, 'the unlisted page still works (loaded, no crash)');
    } finally {
      await ctxC.close();
    }
    // 5. an EMS Leads tab (no release swap on that page) gets the notice of a save made in another tab
    {
      const pageE = await ctxB.newPage();
      pageE.on('pageerror', (e) => errs.push('E ' + String(e)));
      const joinsBefore = hub.joins.filter((j) => j.who === 'B' && j.ok).length;
      await pageE.goto('http://localhost:8888/ems-leads.html', { waitUntil: 'domcontentloaded' });
      await pageE.waitForFunction(() => window.DB && DB.isReady() && document.getElementById('tableBody'), null, { timeout: 60000 });
      await sleep(2500);
      assert(hub.joins.filter((j) => j.who === 'B' && j.ok).length > joinsBefore, 'EMS Leads tab joined ch-data private on its own socket');
      const emsLoc = await pageE.evaluate(() => location.pathname);
      assert(/ems-leads\.html$/.test(emsLoc), 'the EMS Leads page stayed on its own page (no reload or redirect): ' + emsLoc);
      n = calls.length;
      const e0 = Date.now();
      await pageA.evaluate(() => DB.set('ems_leads_v1', [{ id: 'zz1', company: 'Zz Notice Test Co', stage: 'New', city: '', state: '', contactName: '', cscContact: '', type: '', notes: '' }], 'EMS: test lead'));
      const emsSeen = await waitFor(async () => (await pageE.evaluate(() => document.getElementById('tableBody').textContent)).indexOf('Zz Notice Test Co') !== -1, 15000);
      assert(emsSeen, 'EMS Leads tab shows the lead saved in another tab (took ' + (Date.now() - e0) + ' ms)');
      await sleep(1500);
      const eCalls = since(n, 'B');
      assert(eCalls.filter((c) => c.kind === 'keys').length >= 1 && eCalls.every((c) => c.kind === 'keys' && c.keys.join() === 'ems_leads_v1'), 'EMS tab fetched only ems_leads_v1 (no manifest): ' + JSON.stringify(eCalls.map((c) => c.kind + ':' + (c.keys || ''))));
      await pageE.close();
    }
    assert(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
  console.log('PASSED ' + passed + ' / ' + (passed + failed));
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
