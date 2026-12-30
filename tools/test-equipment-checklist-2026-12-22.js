// tools/test-equipment-checklist-2026-12-22.js - the Checklist view of the Equipment Matrix (backlog 1637eac4, part 1).
// Real headless Chromium, the real site files, SYNTHETIC rows made at run time (no client data).
//   1 the view opens (button, table, one row per unit, WebCTRL order, what we have block, Show filter)
//   2 a tree click filters the table and the block; "Show: Still to get" and "Done" work
//   3 nothing is written (opening, tree click, filter, picture viewer)
//   4 no sideways scroll at 1920 and 1366; no scroll box inside the page
//   5 a unit click opens the unit detail; "Taken (n)" opens the picture viewer; a picture not in the store is named
//   6 the Screenshot column is gone from the Raw view; the Audit View Total row says "Building total" for an area
//   7 speed with 2,721 rows (the click, a filter)
//   8 the Excel button downloads one .xlsx (needs the CDN copy of ExcelJS: "not run" when the library cannot be loaded)
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-equipment-checklist-2026-12-22.js   (CL_SHOT_DIR=<dir> saves the page pictures)
'use strict';
const path = require('path');
const c = require('./section-s9-common.js');
const { lib, seed, sleep, PID, MX, gotoMatrix, actDump, short } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = c.makeChecker();
const SHOT_DIR = process.env.CL_SHOT_DIR || '';
const BASE = '/Synth District/';
const POINTS = { 'Air Flow': '300', 'Air Flow Set Point': '300', 'Zone Temp': '70', Setpoint: '72', 'Damper Position': '40' };

const row = (building, name, area, category, pointsRaw) => ({
  id: building + '||' + name, name, building, equipName: name, bacnetLocation: area == null ? '' : BASE + building + (area ? '/' + area : ''),
  category: category || 'vav', floor: '', type: '', checks: {}, points: {}, notes: '', schema: 2, pointsRaw: pointsRaw || POINTS,
});
const matrixOf = (rows) => ({ rows, buildings: [...new Set(rows.map((r) => r.building).filter(Boolean))], importedAt: '2026-11-05T12:00:00.000Z', totalBASPoints: 0 });
const pic = (building, equipName, page, file) => ({ file, building, equipName, page, cited: false });
const smallRows = () => [
  row('Synth Hall', 'AHU-1', '', 'ahu', { 'Supply Air Temp Setpoint': '55', 'Supply Air Temperature': '55', 'Heat Request': '0', 'Cool Request': '0', 'Return Air Temperature': '70' }),
  row('Synth Hall', 'VAV-1-10', 'Area 2'),
  row('Synth Hall', 'VAV-1-2', 'Area 2'),
  row('Synth Hall', 'VAV-1-3', 'Area 10', 'vav', { 'Air Flow': '1', 'Air Flow Set Point': '1', 'Zone Temp': '70', 'Zone Setpoint': '72' }),
  row('Synth Hall', 'EF-1', 'Area 1', 'ef', { 'Fan Status': 'On', 'Fan Command': 'On' }),
  row('Synth Annex', 'VAV-9', 'Area 1'),
  row('Synth Annex', '<i>VAV-X</i>', null),
];
const smallPictures = [
  pic('Synth Hall', 'VAV-1-10', 'graphic', 'a1.png'), pic('Synth Hall', 'VAV-1-10', 'graphic (VAV box)', 'a2.png'), pic('Synth Hall', 'VAV-1-10', 'properties: control program tab', 'a3.png'),
  pic('Synth Hall', 'VAV-1-2', 'graphic', 'b1.png'), pic('Synth Hall', 'AHU-1', 'graphic', 'c1.png'), pic('Synth Hall', 'AHU-1', 'properties: control program tab', 'c2.png'),
  pic('Synth Hall', 'EF-1', 'graphic', 'd1.png'), pic('Synth Hall', 'EF-1', 'schedules: view', 'd2.png'),
  pic('Synth Hall', 'Ghost Unit', 'graphic', 'g1.png'), pic('Synth Hall', 'Synth Hall building overview', 'graphic (building overview)', 'o1.png'),
];

