// tools/test-trend-graphs-page-2026-12-17.js - the "Trend Graphs" sidebar page (backlog 48f4d040): the same graph as the project's
// BAS Trends > Trend Graph tab, with the trend data of EVERY project of this browser. Real headless Chromium, the real site files.
// The input is MADE AT RUN TIME (two small generated PulseForge-format CSV files with a made-up unit AHU-1 in each project),
// written to a temp folder and deleted at the end. No data file is committed.
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-trend-graphs-page-2026-12-17.js
'use strict';
const fs = require('fs');
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, sleep, PID, PID_B, BAS_KEY } = c;
const TMP = require('./tmp-root.js');
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = c.makeChecker();
const P = (S) => S.page;
const SHOT_DIR = process.env.TG_SHOT_DIR || '';
const SHOT_SUFFIX = process.env.TG_SHOT_SUFFIX || '';

const START = Date.UTC(2026, 10, 20, 12, 0); // 2026-11-20 06:00 CST
const STEP = 60 * 60000;
const ROWS = 240;
const SEP = '_—_';
// file text for one unit: columns = [name, formula(i)]
function genCsv(unit, cols, offsetHours) {
  const lines = [['timestamp_utc', 'timestamp_local', 'epoch_ms'].concat(cols.map((k) => unit + SEP + k[0])).join(',')];
  let first = 0;
  let last = 0;
  for (let i = 0; i < ROWS; i++) {
    const t = START + (i + offsetHours) * STEP;
    if (i === 0) first = t;
    last = t;
    const iso = new Date(t).toISOString();
    lines.push([iso, iso.slice(0, 19).replace('T', ' '), t].concat(cols.map((k) => String(Math.round(k[1](i) * 100) / 100))).join(','));
  }
  return { text: lines.join('\n') + '\n', first, last, points: cols.length, values: cols.length * ROWS };
}
const mdy = (ms) => new Date(ms).toLocaleDateString('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' });

async function importFromMainPage(S, file, projId, label) {
  await P(S).evaluate(() => btOpenImportModal(true));
  await P(S).waitForSelector('#bt-modal');
  const visible = await P(S).evaluate(() => { const e = document.getElementById('bt-proj-sel'); return !!e.offsetParent && e.value === ''; });
  check(visible, label + ': the import window shows the project picker, nothing pre-selected');
  await P(S).selectOption('#bt-proj-sel', String(projId));
  await sleep(200);
  await P(S).setInputFiles('#bt-file-input', file);
  await P(S).waitForSelector('#bt-col-tbody tr', { timeout: 30000 });
  const bldgOpts = await P(S).evaluate(() => [...document.getElementById('bt-bldg-sel').options].filter((o) => o.value).map((o) => o.value));
  if (!(await P(S).evaluate(() => document.getElementById('bt-bldg-sel').value))) {
    check(bldgOpts.length > 0, label + ': the project has a building to pick (' + bldgOpts.join(',') + ')');
    await P(S).selectOption('#bt-bldg-sel', bldgOpts[0]);
  }
  await sleep(200);
  check(!(await P(S).evaluate(() => document.getElementById('bt-import-btn').disabled)), label + ': Import is enabled after project, file and building');
  await P(S).click('#bt-import-btn');
  await P(S).waitForSelector('#bt-import-result div', { timeout: 30000 });
  await P(S).click('#bt-modal .modal-ftr button:has-text("Done")');
  await sleep(500);
}

