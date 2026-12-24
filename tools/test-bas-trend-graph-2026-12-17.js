// tools/test-bas-trend-graph-2026-12-17.js - the BAS Trends "Trend Graph" tab (backlog 8892eba5), real headless Chromium, the real site files.
// The input is MADE AT RUN TIME by genCsv() below (a few seeded formulas; made-up units RTU-1, AHU-2, ERV-1). No data file is committed.
// It is written to a temp file, picked in the import modal like a user, and deleted at the end.
// Design of the data (known BEFORE the page reads it): 6-minute rows from 2025-06-22 01:26 to 2026-11-30 21:50 local (America/Chicago, set by
// the browser time-zone override); AHU-2 duct static pressure starts 2025-07-17; AHU-2 mixed air and ERV-1 damper end 2026-10-26.
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-bas-trend-graph-2026-12-17.js
'use strict';
const fs = require('fs');
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, sleep, PID, BAS_KEY } = c;
const TMP = require('./tmp-root.js');
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = c.makeChecker();
const P = (S) => S.page;
const BLDG = 'bSynA';
// a point key holds the project, the building, the unit and the point name (unique across projects)
const PKEY = (tag, name) => 'trendgraph|' + PID + '|' + BLDG + '|' + tag + '|' + name;
const SHOT_DIR = process.env.TG_SHOT_DIR || '';

// ---- the generator (seeded formulas, no stored values) ----
const START = Date.UTC(2025, 5, 22, 7, 26); // 2025-06-22 01:26 CDT
const END = Date.UTC(2026, 11, 1, 3, 50); // 2026-11-30 21:50 CST
const STEP = 6 * 60000;
const D_STATIC_START = Date.UTC(2025, 6, 17, 5, 0); // 2025-07-17 00:00 CDT
const D_END = Date.UTC(2026, 9, 27, 4, 0); // 2026-10-26 23:00 CDT
const SEP = '_\u2014_';
const COLS = [
  ['RTU-1', 'Supply_Air_Temperature_Trend_(sat', 'dense', (i) => 55 + 8 * Math.sin(i / 240) + 2 * Math.sin(i / 7)],
  ['RTU-1', 'Return_Air_Temperature', 'dense', (i) => 72 + 3 * Math.sin(i / 300)],
  ['RTU-1', 'Cooling_Control_Loop', 'dense', (i) => Math.max(0, 50 + 50 * Math.sin(i / 500))],
  ['RTU-1', 'Supply_Static_Pressure', 'dense', (i) => 1.2 + 0.2 * Math.sin(i / 90)],
  ['RTU-1', 'Fan_Status', 'change', (i) => (Math.floor(i / 120) % 2 === 0 ? 1 : 0)],
  ['RTU-1', 'Cooling_Setpoint', 'sparse', () => 74],
  ['AHU-2', 'Mixed_Air_Temperature', 'dense-end', (i) => 62 + 5 * Math.sin(i / 400)],
  ['AHU-2', 'Duct_Static_Pressure', 'dense-start', (i) => 0.9 + 0.1 * Math.sin(i / 55)],
  ['ERV-1', 'OA_Damper_Command_Trend', 'change-end', (i) => (Math.floor(i / 200) % 2 === 0 ? 1 : 0)],
];
function genCsv() {
  const lines = [['timestamp_utc', 'timestamp_local', 'epoch_ms'].concat(COLS.map((k) => k[0] + SEP + k[1])).join(',')];
  const prev = COLS.map(() => null);
  const counts = COLS.map(() => 0);
  const firsts = COLS.map(() => null);
  const lasts = COLS.map(() => null);
  let rows = 0;
  for (let i = 0, t = START; t <= END; i++, t += STEP) {
    const cells = COLS.map((k, j) => {
      const kind = k[2];
      let v = null;
      if (kind === 'dense') v = k[3](i);
      else if (kind === 'dense-end') v = t <= D_END ? k[3](i) : null;
      else if (kind === 'dense-start') v = t >= D_STATIC_START ? k[3](i) : null;
      else if (kind === 'sparse') v = i % 40 === 0 ? k[3](i) : null;
      else if (kind === 'change' || kind === 'change-end') {
        if (kind === 'change-end' && t > D_END) v = null;
        else {
          const x = k[3](i);
          v = x !== prev[j] ? x : null;
          if (v !== null) prev[j] = x;
        }
      }
      if (v === null) return '';
      counts[j]++;
      if (firsts[j] === null) firsts[j] = t;
      lasts[j] = t;
      return String(Math.round(v * 1000) / 1000);
    });
    const iso = new Date(t).toISOString();
    lines.push([iso, iso.slice(0, 19).replace('T', ' '), t].concat(cells).join(','));
    rows++;
  }
  return { text: lines.join('\n') + '\n', counts, firsts, lasts, rows };
}
const mdy = (ms) => new Date(ms).toLocaleDateString('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' });

