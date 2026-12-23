// tools/test-trend-unit-view-2026-12-22.js - the Trend Graphs page shows a unit so that it reads correctly with one click (backlog 313fcb3d, build 3).
// Real headless Chromium, the real site files. SYNTHETIC units made in the page (made-up names): one VAV box, one air handler, one unit with 20 points,
// an area (building) with 14 zones where one zone has the value 999. No file is committed or written.
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-trend-unit-view-2026-12-22.js
'use strict';
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, sleep, PID } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = c.makeChecker();
const SHOT_DIR = process.env.TU_SHOT_DIR || '';

const START = Date.UTC(2026, 10, 20, 12, 0);
const STEP = 60 * 60000;

async function main(srv) {
  const S = await lib.openApp('trend-unit-view', REPO, srv.base);
  const page = S.page;
  try {
    page.setDefaultTimeout(15000);
    await S.restore(seed.buildBackup());
    await c.enter(S);
    const cdp = await S.ctx.newCDPSession(page);
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Chicago' });
    await page.setViewportSize({ width: 1920, height: 1080 });

    // ---- the synthetic units: each point is [name, kind of samples] ----
    await page.evaluate(async (sp) => {
      const data = { buildings: {} };
      const sample = (kind, i) => {
        if (kind === 'onoff') return Math.floor(i / 24) % 2;
        if (kind === 'req') return i % 4;
        if (kind === 'pct') return (i * 7) % 100;
        if (kind === 'sp') return 72;
        if (kind === 'static') return 1.2 + (i % 5) / 10;
        if (kind === 'flow') return 200 + (i % 9) * 10;
        if (kind === 'temp') return 70 + (i % 7);
        if (kind === 'sat') return 55 + (i % 9);
        return 50 + (i % 11);
      };
      async function addUnit(bk, bname, tag, points, special) {
        const recPoints = points.map((pt) => {
          const t = [];
          const y = [];
          for (let i = 0; i < 240; i++) {
            t.push(sp.start + i * sp.step);
            let v = sample(pt[1], i);
            if (special && special.name === pt[0] && i >= 200 && i < 210) v = special.value;
            y.push(v);
          }
          return { name: pt[0], t, y };
        });
        data.buildings[bk] = data.buildings[bk] || { name: bname, equipment: {} };
        data.buildings[bk].equipment[tag] = {
          label: tag,
          graph: { points: recPoints.map((p) => ({ name: p.name, first: p.t[0], last: p.t[p.t.length - 1], n: p.t.length })) },
        };
        await btGraphPut(btGraphKey(sp.pid, bk, tag), { tag, label: tag, points: recPoints });
      }
      await addUnit('b1', 'Test Hall', 'BOX-1', [
        ['Heating Control Loop', 'pct'], ['Damper Position', 'pct'], ['Zone Airflow Set Point', 'flow'], ['Flow Input', 'flow'],
        ['Supply Temperature', 'sat'], ['Discharge Air Heating Setpoint', 'sp'], ['Zone Temp', 'temp'], ['Effective Cooling Setpoint', 'sp'],
        ['Effective Heating Setpoint', 'sp'], ['Zone Run Requests', 'req'], ['Heating Stage 1', 'onoff'], ['Cooling Control Loop', 'pct'],
      ]);
      await addUnit('b1', 'Test Hall', 'AHU-A', [
        ['Supply Fan Status', 'onoff'], ['Heating Valve', 'pct'], ['Return Air Temperature', 'temp'], ['Supply Duct Static Set Point', 'static'],
        ['Supply Fan VFD Speed', 'pct'], ['Supply Air Temperature', 'sat'], ['Mixed Air Temperature', 'temp'], ['Supply Duct Static Pressure', 'static'],
        ['Outside Air Temperature', 'temp'], ['Cooling Valve', 'pct'], ['Outside Air Damper', 'pct'], ['Supply Air Temperature Set Point', 'sp'],
      ]);
      await addUnit('b1', 'Test Hall', 'BIG-1', [
        ['Heating Stage 1', 'onoff'], ['Cooling Stage 1', 'onoff'], ['Alarm Trend', 'onoff'], ['Exhaust Fan Status', 'onoff'], ['Supply Fan Status', 'onoff'],
        ['Return Air Damper', 'pct'], ['Outside Air Damper', 'pct'], ['Cooling Valve', 'pct'], ['Heating Valve', 'pct'], ['Exhaust Fan 1 VFD Speed', 'pct'],
        ['Outside Air Temperature', 'temp'], ['Mixed Air Temperature', 'temp'], ['Return Air Temperature', 'temp'], ['Supply Fan VFD Speed', 'pct'],
        ['Ventilation CFM Set Point', 'flow'], ['Outside Air CFM', 'flow'], ['Supply Duct Static Set Point', 'static'], ['Supply Duct Static Pressure', 'static'],
        ['Supply Air Temperature Set Point', 'sp'], ['Supply Air Temperature', 'sat'],
      ]);
      await addUnit('b1', 'Test Hall', 'COIL-1', [['Cooling Set Point', 'sp'], ['Supply Air Temperature', 'sat']]);
      for (let i = 1; i <= 14; i++) {
        const tag = 'ZN-' + (i < 10 ? '0' : '') + i;
        await addUnit('b2', 'Wide Hall', tag, [['Zone Temp', 'temp']], i === 7 ? { name: 'Zone Temp', value: 999 } : null);
      }
      window.sset('en_bas_' + sp.pid, data);
    }, { pid: PID, start: START, step: STEP });
    await page.click('[data-sidebar-id="trendgraphs"]');
    await page.evaluate(() => { localStorage.removeItem('ch_trendgraphs_tree'); localStorage.removeItem('ch_trendgraphs_tree_open'); _btG = null; btRenderTrendGraphsPage(); });
    await page.waitForSelector('#tgt-tree .bt-row');
    await page.waitForSelector('#tg-charts canvas.tg-cv');

    const rows = () => page.evaluate(() => [...document.querySelectorAll('#tgt-tree [role=treeitem]')].map((r) => ({ t: r.querySelector('.bt-label').textContent, id: r.getAttribute('data-id') })));
    const clickRow = async (label) => {
      const found = (await rows()).find((r) => r.t === label);
      if (!found) throw new Error('no tree row "' + label + '"');
      await page.click('#tgt-tree [data-id="' + found.id.replace(/"/g, '\\"') + '"] .bt-label');
      await sleep(700);
    };
    // the chart as the user reads it: [{ title, titleCount, lines: [point names], scales: [{ id, lines }], lanes: [point names], yr, common, colors }]
    const panes = () => page.evaluate(() => {
      const s = btGraphState();
      const nameOf = {};
      s.points.forEach((p) => (nameOf[p.key] = p.name));
      return s.panes.map((p) => ({
        title: p.label,
        titleCount: document.querySelectorAll('#tg-charts .tg-title').length,
        lines: p.series.map((x) => nameOf[x.key]),
        scales: p.scales.map((sc) => ({ id: sc.id, yr: sc.yr, lines: sc.keys.map((k) => nameOf[k]) })),
        lanes: p.series.filter((x) => x.lane).map((x) => nameOf[x.key]),
        common: p.common,
        colors: p.series.map((x) => x.color + '|' + x.dash),
      }));
    });
    const noteText = () => page.evaluate(() => { const e = document.getElementById('tg-tree-text'); return e ? e.innerText.replace(/\s+/g, ' ').trim() : ''; });
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

    // ---- A: a VAV box, one click ----
    console.log('[box]');
    await clickRow('BOX-1');
    let p = await panes();
    check(p.length === 1 && p[0].title === '' && p[0].titleCount === 0 && !(await page.evaluate(() => /Other points/.test(document.getElementById('tg-charts').innerText))), 'box: ONE chart, no chart title, no "Other points": ' + p.length + ' chart');
    check(p[0].lines.length === 12, 'box: all 12 points are on the chart (' + p[0].lines.length + ')');
    check(same(p[0].scales.map((sc) => sc.id), ['temperature', 'flow', 'percent', 'request']), 'box: one value scale for each kind, in the fixed order: ' + p[0].scales.map((sc) => sc.id).join(' | '));
    const sortedScale = (i) => p[0].scales[i].lines.slice().sort();
    check(same(sortedScale(0), ['Discharge Air Heating Setpoint', 'Effective Cooling Setpoint', 'Effective Heating Setpoint', 'Supply Temperature', 'Zone Temp']), 'box: all temperatures and their set points on one temperature scale: ' + p[0].scales[0].lines.join(', '));
    check(same(sortedScale(1), ['Flow Input', 'Zone Airflow Set Point']), 'box: the airflow with its airflow set point on the airflow scale: ' + p[0].scales[1].lines.join(', '));
    check(same(sortedScale(2), ['Cooling Control Loop', 'Damper Position', 'Heating Control Loop']), 'box: the damper and the two loops on the percent scale: ' + p[0].scales[2].lines.join(', '));
    check(same(p[0].scales[3].lines, ['Zone Run Requests']) && same(p[0].lanes, ['Heating Stage 1']) && p[0].lines[p[0].lines.length - 1] === 'Heating Stage 1', 'box: the requests have their own scale, the on/off point is the lane, last');
    check(new Set(p[0].colors).size === p[0].colors.length, 'box: no color + line style twice on the chart');
    check(p[0].lines.indexOf('Zone Temp') < p[0].lines.indexOf('Effective Heating Setpoint') && p[0].lines.indexOf('Zone Temp') < p[0].lines.indexOf('Supply Temperature'), 'box: the zone temperature comes first');
    check((await noteText()) === '', 'box: no limit line');

    // ---- A: an air handler ----
    console.log('[air handler]');
    await clickRow('AHU-A');
    p = await panes();
    check(p.length === 1 && p[0].titleCount === 0 && p[0].lines.length === 12, 'air handler: ONE chart with all 12 points, no chart title (' + p.length + ' chart, ' + p[0].lines.length + ' lines)');
    const idsOf = p[0].scales.map((sc) => sc.id);
    check(same(idsOf.slice(0, 2), ['temperature', 'static']) && idsOf.indexOf('percent') > 1 && same(p[0].lanes, ['Supply Fan Status']), 'air handler: the scales start with the supply air (temperature), then static pressure; the fan status is the lane: ' + idsOf.join(' | '));
    const sortedAhu = (id) => p[0].scales.find((sc) => sc.id === id).lines.slice().sort();
    check(same(sortedAhu('temperature'), ['Mixed Air Temperature', 'Outside Air Temperature', 'Return Air Temperature', 'Supply Air Temperature', 'Supply Air Temperature Set Point']) && same(sortedAhu('static'), ['Supply Duct Static Pressure', 'Supply Duct Static Set Point']), 'air handler: all air temperatures on one scale; the static pressure with its set point on its own scale');
    check(['Cooling Valve', 'Heating Valve', 'Outside Air Damper'].every((n) => sortedAhu('percent').indexOf(n) >= 0), 'air handler: the valves and the damper are on the percent scale: ' + sortedAhu('percent').join(', '));
    const tempScale = p[0].scales.find((sc) => sc.id === 'temperature');
    const staticScale = p[0].scales.find((sc) => sc.id === 'static');
    check(tempScale.yr[1] < 80 && staticScale.yr[1] < 5, 'air handler: the supply temperature is not on a scale of another range (temperature ' + tempScale.yr.map((v) => v.toFixed(1)).join(' to ') + ', static pressure ' + staticScale.yr.map((v) => v.toFixed(1)).join(' to ') + ')');

    // ---- a set point of a coil with no zone temperature in the unit is not called a zone temperature ----
    await clickRow('COIL-1');
    p = await panes();
    check(p.length === 1 && same(p[0].lines.slice().sort(), ['Cooling Set Point', 'Supply Air Temperature']) && p[0].scales.length === 1 && p[0].scales[0].id === 'temperature', 'a coil set point with no zone temperature is a temperature line on the one chart, not a zone temperature: ' + p[0].lines.join(' | '));

    // ---- B: a unit with more than 12 points ----
    console.log('[unit with 20 points]');
    await clickRow('BIG-1');
    let shown = await page.evaluate(() => btGraphState().selected.map((k) => k.split('|').slice(3).join('|')));
    const text1 = await noteText();
    check(shown.length === 20 && text1 === '', 'a unit of 20 points shows ALL 20 points and no "points are shown" line (' + shown.length + ' points, line "' + text1 + '")');
    check(await page.evaluate(() => !document.getElementById('tg-tree-next') && !document.getElementById('tg-tree-prev')), 'no page button');
    p = await panes();
    check(p.length === 1 && p[0].lines.length === 20 && p[0].lanes.length === 5, 'all 20 points are drawn on ONE chart: 15 lines and 5 on/off lanes (' + p[0].lines.length + ' lines, ' + p[0].lanes.length + ' lanes)');
    check((await page.evaluate(() => [...document.querySelectorAll('#tgt-tree [role=treeitem][aria-selected=true]')].map((r) => r.querySelector('.bt-label').textContent)))[0] === 'BIG-1', 'the tree row stays selected');
    const spMissing = shown.filter((n) => /Set ?point|Set Point/i.test(n)).filter((n) => {
      const reading = n.replace(/ Set Point| Setpoint/, '').replace('Static', 'Static Pressure').replace('Ventilation CFM', 'Outside Air CFM');
      return shown.indexOf(reading) < 0 && shown.indexOf(n.replace(/ Set Point| Setpoint/, '')) < 0;
    });
    check(spMissing.length === 0, 'every set point has its reading (' + spMissing.join(', ') + ')');

    // ---- C: a building click, one scale, the zone with 999 ----
    console.log('[building with 14 zones]');
    await clickRow('Wide Hall');
    p = await panes();
    const t14 = await noteText();
    check(t14 === 'Zone temperatures: 14.' && p.length === 1 && p[0].lines.length === 14 && p[0].titleCount === 0, 'a building click: all 14 zones on ONE chart with no title: ' + p[0].lines.length + ' lines / "' + t14 + '"');
    check(p[0].scales.length === 1 && p[0].common, 'the zones have one common Y scale (' + p[0].scales[0].yr.map((v) => v.toFixed(1)).join(' to ') + ')');
    check(p[0].scales[0].yr[1] < 90 && p[0].scales[0].yr[0] > 60, 'the zone with 999 does not flatten the others (the range is not near 999)');
    const flag = await page.evaluate(() => document.getElementById('tg-sum').textContent.replace(/\s+/g, ' '));
    check(/Off the common scale: 1 unit/.test(flag) && flag.indexOf('ZN-07: 10 samples at 999') >= 0, 'the zone off the scale is flagged with its value: "' + flag.slice(flag.indexOf('Off the common')) + '"');
    const real999 = await page.evaluate(() => _btG.points.filter((pt) => pt.unit === 'ZN-07')[0].y.filter((v) => v === 999).length);
    check(real999 === 10, 'the value 999 is still in the data (' + real999 + ' samples)');
    check(await page.evaluate(() => document.getElementById('tg-tree-note') !== null), 'the tree line stays with the flag');
    await clickRow('BOX-1');
    check(!(await page.evaluate(() => /Off the common scale/.test(document.getElementById('tg-sum').innerText))) && (await panes()).every((x) => !x.common), 'a unit click ends the common scale and its flag');

    // ---- D: the empty text ----
    console.log('[empty text]');
    await page.evaluate(() => { _btG.selected = {}; btTreeManualChange(); btGraphBuildCharts(); });
    let empty = await page.evaluate(() => document.getElementById('tg-charts').innerText.trim());
    check(empty === 'Click a unit in the tree, or choose points with Select.', 'tree shown, no point: "' + empty + '"');
    await page.click('#tg-tree-toggle');
    await sleep(500);
    empty = await page.evaluate(() => document.getElementById('tg-charts').innerText.trim());
    check(empty === 'Choose points with Select.', 'tree hidden, no point: "' + empty + '"');
    await page.click('#tg-tree-toggle');
    await sleep(400);

    // ---- E: one date form ----
    console.log('[dates]');
    await clickRow('BOX-1');
    const dates = await page.evaluate(() => ({
      range: document.getElementById('tg-range').textContent,
      sum: document.getElementById('tg-sum').innerText,
      leg: document.querySelector('#tg-unitline small').textContent,
    }));
    const mdy = /\d\d\/\d\d\/\d{4}/;
    check(mdy.test(dates.range) && mdy.test(dates.sum) && mdy.test(dates.leg) && !/\d\d-[A-Z][a-z]{2}-\d{4}/.test(dates.range + dates.sum + dates.leg), 'the graph header, the Data line and the legend use one date form (month/day/year): "' + dates.range + '" | "' + dates.leg + '"');

    // ---- F: no limit message: a tick in Select is never refused ----
    console.log('[no limit message]');
    await clickRow('Wide Hall');
    await page.click('#tg-select');
    await page.evaluate(() => { [...document.querySelectorAll('#tg-list .tg-row input')].filter((i) => !i.checked)[0].click(); });
    await sleep(400);
    const afterTick = await page.evaluate(() => ({ text: document.getElementById('tg-sum').innerText, n: btGraphState().selected.length, data: /^Data:/.test(document.getElementById('tg-sum').innerText) }));
    check(afterTick.n === 15 && !/Up to \d+ points/.test(afterTick.text) && afterTick.data, 'a tick over 12 points is accepted: 15 selected, no limit message, the Data line stays');
    await page.keyboard.press('Escape');

    if (SHOT_DIR) {
      for (const [w, h] of [[1920, 1080], [1366, 768]]) {
        await page.setViewportSize({ width: w, height: h });
        await clickRow('BOX-1');
        await page.screenshot({ path: path.join(SHOT_DIR, '2026-12-22-unit-view-box-' + w + '.png'), fullPage: true });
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
  console.log('[trend unit view] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
