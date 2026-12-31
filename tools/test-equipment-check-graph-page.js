// tools/test-equipment-check-graph-page.js - the Graph tab of the "Equipment Check" page (part 2): the graph of the selected unit is drawn in the tab, one small
// chart for each kind of value on one time axis, one scale for each chart, one color for each line, the hover, the zoom, Templates, Export CSV, the point choice,
// the air handler filter, the zip folder panel, and a click that shows a change within 100 ms.
// Real headless Chromium, the real site files, SYNTHETIC units, samples and reports made at run time (made-up building and unit names).
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-equipment-check-graph-page.js
'use strict';
const fs = require('fs');
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, sleep, PID } = c;
const TMP = require('./tmp-root.js');
const F = require('./vav-check-fixture.js');
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = c.makeChecker();
const P = (S) => S.page;
const START = Date.UTC(2026, 10, 20, 12, 0);
const STEP = 60 * 60000;

function matrix() {
  const rows = [
    { id: 'Test Building||AHU-1', building: 'Test Building', equipName: 'AHU-1', category: 'ahu', bacnetLocation: '/Test District/Test Building/Roof' },
    { id: 'Test Building||R1 - VAV-1', building: 'Test Building', equipName: 'R1 - VAV-1', category: 'vav', bacnetLocation: '/Test District/Test Building/Wing A' },
    { id: 'Test Building||R2 - VAV-2', building: 'Test Building', equipName: 'R2 - VAV-2', category: 'vav', bacnetLocation: '/Test District/Test Building/Wing A' },
    { id: 'Test Building||R3 - VAV-3', building: 'Test Building', equipName: 'R3 - VAV-3', category: 'vav', bacnetLocation: '/Test District/Test Building/Wing A' },
    { id: 'Other Building||AHU-9', building: 'Other Building', equipName: 'AHU-9', category: 'ahu', bacnetLocation: '/Test District/Other Building/Roof' },
  ];
  return { rows, importedAt: '2026-12-01T00:00:00.000Z', buildings: ['Test Building', 'Other Building'] };
}

