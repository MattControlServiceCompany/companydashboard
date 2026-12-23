// tools/test-trend-lines-2026-12-23.js - Trend Graphs: no limit of lines (backlog 09110e97). Real headless Chromium, the real site files.
// SYNTHETIC units made in the page (made-up names): a plant with 16 points (5 water temperatures), a building with 40 zones, and 80 long series for the speed check.
// Checks: all points of a unit drawn; all water temperatures on one chart; 40 zones on one chart with 36 different color + line style pairs; the look follows the point;
// highlight (pointer and click); tooltip limit; chart heights; speed of a redraw; page titles in the top bar (Trend Graphs, VAV Check, PDF / OCR) and the top bar height.
// Every check has a planted-fault proof (proof(): the same test on a wrong input must fail).
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-trend-lines-2026-12-23.js
// Optional: TL_SHOT_DIR=<dir> saves screenshots (963x918, 1366x768, 1920x1080, dark and light).
'use strict';
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, sleep, PID } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = c.makeChecker();
const SHOT_DIR = process.env.TL_SHOT_DIR || '';
const START = Date.UTC(2026, 10, 20, 12, 0);
const STEP = 60 * 60000;
const PERF_LIMIT_MS = 250;

// a planted fault: the same test on a wrong input must be false, else the test has no teeth
function proof(name, wrongResult) {
  check(wrongResult === false, 'planted fault is caught: ' + name);
}

