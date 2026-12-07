// tools/test-section-bas-alarms.js: SECTION TEST S10 part 1 (backlog 191c5db9, plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S10).
// Project tab "Equipment Matrix" > pill "BAS Alarms" (app/bas-alarms.js). Drives the REAL UI in headless Chromium against the synthetic seed
// (tools/section-seed.js plus a made-up alarm export built in tools/section-s10-common.js; every expected number comes from how that file is built).
//   LOAD       the empty state, the seed rows, the imported rows: no console error, no page error, no data write on open and on every view switch.
//   NUMBERS    stored rows equal the generating data field by field; count label, pager, filters, sort order, chart bars (By Type, By Building,
//              Timeline: hour and date, every range pill, the RTN and System toggles) equal counts made in node from the generating data.
//   NO-EDIT    open the import modal and Cancel; open and leave every view, filter, sort, pager: stored data byte-equal, no data write.
//   ONE EDIT   an import changes ONLY en_alarms_<id> (rows replaced, new importedAt/fileName); the other project and en_projects stay byte-equal.
//              A column drag changes ONLY ba_alarm_log_col_widths (a per-user UI pref).
//   RELOAD     the imported rows and the numbers are the same after a reload.
//   OUTPUTS    the "CSV" button: the downloaded file is parsed (node) and every cell is compared to the rows the log shows for the filter.
//   UNDO SCOPE Re-import replaces only this project's alarm data (old rows gone, other project untouched).
// Real-data mode (counts only): node tools/test-section-bas-real.js <backup.json>.
// Existing tests this file does not repeat: none of the alarm module (there is no other test-bas-alarm file); test-bas-coverage and
// test-bas-first-use cover other BAS code. Chart.js is the CDN copy, served from the gate cache.
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-bas-alarms.js
'use strict';
const path = require('path');
const fs = require('fs');
const c = require('./section-s10-common.js');
const { lib, seed, sleep, bare, PID, PID_B, ALARMS_KEY, COLW_KEY, alarmRows, alarmCsv, parseCsv, openProject, gotoSection, actDump, keysOf, short } = c;
const { mkTmpDir, rmTmp } = require('./tmp-root.js');
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = c.makeChecker();
// Real clock: Chart.js animates with Date.now, a fixed clock would freeze the bars. No generated row is within 3 h of a range edge
// (see alarmRows), so a run of a few minutes cannot move a row across a Timeline range.
const NOW = new Date();
const PAGE_SIZE = 50;
const P = (S) => S.page;
const L = (S, sel) => S.page.locator(sel).filter({ visible: true });

