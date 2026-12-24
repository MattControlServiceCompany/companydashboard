// tools/section-test-lib.js: the ONE shared helper of the section tests (tools/test-section-*.js, backlog 191c5db9, plan 12.1).
// Style of tools/launch-browser.js and tools/tmp-root.js. Needs CH_TMP_ROOT (tools/tmp-root.js).
// What it gives a test:
//   startServer(repo)            static server for the repo tree on 127.0.0.1 (no other host is ever served)
//   openApp(task, repo)          headless Chromium (tools/launch-browser.js, never Edge), page hooks, an app object S with:
//     S.restore(backup)          restore a backup object through window.__siteUI.restoreData (as scripts/regression-gate.js does), settle
//     S.reload()                 reload and settle
//     S.open(name, fn, arg)      run fn(arg) in the page (a view, tab or section open), then collect for that open:
//                                thrown error, page errors, console errors, data writes, visible error text. Pushed to S.results.
//     S.snapshot(name)           keep a string copy of every DB key inside the page (no transfer of big data)
//     S.diffSnapshots(a, b)      [{key, paths:[...]}] changed JSON paths between two snapshots (allow-listed keys dropped)
//     S.takeWrites()             writes since the last call: {data:[...], allowed:[...]}  (a data write = not ch_* and not en_site_events_*)
//     S.blockedRequests          requests to any host except the local server (and the CDN cache) were aborted and counted
//     S.readerRequests           requests to the folder reader of this PC (127.0.0.1:8899): aborted too (the page then sees no reader), listed here
//     S.close()                  closes the browser (the launcher deletes the profile)
//   isAllowedKey(key), jsonDiff(a, b), report(results)
// Write recording: DB.set, DB.remove, DB.clear and Storage.setItem are wrapped by an init script BEFORE the app scripts run, so writes
// made while the page loads are recorded too. A write of an equal value is still a write (it goes to the sync queue); the record keeps a
// `same` flag so the message says which it was.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
require('./gate-cdn-cache.js'); // first: it wraps Playwright so CDN files come from the shared disk cache (the gate preloads it the same way)
const { launchBrowser } = require('./launch-browser.js');

const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
const CDN_RE = /^https?:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)\//;
// Same filter as scripts/regression-gate.js JS_FAILURE_RE: the app also uses console.error for its own "[tag] advisory" lines.
const JS_FAILURE_RE = /^(Uncaught|TypeError|ReferenceError|SyntaxError|RangeError)|is not defined|is not a function|Cannot read propert|Cannot set propert|Unexpected token/;
// UI prefs and the diagnostic event log are not client data (docs/OPERATIONS.md, map section 5a). The per-user prefix `<uid>::` is stripped first.
const ALLOWED_KEY_RE = /^(ch_|en_site_events_)/;
const isAllowedKey = (k) => ALLOWED_KEY_RE.test(String(k).replace(/^[0-9a-f-]{36}::/, ''));

function startServer(repo) {
  const root = path.resolve(repo);
  const srv = http.createServer((q, r) => {
    let u = decodeURIComponent(q.url.split('?')[0]);
    if (u === '/') u = '/index.html';
    const f = path.join(root, u);
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
      r.writeHead(404);
      return r.end();
    }
    r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(r);
  });
  return new Promise((res) => srv.listen(0, '127.0.0.1', () => res({ base: 'http://127.0.0.1:' + srv.address().port, close: () => srv.close() })));
}