async function main(srv) {
  const a = genCsv('AHU-1', [['Supply_Air_Temperature', (i) => 55 + 5 * Math.sin(i / 10)], ['Fan_Status', (i) => (Math.floor(i / 24) % 2 === 0 ? 1 : 0)]], 0);
  const b = genCsv('AHU-1', [['Supply_Air_Temperature', (i) => 60 + 4 * Math.cos(i / 9)], ['Return_Air_Temperature', (i) => 72 + 2 * Math.sin(i / 20)]], 24);
  const dir = TMP.mkTmpDir('trend-graphs-page-');
  const fileA = path.join(dir, '2026-12-17-generated-a.csv');
  const fileB = path.join(dir, '2026-12-17-generated-b.csv');
  fs.writeFileSync(fileA, a.text);
  fs.writeFileSync(fileB, b.text);
  const S = await lib.openApp('trend-graphs-page', REPO, srv.base);
  try {
    P(S).setDefaultTimeout(15000);
    await S.restore(seed.buildBackup());
    await c.enter(S);
    const cdp = await S.ctx.newCDPSession(P(S));
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Chicago' });
    await P(S).setViewportSize({ width: 1920, height: 1080 });

    // ================= SIDEBAR ITEM =================
    console.log('[sidebar]');
    const sb = await P(S).evaluate(() => {
      const el = document.querySelector('[data-sidebar-id="trendgraphs"]');
      const prev = el && el.previousElementSibling;
      return { has: !!el, text: el ? el.innerText.trim() : '', prev: prev ? prev.getAttribute('data-sidebar-id') : '', icon: el ? el.getAttribute('data-sb-icon') : '' };
    });
    check(sb.has && sb.text === 'Trend Graphs', 'the sidebar has a "Trend Graphs" item (' + sb.text + ')');
    check(sb.prev === 'webctrl', 'it sits right after WebCTRL (previous item: ' + sb.prev + ')');
    check(await P(S).evaluate(() => document.querySelectorAll('.sidebar [data-sb-icon="chart"] svg').length >= 2), 'the item has its icon (the sidebar draws an svg for it)');
    const saved = await P(S).evaluate(() => {
      const box = document.getElementById('sidebarSortable');
      const ids = () => [...box.querySelectorAll('[data-sidebar-id]')].map((x) => x.getAttribute('data-sidebar-id'));
      const before = ids();
      // a user order saved before this item existed (reversed, without trendgraphs)
      localStorage.setItem('ch_sidebarOrder', JSON.stringify(before.filter((id) => id !== 'trendgraphs').reverse()));
      _applySidebarOrder();
      const after = ids();
      localStorage.setItem('ch_sidebarOrder', JSON.stringify(before));
      _applySidebarOrder();
      localStorage.removeItem('ch_sidebarOrder');
      return { prev: after[after.indexOf('trendgraphs') - 1], first: after[0], restored: ids().join() === before.join() };
    });
    check(saved.prev === 'webctrl' && saved.first !== 'trendgraphs', 'with a sidebar order saved before the item existed, it still follows WebCTRL (previous: ' + saved.prev + ', first: ' + saved.first + ')');
    check(saved.restored, 'the default order is back after the check');
    await P(S).click('[data-sidebar-id="trendgraphs"]');
    await sleep(400);
    const open = await P(S).evaluate(() => ({ active: document.getElementById('view-trendgraphs').classList.contains('active'), btn: document.querySelector('[data-sidebar-id="trendgraphs"]').classList.contains('active'), home: document.getElementById('view-home').classList.contains('active') }));
    check(open.active && open.btn && !open.home, 'a click opens the Trend Graphs page and marks the item');

    // ================= EMPTY STATE =================
    console.log('[empty]');
    const emptyTxt = await P(S).evaluate(() => document.getElementById('trendgraphs-host').innerText.replace(/\s+/g, ' ').trim());
    check(emptyTxt === 'No trend data yet. Import a PulseForge trend CSV. Import Trend Data', 'empty state: "' + emptyTxt + '"');

    // ================= IMPORT FROM THE MAIN PAGE =================
    console.log('[import]');
    await P(S).click('#tg-import-empty');
    await P(S).waitForSelector('#bt-modal');
    await P(S).evaluate(() => btCloseImportModal());
    await importFromMainPage(S, fileA, PID, 'project A');
    await P(S).waitForSelector('#tg-charts canvas.tg-cv', { timeout: 20000 });
    let state = await P(S).evaluate(() => btGraphState());
    check(state.points.length === 2 && state.scope.projId === null, 'after the import the page shows the new data: ' + state.summary);
    check(state.summary === 'Data: 2 points in 1 facility, 1 project, ' + mdy(a.first) + ' - ' + mdy(a.last), 'summary line: "' + state.summary + '"');
    await importFromMainPage(S, fileB, PID_B, 'project B');
    await P(S).waitForSelector('#tg-charts canvas.tg-cv');
    state = await P(S).evaluate(() => btGraphState());
    const expSum = 'Data: 4 points in 2 facilities, 2 projects, ' + mdy(a.first) + ' - ' + mdy(b.last);
    check(state.summary === expSum, 'summary line with two projects: "' + state.summary + '"');
    check(new Set(state.points.map((p) => p.key)).size === 4, 'the 4 point keys are unique, although both projects have a unit AHU-1 with a "Supply Air Temperature"');
    check(state.points.every((p) => p.key.indexOf('trendgraph|' + p.projId + '|' + p.bldgId + '|') === 0), 'each key holds the project and the building');
    const names = await P(S).evaluate(() => { const l = sget('en_projects', []); const o = {}; l.forEach((p) => (o[p.id] = p.name || String(p.id))); return o; });

    // ================= SELECT: Project > Building > Unit =================
    console.log('[select]');
    await P(S).click('#tg-select');
    const grp = await P(S).evaluate(() => [...document.querySelectorAll('#tg-list .tg-grp')].map((g) => ({ t: g.innerText.replace(/\s+/g, ' ').trim(), pad: parseFloat(g.style.paddingLeft) })));
    check(grp.length === 6, 'the list has 2 projects, 2 buildings and 2 units as groups (' + grp.length + ')');
    check(grp.every((g) => /\d+ points?, \d\d\/\d\d\/\d{4} - \d\d\/\d\d\/\d{4}$/.test(g.t)), 'every group shows its point count and first - last date: ' + grp.map((g) => g.t).join(' || '));
    check(grp[0].pad < grp[1].pad && grp[1].pad < grp[2].pad && grp[3].pad === grp[0].pad, 'project, building and unit groups are indented one level each (' + grp.map((g) => g.pad).join(',') + ')');
    check(grp[0].t.indexOf(names[PID]) === 0 && grp[3].t.indexOf(names[PID_B]) === 0, 'the project groups carry the project names: ' + grp[0].t.slice(0, 40) + ' | ' + grp[3].t.slice(0, 40));
    const rows = await P(S).evaluate(() => [...document.querySelectorAll('#tg-list .tg-row')].map((r) => r.innerText.replace(/\s+/g, ' ').trim()));
    check(rows.length === 4 && rows.every((r) => /\d\d\/\d\d\/\d{4} - \d\d\/\d\d\/\d{4}, 240 values$/.test(r)), 'each point row shows its range and its value count: ' + rows.join(' || '));
    await P(S).fill('#tg-search', names[PID_B].split(' ').pop());
    const filtered = await P(S).evaluate(() => document.querySelectorAll('#tg-list .tg-row').length);
    check(filtered === 2, 'the search finds by project name (' + filtered + ' rows)');
    await P(S).fill('#tg-search', '');
    await P(S).keyboard.press('Escape');

    // ================= LINES OF TWO PROJECTS IN ONE PANE =================
    console.log('[panes]');
    await P(S).evaluate(() => { _btG.selected = {}; _btG.points.forEach((p) => (_btG.selected[p.key] = true)); btGraphResetWindow(); btGraphBuildCharts(); });
    state = await P(S).evaluate(() => btGraphState());
    const tempPane = state.panes.find((p) => p.series.length >= 2 && p.mixed);
    check(!!tempPane && new Set(tempPane.series.map((x) => x.key.split('|')[1])).size === 2, 'lines of two projects share one temperature pane, marked mixed (' + (tempPane ? tempPane.series.length : 0) + ' lines)');
    const legend = await P(S).evaluate(() => [...document.querySelectorAll('.tg-legend')].map((l) => l.innerText.replace(/\s+/g, ' ').trim()));
    const wantA = names[PID] + ' / ';
    check(legend.some((l) => l.indexOf(wantA) >= 0 && l.indexOf(' / AHU-1 Supply Air Temperature') >= 0 && l.indexOf(names[PID_B] + ' / ') >= 0), 'the legend shows "Project / Building / Unit Point": ' + legend.join(' || ').slice(0, 220));
    check(state.panes.every((p) => new Set(p.series.map((x) => x.color)).size === p.series.length && (p.kind === 'onoff' || p.series.length <= 3)), 'max 3 lines a pane, no colour twice in a pane');
    const colorOf = (s2, key) => { for (const p of s2.panes) for (const x of p.series) if (x.key === key) return x.color; return null; };
    const keyA = state.points.find((p) => p.projId === PID && /Supply/.test(p.name)).key;
    const colBefore = colorOf(state, keyA);
    await P(S).evaluate((k) => { delete _btG.selected[k.other]; btGraphBuildCharts(); }, { other: state.points.find((p) => p.projId === PID_B && /Return/.test(p.name)).key });
    state = await P(S).evaluate(() => btGraphState());
    check(colorOf(state, keyA) === colBefore, 'a line keeps its colour when another line is removed (' + colBefore + ')');
    await P(S).evaluate(() => { _btG.points.forEach((p) => (_btG.selected[p.key] = true)); btGraphBuildCharts(); });

    // ================= DRAW TIME, NO ERROR =================
    const draws = await P(S).evaluate(() => { const r = []; for (let i = 0; i < 5; i++) { btGraphDraw(false); r.push(btGraphState().lastDrawMs); } return r; });
    check(Math.max.apply(null, draws) < 200, 'draw time under 200 ms (' + draws.map((x) => x.toFixed(1)).join(', ') + ' ms)');

    // ================= SCREENSHOTS =================
    await sleep(SHOT_DIR ? 5000 : 0); // the import message goes away before a screenshot
    for (const [w, h] of [[1920, 1080], [1366, 768]]) {
      await P(S).setViewportSize({ width: w, height: h });
      await sleep(600);
      const ov = await P(S).evaluate(() => { const v = document.getElementById('view-trendgraphs'); return { doc: document.documentElement.scrollWidth > window.innerWidth + 1, view: v.scrollWidth > v.clientWidth + 1 }; });
      check(!ov.doc && !ov.view, w + ' px wide: no sideways scroll');
      if (SHOT_DIR) await P(S).screenshot({ path: path.join(SHOT_DIR, '2026-12-17-trend-graphs-page-' + w + SHOT_SUFFIX + '.png') });
    }
    await P(S).setViewportSize({ width: 1920, height: 1080 });

    // ================= THE PROJECT TAB STAYS ON ITS OWN PROJECT =================
    console.log('[project tab]');
    await c.openProject(S, PID);
    await c.gotoSection(S, 'bas-trends');
    await P(S).locator('#ptab-bas-trends .bt-stab[data-tab="graph"]').click();
    await P(S).waitForSelector('#bt-subtab-body #tg-charts canvas.tg-cv');
    state = await P(S).evaluate(() => btGraphState());
    check(state.scope.projId === PID && state.points.length === 2 && state.points.every((p) => p.projId === PID), 'the project tab shows only its own project (' + state.points.length + ' points)');
    check(/^Data: 2 points, /.test(state.summary) && state.summary.indexOf('project') < 0, 'its summary line is unchanged: "' + state.summary + '"');
    check(await P(S).evaluate(() => document.querySelectorAll('#tg-charts').length === 1 && !document.getElementById('tg-import')), 'one graph on the page, and the project tab has no import button of the main page');
    await P(S).click('[data-sidebar-id="trendgraphs"]');
    await P(S).waitForSelector('#trendgraphs-host #tg-charts canvas.tg-cv');
    state = await P(S).evaluate(() => btGraphState());
    check(state.points.length === 4 && state.scope.projId === null, 'back on the Trend Graphs page: all 4 points again');
    check(await P(S).evaluate(() => document.querySelectorAll('#tg-charts').length === 1), 'still one graph in the document (the other one was removed)');

    check(S.pageErrors.length === 0 && S.errors.length === 0, 'no console or page error in the whole run (' + S.pageErrors.concat(S.errors).slice(0, 3).join(' | ') + ')');
  } finally {
    await S.close();
    TMP.rmTmp(dir);
  }
}

(async () => {
  const srv = await lib.startServer(REPO);
  try {
    await main(srv);
  } catch (e) {
    st.failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally {
    srv.close();
  }
  console.log('[trend graphs page] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