async function main(srv) {
  const dir = TMP.mkTmpDir('equipment-check-graph-page-');
  const backup = seed.buildBackup();
  backup['en_eqmatrix_' + PID] = matrix();
  // the air handler of two of the three boxes (R3 has none)
  backup['en_bas_airsource_' + PID] = { links: { 'Test Building||R1 - VAV-1': { source: 'AHU-1', basis: 'confirmed' }, 'Test Building||R2 - VAV-2': { source: 'AHU-1', basis: 'confirmed' } } };
  const S = await lib.openApp('equipment-check-graph-page', REPO, srv.base);
  try {
    P(S).setDefaultTimeout(15000);
    await S.restore(backup);
    await c.enter(S);
    const cdp = await S.ctx.newCDPSession(P(S));
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Chicago' });
    await P(S).setViewportSize({ width: 1920, height: 930 });

    // ---- the synthetic trend units: samples in the store of this browser, the unit list in the project data ----
    await P(S).evaluate(async (sp) => {
      const data = { buildings: {} };
      const sample = (kind, i) => {
        if (kind === 'onoff') return Math.floor(i / 24) % 2;
        if (kind === 'pct') return (i * 7) % 100;
        if (kind === 'flat') return 0;
        if (kind === 'static') return 1.2 + (i % 5) / 10;
        if (kind === 'flow') return 200 + (i % 9) * 10;
        if (kind === 'sp') return 72;
        if (kind === 'sat') return 55 + (i % 9);
        return 70 + (i % 7);
      };
      async function addUnit(tag, points) {
        const recPoints = points.map((pt) => {
          const t = [];
          const y = [];
          for (let i = 0; i < 240; i++) {
            t.push(sp.start + i * sp.step);
            y.push(sample(pt[1], i));
          }
          return { name: pt[0], t, y };
        });
        data.buildings.b1 = data.buildings.b1 || { name: 'Test Building', equipment: {} };
        data.buildings.b1.equipment[tag] = { label: tag, graph: { points: recPoints.map((p) => ({ name: p.name, first: p.t[0], last: p.t[p.t.length - 1], n: p.t.length })) } };
        await btGraphPut(btGraphKey(sp.pid, 'b1', tag), { tag, label: tag, points: recPoints });
      }
      await addUnit('AHU-1', [
        ['Supply Fan Status', 'onoff'], ['Supply Air Temperature', 'sat'], ['Return Air Temperature', 'temp'], ['Supply Duct Static Pressure', 'static'],
        ['Supply Fan VFD Speed', 'pct'], ['Cooling Valve', 'flat'], ['Supply Air Temperature Set Point', 'sp'],
      ]);
      await addUnit('R1 - VAV-1', [['Zone Temp', 'temp'], ['Damper Position', 'pct'], ['Zone Airflow', 'flow'], ['Effective Cooling Setpoint', 'sp'], ['Effective Heating Setpoint', 'sp']]);
      await addUnit('R3 - VAV-3', [['Zone Temp', 'temp'], ['Effective Cooling Setpoint', 'sp'], ['Effective Heating Setpoint', 'sp']]);
      window.sset('en_bas_' + sp.pid, data);
    }, { pid: PID, start: START, step: STEP });

    await P(S).click('[data-sidebar-id="equipcheck"]');
    await P(S).waitForSelector('#ec-count');
    await P(S).waitForFunction(() => { const s = ecState(); return s.data && s.data.graph && Object.keys(s.data.trendKeyOf).length >= 2; }, null, { timeout: 20000 });
    const unitIdOf = (name) => P(S).evaluate((n) => ecState().data.units.filter((u) => u.name === n)[0].id, name);
    const openUnit = async (name, noGraph) => {
      const id = await unitIdOf(name);
      await P(S).evaluate((i) => { const u = ecState().result.status[i].unit; ecSetSelection({ building: u.building, area: u.area, unitId: u.id }); ecSetTab('graph'); }, id);
      await P(S).waitForSelector(noGraph ? '#ec-graph h2' : '#ecg-wrap svg.ecg-svg');
    };

    console.log('[the graph of an air handler]');
    await openUnit('AHU-1');
    const ahu = await P(S).evaluate(() => ({
      charts: [...document.querySelectorAll('.ecg-chart')].map((g) => ({ id: g.getAttribute('data-chart'), lines: g.querySelectorAll('.ecg-line, .ecg-lane').length, title: g.querySelector('.ecg-title').textContent, ticks: g.querySelectorAll('.ecg-tick').length, plot: g.querySelector('.ecg-plot').getAttribute('height') })),
      button: !!document.getElementById('ec-open-graph'),
      text: document.getElementById('ec-graph').innerText,
      colors: [...document.querySelectorAll('.ecg-line, .ecg-lane')].map((p) => p.getAttribute('stroke') + '|' + p.getAttribute('stroke-dasharray')),
      axisLabels: document.querySelectorAll('#ecg-wrap .ecg-svg > text').length,
    }));
    check(!ahu.button && !/Open graph/.test(ahu.text), 'the graph is in the tab: no button to another page');
    check(ahu.charts.map((x) => x.id).join(',') === 'temperature,percent,static,onoff', 'one chart for each kind of value, in order: ' + ahu.charts.map((x) => x.id).join(','));
    check(ahu.charts.find((x) => x.id === 'temperature').lines === 3, 'the 3 temperature lines (2 readings and the set point) share one chart');
    check(new Set(ahu.colors).size === ahu.colors.length, 'every line has its own color (' + ahu.colors.length + ' lines, ' + new Set(ahu.colors).size + ' looks)');
    const plotH = Object.fromEntries(ahu.charts.map((x) => [x.id, Number(x.plot)]));
    check(plotH.percent < plotH.temperature || plotH.static > 0, 'sizes: ' + JSON.stringify(plotH));
    check(!/Program updated/i.test(await P(S).innerText('#ec-graph')) && (await P(S).locator('#ec-graph .ecg-svg text:has-text("Program updated")').count()) === 0, 'no "Program updated" text on the tab or the chart');
    // one scale for each chart: the tick labels of a chart stand in ONE column (the same x)
    const oneColumn = await P(S).evaluate(() => [...document.querySelectorAll('.ecg-chart')].filter((g) => g.getAttribute('data-chart') !== 'onoff').every((g) => new Set([...g.querySelectorAll('.ecg-tick')].map((t) => t.getAttribute('x'))).size <= 1));
    check(oneColumn, 'one scale for each chart: the labels of a chart stand in one column');
    const timeLabels = await P(S).evaluate(() => [...document.querySelectorAll('.ecg-svg > text.ecg-tick')].length);
    check(timeLabels >= 3, 'one time axis under the charts (' + timeLabels + ' labels)');
    const legend = await P(S).innerText('#ecg-points');
    check(/Supply Air Temperature/.test(legend) && /Supply Fan Status \(on\/off\)/.test(legend), 'each line has its name in the list of points');

    check(await P(S).evaluate(() => document.querySelectorAll('.ecg-chart g[clip-path] .ecg-line, .ecg-chart g[clip-path] .ecg-lane').length === document.querySelectorAll('.ecg-line, .ecg-lane').length), 'every line is cut at the edge of its plot (the sample before the window never shows left of the axis)');

    console.log('[hover]');
    const box = await P(S).locator('#ecg-wrap .ecg-svg').boundingBox();
    await P(S).mouse.move(box.x + box.width / 2, box.y + 100);
    await sleep(100);
    const tip = await P(S).evaluate(() => { const t = document.querySelector('.ecg-tip'); return { shown: !t.hidden, text: t.innerText, rows: t.querySelectorAll('.ecg-tip-row').length }; });
    check(tip.shown && tip.rows === 7 && /Supply Air Temperature/.test(tip.text) && /Supply Fan Status/.test(tip.text) && /\b(On|Off)\b/.test(tip.text), 'hover shows the time and every value: ' + tip.rows + ' rows');
    const crossVisible = await P(S).evaluate(() => document.querySelector('.ecg-cross').getAttribute('visibility'));
    check(crossVisible === 'visible', 'hover draws the cross line');
    await P(S).mouse.move(5, 5);

    console.log('[zoom, range, point choice]');
    const rangeText = () => P(S).innerText('#ecg-range');
    const r0 = await rangeText();
    await P(S).click('#ecg-zin');
    const r1 = await rangeText();
    await P(S).click('#ecg-zout');
    const r2 = await rangeText();
    await P(S).click('#ecg-zin');
    await P(S).click('#ecg-zin');
    await P(S).click('#ecg-reset');
    const r3 = await rangeText();
    check(r1 !== r0 && r2 !== r1 && r3 === r0, 'Zoom in and Zoom out change the range; Zoom reset brings it back: ' + [r0, r1, r2, r3].join(' | '));
    await P(S).selectOption('#ecg-preset', 'day');
    check((await rangeText()) !== r0 && /Nov/.test(await rangeText()), 'the Range list sets the window: ' + (await rangeText()));
    await P(S).click('#ecg-prev');
    const panned = await rangeText();
    check(panned !== r0, 'the earlier button moves the window: ' + panned);
    await P(S).click('#ecg-reset');
    const linesBefore = await P(S).locator('.ecg-line, .ecg-lane').count();
    await P(S).click('.ecg-chip:has-text("Cooling Valve")');
    check((await P(S).locator('.ecg-line, .ecg-lane').count()) === linesBefore - 1 && (await P(S).locator('.ecg-chip:has-text("Cooling Valve")').getAttribute('aria-pressed')) === 'false', 'a click on a name hides its line');
    const colorsAfter = await P(S).evaluate(() => [...document.querySelectorAll('.ecg-line, .ecg-lane')].map((p) => p.getAttribute('data-key').split('|').pop() + '=' + p.getAttribute('stroke')));
    const colorsBefore = ahu.colors;
    check(colorsAfter.length === colorsBefore.length - 1, 'one line less');
    await P(S).click('.ecg-chip:has-text("Cooling Valve")');
    const colorsBack = await P(S).evaluate(() => [...document.querySelectorAll('.ecg-line, .ecg-lane')].map((p) => p.getAttribute('stroke') + '|' + p.getAttribute('stroke-dasharray')));
    check(JSON.stringify(colorsBack) === JSON.stringify(colorsBefore), 'a line has the same color when it comes back (a filter never repaints the others)');

    console.log('[drag to zoom]');
    const b2 = await P(S).locator('#ecg-wrap .ecg-svg').boundingBox();
    await P(S).mouse.move(b2.x + 200, b2.y + 60);
    await P(S).mouse.down();
    await P(S).mouse.move(b2.x + 600, b2.y + 60, { steps: 5 });
    await P(S).mouse.up();
    check((await rangeText()) !== r0, 'a drag over the chart zooms to that time: ' + (await rangeText()));
    await P(S).click('#ecg-reset');

    console.log('[Templates]');
    await P(S).click('#ecg-templates');
    const menu = await P(S).innerText('#ecg-tplpanel');
    check(/Air handler overview/.test(menu) && /Zone temperature control/.test(menu) && /All zone temperatures/.test(menu), 'the menu lists the one unit templates and the many unit templates');
    check(await P(S).evaluate(() => { const b = [...document.querySelectorAll('#ecg-tplpanel button')].find((x) => /Air quality/.test(x.textContent)); return b && b.disabled; }), 'a template with no point in this unit is grey');
    await P(S).click('#ecg-tplpanel button:has-text("Fan and static pressure")');
    await sleep(100);
    const tpl = await P(S).evaluate(() => ({ note: document.getElementById('ecg-note').innerText, drawn: document.querySelectorAll('.ecg-line, .ecg-lane').length }));
    check(/Fan and static pressure: \d+ of \d+ points/.test(tpl.note) && tpl.drawn < linesBefore, 'a template shows its own points and says which: ' + tpl.note + ' (' + tpl.drawn + ' lines)');
    await P(S).click('#ecg-templates');
    await P(S).click('#ecg-tplpanel button:has-text("Unit overview")');
    check((await P(S).locator('.ecg-line, .ecg-lane').count()) === linesBefore, 'Unit overview shows the points of the unit again');

    console.log('[Export CSV]');
    const [download] = await Promise.all([P(S).waitForEvent('download'), P(S).click('#ecg-csv')]);
    const csvFile = path.join(dir, 'graph.csv');
    await download.saveAs(csvFile);
    const csv = fs.readFileSync(csvFile, 'utf8').split(/\r?\n/);
    check(csv[0].startsWith('Time,') && csv[0].split(',').length === 8 && /Supply Fan Status/.test(csv[0]) && csv.length > 20, 'the CSV has a Time column, a column for each drawn point and a row for each sample: ' + csv[0].slice(0, 90) + ' (' + csv.length + ' lines)');

    console.log('[a box, and a unit with no trend]');
    await openUnit('R1 - VAV-1');
    const box1 = await P(S).evaluate(() => [...document.querySelectorAll('.ecg-chart')].map((g) => g.getAttribute('data-chart')));
    check(box1.join(',') === 'temperature,percent,flow', 'a box: temperature, percent and airflow: ' + box1.join(','));
    await openUnit('R2 - VAV-2', true);
    check(/no trend file/.test(await P(S).innerText('#ec-graph')) && (await P(S).locator('#ecg-wrap').count()) === 0, 'a unit with no trend says so and draws no chart');

    console.log('[the air handler filter]');
    await P(S).click('#ec-tab-problems');
    check((await P(S).locator('#ec-air').count()) === 0, 'no boxes have a problem here, so the filter is not shown (it shows only when boxes have an air handler)');

    console.log('[the zip folder panel]');
    await P(S).click('#ec-import');
    check(await P(S).evaluate(() => !!document.getElementById('ec-zip-panel')), 'the Import menu has the zip folder panel');
    await P(S).click('#ec-zip-panel');
    await P(S).waitForSelector('#tz-reload');
    check(/Reload all zips/.test(await P(S).innerText('#tz-loader')), 'the panel has Reload all zips');

    console.log('[clicks show a change within 100 ms]');
    await P(S).evaluate(() => ecSetTab('graph'));
    const times = await P(S).evaluate(async () => {
      const time = (fn) => new Promise((res) => { const t0 = performance.now(); fn(); requestAnimationFrame(() => requestAnimationFrame(() => res(Math.round(performance.now() - t0)))); });
      const ids = ecState().data.units.map((u) => u.id);
      const ahu = ecState().data.units.find((u) => u.name === 'AHU-1');
      const vav = ecState().data.units.find((u) => u.name === 'R1 - VAV-1');
      const pick = (u) => () => ecSetSelection({ building: u.building, area: u.area, unitId: u.id });
      return { ahu: await time(pick(ahu)), vav: await time(pick(vav)), zoom: await time(() => document.getElementById('ecg-zin').click()), point: await time(() => document.querySelector('.ecg-chip').click()) };
    });
    check(Object.values(times).every((v) => v < 100), 'click times in ms: ' + JSON.stringify(times));

    console.log('[the graph proves the problem: window, points, clickable problem lines]');
    // the saved point list report of the box R1 (so the unit is a box with its air handler link)
    const reportFile = path.join(dir, 'report1700000000000.csv');
    fs.writeFileSync(reportFile, F.csvText(F.boxRows(F.LOC_A, 'R1 - VAV-1')));
    await P(S).setInputFiles('#ec-file-points', reportFile);
    await P(S).waitForFunction(() => { const d = ecState().data; return d && d.boxes && Object.keys(d.boxes).length >= 1; }, null, { timeout: 15000 });
    await openUnit('R1 - VAV-1');
    // two synthetic problems of the unit (the rows the owners return have these fields): a period inside the samples, and one after the last sample
    const from1 = Date.UTC(2026, 10, 22, 12, 0);
    const to1 = Date.UTC(2026, 10, 23, 12, 0);
    const from2 = Date.UTC(2026, 11, 20, 12, 0);
    const to2 = Date.UTC(2026, 11, 21, 12, 0);
    await P(S).evaluate((x) => {
      const u = ecState().data.units.find((q) => q.name === 'R1 - VAV-1');
      const info = ecState().result.status[u.id];
      const base = { level: 'fault', source: 'trend', measured: 'Measured.', todo: 'Look.', full: 'Full.', rank: 1 };
      info.rows = [
        Object.assign({}, base, { unitId: u.id, id: 'a', problem: 'First problem', since: 'Nov 22 to Nov 23, 1 day in total', from: x.from1, to: x.to1, durationMs: x.to1 - x.from1, pointNames: ['Damper Position', 'Zone Airflow'] }),
        Object.assign({}, base, { unitId: u.id, id: 'b', problem: 'Second problem', since: 'Dec 20 to Dec 21, 1 day in total', from: x.from2, to: x.to2, durationMs: x.to2 - x.from2, pointNames: ['Zone Temp'] }),
      ];
    }, { from1, to1, from2, to2 });
    await openUnit('AHU-1');
    await openUnit('R1 - VAV-1');
    const lines = await P(S).evaluate(() => [...document.querySelectorAll('.ecg-problem-line')].map((b) => ({ text: b.innerText, on: b.getAttribute('aria-pressed') })));
    check(lines.length === 2 && lines[0].on === 'true' && lines[1].on === 'false' && /First problem/.test(lines[0].text), 'each problem line at the top is a button; the first is shown: ' + JSON.stringify(lines.map((l) => l.on)));
    const first = await P(S).evaluate(() => ({ range: document.getElementById('ecg-range').textContent, on: [...document.querySelectorAll('.ecg-chip.on')].map((b) => b.textContent), pressed: [...document.querySelectorAll('.ecg-chip')].filter((b) => b.getAttribute('aria-pressed') === 'true').slice(0, 2).map((b) => b.textContent) }));
    check(/Nov 2[0-4]/.test(first.range), 'the window is the period of the first problem: ' + first.range);
    check(first.on.some((t) => /Damper Position/.test(t)) && first.on.some((t) => /Zone Airflow/.test(t)), 'the points that the check read are drawn: ' + first.on.length + ' lines');
    await P(S).click('.ecg-problem-line[data-ec-index="1"]');
    await sleep(100);
    const second = await P(S).evaluate(() => ({ range: document.getElementById('ecg-range').textContent, note: document.getElementById('ecg-note').innerText, pressed: document.querySelector('.ecg-problem-line.on').innerText }));
    check(/Second problem/.test(second.pressed), 'a click on a problem line marks it');
    check(/no stored values in the problem period/.test(second.note) && /last 7 days/.test(second.note) && /Zone Temp/.test(second.note), 'points with no stored value in the period: one line says it and gives the reason: ' + second.note);
    await P(S).click('.ecg-problem-line[data-ec-index="0"]');
    await sleep(100);
    check(/Nov 2[0-4]/.test(await P(S).textContent('#ecg-range')) && !/no stored values/.test(await P(S).innerText('#ecg-note')), 'a click on the first line shows its period again');

    console.log('[on/off lines are bars; the time is at the top too; same values are said]');
    await openUnit('AHU-1');
    const lane = await P(S).evaluate(() => {
      const g = document.querySelector('.ecg-chart[data-chart="onoff"]');
      const name = g.querySelector('.ecg-lanename');
      const track = g.querySelector('.ecg-track');
      return { name: name.textContent, nameY: Number(name.getAttribute('y')), trackY: Number(track.getAttribute('y')), bars: g.querySelectorAll('.ecg-on').length, offText: [...g.querySelectorAll('text')].some((t) => t.textContent === 'Off'), dashedPaths: g.querySelectorAll('path.ecg-line').length };
    });
    check(lane.nameY < lane.trackY && lane.bars > 0 && !lane.offText && lane.dashedPaths === 0, 'the name of an on/off line is above its bar; on time is a filled bar; no lone "Off" label: ' + JSON.stringify(lane));
    const topTicks = await P(S).evaluate(() => ({ top: document.querySelectorAll('.ecg-svg > text.ecg-toptick').length, bottom: document.querySelectorAll('.ecg-body > text.ecg-tick').length }));
    check(topTicks.top >= 3 && topTicks.top === topTicks.bottom, 'the time labels are at the top and at the bottom: ' + JSON.stringify(topTicks));
    await openUnit('R1 - VAV-1');
    const same = await P(S).evaluate(() => [...document.querySelectorAll('.ecg-same')].map((t) => t.textContent));
    check(same.length >= 1 && /^2 points are at the same value, 72 [^:]*: /.test(same[0]), 'two lines on the same value are named in one line: ' + same[0]);

    console.log('[Period: raw, hourly, daily, weekly]');
    check(await P(S).evaluate(() => [...document.querySelectorAll('#ecg-period option')].map((o) => o.textContent).join('|')) === 'Raw|Hourly Average|Daily Average|Weekly Average', 'the Period list: Raw, Hourly, Daily, Weekly');
    check((await P(S).inputValue('#ecg-period')) === 'raw', 'the period is Raw at first');
    const rawLines = await P(S).locator('.ecg-line, .ecg-lane').count();
    await P(S).selectOption('#ecg-period', 'day');
    await sleep(100);
    check((await P(S).locator('.ecg-line, .ecg-lane').count()) === rawLines && (await P(S).locator('.ecg-chart').count()) >= 2, 'a daily average draws the same lines');
    await P(S).selectOption('#ecg-period', 'week');
    await sleep(100);
    const weekAxis = await P(S).evaluate(() => ({ labels: [...document.querySelectorAll('.ecg-toptick')].map((t) => t.textContent), prev: document.getElementById('ecg-prev').disabled, note: document.getElementById('ecg-note').innerText }));
    check(weekAxis.labels.indexOf('Monday') >= 0 && weekAxis.labels.indexOf('Sunday') >= 0 && weekAxis.prev && /average week/.test(weekAxis.note), 'the weekly average has a week axis with full day names: ' + weekAxis.labels.slice(0, 4).join(','));
    await P(S).selectOption('#ecg-period', 'raw');
    await sleep(100);

    console.log('[Show its air handler]');
    check(await P(S).locator('#ecg-air').count() === 1, 'a box has the choice "Show its air handler"');
    await P(S).check('#ecg-air');
    await sleep(300);
    const air = await P(S).evaluate(() => ({ chips: [...document.querySelectorAll('.ecg-chip')].map((b) => b.textContent).filter((t) => /^AHU-1 /.test(t.trim())), off: document.querySelectorAll('.ecg-airoff').length, note: document.getElementById('ecg-note').innerText }));
    check(air.chips.length === 2 && /Supply Air Temperature/.test(air.chips.join()) && /Supply Fan Status/.test(air.chips.join()), 'its supply air temperature and fan status come into the graph with its name: ' + air.chips.join(' | '));
    check(air.off > 0 && /supply fan is off/.test(air.note), 'the time its fan is off is shaded, and a line says what the grey is: ' + air.off);
    await P(S).uncheck('#ecg-air');
    await sleep(200);
    check((await P(S).locator('.ecg-airoff').count()) === 0 && (await P(S).locator('.ecg-chip:has-text("AHU-1 ")').count()) === 0, 'off again: no grey, no air handler line');
    await openUnit('AHU-1');
    check(await P(S).locator('#ecg-air').count() === 0, 'an air handler has no "Show its air handler" choice');

    console.log('[one pane per zone; units not in this browser are loaded or named]');
    await openUnit('R1 - VAV-1');
    await P(S).click('#ecg-templates');
    check(await P(S).evaluate(() => { const b = [...document.querySelectorAll('#ecg-tplpanel button')].find((x) => /one pane per zone/i.test(x.textContent)); return !!b && !b.disabled; }), 'the template "Zone temperature with set points, one pane per zone" is in the menu');
    await P(S).click('#ecg-tplpanel button:has-text("one pane per zone")');
    await sleep(200);
    const zones = await P(S).evaluate(() => [...document.querySelectorAll('.ecg-chart')].map((g) => g.querySelector('.ecg-title').textContent));
    check(zones.length === 2 && zones.some((t) => /R1 - VAV-1/.test(t)) && zones.some((t) => /R3 - VAV-3/.test(t)), 'one small chart for each zone on one time axis: ' + zones.join(' | '));
    check((await P(S).locator('.ecg-svg > text.ecg-toptick').count()) >= 3 && (await P(S).locator('.ecg-svg').count()) === 1, 'the zones share one time axis');
    // R3 is made "not in this browser": the template loads it and names it when it cannot load
    await P(S).evaluate(() => {
      const d = ecState().data;
      const u = d.units.find((q) => q.name === 'R3 - VAV-3');
      const key = d.trendKeyOf[u.id];
      d.graph.points.filter((p) => p.unitKey === key).forEach((p) => { p.t = new Float64Array(0); p.y = new Float64Array(0); p.remote = true; });
      d.graph.remoteUnits[key] = { label: 'R3 - VAV-3', projId: key.split('|')[0], bldgId: key.split('|')[1], tag: 'R3 - VAV-3', blob: 'missing-file' };
    });
    await P(S).click('#ecg-templates');
    await P(S).click('#ecg-tplpanel button:has-text("one pane per zone")');
    await P(S).waitForFunction(() => /Not loaded, so not shown/.test((document.getElementById('ecg-note') || {}).innerText || ''), null, { timeout: 15000 });
    const named = await P(S).innerText('#ecg-note');
    check(/Not loaded, so not shown: R3 - VAV-3/.test(named), 'a unit that cannot load is named, not skipped without a word: ' + named.slice(0, 160));

    console.log('[a shared file that does not come is asked once, not again and again]');
    await P(S).evaluate(() => {
      const d = ecState().data;
      const u = d.units.find((q) => q.name === 'R3 - VAV-3');
      const key = d.trendKeyOf[u.id];
      delete d.graph.unitFlags[key];
      window.__asked = 0;
      const real = btShareFetch;
      btShareFetch = function () { window.__asked++; return real.apply(this, arguments); };
      ecSetSelection({ building: u.building, area: u.area, unitId: u.id });
    });
    await P(S).waitForSelector('#ecg-failed', { timeout: 15000 });
    await sleep(2000);
    check((await P(S).evaluate(() => window.__asked)) === 1, 'the file is asked for one time: ' + (await P(S).evaluate(() => window.__asked)));
    check(/could not all be loaded: ./.test(await P(S).innerText('#ecg-failed')), 'the page names the reason: ' + (await P(S).innerText('#ecg-failed')).slice(0, 160));
    await P(S).click('#ecg-failed button');
    await sleep(2000);
    check((await P(S).evaluate(() => window.__asked)) === 2, 'Try again asks one more time');

    console.log('[the tree and its search stay in the chosen building]');
    await P(S).evaluate(() => { const u = ecState().data.units.find((q) => q.name === 'AHU-1'); ecSetSelection({ building: u.building, area: '', unitId: '' }); });
    await sleep(200);
    const allNames = await P(S).evaluate(() => { const s = document.querySelector('.bt-search'); s.value = 'AHU'; s.dispatchEvent(new Event('input', { bubbles: true })); return [...document.querySelectorAll('[role=treeitem].bt-unit')].map((n) => n.innerText.trim()); });
    check(allNames.length >= 1 && !allNames.some((n) => /AHU-9/.test(n)), 'with a building chosen the search finds units of that building only: ' + allNames.join(' | '));
    await P(S).selectOption('#ec-bld', '');
    await sleep(200);
    const everyName = await P(S).evaluate(() => { const s = document.querySelector('.bt-search'); s.value = 'AHU'; s.dispatchEvent(new Event('input', { bubbles: true })); return [...document.querySelectorAll('[role=treeitem].bt-unit')].map((n) => n.innerText.trim()); });
    check(everyName.some((n) => /AHU-9/.test(n)) && everyName.some((n) => /AHU-1/.test(n)), 'with All buildings the search finds every building: ' + everyName.join(' | '));
    await P(S).evaluate(() => { const s = document.querySelector('.bt-search'); s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); });

    console.log('[layout]');
    for (const [w, h] of [[1920, 930], [1366, 768]]) {
      await P(S).setViewportSize({ width: w, height: h });
      await P(S).evaluate(() => { const u = ecState().data.units.find((x) => x.name === 'AHU-1'); ecSetSelection({ building: u.building, area: u.area, unitId: u.id }); });
      await sleep(400);
      const side = await P(S).evaluate(() => document.documentElement.scrollWidth - innerWidth);
      check(side <= 0, w + 'x' + h + ': no sideways scroll');
    }
    const errs = S.errors.concat(S.pageErrors);
    check(errs.length === 0, 'no console or page error (' + errs.slice(0, 2).join(' | ') + ')');
  } finally {
    await S.close();
    TMP.rmTmp(dir);
  }
  console.log('[equipment check graph page] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
}

lib.startServer(REPO).then((srv) => main(srv).catch((e) => { console.log('ERR', e); process.exit(1); }).finally(() => srv.close()));
