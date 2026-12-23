// tools/test-trend-templates-2026-12-23.js - the Templates menu of the Trend Graphs page (backlog 5e6f2da2).
// Real headless Chromium, the real site files. SYNTHETIC units made in the page (made-up names): an area with 15 VAV boxes, an air handler, a plant.
// No file is committed or written (screenshots only when TT_SHOT_DIR is set).
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-trend-templates-2026-12-23.js
'use strict';
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, sleep, PID } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = c.makeChecker();
const SHOT_DIR = process.env.TT_SHOT_DIR || '';

const START = Date.UTC(2026, 10, 20, 12, 0);
const STEP = 60 * 60000;

async function main(srv) {
  const S = await lib.openApp('trend-templates', REPO, srv.base);
  const page = S.page;
  try {
    page.setDefaultTimeout(15000);
    await S.restore(seed.buildBackup());
    await c.enter(S);
    const cdp = await S.ctx.newCDPSession(page);
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Chicago' });
    await page.setViewportSize({ width: 1920, height: 1080 });

    await page.evaluate(async (sp) => {
      const data = { buildings: {} };
      const sample = (kind, i) => {
        if (kind === 'onoff') return Math.floor(i / 24) % 2;
        if (kind === 'pct') return (i * 7) % 100;
        if (kind === 'sp') return 72;
        if (kind === 'static') return 1.2 + (i % 5) / 10;
        if (kind === 'flow') return 200 + (i % 9) * 10;
        if (kind === 'temp') return 70 + (i % 7);
        if (kind === 'sat') return 55 + (i % 9);
        if (kind === 'co2') return 600 + (i % 50);
        return 50 + (i % 11);
      };
      async function addUnit(tag, areaName, points) {
        const recPoints = points.map((pt) => {
          const t = [];
          const y = [];
          for (let i = 0; i < 240; i++) {
            t.push(sp.start + i * sp.step);
            y.push(sample(pt[1], i));
          }
          return { name: pt[0], t, y };
        });
        data.buildings.b1 = data.buildings.b1 || { name: 'Synth Hall', equipment: {} };
        data.buildings.b1.equipment[tag] = {
          label: tag,
          graph: {
            path: 'Synth Site / Synth Hall / ' + areaName + ' / Room ' + tag + ' - ' + tag,
            points: recPoints.map((p) => ({ name: p.name, first: p.t[0], last: p.t[p.t.length - 1], n: p.t.length })),
          },
        };
        await btGraphPut(btGraphKey(sp.pid, 'b1', tag), { tag, label: tag, points: recPoints });
      }
      await addUnit('VAV-1', 'Area 5', [
        ['Heating Control Loop', 'pct'], ['Damper Position', 'pct'], ['Zone Airflow Set Point', 'flow'], ['Flow Input', 'flow'], ['Supply Temperature', 'sat'],
        ['Discharge Air Heating Setpoint', 'sp'], ['Zone Temp', 'temp'], ['Effective Cooling Setpoint', 'sp'], ['Effective Heating Setpoint', 'sp'],
        ['Zone Run Requests', 'onoff'], ['Heating Stage 1', 'onoff'], ['Cooling Control Loop', 'pct'], ['Zone CO2', 'co2'],
      ]);
      for (let i = 2; i <= 15; i++) {
        await addUnit('VAV-' + i, 'Area 5', [['Zone Temp', 'temp'], ['Effective Heating Setpoint', 'sp'], ['Effective Cooling Setpoint', 'sp'], ['Damper Position', 'pct'], ['Flow Input', 'flow']]);
      }
      await addUnit('AHU-A', 'Area 6', [
        ['Supply Fan Status', 'onoff'], ['Supply Fan Enable', 'onoff'], ['Heating Valve', 'pct'], ['Return Air Temperature', 'temp'], ['Supply Duct Static Set Point', 'static'],
        ['Supply Fan VFD Speed', 'pct'], ['Supply Air Temperature', 'sat'], ['Mixed Air Temperature', 'temp'], ['Supply Duct Static Pressure', 'static'],
        ['Outside Air Temperature', 'temp'], ['Cooling Valve', 'pct'], ['Outside Air Damper', 'pct'], ['Supply Air Temperature Set Point', 'sp'],
      ]);
      await addUnit('HWS-1', 'Area 6', [
        ['Hot Water Supply Temperature', 'sat'], ['Hot Water Supply Temperature Setpoint Trend', 'sat'], ['Hot Water Return Temperature', 'sat'], ['Boiler 1 Status', 'onoff'],
        ['Hot Water Pump 1 Status', 'onoff'], ['Hot Water Pump 1 Speed', 'pct'], ['Loop Dp', 'static'], ['Loop Differential Pressure Setpoint Trend', 'static'],
      ]);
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
    const panes = () => page.evaluate(() => {
      const s = btGraphState();
      const nameOf = {};
      s.points.forEach((p) => (nameOf[p.key] = p.name));
      return s.panes.map((p, i) => ({ title: document.querySelectorAll('#tg-charts .tg-title')[i].textContent, lines: p.series.map((x) => nameOf[x.key]), colors: p.series.map((x) => x.color), common: p.common }));
    });
    const lines = async () => (await panes()).reduce((all, p) => all.concat(p.lines), []).sort();
    const noteText = () => page.evaluate(() => { const e = document.getElementById('tg-tpl-text'); return e ? e.innerText.replace(/\s+/g, ' ').trim() : ''; });
    const openMenu = async () => { await page.click('#tg-templates'); await sleep(150); };
    const items = () => page.evaluate(() => [...document.querySelectorAll('#tg-tpl-panel .tg-tplitem[data-tpl]')].map((b) => ({ id: b.getAttribute('data-tpl'), name: b.querySelector('.tg-tpl-name').textContent, note: (b.querySelector('.tg-tpl-note') || { textContent: '' }).textContent, off: b.getAttribute('aria-disabled') === 'true' })));
    const choose = async (id) => { await openMenu(); await page.click('#tg-tpl-panel [data-tpl="' + id + '"]'); await sleep(800); };
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const noSideways = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1 && document.getElementById('tgt-main').scrollWidth <= document.getElementById('tgt-main').clientWidth + 1);
    const templateId = () => page.evaluate(() => _btTemplate.id);

    for (const folder of ['Synth Site', 'Synth Hall', 'Area 5', 'Area 6']) await clickRow(folder); // a click on a closed branch opens it
    // ---- the button and the menu of a unit ----
    console.log('[menu of one unit]');
    await clickRow('VAV-1');
    check(await page.evaluate(() => { const b = document.getElementById('tg-templates'); return !!b && b.textContent.indexOf('Templates') === 0 && document.getElementById('tg-select').nextElementSibling.id === 'tg-panel' && document.getElementById('tg-panel').nextElementSibling === b; }), 'a Templates button stands next to Select');
    await openMenu();
    const head = await page.evaluate(() => ({ open: document.getElementById('tg-tpl-panel').style.display !== 'none', expanded: document.getElementById('tg-templates').getAttribute('aria-expanded'), unit: document.querySelector('#tg-tpl-panel .tg-tplunit span').textContent, groups: [...document.querySelectorAll('#tg-tpl-panel .tg-tplhead')].map((h) => h.textContent) }));
    check(head.open && head.expanded === 'true' && head.unit === 'Area 5 / VAV-1' && same(head.groups, ['One unit', 'Many units']), 'the menu shows the unit of the tree row and the two groups: ' + JSON.stringify(head));
    let list = await items();
    const byId = (id) => list.find((i) => i.id === id);
    check(same(list.slice(0, 9).map((i) => i.name), ['Unit overview', 'Zone temperature control', 'Heating check', 'Cooling check', 'Air quality', 'Air handler overview', 'Economizer check', 'Fan and static pressure', 'Hot water / chilled water plant']), 'one-unit templates in the order of the list: ' + list.slice(0, 9).map((i) => i.name).join(' | '));
    check(!byId('zone-control').off && byId('zone-control').note === '11 of 11 points' && !byId('air-quality').off && byId('air-quality').note === '2 of 5 points', 'a template with points shows how many: "' + byId('zone-control').note + '", "' + byId('air-quality').note + '"');
    check(byId('plant').off && byId('plant').note === 'No plant point in this unit' && byId('air-handler').off && byId('economizer').off && byId('fan-static').off, 'a template with no fitting point is grey and says why: "' + byId('plant').note + '"');
    check(await page.evaluate(() => { const d = document.querySelector('#tg-tpl-panel [data-tpl="plant"]'); return !d.disabled && d.getAttribute('aria-disabled') === 'true'; }), 'a grey item is aria-disabled and stays readable (not a disabled button)');
    await page.click('#tg-tpl-panel [data-tpl="plant"]', { force: true }); // Playwright counts aria-disabled as not enabled
    check((await page.evaluate(() => document.getElementById('tg-tpl-panel').style.display !== 'none')) && (await noteText()) === '', 'a click on a grey item does nothing, the menu stays open');
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '2026-12-23-templates-menu-unit-1920.png') });
    await page.keyboard.press('Escape');
    check(await page.evaluate(() => document.getElementById('tg-tpl-panel').style.display === 'none' && document.activeElement.id === 'tg-templates'), 'Escape closes the menu and the focus returns to the Templates button');
    await page.keyboard.press('Enter');
    await sleep(150);
    check(await page.evaluate(() => document.getElementById('tg-tpl-panel').style.display !== 'none' && document.activeElement.classList.contains('tg-tplitem')), 'the menu opens with the keyboard and the focus goes to its first item');
    await page.keyboard.press('ArrowDown');
    check(await page.evaluate(() => document.activeElement.getAttribute('data-tpl') !== 'unit-overview' && document.activeElement.classList.contains('tg-tplitem')), 'the arrow keys move between the items');
    await page.keyboard.press('Escape');

    // ---- the templates on a box ----
    console.log('[templates on a box]');
    await choose('heating-check');
    let p = await panes();
    check(same(await lines(), ['Discharge Air Heating Setpoint', 'Effective Heating Setpoint', 'Flow Input', 'Heating Control Loop', 'Heating Stage 1', 'Supply Temperature', 'Zone Temp']), 'heating check draws its points: ' + (await lines()).join(', '));
    check((await noteText()) === 'Heating check: 7 of 7 points.' && (await page.evaluate(() => !!document.getElementById('tg-tpl-clear'))), 'one line says what is shown: "' + (await noteText()) + '"');
    check(p.every((x) => x.lines.length <= 3 && new Set(x.colors).size === x.colors.length), 'at most 3 lines in a pane, no color twice in a pane');
    await choose('zone-control');
    check((await lines()).length === 11 && (await noteText()) === 'Zone temperature control: 11 of 11 points.', 'zone temperature control: ' + (await noteText()));
    await choose('cooling-check');
    check((await noteText()) === 'Cooling check: 7 of 7 points.', 'cooling check: "' + (await noteText()) + '"');
    await choose('air-quality');
    check((await noteText()) === 'Air quality: 2 of 5 points. No point: CO2 set point, outside air damper, outside airflow.' && same(await lines(), ['Flow Input', 'Zone CO2']), 'air quality names what is missing: "' + (await noteText()) + '" (' + (await lines()).join(', ') + ')');

    // ---- the template stays when another unit is clicked ----
    console.log('[the template stays]');
    await choose('heating-check');
    const windowBefore = await page.evaluate(() => [_btG.t0, _btG.t1]);
    await clickRow('VAV-2');
    check(/^Heating check: 3 of 7 points\. No point: discharge air temperature, discharge air set point, heating loop, heating valve or stages\.$/.test(await noteText()), 'another box with the same template: "' + (await noteText()) + '"');
    check(same(await lines(), ['Effective Heating Setpoint', 'Flow Input', 'Zone Temp']), 'VAV-2 shows the heating check points: ' + (await lines()).join(', '));
    check(same(windowBefore, await page.evaluate(() => [_btG.t0, _btG.t1])), 'the time window stays');
    await clickRow('VAV-3');
    check((await noteText()).indexOf('Heating check') === 0 && (await page.evaluate(() => [...document.querySelectorAll('#tgt-tree [role=treeitem][aria-selected=true]')].map((r) => r.querySelector('.bt-label').textContent)[0])) === 'VAV-3', 'and the next box: the tree row VAV-3 is selected, the template stays');
    await page.click('#tg-tpl-clear');
    await sleep(700);
    check((await page.evaluate(() => !document.getElementById('tg-tpl-note'))) && (await panes())[0].title === 'Zone temperature' && (await templateId()) === '', 'the "Unit overview" button on the line goes back to the unit overview');
    await choose('heating-check');
    await clickRow('Area 5');
    check((await templateId()) === '' && /^Zone temperatures 1 to 12 of 15\./.test(await page.evaluate(() => document.getElementById('tg-tree-text').innerText)), 'a click on an area ends a template of one unit; the tree draws its zone temperatures');

    // ---- an air handler and a plant ----
    console.log('[air handler and plant]');
    await clickRow('AHU-A');
    await openMenu();
    list = await items();
    check(!byId('air-handler').off && byId('air-handler').note === '11 of 11 points' && byId('zone-control').off && byId('zone-control').note === 'No zone temperature point in this unit', 'AHU-A: the air handler template is on, the zone template is grey: "' + byId('zone-control').note + '"');
    await page.keyboard.press('Escape');
    await choose('air-handler');
    check((await lines()).length === 11 && (await noteText()) === 'Air handler overview: 11 of 11 points.', 'air handler overview: ' + (await noteText()));
    await choose('economizer');
    check(same(await lines(), ['Cooling Valve', 'Mixed Air Temperature', 'Outside Air Damper', 'Outside Air Temperature', 'Return Air Temperature', 'Supply Air Temperature', 'Supply Fan Status']), 'economizer check: ' + (await lines()).join(', '));
    await choose('fan-static');
    check(same(await lines(), ['Supply Duct Static Pressure', 'Supply Duct Static Set Point', 'Supply Fan Enable', 'Supply Fan Status', 'Supply Fan VFD Speed']), 'fan and static pressure: ' + (await lines()).join(', ') + ' / ' + (await noteText()));
    await clickRow('HWS-1');
    check((await templateId()) === 'fan-static' && (await noteText()) === 'Fan and static pressure: No fan or static pressure point in this unit.', 'the fan template on the plant: no point, the line gives the reason: "' + (await noteText()) + '"');
    check((await lines()).length === 0, 'no graph of the earlier unit stands under the plant: ' + (await lines()).join(', '));
    await choose('plant');
    check(same(await lines(), ['Boiler 1 Status', 'Hot Water Pump 1 Speed', 'Hot Water Pump 1 Status', 'Hot Water Return Temperature', 'Hot Water Supply Temperature', 'Hot Water Supply Temperature Setpoint Trend', 'Loop Differential Pressure Setpoint Trend', 'Loop Dp']), 'plant: ' + (await lines()).join(', '));

    // ---- many units: an area with 15 zones ----
    console.log('[many units]');
    await clickRow('Area 5');
    await openMenu();
    const scope = await page.evaluate(() => ({ value: document.getElementById('tg-tpl-scope').selectedOptions[0].textContent, options: [...document.querySelectorAll('#tg-tpl-scope option')].map((o) => o.textContent) }));
    check(scope.value === 'Synth Hall / Area 5' && scope.options.length === 3, 'the scope is the tree row (Area 5); a list changes it: ' + scope.options.join(' | '));
    list = await items();
    check(byId('all-zone-temps').note === '15 units, 15 with this point', 'the item says how many units have the point: "' + byId('all-zone-temps').note + '"');
    check(byId('all-co2').note === '15 units, 1 with this point' && byId('all-fan-status').off && byId('all-fan-status').note === 'No fan status point in Synth Hall / Area 5', 'a template with no point in the scope is grey with the reason: "' + byId('all-fan-status').note + '"');
    await page.keyboard.press('Escape');
    await choose('all-zone-temps');
    p = await panes();
    check(p.length === 4 && p.every((x) => x.common) && (await noteText()) === 'All zone temperatures in Synth Hall / Area 5: points 1 to 12 of 15. 15 units, 15 with this point.', '15 zones = 2 pages; page 1: 12 zones in 4 panes on one scale: "' + (await noteText()) + '"');
    const buttons = await page.evaluate(() => ({ prev: document.getElementById('tg-tpl-prev').textContent, next: document.getElementById('tg-tpl-next').textContent, prevOff: document.getElementById('tg-tpl-prev').disabled }));
    check(buttons.prev === 'Previous 12' && buttons.next === 'Next 12' && buttons.prevOff, 'Previous 12 and Next 12 as the tree pages: ' + JSON.stringify(buttons));
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '2026-12-23-templates-many-zone-temps-1920.png'), fullPage: true });
    await page.click('#tg-tpl-next');
    await sleep(700);
    p = await panes();
    check(p.length === 1 && p[0].lines.length === 3 && /points 13 to 15 of 15/.test(await noteText()), 'page 2: the 3 other zones: "' + (await noteText()) + '"');
    await page.click('#tg-tpl-prev');
    await sleep(600);
    check(/points 1 to 12 of 15/.test(await noteText()), 'Previous 12 returns to page 1');
    await choose('zone-with-setpoints');
    p = await panes();
    check(p.length === 4 && p.every((x) => x.lines.length === 3) && p.every((x) => /^Area 5 \/ VAV-\d+$/.test(x.title)) && same(p[0].lines, ['Zone Temp', 'Effective Heating Setpoint', 'Effective Cooling Setpoint']), 'one pane per zone: reading, heating, cooling set point: ' + p.map((x) => x.title).join(' | '));
    check(p.every((x) => same(x.colors, p[0].colors)) && /^Zone temperature with set points, one pane per zone in Synth Hall \/ Area 5: zones 1 to 4 of 15\./.test(await noteText()), 'a line has one color in every zone pane; the line counts zones: "' + (await noteText()) + '"');
    await page.click('#tg-tpl-next');
    await sleep(600);
    check(/zones 5 to 8 of 15/.test(await noteText()) && (await panes()).length === 4, 'page 2 of 4: zones 5 to 8');
    await clickRow('Area 6');
    check((await templateId()) === 'zone-with-setpoints' && /^Zone temperature with set points, one pane per zone: No zone temperature point in Synth Hall \/ Area 6\.$/.test(await noteText()), 'another area: the many-unit template follows the tree row: "' + (await noteText()) + '"');
    check((await lines()).length === 0, 'no graph of the earlier area stands under this area: ' + (await lines()).join(', '));
    await clickRow('VAV-4');
    check((await templateId()) === '' && (await panes())[0].title === 'Zone temperature', 'a click on a unit ends a many-unit template');
    await clickRow('Synth Hall');
    await choose('all-airflows');
    check(/^All airflows in Synth Hall: points 1 to 12 of 15\. 17 units, 15 with this point\.$/.test(await noteText()), 'all airflows in the building: "' + (await noteText()) + '"');
    await choose('all-dampers');
    check(/^All dampers in Synth Hall: points 1 to 12 of 15\./.test(await noteText()), 'all dampers: "' + (await noteText()) + '"');
    await choose('all-co2');
    check((await lines()).join() === 'Zone CO2' && (await noteText()) === 'All CO2 in Synth Hall: 1 point. 17 units, 1 with this point.', 'all CO2: "' + (await noteText()) + '"');
    await choose('all-supply-temps');
    check((await lines()).join() === 'Supply Air Temperature' && /1 with this point/.test(await noteText()), 'all supply air temperatures of the air handlers: the air handler only: "' + (await noteText()) + '"');
    await choose('all-heating-valves');
    check((await lines()).join() === 'Heating Valve', 'all heating valves: ' + (await lines()).join());
    await page.click('#tg-tpl-clear');
    await sleep(700);
    check((await templateId()) === '' && (await page.evaluate(() => !document.getElementById('tg-tpl-note'))) && /^Zone temperatures 1 to 12 of 15\./.test(await page.evaluate(() => document.getElementById('tg-tree-text').innerText)), 'the Close template button ends it; the tree row draws again');

    // ---- no tree row: the unit list with a search box ----
    console.log('[no tree row: the unit list]');
    await page.evaluate(() => { _btTree.sel = null; _btTree.view.update(_btTree.units, ''); });
    await openMenu();
    const pick = await page.evaluate(() => ({ search: !!document.getElementById('tg-tpl-unitsearch'), units: document.querySelectorAll('#tg-tpl-units [data-tplunit]').length, many: !!document.getElementById('tg-tpl-scope') }));
    check(pick.search && pick.units === 17 && pick.many, 'no unit chosen: a search box and the list of the 17 units; the many-unit group stays: ' + JSON.stringify(pick));
    await page.fill('#tg-tpl-unitsearch', 'HWS');
    await sleep(200);
    check(await page.evaluate(() => document.querySelectorAll('#tg-tpl-units [data-tplunit]').length === 1 && document.activeElement.id === 'tg-tpl-unitsearch'), 'the search narrows the list and keeps the focus in the box');
    await page.click('#tg-tpl-units [data-tplunit]');
    await sleep(200);
    list = await items();
    check(!byId('plant').off && byId('zone-control').off && (await page.evaluate(() => document.querySelector('#tg-tpl-panel .tg-tplunit span').textContent)) === 'Area 6 / HWS-1', 'the chosen unit: its templates are on or grey; its name is "Area 6 / HWS-1"');
    await page.click('#tg-tpl-panel [data-tpl="plant"]');
    await sleep(800);
    check((await noteText()).indexOf('Hot water / chilled water plant: ') === 0 && (await lines()).length === 8, 'a template on a unit chosen in the menu: "' + (await noteText()) + '"');

    // ---- more than 12 units that are not in this browser: the count and a button ----
    console.log('[download of many units]');
    await clickRow('Area 5');
    await page.evaluate(() => {
      window.__loaded = [];
      _btG.points.forEach((pt) => { if (/^VAV-/.test(pt.unit)) pt.remote = true; });
      window.__realLoad = window.btGraphLoadUnit;
      window.btGraphLoadUnit = function (key) {
        window.__loaded.push(key);
        _btG.points.forEach((pt) => { if (pt.unitKey === key) pt.remote = false; });
        return Promise.resolve();
      };
    });
    await choose('all-zone-temps');
    const gate = await page.evaluate(() => ({ text: document.getElementById('tg-tpl-text').innerText, load: (document.getElementById('tg-tpl-load') || { textContent: '' }).textContent, loaded: window.__loaded.length }));
    check(gate.loaded === 0 && gate.load === 'Load these 12 units' && /15 units of this scope are not in this browser\./.test(gate.text), 'before more than 12 units are downloaded: the count and a button, nothing loaded yet: "' + gate.text + '" / "' + gate.load + '"');
    await page.click('#tg-tpl-load');
    await sleep(900);
    check((await page.evaluate(() => window.__loaded.length)) === 12 && (await panes()).length === 4, 'the button loads the 12 units of the page shown only (' + (await page.evaluate(() => window.__loaded.length)) + ' loaded), the graph is drawn');
    await page.click('#tg-tpl-next');
    await sleep(800);
    check((await page.evaluate(() => window.__loaded.length)) === 15 && !(await page.evaluate(() => document.getElementById('tg-tpl-load'))) && (await panes()).length === 1, 'page 2 loads its 3 units by itself, no second question');
    await page.evaluate(() => { window.btGraphLoadUnit = window.__realLoad; });

    // ---- no sideways scroll, screenshots at both widths ----
    console.log('[widths]');
    for (const [w, h] of [[1920, 1080], [1366, 768]]) {
      await page.setViewportSize({ width: w, height: h });
      await sleep(500);
      await clickRow('VAV-1');
      await choose('zone-control');
      check(await noSideways(), w + ': no sideways scroll with a template drawn');
      await openMenu();
      const geometry = await page.evaluate(() => { const r = document.getElementById('tg-tpl-panel').getBoundingClientRect(); return { left: r.left, right: r.right, width: innerWidth, hscroll: document.documentElement.scrollWidth > document.documentElement.clientWidth }; });
      check(geometry.left >= 0 && geometry.right <= geometry.width && !geometry.hscroll, w + ': the open menu is inside the window (' + Math.round(geometry.left) + ' to ' + Math.round(geometry.right) + ' of ' + geometry.width + ')');
      const over = await page.evaluate(() => [...document.querySelectorAll('#tg-tpl-panel .tg-tplitem, #tg-tpl-note')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.slice(0, 40)));
      check(over.length === 0, w + ': no text runs over in the menu or the template line (' + over.join(' | ') + ')');
      if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '2026-12-23-templates-menu-' + w + '.png') });
      await page.keyboard.press('Escape');
      await clickRow('Area 5');
      await choose('zone-with-setpoints');
      check(await noSideways(), w + ': no sideways scroll with the zone panes');
      if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '2026-12-23-templates-zone-panes-' + w + '.png'), fullPage: true });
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
  console.log('[trend templates] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
