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

// The tree part. SYNTHETIC units made in the page: project A has a building with a slash in its name and 26 zone units, a building with areas
// (rows with and without a path in the Equipment Matrix), one unit of 20 points and units with no zone temperature; project B has shared units
// that are not in this browser (their download is stubbed, one is slow). Names are made up.
async function treeTests(S) {
  const page = P(S);
  const spec = { pidA: PID, pidB: PID_B, start: START, step: STEP };
  await page.evaluate(async (sp) => {
    const data = {};
    window.__sharedRecs = {};
    window.__shareDelay = {};
    window.__fetched = [];
    const known = (n) => n;
    async function addUnit(projId, bk, bname, tag, pointNames, o) {
      o = o || {};
      const first = o.start || sp.start;
      const points = pointNames.map((name, k) => {
        const t = [];
        const y = [];
        for (let i = 0; i < 240; i++) {
          t.push(first + i * sp.step);
          y.push(60 + k + (i % 7));
        }
        return { name: known(name), t, y };
      });
      const sha = 'sha-' + projId + bk + tag;
      data[projId] = data[projId] || { buildings: {} };
      data[projId].buildings[bk] = data[projId].buildings[bk] || { name: bname, equipment: {} };
      data[projId].buildings[bk].equipment[tag] = {
        label: o.label || tag,
        graph: { points: points.map((p) => ({ name: p.name, first: p.t[0], last: p.t[p.t.length - 1], n: p.t.length })), blob: { key: 'k-' + sha, sha256: sha } },
      };
      const rec = { tag, label: o.label || tag, points, blobSha: sha };
      if (o.remote) {
        window.__sharedRecs[sha] = rec;
        window.__shareDelay[sha] = o.delay || 50;
      } else await btGraphPut(btGraphKey(projId, bk, tag), rec);
    }
    const two = (n) => (n < 10 ? '0' : '') + n;
    for (let i = 1; i <= 26; i++) await addUnit(sp.pidA, 'b1', 'Station 5/West', 'VAV-' + two(i), ['Zone Temp', 'Damper Position']);
    await addUnit(sp.pidA, 'b2', 'Beta Hall', 'VAV-B1', ['Zone Temp', 'Airflow']);
    await addUnit(sp.pidA, 'b2', 'Beta Hall', 'VAV-B2', ['Space Temp']);
    await addUnit(sp.pidA, 'b2', 'Beta Hall', 'VAV-B3', ['Room Temp', 'Room Temp Set Point', 'Room Temp SP']); // a setpoint is no zone temperature
    await addUnit(sp.pidA, 'b2', 'Beta Hall', 'NOZ-1', ['Damper Position']);
    const mystery = [];
    for (let i = 1; i <= 14; i++) mystery.push('Mystery ' + i);
    await addUnit(sp.pidA, 'b2', 'Beta Hall', 'AHU-20', mystery.concat(['Supply Air Temperature', 'Return Air Temperature', 'Fan Status', 'Static Pressure', 'Heating Valve', 'Outside Air Temperature']));
    await addUnit(sp.pidA, 'b3', 'Gamma <b>1</b>', 'NOZ-2', ['Damper Position']);
    await addUnit(sp.pidB, 'b1', 'Delta', 'AHU-S1', ['Zone Temp', 'Fan Status'], { remote: true, delay: 1500 });
    await addUnit(sp.pidB, 'b1', 'Delta', 'AHU-S2', ['Zone Temp', 'Return Air Temperature'], { remote: true, delay: 80 });
    await addUnit(sp.pidB, 'b1', 'Delta', 'AHU-S3', ['Zone Temp'], { remote: true, delay: 80 });
    await addUnit(sp.pidB, 'b1', 'Delta', 'OLD-1', ['Zone Temp'], { start: sp.start - 400 * 86400000 });
    sset('en_bas_' + sp.pidA, data[sp.pidA]);
    sset('en_bas_' + sp.pidB, data[sp.pidB]);
    const row = (building, equipName, bacnetLocation) => ({ building, equipName, bacnetLocation });
    sset('en_eqmatrix_' + sp.pidA, {
      importedAt: Date.now(),
      buildings: [],
      rows: [
        row('Beta Hall', 'VAV-B1', '/Test Site/Beta Hall/Wing A'),
        row('Beta Hall', 'VAV-B2', '/Test Site/Beta Hall/Wing A/Floor 2'),
        row('Beta Hall', 'VAV-B3', '/Test Site/Beta Hall/Wing A'),
        row('Beta Hall', 'VAV-B3', '/Test Site/Beta Hall/Wing B'), // two paths: the unit stays under its building
        row('Beta Hall', 'NOZ-1', ''), // a row with no path
      ],
    });
    window.btShareFetch = (blob) => new Promise((resolve) => {
      window.__fetched.push(blob.sha256);
      setTimeout(() => resolve(JSON.parse(JSON.stringify(window.__sharedRecs[blob.sha256]))), window.__shareDelay[blob.sha256]);
    });
  }, spec);
  const names = await page.evaluate(() => { const o = {}; sget('en_projects', []).forEach((p) => (o[p.id] = p.name || String(p.id))); return o; });
  const rows = () => page.evaluate(() => [...document.querySelectorAll('#tgt-tree [role=treeitem]')].map((r) => ({ t: r.querySelector('.bt-label').textContent, level: +r.getAttribute('aria-level'), sel: r.getAttribute('aria-selected') === 'true', id: r.getAttribute('data-id'), open: r.getAttribute('aria-expanded') })));
  const clickRow = async (label) => {
    const found = (await rows()).find((r) => r.t === label);
    if (!found) throw new Error('no tree row "' + label + '"');
    await page.click('#tgt-tree [data-id="' + found.id.replace(/"/g, '\\"') + '"] .bt-label');
  };
  const selected = () => page.evaluate(() => btGraphState().selected.map((k) => k.split('|').slice(3).join('|')));
  const note = () => page.evaluate(() => { const e = document.getElementById('tg-tree-text'); return e ? e.innerText.replace(/\s+/g, ' ').trim() : ''; });
  const win = () => page.evaluate(() => { const s = btGraphState(); return [s.t0, s.t1]; });
  const selRows = async () => (await rows()).filter((r) => r.sel).map((r) => r.t);

  await page.evaluate(() => { window.btShareAvailable = () => true; }); // this headless browser has no upload store: the shared-unit part is stubbed here
  await page.evaluate(() => { localStorage.removeItem('ch_trendgraphs_tree'); localStorage.removeItem('ch_trendgraphs_tree_open'); });

  // ---- 10: the page opens with the unit of this browser that has the newest sample, and its tree row is selected ----
  console.log('[tree: open]');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.evaluate(() => { _btG = null; btRenderTrendGraphsPage(); });
  await page.waitForSelector('#tgt-tree .bt-row');
  await page.waitForSelector('#tg-charts canvas.tg-cv');
  let sel = await selected();
  check(sel.length === 2 && sel.indexOf('VAV-01|Zone Temp') >= 0 && sel.indexOf('VAV-01|Damper Position') >= 0, 'the page opens with the points of one unit: ' + sel.join(', '));
  check((await selRows()).join() === 'VAV-01', 'the tree row of that unit is selected: ' + (await selRows()).join(', '));
  check((await page.evaluate(() => window.__fetched.length)) === 0, 'no shared unit is downloaded for the first view');

  // ---- 1: layout, Hide tree / Show tree ----
  console.log('[tree: layout]');
  const geo = () => page.evaluate(() => {
    const tree = document.getElementById('tgt-tree');
    const main = document.getElementById('tgt-main');
    const charts = document.getElementById('tg-charts');
    return { treeHidden: tree.hidden, treeW: tree.getBoundingClientRect().width, treeRight: tree.getBoundingClientRect().right, mainLeft: main.getBoundingClientRect().left, chartsW: charts.clientWidth, btn: document.getElementById('tg-tree-toggle').textContent, key: localStorage.getItem('ch_trendgraphs_tree'), docOver: document.documentElement.scrollWidth > window.innerWidth + 1 };
  });
  let g = await geo();
  check(!g.treeHidden && Math.round(g.treeW) === 320 && g.mainLeft >= g.treeRight && g.btn === 'Hide tree' && g.key === null, '1920 px: the tree shows, 320 px wide, left of the graph, button "Hide tree", nothing saved yet');
  const widthWith = g.chartsW;
  await page.click('#tg-tree-toggle');
  await sleep(500);
  g = await geo();
  check(g.treeHidden && g.btn === 'Show tree' && g.key === 'hidden' && g.chartsW > widthWith + 300 && !g.docOver, 'Hide tree: tree gone, choice saved, graph wider (' + widthWith + ' -> ' + g.chartsW + ')');
  await page.click('#tg-tree-toggle');
  await sleep(500);
  g = await geo();
  check(!g.treeHidden && g.key === 'shown' && Math.abs(g.chartsW - widthWith) < 3, 'Show tree: tree back, graph as wide as before (' + g.chartsW + ')');
  await page.evaluate(() => localStorage.removeItem('ch_trendgraphs_tree'));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.evaluate(() => btRenderTrendGraphsPage());
  await page.waitForSelector('#tg-charts canvas.tg-cv');
  await sleep(500);
  g = await geo();
  check(!g.treeHidden && g.btn === 'Hide tree' && !g.docOver, '1366 px, no saved choice: the tree shows and the page has no sideways scroll');
  await page.setViewportSize({ width: 1000, height: 768 });
  await page.evaluate(() => btRenderTrendGraphsPage());
  await page.waitForSelector('#tg-charts canvas.tg-cv');
  await sleep(500);
  g = await geo();
  check(g.treeHidden && g.btn === 'Show tree', '1000 px, no saved choice: the tree starts hidden');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.evaluate(() => { localStorage.removeItem('ch_trendgraphs_tree'); btRenderTrendGraphsPage(); });
  await page.waitForSelector('#tgt-tree .bt-row');
  await sleep(400);

  // ---- 2: tree content ----
  console.log('[tree: content]');
  let list = await rows();
  const at = (t) => list.find((r) => r.t === t);
  check(list.filter((r) => r.level === 1).map((r) => r.t).join() === [names[PID], names[PID_B]].join() || list.filter((r) => r.level === 1).length === 2, 'two project rows at level 1: ' + list.filter((r) => r.level === 1).map((r) => r.t).join(' | '));
  check(at('Station 5/West') && at('Station 5/West').level === 2 && at('Beta Hall').level === 2, 'a building name with a slash is one row at level 2 (no extra level)');
  check(at('VAV-01').level === 3 && list.filter((r) => /^VAV-\d\d$/.test(r.t)).length === 26 && list.filter((r) => /^VAV-\d\d$/.test(r.t)).every((r) => r.level === 3), '26 units with no matrix row sit directly under the building (level 3)');
  const order = list.filter((r) => /^VAV-\d\d$/.test(r.t)).map((r) => r.t);
  check(order.join() === order.slice().sort().join(), 'the units are in natural order');
  check(!list.some((r) => r.t === 'No WebCTRL location'), 'no row says "No WebCTRL location": a unit with no path looks normal');
  check(await page.evaluate(() => !document.querySelector('#tgt-tree .bt-mark, #tgt-tree .bt-count')), 'no status marks in the tree');
  await clickRow('Wing A'); // opens the area, selects it; the test goes on in the next steps
  await sleep(600);
  list = await rows();
  check(list.find((r) => r.t === 'VAV-B1') && list.find((r) => r.t === 'VAV-B1').level === 4 && list.find((r) => r.t === 'Floor 2' && r.level === 4), 'an area from the matrix path holds its unit (level 4) and a deeper area (Floor 2)');
  const beta = list.slice(list.findIndex((r) => r.t === 'Beta Hall') + 1);
  const unitsOfBeta = beta.slice(0, beta.findIndex((r) => r.level < 3 && r.t !== 'Beta Hall')).filter((r) => r.level === 3).map((r) => r.t);
  check(['AHU-20', 'NOZ-1', 'VAV-B3'].every((t) => unitsOfBeta.indexOf(t) >= 0), 'a row with no path, and a unit with two different paths, stay under the building: ' + unitsOfBeta.join(', '));

  // ---- 4: area click = zone temperatures ----
  console.log('[tree: area click]');
  check((await note()) === 'Zone temperatures 1 to 2 of 2.', 'area "Wing A": zone temperatures of its units (VAV-B1 and, below it, VAV-B2): "' + (await note()) + '"');
  check((await selected()).join() === 'VAV-B2|Space Temp,VAV-B1|Zone Temp', 'the points are the zone temperature points, in tree order (the area Floor 2 first): ' + (await selected()).join());
  check((await selRows()).join() === 'Wing A', 'the clicked row is selected');

  // ---- 3: unit click = overview ----
  console.log('[tree: unit click]');
  await clickRow('VAV-B1');
  await sleep(500);
  check((await selected()).join() === 'VAV-B1|Zone Temp,VAV-B1|Airflow' && (await note()) === '', 'a unit with 2 points: both shown, no line: ' + (await selected()).join());
  const w1 = await win();
  await clickRow('AHU-20');
  await sleep(600);
  sel = await selected();
  const knownNames = ['Supply Air Temperature', 'Static Pressure', 'Return Air Temperature', 'Outside Air Temperature', 'Heating Valve'];
  check(sel.length === 12, 'a unit with 20 points: 12 shown (' + sel.length + ')');
  check(knownNames.every((n) => sel.indexOf('AHU-20|' + n) >= 0), 'the points the name rule knows come first (' + knownNames.length + ' of them, all shown)');
  check(sel.indexOf('AHU-20|Mystery 7') >= 0 && sel.indexOf('AHU-20|Mystery 8') < 0, 'the others follow in file order (Mystery 1 to 7 shown, 8 not)');
  check((await note()) === '12 of 20 points are shown, the most useful first: each reading with its set point.', 'the line: "' + (await note()) + '"');
  check(await page.evaluate(() => !document.getElementById('tg-tree-prev') && document.getElementById('tg-tree-next').textContent === 'Show the other 8 points'), 'a unit with more than 12 points has the button "Show the other 8 points" and no Previous button');

  // ---- 7: time window ----
  console.log('[tree: window]');
  const w2 = await win();
  check(w1[0] === w2[0] && w1[1] === w2[1], 'the new selection has samples in the window: the window stays');
  await clickRow('OLD-1');
  await sleep(600);
  const w3 = await win();
  const oldLast = spec.start - 400 * 86400000 + 239 * STEP;
  check(w3[1] === oldLast && w3[0] < w2[0], 'the new selection has no sample in the window: the window moves to its data (ends ' + new Date(w3[1]).toISOString() + ')');

  // ---- 4: building click, pages ----
  console.log('[tree: building click]');
  await clickRow('Station 5/West');
  await sleep(600);
  check((await note()) === 'Zone temperatures 1 to 12 of 26.', 'building with 26 zone units: "' + (await note()) + '"');
  sel = await selected();
  check(sel.length === 12 && sel[0] === 'VAV-01|Zone Temp' && sel[11] === 'VAV-12|Zone Temp' && sel.every((k) => /Zone Temp$/.test(k)), 'page 1 = VAV-01 to VAV-12 zone temperatures');
  check(await page.evaluate(() => document.getElementById('tg-tree-prev').disabled && !document.getElementById('tg-tree-next').disabled && document.getElementById('tg-tree-prev').textContent === 'Previous 12' && document.getElementById('tg-tree-next').textContent === 'Next 12'), 'buttons "Previous 12" (off) and "Next 12"');
  await page.click('#tg-tree-next');
  await sleep(500);
  sel = await selected();
  check((await note()) === 'Zone temperatures 13 to 24 of 26.' && sel[0] === 'VAV-13|Zone Temp' && sel[11] === 'VAV-24|Zone Temp', 'Next 12: "' + (await note()) + '"');
  await page.click('#tg-tree-next');
  await sleep(500);
  sel = await selected();
  check((await note()) === 'Zone temperatures 25 to 26 of 26.' && sel.length === 2 && (await page.evaluate(() => document.getElementById('tg-tree-next').disabled)), 'last page: 25 to 26 of 26, 2 points, "Next 12" off');
  await page.click('#tg-tree-prev');
  await sleep(500);
  check((await note()) === 'Zone temperatures 13 to 24 of 26.' && (await selRows()).join() === 'Station 5/West', 'Previous 12 goes back; the row stays selected');
  await clickRow('Beta Hall');
  await sleep(600);
  check((await note()) === 'Zone temperatures 1 to 3 of 3. 2 units with no zone temperature point.', 'units with no zone temperature are counted: "' + (await note()) + '"');
  check((await selected()).join() === 'VAV-B2|Space Temp,VAV-B1|Zone Temp,VAV-B3|Room Temp', 'Beta Hall: the three zone temperatures (areas first, then units)');
  const listed = await page.evaluate(() => document.querySelector('#tg-tree-note .tg-flaglist').textContent);
  check(listed === 'AHU-20, NOZ-1', 'the units with no zone temperature can be listed: ' + listed);

  // ---- 4: no zone temperature under the branch ----
  const before = await selected();
  await clickRow('Gamma <b>1</b>');
  await sleep(500);
  check((await note()) === 'No zone temperature in Gamma <b>1</b>.' && (await page.evaluate(() => !document.querySelector('#tg-tree-note b'))), 'no zone temperature: the line says so, the name is shown as text: "' + (await note()) + '"');
  check(before.length > 0 && (await selected()).length === 0 && (await rows()).find((r) => r.t === 'Gamma <b>1</b>').open === 'true', 'the graph of the earlier row goes away and the branch opens');
  check(await page.evaluate(() => !document.querySelector('#tg-charts canvas') && /Click a unit in the tree/.test(document.getElementById('tg-charts').textContent)), 'the empty graph says what to do');

  // ---- 5: project click ----
  console.log('[tree: project click]');
  const keepRow = await selRows();
  const keepSel = await selected();
  const keepNote = await note();
  await clickRow(names[PID_B]);
  await sleep(400);
  check((await selected()).join() === keepSel.join() && (await note()) === keepNote && (await selRows()).join() === keepRow.join(), 'a click on a project leaves the graph, the line and the selected row as they were');

  // ---- 6: shared units ----
  console.log('[tree: shared units]');
  await clickRow('AHU-S1');
  await sleep(250);
  check(await page.evaluate(() => /Loading shared data/.test(document.getElementById('tg-sum').innerText)), 'while a shared unit downloads, the existing loading text shows');
  await clickRow('AHU-S2');
  await sleep(2600);
  sel = await selected();
  check(sel.join() === 'AHU-S2|Zone Temp,AHU-S2|Return Air Temperature' && (await selRows()).join() === 'AHU-S2', 'click on A (slow) then B: B is on the graph although A arrived later: ' + sel.join());
  const fetched = await page.evaluate(() => window.__fetched.slice());
  check(fetched.length === 2 && fetched.indexOf('sha-' + PID_B + 'b1AHU-S3') < 0, 'only the two clicked units were downloaded (' + fetched.length + ')');

  // ---- 8: a hand tick ends the tree selection ----
  console.log('[tree: hand tick]');
  await clickRow('Station 5/West');
  await sleep(600);
  check(await page.evaluate(() => !!document.getElementById('tg-tree-next')), 'before the tick: page buttons show');
  await page.click('#tg-select');
  await page.evaluate(() => { [...document.querySelectorAll('#tg-list .tg-row input')].filter((i) => !i.checked)[0].click(); });
  await sleep(400);
  check((await selRows()).length === 1 && (await page.evaluate(() => /Up to 12 points/.test(document.getElementById('tg-sum').innerText))), 'a tick that the limit of 12 refuses changes nothing: the row stays selected');
  await page.evaluate(() => { [...document.querySelectorAll('#tg-list .tg-row input')].filter((i) => i.checked)[0].click(); });
  await sleep(400);
  check((await selRows()).length === 0 && (await note()) === '' && (await page.evaluate(() => !document.getElementById('tg-tree-prev'))), 'after a point is cleared in Select: no tree row selected, no line, no page buttons');
  await page.evaluate(() => { [...document.querySelectorAll('#tg-list .tg-row input')].filter((i) => !i.checked)[0].click(); });
  await sleep(300);
  check((await selRows()).length === 0 && (await selected()).length === 12, 'a point ticked by hand: the tree row stays unselected');
  await page.keyboard.press('Escape');

  // ---- 9: a new render keeps the tree ----
  console.log('[tree: render]');
  await page.setViewportSize({ width: 1920, height: 760 });
  await sleep(300);
  await clickRow('Station 5/West');
  await sleep(600);
  await page.evaluate(() => { const sc = document.querySelector('#tgt-tree .bt-scroll'); sc.scrollTop = 150; window.__mark = sc; });
  const top1 = await page.evaluate(() => document.querySelector('#tgt-tree .bt-scroll').scrollTop);
  const noteBefore = await note();
  const selBefore = await selected();
  await page.evaluate(() => btRenderTrendGraphsPage());
  await page.waitForFunction(() => document.getElementById('tg-tree-note'), null, { timeout: 5000 });
  await sleep(600);
  const kept = await page.evaluate(() => ({ same: document.querySelector('#tgt-tree .bt-scroll') === window.__mark, top: document.querySelector('#tgt-tree .bt-scroll').scrollTop }));
  check(top1 > 0 && kept.same && kept.top === top1, 'a new render keeps the tree and its scroll place (' + top1 + ' -> ' + kept.top + ')');
  check((await selRows()).join() === 'Station 5/West' && (await note()) === noteBefore && (await selected()).join() === selBefore.join(), 'a new render keeps the selected row, the line and the points');

  // ---- pictures and fit ----
  console.log('[tree: pictures]');
  const shot = async (name, w, h) => {
    await page.setViewportSize({ width: w, height: h });
    await sleep(700);
    const ov = await page.evaluate(() => { const v = document.getElementById('view-trendgraphs'); return { doc: document.documentElement.scrollWidth > window.innerWidth + 1, view: v.scrollWidth > v.clientWidth + 1 }; });
    check(!ov.doc && !ov.view, name + ' ' + w + ' px: no sideways scroll');
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '2026-12-22-trend-graphs-tree-' + name + '-' + w + '.png') });
  };
  const forShots = [[1920, 1080], [1366, 768]];
  for (const [w, h] of forShots) {
    await page.setViewportSize({ width: w, height: h });
    await page.evaluate(() => { localStorage.setItem('ch_trendgraphs_tree', 'shown'); btRenderTrendGraphsPage(); });
    await sleep(500);
    await clickRow('AHU-20');
    await sleep(600);
    await shot('unit', w, h);
    await clickRow('Station 5/West');
    await sleep(600);
    await shot('zones', w, h);
    await page.click('#tg-tree-toggle');
    await sleep(600);
    await shot('hidden', w, h);
    await page.click('#tg-tree-toggle');
    await sleep(300);
  }
  // the project's own tab has no tree
  await c.openProject(S, PID);
  await c.gotoSection(S, 'bas-trends');
  await page.locator('#ptab-bas-trends .bt-stab[data-tab="graph"]').click();
  await page.waitForSelector('#bt-subtab-body #tg-charts canvas.tg-cv');
  check(await page.evaluate(() => !document.getElementById('tgt-tree') || !document.querySelector('#bt-subtab-body #tg-tree-toggle')), 'the project Trend Graph tab has no tree and no tree button');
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
    check(emptyTxt === 'No trend data yet. On a PC that holds the trend zips they load by themselves when this page opens. Or use Import Trend Data. Import Trend Data', 'empty state: "' + emptyTxt + '"');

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

    // ================= THE TREE (backlog 789041bb) =================
    console.log('[tree]');
    await treeTests(S);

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
