// tools/test-trend-shared-2026-12-18.js - shared trend graph data (backlog 86cca62c): the samples of a unit are one gzip file in the
// pdf-sync Storage bucket; another browser downloads a unit only when the user selects one of its points.
// SYNTHETIC data made at run time. The page is served by a LOCAL http server that also plays pdf-sync (GET ?key= / ?key=&chunkIndex=,
// PUT {key, base64, sha256} and the chunked PUT, same shapes as netlify/functions/pdf-sync.js). No live site, no Supabase, no network.
// Headless Chromium only (never Edge). Two browsers = two profiles = two empty IndexedDB stores.
// Run: CH_TMP_ROOT=<scratch> NODE_PATH=<playwright node_modules> node tools/test-trend-shared-2026-12-18.js
//   1. Browser A imports 3 units: one blob per unit, the pointer in en_bas, the blob decodes (node, own parser) to the same points.
//   2. Browser B (same en_bas, empty IndexedDB): the Trend Graphs page downloads 0 blobs; selecting a point downloads that unit once; a
//      reload and a second open download 0.
//   3. A blob missing on the server: "Shared data not available", no crash.
//   4. A unit over 4 MB compressed goes through the chunk path both ways.
//   5. Merge: B imports more data for a unit A shared: B fetches A's blob first, the new blob holds both.
//   6. Upload failure: local data stays, no new pointer, a visible "Not shared" flag.
//   7. Reload all zips (btTzPurgeLoaderData) leaves the server blobs alone; a removed unit has no pointer; the same data again = same key.
'use strict';
const path = require('path');
const fs = require('fs');
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');
const ROOT = path.resolve(process.env.APP_ROOT || path.join(__dirname, '..'));
const pw = require('playwright');
const { profilePath, rmTmp } = require(path.join(__dirname, 'tmp-root.js'));
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml' };
const PID = 424242;
const BLDG = 'b1';
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const CHUNK = 3 * 1024 * 1024;
const SINGLE = 4 * 1024 * 1024;

// ---- the local server: the repo files and a pdf-sync stand-in with the real chunk protocol ----
// The object key characters Storage accepts (its own key check); anything else gives InvalidKey.
const STORAGE_KEY_OK = /^(\w|\/|!|-|\.|\*|'|\(|\)| |&|\$|@|=|;|:|\+|,|\?)*$/;
function startServer() {
  const blobs = new Map();
  const staging = new Map();
  const stats = { getKeys: [], chunkGets: 0, puts: 0, putNoop: 0, chunkPuts: 0 };
  const mode = { failPut: false };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/.netlify/functions/pdf-sync') {
      const send = (code, obj) => {
        res.writeHead(code, { 'content-type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      if (req.method === 'GET') {
        const key = u.searchParams.get('key');
        const buf = blobs.get(key);
        const ci = u.searchParams.get('chunkIndex');
        if (ci === null) stats.getKeys.push(key);
        else stats.chunkGets++;
        if (!buf) return send(404, { found: false });
        if (ci !== null) {
          const i = Number(ci);
          return send(200, { found: true, key, chunked: true, chunkIndex: i, totalChunks: Math.ceil(buf.length / CHUNK), base64Chunk: buf.subarray(i * CHUNK, Math.min(buf.length, (i + 1) * CHUNK)).toString('base64') });
        }
        if (buf.length > SINGLE) return send(200, { found: true, key, chunked: true, size: buf.length, totalChunks: Math.ceil(buf.length / CHUNK), chunkSize: CHUNK });
        return send(200, { found: true, key, chunked: false, size: buf.length, sha256: sha256(buf), base64: buf.toString('base64') });
      }
      if (req.method === 'PUT') {
        const parts = [];
        req.on('data', (c) => parts.push(c));
        req.on('end', () => {
          if (mode.failPut) return send(500, { error: 'test failure' });
          const b = JSON.parse(Buffer.concat(parts).toString('utf8'));
          // like Storage: pdf-sync puts the key in the object URL, Storage URL-decodes it and refuses other characters (pdf-sync answers 500)
          if (b.key !== undefined) {
            let decoded = null;
            try { decoded = decodeURIComponent(b.key); } catch (e) { decoded = null; }
            if (decoded === null || !STORAGE_KEY_OK.test(decoded)) { stats.badKeys = (stats.badKeys || 0) + 1; return send(500, { error: 'Internal error' }); }
          }
          if (b.chunkBase64 !== undefined) {
            stats.chunkPuts++;
            const list = staging.get(b.uploadId) || [];
            list[b.chunkIndex] = Buffer.from(b.chunkBase64, 'base64');
            staging.set(b.uploadId, list);
            if (b.chunkIndex < b.totalChunks - 1) return send(200, { ok: true, staged: true });
            const whole = Buffer.concat(list);
            staging.delete(b.uploadId);
            if (sha256(whole) !== b.finalSha256) return send(400, { error: 'sha256 mismatch' });
            blobs.set(b.key, whole);
            return send(200, { ok: true, key: b.key, sha256: b.finalSha256, size: whole.length, noop: false });
          }
          const buf = Buffer.from(b.base64, 'base64');
          if (sha256(buf) !== b.sha256) return send(400, { error: 'sha256 mismatch' });
          stats.puts++;
          if (blobs.has(b.key)) {
            if (!blobs.get(b.key).equals(buf)) return send(409, { error: 'conflict' });
            stats.putNoop++;
            return send(200, { ok: true, key: b.key, noop: true });
          }
          blobs.set(b.key, buf);
          return send(200, { ok: true, key: b.key, sha256: b.sha256, size: buf.length, noop: false });
        });
        return;
      }
      return send(405, {});
    }
    if (u.pathname.indexOf('/.netlify/') === 0) {
      res.writeHead(503, { 'content-type': 'application/json' });
      return res.end('{"error":"no backend in this test"}');
    }
    const file = path.join(ROOT, decodeURIComponent(u.pathname));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, blobs, stats, mode, port: server.address().port })));
}