// ---- the made-up export and what it must produce ------------------------------------------------
const RAW = alarmRows(130, NOW.getTime());
// one row with a date nobody can read (kept, no date) and one row too short to be a record (skipped)
const BAD = { sNo: 7, ms: null, dateText: 'not a date', ackText: 'Unacknowledged', acknowledged: false, ackBy: null, category: 'HVAC Maintenance', location: '/Synth District/Synth Hall', building: 'Synth Hall', source: 'Point bad', state: 'Offnormal', duration: '', description: 'bad date row', comment: '' };
const EXPECT = RAW.concat([BAD]);
const CSV = alarmCsv(RAW, { extraLines: ['7,"not a date","Unacknowledged","HVAC Maintenance","/Synth District/Synth Hall","Point bad","Offnormal","","","bad date row",""', 'short,row,only'] });
const SMALL = alarmRows(20, NOW.getTime()).slice(0, 12);
const SMALL_CSV = alarmCsv(SMALL);
const ws = (t) => String(t).replace(/\s+/g, ' ').trim();
const count = (rows, f) => rows.filter(f).length;
const byKey = (rows, kf) => rows.reduce((m, r) => ((m[kf(r)] = (m[kf(r)] || 0) + 1), m), {});
const dayKey = (ms) => { const d = new Date(ms); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const ackShown = (r) => (r.acknowledged ? '✓ ' + (r.ackBy || 'Acknowledged') : 'Unacknowledged');
const ackTag = (t) => (t.startsWith('✓') ? 'ACK' : 'UN');

async function logState(S) {
  return P(S).evaluate(() => {
    const body = document.getElementById('ba-subtab-body');
    const rows = [...document.querySelectorAll('#ba-log-table tbody tr')].map((tr) => [...tr.children].map((td) => td.innerText.replace(/\s+/g, ' ').trim()));
    const cnt = [...body.querySelectorAll('div')].map((d) => d.textContent).find((t) => /\d+ of \d+ records/.test(t) && t.length < 60) || '';
    const pager = [...body.querySelectorAll('span')].map((s) => s.textContent).find((t) => /^Page \d+ of \d+$/.test(t)) || '';
    const sel = (id) => (document.getElementById(id) || {}).value;
    return { rows, count: cnt.trim(), pager, filters: { b: sel('ba-flt-building'), c: sel('ba-flt-category'), s: sel('ba-flt-state'), a: sel('ba-flt-ackd') }, heads: [...document.querySelectorAll('#ba-log-table thead th')].map((t) => t.innerText.trim()) };
  });
}
const toLocalList = (S, msList) => P(S).evaluate((l) => l.map((ms) => (ms == null ? '' : new Date(ms).toLocaleString())), msList);
async function chartData(S, key) { return P(S).evaluate((k) => (_baCharts[k] ? { labels: _baCharts[k].data.labels.slice(), data: _baCharts[k].data.datasets[0].data.slice() } : null), key); }
const asMap = (d) => d.labels.reduce((m, l, i) => ((m[l] = d.data[i]), m), {});
const sameMap = (a, b) => JSON.stringify(Object.keys(a).sort().map((k) => [k, a[k]])) === JSON.stringify(Object.keys(b).sort().map((k) => [k, b[k]]));
async function tab(S, name) { await L(S, '#ptab-bas-alarms .ba-stab[data-tab="' + name + '"]').click(); await sleep(400); }
async function selectFilter(S, id, value) { await P(S).selectOption('#' + id, value); await sleep(300); }
async function barClick(S, key, idx) {
  await P(S).evaluate((k) => _baCharts[k].canvas.scrollIntoView({ block: 'center' }), key);
  await sleep(300);
  const pos = await P(S).evaluate(({ k, i }) => {
    const cv = _baCharts[k].canvas;
    const r = cv.getBoundingClientRect();
    const p = _baCharts[k].getDatasetMeta(0).data[i].getCenterPoint();
    return { x: r.left + p.x, y: r.top + p.y };
  }, { k: key, i: idx });
  await P(S).mouse.move(pos.x, pos.y);
  await P(S).mouse.click(pos.x, pos.y);
  await sleep(400);
}
async function inlineDrill(S) {
  return P(S).evaluate(() => {
    const el = document.getElementById('ba-inline-drill-log');
    if (!el) return null;
    const m = (el.innerText.match(/(\d+) matching records/) || [])[1];
    return { n: m == null ? null : +m, banner: el.innerText.split(/\d+ matching records/)[0].replace(/\s+/g, ' ').trim(), rows: el.querySelectorAll('tbody tr').length };
  });
}
async function fileInto(S, name, text) {
  await P(S).setInputFiles('#ba-file-input', { name, mimeType: 'text/csv', buffer: Buffer.from(text) });
  await P(S).waitForFunction(() => /Found \d+ alarm records/.test((document.getElementById('ba-progress-msg') || {}).textContent || ''), null, { timeout: 8000 });
  await sleep(150);
}
async function download(S, selector) {
  const dir = mkTmpDir('s10-dl-');
  try {
    const [dl] = await Promise.all([P(S).waitForEvent('download', { timeout: 15000 }), L(S, selector).first().click()]);
    const f = path.join(dir, 'x.dl');
    await dl.saveAs(f);
    return { name: dl.suggestedFilename(), text: fs.readFileSync(f, 'utf8') };
  } finally { rmTmp(dir); }
}

async function main(srv) {
  const S = await lib.openApp('s10-alarms', REPO, srv.base);
  try {
    P(S).setDefaultTimeout(8000);
    const backup = seed.buildBackup();
    await S.restore(backup);
    await c.enter(S);
    const seedAlarms = backup[ALARMS_KEY(PID)] || null;

    // ================= ROW 1: open the page with no data (project C) and with the seed rows (project A) =================
    console.log('[row 1] open BAS Alarms: empty project, seed project');
    let r = await actDump(S, async () => { await openProject(S, seed.IDS.C); await gotoSection(S, 'bas-alarms'); });
    let txt = await P(S).evaluate(() => document.getElementById('ptab-bas-alarms').innerText);
    check(/No alarm data imported yet/.test(txt) && /Import Alarm Data/.test(txt), 'empty project shows the empty state and the import button');
    check(r.writes.length === 0 && r.changed.length === 0, 'opening the empty page writes nothing (' + short(r) + ')');
    r = await actDump(S, async () => { await openProject(S, PID); await gotoSection(S, 'bas-alarms'); });
    let ls = await logState(S);
    const seedRows = (seedAlarms && seedAlarms.rows) || [];
    check(ls.count === seedRows.length + ' of ' + seedRows.length + ' records', 'seed project: count label equals the stored rows (' + ls.count + ' vs ' + seedRows.length + ')');
    check(r.writes.length === 0 && r.changed.length === 0, 'opening the page with data writes nothing (' + short(r) + ')');
    check(JSON.stringify(ls.heads.map((h) => h.replace(/\s*[▲▼]/, ''))) === JSON.stringify(['Date', 'Building', 'Category', 'Source', 'Description', 'State', 'Duration', 'Acknowledgement']), 'log headers are Date, Building, Category, Source, Description, State, Duration, Acknowledgement (' + ls.heads.join('|') + ')');
    check(/▼/.test(ls.heads[0]), 'default sort is Date, newest first (the arrow points down)');
    check(S.loadErrors.length === 0, 'no console or page error on load (' + S.loadErrors.slice(0, 2).join(' | ') + ')');

    // ================= ROW 2: open the import modal and cancel =================
    console.log('[row 2] import modal: open, choose a file, Cancel');
    r = await actDump(S, async () => {
      await L(S, '#ptab-bas-alarms button:has-text("Re-import")').click();
      await P(S).waitForSelector('#ba-modal');
      await fileInto(S, 'synth-alarms.csv', CSV);
      const msg = await P(S).evaluate(() => document.getElementById('ba-progress-msg').textContent);
      check(msg === 'Found ' + (RAW.length + 1) + ' alarm records.', 'preview line counts the readable rows, skips the short row (' + msg + ')');
      check(await P(S).evaluate(() => !document.getElementById('ba-import-btn').disabled), 'Import button is enabled once a file is chosen');
      await P(S).click('#ba-modal button:has-text("Cancel")');
    });
    check(await P(S).evaluate(() => !document.getElementById('ba-modal-overlay')), 'Cancel closes the modal');
    check(r.writes.length === 0 && r.changed.length === 0, 'Cancel writes nothing and changes no stored key (' + short(r) + ')');
    r = await actDump(S, async () => {
      await L(S, '#ptab-bas-alarms button:has-text("Re-import")').click();
      await P(S).waitForSelector('#ba-modal');
      check(await P(S).evaluate(() => document.getElementById('ba-import-btn').disabled), 'Import button is disabled with no file');
      await P(S).click('#ba-modal .modal-x');
    });
    check(r.writes.length === 0 && r.changed.length === 0, 'the X closes the modal with no write');

    // ================= ROW 3: import the made-up export =================
    console.log('[row 3] import: one edit, stored rows field by field, other project untouched');
    r = await actDump(S, async () => {
      await L(S, '#ptab-bas-alarms button:has-text("Re-import")').click();
      await P(S).waitForSelector('#ba-modal');
      await fileInto(S, 'synth-alarms.csv', CSV);
      await P(S).click('#ba-import-btn');
      await P(S).waitForFunction(() => /Imported \d+ alarm records/.test((document.getElementById('ba-import-result') || {}).textContent || ''));
      await sleep(1800); // the modal closes by itself after 1.5 s
    }, 600);
    check(JSON.stringify(keysOf(r)) === JSON.stringify([ALARMS_KEY(PID)]), 'the import changes only ' + ALARMS_KEY(PID) + ' (' + keysOf(r).join(', ') + ')');
    check(r.writes.every((w) => bare(w.k) === ALARMS_KEY(PID)), 'every data write of the import is to ' + ALARMS_KEY(PID) + ' (' + r.writes.map((w) => bare(w.k)).join(', ') + ')');
    check(await P(S).evaluate(() => !document.getElementById('ba-modal-overlay')), 'the modal closed by itself');
    const saved = c.pick(r.after, ALARMS_KEY(PID));
    check(saved && saved.fileName === 'synth-alarms.csv' && Array.isArray(saved.rows) && saved.rows.length === EXPECT.length, 'stored fileName and row count equal the file (' + (saved && saved.rows.length) + ' vs ' + EXPECT.length + ')');
    check(saved && Math.abs(new Date(saved.importedAt).getTime() - Date.now()) < 120000, 'importedAt is the time of the import (' + (saved && saved.importedAt) + ')');
    let bad = [];
    EXPECT.forEach((e, i) => {
      const s = saved.rows[i] || {};
      const want = { sNo: e.sNo, ts: e.ms == null ? null : new Date(e.ms).toISOString(), acknowledged: e.acknowledged, acknowledgedBy: e.ackBy, category: e.category, location: e.location, building: e.building, source: e.source, state: e.state, duration: e.duration, description: e.description, comment: e.comment };
      Object.keys(want).forEach((k) => { if (JSON.stringify(s[k]) !== JSON.stringify(want[k])) bad.push('row ' + i + ' ' + k + ': ' + JSON.stringify(s[k]) + ' vs ' + JSON.stringify(want[k])); });
      const wAt = e.acknowledged ? new Date(e.ms + 15 * 60000).toISOString() : null;
      if ((s.acknowledgedAt || null) !== wAt) bad.push('row ' + i + ' acknowledgedAt: ' + s.acknowledgedAt + ' vs ' + wAt);
    });
    check(bad.length === 0, 'every stored field of every row equals the generating data (' + bad.length + ' differences' + (bad.length ? ': ' + bad.slice(0, 3).join(' | ') : '') + ')');
    check(!c.pick(r.after, ALARMS_KEY(PID_B)) && JSON.stringify(c.pick(r.after, 'en_projects')) === JSON.stringify(c.pick(r.before, 'en_projects')), 'the other project has no alarm data and en_projects is unchanged');
    check(S.loadErrors.length === 0, 'no console or page error during the import');

    // ================= ROW 4: Alarm Log view, pager, count =================
    console.log('[row 4] Alarm Log: count label, rows, pager');
    ls = await logState(S);
    const NREC = EXPECT.length;
    const byTsDesc = EXPECT.slice().sort((a, b) => (b.ms || 0) - (a.ms || 0));
    check(ls.count === NREC + ' of ' + NREC + ' records', 'count label (' + ls.count + ')');
    check(ls.pager === 'Page 1 of ' + Math.ceil(NREC / PAGE_SIZE), 'pager says Page 1 of ' + Math.ceil(NREC / PAGE_SIZE) + ' (' + ls.pager + ')');
    check(ls.rows.length === PAGE_SIZE, 'first page has ' + PAGE_SIZE + ' rows (' + ls.rows.length + ')');
    let dates = await toLocalList(S, byTsDesc.slice(0, PAGE_SIZE).map((e) => e.ms));
    bad = [];
    byTsDesc.slice(0, PAGE_SIZE).forEach((e, i) => {
      const row = ls.rows[i] || [];
      const want = [dates[i], e.building, e.category, ws(e.source), ws(e.description), e.state, e.duration, ackShown(e)];
      want.forEach((w, k) => { if (row[k] !== w) bad.push('row ' + i + ' col ' + k + ': "' + row[k] + '" vs "' + w + '"'); });
    });
    check(bad.length === 0, 'page 1 cells equal the generating data, newest first (' + bad.length + ' differences' + (bad.length ? ': ' + bad.slice(0, 3).join(' | ') : '') + ')');
    await S.takeWrites();
    await L(S, '#ptab-bas-alarms button:has-text("Next")').click(); await sleep(300);
    let ls2 = await logState(S);
    check(ls2.pager === 'Page 2 of 3' && ls2.rows.length === PAGE_SIZE, 'Next goes to page 2 of 3 with 50 rows (' + ls2.pager + ', ' + ls2.rows.length + ')');
    dates = await toLocalList(S, byTsDesc.slice(PAGE_SIZE, 2 * PAGE_SIZE).map((e) => e.ms));
    check(ls2.rows[0][0] === dates[0] && ls2.rows[49][0] === dates[49], 'page 2 starts and ends with the 51st and 100th newest rows');
    await L(S, '#ptab-bas-alarms button:has-text("Next")').click(); await sleep(300);
    ls2 = await logState(S);
    check(ls2.pager === 'Page 3 of 3' && ls2.rows.length === NREC - 2 * PAGE_SIZE, 'page 3 has the remaining ' + (NREC - 2 * PAGE_SIZE) + ' rows (' + ls2.rows.length + ')');
    check(await L(S, '#ptab-bas-alarms button:has-text("Next")').first().isDisabled(), 'Next is disabled on the last page');
    await L(S, '#ptab-bas-alarms button:has-text("Prev")').click(); await sleep(300);
    check((await logState(S)).pager === 'Page 2 of 3', 'Prev goes back one page');
    await L(S, '#ptab-bas-alarms button:has-text("Prev")').click(); await sleep(300);
    check(await L(S, '#ptab-bas-alarms button:has-text("Prev")').first().isDisabled(), 'Prev is disabled on page 1');
    check((await S.takeWrites()).data.length === 0, 'paging writes nothing');

    // ================= ROW 5: the four filters and Clear =================
    console.log('[row 5] filters');
    const filt = [
      ['ba-flt-building', 'Synth Annex', (e) => e.building === 'Synth Annex'],
      ['ba-flt-building', 'System Wide', (e) => e.building === 'System Wide'],
      ['ba-flt-category', 'Comm Failure', (e) => e.category === 'Comm Failure'],
      ['ba-flt-state', 'Fault', (e) => e.state === 'Fault'],
      ['ba-flt-state', 'Normal', (e) => e.state === 'Normal'],
      ['ba-flt-ackd', 'Acknowledged', (e) => e.acknowledged],
      ['ba-flt-ackd', 'Unacknowledged', (e) => !e.acknowledged],
    ];
    r = await actDump(S, async () => {
      for (const [id, val, pred] of filt) {
        await selectFilter(S, id, val);
        const s = await logState(S);
        const n = count(EXPECT, pred);
        check(s.count === n + ' of ' + NREC + ' records (filtered)', id + ' = ' + val + ': count label is ' + n + ' of ' + NREC + ' (' + s.count + ')');
        const pages = Math.max(1, Math.ceil(n / PAGE_SIZE));
        check(n <= PAGE_SIZE ? s.rows.length === n : s.pager === 'Page 1 of ' + pages, id + ' = ' + val + ': rows or pager match (' + s.rows.length + ' rows, ' + s.pager + ')');
        await L(S, '#ptab-bas-alarms button:has-text("Clear")').first().click(); await sleep(300);
        const cleared = await logState(S);
        check(cleared.count === NREC + ' of ' + NREC + ' records' && !cleared.filters.b && !cleared.filters.c && !cleared.filters.s && !cleared.filters.a, 'Clear after ' + val + ' shows every record and empty filters');
      }
      await selectFilter(S, 'ba-flt-building', 'Synth Hall');
      await selectFilter(S, 'ba-flt-state', 'Offnormal');
      await selectFilter(S, 'ba-flt-ackd', 'Unacknowledged');
      const n3 = count(EXPECT, (e) => e.building === 'Synth Hall' && e.state === 'Offnormal' && !e.acknowledged);
      const s3 = await logState(S);
      check(s3.count === n3 + ' of ' + NREC + ' records (filtered)', 'three filters at once: ' + n3 + ' records (' + s3.count + ')');
      await L(S, '#ptab-bas-alarms button:has-text("Clear")').first().click(); await sleep(300);
      await L(S, '#ptab-bas-alarms button:has-text("Next")').click(); await sleep(250);
      await L(S, '#ptab-bas-alarms button:has-text("Next")').click(); await sleep(250);
      await selectFilter(S, 'ba-flt-state', 'Fault');
      const s4 = await logState(S);
      check(s4.rows.length > 0 && (!s4.pager || /^Page 1 /.test(s4.pager)), 'changing a filter on page 3 goes back to page 1 (' + (s4.pager || 'no pager') + ', ' + s4.rows.length + ' rows)');
      await L(S, '#ptab-bas-alarms button:has-text("Clear")').first().click(); await sleep(300);
    });
    check(r.writes.length === 0 && r.changed.length === 0, 'filtering writes nothing (' + short(r) + ')');
    const dd = await P(S).evaluate(() => [...document.getElementById('ba-flt-building').options].map((o) => o.text));
    check(JSON.stringify(dd) === JSON.stringify(['All Buildings', 'Synth Annex', 'Synth Hall', 'System Wide']), 'building filter lists the buildings of the file, sorted (' + dd.join('|') + ')');

    // ================= ROW 6: sort every column =================
    console.log('[row 6] sort');
    const cols = [
      ['ts', 0, (e) => e.ms || 0, 'num'],
      ['building', 1, (e) => e.building, 'str'],
      ['category', 2, (e) => e.category, 'str'],
      ['source', 3, (e) => ws(e.source), 'str'],
      ['description', 4, (e) => ws(e.description), 'str'],
      ['state', 5, (e) => e.state, 'str'],
      ['duration', 6, (e) => e.duration, 'str'],
      ['acknowledged', 7, (e) => (e.acknowledged ? 1 : 0), 'bool'],
    ];
    const wantCol = async (sorted, kf, kind) => {
      const top = sorted.slice(0, PAGE_SIZE);
      if (kind === 'num') return toLocalList(S, top.map((e) => e.ms));
      if (kind === 'bool') return top.map((e) => (e.acknowledged ? 'ACK' : 'UN'));
      return top.map(kf);
    };
    r = await actDump(S, async () => {
      for (const [key, idx, kf, kind] of cols) {
        const th = '#ba-log-table thead th[data-col="' + idx + '"]';
        await L(S, th).click(); await sleep(300);
        for (const round of ['first click', 'second click']) {
          const s = await logState(S);
          const dirNow = /▲/.test(s.heads[idx]) ? 1 : -1;
          const sorted = EXPECT.slice().sort((a, b) => { const x = kf(a), y = kf(b); return x < y ? -dirNow : x > y ? dirNow : 0; });
          const got = s.rows.map((row) => (kind === 'bool' ? ackTag(row[idx]) : row[idx]));
          const want = await wantCol(sorted, kf, kind);
          check(JSON.stringify(got) === JSON.stringify(want), 'sort by ' + key + ' (' + round + ', ' + (dirNow === 1 ? 'ascending' : 'descending') + '): first page order equals the sorted generating data');
          if (round === 'first click') { await L(S, th).click(); await sleep(300); const s2 = await logState(S); check(/▲/.test(s2.heads[idx]) !== (dirNow === 1), 'a second click on ' + key + ' reverses the direction'); }
        }
      }
    });
    check(r.writes.filter((w) => bare(w.k) !== COLW_KEY).length === 0 && r.changed.length === 0, 'sorting writes no client data (' + short(r) + ')');
    await P(S).evaluate(() => { _baSortCol = 'ts'; _baSortDir = -1; baSwitchSubtab('log'); });

    // ================= ROW 7: text that is not trusted (a description with markup) =================
    console.log('[row 7] markup in the file shows as text');
    await P(S).evaluate(() => { baSortBy('description'); }); await sleep(300); // ascending: "<img" sorts before letters
    const ls7 = await logState(S);
    check(ls7.rows[0][4] === ws(EXPECT[7].description), 'the description with markup is on screen as text (' + ls7.rows[0][4].slice(0, 50) + ')');
    check(await P(S).evaluate(() => !window.__xss && document.querySelectorAll('#ba-log-table img').length === 0), 'no <img> element was made from a description and its onerror did not run');
    check(await P(S).evaluate(() => [...document.querySelectorAll('#ba-log-table tbody td')].every((td) => !td.querySelector('b'))), 'a source with <b> tags shows as text, no element made');
    await P(S).hover('#ba-log-table tbody tr:first-child td:nth-child(5)'); await sleep(200);
    const tip = await P(S).evaluate(() => { const t = document.getElementById('ba-tip-box'); return t ? { shown: t.style.display !== 'none', text: t.textContent } : null; });
    check(tip && tip.shown && tip.text === EXPECT[7].description, 'hover tip shows the full description with its line break (' + (tip && JSON.stringify(tip.text).slice(0, 60)) + ')');
    await P(S).evaluate(() => { _baSortCol = 'ts'; _baSortDir = -1; baSwitchSubtab('log'); });

    // ================= ROW 8: By Type =================
    console.log('[row 8] By Type chart');
    r = await actDump(S, async () => { await tab(S, 'bytype'); });
    let cd = await chartData(S, 'bytype');
    const noRtn = EXPECT.filter((e) => e.state !== 'Normal');
    check(cd && sameMap(asMap(cd), byKey(noRtn, (e) => e.category)), 'bars equal the count of non-Normal rows per category (' + JSON.stringify(cd && asMap(cd)) + ')');
    check(cd && cd.data.every((v, i) => i === 0 || cd.data[i - 1] >= v), 'bars are sorted largest first');
    check(/(\d+) events shown/.exec(await P(S).evaluate(() => document.getElementById('ba-subtab-body').innerText))[1] === String(noRtn.length), 'the "events shown" label equals the non-Normal row count (' + noRtn.length + ')');
    check(r.writes.length === 0 && r.changed.length === 0, 'opening By Type writes nothing');
    await L(S, '#ba-subtab-body input[type=checkbox]').first().check(); await sleep(300);
    cd = await chartData(S, 'bytype');
    check(cd && sameMap(asMap(cd), byKey(EXPECT, (e) => e.category)), 'with Return-to-Normal included the bars count every row per category (' + JSON.stringify(cd && asMap(cd)) + ')');
    await L(S, '#ba-subtab-body input[type=checkbox]').first().uncheck(); await sleep(300);
    cd = await chartData(S, 'bytype');
    await barClick(S, 'bytype', 0);
    let dl = await inlineDrill(S);
    const topCat = cd.labels[0];
    check(dl && /Type/.test(dl.banner) && dl.banner.includes(topCat), 'clicking the first bar opens the log for that Type (' + (dl && dl.banner) + ')');
    const wantDrill = count(EXPECT, (e) => e.category === topCat);
    check(dl && dl.n === cd.data[0], 'the log under the chart lists the same number of records as the bar (log ' + (dl && dl.n) + ' vs bar ' + cd.data[0] + '; ' + wantDrill + ' rows of that Type exist including Return-to-Normal rows)');
    await L(S, '#ba-inline-drill-log button:has-text("Clear")').click(); await sleep(300);
    check((await inlineDrill(S)) === null, 'Clear removes the log under the chart');
    // a filter picked on the Alarm Log tab stays set when the person goes to a chart: the chart ignores it, so the log under the bar must too
    await tab(S, 'log');
    await selectFilter(S, 'ba-flt-building', 'Synth Annex');
    await tab(S, 'bytype');
    cd = await chartData(S, 'bytype');
    check(cd && sameMap(asMap(cd), byKey(noRtn, (e) => e.category)), 'a building filter set on the log does not change the By Type bars');
    await barClick(S, 'bytype', 0);
    dl = await inlineDrill(S);
    check(dl && dl.n === cd.data[0], 'with a building filter left set on the log tab, the log under the bar still lists as many records as the bar (log ' + (dl && dl.n) + ' vs bar ' + cd.data[0] + ')');
    await L(S, '#ba-inline-drill-log button:has-text("Clear")').click(); await sleep(300);
    await tab(S, 'log');
    await selectFilter(S, 'ba-flt-building', '');

    // ================= ROW 9: By Building =================
    console.log('[row 9] By Building chart');
    await tab(S, 'bybuilding');
    cd = await chartData(S, 'bybuilding');
    check(cd && sameMap(asMap(cd), byKey(noRtn, (e) => e.building)), 'bars equal the count of non-Normal rows per building, System Wide included (' + JSON.stringify(cd && asMap(cd)) + ')');
    const cbs = L(S, '#ba-subtab-body input[type=checkbox]');
    await cbs.nth(1).uncheck(); await sleep(300);
    cd = await chartData(S, 'bybuilding');
    check(cd && sameMap(asMap(cd), byKey(noRtn.filter((e) => e.building !== 'System Wide'), (e) => e.building)), 'with System Wide off, its bar is gone (' + JSON.stringify(cd && asMap(cd)) + ')');
    await cbs.nth(1).check(); await sleep(300);
    await cbs.nth(0).check(); await sleep(300);
    cd = await chartData(S, 'bybuilding');
    check(cd && sameMap(asMap(cd), byKey(EXPECT, (e) => e.building)), 'with Return-to-Normal on, the bars count every row per building');
    await cbs.nth(0).uncheck(); await sleep(300);
    cd = await chartData(S, 'bybuilding');
    await barClick(S, 'bybuilding', 0);
    dl = await inlineDrill(S);
    check(dl && /Building/.test(dl.banner) && dl.banner.includes(cd.labels[0]), 'clicking the first building bar opens the log for that Building (' + (dl && dl.banner) + ')');
    check(dl && dl.n === cd.data[0], 'the log under the chart lists as many records as the bar (log ' + (dl && dl.n) + ' vs bar ' + cd.data[0] + ')');
    await L(S, '#ba-inline-drill-log button:has-text("Clear")').click(); await sleep(300);

    // ================= ROW 10: Timeline =================
    console.log('[row 10] Timeline chart, ranges, modes, drill');
    await tab(S, 'timeline');
    const dated = EXPECT.filter((e) => e.ms != null);
    const inRange = (days) => (days == null ? dated : dated.filter((e) => e.ms >= Date.now() - days * 86400000));
    const hourExpect = (rows) => { const h = new Array(24).fill(0); rows.forEach((e) => h[new Date(e.ms).getHours()]++); return h; };
    cd = await chartData(S, 'timeline');
    check(cd && JSON.stringify(cd.data) === JSON.stringify(hourExpect(inRange(null).filter((e) => e.state !== 'Normal'))), 'hour of day: 24 bars equal the count per hour of the dated non-Normal rows');
    const spanTxt = await P(S).evaluate(() => (document.getElementById('ba-subtab-body').innerText.match(/Data: [^\n]*/) || [''])[0]);
    const msList = dated.map((e) => e.ms);
    const f = (ms) => { const d = new Date(ms); return d.getMonth() + 1 + '/' + d.getDate() + '/' + d.getFullYear(); };
    check(spanTxt === 'Data: ' + f(Math.min(...msList)) + ' → ' + f(Math.max(...msList)), 'the data span label equals the earliest and latest date (' + spanTxt + ')');
    for (const [pill, days] of [['24h', 1], ['5d', 5], ['7d', 7], ['30d', 30], ['All', null]]) {
      await L(S, '#ba-subtab-body button.perf-year-pill:text-is("' + pill + '")').click(); await sleep(300);
      cd = await chartData(S, 'timeline');
      check(cd && JSON.stringify(cd.data) === JSON.stringify(hourExpect(inRange(days).filter((e) => e.state !== 'Normal'))), 'range ' + pill + ': hour bars equal the count of rows inside the window (' + (cd && cd.data.reduce((a, b) => a + b, 0)) + ' rows)');
    }
    await L(S, '#ba-subtab-body button:has-text("Date Timeline")').click(); await sleep(300);
    cd = await chartData(S, 'timeline');
    const dayExp = byKey(dated.filter((e) => e.state !== 'Normal'), (e) => dayKey(e.ms));
    check(cd && sameMap(asMap(cd), dayExp) && JSON.stringify(cd.labels) === JSON.stringify(cd.labels.slice().sort()), 'date mode: one bar per day equals the count per day, days in order (' + (cd && cd.labels.length) + ' days)');
    await L(S, '#ba-subtab-body input[type=checkbox]').first().check(); await sleep(300);
    cd = await chartData(S, 'timeline');
    check(cd && sameMap(asMap(cd), byKey(dated, (e) => dayKey(e.ms))), 'date mode with Return-to-Normal on counts every dated row');
    await L(S, '#ba-subtab-body input[type=checkbox]').first().uncheck(); await sleep(300);
    await L(S, '#ba-subtab-body button.perf-year-pill:text-is("7d")').click(); await sleep(300);
    cd = await chartData(S, 'timeline');
    check(cd && sameMap(asMap(cd), byKey(inRange(7).filter((e) => e.state !== 'Normal'), (e) => dayKey(e.ms))), 'date mode, range 7d equals the count per day inside the window');
    const lastIdx = cd.labels.length - 1;
    await barClick(S, 'timeline', lastIdx);
    dl = await inlineDrill(S);
    check(dl && /Date/.test(dl.banner) && dl.banner.includes(cd.labels[lastIdx]), 'clicking the last day bar opens the log for that Date (' + (dl && dl.banner) + ')');
    check(dl && dl.n === cd.data[lastIdx], 'the log under the chart lists as many records as the bar (log ' + (dl && dl.n) + ' vs bar ' + cd.data[lastIdx] + ')');
    await L(S, '#ba-subtab-body button.perf-year-pill:text-is("All")').click(); await sleep(300);
    check((await inlineDrill(S)) === null, 'changing the range removes the log under the chart');
    r = await actDump(S, async () => { await L(S, '#ba-subtab-body button:has-text("Hour of Day")').click(); await sleep(300); });
    check(r.writes.length === 0 && r.changed.length === 0, 'Timeline controls write nothing');

    // ================= ROW 11: the filtered CSV download (check 6 OUTPUTS) =================
    console.log('[row 11] CSV download');
    await tab(S, 'log');
    await selectFilter(S, 'ba-flt-building', 'Synth Annex');
    await selectFilter(S, 'ba-flt-ackd', 'Acknowledged');
    const sel = EXPECT.filter((e) => e.building === 'Synth Annex' && e.acknowledged);
    const dlf = await download(S, '#ba-subtab-body button:has-text("CSV")');
    check(dlf.name === 'bas-alarms-filtered.csv', 'file name is bas-alarms-filtered.csv (' + dlf.name + ')');
    const rowsCsv = parseCsv(dlf.text);
    check(JSON.stringify(rowsCsv[0]) === JSON.stringify(['S No', 'Date', 'Acknowledged', 'AcknowledgedAt', 'AcknowledgedBy', 'Category', 'Location', 'Building', 'Source', 'State', 'Duration', 'Description', 'Comment']), 'CSV header has the 13 columns');
    check(rowsCsv.length - 1 === sel.length, 'CSV has one line per filtered row (' + (rowsCsv.length - 1) + ' vs ' + sel.length + ')');
    bad = [];
    sel.forEach((e, i) => {
      const row = rowsCsv[i + 1] || [];
      const want = [String(e.sNo), null, 'true', null, e.ackBy, e.category, e.location, e.building, e.source, e.state, e.duration, e.description, e.comment];
      want.forEach((w, k) => { if (w !== null && row[k] !== w) bad.push('line ' + (i + 1) + ' col ' + k + ': ' + JSON.stringify(row[k]) + ' vs ' + JSON.stringify(w)); });
      if (Math.abs(new Date(row[1]).getTime() - e.ms) > 1000) bad.push('line ' + (i + 1) + ' date ' + row[1]);
      if (Math.abs(new Date(row[3]).getTime() - (e.ms + 15 * 60000)) > 1000) bad.push('line ' + (i + 1) + ' acknowledgedAt ' + row[3]);
    });
    check(bad.length === 0, 'every CSV cell equals the generating data, including the quoted commas, quotes and line breaks (' + bad.length + ' differences' + (bad.length ? ': ' + bad.slice(0, 3).join(' | ') : '') + ')');
    await selectFilter(S, 'ba-flt-building', '');
    await selectFilter(S, 'ba-flt-ackd', '');
    const all = parseCsv((await download(S, '#ba-subtab-body button:has-text("CSV")')).text);
    check(all.length - 1 === NREC, 'with no filter the CSV has every record (' + (all.length - 1) + ' vs ' + NREC + ')');
    const badRow = all.find((row) => row[11] === 'bad date row');
    check(badRow && badRow[1] === '', 'the row with an unreadable date has an empty Date cell in the CSV');
    const md = all.find((row) => row[11] && row[11].startsWith('<img'));
    check(md && md[11] === EXPECT[7].description, 'the description with markup, comma, quotes and a line break is one intact cell in the CSV');

    // ================= ROW 12: column drag =================
    console.log('[row 12] column resize');
    for (let i = 0; i < 3; i++) { await L(S, '#ptab-bas-alarms .ba-stab[data-tab="bytype"]').click(); await sleep(150); await tab(S, 'log'); } // more renders of the log
    r = await actDump(S, async () => {
      const box = await P(S).evaluate(() => { const h = document.querySelector('#ba-log-table .col-resize-handle[data-col="1"]'); const b = h.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
      await P(S).mouse.move(box.x, box.y); await P(S).mouse.down(); await P(S).mouse.move(box.x + 40, box.y, { steps: 4 }); await P(S).mouse.up();
    });
    const colw = r.writes.filter((w) => bare(w.k) === COLW_KEY);
    const others = r.writes.filter((w) => bare(w.k) !== COLW_KEY);
    check(others.length === 0 && r.changed.every((x) => bare(x.key) === COLW_KEY), 'a column drag changes only ' + COLW_KEY + ' (' + short(r) + ')');
    const storedW = c.pick(r.after, COLW_KEY);
    const liveW = await P(S).evaluate(() => [...document.querySelectorAll('#ba-log-table colgroup col')].map((x) => parseInt(x.style.width, 10)));
    check(JSON.stringify(storedW) === JSON.stringify(liveW), 'the saved widths equal the widths on screen (' + JSON.stringify(storedW) + ' vs ' + JSON.stringify(liveW) + ')');
    check(colw.length === 1, 'one drag writes the widths once (writes: ' + colw.length + ')');

    // ================= ROW 13: reload =================
    console.log('[row 13] reload');
    await S.reload();
    await c.enter(S);
    await openProject(S, PID); await gotoSection(S, 'bas-alarms');
    ls = await logState(S);
    check(ls.count === NREC + ' of ' + NREC + ' records', 'after a reload the log shows the same count (' + ls.count + ')');
    dates = await toLocalList(S, byTsDesc.slice(0, 3).map((e) => e.ms));
    check(ls.rows[0][0] === dates[0] && ls.rows[2][0] === dates[2], 'after a reload the newest rows are the same');
    check(await P(S).evaluate((n) => new RegExp('Imported ' + n + ' rows').test(document.getElementById('ptab-bas-alarms').innerText), NREC), 'the header line says Imported ' + NREC + ' rows');

    // ================= ROW 14: re-import (idempotent) and replace with a smaller file (UNDO SCOPE) =================
    console.log('[row 14] re-import same file, replace with a smaller file');
    r = await actDump(S, async () => {
      await L(S, '#ptab-bas-alarms button:has-text("Re-import")').click(); await P(S).waitForSelector('#ba-modal');
      await fileInto(S, 'synth-alarms.csv', CSV); await P(S).click('#ba-import-btn'); await sleep(1900);
    }, 600);
    check(JSON.stringify(keysOf(r)) === JSON.stringify([ALARMS_KEY(PID)]), 're-import of the same file changes only ' + ALARMS_KEY(PID));
    const pa = r.changed[0] ? r.changed[0].paths : [];
    check(pa.length === 1 && /importedAt$/.test(pa[0]), 'the only difference is the import time (' + pa.slice(0, 3).join('; ') + ')');
    r = await actDump(S, async () => {
      await L(S, '#ptab-bas-alarms button:has-text("Re-import")').click(); await P(S).waitForSelector('#ba-modal');
      await fileInto(S, 'synth-small.csv', SMALL_CSV); await P(S).click('#ba-import-btn'); await sleep(1900);
    }, 600);
    check(JSON.stringify(keysOf(r)) === JSON.stringify([ALARMS_KEY(PID)]), 'importing a smaller file changes only ' + ALARMS_KEY(PID));
    const small = c.pick(r.after, ALARMS_KEY(PID));
    check(small.rows.length === SMALL.length && small.fileName === 'synth-small.csv', 'the old rows are replaced, not added to (' + small.rows.length + ' rows)');
    ls = await logState(S);
    check(ls.count === SMALL.length + ' of ' + SMALL.length + ' records', 'the screen shows the smaller file (' + ls.count + ')');
    check(JSON.stringify(c.pick(r.after, 'en_projects')) === JSON.stringify(c.pick(r.before, 'en_projects')) && !c.pick(r.after, ALARMS_KEY(PID_B)), 'the other project and en_projects are unchanged');
    r = await actDump(S, async () => {
      await L(S, '#ptab-bas-alarms button:has-text("Re-import")').click(); await P(S).waitForSelector('#ba-modal');
      await fileInto(S, 'wrong.csv', alarmCsv(SMALL.slice(0, 2), { header: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'] }));
      const msg = await P(S).evaluate(() => document.getElementById('ba-progress-msg').textContent);
      check(/format warnings/.test(msg), 'a file with other column names shows the format warnings (' + msg + ')');
      await P(S).click('#ba-modal button:has-text("Cancel")');
    });
    check(r.writes.length === 0 && r.changed.length === 0, 'a wrong file writes nothing after Cancel');
    check(S.errors.length === 0 && S.pageErrors.length === 0, 'no console or page error in the whole run (' + [...S.loadErrors, ...S.errors, ...S.pageErrors].slice(0, 2).join(' | ') + ')');
    console.log('[alarms] requests to other hosts aborted: ' + S.blockedRequests.length);
  } finally { await S.close(); }
}

(async () => {
  const srv = await lib.startServer(REPO);
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    await main(srv);
  } catch (e) {
    st.failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally { srv.close(); }
  console.log('[S10 alarms] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