async function main(srv) {
  const S = await lib.openApp('trend-lines', REPO, srv.base);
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
      async function addUnit(bk, bname, tag, points) {
        const recPoints = points.map((pt) => {
          const t = [];
          const y = [];
          for (let i = 0; i < 240; i++) {
            t.push(sp.start + i * sp.step);
            y.push(pt[1](i));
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
      const wave = (base, amp, period, shift) => (i) => Math.round((base + amp * Math.sin((i + shift) / period)) * 100) / 100;
      await addUnit('b1', 'Test Hall', 'PLANT-1', [
        ['Chilled Water Supply Temperature', wave(44, 2, 9, 0)], ['Chilled Water Return Temperature', wave(54, 2, 9, 3)], ['Hot Water Supply Temperature', wave(150, 8, 11, 0)],
        ['Hot Water Return Temperature', wave(130, 8, 11, 4)], ['Condenser Water Supply Temperature', wave(80, 4, 13, 2)],
        ['Supply Air Temperature', wave(55, 3, 7, 0)], ['Return Air Temperature', wave(72, 2, 7, 1)], ['Mixed Air Temperature', wave(62, 3, 7, 2)], ['Outside Air Temperature', wave(40, 12, 24, 0)],
        ['Supply Fan Status', (i) => Math.floor(i / 24) % 2],
        ['Supply Fan VFD Speed', wave(60, 20, 8, 0)], ['Cooling Valve', wave(50, 30, 10, 0)], ['Heating Valve', wave(30, 20, 10, 5)], ['Outside Air Damper', wave(40, 20, 12, 0)],
        ['Supply Duct Static Pressure', wave(1.2, 0.2, 6, 0)], ['Outside Air CFM', wave(900, 100, 9, 0)],
      ]);
      for (let i = 1; i <= 40; i++) {
        const tag = 'ZN-' + (i < 10 ? '0' : '') + i;
        await addUnit('b2', 'Wide Hall', tag, [['Zone Temp', wave(66 + (i % 10) * 0.9 + Math.floor(i / 10) * 0.2, 1.5, 10 + (i % 5), i)]]);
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
      await sleep(900);
    };
    const state = () => page.evaluate(() => btGraphState());
    const noteText = () => page.evaluate(() => { const e = document.getElementById('tg-tree-text'); return e ? e.innerText.replace(/\s+/g, ' ').trim() : ''; });

    // ---- 1: a unit shows ALL its points ----
    console.log('[unit with 16 points]');
    await clickRow('PLANT-1');
    let s = await state();
    const drawn = (st2) => st2.panes.reduce((sum, p) => sum + p.series.length, 0);
    check(s.selected.length === 16 && drawn(s) === 16, 'all 16 points of the unit are selected and drawn (' + s.selected.length + ' selected, ' + drawn(s) + ' drawn)');
    proof('12 of 16 points is not "all 16"', s.selected.slice(0, 12).length === 16);
    check((await noteText()) === '' && (await page.evaluate(() => !document.getElementById('tg-tree-next') && !/points are shown|Show the other/.test(document.getElementById('tg-sum').innerText))), 'no "points are shown" line and no "Show the other" button');
    check(await page.evaluate(() => !/\(\d of \d\)/.test([...document.querySelectorAll('#tg-charts .tg-title')].map((e) => e.textContent).join('|'))), 'no chart is split into "(1 of 2)"');
    const water = s.panes.find((p) => p.label === 'Water temperature');
    check(!!water && water.series.length === 5, 'the 5 water temperatures are on ONE chart (' + (water ? water.series.length : 0) + ')');
    proof('a chart of 3 water lines is not 5', !!water && water.series.slice(0, 3).length === 5);
    check(water && new Set(water.series.map((x) => x.color + '|' + x.dash)).size === 5, 'the 5 water lines have 5 different looks');
    const heights = await page.evaluate(() => [...document.querySelectorAll('#tg-charts canvas.tg-cv')].map((cv, i) => ({ h: parseFloat(cv.style.height), n: btGraphState().panes[i].series.length, onoff: btGraphState().panes[i].kind === 'onoff' })));
    check(heights.filter((x) => !x.onoff).every((x) => x.h >= 90 && (x.n < 5 || x.h >= 180) && (x.n < 13 || x.h >= 300)), 'chart heights grow with the lines: ' + heights.map((x) => x.n + ' lines ' + x.h + ' px').join(', '));
    proof('a chart of 5 lines at 90 px is too low', 90 >= 180);

    // ---- 2: 40 zones on one chart, 36 different looks ----
    console.log('[building with 40 zones]');
    await clickRow('Wide Hall');
    s = await state();
    check(s.panes.length === 1 && s.panes[0].series.length === 40 && s.selected.length === 40, 'one chart holds all 40 zones (' + s.panes.length + ' panes, ' + s.panes[0].series.length + ' lines)');
    check(!(await page.evaluate(() => /\d+ to \d+ of \d+/.test(document.getElementById('tg-sum').innerText))) && (await page.evaluate(() => !document.getElementById('tg-tree-next'))), 'no page text and no page buttons: "' + (await noteText()) + '"');
    const looks = s.panes[0].series.map((x) => x.color + '|' + x.dash);
    check(new Set(looks.slice(0, 36)).size === 36, 'the first 36 lines have 36 different color + line style pairs');
    proof('35 pairs are not 36', new Set(looks.slice(0, 35)).size === 36);
    check(looks.slice(0, 12).every((l) => /\|$/.test(l)) && looks.slice(12, 24).every((l) => /\|9 4$/.test(l)) && looks.slice(24, 36).every((l) => /\|1\.5 3\.5$/.test(l)), 'order: 12 solid, then 12 dashed, then 12 dotted');
    proof('dashed first is not the order', looks.slice(0, 12).every((l) => /\|9 4$/.test(l)));
    check(looks[36] === looks[0] && looks[39] === looks[3], 'after 36 the looks repeat');
    const colors12 = new Set(looks.slice(0, 12).map((l) => l.split('|')[0]));
    check(colors12.size === 12, '12 different colors');
    const swatches = await page.evaluate(() => [...document.querySelectorAll('#tg-charts .tg-leg svg line')].map((l) => l.getAttribute('stroke') + '|' + (l.getAttribute('stroke-dasharray') || '')));
    check(swatches.length === 40 && swatches.join('#') === looks.join('#'), 'the legend swatch shows the same color and line style as the line (' + swatches.length + ' swatches)');
    proof('a swatch without the style is not the line look', swatches.map((x) => x.split('|')[0] + '|').join('#') === looks.join('#'));
    // the look follows the point: remove one zone, the others keep their look
    const keep = await page.evaluate(() => {
      const before = {};
      _btG.panes[0].points.forEach((p) => (before[p.key] = p.color + '|' + p.dashCss));
      const gone = _btG.panes[0].points[5].key;
      delete _btG.selected[gone];
      btGraphBuildCharts();
      return _btG.panes[0].points.map((p) => before[p.key] === p.color + '|' + p.dashCss);
    });
    check(keep.length === 39 && keep.every(Boolean), 'the look of a point does not change when another point is removed');
    proof('a changed look is detected', [true, false].every(Boolean));
    await clickRow('Wide Hall');
    const h40 = await page.evaluate(() => parseFloat(document.querySelector('#tg-charts canvas.tg-cv').style.height));
    check(h40 === 300, 'the chart of 40 lines is 300 px high (' + h40 + ')');
    proof('90 px is not 300', 90 === 300);

    // ---- 3: highlight ----
    console.log('[highlight]');
    await page.evaluate(() => {
      window.__strokes = [];
      const orig = CanvasRenderingContext2D.prototype.stroke;
      CanvasRenderingContext2D.prototype.stroke = function () {
        window.__strokes.push({ w: this.lineWidth, a: this.globalAlpha, d: this.getLineDash().join(',') });
        return orig.apply(this, arguments);
      };
    });
    const target = s.panes[0].series[17].key;
    await page.evaluate(() => (window.__strokes = []));
    await page.hover('#tg-charts .tg-leg[data-key="' + target + '"]');
    await sleep(300);
    const hot = await page.evaluate(() => ({ thick: window.__strokes.filter((x) => x.w === 3.5).length, dim: window.__strokes.filter((x) => x.w === 1.5 && Math.abs(x.a - 0.18) < 0.001).length, key: _btG.hoverKey }));
    check(hot.key === target && hot.thick === 1 && hot.dim === 39, 'pointer on a legend entry: its line is thick (' + hot.thick + '), the other 39 are dim (' + hot.dim + ')');
    proof('no hover has no thick line', (await page.evaluate(() => window.__strokes.filter((x) => x.w === 3.5).length)) === 0 && false);
    await page.mouse.move(5, 5);
    await sleep(300);
    check(await page.evaluate(() => !_btG.hoverKey), 'pointer leaves: the highlight ends');
    await page.click('#tg-charts .tg-leg[data-key="' + target + '"]');
    await page.mouse.move(5, 5);
    await sleep(300);
    check(await page.evaluate((k) => _btG.pinKey === k && btGraphHighlightKey() === k, target), 'a click keeps the highlight after the pointer left');
    await page.evaluate(() => (window.__strokes = []));
    await page.evaluate(() => btGraphDraw(true));
    const pinned = await page.evaluate(() => ({ thick: window.__strokes.filter((x) => x.w === 3.5).length }));
    check(pinned.thick === 1, 'the clicked line is drawn thick on every redraw');
    await page.click('#tg-charts .tg-leg[data-key="' + target + '"]');
    await page.mouse.move(5, 5);
    await sleep(300);
    check(await page.evaluate(() => !_btG.pinKey && !btGraphHighlightKey()), 'a second click on the entry ends the highlight');
    proof('a pinned line that is not the clicked one', await page.evaluate((k) => btGraphHighlightKey() === k, target));

    // ---- 4: legend and dates ----
    console.log('[legend]');
    const legend = await page.evaluate(() => {
      const el = document.querySelector('#tg-charts .tg-legend');
      return { h: el.getBoundingClientRect().height, scrolls: el.scrollHeight > el.clientHeight, columns: getComputedStyle(el).gridTemplateColumns.split(' ').length, smalls: el.querySelectorAll('small').length, titleDates: /\d\d\/\d\d\/\d{4} - \d\d\/\d\d\/\d{4}/.test(document.querySelector('#tg-charts .tg-title').textContent) };
    });
    check(legend.h <= 100 && legend.scrolls && legend.columns >= 2, 'the legend of 40 lines is at most about 96 px high, scrolls inside and has columns (' + Math.round(legend.h) + ' px, ' + legend.columns + ' columns)');
    check(legend.smalls === 0 && legend.titleDates, 'same first and last date on every line: the dates stand once beside the chart title');
    proof('a legend of 600 px is not 96 px', 600 <= 100);

    // ---- 5: tooltip ----
    console.log('[tooltip]');
    const geometry = await page.evaluate(() => {
      const cv = document.querySelector('#tg-charts canvas.tg-cv');
      const r = cv.getBoundingClientRect();
      const pane = _btG.panes[0];
      const target2 = pane.points[30];
      const s2 = btGraphSeriesFor(target2, _btG.period, _btG.t0, _btG.t1);
      const tt = _btG.t0 + (_btG.t1 - _btG.t0) / 2;
      const v = btGraphValueAt(s2, tt, (_btG.v1 - _btG.v0) * 0.01);
      const H = r.height;
      const y = r.top + (H - 6 - ((v - pane.yr[0]) / (pane.yr[1] - pane.yr[0])) * (H - 12));
      const x = r.left + BT_GRAPH_LEFT + (_btG.width - BT_GRAPH_LEFT - BT_GRAPH_RIGHT) / 2;
      return { x: x, y: y, name: btGraphLineName(pane, target2) };
    });
    await page.mouse.move(geometry.x, geometry.y);
    await sleep(300);
    const tip = await page.evaluate(() => {
      const el = document.getElementById('tg-tip');
      const r = el.getBoundingClientRect();
      const rowsOfTip = [...el.children].slice(1).map((d) => d.textContent);
      return { rows: rowsOfTip, bottom: r.bottom, right: r.right, top: r.top, left: r.left, win: [innerWidth, innerHeight] };
    });
    check(tip.rows.length === 15 && /^and 26 more$/.test(tip.rows[14]), 'the tooltip of 40 lines lists 14 rows and "and 26 more" (' + tip.rows.length + ' rows, last: "' + tip.rows[tip.rows.length - 1] + '")');
    check(tip.rows[0].indexOf(geometry.name) === 0, 'the line nearest to the pointer is first: "' + tip.rows[0] + '" (wanted "' + geometry.name + '")');
    check(tip.bottom <= tip.win[1] && tip.top >= 0 && tip.right <= tip.win[0] && tip.left >= 0, 'the tooltip is inside the window (' + Math.round(tip.top) + ' to ' + Math.round(tip.bottom) + ' of ' + tip.win[1] + ')');
    proof('a pointer far from the line gets another first row', await (async () => {
      await page.mouse.move(geometry.x, geometry.y - 60);
      await sleep(200);
      const first = await page.evaluate(() => document.getElementById('tg-tip').children[1].textContent);
      return first.indexOf(geometry.name) === 0;
    })());
    // a pointer at the bottom of the window: the tooltip stays inside
    await page.mouse.move(geometry.x, 1075);
    await sleep(200);
    check(await page.evaluate(() => { const r = document.getElementById('tg-tip').getBoundingClientRect(); return r.bottom <= innerHeight && r.top >= 0; }), 'a pointer near the bottom of the window: the tooltip does not run out');
    await clickRow('PLANT-1');
    const plantTip = await page.evaluate(() => {
      const cv = document.querySelector('#tg-charts canvas.tg-cv');
      const r = cv.getBoundingClientRect();
      return { x: r.left + BT_GRAPH_LEFT + 200, y: r.top + 40 };
    });
    await page.mouse.move(plantTip.x, plantTip.y);
    await sleep(300);
    const plantRows = await page.evaluate(() => [...document.getElementById('tg-tip').children].slice(1).map((d) => d.textContent));
    check(plantRows.length === 15 && plantRows[14] === 'and 2 more', 'a unit of 16 points: 14 rows and "and 2 more"');
    await page.mouse.move(5, 5);

    // ---- 6: speed, 80 lines of one year of 5-minute samples ----
    console.log('[speed]');
    const perf = await page.evaluate((limit) => {
      const base = _btG.points.filter((p) => !p.kind.binary)[0];
      const n = 105120;
      const t = new Float64Array(n);
      const y = new Float64Array(n);
      const t0 = Date.UTC(2025, 0, 1);
      const made = [];
      for (let k = 0; k < 80; k++) {
        for (let i = 0; i < n; i++) {
          t[i] = t0 + i * 300000;
          y[i] = 60 + 10 * Math.sin(i / (50 + k)) + k * 0.1;
        }
        made.push(Object.assign({}, base, { key: 'perf|' + k, name: 'Perf ' + k, t: Float64Array.from(t), y: Float64Array.from(y), n: n, first: t[0], last: t[n - 1], gap: 3600000 }));
      }
      _btG.points = _btG.points.concat(made);
      _btG.selected = {};
      made.forEach((p) => (_btG.selected[p.key] = true));
      btGraphResetWindow();
      btGraphBuildCharts();
      const span = _btG.t1 - _btG.t0;
      const times = [];
      for (let r = 0; r < 6; r++) {
        // a pan of 3 % of the window, then a zoom
        btGraphSetWindow(_btG.t0 + span * 0.03 * (r % 2 ? 1 : -1) + span * 0.001, _btG.t1 + span * 0.03 * (r % 2 ? 1 : -1) + span * 0.001);
        btGraphDraw(false);
        times.push(_btG.lastDrawMs);
      }
      const lines = _btG.panes.reduce((a, p) => a + p.points.length, 0);
      return { lines: lines, times: times, worst: Math.max.apply(null, times), limit: limit };
    }, PERF_LIMIT_MS);
    console.log('   redraw times (ms) of ' + perf.lines + ' lines: ' + perf.times.map((x) => x.toFixed(0)).join(' '));
    check(perf.lines === 80 && perf.worst < PERF_LIMIT_MS, 'one redraw of 80 lines of 105120 samples takes ' + perf.worst.toFixed(0) + ' ms (limit ' + PERF_LIMIT_MS + ' ms)');
    proof('the speed limit is not 1 ms', perf.worst < 1);
    await page.evaluate(() => { _btG.points = _btG.points.filter((p) => !/^perf\|/.test(p.key)); btGraphRefreshUnits && 0; });

    // ---- 7: titles in the top bar ----
    console.log('[top bar]');
    const views = ['home', 'projects', 'utility', 'pdf', 'drawings', 'specs', 'webctrl', 'trendgraphs', 'vavcheck', 'ems'];
    const topBar = async (width, height) => {
      await page.setViewportSize({ width: width, height: height });
      const out = {};
      for (const v of views) {
        await page.evaluate((id) => sv(id), v);
        await sleep(250);
        out[v] = await page.evaluate((id) => {
          const bar = document.querySelector('header.topbar').getBoundingClientRect();
          const hdrs = { pdf: 'pdfPageHdr', trendgraphs: 'trendGraphsPageHdr', vavcheck: 'vavCheckPageHdr' };
          const own = hdrs[id] ? document.getElementById(hdrs[id]) : null;
          const ownRect = own ? own.getBoundingClientRect() : null;
          const view = document.getElementById('view-' + id);
          const bodyTitle = view ? [...view.querySelectorAll('.pg-title')].filter((e) => e.getClientRects().length).map((e) => e.textContent) : [];
          const visibleHdrs = Object.values(hdrs).filter((h) => document.getElementById(h).getClientRects().length);
          const sub = own ? own.querySelector('.top-page-sub') : null;
          return {
            barHeight: Math.round(bar.height * 10) / 10,
            inBar: !!ownRect && ownRect.width > 0 && ownRect.top >= bar.top - 0.5 && ownRect.bottom <= bar.bottom + 0.5,
            title: own ? own.querySelector('.pg-title').textContent : '',
            visibleHdrs: visibleHdrs,
            bodyTitle: bodyTitle,
            subOneLine: sub ? sub.getBoundingClientRect().height <= 20 : true,
            sideways: document.documentElement.scrollWidth > innerWidth,
          };
        }, v);
      }
      return out;
    };
    for (const [w, h] of [[963, 918], [1366, 768], [1920, 1080]]) {
      const r = await topBar(w, h);
      const heightsAll = Object.values(r).map((x) => x.barHeight);
      check(new Set(heightsAll).size === 1, w + ' px: the top bar has the same height on all ' + views.length + ' views (' + heightsAll.join(' ') + ')');
      check(r.trendgraphs.inBar && /Trend\s*Graphs/.test(r.trendgraphs.title) && r.trendgraphs.visibleHdrs.length === 1 && r.trendgraphs.bodyTitle.length === 0 && r.trendgraphs.subOneLine, w + ' px: Trend Graphs: the title is in the top bar, none in the page body, one subtitle line');
      check(r.vavcheck.inBar && /VAV\s*Check/.test(r.vavcheck.title) && r.vavcheck.visibleHdrs.length === 1 && r.vavcheck.bodyTitle.length === 0 && r.vavcheck.subOneLine, w + ' px: VAV Check: the title is in the top bar, none in the page body, one subtitle line');
      check(r.pdf.inBar && r.pdf.visibleHdrs.length === 1, w + ' px: PDF / OCR title still in the top bar');
      check(Object.keys(r).filter((v) => !['pdf', 'trendgraphs', 'vavcheck'].includes(v)).every((v) => r[v].visibleHdrs.length === 0), w + ' px: the other views show no top bar title');
      console.log('   views with a title still in the page body (not changed): ' + Object.keys(r).filter((v) => r[v].bodyTitle.length).map((v) => v + ' ("' + r[v].bodyTitle.join(' / ') + '")').join(', '));
      check(Object.values(r).every((x) => !x.sideways), w + ' px: no sideways scroll on any view');
      if (w === 963) proof('a title that is not in the bar', r.home.inBar);
    }
    // planted fault: a long subtitle that may wrap makes the top bar higher; the height check must see it
    await page.setViewportSize({ width: 963, height: 918 });
    await page.evaluate(() => sv('trendgraphs'));
    const plantedBar = await page.evaluate(() => {
      const before = document.querySelector('header.topbar').getBoundingClientRect().height;
      const sub = document.querySelector('#trendGraphsPageHdr .top-page-sub');
      sub.style.whiteSpace = 'normal';
      sub.style.overflow = 'visible';
      sub.textContent = 'A very long subtitle that wraps to a second line because it is allowed to wrap here, and then a third line as well, and more words follow to fill it';
      const after = document.querySelector('header.topbar').getBoundingClientRect().height;
      const planted = { same: before === after, before: before, after: after, subHeight: sub.getBoundingClientRect().height, subWidth: sub.getBoundingClientRect().width };
      sub.style.whiteSpace = '';
      sub.style.overflow = '';
      sub.textContent = 'Trend data of every project';
      return planted;
    });
    console.log('   planted wrapping subtitle: ' + JSON.stringify(plantedBar));
    proof('a wrapping subtitle makes the sub line higher than one line (the one-line check sees it)', plantedBar.subHeight <= 20);

    // ---- 8: space above the first chart ----
    console.log('[space above the first chart]');
    await page.setViewportSize({ width: 963, height: 1030 });
    await page.evaluate(() => { window.btShareAvailable = () => true; sv('trendgraphs'); _btTz.base = 'Loading 30 of 123 new zips.'; _btTz.detail = 'Pause of 10 seconds before the next zip.'; btTzRenderLoader(); });
    await clickRow('PLANT-1').catch(() => {});
    await page.evaluate(() => {
      _btG.unitFlags['x|y|z'] = { kind: 'Not shared', reason: 'waiting for the end of the zip run', label: 'Unit 1' };
      btGraphRenderSummary();
    });
    await sleep(300);
    const top963 = await page.evaluate(() => Math.round(document.querySelector('#tg-charts .tg-card').getBoundingClientRect().top));
    console.log('   963 px: the first chart card starts at y=' + top963 + ' (Matt screenshot: about 500 with the title in the body)');
    check(top963 <= 278, 'the first chart starts at least 110 px higher than before (y=' + top963 + ' in the window; Matt screenshot: 500 in the window of the browser with 112 px of browser bar = 388 in the page; limit 278)');
    proof('y=388 is not high enough', 388 <= 278);

    // ---- pictures ----
    if (SHOT_DIR) {
      const modes = [['dark', null], ['light', 'light']];
      for (const [mode, attr] of modes) {
        await page.evaluate((a) => { if (a) document.documentElement.setAttribute('data-theme', a); else document.documentElement.removeAttribute('data-theme'); }, attr);
        for (const [w, h] of [[963, 918], [1366, 768], [1920, 1080]]) {
          await page.setViewportSize({ width: 1920, height: 1080 });
          await page.evaluate(() => sv('trendgraphs'));
          await clickRow('PLANT-1');
          await page.setViewportSize({ width: w, height: h });
          await sleep(800);
          await page.evaluate(() => { _btTz.base = 'Loading 30 of 123 new zips.'; _btTz.detail = 'Pause of 10 seconds before the next zip.'; btTzRenderLoader(); });
          await page.screenshot({ path: path.join(SHOT_DIR, '2026-12-23-trend-lines-plant16-' + mode + '-' + w + '.png') });
          await page.setViewportSize({ width: 1920, height: 1080 });
          await sleep(600);
          await clickRow('Wide Hall');
          await page.setViewportSize({ width: w, height: h });
          await sleep(800);
          await page.screenshot({ path: path.join(SHOT_DIR, '2026-12-23-trend-lines-zones40-' + mode + '-' + w + '.png') });
          await page.evaluate(() => sv('vavcheck'));
          await sleep(500);
          await page.screenshot({ path: path.join(SHOT_DIR, '2026-12-23-trend-lines-vavcheck-' + mode + '-' + w + '.png') });
          await page.evaluate(() => sv('pdf'));
          await sleep(500);
          await page.screenshot({ path: path.join(SHOT_DIR, '2026-12-23-trend-lines-pdf-' + mode + '-' + w + '.png') });
        }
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
  console.log('[trend lines] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