// ---- the blob format, parsed here by its own reader (not the app's decode) ----
function parseBlob(buf) {
  const raw = zlib.gunzipSync(buf);
  if (raw.toString('latin1', 0, 4) !== 'CHT1') throw new Error('bad magic');
  const headLen = raw.readUInt32LE(4);
  const head = JSON.parse(raw.toString('utf8', 8, 8 + headLen));
  let off = 8 + Math.ceil(headLen / 4) * 4;
  const points = head.points.map((hp) => {
    const t = [];
    const y = [];
    let sec = 0;
    for (let i = 0; i < hp.n; i++) {
      sec += raw.readInt32LE(off + i * 4);
      t.push(sec * 1000);
      y.push(raw.readFloatLE(off + hp.n * 4 + i * 4));
    }
    off += hp.n * 8;
    return { name: hp.name, t, y };
  });
  return { tag: head.tag, label: head.label, points };
}

// ---- synthetic series (plain arrays; the page makes the typed arrays) ----
const T0 = Date.UTC(2026, 10, 1, 6, 0, 0, 0);
function series(name, n, startMs, stepMs, fn, withMs) {
  const t = [];
  const y = [];
  for (let i = 0; i < n; i++) {
    t.push(startMs + i * stepMs + (withMs ? 137 : 0));
    y.push(fn(i));
  }
  return { name, header: name, t, y, bad: 0 };
}
const spec = (tag, pts) => ({ bldgId: BLDG, bldgName: 'Synthetic Hall', tag, series: pts });

