// tools/test-trend-checks-page-2026-12-23.js - the "Faults and energy" view of the Trend Graphs page (app/trend-checks-page.js).
// Real headless Chromium, the real site files. SYNTHETIC units made in the page (neutral names): two buildings with known faults, one unit that
// can not be judged, two shared units that are not in this browser (their download is stubbed). No file is committed.
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-trend-checks-page-2026-12-23.js
'use strict';
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, sleep, PID, PID_B } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = c.makeChecker();
const SHOT_DIR = process.env.TC_SHOT_DIR || '';

const START = Date.UTC(2026, 10, 1, 6, 0); // 2026-11-01
const STEP = 15 * 60000;
const POINTS = 20 * 96; // 20 days

async function main(srv) {
  const S = await lib.openApp('trend-checks-page', REPO, srv.base);
  const page = S.page;
  try {
    page.setDefaultTimeout(20000);
    await S.restore(seed.buildBackup());
    await c.enter(S);
    const cdp = await S.ctx.newCDPSession(page);
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Chicago' });
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.evaluate(() => { window.btShareAvailable = () => true; });

    // ---- the synthetic units ----
    await page.evaluate(async (sp) => {
      const data = {};
      window.__sharedRecs = {};
      window.__fetched = [];
      const two = (n) => (n < 10 ? '0' : '') + n;
      async function addUnit(projId, bk, bname, tag, defs, o) {
        o = o || {};
        const points = defs.map((d) => {
          const t = [];
          const y = [];
          for (let i = 0; i < sp.n; i++) {
            if (d[2] && d[2](i)) continue; // a hole in the samples
            t.push(sp.start + i * sp.step);
            y.push(d[1](i, i * 0.25));
          }
          return { name: d[0], t, y };
        });
        const sha = 'sha-' + projId + bk + tag;
        data[projId] = data[projId] || { buildings: {} };
        data[projId].buildings[bk] = data[projId].buildings[bk] || { name: bname, equipment: {} };
        data[projId].buildings[bk].equipment[tag] = {
          label: tag,
          graph: { points: points.map((p) => ({ name: p.name, first: p.t[0], last: p.t[p.t.length - 1], n: p.t.length })), blob: { key: 'k-' + sha, sha256: sha } },
        };
        const rec = { tag, label: tag, points, blobSha: sha };
        if (o.remote) window.__sharedRecs[sha] = rec;
        else await btGraphPut(btGraphKey(projId, bk, tag), rec);
      }
      const ON = () => 1;
      const hourOfDay = (i, h) => h % 24;
      // building 1: a unit that heats and cools at once, a clean unit, a box
      await addUnit(sp.pid, 'b1', 'Synth Hall', 'Room 101 - AHU-A', [
        ['Supply Fan Status', ON], ['Heating Valve', (i, h) => (hourOfDay(i, h) < 14 ? 50 : 0)], ['Cooling Valve', (i, h) => (hourOfDay(i, h) < 14 ? 40 : 0)],
        ['Supply Air Temperature', () => 55], ['Supply Air Temperature Set Point', () => 55],
      ]);
      await addUnit(sp.pid, 'b1', 'Synth Hall', 'Room 102 - AHU-B', [
        ['Supply Fan Status', ON], ['Heating Valve', () => 0], ['Cooling Valve', (i, h) => (hourOfDay(i, h) > 12 ? 30 : 0)],
        ['Supply Air Temperature', () => 55], ['Supply Air Temperature Set Point', (i, h) => 55 + (h % 48 < 24 ? 0 : 5)],
      ]);
      await addUnit(sp.pid, 'b1', 'Synth Hall', 'Room 103 - VAV-1', [
        ['Zone Temp', () => 72], ['Damper Position', () => 40], ['Flow Input', () => 300], ['Zone Airflow Set Point', () => 300],
        ['Effective Heating Setpoint', () => 68], ['Effective Cooling Setpoint', () => 74], ['Heating Control Loop', () => 0],
      ]);
      // building 2: a unit that runs in unoccupied mode with no request, a unit that can not be judged, a plant with a short cycle
      await addUnit(sp.pid, 'b2', 'Synth Annex', 'Room 201 - AHU-C', [
        ['Supply Fan Status', ON], ['Zone Heating Requests', () => 0], ['Zone Cooling Requests', () => 0],
        ['Scheduled Occupied', (i, h) => (hourOfDay(i, h) >= 7 && hourOfDay(i, h) < 17 ? 1 : 0)],
        ['Supply Air Temperature', () => 55],
      ]);
      // a steady analog point with a hole of 9 days: samples missing (the group 'data': no row, no mark)
      await addUnit(sp.pid, 'b2', 'Synth Annex', 'Room 202 - AHU-D', [
        ['Supply Fan Status', ON], ['Supply Air Temperature', (i) => 55 + (i % 7), (i) => i > 96 * 3 && i < 96 * 12],
      ]);
      await addUnit(sp.pid, 'b2', 'Synth Annex', 'COIL-1', [['Set Point', () => 70]]);
      await addUnit(sp.pid, 'b2', 'Synth Annex', 'Boiler Room - Hot Water System', [
        ['Boiler 1 Status', (i) => (Math.floor(i / 1) % 2 === 0 ? 1 : 0)], ['Hot Water Supply Temperature', () => 150],
      ]);
      // project B: two shared units that are not in this browser
      await addUnit(sp.pidB, 'b1', 'Synth Wing', 'AHU-R1', [
        ['Supply Fan Status', ON], ['Heating Valve', () => 60], ['Cooling Valve', () => 60],
      ], { remote: true });
      await addUnit(sp.pidB, 'b1', 'Synth Wing', 'AHU-R2', [
        ['Supply Fan Status', ON], ['Heating Valve', () => 0], ['Cooling Valve', () => 0],
      ], { remote: true });
      sset('en_bas_' + sp.pid, data[sp.pid]);
      sset('en_bas_' + sp.pidB, data[sp.pidB]);
      const row = (building, equipName, bacnetLocation) => ({ id: building + '||' + equipName, building, equipName, bacnetLocation });
      sset('en_eqmatrix_' + sp.pid, {
        importedAt: Date.now(),
        buildings: [],
        rows: [
          row('Synth Hall', 'Room 101 - AHU-A', '/Synth Site/Synth Hall/Area 5'),
          row('Synth Hall', 'Room 102 - AHU-B', '/Synth Site/Synth Hall/Area 5'),
          row('Synth Hall', 'Room 103 - VAV-1', '/Synth Site/Synth Hall/Area 6'),
          row('Synth Annex', 'Room 201 - AHU-C', '/Synth Site/Synth Annex/Area 2'),
          row('Synth Annex', 'Room 202 - AHU-D', '/Synth Site/Synth Annex/Area 2'),
          row('Synth Annex', 'COIL-1', '/Synth Site/Synth Annex/Area 2'),
          row('Synth Annex', 'Boiler Room - Hot Water System', '/Synth Site/Synth Annex/Area 3'),
        ],
      });
      window.btShareFetch = (blob) => new Promise((resolve) => {
        window.__fetched.push(blob.sha256);
        setTimeout(() => resolve(JSON.parse(JSON.stringify(window.__sharedRecs[blob.sha256]))), 120);
      });
    }, { pid: PID, pidB: PID_B, start: START, step: STEP, n: POINTS });
    await page.click('[data-sidebar-id="trendgraphs"]');
    await page.evaluate(() => { localStorage.removeItem('ch_trendgraphs_tree'); localStorage.removeItem('ch_trendgraphs_tree_open'); _btG = null; btRenderTrendGraphsPage(); });
    await page.waitForSelector('#tgt-tree .bt-row');
    await page.waitForSelector('#tg-charts canvas.tg-cv');

    // ---- 1: the switch ----
    console.log('[switch]');
    const seg = await page.evaluate(() => [...document.querySelectorAll('#tc-switch button')].map((b) => ({ t: b.textContent, on: b.getAttribute('aria-pressed') })));
    check(seg.length === 2 && seg[0].t === 'Graph' && seg[1].t === 'Faults and energy' && seg[0].on === 'true', 'the switch "Graph | Faults and energy" is above the graph, Graph is on: ' + JSON.stringify(seg));
    const order = await page.evaluate(() => {
      const sw = document.getElementById('tc-switch').getBoundingClientRect();
      const graph = document.getElementById('tg-bar').getBoundingClientRect();
      return sw.bottom <= graph.top + 1;
    });
    check(order, 'the switch is above the graph area');
    check(await page.evaluate(() => document.getElementById('tc-panel').hidden), 'the list is hidden while the Graph view shows');

    // ---- 2: the list ----
    console.log('[list]');
    await page.click('#tc-seg-faults');
    await page.waitForSelector('#tc-table tbody tr.tc-row');
    await page.waitForFunction(() => !document.getElementById('tc-progress'), null, { timeout: 20000 });
    await sleep(300);
    const count = () => page.evaluate(() => document.getElementById('tc-count').innerText.replace(/\s+/g, ' ').trim());
    const rowsOf = () => page.evaluate(() => [...document.querySelectorAll('#tc-table tbody tr.tc-row')].map((r) => [...r.children].map((td) => td.innerText.replace(/\s+/g, ' ').trim())));
    let line = await count();
    check(/^\d+ units? checked, \d+ with results, 2 units not in this browser/.test(line) && /Load these 2 units/.test(line), 'the top line: "' + line + '"');
    const heads = await page.evaluate(() => [...document.querySelectorAll('#tc-table thead th')].map((th) => th.textContent));
    check(heads.join('|') === 'Building|Area and room|Unit|What|How much|State', 'the columns: ' + heads.join(' | '));
    let rows = await rowsOf();
    check(rows.length >= 2, 'rows are listed: ' + rows.length);
    const heatRow = rows.find((r) => /AHU-A/.test(r[2]) && /Heating and cooling/.test(r[3]));
    check(!!heatRow && heatRow[0] === 'Synth Hall' && heatRow[1] === 'Area 5' && /Opportunity/.test(heatRow[5]), 'heating and cooling at the same time of Room 101 - AHU-A: Building "Synth Hall", Area "Area 5", Opportunity: ' + JSON.stringify(heatRow));
    check(heatRow && /\d+ h/.test(heatRow[4]), 'how much is in hours with the period: ' + (heatRow && heatRow[4]));
    const fanRow = rows.find((r) => /AHU-C/.test(r[2]) && /Fan runs with no request/.test(r[3]));
    check(!!fanRow && /Opportunity/.test(fanRow[5]), 'the fan that runs in unoccupied mode with no request: ' + JSON.stringify(fanRow));
    const hours = await page.evaluate(() => [...document.querySelectorAll('#tc-table tbody tr.tc-row')].map((r) => { const m = r.children[4].innerText.match(/^([\d,.]+) h/); return m ? Number(m[1].replace(/,/g, '')) : null; }));
    const states = rows.map((r) => r[5]);
    const firstCheck = states.indexOf('Check');
    check(firstCheck < 0 || states.slice(firstCheck).every((x) => x === 'Check'), '14b: opportunities first, then checks: ' + states.join(', '));
    const inState = (state) => hours.filter((h, i) => states[i] === state && h !== null);
    check(['Opportunity', 'Check'].every((st) => inState(st).every((h, i, a) => i === 0 || a[i - 1] >= h)), '14b: each group by hours, largest first: ' + inState('Opportunity').join(', ') + ' | ' + inState('Check').join(', '));
    const nothing = await page.evaluate(() => { const d = document.getElementById('tc-nothing'); return d ? { text: d.querySelector('summary').textContent, open: d.open } : null; });
    check(nothing && /unit.*: nothing found/.test(nothing.text) && !nothing.open, 'a closed line "N units: nothing found": ' + JSON.stringify(nothing));
    const notJudged = await page.evaluate(() => { const d = document.getElementById('tc-notjudged'); return d ? { text: d.querySelector('summary').textContent, body: d.textContent, open: d.open } : null; });
    check(notJudged && !notJudged.open && /COIL-1/.test(notJudged.body) && /not judged/.test(notJudged.body), 'a closed list of the units that could not be judged, with the missing point: ' + (notJudged && notJudged.body.replace(/\s+/g, ' ')));
    check((await page.evaluate(() => window.__fetched.length)) === 0, 'nothing downloaded yet');
    // 13: samples missing is no row, marks no tree unit, is not in "with results"; it has its own closed line
    const gaps = await page.evaluate(() => { const d = document.getElementById('tc-datagaps'); return d ? { text: d.querySelector('summary').textContent, open: d.open, body: d.textContent } : null; });
    check(gaps && /^1 unit with missing samples$/.test(gaps.text) && !gaps.open && /AHU-D/.test(gaps.body) && /gap/.test(gaps.body), '13: a closed line "1 unit with missing samples" with the sentence of the unit: ' + (gaps && gaps.text));
    check(!rows.some((r) => /AHU-D/.test(r[2])) && !rows.some((r) => /Samples missing/.test(r[3])), '13: the unit with missing samples has no row');
    check(await page.evaluate(() => btTcUnitStatus(Object.keys(btTcState().cache).filter((k) => /AHU-D/.test(k))[0]) === ''), '13: the unit with only missing samples has no tree mark');
    const badges = await page.evaluate(() => [...document.querySelectorAll('#tgt-tree .bt-count')].map((b) => b.textContent));
    check(badges.length >= 1, 'the tree shows the number of units with results at their building: ' + badges.join(','));
    await page.evaluate(() => { [...document.querySelectorAll('#tgt-tree [role=treeitem]')].filter((r) => r.getAttribute('aria-expanded') === 'false').forEach((r) => r.querySelector('.bt-arrow').click()); });
    await sleep(200);
    await page.evaluate(() => { [...document.querySelectorAll('#tgt-tree [role=treeitem]')].filter((r) => r.getAttribute('aria-expanded') === 'false').forEach((r) => r.querySelector('.bt-arrow').click()); });
    await sleep(200);
    const marks = await page.evaluate(() => [...document.querySelectorAll('#tgt-tree .bt-mark')].length);
    check(marks >= 2, 'the tree shows a mark on units with results: ' + marks);

    // ---- 3: filters and search ----
    console.log('[filters]');
    await page.click('[data-tc-filter="energy"]');
    rows = await rowsOf();
    check(rows.length > 0 && (await page.evaluate(() => document.querySelector('[data-tc-filter="energy"]').getAttribute('aria-pressed'))) === 'true', 'Energy: ' + rows.length + ' rows');
    const energyOnly = rows.length;
    await page.click('[data-tc-filter="fault"]');
    const faultRows = await rowsOf();
    await page.click('[data-tc-filter="all"]');
    const allRows = await rowsOf();
    check(allRows.length === energyOnly + faultRows.length && allRows.length >= energyOnly, 'Energy + Faults = All: ' + energyOnly + ' + ' + faultRows.length + ' = ' + allRows.length);
    check(!faultRows.some((r) => /Heating and cooling at the same time/.test(r[3])), 'the Faults filter does not list an energy opportunity');
    await page.fill('#tc-search', 'AHU-C');
    await sleep(150);
    rows = await rowsOf();
    check(rows.length >= 1 && rows.every((r) => /AHU-C/.test(r.join(' '))), 'search "AHU-C": ' + rows.length + ' rows, all of that unit');
    await page.fill('#tc-search', 'zzz-no-match');
    await sleep(150);
    check((await page.evaluate(() => document.querySelector('#tc-table .tc-empty').innerText)).length > 5, 'a search with no match says so');
    await page.fill('#tc-search', '');
    await sleep(150);

    // ---- 4: the tree choice ----
    console.log('[tree]');
    const treeRow = async (label) => {
      const id = await page.evaluate((l) => { const r = [...document.querySelectorAll('#tgt-tree [role=treeitem]')].find((x) => x.querySelector('.bt-label').textContent === l); return r && r.getAttribute('data-id'); }, label);
      if (!id) throw new Error('no tree row ' + label);
      await page.click('#tgt-tree [data-id="' + id.replace(/"/g, '\\"') + '"] .bt-label');
      await sleep(900);
    };
    await treeRow('Synth Annex');
    rows = await rowsOf();
    line = await count();
    check(rows.length >= 1 && rows.every((r) => r[0] === 'Synth Annex'), 'tree row Synth Annex: the list shows only that building: ' + rows.length + ' rows');
    check(/^Synth Annex: 4 units checked, \d+ with results, 0 units not in this browser/.test(line), 'the top line follows the tree: ' + line);
    check(await page.evaluate(() => document.getElementById('tc-panel').hidden === false && document.getElementById('tgc-graph').hidden === true), 'a tree click in this view draws no graph');
    check((await page.evaluate(() => window.__fetched.length)) === 0, 'a tree click downloads nothing');
    check(/^Synth Annex: /.test(line), 'the line names the tree row that the list follows');
    await page.click('#tc-all');
    await sleep(500);
    check(/^7 units checked/.test(await count()) && !(await page.$('#tc-all')) && (await rowsOf()).some((r) => r[0] === 'Synth Hall'), 'Show all units: the list has all units again: ' + (await count()));
    check(await page.evaluate(() => !document.querySelector('#tgt-tree [aria-selected="true"]')), 'and no tree row is marked');

    // ---- 5: the units that are not in this browser ----
    console.log('[load]');
    await treeRow('Synth Wing');
    line = await count();
    check(/^Synth Wing: 0 units checked, 0 with results, 2 units not in this browser/.test(line) && /Load these 2 units/.test(line), 'tree row Synth Wing: the two shared units are counted: ' + line);
    check((await page.evaluate(() => window.__fetched.length)) === 0, 'still nothing downloaded');
    await page.click('#tc-load');
    await page.waitForFunction(() => !document.getElementById('tc-load'), null, { timeout: 20000 }).catch(() => {}); // the check below prints the line
    await page.waitForFunction(() => !document.getElementById('tc-progress'), null, { timeout: 20000 });
    await sleep(300);
    line = await count();
    check(/^Synth Wing: 2 units checked, 1 with results, 0 units not in this browser/.test(line) && !/Load these/.test(line), 'after the click: ' + line);
    check((await page.evaluate(() => window.__fetched.length)) === 2, 'the click downloaded the two units, one after the other: ' + (await page.evaluate(() => window.__fetched.join(','))));
    rows = await rowsOf();
    check(rows.some((r) => /AHU-R1/.test(r[2]) && /Heating and cooling/.test(r[3])), 'the loaded unit AHU-R1 is listed');

    // ---- 6: all units again, a click on a row opens the graph ----
    console.log('[open the graph]');
    await page.evaluate(() => { _btTree.sel = null; _btTree.view.update(_btTree.units, ''); });
    await page.click('#tc-seg-faults'); // already on: no change
    await page.evaluate(() => { btTcSetMode('graph'); btTcSetMode('faults'); });
    await page.waitForSelector('#tc-table tbody tr.tc-row');
    await page.waitForFunction(() => !document.getElementById('tc-progress'), null, { timeout: 20000 });
    await sleep(300);
    rows = await rowsOf();
    const target = await page.evaluate(() => [...document.querySelectorAll('#tc-table tbody tr.tc-row')].findIndex((r) => /AHU-A/.test(r.children[2].innerText) && /Heating and cooling/.test(r.children[3].innerText)));
    check(target >= 0, 'the row of Room 101 - AHU-A is in the list');
    await page.focus('#tc-table tbody tr.tc-row:nth-child(' + (target + 1) + ')');
    await page.keyboard.press('Enter'); // the rows work with the keyboard
    await page.waitForSelector('#tc-opened:not([hidden])');
    await sleep(600);
    const opened = await page.evaluate(() => {
      const s = btGraphState();
      const names = {};
      btTcState().cache; // touch
      const sel = s.selected.map((k) => k.split('|').slice(3).join('|').replace(/^[^|]*\|/, ''));
      return {
        panelHidden: document.getElementById('tc-panel').hidden,
        graphHidden: document.getElementById('tgc-graph').hidden,
        sel: sel.sort(),
        t0: s.t0,
        t1: s.t1,
        sentence: document.getElementById('tc-opened-sentence').innerText,
        formula: document.getElementById('tc-opened-formula').innerText,
        limit: document.getElementById('tc-opened-limit') ? document.getElementById('tc-opened-limit').innerText : '',
        title: document.querySelector('#tc-opened h3').innerText,
        charts: document.querySelectorAll('#tg-charts canvas.tg-cv').length,
        back: !!document.getElementById('tc-back'),
      };
    });
    check(opened.panelHidden && !opened.graphHidden && opened.charts > 0, 'the graph opens (list hidden): ' + opened.charts + ' panes');
    check(opened.sel.join(',') === 'Cooling Valve,Heating Valve,Supply Fan Status', 'exactly the points of the result are drawn: ' + opened.sel.join(', '));
    check(opened.t1 - opened.t0 <= 8 * 86400000 + 1000 && opened.t0 >= START && opened.t1 <= START + 20 * 86400000, 'the time window is the one that shows the result: ' + Math.round((opened.t1 - opened.t0) / 86400000 * 10) / 10 + ' days');
    check(/both on for/.test(opened.sentence) && /Hours = cells of 5 minutes/.test(opened.formula) && /Limit used/.test(opened.limit), 'the sentence, its formula and the limit are above the graph: ' + opened.sentence);
    check(/Synth Hall \/ Area 5 \/ Room 101 - AHU-A/.test(opened.title), 'the unit is named with building and area: ' + opened.title);
    check(opened.back, 'a "Back to the list" button is there');
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '2026-12-23-checks-opened-1920.png'), fullPage: true });
    await page.click('#tc-back');
    await sleep(300);
    check(await page.evaluate(() => document.getElementById('tc-panel').hidden === false && document.getElementById('tc-opened').hidden === true), 'Back to the list: the list is back, the sentence is gone');
    check((await rowsOf()).length === rows.length, 'the same list');
    check(await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('tc-row')), 'the focus is on a row');

    // ---- 7: the Graph view still works ----
    console.log('[graph view]');
    await page.click('#tc-seg-graph');
    await sleep(500);
    check(await page.evaluate(() => document.getElementById('tgc-graph').hidden === false && document.getElementById('tc-panel').hidden === true && document.querySelectorAll('#tg-charts canvas.tg-cv').length > 0), 'Graph: the graph shows again');
    // the unit that the page chose by itself does not limit the list, and it is marked again in the Graph view
    const auto = await page.evaluate(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      _btTree.sel = null; btTreeSelectNewest(); btTreeApply();
      const marked = () => { const r = document.querySelector('#tgt-tree [aria-selected="true"] .bt-label'); return r ? r.textContent : ''; };
      const before = marked();
      btTcSetMode('faults'); await wait(600);
      const list = { line: document.getElementById('tc-count').innerText, marked: marked() };
      btTcSetMode('graph'); await wait(300);
      return { before, list, after: marked(), charts: document.querySelectorAll('#tg-charts canvas.tg-cv').length };
    });
    check(auto.before && !auto.list.marked && /^9 units checked/.test(auto.list.line) && auto.after === auto.before && auto.charts > 0, 'the unit opened by the page: the list shows all units, the Graph view marks the unit again: ' + JSON.stringify(auto));

    // ---- 7b: the list is drawn at most every 400 ms while the run goes on ----
    console.log('[draw rate]');
    const drawn = await page.evaluate(async () => {
      btTcSetMode('graph');
      const cache = btTcState().cache;
      Object.keys(cache).forEach((k) => delete cache[k]);
      const panel = document.getElementById('tc-panel');
      let renders = 0;
      const observer = new MutationObserver((list) => { renders += list.length; });
      observer.observe(panel, { childList: true });
      const t0 = performance.now();
      btTcSetMode('faults');
      while (Object.keys(btTcState().cache).length < 8 && performance.now() - t0 < 15000) await new Promise((r) => setTimeout(r, 20));
      const took = performance.now() - t0;
      await new Promise((r) => setTimeout(r, 700));
      observer.disconnect();
      return { renders, took, cached: Object.keys(btTcState().cache).length, progress: !!document.getElementById('tc-progress') };
    });
    check(drawn.cached >= 8 && !drawn.progress && drawn.renders <= Math.ceil(drawn.took / 400) + 3, '14c: the list is drawn ' + drawn.renders + ' times in ' + Math.round(drawn.took) + ' ms of run (at most every 400 ms, once at the end)');

    // ---- 8: speed ----
    console.log('[speed]');
    const speed = await page.evaluate(() => { const s = btTcState(); return { max: s.maxSliceMs, steps: s.steps, cached: s.cached }; });
    check(speed.cached >= 6 && speed.max < 50, 'no step above 50 ms: ' + speed.max.toFixed(1) + ' ms over ' + speed.steps + ' steps, ' + speed.cached + ' units');

    // ---- 9: no sideways scroll at 1366 and 1920, screenshots ----
    console.log('[layout]');
    await page.click('#tc-seg-faults');
    for (const [w, h] of [[1920, 1080], [963, 918], [1366, 768]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.evaluate(() => { _btTree.sel = null; if (_btTree.view) _btTree.view.update(_btTree.units, ''); btTcSetMode('graph'); btTcSetMode('faults'); }); // a small window has no tree
      await page.waitForFunction(() => !document.getElementById('tc-progress'), null, { timeout: 20000 });
      await sleep(400);
      const over = await page.evaluate(() => {
        const panel = document.getElementById('tc-panel');
        const table = document.getElementById('tc-table').getBoundingClientRect();
        const cells = [...document.querySelectorAll('#tc-table td, #tc-table th')].filter((td) => td.scrollWidth > td.clientWidth + 1).length;
        return { doc: document.documentElement.scrollWidth - window.innerWidth, panel: panel.scrollWidth - panel.clientWidth, tableRight: table.right, win: window.innerWidth, clipped: cells };
      });
      check(over.doc <= 1 && over.panel <= 1 && over.tableRight <= over.win, w + ' px: no sideways scroll (doc ' + over.doc + ', panel ' + over.panel + ', table right ' + Math.round(over.tableRight) + ')');
      check(over.clipped === 0, w + ' px: no text of the table is cut off: ' + over.clipped);
      if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '2026-12-23-checks-list-' + w + '.png'), fullPage: true });
    }

    // a period that starts in the year before names both years
    const period = await page.evaluate(() => {
      const first = document.querySelector('#tc-table tr.tc-row');
      const result = btTcState().cache[first.getAttribute('data-tc-key')].results[Number(first.getAttribute('data-tc-index'))];
      const start = result.periodStart;
      result.periodStart = new Date(2025, 11, 19).getTime();
      document.querySelector('[data-tc-filter="all"]').click();
      const text = document.querySelector('#tc-table tr.tc-row .tc-how').innerText;
      result.periodStart = start;
      return text;
    });
    check(/Dec 19, 2025 to Nov 20, 2026/.test(period), 'a period over two years names both years: ' + period.replace(/\n/g, ' '));

    // ---- 10: a box is judged only while its CONFIRMED air handler runs; a link that is saved later judges the box again ----
    console.log('[air handler of a box]');
    const boxFormula = async () => page.evaluate(async () => {
      btTcSetMode('graph');
      btTcSetMode('faults');
      await new Promise((r) => setTimeout(r, 1500));
      const cache = btTcState().cache;
      const key = Object.keys(cache).filter((k) => /VAV-1$/.test(k))[0];
      return cache[key].results.filter((r) => r.id.indexOf('vav-') === 0).map((r) => r.formula || '').join(' ');
    });
    const noLink = await boxFormula();
    check(/VAV Check proof/.test(noLink) && !/while the air handler runs/.test(noLink), '10: no confirmed air handler: every hour of the box is judged');
    await page.evaluate((pid) => sset('en_bas_airsource_' + pid, { v: 1, savedAt: '2026-12-23T12:00:00.000Z', links: { 'Synth Hall||Room 103 - VAV-1': { source: 'Room 101 - AHU-A', basis: 'confirmed', from: 'Test list', by: 'Tester', at: '2026-12-23T12:00:00.000Z' } } }), PID);
    check(/while the air handler runs/.test(await boxFormula()), '10: after the link is saved the box is judged only while its air handler runs');
    check(S.pageErrors.length === 0 && S.errors.length === 0, 'no console or page error (' + S.pageErrors.concat(S.errors).slice(0, 3).join(' | ') + ')');
  } finally {
    await S.close();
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
  console.log('[trend checks page] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
