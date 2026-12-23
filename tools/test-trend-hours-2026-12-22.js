// tools/test-trend-hours-2026-12-22.js - Trend Graphs: hour ranges, the program update line, the last sample text in the tree, areas from the zip path (backlog 313fcb3d, build 3b).
// Real headless Chromium, the real site files. SYNTHETIC units made in the page (made-up names). No file is committed or written.
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-trend-hours-2026-12-22.js
'use strict';
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, sleep, PID } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = c.makeChecker();
const SHOT_DIR = process.env.TH_SHOT_DIR || '';

const START = Date.UTC(2026, 10, 20, 12, 0);
const STEP = 60 * 60000;
const UPDATE = START + 200 * STEP; // inside the last week of the data

async function main(srv) {
  const S = await lib.openApp('trend-hours', REPO, srv.base);
  const page = S.page;
  try {
    page.setDefaultTimeout(15000);
    await S.restore(seed.buildBackup());
    await c.enter(S);
    const cdp = await S.ctx.newCDPSession(page);
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Chicago' });
    await page.setViewportSize({ width: 1920, height: 1080 });

    // ---- synthetic units: BOX-1 and BOX-3 have a zip path, BOX-2 has none (its area is in the Equipment Matrix), Wide Hall has no path and no update time ----
    await page.evaluate(async (sp) => {
      const data = { buildings: {} };
      async function addUnit(bk, bname, tag, count, zipPath) {
        const t = [];
        const y = [];
        for (let i = 0; i < count; i++) {
          t.push(sp.start + i * sp.step);
          y.push(70 + (i % 7));
        }
        const points = [{ name: 'Zone Temp', t, y }, { name: 'Effective Heating Setpoint', t: t.slice(), y: y.map(() => 70) }];
        data.buildings[bk] = data.buildings[bk] || { name: bname, equipment: {} };
        data.buildings[bk].equipment[tag] = {
          label: tag,
          graph: { points: points.map((p) => ({ name: p.name, first: p.t[0], last: p.t[p.t.length - 1], n: p.t.length })) },
        };
        if (zipPath) data.buildings[bk].equipment[tag].graph.path = zipPath;
        await btGraphPut(btGraphKey(sp.pid, bk, tag), { tag, label: tag, points });
      }
      await addUnit('b1', 'Test Hall', 'BOX-1', 240, 'Synth Site / Test Hall / Wing A / Room 101 / BOX-1');
      await addUnit('b1', 'Test Hall', 'BOX-2', 240, '');
      await addUnit('b1', 'Test Hall', 'BOX-3', 100, 'Synth Site / Test Hall / Wing A / Room 102 / BOX-3');
      await addUnit('b2', 'Wide Hall', 'ZN-01', 240, '');
      await addUnit('b2', 'Wide Hall', 'ZN-02', 240, '');
      window.sset('en_bas_' + sp.pid, data);
      window.sset('en_eqmatrix_' + sp.pid, {
        rows: [{ equipName: 'BOX-2', building: 'Test Hall', bacnetLocation: '/Synth Site/Test Hall/Wing B' }],
        importedAt: null,
        buildings: [],
      });
      window.sset('en_bas_vavcheck_' + sp.pid, { version: 1, buildings: { 'Test Hall': { reports: [], programUpdatedAt: sp.update, trends: {} } } });
    }, { pid: PID, start: START, step: STEP, update: UPDATE });
    await page.click('[data-sidebar-id="trendgraphs"]');
    await page.evaluate(() => { localStorage.removeItem('ch_trendgraphs_tree'); localStorage.removeItem('ch_trendgraphs_tree_open'); _btG = null; btRenderTrendGraphsPage(); });
    await page.waitForSelector('#tgt-tree .bt-row');
    await page.waitForSelector('#tg-charts canvas.tg-cv');

    const rows = () => page.evaluate(() => [...document.querySelectorAll('#tgt-tree [role=treeitem]')].map((r) => ({ t: r.querySelector('.bt-label').textContent, id: r.getAttribute('data-id') })));
    const openAll = async () => {
      for (let i = 0; i < 8; i++) {
        const closed = await page.$('#tgt-tree [aria-expanded=false] [data-act=toggle]');
        if (!closed) return;
        await closed.click();
      }
    };
    const clickRow = async (label) => {
      await openAll();
      const found = (await rows()).find((r) => r.t === label);
      if (!found) throw new Error('no tree row "' + label + '"');
      await page.click('#tgt-tree [data-id="' + found.id.replace(/"/g, '\\"') + '"] .bt-label');
      await sleep(700);
    };
    const options = () => page.evaluate(() => [...document.querySelectorAll('#tg-preset option')].map((o) => o.value + '=' + o.textContent));
    const choose = async (id) => {
      await page.selectOption('#tg-preset', id);
      await sleep(400);
    };
    const win = () => page.evaluate(() => [_btG.t0, _btG.t1]);
    const lastSample = START + 239 * STEP;

    // ---- C and D: the tree ----
    console.log('[tree]');
    const nodes = await page.evaluate(() => {
      const out = [];
      (function walk(list) { list.forEach((n) => { out.push({ kind: n.kind, label: n.label, path: n.path, note: n.note, hint: n.hint }); walk(n.children); }); })(BasTree.build(_btTree.units, { order: 'natural' }));
      return out;
    });
    const unitPaths = nodes.filter((n) => n.kind === 'unit').map((n) => n.path).sort();
    check(JSON.stringify(unitPaths) === JSON.stringify([
      'Synth Site / Test Hall / Wing A / Room 101 / BOX-1',
      'Synth Site / Test Hall / Wing A / Room 102 / BOX-3',
      'Synth Site / Test Hall / Wing B / BOX-2',
      'Synth Site / Wide Hall / ZN-01',
      'Synth Site / Wide Hall / ZN-02',
    ]), 'site, building, area and unit come from the zip path first; BOX-2 has no path and keeps its Equipment Matrix area; the units without a path sit under the same site: ' + unitPaths.join(' | '));
    check(nodes.filter((n) => n.kind === 'site').length === 1 && nodes.filter((n) => n.kind === 'building' && n.label === 'Test Hall').length === 1, 'mixed case: one site node and ONE "Test Hall" node although only some of its units have a path');
    const box3 = nodes.find((n) => n.label === 'BOX-3');
    const box1 = nodes.find((n) => n.label === 'BOX-1');
    const mdyOf = (ms) => page.evaluate((m) => btGMdy(m), ms);
    check(box3.note === (await mdyOf(START + 99 * STEP)) && box1.note === '' && nodes.filter((n) => n.label === 'BOX-2' || /^ZN/.test(n.label)).every((n) => n.note === ''), 'last sample: only the unit that ends more than a day before the newest unit of its building has the date: "' + box3.note + '"');
    check(/^First sample \d\d\/\d\d\/\d{4} \d\d:\d\d, last sample \d\d\/\d\d\/\d{4} \d\d:\d\d$/.test(box3.hint) && /^First sample/.test(box1.hint), 'the row title gives the first and the last sample: "' + box3.hint + '"');
    await page.evaluate(() => { document.querySelectorAll('#tgt-tree [data-act=toggle]').forEach(() => {}); });
    const plain = await page.evaluate(() => {
      const nodesOf = BasTree.build([{ key: 'a', parts: ['S', 'B'], program: 'U1', status: 'pass' }], {});
      const html = BasTree.html(nodesOf, { open: { 'p:S': true, 'p:S/B': true } });
      return { hasNote: html.indexOf('bt-note') >= 0, title: /title="S \/ B \/ U1"/.test(html) };
    });
    check(!plain.hasNote && plain.title, 'a unit with no note or hint (VAV Check, Equipment Matrix) draws as before: no note, the title is the path');

    // ---- A: the ranges ----
    console.log('[ranges]');
    await clickRow('BOX-1');
    let opts = await options();
    check(JSON.stringify(opts.map((o) => o.split('=')[0])) === JSON.stringify(['hours6', 'update', 'day', 'week', 'month', 'year', 'all', 'custom']) && opts[0] === 'hours6=Last 6 hours' && opts[1] === 'update=Since the update', 'ranges: "Last 6 hours" first, "Since the update" next, then the old ones: ' + opts.join(' | '));
    await choose('hours6');
    let w = await win();
    check(w[1] === lastSample && w[1] - w[0] === 6 * STEP, 'Last 6 hours ends on the last sample of the shown points and is 6 hours wide');
    check((await page.evaluate(() => _btG.panes.every((p) => p.updateMarks.length === 0))), 'the update is outside the 6 hour window: no line');
    await choose('update');
    w = await win();
    check(w[0] === UPDATE && w[1] === lastSample && (await page.evaluate(() => _btG.preset)) === 'update', 'Since the update starts at the program update time and ends on the last sample');
    let marks = await page.evaluate(() => _btG.panes.map((p) => p.updateMarks));
    check(marks.length >= 1 && marks.every((m) => m.length === 1 && m[0].at === UPDATE), 'the line is on the one chart (' + marks.length + ' chart)');
    check(/^Program updated 11\/28\/2026 14:00$/.test(marks[0][0].label), 'the label: "' + marks[0][0].label + '"');
    await choose('week');
    marks = await page.evaluate(() => ({ marks: _btG.panes.map((p) => p.updateMarks), v0: _btG.v0, v1: _btG.v1, left: _btG.plotLeft, right: _btG.plotRight, w: _btG.width }));
    const plotW = marks.w - marks.left - marks.right;
    const expectX = Math.round(marks.left + ((UPDATE - marks.v0) / (marks.v1 - marks.v0)) * plotW) + 0.5;
    check(marks.marks.every((m) => m.length === 1 && Math.abs(m[0].x - expectX) < 0.01), 'the line stands at the time of the update on the time axis (x ' + marks.marks[0][0].x + ', expected ' + expectX + ')');
    const pixel = await page.evaluate(() => {
      const cv = document.querySelector('#tg-charts canvas.tg-cv');
      const dpr = window.devicePixelRatio || 1;
      const x = Math.round(_btG.panes[0].updateMarks[0].x * dpr);
      const ctx2 = cv.getContext('2d');
      const column = (cx) => Array.from(ctx2.getImageData(cx, 0, 1, cv.height).data).join(',');
      return { line: column(x), beside: column(x + 9) };
    });
    check(JSON.stringify(pixel.line) !== JSON.stringify(pixel.beside), 'the canvas shows the line (pixel on the line differs from the pixel beside it)');
    await choose('day');
    check(await page.evaluate(() => _btG.panes.every((p) => p.updateMarks.length === 0)), 'Last day: the update is before the window: no line');

    // ---- B: no match, no line ----
    console.log('[no match]');
    await clickRow('Wide Hall');
    opts = await options();
    check(!opts.some((o) => /^update=/.test(o)) && (await page.evaluate(() => _btG.panes.every((p) => p.updateMarks.length === 0))), 'a building that VAV Check has no time for: no "Since the update", no line');
    await page.evaluate((pid) => { window.sset('en_bas_vavcheck_' + pid, { version: 1, buildings: { 'Other Building': { reports: [], programUpdatedAt: Date.UTC(2026, 10, 28, 20, 0), trends: {} } } }); }, PID);
    await clickRow('BOX-1');
    opts = await options();
    check(!opts.some((o) => /^update=/.test(o)) && (await page.evaluate(() => _btG.panes.every((p) => p.updateMarks.length === 0))), 'a VAV Check building name that matches no building of the project: no range, no line (no guess)');
    await page.evaluate((pid) => {
      const bas = window.sget('en_bas_' + pid, {});
      bas.buildingAliases = { [btNormalize('Other Building')]: 'b1' };
      window.sset('en_bas_' + pid, bas);
    }, PID);
    await clickRow('BOX-2');
    await clickRow('BOX-1');
    opts = await options();
    check(opts.some((o) => /^update=/.test(o)), 'a saved building alias (the loader alias) matches the VAV Check building: the range is there');
    await page.evaluate((sp) => { window.sset('en_bas_vavcheck_' + sp.pid, { version: 1, buildings: { 'Test Hall': { reports: [], programUpdatedAt: sp.update, trends: {} } } }); }, { pid: PID, update: UPDATE });

    // ---- E: area and room with the unit name ----
    console.log('[names]');
    await clickRow('Test Hall');
    const legend = await page.evaluate(() => [...document.querySelectorAll('#tg-charts .tg-leg')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
    check(legend.some((l) => l.indexOf('Wing A / Room 101 / BOX-1 Zone Temp') === 0) && legend.some((l) => l.indexOf('Wing B / BOX-2 Zone Temp') === 0), 'the line names keep area and room with the unit name: ' + legend.slice(0, 3).join(' | '));
    await clickRow('BOX-1');
    const unitText = await page.evaluate(() => ({ line: document.getElementById('tg-unitline').firstChild.textContent.trim(), titles: document.querySelectorAll('#tg-charts .tg-title').length }));
    check(/(^|\/ )Wing A \/ Room 101 \/ BOX-1$/.test(unitText.line) && unitText.titles === 0, 'the name line above the chart has the unit with area and room, and the chart has no title: "' + unitText.line + '"');

    // ---- D: the zip store writes the path, a store with no path keeps it ----
    console.log('[store]');
    const stored = await page.evaluate(async (pid) => {
      const series = [{ name: 'Zone Temp', header: 'Zone Temp', t: [1000, 2000, 3000], y: [70, 71, 72], bad: 0 }];
      const done = (spec) => new Promise((res, rej) => btImportTrendZipUnits([spec], pid, { onComplete: res, onError: rej }));
      await done({ series, bldgId: 'b3', bldgName: 'Third Hall', tag: 'BOX-9', unitPath: 'Synth Site / Third Hall / Wing C / BOX-9' });
      const first = btGetData(pid).buildings.b3.equipment['BOX-9'].graph.path;
      await done({ series, bldgId: 'b3', bldgName: 'Third Hall', tag: 'BOX-9' });
      const second = btGetData(pid).buildings.b3.equipment['BOX-9'].graph.path;
      return { first, second };
    }, PID);
    check(stored.first === 'Synth Site / Third Hall / Wing C / BOX-9' && stored.second === stored.first, 'btImportTrendZipUnits saves the path with the graph meta; a store with no path keeps it: "' + stored.first + '"');

    if (SHOT_DIR) {
      for (const [wd, ht] of [[1920, 1080], [1366, 768]]) {
        await page.setViewportSize({ width: wd, height: ht });
        await clickRow('BOX-1');
        await choose('update');
        await page.screenshot({ path: path.join(SHOT_DIR, '2026-12-22-hours-update-line-' + wd + '.png'), fullPage: true });
        await choose('hours6');
        await page.screenshot({ path: path.join(SHOT_DIR, '2026-12-22-hours-last6-' + wd + '.png'), fullPage: true });
      }
    }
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
  console.log('[trend hours] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