async function openBrowser(label, srv) {
  const dir = profilePath('trend-shared-' + label);
  const ctx = await pw.chromium.launchPersistentContext(dir, { headless: true, viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript(() => { // the What's New window opens 0.8 s after the load and would cover the page
    if (!localStorage.getItem('ch_settings')) localStorage.setItem('ch_settings', JSON.stringify({ rnShowMode: 'never' }));
  });
  await page.route(/supabase|netlify\.app/, (r) => r.abort());
  return { ctx, page, errs, srv, label, dir };
}
async function loadApp(b) {
  await b.page.goto('http://127.0.0.1:' + b.srv.port + '/energy-department.html');
  await b.page.waitForFunction(() => typeof btImportTrendZipUnits === 'function' && typeof btRenderTrendGraphIn === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
  await b.page.evaluate(() => {
    ['loginScreen', 'qsOverlay'].forEach((id) => {
      const e = document.getElementById(id);
      if (e) e.remove();
    });
    document.getElementById('app').classList.add('visible');
    // The Trend Graphs page is gone. The graph engine (btRenderTrendGraphIn) still reads the samples of every project (the one loader btGraphLoadScope):
    // this host stands in for the page, so the sharing and the loader are tested as before.
    const host = document.createElement('div');
    host.id = 'trendgraphs-host';
    host.style.width = '1200px';
    document.body.appendChild(host);
    window.btRenderTrendGraphsPage = () => btRenderTrendGraphIn(host, { projId: null, bldgId: null });
    window.pictureStoreAvailable = () => true; // stand-in for "backend on" (the real test is CH_AUTH.backendMode() === 'on')
    window.__import = (specs, fromLoader) =>
      new Promise((resolve, reject) => {
        const fix = specs.map((s) => ({
          bldgId: s.bldgId,
          bldgName: s.bldgName,
          tag: s.tag,
          series: s.series.map((p) => ({ name: p.name, header: p.header, bad: 0, t: Float64Array.from(p.t), y: Float64Array.from(p.y.map((v) => (v === null ? NaN : v))) })),
        }));
        btImportTrendZipUnits(fix, 424242, { fromLoader: !!fromLoader, onComplete: resolve, onError: (m) => reject(new Error(m)) });
      });
    window.__pointer = (tag) => {
      const eq = ((sget('en_bas_424242', { buildings: {} }).buildings || {}).b1 || { equipment: {} }).equipment[tag];
      return eq && eq.graph ? eq.graph : null;
    };
  });
}
async function seedProject(b) {
  await b.page.evaluate(async () => {
    const proj = { id: 424242, name: 'Synthetic Project', client: 'Synthetic Client', type: 'K-12', start: '2025-01-01' };
    projects.push(proj);
    await sset('en_projects', projects);
  });
}
async function openGraphsPage(b) {
  await b.page.evaluate(() => btRenderTrendGraphsPage());
  await b.page.waitForFunction(() => document.getElementById('tg-list') || /No trend data|not stored/.test(document.getElementById('trendgraphs-host').innerText), null, { timeout: 30000 });
}
async function selectPoint(b, tag, name) {
  const key = 'trendgraph|' + PID + '|' + BLDG + '|' + tag + '|' + name;
  await b.page.click('#tg-select');
  await b.page.check('.tg-row[data-key="' + key + '"] input');
  await b.page.waitForFunction((k) => btGraphState().selected.indexOf(k) >= 0 || !/Loading shared data/.test(document.getElementById('tg-sum').textContent), key, { timeout: 30000 }); // done: selected, or the load ended (failed)
  return key;
}
const state = (b) => b.page.evaluate(() => btGraphState());
const summary = (b) => b.page.evaluate(() => document.getElementById('tg-sum').textContent);

function sameSamples(orig, got, label) {
  let good = orig.length === got.points.length;
  orig.forEach((p) => {
    const g = got.points.find((q) => q.name === p.name);
    if (!g || g.t.length !== p.t.length) return (good = false);
    for (let i = 0; i < p.t.length; i++) {
      if (Math.abs(g.t[i] - p.t[i]) > 500) return (good = false);
      const a = p.y[i];
      const c = g.y[i];
      if (a === null || Number.isNaN(a)) {
        if (!Number.isNaN(c)) return (good = false);
      } else if (!(Math.abs(c - a) <= Math.abs(a) * 1e-6 + 1e-6)) return (good = false);
    }
  });
  ok(good, label);
}

async function main() {
  const srv = await startServer();
  const A = await openBrowser('a', srv);
  let B = null;
  try {
    await loadApp(A);
    await seedProject(A);

    // ================= 1. browser A imports =================
    console.log('[1. import in browser A]');
    const ahu1 = [
      series('Supply Temp', 600, T0, 300000, (i) => 55 + 5 * Math.sin(i / 20), true),
      series('Fan Status', 600, T0, 300000, (i) => (Math.floor(i / 50) % 2 === 0 ? 1 : 0), true),
    ];
    ahu1[0].y[10] = null; // a bad cell: NaN is kept
    const ahu2 = [series('Return Temp', 400, T0, 300000, (i) => 72 + Math.cos(i / 15), true)];
    const ahu3 = [series('Mixed Temp', 300, T0, 300000, (i) => 60 + Math.sin(i / 9), true)];
    const res1 = await A.page.evaluate((s) => window.__import(s), [spec('AHU-1', ahu1), spec('AHU-2', ahu2), spec('AHU-3', ahu3)]);
    ok(res1.units === 3 && res1.notShared.length === 0, '1. three units stored, none "not shared" (' + res1.units + ' units, ' + res1.notShared.length + ' not shared)');
    ok(srv.blobs.size === 3, '1. one blob per unit on the server: ' + srv.blobs.size);
    const ptrs = {};
    for (const tag of ['AHU-1', 'AHU-2', 'AHU-3']) ptrs[tag] = (await A.page.evaluate((t) => window.__pointer(t), tag)).blob;
    ok(['AHU-1', 'AHU-2', 'AHU-3'].every((t) => ptrs[t] && ptrs[t].key === 'trend/' + PID + '/' + BLDG + '/' + t + '/' + ptrs[t].sha256), '1. pointer key = trend/<project>/<building>/<tag>/<sha256> in en_bas');
    const b1 = srv.blobs.get(ptrs['AHU-1'].key);
    ok(b1 && sha256(b1) === ptrs['AHU-1'].sha256 && ptrs['AHU-1'].size === b1.length && ptrs['AHU-1'].points === 2, '1. pointer sha256, size and point count match the blob on the server (' + (b1 && b1.length) + ' bytes)');
    sameSamples(ahu1, parseBlob(b1), '1. the blob of AHU-1 decodes (own reader) to the same points: time to the second, float32 values, NaN kept');
    sameSamples(ahu2, parseBlob(srv.blobs.get(ptrs['AHU-2'].key)), '1. the blob of AHU-2 decodes to the same points');
    const aRec = await A.page.evaluate(async () => {
      const r = await btGraphGet(btGraphKey(424242, 'b1', 'AHU-1'));
      return { blobSha: r.blobSha, n: r.points[0].t.length, notShared: r.notShared || '' };
    });
    ok(aRec.blobSha === ptrs['AHU-1'].sha256 && aRec.n === 600 && !aRec.notShared, '1. the local copy of A keeps the sha256 of the shared file and all 600 readings');
    const appDec = await A.page.evaluate(async (key) => {
      const r = await btGraphGet(key);
      const bytes = await btTrendBlobEncode(r);
      const back = await btTrendBlobDecode(bytes);
      return { n: back.points.length, first: back.points[0].t[0], nan: Number.isNaN(back.points[0].y[10]), len: back.points[0].t.length };
    }, 'trendgraph|' + PID + '|' + BLDG + '|AHU-1');
    ok(appDec.n === 2 && appDec.len === 600 && appDec.nan, '1. btTrendBlobEncode -> btTrendBlobDecode in the app keeps points, count and the NaN cell');

    // ================= 4. a unit over 4 MB (chunk path), still in A =================
    console.log('[4. chunk path]');
    const bigN = 2000000;
    const putsBeforeBig = srv.stats.chunkPuts;
    const big = await A.page.evaluate(async (n) => {
      let seed = 12345;
      const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
      const t = new Array(n);
      const y = new Array(n);
      for (let i = 0; i < n; i++) {
        t[i] = 1767000000000 + i * 1000;
        y[i] = rnd() * 1000;
      }
      const r = await window.__import([{ bldgId: 'b1', bldgName: 'Synthetic Hall', tag: 'BIG-1', series: [{ name: 'Noise', header: 'Noise', t: t, y: y }] }]);
      return { notShared: r.notShared.length, ptr: window.__pointer('BIG-1').blob, y100: y[100], y1999999: y[n - 1] };
    }, bigN);
    ok(big.notShared === 0 && big.ptr && big.ptr.size > 4 * 1024 * 1024, '4. the unit over 4 MB compressed was shared (' + (big.ptr && big.ptr.size) + ' bytes)');
    ok(srv.stats.chunkPuts - putsBeforeBig >= 2, '4. it went up through the chunk protocol: ' + (srv.stats.chunkPuts - putsBeforeBig) + ' chunk PUTs');
    const bigServer = srv.blobs.get(big.ptr.key);
    ok(bigServer && sha256(bigServer) === big.ptr.sha256, '4. the assembled blob on the server has the pointer sha256');
    const bigParsed = parseBlob(bigServer);
    ok(bigParsed.points[0].t.length === bigN && Math.abs(bigParsed.points[0].y[100] - big.y100) < 1e-3 && Math.abs(bigParsed.points[0].y[bigN - 1] - big.y1999999) < 1e-3, '4. the big blob decodes to 2,000,000 readings with the same values (float32)');

    // ================= 2. browser B: the same synced en_bas, empty IndexedDB =================
    console.log('[2. browser B]');
    const synced = await A.page.evaluate(() => ({ projects: sget('en_projects', []), bas: sget('en_bas_424242', null) }));
    B = await openBrowser('b', srv);
    await loadApp(B);
    await B.page.evaluate(async (s) => {
      await sset('en_projects', s.projects);
      await sset('en_bas_424242', s.bas);
      projects.length = 0;
      s.projects.forEach((p) => projects.push(p));
    }, synced);
    const getsStart = srv.stats.getKeys.length;
    const chunkGetsStart = srv.stats.chunkGets;
    await openGraphsPage(B);
    const s0 = await state(B);
    ok(srv.stats.getKeys.length === getsStart, '2. the Trend Graphs page opens with nothing selected: 0 blobs downloaded (' + (srv.stats.getKeys.length - getsStart) + ')');
    ok(s0.points.length === 5 && s0.points.every((p) => p.remote) && s0.selected.length === 0, '2. the point list is there from the meta (5 points, all remote), nothing selected: ' + s0.points.length + ' points');
    ok(/Select a point to load its unit/.test(s0.summary), '2. the summary says what to do: "' + s0.summary + '"');
    // 2b. select a point of AHU-1: only that unit downloads
    const keyA1 = await selectPoint(B, 'AHU-1', 'Supply Temp');
    const s1 = await state(B);
    const dl1 = srv.stats.getKeys.slice(getsStart);
    ok(dl1.length === 1 && dl1[0] === ptrs['AHU-1'].key, '2. selecting one point of AHU-1 downloads exactly that unit once: ' + dl1.length + ' GET, ' + dl1.join());
    ok(s1.selected.indexOf(keyA1) >= 0 && s1.points.filter((p) => p.unit === 'AHU-1').every((p) => !p.remote) && s1.points.filter((p) => p.unit !== 'AHU-1').every((p) => p.remote), '2. the 2 points of AHU-1 are loaded, the other units stay remote');
    ok(s1.panes.length >= 1 && s1.panes[0].series.length === 1, '2. the graph draws the selected point (' + s1.panes.length + ' pane)');
    const bRec = await B.page.evaluate(async () => {
      const r = await btGraphGet(btGraphKey(424242, 'b1', 'AHU-1'));
      return { sha: r.blobSha, n: r.points[0].t.length };
    });
    ok(bRec.sha === ptrs['AHU-1'].sha256 && bRec.n === 600, '2. B stored the download locally with the shared sha256 (600 readings)');
    // 2c. reload the page (new session, same IndexedDB), open again: no download
    await B.page.reload();
    await loadApp(B);
    const getsMid = srv.stats.getKeys.length;
    await openGraphsPage(B);
    const s2 = await state(B);
    ok(srv.stats.getKeys.length === getsMid, '2. a second open (after a reload) downloads 0 blobs (' + (srv.stats.getKeys.length - getsMid) + ')');
    ok(s2.points.filter((p) => p.unit === 'AHU-1').every((p) => !p.remote) && s2.selected.length > 0, '2. AHU-1 is read from this browser and drawn at once (' + s2.selected.length + ' points selected by default)');
    ok(s2.points.filter((p) => p.unit === 'AHU-2' || p.unit === 'AHU-3' || p.unit === 'BIG-1').every((p) => p.remote), '2. the units never selected here are still not downloaded');

    // ================= 3. a missing blob on the server =================
    console.log('[3. missing blob]');
    srv.blobs.delete(ptrs['AHU-2'].key);
    const getsBefore3 = srv.stats.getKeys.length;
    await selectPoint(B, 'AHU-2', 'Return Temp');
    const s3 = await summary(B);
    ok(/Shared data not available: 1 unit, the shared file is not on the server\./.test(s3) && /AHU-2/.test(s3), '3. the unit is listed: "' + s3.slice(s3.indexOf('Shared data')) + '"');
    const panel3 = await B.page.evaluate(() => document.getElementById('tg-list').innerText);
    ok(/AHU-2 - Shared data not available/.test(panel3), '3. the flag is on the unit in the point list');
    const st3 = await state(B);
    ok(st3.selected.indexOf('trendgraph|' + PID + '|' + BLDG + '|AHU-2|Return Temp') < 0 && st3.points.some((p) => p.unit === 'AHU-2' && p.remote), '3. the point stays in the list (not dropped), not selected');
    ok(srv.stats.getKeys.length - getsBefore3 === 1 && B.errs.length === 0, '3. one GET, no page error (' + B.errs.length + ')');
    ok((await B.page.evaluate(() => document.querySelectorAll('#tg-charts canvas').length)) > 0, '3. the rest of the graph still draws');

    // ================= 4b. the big unit downloads through the chunk path =================
    console.log('[4b. chunk download]');
    await B.page.evaluate(() => {
      document.getElementById('tg-panel').style.display = 'none';
    });
    const chunkBefore = srv.stats.chunkGets;
    await selectPoint(B, 'BIG-1', 'Noise');
    const bigB = await B.page.evaluate(async () => {
      const r = await btGraphGet(btGraphKey(424242, 'b1', 'BIG-1'));
      return { n: r.points[0].t.length, sha: r.blobSha };
    });
    ok(srv.stats.chunkGets - chunkBefore === Math.ceil(big.ptr.size / CHUNK) && bigB.n === bigN && bigB.sha === big.ptr.sha256, '4. B downloaded the big unit in ' + (srv.stats.chunkGets - chunkBefore) + ' chunk GETs, sha256 checked, ' + bigB.n + ' readings');

    // ================= 5. merge: B imports more data for a unit A shared =================
    console.log('[5. merge]');
    const before5 = srv.blobs.size;
    const gets5 = srv.stats.getKeys.length;
    const more = [series('Mixed Temp', 100, T0 + 400 * 300000, 300000, (i) => 61 + i / 100, true), series('Extra Point', 100, T0, 300000, (i) => 5 + i, true)];
    const res5 = await B.page.evaluate((s) => window.__import(s), [spec('AHU-3', more)]);
    const fetched5 = srv.stats.getKeys.slice(gets5);
    ok(fetched5.length === 1 && fetched5[0] === ptrs['AHU-3'].key, '5. before merging, B fetched the blob A shared for AHU-3 (' + fetched5.length + ' GET)');
    const ptr5 = (await B.page.evaluate(() => window.__pointer('AHU-3'))).blob;
    ok(ptr5.sha256 !== ptrs['AHU-3'].sha256 && srv.blobs.size === before5 + 1 && res5.notShared.length === 0, '5. a new pointer and one new blob; the old blob stays (' + srv.blobs.size + ' blobs)');
    const merged = parseBlob(srv.blobs.get(ptr5.key));
    const mt = merged.points.find((p) => p.name === 'Mixed Temp');
    ok(merged.points.length === 2 && mt && mt.t.length === 400, '5. the new blob holds A\'s 300 readings and B\'s 100 (Mixed Temp ' + (mt && mt.t.length) + ') and the new point');
    const anyA = mt && Math.abs(mt.y[5] - (60 + Math.sin(5 / 9))) < 1e-4 && Math.abs(mt.y[350] - (61 + 50 / 100)) < 1e-4;
    ok(anyA, '5. the old and the new values are both there');

    // ================= 6. upload failure =================
    console.log('[6. upload failure]');
    srv.mode.failPut = true;
    const blobsBefore6 = srv.blobs.size;
    const ptrBefore6 = (await B.page.evaluate(() => window.__pointer('AHU-3'))).blob;
    const more6 = [series('Mixed Temp', 50, T0 + 600 * 300000, 300000, () => 70, true)];
    const res6 = await B.page.evaluate((s) => window.__import(s), [spec('AHU-3', more6), spec('AHU-4', [series('New Temp', 80, T0, 300000, (i) => 40 + i, true)])]);
    srv.mode.failPut = false;
    ok(res6.notShared.length === 2 && /upload failed: server error 500/.test(res6.notShared[0].reason), '6. the import result lists both units as not shared: ' + JSON.stringify(res6.notShared.map((n) => n.unit + ': ' + n.reason)));
    const ptrAfter6 = (await B.page.evaluate(() => window.__pointer('AHU-3'))).blob;
    ok(JSON.stringify(ptrAfter6) === JSON.stringify(ptrBefore6) && srv.blobs.size === blobsBefore6, '6. AHU-3 keeps its old pointer and the server has no new blob');
    const g4 = await B.page.evaluate(() => window.__pointer('AHU-4'));
    ok(g4 && !g4.blob, '6. AHU-4 has its point list and no pointer');
    const local6 = await B.page.evaluate(async () => {
      const r3 = await btGraphGet(btGraphKey(424242, 'b1', 'AHU-3'));
      const r4 = await btGraphGet(btGraphKey(424242, 'b1', 'AHU-4'));
      return { n3: r3.points.find((p) => p.name === 'Mixed Temp').t.length, n4: r4.points[0].t.length, why3: r3.notShared };
    });
    ok(local6.n3 === 450 && local6.n4 === 80 && /server error 500/.test(local6.why3), '6. the local data stays in this browser (AHU-3 450 readings, AHU-4 80)');
    await openGraphsPage(B);
    await B.page.evaluate(() => btRenderTrendGraphsPage());
    await B.page.waitForFunction(() => document.getElementById('tg-sum') && /Not shared/.test(document.getElementById('tg-sum').textContent), null, { timeout: 15000 });
    const sum6 = await summary(B);
    ok(/Not shared: 2 units, upload failed: server error 500\./.test(sum6) && /AHU-3, AHU-4/.test(sum6) && sum6.indexOf('((') < 0, '6. the graph page shows the flags as one grouped sentence with the unit list: "' + sum6.slice(sum6.indexOf('Not shared')) + '"');
    const panel6 = await B.page.evaluate(() => document.getElementById('tg-list').innerText);
    ok(/AHU-4 - Not shared: /.test(panel6), '6. the flag is on the unit in the point list');

    // ================= 7. Reload all zips =================
    console.log('[7. reload all zips]');
    const blobsBefore7 = srv.blobs.size;
    const key1 = ptrs['AHU-1'].key;
    const purged = await A.page.evaluate(async () => btTzPurgeLoaderData({ zips: { z: { stored: [{ projId: 424242, bldgId: 'b1', tag: 'AHU-1' }] } } }));
    ok(purged === 1 && srv.blobs.size === blobsBefore7 && srv.blobs.has(key1), '7. the purge removed 1 unit here and left every server blob (' + srv.blobs.size + ')');
    const after7 = await A.page.evaluate(async () => ({ rec: await btGraphGet(btGraphKey(424242, 'b1', 'AHU-1')), ptr: window.__pointer('AHU-1') }));
    ok(after7.rec === null && after7.ptr === null, '7. the removed unit has no local copy and no pointer (consistent)');
    const res7 = await A.page.evaluate((s) => window.__import(s, true), [spec('AHU-1', ahu1)]);
    const ptr7 = (await A.page.evaluate(() => window.__pointer('AHU-1'))).blob;
    ok(res7.notShared.length === 0 && ptr7.key === key1 && srv.blobs.size === blobsBefore7, '7. loading the same data again gives the same key, no new blob (' + srv.blobs.size + ')');

    // ================= 8. the zip loader uploads in steps of the run =================
    console.log('[8. loader: end of run]');
    const loaderZip = (tag, pts) => ({ projects: [{ projId: 424242, projName: 'Synthetic Project', matched: [Object.assign({ unitPath: 'Site / ' + tag }, spec(tag, pts))] }] });
    await A.page.evaluate(() => {
      window.__zip = (plan) =>
        new Promise((resolve, reject) => {
          const fix = JSON.parse(JSON.stringify(plan));
          fix.projects[0].matched.forEach((m) => (m.series = m.series.map((p) => ({ name: p.name, header: p.header, bad: 0, t: Float64Array.from(p.t), y: Float64Array.from(p.y) }))));
          btTzStorePlan(fix, null, true).then(resolve, reject);
        });
      window.__step = async () => {
        const events = [];
        const r = await btTzShareStep(() => Promise.resolve(), (e) => events.push(e.type));
        return { r: JSON.parse(JSON.stringify(r)), events };
      };
    });
    const blobs8 = srv.blobs.size;
    const putsPre = srv.stats.puts;
    for (let z = 0; z < 3; z++) await A.page.evaluate((p) => window.__zip(p), loaderZip('LOAD-1', [series('Temp', 100, T0 + z * 100 * 300000, 300000, (i) => 50 + i / 10 + z, true)]));
    ok(srv.blobs.size === blobs8 && srv.stats.puts === putsPre, '8. a unit touched by 3 zips uploads nothing while the run goes (' + (srv.stats.puts - putsPre) + ' PUT)');
    const mid = await A.page.evaluate(async () => {
      const g = window.__pointer('LOAD-1');
      const rec = await btGraphGet(btGraphKey(424242, 'b1', 'LOAD-1'));
      return { blob: !!g.blob, why: rec.notShared, n: rec.points[0].t.length };
    });
    ok(!mid.blob && /waiting for the end/.test(mid.why) && mid.n === 300, '8. it waits locally with the flag "' + mid.why + '" and all 300 readings, no pointer');
    const end1 = await A.page.evaluate(() => window.__step());
    ok(end1.r.total === 1 && end1.r.shared === 1 && end1.r.failed === 0 && srv.blobs.size === blobs8 + 1, '8. the end of the run uploads exactly 1 blob for it: ' + JSON.stringify(end1.r) + ', ' + (srv.blobs.size - blobs8) + ' new blob');
    ok(end1.events.join() === 'sharing,shared', '8. events: ' + end1.events.join());
    const p8 = (await A.page.evaluate(() => window.__pointer('LOAD-1'))).blob;
    const b8 = parseBlob(srv.blobs.get(p8.key));
    ok(p8 && b8.points[0].t.length === 300, '8. the pointer is saved and the blob holds the readings of all 3 zips (' + b8.points[0].t.length + ')');
    const flag8 = await A.page.evaluate(async () => (await btGraphGet(btGraphKey(424242, 'b1', 'LOAD-1'))).notShared || '');
    ok(flag8 === '', '8. the flag is gone after the upload');
    // 8b. a unit stored before sharing existed (local data, no pointer)
    await A.page.evaluate(async () => {
      const rec = { v: 1, tag: 'OLD-1', label: 'OLD-1', points: [{ name: 'Old Temp', header: 'Old Temp', t: Float64Array.from([1767000000000, 1767000300000]), y: Float64Array.from([1.5, 2.5]) }] };
      await btGraphPut(btGraphKey(424242, 'b1', 'OLD-1'), rec);
      const data = btGetData(424242);
      data.buildings.b1.equipment['OLD-1'] = { id: 'OLD-1', label: 'OLD-1', type: 'ahu', points: [], days: {}, dataRange: {}, graphOnly: true, graph: { points: rec.points.map(btGraphPointMeta), updatedAt: 'x' } };
      btSaveData(424242, data);
    });
    const blobs8b = srv.blobs.size;
    const end2 = await A.page.evaluate(() => window.__step());
    const pOld = (await A.page.evaluate(() => window.__pointer('OLD-1'))).blob;
    ok(end2.r.total === 1 && end2.r.shared === 1 && srv.blobs.size === blobs8b + 1 && pOld && parseBlob(srv.blobs.get(pOld.key)).points[0].t.length === 2, '8. a unit stored before sharing is uploaded at the end of a run: ' + JSON.stringify(end2.r));
    const end2b = await A.page.evaluate(() => window.__step());
    ok(end2b.r.total === 0 && srv.blobs.size === blobs8b + 1, '8. a run with nothing to share uploads nothing');
    // 8c. an upload error at the end
    await A.page.evaluate((p) => window.__zip(p), loaderZip('FAIL-1', [series('Temp', 50, T0, 300000, (i) => 30 + i, true)]));
    srv.mode.failPut = true;
    const blobs8c = srv.blobs.size;
    const end3 = await A.page.evaluate(() => window.__step());
    srv.mode.failPut = false;
    const g8c = await A.page.evaluate(async () => {
      const g = window.__pointer('FAIL-1');
      const rec = await btGraphGet(btGraphKey(424242, 'b1', 'FAIL-1'));
      return { blob: g.blob || null, why: rec.notShared, n: rec.points[0].t.length };
    });
    ok(end3.r.failed === 1 && end3.r.shared === 0 && srv.blobs.size === blobs8c && !g8c.blob && /upload failed: server error 500/.test(g8c.why) && g8c.n === 50, '8. an upload error at the end: ' + JSON.stringify(end3.r) + ', no pointer, flag "' + g8c.why + '", data kept');
    await A.page.evaluate(() => btRenderTrendGraphsPage());
    await A.page.waitForFunction(() => document.getElementById('tg-sum') && /Not shared: 1 unit, upload failed/.test(document.getElementById('tg-sum').textContent) && /FAIL-1/.test(document.getElementById('tg-sum').textContent), null, { timeout: 15000 });
    ok(true, '8. the flag shows on the Trend Graphs page');
    const end4 = await A.page.evaluate(() => window.__step());
    ok(end4.r.shared === 1 && end4.r.failed === 0 && srv.blobs.size === blobs8c + 1, '8. the next run retries it and shares it: ' + JSON.stringify(end4.r));

    // 8d. btTzRun itself ends with the sharing step (here: no new zip, one unit waiting)
    await A.page.evaluate((p) => window.__zip(p), loaderZip('RUN-1', [series('Temp', 20, T0, 300000, (i) => i, true)]));
    const blobs8d = srv.blobs.size;
    const run8 = await A.page.evaluate(async () => {
      const ev = [];
      const s = await btTzRun({ reader: { list: async () => ({ files: [] }), file: async () => null }, sleep: () => Promise.resolve(), waitIdle: () => Promise.resolve(), gapMs: 0, onEvent: (e) => ev.push(e.type) });
      return { stopped: s.stopped, shared: s.shared, ev };
    });
    ok(run8.stopped === 'done' && run8.shared.shared === 1 && srv.blobs.size === blobs8d + 1 && run8.ev.indexOf('sharing') >= 0, '8. btTzRun ends with the sharing step: ' + JSON.stringify(run8.shared) + ' events ' + run8.ev.join());

    // 8e. the page opens while a unit waits and no run is active: it uploads by itself, without a "Not shared" line; the zoom and the selection stay
    await A.page.evaluate((p) => window.__zip(p), loaderZip('WAIT-1', [series('Temp', 40, T0, 300000, (i) => 40 + (i % 5), true)]));
    const blobs8e = srv.blobs.size;
    const auto8 = await A.page.evaluate(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const realStep = btTzShareStep;
      let open;
      const gate = new Promise((r) => (open = r));
      let calls = 0;
      btTzShareStep = function (idle, emit, only) { calls++; return gate.then(() => realStep(idle, emit, only)); }; // the upload waits until the view is zoomed
      btRenderTrendGraphsPage();
      for (let i = 0; i < 100 && !calls; i++) await wait(100);
      const summary = document.getElementById('tg-sum').innerText;
      const drawn = _btG;
      const middle = (_btG.t0 + _btG.t1) / 2;
      btGraphSetWindow(middle, _btG.t1);
      const before = { t0: _btG.t0, t1: _btG.t1, selected: Object.keys(_btG.selected).sort().join() };
      open();
      for (let i = 0; i < 100 && !(window.__pointer('WAIT-1') || {}).blob; i++) await wait(100);
      await wait(500);
      btTzShareStep = realStep;
      return { calls, summary, button: !!document.getElementById('tg-share'), sameDraw: _btG === drawn, before, after: { t0: _btG.t0, t1: _btG.t1, selected: Object.keys(_btG.selected).sort().join() }, waiting: Object.keys(_btG.waiting).length, blob: !!window.__pointer('WAIT-1').blob };
    });
    ok(auto8.calls === 1 && auto8.blob && srv.blobs.size === blobs8e + 1, '8e. a waiting unit uploads by itself when the page opens: ' + JSON.stringify({ calls: auto8.calls, blob: auto8.blob, waiting: auto8.waiting }));
    ok(!/Not shared/.test(auto8.summary) && !auto8.button, '8e. a unit that waits is not called "Not shared" and has no button: "' + auto8.summary.replace(/\n/g, ' | ') + '"');
    ok(auto8.sameDraw && JSON.stringify(auto8.before) === JSON.stringify(auto8.after), '8e. the zoom and the selected points stay after the upload');

    // ================= 9. the grouped summary (backlog 6c55ba3a) =================
    console.log('[9. grouped summary]');
    await B.page.evaluate(() => btRenderTrendGraphsPage());
    await B.page.waitForFunction(() => document.querySelector('#tg-sum') && /^Data: /.test(document.getElementById('tg-sum').textContent), null, { timeout: 15000 });
    await B.page.evaluate(() => {
      window.__realAvail = btShareAvailable;
      window.__realStep = btTzShareStep;
      window.__stepCalls = 0;
      const flags = {};
      for (let i = 1; i <= 90; i++) flags['k' + i] = { label: 'AHU-' + i + ' <b>', kind: 'Not shared', reason: 'not uploaded yet' };
      flags.one = { label: 'ONE', kind: 'Not shared', reason: 'upload failed: server error 500.' };
      flags.ld = { label: 'LD-1', kind: 'Loading shared data', reason: '' };
      flags.na = { label: 'NA-1', kind: 'Shared data not available', reason: 'the file is missing' };
      _btG.unitFlags = flags;
      _btG.missing = ['M-1', 'M-2'];
      btShareAvailable = () => false;
      btGraphRenderSummary();
    });
    const g9 = await B.page.evaluate(() => {
      const el = document.getElementById('tg-sum');
      return { text: el.innerText, html: el.innerHTML, details: el.querySelectorAll('details').length, open: el.querySelectorAll('details[open]').length, btn: !!document.getElementById('tg-share'), state: btGraphState().summary, height: el.getBoundingClientRect().height };
    });
    ok(/Not shared: 90 units, not uploaded yet\./.test(g9.text), '9. 90 units give one count sentence: "' + g9.text.replace(/\n/g, ' | ') + '"');
    ok(/Not shared: 1 unit, upload failed: server error 500\./.test(g9.text) && /Loading shared data: 1 unit\./.test(g9.text) && /Shared data not available: 1 unit, the file is missing\./.test(g9.text) && /Not in this browser: 2 units, import the CSV again here\./.test(g9.text), '9. every group reads as one sentence (1 unit singular; loading, not available, not in this browser)');
    ok(g9.details === 5 && g9.open === 0 && /<details><summary>Show units<\/summary>/.test(g9.html), '9. each group has a closed details list (' + g9.details + ' lists, ' + g9.open + ' open)');
    ok(g9.html.indexOf('AHU-1 &lt;b&gt;') > 0 && g9.html.indexOf('<b>') < 0 && /AHU-90/.test(await B.page.evaluate(() => document.getElementById('tg-sum').textContent)), '9. the unit names are in the list and escaped');
    ok(g9.text.indexOf('((') < 0 && g9.text.indexOf('(') < 0 && g9.height < 220, '9. no parentheses and a short closed summary (' + Math.round(g9.height) + ' px high)');
    ok(!g9.btn, '9. no Share them button when sharing is not available');
    ok(/Not shared: 90 units/.test(g9.state), '9. btGraphState().summary reads the same line');
    await B.page.evaluate(() => {
      btShareAvailable = () => true;
      btTzShareStep = (waitIdle, emit) => {
        window.__stepCalls++;
        emit({ type: 'sharing', total: 91 });
        return Promise.resolve().then(() => { emit({ type: 'shared', total: 91, shared: 89, failed: 2 }); return { total: 91, shared: 89, failed: 2 }; });
      };
      btGraphRenderSummary();
    });
    ok((await B.page.locator('#tg-share').count()) === 1 && /Share them/.test(await B.page.locator('#tg-share').innerText()), '9. the Share them button shows when sharing is available');
    await B.page.click('#tg-share');
    await B.page.waitForFunction(() => window.__stepCalls === 1, null, { timeout: 10000 });
    ok(true, '9. the button calls btTzShareStep (' + (await B.page.evaluate(() => window.__stepCalls)) + ' call)');
    await B.page.waitForFunction(() => { const b = document.getElementById('tg-share'); return !!b && !b.disabled && /Share them/.test(b.textContent); }, null, { timeout: 15000 });
    ok(/89 of 91 units shared, 2 not shared/.test(await B.page.locator('#tg-share-msg').innerText()), '9. after the step the button works again and the line gives the result: ' + (await B.page.locator('#tg-share-msg').innerText()));
    await B.page.evaluate(() => { btShareAvailable = window.__realAvail; btTzShareStep = window.__realStep; btRenderTrendGraphsPage(); });
    await B.page.waitForFunction(() => { const e = document.getElementById('tg-sum'); return !!e && /Data: /.test(e.textContent) && !e.textContent.includes('90 units'); }, null, { timeout: 15000 });
    ok(true, '9. a new draw of the page takes the flags from the stored data');

    // ================= 10. a tag with "|" (WebCTRL "Room | Unit") is shared (backlog 6c55ba3a) =================
    console.log('[10. tag with a bar]');
    const blobs10 = srv.blobs.size;
    const res10 = await A.page.evaluate((s) => window.__import(s), [
      spec('Lobby 101| RTU-1', [series('Temp', 30, T0, 300000, (i) => 60 + i, true)]),
      spec('Lobby 101_7C RTU-1', [series('Temp', 30, T0, 300000, (i) => 70 + i, true)]),
    ]);
    const p10 = await A.page.evaluate(() => [window.__pointer('Lobby 101| RTU-1').blob, window.__pointer('Lobby 101_7C RTU-1').blob]);
    ok(res10.notShared.length === 0 && srv.blobs.size === blobs10 + 2 && !srv.stats.badKeys, '10. both units shared, no key refused (' + res10.notShared.length + ' not shared, ' + (srv.stats.badKeys || 0) + ' refused)');
    ok(p10[0] && p10[1] && p10[0].key !== p10[1].key && /^[A-Za-z0-9._\/-]+$/.test(p10[0].key) && /^[A-Za-z0-9._\/-]+$/.test(p10[1].key), '10. the keys differ and hold only letters, digits, . - _ and /: ' + (p10[0] && p10[0].key));
    const back10 = await B.page.evaluate(async (blob) => (await btShareFetch(blob)).points[0].y[0], p10[0]);
    ok(back10 === 60, '10. browser B downloads the unit with the bar in its tag (first value ' + back10 + ')');

    ok(A.errs.length === 0 && B.errs.length === 0, 'no page error in either browser (' + A.errs.concat(B.errs).join(' | ') + ')');
    if (process.env.CH_SHOT) await B.page.screenshot({ path: process.env.CH_SHOT });
  } finally {
    for (const b of [A, B]) if (b) await b.ctx.close().catch(() => {});
    for (const b of [A, B]) if (b) rmTmp(b.dir, { afterBrowser: true }); // the gate temp-leak guard: no profile folder left behind
    srv.server.close();
  }
  console.log(fails ? '\n' + fails + ' FAILED' : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
}
const bigN = 2000000;
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