async function state(S) {
  return P(S).evaluate(() => btGraphState());
}
async function tgShot(S, name) {
  if (!SHOT_DIR) return;
  await P(S).screenshot({ path: path.join(SHOT_DIR, name) });
}
async function plotBox(S) {
  return P(S).evaluate(() => {
    const cv = document.querySelector('#tg-charts canvas.tg-cv');
    const r = cv.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
}

async function main(srv) {
  const gen = genCsv();
  const dir = TMP.mkTmpDir('trend-graph-');
  const file = path.join(dir, '2026-12-17-generated-trend.csv');
  fs.writeFileSync(file, gen.text);
  console.log('generated ' + gen.rows.toLocaleString() + ' rows, ' + Math.round(gen.text.length / 1024) + ' KB (temp file, deleted at the end)');
  const S = await lib.openApp('trend-graph', REPO, srv.base);
  try {
    P(S).setDefaultTimeout(15000);
    await S.restore(seed.buildBackup());
    await c.enter(S);
    const cdp = await S.ctx.newCDPSession(P(S));
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Chicago' });
    await P(S).setViewportSize({ width: 1920, height: 1080 });
    await c.openProject(S, PID);
    await c.gotoSection(S, 'bas-trends');

    // ================= IMPORT =================
    console.log('[import]');
    await P(S).locator('#ptab-bas-trends button:has-text("Import Trend Data")').filter({ visible: true }).click();
    await P(S).waitForSelector('#bt-modal');
    const tPick = Date.now();
    await P(S).setInputFiles('#bt-file-input', file);
    await P(S).waitForSelector('#bt-col-tbody tr', { timeout: 60000 });
    const parseMs = Date.now() - tPick;
    const rowsTxt = await P(S).evaluate(() => [...document.querySelectorAll('#bt-col-tbody tr')].map((tr) => tr.innerText.replace(/\s+/g, ' ').trim()));
    check(rowsTxt.length === COLS.length, 'the preview lists every point of the file: ' + rowsTxt.length + ' of ' + COLS.length + ' (file read + parse ' + parseMs + ' ms)');
    check(rowsTxt.some((r) => r.indexOf('AHU-2 / Duct Static Pressure') >= 0 && r.indexOf(mdy(D_STATIC_START)) >= 0), 'the preview shows the first date of a point that starts late (' + mdy(D_STATIC_START) + ')');
    await P(S).selectOption('#bt-bldg-sel', BLDG);
    await sleep(200);
    check(!(await P(S).evaluate(() => document.getElementById('bt-import-btn').disabled)), 'Import is enabled with no equipment tag typed (the units come from the file)');
    const tImport = Date.now();
    await P(S).click('#bt-import-btn');
    await P(S).waitForSelector('#bt-import-result div', { timeout: 60000 });
    const importMs = Date.now() - tImport;
    const resTxt = await P(S).evaluate(() => document.getElementById('bt-import-result').innerText);
    check(/3 units, 9 points/.test(resTxt.replace(/\s+/g, ' ')), 'import result says 3 units, 9 points: "' + resTxt.replace(/\s+/g, ' ').slice(0, 90) + '" (' + importMs + ' ms)');
    const meta = await P(S).evaluate((a) => {
      const b = DB.get(a.key).buildings[a.bldg];
      const out = {};
      Object.keys(b.equipment).forEach((t) => (out[t] = b.equipment[t].graph ? b.equipment[t].graph.points : null));
      return out;
    }, { key: BAS_KEY(PID), bldg: BLDG });
    check(Object.keys(meta).sort().join() === 'AHU-2,ERV-1,RTU-1', 'three equipment entries: ' + Object.keys(meta).join(','));
    let ok = true;
    const flat = [].concat(meta['RTU-1'], meta['AHU-2'], meta['ERV-1']);
    COLS.forEach((k, j) => {
      const m = flat[j];
      if (!m || m.n !== gen.counts[j] || m.first !== gen.firsts[j] || m.last !== gen.lasts[j]) {
        ok = false;
        console.log('   mismatch ' + k[0] + ' ' + k[1] + ' ' + JSON.stringify(m) + ' want n=' + gen.counts[j]);
      }
    });
    check(ok, 'every point: sample count, first and last time equal the generator (epoch_ms is the time; blank cells are not samples)');
    check(meta['RTU-1'][0].first === START, 'first sample = the epoch_ms of the first row (' + new Date(START).toISOString() + '), not a local-time reading of the Z text');
    await P(S).click('#bt-modal .modal-ftr button:has-text("Done")');
    await sleep(700);

    // ================= OPEN THE TAB =================
    console.log('[tab]');
    const hasTab = await P(S).evaluate(() => !![...document.querySelectorAll('#ptab-bas-trends .bt-stab')].find((b) => b.dataset.tab === 'graph'));
    check(hasTab, 'the Trend Graph subtab exists');
    await P(S).waitForSelector('#tg-charts canvas.tg-cv', { timeout: 30000 });
    await sleep(500);
    let s = await state(S);
    console.log('   load (read from IndexedDB + first draw): ' + s.loadMs + ' ms; first draw ' + Math.round(s.lastDrawMs) + ' ms');
    const now = Date.now();
    check(s.t1 === END, 'the opening view ends at the last sample (' + new Date(s.t1).toISOString() + '), not today');
    check(Math.abs(s.t1 - s.t0 - 7 * 86400000) < 1000, 'the opening view is the last 7 days of the data');
    check(Math.abs(s.t1 - now) > 86400000, 'today (' + new Date(now).toISOString().slice(0, 10) + ') is not used for the view');
    check(/11\/30\/2026/.test(s.rangeText) , 'date text: ' + s.rangeText);
    const sumTxt = await P(S).evaluate(() => document.getElementById('tg-sum').innerText);
    check(sumTxt === 'Data: 9 points, ' + mdy(START) + ' - ' + mdy(END), 'data summary line: "' + sumTxt + '"');

    // toolbar: one row, left to right
    const bar = await P(S).evaluate(() => {
      const ids = ['tg-select', 'tg-prev', 'tg-range', 'tg-next', 'tg-period', 'tg-preset', 'tg-zin', 'tg-zout', 'tg-reset'];
      return ids.map((id) => { const r = document.getElementById(id).getBoundingClientRect(); return { id, l: r.left, r: r.right, t: r.top, b: r.bottom }; });
    });
    let rowOk = true;
    for (let i = 1; i < bar.length; i++) if (bar[i].l < bar[i - 1].r - 0.5 || Math.abs(bar[i].t - bar[0].t) > 14) rowOk = false;
    check(rowOk, 'toolbar is one row, left to right: ' + bar.map((b) => b.id.replace('tg-', '')).join(' | ') + ' (no overlap)');
    const barTop = bar[0].b;
    const chartTop = await P(S).evaluate(() => document.getElementById('tg-charts').getBoundingClientRect().top);
    check(chartTop > barTop, 'the charts sit below the toolbar');
    const legendAbove = await P(S).evaluate(() => { const l = document.querySelector('.tg-legend').getBoundingClientRect(); const c = document.querySelector('.tg-cv').getBoundingClientRect(); return l.bottom <= c.top + 1; });
    check(legendAbove, 'the legend row is above the plot');

    // ================= SELECT DROPDOWN =================
    console.log('[select]');
    check(!(await P(S).evaluate(() => document.getElementById('tg-panel').offsetParent)), 'Select panel is closed at the start');
    await P(S).click('#tg-select');
    check(!!(await P(S).evaluate(() => document.getElementById('tg-panel').offsetParent)), 'Select opens the panel');
    const listTxt = await P(S).evaluate(() => document.getElementById('tg-list').innerText);
    check(listTxt.indexOf(mdy(D_STATIC_START) + ' - ' + mdy(END)) >= 0, 'a point row shows its own range: ' + mdy(D_STATIC_START) + ' - ' + mdy(END));
    check(listTxt.indexOf('ERV-1') >= 0, 'ERV-1 group is listed');
    const dampRow = await P(S).evaluate(() => [...document.querySelectorAll('.tg-row')].find((r) => /OA Damper Command/.test(r.innerText)).innerText.replace(/\s+/g, ' '));
    check(dampRow.indexOf(mdy(START)) >= 0 && dampRow.indexOf(mdy(gen.lasts[8])) >= 0 && dampRow.indexOf(gen.counts[8].toLocaleString()) >= 0, 'the damper row shows its range and count: "' + dampRow + '"');
    const grp = await P(S).evaluate(() => [...document.querySelectorAll('.tg-grp')].map((g) => g.innerText.replace(/\s+/g, ' ')));
    check(grp.length === 3 && grp.every((g) => /\d\d\/\d\d\/\d{4} - \d\d\/\d\d\/\d{4}/.test(g)), 'each equipment group shows its overall range: ' + grp.join(' || '));
    await P(S).fill('#tg-search', 'static');
    const filtered = await P(S).evaluate(() => [...document.querySelectorAll('.tg-row')].length);
    check(filtered === 2, 'the search box filters the points (static: ' + filtered + ' rows)');
    await P(S).fill('#tg-search', '');
    // toggle series
    const before = (await state(S)).selected.length;
    await P(S).locator('.tg-row:has-text("OA Damper Command") input').click();
    s = await state(S);
    check(s.selected.length === before + 1 && s.panes.length === 1 && s.panes[0].series.filter((x) => x.lane).length === 2, 'a checkbox adds a point (' + before + ' -> ' + s.selected.length + ') as a second lane on the one chart');
    check(!!(await P(S).evaluate(() => document.getElementById('tg-panel').offsetParent)), 'the panel stays open while points are toggled');
    await P(S).mouse.click(900, 700);
    check(!(await P(S).evaluate(() => document.getElementById('tg-panel').offsetParent)), 'a click outside closes the panel');
    await P(S).click('#tg-select');
    await P(S).keyboard.press('Escape');
    check(!(await P(S).evaluate(() => document.getElementById('tg-panel').offsetParent)), 'Escape closes the panel');
    // choose the points of the later checks: all nine
    await P(S).click('#tg-select');
    for (const nm of ['Mixed Air Temperature', 'Duct Static Pressure']) await P(S).locator('.tg-row:has-text("' + nm + '") input').check();
    await P(S).locator('.tg-row:has-text("Cooling Setpoint") input').uncheck();
    await P(S).mouse.click(900, 700);
    s = await state(S);

    // ================= LINE STYLES =================
    console.log('[line styles]');
    const looks = (st) => st.panes.map((p) => p.series.map((x) => x.color));
    check(s.panes.length === 1 && s.panes[0].series.length === s.selected.length, 'one chart holds every selected point (no limit): ' + s.panes.length + ' chart, ' + s.panes[0].series.length + ' of ' + s.selected.length + ' points');
    check(s.panes.every((pn) => new Set(pn.series.map((x) => x.color + '|' + x.dash)).size === pn.series.length), 'no two lines on the chart have the same color and line style: ' + JSON.stringify(looks(s)));
    const pageText = await P(S).evaluate(() => document.getElementById('tg-charts').innerText);
    check(!/Other points|\d+ of \d+ points/i.test(pageText) && !(await P(S).evaluate(() => document.querySelector('#tg-charts .tg-title'))) && s.panes[0].label === '', 'no chart title, no "Other points", no "n of m points" text');
    const styleOf = (st, key) => { for (const p of st.panes) for (const x of p.series) if (x.key === key) return x.color; return null; };
    const keep = s.panes.find((p) => p.series.length > 1).series[1].key;
    const keepBefore = styleOf(s, keep);
    await P(S).click('#tg-select');
    await P(S).locator('.tg-row:has-text("Mixed Air Temperature") input').uncheck();
    await P(S).mouse.click(900, 700);
    check(styleOf(await state(S), keep) === keepBefore, 'a line keeps its color when another point is removed (' + keep + ': ' + keepBefore + ')');
    await P(S).click('#tg-select');
    await P(S).locator('.tg-row:has-text("Mixed Air Temperature") input').check();
    await P(S).mouse.click(900, 700);
    s = await state(S);

    // ================= PRESETS, STEP, GAPS =================
    console.log('[presets and gaps]');
    await P(S).selectOption('#tg-preset', 'all');
    s = await state(S);
    check(s.t0 === START && s.t1 === END, 'All of the data = first to last sample of the selected points');
    check(/06\/22\/2025 - 11\/30\/2026/.test(s.rangeText), 'range text "' + s.rangeText + '"');
    const xOf = (st2, t) => st2.plot.left + ((t - st2.v0) / (st2.v1 - st2.v0)) * st2.plot.width;
    const spanOf = (st2, key) => st2.panes.reduce((a, p) => a || p.series.find((x) => x.key === key), null);
    const mix = spanOf(s, PKEY('AHU-2', 'Mixed Air Temperature'));
    const dmp = spanOf(s, PKEY('ERV-1', 'OA Damper Command Trend'));
    const dst = spanOf(s, PKEY('AHU-2', 'Duct Static Pressure'));
    check(mix.xMax <= xOf(s, gen.lasts[6]) + 1.01, 'mixed air: the line ends at its last sample (x ' + mix.xMax.toFixed(1) + ' <= ' + xOf(s, gen.lasts[6]).toFixed(1) + ')');
    check(dmp.xMax <= xOf(s, gen.lasts[8]) + 1.01, 'damper: the line ends at its last sample, ' + mdy(gen.lasts[8]) + ' (x ' + dmp.xMax.toFixed(1) + ')');
    check(dst.xMin >= xOf(s, D_STATIC_START) - 1.01, 'duct static: no line before its first sample, 07/17/2025 (x ' + dst.xMin.toFixed(1) + ' >= ' + xOf(s, D_STATIC_START).toFixed(1) + ')');
    // pixels: nothing of the damper colour after its last sample
    const pix = await P(S).evaluate((a) => {
      const pane = 0; // the one chart: the damper is a lane on it
      const cv = document.querySelectorAll('#tg-charts canvas.tg-cv')[pane];
      const ctx = cv.getContext('2d');
      const dpr = window.devicePixelRatio || 1;
      const g = _btG.panes[pane].points.find((p) => p.key === a.key);
      const probe = document.createElement('span'); probe.style.color = g.color; document.body.appendChild(probe);
      const rgb = getComputedStyle(probe).color.match(/\d+/g).map(Number); probe.remove();
      const x0 = Math.ceil((a.x + 6) * dpr);
      const img = ctx.getImageData(x0, 0, cv.width - x0, cv.height).data;
      let hits = 0;
      for (let i = 0; i < img.length; i += 4) if (Math.abs(img[i] - rgb[0]) < 12 && Math.abs(img[i + 1] - rgb[1]) < 12 && Math.abs(img[i + 2] - rgb[2]) < 12) hits++;
      const x1 = Math.floor((a.x - 30) * dpr);
      const img2 = ctx.getImageData(Math.max(0, x1 - 400), 0, 400, cv.height).data;
      let before2 = 0;
      for (let i = 0; i < img2.length; i += 4) if (Math.abs(img2[i] - rgb[0]) < 12 && Math.abs(img2[i + 1] - rgb[1]) < 12 && Math.abs(img2[i + 2] - rgb[2]) < 12) before2++;
      return { hits, before: before2 };
    }, { key: PKEY('ERV-1', 'OA Damper Command Trend'), x: xOf(s, gen.lasts[8]) });
    check(pix.hits === 0 && pix.before > 0, 'pixels: no damper-coloured pixel after its last sample (' + pix.hits + '), some before it (' + pix.before + ')');
    // default window (last week) has no damper line at all
    await P(S).selectOption('#tg-preset', 'week');
    s = await state(S);
    check(!isFinite(spanOf(s, PKEY('ERV-1', 'OA Damper Command Trend')).xMax), // -Infinity = nothing was drawn
       'last week (ends 11/30): nothing is drawn for the damper that ended 10/26');
    check(s.t1 === END && Math.abs(s.t1 - s.t0 - 7 * 86400000) < 1000, 'Last week = 7 days ending at the last sample');
    await P(S).selectOption('#tg-preset', 'day');
    s = await state(S);
    check(s.t1 === END && Math.abs(s.t1 - s.t0 - 86400000) < 1000 && /\d\d:\d\d/.test(s.rangeText), 'Last day: 24 h, ends at the last sample; text "' + s.rangeText + '"');
    await P(S).selectOption('#tg-preset', 'month');
    s = await state(S);
    check(Math.abs(s.t1 - s.t0 - 30 * 86400000) < 1000, 'Last month = 30 days');
    await P(S).selectOption('#tg-preset', 'year');
    s = await state(S);
    check(Math.abs(s.t1 - s.t0 - 365 * 86400000) < 1000 && s.t1 === END, 'Last 12 months');
    // < >
    await P(S).selectOption('#tg-preset', 'week');
    check(await P(S).evaluate(() => document.getElementById('tg-next').disabled), '> is disabled at the last sample (cannot step past it)');
    const w0 = await state(S);
    await P(S).click('#tg-prev');
    s = await state(S);
    check(s.t1 === w0.t0 && s.t0 === w0.t0 - 7 * 86400000, '< steps back one window');
    await P(S).click('#tg-next');
    s = await state(S);
    check(s.t1 === END && s.t0 === w0.t0, '> steps forward and stops at the last sample');
    await P(S).selectOption('#tg-preset', 'all');
    await P(S).selectOption('#tg-preset', 'year');
    for (let i = 0; i < 3; i++) if (!(await P(S).evaluate(() => document.getElementById('tg-prev').disabled))) await P(S).click('#tg-prev');
    s = await state(S);
    check(s.t0 === START && await P(S).evaluate(() => document.getElementById('tg-prev').disabled), '< stops at the first sample (' + new Date(s.t0).toISOString() + ')');

    // ================= PERIOD =================
    console.log('[period]');
    await P(S).selectOption('#tg-preset', 'all');
    for (const [id, lbl] of [['hour', 'Hourly'], ['day', 'Daily'], ['week', 'Weekly'], ['raw', 'Raw']]) {
      const t1 = Date.now();
      await P(S).selectOption('#tg-period', id);
      s = await state(S);
      check(s.period === id && s.panes.every((p) => p.series.every((x) => isFinite(x.xMax))), lbl + ' period draws every line of the chart ('+ (Date.now() - t1) + ' ms)');
      if (id === 'week') {
        const ax = s.v1 - s.v0;
        check(Math.abs(ax - 168 * 3600000) < 3700000 && /Average week/.test(s.rangeText), 'Weekly Avg is one week on the time axis: ' + s.rangeText);
      }
    }
    // ================= DRAG PAN =================
    console.log('[pan]');
    await P(S).selectOption('#tg-preset', 'month');
    await P(S).click('#tg-prev');
    const pb = await plotBox(S);
    const s0 = await state(S);
    const cx = pb.x + 500;
    const cy = pb.y + pb.h / 2;
    await P(S).mouse.move(cx, cy);
    await P(S).mouse.down();
    const frames0 = s0.frames.length;
    for (let i = 1; i <= 20; i++) {
      await P(S).mouse.move(cx + i * 10, cy);
      await sleep(30);
    }
    const mid = await state(S);
    const dxPx = 200;
    const expectDt = (-dxPx * (s0.t1 - s0.t0)) / s0.plot.width;
    check(Math.abs(mid.t0 - (s0.t0 + expectDt)) < (s0.t1 - s0.t0) / s0.plot.width * 1.5, 'drag pan is 1:1: window moved ' + ((mid.t0 - s0.t0) / 3600000).toFixed(2) + ' h for 200 px (expected ' + (expectDt / 3600000).toFixed(2) + ' h)');
    check(JSON.stringify(mid.panes.map((p) => p.scales.map((sc) => sc.yr))) === JSON.stringify(s0.panes.map((p) => p.scales.map((sc) => sc.yr))), 'y axes are unchanged during the drag');
    check(mid.frames.length - frames0 >= 5, 'pan frames were drawn: ' + (mid.frames.length - frames0));
    await P(S).mouse.up();
    await sleep(200);
    const end = await state(S);
    check(Math.abs(end.t0 - mid.t0) < 1000, 'no inertia: the window stays where the mouse stopped');
    const fr = end.frames.slice(frames0);
    const frMax = Math.max.apply(null, fr);
    console.log('   pan frames: ' + fr.length + ', max ' + frMax.toFixed(1) + ' ms, mean ' + (fr.reduce((a, b) => a + b, 0) / fr.length).toFixed(1) + ' ms');
    check(frMax < 200, 'every pan frame is under 200 ms (max ' + frMax.toFixed(1) + ' ms; all selected points, 9 series, ~126k rows)');
    // redraw timing, full window
    await P(S).selectOption('#tg-preset', 'all');
    const redraw = await P(S).evaluate(() => { const r = []; for (let i = 0; i < 5; i++) { btGraphDraw(false); r.push(btGraphState().lastDrawMs); } return r; });
    console.log('   full redraw, window All: ' + redraw.map((x) => x.toFixed(1)).join(', ') + ' ms');
    check(Math.max.apply(null, redraw) < 200, 'full redraw under 200 ms (max ' + Math.max.apply(null, redraw).toFixed(1) + ' ms)');
    // pan stops at the data edge
    await P(S).selectOption('#tg-preset', 'week');
    const pb2 = await plotBox(S);
    await P(S).mouse.move(pb2.x + 100, pb2.y + pb2.h / 2);
    await P(S).mouse.down();
    await P(S).mouse.move(pb2.x + 5, pb2.y + pb2.h / 2, { steps: 5 });
    await P(S).mouse.up();
    s = await state(S);
    check(s.t1 <= END && s.t1 === END, 'dragging left of the newest data cannot go past the last sample');

    // ================= SHIFT+DRAG ZOOM, WHEEL, BUTTONS, RESET =================
    console.log('[zoom]');
    await P(S).selectOption('#tg-preset', 'month');
    const z0 = await state(S);
    const pb3 = await plotBox(S);
    await P(S).keyboard.down('Shift');
    await P(S).mouse.move(pb3.x + 300, pb3.y + 60);
    await P(S).mouse.down();
    await P(S).mouse.move(pb3.x + 500, pb3.y + 60, { steps: 4 });
    await P(S).mouse.up();
    await P(S).keyboard.up('Shift');
    s = await state(S);
    const perPx = (z0.t1 - z0.t0) / z0.plot.width;
    check(Math.abs(s.t0 - (z0.t0 + (300 - z0.plot.left) * perPx)) < 3 * perPx && Math.abs(s.t1 - (z0.t0 + (500 - z0.plot.left) * perPx)) < 3 * perPx, 'Shift+drag zooms to the dragged time range (' + ((s.t1 - s.t0) / 3600000).toFixed(1) + ' h)');
    check(s.preset === 'custom', 'the range box reads Custom range after a zoom');
    const wBefore = await state(S);
    await P(S).mouse.move(pb3.x + 400, pb3.y + 60);
    await P(S).mouse.wheel(0, -600);
    await sleep(200);
    s = await state(S);
    check(s.t0 === wBefore.t0 && s.t1 === wBefore.t1, 'the mouse wheel does not zoom');
    await P(S).click('#tg-zout');
    const zo = await state(S);
    check(Math.abs((zo.t1 - zo.t0) - 2 * (wBefore.t1 - wBefore.t0)) < 2000, 'Zoom out doubles the window');
    await P(S).click('#tg-zin');
    const zi = await state(S);
    check(Math.abs((zi.t1 - zi.t0) - (wBefore.t1 - wBefore.t0)) < 2000, 'Zoom in halves it');
    await P(S).click('#tg-reset');
    s = await state(S);
    check(s.t1 === END && Math.abs(s.t1 - s.t0 - 7 * 86400000) < 1000 && s.preset === 'week', 'Reset returns to the last 7 days of the data');

    // ================= CROSSHAIR =================
    console.log('[crosshair]');
    const pb4 = await plotBox(S);
    await P(S).mouse.move(pb4.x + 700, pb4.y + pb4.h / 2);
    await sleep(150);
    const tip = await P(S).evaluate(() => ({ vis: getComputedStyle(document.getElementById('tg-tip')).display, txt: document.getElementById('tg-tip').innerText, cross: getComputedStyle(document.getElementById('tg-cross')).display }));
    const lines = tip.txt.split('\n').filter(Boolean);
    check(tip.vis !== 'none' && tip.cross !== 'none' && lines.length >= 1 + s.selected.length, 'one crosshair and one tooltip with every value (' + (lines.length - 1) + ' values)');

    // ================= OTHER TABS WITH A GRAPH-ONLY UNIT =================
    console.log('[other tabs]');
    for (const tab of ['health', 'faults', 'timeline', 'oat', 'savings', 'graph']) {
      await P(S).locator('#ptab-bas-trends .bt-stab[data-tab="' + tab + '"]').filter({ visible: true }).click();
      await sleep(400);
    }
    check(S.pageErrors.length === 0, 'opening Health Score, Faults, Timeline, OAT, Savings and back raises no page error (' + S.pageErrors.slice(0, 2).join(' | ') + ')');

    // ================= FIRST TAB: the first one with data =================
    const firstTab = await P(S).evaluate(() => {
      _btSubtab = null; // as after a page load: the user chose no tab yet
      btRenderView(window._activeProjId);
      const active = document.querySelector('#ptab-bas-trends .bt-stab-active');
      return { tab: active && active.dataset.tab, daily: btActiveSubtab({ equipment: { 'AHU-1': { days: { '2026-02-15': {} } } } }), samplesOnly: btActiveSubtab({ equipment: { 'VAV-1': { graphOnly: true, days: {} } } }) };
    });
    check(firstTab.tab === 'graph' && firstTab.samplesOnly === 'graph' && firstTab.daily === 'health', 'a building with trend samples only opens on Trend Graph, one with daily summaries on Health Score (' + JSON.stringify(firstTab) + ')');
    await P(S).waitForSelector('#tg-charts canvas.tg-cv');
    const noDaily = await P(S).evaluate(() => {
      const samplesOnly = { equipment: { 'VAV-1': { graphOnly: true, days: {} } } };
      return [btBuildFaultLogHTML(samplesOnly, window._activeProjId), btBuildHealthScoreHTML(samplesOnly, window._activeProjId)].map((html) => html.replace(/<[^>]+>/g, ' ').trim());
    });
    check(/^No fault check for this building/.test(noDaily[0]) && !/hours per month/.test(noDaily[0]) && /^No health score for this building/.test(noDaily[1]), 'with samples only, Faults shows no hours of 0 (nothing was measured): ' + noDaily[0].slice(0, 60));

    // ================= REIMPORT: NO DUPLICATES; STORED SAMPLES SURVIVE =================
    console.log('[reimport]');
    await P(S).evaluate(() => { _btGraphMem = {}; btRenderView(window._activeProjId); });
    await P(S).waitForSelector('#tg-charts canvas.tg-cv');
    s = await state(S);
    check(s.points.length === 9 && s.points.every((p, i) => p.n === gen.counts[i]), 'the samples come back from IndexedDB with the same counts after the memory copy is dropped');
    await P(S).evaluate(() => btOpenImportModal());
    await P(S).waitForSelector('#bt-modal');
    await P(S).setInputFiles('#bt-file-input', file);
    await P(S).waitForSelector('#bt-col-tbody tr', { timeout: 60000 });
    await P(S).selectOption('#bt-bldg-sel', BLDG);
    await P(S).click('#bt-import-btn');
    await P(S).waitForSelector('#bt-import-result div', { timeout: 60000 });
    await P(S).click('#bt-modal .modal-ftr button:has-text("Done")');
    await sleep(700);
    await P(S).evaluate(() => { _btGraphMem = {}; btRenderView(window._activeProjId); });
    await P(S).waitForSelector('#tg-charts canvas.tg-cv');
    s = await state(S);
    check(s.points.length === 9 && s.points.every((p, i) => p.n === gen.counts[i]), 'importing the same file again leaves the counts unchanged (no duplicate samples)');

    // ================= SCREENSHOTS, CONSOLE =================
    for (const [w, h, nm] of [[1920, 1080, '1920'], [1366, 768, '1366']]) {
      await P(S).setViewportSize({ width: w, height: h });
      await sleep(600);
      await P(S).evaluate((a) => { _btG.selected = {}; _btG.points.forEach((p) => (_btG.selected[p.key] = true)); delete _btG.selected[a.key]; btGraphResetWindow(); btGraphBuildCharts(); }, { key: PKEY('RTU-1', 'Cooling Setpoint') });
      await P(S).selectOption('#tg-preset', 'year');
      await sleep(300);
      const ov = await P(S).evaluate(() => ({ sx: document.documentElement.scrollWidth > window.innerWidth + 1, body: document.getElementById('bt-subtab-body').scrollWidth > document.getElementById('bt-subtab-body').clientWidth + 1 }));
      check(!ov.sx && !ov.body, nm + ' px wide: no sideways scroll');
      await tgShot(S, '2026-12-17-trend-graph-' + nm + '.png');
    }
    check(S.pageErrors.length === 0 && S.errors.length === 0, 'no console or page error in the whole run (' + S.pageErrors.concat(S.errors).slice(0, 3).join(' | ') + ')');
    console.log('[trend graph] import ' + importMs + ' ms, file read + parse ' + parseMs + ' ms');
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
  console.log('[trend graph] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