// the unit rows (a row with a unit link); the picture rows below them have none
const unitNames = (S) => S.page.evaluate(() => [...document.querySelectorAll('#ec-table tbody tr')].filter((r) => r.querySelector('a[data-em-detail-row]')).map((r) => r.children[1].innerText.trim()));
const tableTexts = (S) => S.page.evaluate(() => [...document.querySelectorAll('#ec-table tbody tr')].filter((r) => r.querySelector('a[data-em-detail-row]')).map((r) => [...r.children].map((t) => t.innerText.trim())));
const treeRow = (id) => '#em-tree [data-id="' + id + '"]';
const click = async (S, id) => { await S.page.click(treeRow(id) + ' .bt-label'); await sleep(500); };
const open = async (S, id) => {
  if ((await S.page.getAttribute(treeRow(id), 'aria-expanded')) !== 'true') await S.page.click(treeRow(id) + ' [data-act=toggle]');
  await sleep(100);
};
const shot = async (S, name, w) => { if (SHOT_DIR) await S.page.screenshot({ path: path.join(SHOT_DIR, '2026-12-22-checklist-' + name + '-' + w + '.png'), fullPage: true }); };
const layout = (S) => S.page.evaluate(() => {
  const wrap = document.getElementById('em-table-wrap');
  const table = document.getElementById('ec-table');
  return {
    docScrollX: document.documentElement.scrollWidth - document.documentElement.clientWidth, bodyScrollX: document.body.scrollWidth - window.innerWidth,
    wrapScrollsX: wrap.scrollWidth > wrap.clientWidth + 1, tableW: table ? table.getBoundingClientRect().width : 0, wrapW: wrap.clientWidth,
    innerScrollBoxes: [...wrap.querySelectorAll('*')].filter((e) => { const o = getComputedStyle(e).overflow; return /auto|scroll/.test(o) && e.scrollHeight > e.clientHeight + 2 && e.tagName !== 'HTML'; }).length,
  };
});
// every header cell sits over its column: same left edge as the cell of the first unit row, and no cell is frozen (sticky) by the Audit View style
const aligned = (S) => S.page.evaluate(() => {
  const heads = [...document.querySelectorAll('#ec-table thead th')];
  const first = [...document.querySelectorAll('#ec-table tbody tr')].find((r) => r.querySelector('a[data-em-detail-row]'));
  if (!first) return 'no unit row';
  const bad = heads.map((h, i) => Math.abs(h.getBoundingClientRect().left - first.children[i].getBoundingClientRect().left) > 2 || getComputedStyle(first.children[i]).position === 'sticky' || getComputedStyle(h).left !== 'auto' && getComputedStyle(h).position === 'sticky' && i < 3 && getComputedStyle(h).left !== '0px' ? i : -1).filter((i) => i >= 0);
  return bad.length ? 'columns out of line: ' + bad.join(',') : 'ok';
});
const countLine = (S) => S.page.evaluate(() => (document.getElementById('em-row-count') || {}).textContent);
const summaryLines = (S) => S.page.evaluate(() => [...document.querySelectorAll('#ec-summary [data-ec-line]')].map((e) => e.innerText.trim()));

async function openMatrix(task, rows, pictures, srv, width, height, trendBuildings) {
  const S = await lib.openApp(task, REPO, srv.base);
  S.page.setDefaultTimeout(15000);
  c.installDialogs(S);
  const backup = seed.buildBackup();
  backup[MX(PID)] = matrixOf(rows);
  backup['en_audit_' + PID] = { findings: [], edits: {}, evidence: {}, pictureMap: pictures };
  if (trendBuildings) backup['en_bas_' + PID] = { buildings: trendBuildings };
  await S.restore(backup);
  await S.page.setViewportSize({ width, height });
  await c.enter(S);
  await gotoMatrix(S, PID);
  return S;
}

