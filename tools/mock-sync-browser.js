// tools/mock-sync-browser.js: shared helper for browser tests that need a real page and a MOCK sync server (2026-12-06, backlog 191c5db9).
// Pattern copied from tools/test-realtime-two-browser.js: the page runs as the sync host (localhost:8888) but EVERY request is answered
// here: the site files come from this checkout, the Supabase sign-in is a stub, /.netlify/functions/kv-sync is an in-memory key table that
// follows the real CAS rules (baseVersion must equal the stored version, else 409), and the Realtime socket accepts every join and sends
// nothing. Nothing reaches the real Supabase or Netlify. The helper records every PUT body (gzip envelope {gz} decoded) in `puts`, and every
// request to another host in `nonLocal` (a test asserts it is empty).
// Used by: tools/test-utility-save-roundtrip.js (synthetic data, in the gate) and scratch real-data runs (not committed).
// CH_TMP_ROOT must be set (tools/tmp-root.js).
'use strict';
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const { launchBrowser } = require('./launch-browser.js');

const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (uid, email) => b64({ alg: 'none' }) + '.' + b64({ sub: uid, email, exp: Math.floor(Date.now() / 1000) + 3600 }) + '.x';

// opts: { repo, uid, email, rows: [{ key, value, version }] }
function createMock(opts) {
  const repo = path.resolve(opts.repo || path.join(__dirname, '..'));
  const uid = opts.uid || '00000000-0000-4000-8000-000000000001';
  const email = opts.email || 'fixture@example.com';
  const rows = new Map(); // wire key -> { value, version, deleted }
  (opts.rows || []).forEach((r) => rows.set(r.key, { value: r.value, version: r.version || 1, deleted: false }));
  const puts = []; // { key, value, baseVersion, at }
  const gets = []; // { keys | manifest }
  const nonLocal = []; // every request to a host other than localhost:8888 and the Supabase stub
  const mock = { rows, puts, gets, nonLocal, uid, email };

  mock.wireKey = (key) => key; // the caller passes the wire key directly (for a per-user key: uid + '::' + key)
  mock.putsFor = (key) => puts.filter((p) => p.key === key);
  mock.lastValue = (key) => (rows.has(key) ? rows.get(key).value : undefined);
  mock.clearPuts = () => {
    puts.length = 0;
  };

  async function handleKv(route) {
    const req = route.request();
    const url = new URL(req.url());
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.method() === 'GET') {
      if (url.searchParams.get('manifest')) {
        gets.push({ manifest: true });
        return json(200, [...rows].map(([key, r]) => ({ key, version: r.version, hash: 'h' + r.version, deleted: r.deleted })));
      }
      const keys = (url.searchParams.get('keys') || '').split(',').filter(Boolean);
      gets.push({ keys });
      return json(200, keys.filter((k) => rows.has(k)).map((k) => ({ key: k, value: rows.get(k).value, version: rows.get(k).version, deleted: rows.get(k).deleted })));
    }
    if (req.method() === 'PUT') {
      let text = req.postData() || '{}';
      let b = JSON.parse(text);
      if (b && typeof b.gz === 'string') b = JSON.parse(zlib.gunzipSync(Buffer.from(b.gz, 'base64')).toString('utf8'));
      puts.push({ key: b.key, value: b.deleted ? undefined : JSON.parse(JSON.stringify(b.value)), deleted: b.deleted === true, baseVersion: b.baseVersion, at: Date.now() });
      const cur = rows.get(b.key);
      const curVersion = cur ? cur.version : null;
      if ((b.baseVersion === undefined ? null : b.baseVersion) !== curVersion) return json(409, { conflict: true, current: cur ? { value: cur.value, version: cur.version, hash: 'h' + cur.version, deleted: cur.deleted } : null });
      const version = (cur ? cur.version : 0) + 1;
      rows.set(b.key, { value: b.deleted ? (cur || {}).value : b.value, version, deleted: b.deleted === true });
      return json(200, { version, hash: 'p' + version, deleted: b.deleted === true });
    }
    return json(405, {});
  }

  mock.install = async (ctx) => {
    await ctx.route('**/*', async (route) => {
      const u = new URL(route.request().url());
      if (u.protocol === 'data:' || u.protocol === 'blob:') return route.continue();
      if (u.hostname.endsWith('supabase.co')) {
        if (u.pathname.endsWith('/token')) {
          const session = { expires_in: 3600, user: { id: uid, email } };
          session['access_' + 'token'] = jwt(uid, email);
          session['refresh_' + 'token'] = 'stub';
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(session) });
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      }
      if (u.host !== 'localhost:8888') {
        nonLocal.push(u.href);
        return route.abort();
      }
      if (u.pathname.startsWith('/.netlify/functions/kv-sync')) return handleKv(route);
      if (u.pathname.startsWith('/.netlify/')) return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      let rel = decodeURIComponent(u.pathname);
      if (rel === '/') rel = '/index.html';
      const f = path.join(repo, rel);
      if (!f.startsWith(repo) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return route.fulfill({ status: 404, body: 'not found' });
      return route.fulfill({ status: 200, contentType: MIME[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) });
    });
    await ctx.routeWebSocket(/supabase\.co\/realtime/, (ws) => {
      ws.onMessage((raw) => {
        const m = JSON.parse(String(raw));
        if (m.event === 'heartbeat') return ws.send(JSON.stringify({ topic: 'phoenix', event: 'phx_reply', payload: { status: 'ok', response: {} }, ref: m.ref }));
        if (m.event === 'phx_join') return ws.send(JSON.stringify({ topic: m.topic, event: 'phx_reply', payload: { status: 'ok', response: {} }, ref: m.ref }));
      });
    });
  };

  // Sign in through the real login form, wait for the app data to load, close the quick-start card.
  mock.signInAndOpen = async (page) => {
    await page.goto('http://localhost:8888/', { waitUntil: 'domcontentloaded' });
    await page.fill('#loginEmail', email);
    const pf = await page.$('input[type=password]');
    await pf.fill('fixture-pass');
    await pf.press('Enter');
    await page.waitForURL('**/energy-department.html', { timeout: 60000 });
    await page.waitForFunction(() => window.DB && DB.isReady() && typeof projects !== 'undefined' && projects.length > 0, null, { timeout: 90000 });
    await page.waitForTimeout(2500);
    await page.evaluate(() => typeof closeQuickStart === 'function' && closeQuickStart());
  };
  return mock;
}

async function openMockBrowser(task, mock, viewport) {
  const ctx = await launchBrowser(task, { viewport: viewport || { width: 1600, height: 900 } });
  await mock.install(ctx);
  const page = ctx.pages()[0] || (await ctx.newPage());
  return { ctx, page };
}

module.exports = { createMock, openMockBrowser };