// Runs in the page BEFORE any app script (page.addInitScript). Records every storage write in window.__wlog.
function pageHooks() {
  window.__wlog = [];
  const cs = (v) => { try { return JSON.stringify(v); } catch (e) { return ''; } };
  const wrap = (db) => {
    if (!db || db.__wrapped) return;
    const oset = db.set, orem = db.remove, oclr = db.clear;
    db.set = function (k, v) {
      let same = null;
      try { same = cs(db.get(k)) === cs(v); } catch (e) {}
      window.__wlog.push({ op: 'set', k, same, at: (new Error().stack || '').split('\n').slice(2, 4).map((s) => s.trim().replace(/^at /, '').replace(/http:\/\/127\.0\.0\.1:\d+\//, '')).join(' < ') });
      return oset.apply(this, arguments);
    };
    db.remove = function (k) { window.__wlog.push({ op: 'remove', k, same: false, at: '' }); return orem.apply(this, arguments); };
    if (oclr) db.clear = function () { window.__wlog.push({ op: 'clear', k: '*', same: false, at: '' }); return oclr.apply(this, arguments); };
    db.__wrapped = true;
  };
  let real;
  Object.defineProperty(window, 'DB', { configurable: true, enumerable: true, get() { return real; }, set(v) { real = v; wrap(v); } });
  const ls = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) { window.__wlog.push({ op: 'ls', k, same: this.getItem(k) === String(v), at: '' }); return ls.apply(this, arguments); };
}

// Runs in the page: visible text that signals a failed render. innerText leaves out hidden elements.
function paneProblemsInPage() {
  const out = [];
  const re = /(\bundefined\b|\bNaN\b|\[object Object\]|\bInfinity\b|TypeError|ReferenceError|is not a function|Cannot read propert|Something went wrong|Render error|failed to render|could not render)/i;
  (document.body.innerText || '').split('\n').forEach((line) => {
    if (re.test(line)) out.push(line.trim().slice(0, 140));
  });
  document.querySelectorAll('.error-pane, .render-error, .load-error, .err-pane, [data-error="true"]').forEach((el) => {
    if (el.offsetParent !== null && (el.innerText || '').trim()) out.push('error element: ' + el.innerText.trim().slice(0, 140));
  });
  return out.slice(0, 6);
}

// Runs in the page. Snapshots: window.__snaps[name] = { key: JSON string }.
function snapshotInPage(name) {
  const all = DB.getAll();
  const s = {};
  Object.keys(all).forEach((k) => { try { s[k] = JSON.stringify(all[k]); } catch (e) { s[k] = '#unserializable'; } });
  (window.__snaps = window.__snaps || {})[name] = s;
  return Object.keys(s).length;
}
function diffInPage(args) {
  const A = window.__snaps[args.a], B = window.__snaps[args.b];
  const out = [];
  let skip = null;
  const walk = (x, y, p, acc) => {
    if (acc.length >= 8) return;
    if (skip && skip(p)) return;
    const tx = x === null ? 'null' : Array.isArray(x) ? 'array' : typeof x, ty = y === null ? 'null' : Array.isArray(y) ? 'array' : typeof y;
    if (tx !== ty) { if (!args.ignore || !new RegExp(args.ignore).test(p)) acc.push(p + ': ' + tx + ' -> ' + ty + ' ' + JSON.stringify(y === undefined ? '' : y).slice(0, 60) + (x === undefined && ((Array.isArray(y) && !y.length) || (y && ty === 'object' && !Object.keys(y).length)) ? ' [empty container]' : '')); return; }
    if (tx === 'object') return new Set(Object.keys(x).concat(Object.keys(y))).forEach((k) => walk(x[k], y[k], p ? p + '.' + k : k, acc));
    if (tx === 'array') { const n = Math.max(x.length, y.length); for (let i = 0; i < n && acc.length < 8; i++) walk(x[i], y[i], p + '[' + i + ']', acc); return; }
    if (x !== y && (!args.ignore || !new RegExp(args.ignore).test(p))) acc.push(p + ': ' + JSON.stringify(x).slice(0, 40) + ' -> ' + JSON.stringify(y).slice(0, 40));
  };
  new Set(Object.keys(A).concat(Object.keys(B))).forEach((k) => {
    if (A[k] === B[k]) return;
    const paths = [];
    if (!(k in A)) paths.push('(key added)');
    else if (!(k in B)) paths.push('(key removed)');
    else {
      try {
        const after = JSON.parse(B[k]);
        // The one designed change at render (app/energy-savings.js followOwnerMeasureRates, commit 65c77961): a savings
        // measure with rateSource 'owner' holds the owner's CURRENT rates (the rate method, not this test's call). Its
        // rates, rateFlag, totalDollar (and the rateSource marker on a measure saved before it existed) follow the bills on the matrix render and are saved with the next edit. Only
        // those paths, only on a measure whose rateSource is 'owner', are skipped; every other path is still compared.
        skip = null;
        if (/(^|::)en_projects$/.test(k) && Array.isArray(after)) {
          const owner = after.map((pr) => ((pr && pr.savingsData && pr.savingsData.measures) || []).map((m) => !!m && m.rateSource === 'owner'));
          skip = (p) => { const m = /^\[(\d+)\]\.savingsData\.measures\[(\d+)\]\.(rates|totalDollar|rateFlag|rateSource)([.[]|$)/.exec(p); return !!(m && owner[+m[1]] && owner[+m[1]][+m[2]]); };
        }
        walk(JSON.parse(A[k]), after, '', paths);
      } catch (e) { paths.push('(not JSON)'); }
    }
    if (paths.length) out.push({ key: k, paths });
  });
  return out;
}

// RegExp for the JSON paths of derived meter caches (DB.DERIVED_METER_FIELDS): stored with the data, not client data.
const derivedPathRe = (fields) => new RegExp('\\.(' + fields.join('|') + ')(\\.|\\[|$)');
// Changed keys between two dumps (S.dump), allow-listed keys dropped: [{key, paths}]
function diffDumps(a, b, ignoreRe) {
  const out = [];
  new Set(Object.keys(a).concat(Object.keys(b))).forEach((k) => {
    if (isAllowedKey(k)) return;
    const paths = jsonDiff(a[k], b[k]).filter((p) => !(ignoreRe && ignoreRe.test(p)));
    if (paths.length) out.push({ key: k, paths });
  });
  return out;
}
// JSON diff in node (small synthetic values): paths where a and b differ, type strict.
function jsonDiff(a, b, p, out) {
  p = p || '';
  out = out || [];
  const ta = a === null ? 'null' : Array.isArray(a) ? 'array' : typeof a;
  const tb = b === null ? 'null' : Array.isArray(b) ? 'array' : typeof b;
  if (ta !== tb) out.push(p || '(root)');
  else if (ta === 'object') new Set(Object.keys(a).concat(Object.keys(b))).forEach((k) => jsonDiff(a[k], b[k], p ? p + '.' + k : k, out));
  else if (ta === 'array') for (let i = 0, n = Math.max(a.length, b.length); i < n; i++) jsonDiff(a[i], b[i], p + '[' + i + ']', out);
  else if (a !== b) out.push(p || '(root)');
  return out;
}

// A page load of this large app can pass the 30 s Playwright default when the PC is under heavy load (backlog e14dbf08); same budget as the 90 s settle.
const NAV_TIMEOUT_MS = 120000;
async function openApp(task, repo, base) {
  const ctx = await launchBrowser(task);
  const S = { ctx, results: [], blockedRequests: [], readerRequests: [], fetchTrace: [], errors: [], pageErrors: [], loadErrors: [], t0: Date.now(), phase: 'open' };
  const page = await ctx.newPage();
  S.page = page;
  await page.addInitScript(pageHooks);
  // State of the page at every request to another host (backlog e14dbf08): is the database ready, how many months of the weather cache of that
  // ZIP can the page read, which time does the page clock show, and who asked (stack). The route below counts the request; this says why it was made.
  await page.addInitScript(() => {
    const realFetch = window.fetch;
    window.fetch = function (input) {
      try {
        const url = String(input && input.url ? input.url : input);
        if (/^https?:/.test(url) && url.indexOf(location.origin) !== 0) {
          const zip = (/locale=(\d{5})/.exec(url) || [])[1];
          const cache = zip && typeof DB !== 'undefined' ? DB.get('en_wdd_' + zip) : null;
          const state = {
            dbReady: typeof DB !== 'undefined' && DB.isReady(),
            zip: zip || '',
            cacheMonths: Array.isArray(cache) ? cache.length : String(cache),
            newestMonth: Array.isArray(cache) && cache.length ? cache.map((r) => r.ym).sort().pop() : '',
            clock: new Date().toISOString(),
            stamp: zip ? localStorage.getItem('ch_wdd_try_' + zip) : '',
            ready: document.readyState,
            stack: String(new Error().stack).split('\n').slice(2, 7).map((x) => x.trim().replace(/^at /, '').replace(/http:\/\/127\.0\.0\.1:\d+\//, '')).join(' < '),
          };
          console.log('CH_FETCH_TRACE ' + JSON.stringify(state));
        }
      } catch (e) {}
      return realFetch.apply(this, arguments);
    };
  });
  // Every request to another host is aborted and counted. CDN files go on to the context route (the gate CDN cache).
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(base) || url.startsWith('data:') || url.startsWith('blob:')) return route.fallback();
    if (CDN_RE.test(url)) return route.fallback();
    if (url.startsWith('http://127.0.0.1:8899/')) {
      S.readerRequests.push(url.slice(0, 300));
      return route.abort();
    }
    // Full URL, time since the page opened and the load phase: a blocked request can then be traced to its cause (backlog e14dbf08).
    S.blockedRequests.push(url.slice(0, 300) + ' @' + (Date.now() - S.t0) + 'ms phase=' + (S.phase || 'open'));
    return route.abort();
  });
  page.on('pageerror', (e) => S.pageErrors.push('pageerror: ' + String(e.message).slice(0, 200)));
  page.on('console', (m) => {
    if (/^CH_FETCH_TRACE /.test(m.text())) S.fetchTrace.push(m.text().slice(15, 700));
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/^Failed to load resource/.test(t)) return; // our aborted external requests; counted in S.blockedRequests
    S.errors.push((JS_FAILURE_RE.test(t) ? 'console.error: ' : 'console.error (advisory form): ') + t.slice(0, 200));
  });

  S.settle = async (maxMs) => {
    S.phase = 'settle-wait-db';
    let ready = false;
    for (let i = 0; i < (maxMs || 90000) / 300 && !ready; i++) {
      await page.waitForTimeout(300);
      ready = await page.evaluate(() => { try { return DB.isReady() && !DB.hasPendingWrites() && (DB.get('en_projects', []) || []).length > 0; } catch (e) { return false; } }).catch(() => false);
    }
    if (!ready) throw new Error('DB did not settle');
    S.phase = 'settle-load-steps';
    await page.waitForTimeout(2500); // the load steps (migrations, weather refresh, self-heal) finish
    await page.evaluate(() => typeof closeQuickStart === 'function' && document.getElementById('qsOverlay') && closeQuickStart()).catch(() => {});
    await page.evaluate(() => typeof closeReleaseNotes === 'function' && document.getElementById('rnOverlay') && closeReleaseNotes(true)).catch(() => {}); // What's New lists words like undefined in its text
    await page.waitForTimeout(300);
    S.phase = 'after-settle';
    S.loadErrors.push(...S.errors.splice(0), ...S.pageErrors.splice(0)); // errors of a page load are kept apart from the errors of an open
  };
  S.restore = async (backup) => {
    S.phase = 'restore-goto';
    await page.goto(base + '/energy-department.html', { timeout: NAV_TIMEOUT_MS });
    await page.waitForFunction(() => window.__siteUI, null, { timeout: NAV_TIMEOUT_MS });
    S.phase = 'restore-data';
    const nav = page.waitForNavigation({ waitUntil: 'load', timeout: NAV_TIMEOUT_MS });
    nav.catch(() => {});
    await page.evaluate((d) => window.__siteUI.restoreData(d, { mode: 'replace', confirm: true, safetyCopy: false }), backup);
    await nav;
    await S.settle();
  };
  S.reload = async () => {
    S.phase = 'reload';
    await page.reload({ waitUntil: 'load', timeout: NAV_TIMEOUT_MS });
    await S.settle();
  };
  S.takeWrites = async () => {
    const log = await page.evaluate(() => { const l = window.__wlog; window.__wlog = []; return l; });
    return { data: log.filter((w) => !isAllowedKey(w.k)), allowed: log.filter((w) => isAllowedKey(w.k)) };
  };
  // Whole store as a plain object (synthetic data only: it is copied to node). Survives a reload, unlike S.snapshot.
  S.dump = () => page.evaluate(() => JSON.parse(JSON.stringify(DB.getAll())));
  S.derivedMeterFields = () => page.evaluate(() => (DB.DERIVED_METER_FIELDS || []).slice());
  S.snapshot = (name) => page.evaluate(snapshotInPage, name);
  // ignoreRe: a RegExp for JSON paths that are not client data (derived caches)
  S.diffSnapshots = async (a, b, ignoreRe) => (await page.evaluate(diffInPage, { a, b, ignore: ignoreRe ? ignoreRe.source : '' })).filter((d) => !isAllowedKey(d.key) && d.paths.length);
  // One open: fn runs in the page. Returns the record (also pushed to S.results).
  S.open = async (name, fn, arg, opts) => {
    opts = opts || {};
    await S.takeWrites();
    S.errors.length = 0;
    S.pageErrors.length = 0;
    let thrown = '';
    try { await page.evaluate(fn, arg); } catch (e) { thrown = String(e.message).slice(0, 160); }
    await page.waitForTimeout(opts.waitMs || 200);
    const w = await S.takeWrites();
    const problems = await page.evaluate(paneProblemsInPage).catch((e) => ['pane check failed: ' + e.message]);
    const rec = { name, thrown, errors: S.errors.concat(S.pageErrors), writes: w.data, allowedWrites: w.allowed.length, pane: problems };
    rec.ok = !rec.thrown && !rec.errors.length && !rec.writes.length && !rec.pane.length;
    S.results.push(rec);
    return rec;
  };
  S.close = async () => { await ctx.close(); };
  return S;
}

function describe(rec) {
  const bits = [];
  if (rec.thrown) bits.push('threw: ' + rec.thrown);
  rec.errors.slice(0, 3).forEach((e) => bits.push(e));
  rec.writes.slice(0, 3).forEach((w) => bits.push('DATA WRITE ' + w.op + ' ' + w.k + (w.same ? ' (same value)' : ' (changed value)') + (w.at ? ' by ' + w.at : '')));
  rec.pane.slice(0, 3).forEach((p) => bits.push('visible error text: ' + p));
  return rec.name + ': ' + bits.join(' | ');
}

module.exports = { startServer, openApp, isAllowedKey, jsonDiff, diffDumps, derivedPathRe, describe, JS_FAILURE_RE, CDN_RE };