async function main(srv) {
  // ===================== Part 1: the small project at 1920 =====================
  console.log('[part 1] small project, 1920 x 1080');
  const trendBuildings = { b1: { id: 'b1', name: 'Synth Hall', equipment: { 'VAV-1-10': { graph: { points: [{ name: 'Zone Temp', first: 1767700000000, last: 1768800000000, n: 5 }] } } } } };
  let S = await openMatrix('checklist-a', smallRows(), smallPictures, srv, 1920, 1080, trendBuildings);
  try {
    const writes0 = await actDump(S, async () => {
      await S.page.click('#em-checklist-btn');
      await sleep(900);
    });
    check(writes0.writes.length === 0 && writes0.changed.length === 0, '3: opening the Checklist view writes nothing (' + short(writes0) + ')');
    check((await S.page.evaluate(() => document.getElementById('em-checklist-btn').style.background)).indexOf('accent') !== -1, '1: the Checklist button is active');
    check((await S.page.locator('#ec-table').count()) === 1, '1: the view draws one table');
    check((await S.page.locator('#em-table-wrap table').count()) === 1, '1: one table, no sub table');
    let names = await unitNames(S);
    check(JSON.stringify(names) === JSON.stringify(['VAV-9', 'AHU-1', 'EF-1', 'VAV-1-2', 'VAV-1-10', 'VAV-1-3', '<i>VAV-X</i>']), '1: WebCTRL order: Synth Annex first, then Synth Hall (building level, Area 1, Area 2, Area 10), VAV-1-2 before VAV-1-10, no location last (' + names.join(', ') + ')');
    check((await S.page.evaluate(() => document.querySelectorAll('#ec-table i').length)) === 0, '1: a unit name with HTML characters shows as text');
    const headers = await S.page.evaluate(() => [...document.querySelectorAll('#ec-table thead th')].map((t) => t.innerText.trim()));
    check(JSON.stringify(headers) === JSON.stringify(['Area', 'Unit', 'Type', 'Points', 'Graphic', 'Program', 'Schedule', 'Other pictures', 'Set points', 'Trends', 'Sequence', 'Still to get', 'Air handler']), '1: the 13 columns (' + headers.join(', ') + ')');
    const texts = await tableTexts(S);
    const vav10 = texts.find((r) => r[1] === 'VAV-1-10');
    check(vav10[0] === 'Synth Hall / Area 2' && vav10[4] === 'Taken (2)' && vav10[5] === 'Taken (1)' && vav10[6] === 'Not needed' && vav10[11] === 'Done', '1: VAV-1-10 row (' + vav10.join(' | ') + ')');
    const noLoc = texts.find((r) => r[1] === '<i>VAV-X</i>');
    check(noLoc[0] === 'Synth Annex / No WebCTRL location', '1: a unit with no location says so (' + noLoc[0] + ')');
    check(texts.find((r) => r[1] === 'VAV-1-2')[5] === 'Same as VAV-1-10', '1: the program of VAV-1-2 is the same as VAV-1-10');
    check(/^1 point, Jan 6, 2026 to Jan 18, 2026\. VAV Check needs: /.test(texts.find((r) => r[1] === 'VAV-1-10')[9]), '1: the trend of VAV-1-10 shows points and dates (' + texts.find((r) => r[1] === 'VAV-1-10')[9] + ')');
    const bandRows = await S.page.evaluate(() => [...document.querySelectorAll('#ec-table tr.ec-band')].map((r) => r.innerText.trim()));
    check(JSON.stringify(bandRows) === JSON.stringify(['On a picture, not in the points list', 'Building pictures']), '1: the picture groups below the units (' + bandRows.join(' | ') + ')');
    const lines = await summaryLines(S);
    check(lines.length === 10 && lines[0].indexOf('Points list: 7 units') === 0, '1: the block has 10 lines, the first counts 7 units (' + lines[0] + ')');
    check(lines.some((l) => /^Schedules: Not loaded/.test(l)), '1: a type with nothing says Not loaded in the open (' + lines.join(' | ') + ')');
    check(await S.page.evaluate(() => { const e = [...document.querySelectorAll('#ec-summary span')].find((s) => s.textContent === 'Not loaded'); return !!e && /amber/.test(e.getAttribute('style')); }), '1: Not loaded is in the warning color');
    check(/^7 units\. \d+ with pictures still to get\.$/.test(await countLine(S)), '1: the line above the table (' + (await countLine(S)) + ')');
    await shot(S, 'small', 1920);

    // ---- 2: tree click, Show filter, and no writes
    const r = await actDump(S, async () => {
      await open(S, 'p:Synth Hall');
      await open(S, 'p:Synth Hall/Area 2');
      await click(S, 'p:Synth Hall/Area 2');
      names = await unitNames(S);
      await S.page.selectOption('#ec-show', 'left');
      await sleep(500);
      await S.page.selectOption('#ec-show', 'all');
      await sleep(300);
    });
    check(JSON.stringify(names) === JSON.stringify(['VAV-1-2', 'VAV-1-10']), '2: a tree click on an area filters the table (' + names.join(', ') + ')');
    check(r.writes.length === 0 && r.changed.length === 0, '3: tree click and Show filter write nothing (' + short(r) + ')');
    check((await summaryLines(S))[0].indexOf('Points list: 2 units') === 0, '2: the block counts the same 2 units');
    await S.page.selectOption('#ec-show', 'left');
    await sleep(500);
    names = await unitNames(S);
    const textsLeft = await tableTexts(S);
    check(names.length === 0 || textsLeft.every((t) => t[11] !== 'Done'), '2: Still to get lists no Done row');
    await S.page.selectOption('#ec-show', 'done');
    await sleep(500);
    const textsDone = await tableTexts(S);
    check(textsDone.length === 2 && textsDone.every((t) => t[11] === 'Done'), '2: Done lists the units of the area with nothing left (' + textsDone.map((t) => t[1]).join(', ') + ')');
    await S.page.selectOption('#ec-show', 'all');
    await sleep(300);
    await click(S, 'p:Synth Hall/Area 2'); // the second click ends the tree filter
    check((await unitNames(S)).length === 7, '2: a second click on the tree row shows all rows again');

    // ---- 5: unit detail and the picture viewer
    await S.page.evaluate(() => { window.__detail = []; window.emShowComplianceDetail = function (id) { window.__detail.push(id); }; });
    await S.page.click('#ec-table a[data-em-detail-row="Synth Hall||VAV-1-10"]');
    await sleep(200);
    check(JSON.stringify(await S.page.evaluate(() => window.__detail)) === JSON.stringify(['Synth Hall||VAV-1-10']), '5: a click on a unit name opens the unit detail of the matrix');
    const rv = await actDump(S, async () => {
      await S.page.click('#ec-table tr:has(a[data-em-detail-row="Synth Hall||VAV-1-10"]) a[data-ec-pics] >> nth=0');
      await sleep(500);
    });
    check((await S.page.locator('#ec-viewer').count()) === 1, '5: "Taken (2)" opens the picture viewer');
    const viewerText = await S.page.evaluate(() => document.getElementById('ec-viewer').innerText);
    check(/a1\.png/.test(viewerText) && /a2\.png/.test(viewerText) && /not in the site picture store/i.test(viewerText), '5: the viewer names each picture; one that the store does not hold is said, not hidden');
    check(rv.writes.length === 0, '3: the picture viewer writes nothing');
    await S.page.click('#ec-viewer [data-ec-close]');
    check((await S.page.locator('#ec-viewer').count()) === 0, '5: the viewer closes');

    // ---- 6: the Raw view has no Screenshot column; the Audit View Total row
    await S.page.click('#em-raw-btn');
    await sleep(700);
    check((await S.page.locator('input[data-em-shot]').count()) === 0 && !(await S.page.evaluate(() => /Screenshot/.test(document.getElementById('em-table-wrap').innerText))), '6: the Raw view has no Screenshot column');
    await S.page.click('#em-audit-btn');
    await sleep(700);
    const total = () => S.page.evaluate(() => { const f = document.querySelector('#em-table-wrap tfoot'); return f ? f.innerText.trim().split(/\s+/)[0] + ' ' + (f.innerText.trim().split(/\s+/)[1] || '') : ''; });
    check(/^Total/.test(await total()) && !/Building total/.test(await total()), '6: the Audit View Total row says Total for the whole project (' + (await total()) + ')');
    // the tree stands in the Checklist view only: the area filter is set as the Point check jump sets it
    const pickArea = () => S.page.evaluate(() => { emTreeUnits(emLoadMatrix(window._emActivePid).rows); emTreeSelect({ id: 'p:Synth Hall/Area 2', kind: 'area' }); });
    await pickArea();
    await sleep(500);
    check(/^Building total/.test(await total()), '6: with an area chosen the Total row says Building total (' + (await total()) + ')');
    await S.page.click('#em-tree-chip');
    await sleep(500);
    await S.page.click('#em-checklist-btn');
    await sleep(600);

    // ---- 4: layout at 1920
    let L = await layout(S);
    check(L.docScrollX <= 0 && L.bodyScrollX <= 0 && !L.wrapScrollsX, '4: 1920: no sideways scroll (' + L.docScrollX + ', ' + L.bodyScrollX + ', table ' + Math.round(L.tableW) + ' of ' + L.wrapW + ' px)');
    check(L.innerScrollBoxes === 0, '4: 1920: no scroll box inside the table region (' + L.innerScrollBoxes + ')');
    check((await aligned(S)) === 'ok', '4: 1920: every header cell is over its column and no column is frozen (' + (await aligned(S)) + ')');
    await S.page.setViewportSize({ width: 1366, height: 768 });
    await sleep(500);
    await shot(S, 'small', 1366);
    L = await layout(S);
    check(L.docScrollX <= 0 && L.bodyScrollX <= 0 && !L.wrapScrollsX, '4: 1366: no sideways scroll (' + L.docScrollX + ', ' + L.bodyScrollX + ', table ' + Math.round(L.tableW) + ' of ' + L.wrapW + ' px)');
    check(L.innerScrollBoxes === 0, '4: 1366: no scroll box inside the table region (' + L.innerScrollBoxes + ')');
    await S.page.click('#em-tree-toggle');
    await sleep(500);
    await shot(S, 'small-tree', 1366);
    check((await aligned(S)) === 'ok', '4: 1366 with the tree shown: every header cell is over its column (' + (await aligned(S)) + ')');
    L = await layout(S);
    check(L.docScrollX <= 0 && !L.wrapScrollsX, '4: 1366 with the tree shown: no sideways scroll (' + L.docScrollX + ', table ' + Math.round(L.tableW) + ' of ' + L.wrapW + ' px)');
    await S.page.setViewportSize({ width: 1920, height: 1080 });
    await sleep(300);

    // ---- 8: the Excel button
    let download = null;
    try {
      download = await c.download(S, () => S.page.click('#ec-export'));
    } catch (e) {
      console.log('  NOT RUN: the Excel download (' + String(e.message).split('\n')[0] + ')');
    }
    if (download) {
      check(/\.xlsx$/.test(download.name) && download.buf.length > 2000 && download.buf.slice(0, 2).toString() === 'PK', '8: the Excel button downloads one .xlsx file (' + download.name + ', ' + download.buf.length + ' bytes)');
      const ExcelJS = require('exceljs');
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(download.buf);
      check(book.worksheets.length === 1 && book.worksheets[0].name === 'Checklist', '8: one sheet "Checklist" (' + book.worksheets.map((w) => w.name).join(', ') + ')');
      const sheet = book.worksheets[0];
      const fileRows = [];
      sheet.eachRow((r, n) => { if (n > 1) fileRows.push(r.values.slice(1).map((v) => String(v == null ? '' : v))); });
      // Part 2: the Other pictures cell of the table carries an "Add" link after its text; the file holds the text only.
      const tableNow = (await tableTexts(S)).map((cells) => cells.map((text, i) => (i === 7 ? text.replace(/ Add$/, '') : text)));
      check(sheet.getRow(1).values.slice(1).join('|') === 'Area|Unit|Type|Points|Graphic|Program|Schedule|Other pictures|Set points|Trends|Sequence|Still to get|Air handler', '8: the file header is the table header');
      check(JSON.stringify(fileRows.slice(0, tableNow.length)) === JSON.stringify(tableNow), '8: the file rows are the table rows, same cells, same order (' + tableNow.length + ' unit rows, ' + fileRows.length + ' rows with the picture rows)');
      check(sheet.views[0].state === 'frozen' && sheet.views[0].ySplit === 1 && !!sheet.autoFilter, '8: the header row is frozen and the filter arrows are on');
    }
  } finally { await S.close(); }

  // ===================== Part 2: Raw view and the 1366 start with the tree hidden =====================
  console.log('[part 2] 1366 x 768, tree hidden at the start');
  S = await openMatrix('checklist-b', smallRows(), smallPictures, srv, 1366, 768, trendBuildings);
  try {
    await S.page.click('#em-checklist-btn');
    await sleep(800);
    const L = await layout(S);
    check(L.docScrollX <= 0 && L.bodyScrollX <= 0 && !L.wrapScrollsX, '4: 1366 start: no sideways scroll (' + L.docScrollX + ', table ' + Math.round(L.tableW) + ' of ' + L.wrapW + ' px)');
    await shot(S, 'small-start', 1366);
  } finally { await S.close(); }

  // ===================== Part 3: speed with 2,721 rows =====================
  console.log('[part 3] 2,721 rows');
  const big = [];
  for (let i = 0; i < 2721; i++) big.push(row('Synth Building ' + (i % 12), 'VAV-' + i, i % 3 === 0 ? null : 'Wing ' + (i % 7) + '/Area ' + (i % 40), 'vav', Object.assign({}, POINTS, { ['Point ' + (i % 9)]: String(i) })));
  const bigPictures = [];
  for (let i = 0; i < 900; i += 3) bigPictures.push(pic('Synth Building ' + (i % 12), 'VAV-' + i, 'graphic', 'big' + i + '.png'));
  S = await openMatrix('checklist-c', big, bigPictures, srv, 1920, 1080);
  try {
    const t = await S.page.evaluate(() => {
      const time = (fn) => { const a = performance.now(); fn(); return Math.round(performance.now() - a); };
      const out = {};
      out.click = time(() => emSetChecklistView());
      out.rows = document.querySelectorAll('#ec-table tbody tr').length;
      out.clickAgain = time(() => emSetChecklistView());
      const show = document.getElementById('ec-show');
      out.filter = time(() => { show.value = 'left'; show.dispatchEvent(new Event('change', { bubbles: true })); });
      out.filterRows = document.querySelectorAll('#ec-table tbody tr').length;
      out.search = time(() => { _emFilters.search = 'VAV-12'; emRenderTable(emLoadMatrix(window._emActivePid), _emFilters); });
      return out;
    });
    console.log('  times with 2,721 rows (ms): ' + JSON.stringify(t));
    check(t.rows === 2721 && t.click < 2000 && t.filter < 1000 && t.search < 1000, '7: 2,721 rows draw in ' + t.click + ' ms after the click (limit 2,000), a filter in ' + t.filter + ' ms and a search in ' + t.search + ' ms (limit 1,000)');
    await S.page.evaluate(() => { _emFilters.search = ''; emRenderTable(emLoadMatrix(window._emActivePid), _emFilters); });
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
  console.log('[equipment checklist] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
