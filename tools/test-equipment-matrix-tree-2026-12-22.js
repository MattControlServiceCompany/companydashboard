// tools/test-equipment-matrix-tree-2026-12-22.js - the WebCTRL-style tree on the left of the Equipment Matrix tab (backlog 789041bb).
// 2026-12-30: the tree stands in the Checklist view ONLY (Matt: the table takes the width in every other view). Every tree step below runs in the Checklist view.
// Real headless Chromium, the real site files, SYNTHETIC rows made at run time (no client data). Covers acceptance criteria 1 to 9:
//   1 layout (320 px, own scroll, sticky header, no sideways page scroll at 1920 and 1366, Hide tree / Show tree, storage keys, hidden under 1500 px)
//   2 content (building > area > unit, no path, slash in a building name, no building, building icon, phantom rows only in Raw View, escaping)
//   3 clicks (building = building filter, area = prefix of area NAMES, unit = one row, second click ends it, AND with type and search)
//   4 one filter (emFilterRows reads filters.tree; names compared as a list: "Area 1" does not take "Area 10")
//   5 the building filter and the tree agree (by hand, "All Buildings")
//   6 views (Summary, Counts, Sequence hide the tree and end an area or unit filter)
//   7 the line #em-row-count   8 speed with 3,000 rows (printed)   9 no database write
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-equipment-matrix-tree-2026-12-22.js
'use strict';
const path = require('path');
const c = require('./section-s9-common.js');
const { lib, seed, sleep, PID, MX, gotoMatrix, actDump, short } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
setTimeout(() => { console.log('  FAIL: time limit of 420 s'); process.exit(1); }, 420000).unref(); // a hang fails fast
const { st, check } = c.makeChecker();
const SHOT_DIR = process.env.TREE_SHOT_DIR || '';
const BASE = '/Synth District/';
const TREE_KEY = 'ch_eqmatrix_tree';
const OPEN_KEY = 'ch_eqmatrix_tree_open_' + PID;

const row = (building, name, area, category) => ({ id: building + '||' + name, name, building, equipName: name, bacnetLocation: area == null ? '' : BASE + (building || 'Nowhere') + '/' + area, category: category || 'vav', floor: '', type: '', checks: {}, points: {}, notes: '' });
function rowsWithPaths() {
  return [
    row('Synth Hall', 'AHU-1', 'Area 1/Wing A', 'ahu'),
    row('Synth Hall', 'VAV-1', 'Area 1/Wing A'),
    row('Synth Hall', 'VAV-2', 'Area 1/Wing A'),
    row('Synth Hall', 'VAV-3', 'Area 1/Wing B'),
    row('Synth Hall', 'VAV-9', 'Area 10'),
    row('Synth Hall', 'VAV-4', 'Area 2'),
    row('Synth Hall', '<i>VAV-X</i>', 'Area 2'),
    row('Synth Hall', 'VAV-4 - Supply Duct', 'Area 2'), // a phantom row (emIsPhantomRow)
    row('Synth Hall', 'EF-1', null, 'exhaust'),
    row('Synth Annex', 'VAV-5', 'Area 1'),
    row('Synth Annex', 'VAV-6', 'Area 1'),
    row('North/South Hall', 'VAV-7', 'Area 9'),
    row('', 'VAV-8', null),
  ];
}
function rowsWithoutPaths() {
  return rowsWithPaths().map((r) => Object.assign({}, r, { bacnetLocation: '' }));
}
const matrixOf = (rows) => ({ rows, buildings: [...new Set(rows.map((r) => r.building).filter(Boolean))], importedAt: '2026-01-05T00:00:00.000Z', totalBASPoints: 0 });
const NAMES_ALL = ['AHU-1', 'VAV-1', 'VAV-2', 'VAV-3', 'VAV-9', 'VAV-4', '<i>VAV-X</i>', 'EF-1', 'VAV-5', 'VAV-6', 'VAV-7', 'VAV-8'];

// the unit names of the table of the view now: the Checklist table (unit rows) or, in Raw and Audit View, the Equipment Name column
const nameCol = (S) => S.page.evaluate(() => {
  if (document.getElementById('ec-table')) return [...document.querySelectorAll('#ec-table tbody tr')].filter((r) => r.querySelector('a[data-em-detail-row]')).map((r) => r.children[1].innerText.trim()).sort();
  const ths = [...document.querySelectorAll('#em-table-wrap thead th')];
  const i = ths.findIndex((t) => /^Equipment Name/.test(t.innerText.trim()));
  return [...document.querySelectorAll('#em-table-wrap tbody tr')].filter((t) => t.children.length > i && i >= 0 && !t.querySelector('td[colspan]')).map((t) => t.children[i].innerText.trim()).sort();
});
const sorted = (list) => list.slice().sort();
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const treeRow = (id) => '#em-tree [data-id="' + id + '"]';
const selectedRows = (S) => S.page.evaluate(() => [...document.querySelectorAll('#em-tree .bt-selected')].map((e) => e.getAttribute('data-id')));
const topLabels = (S) => S.page.evaluate(() => [...document.querySelectorAll('#em-tree [aria-level="1"] .bt-label')].map((e) => e.textContent));
const view = async (S, id) => { await S.page.click('#em-' + id + '-btn'); await sleep(500); };
const open = async (S, id) => {
  if ((await S.page.getAttribute(treeRow(id), 'aria-expanded')) !== 'true') await S.page.click(treeRow(id) + ' [data-act=toggle]');
  await sleep(100);
};
const click = async (S, id) => { await S.page.click(treeRow(id) + ' .bt-label'); await sleep(450); };
const shot = async (S, name, w) => { if (SHOT_DIR) await S.page.screenshot({ path: path.join(SHOT_DIR, '2026-12-22-matrix-tree-' + name + '-' + w + '.png') }); };
const layout = (S) => S.page.evaluate(() => {
  const r = (id) => { const e = document.getElementById(id); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, display: getComputedStyle(e).display, overflow: getComputedStyle(e).overflow }; };
  const wrap = document.getElementById('em-table-wrap');
  const th = wrap.querySelector('thead th');
  return {
    tree: r('em-tree'), wrap: r('em-table-wrap'), toolbar: r('em-filter-bldg'), stats: r('em-line2'),
    docScrollX: document.documentElement.scrollWidth - document.documentElement.clientWidth, bodyScrollX: document.body.scrollWidth - window.innerWidth,
    wrapScrollsY: wrap.scrollHeight > wrap.clientHeight, wrapScrollsX: wrap.scrollWidth > wrap.clientWidth,
    thSticky: th ? getComputedStyle(th).position : '', toggleText: (document.getElementById('em-tree-toggle') || {}).textContent, toggleDisplay: getComputedStyle(document.getElementById('em-tree-toggle')).display,
    toggleFirst: (() => { const t = document.getElementById('em-tree-toggle'); return t && t.nextElementSibling && t.nextElementSibling.id === 'em-filter-bldg'; })(),
  };
});

async function openMatrix(task, rows, srv, width, height) {
  const S = await lib.openApp(task, REPO, srv.base);
  S.page.setDefaultTimeout(10000);
  c.installDialogs(S);
  const backup = seed.buildBackup();
  backup[MX(PID)] = matrixOf(rows);
  await S.restore(backup);
  await S.page.setViewportSize({ width, height });
  await c.enter(S);
  await gotoMatrix(S, PID);
  await S.page.click('#em-checklist-btn');
  await sleep(900);
  return S;
}

async function main(srv) {
  // ===================== Part 1: rows WITH WebCTRL paths. Start narrow (1366): the tree is hidden at the start. =====================
  console.log('[part 1] rows with paths, 1366 x 768');
  let S = await openMatrix('tree-a', rowsWithPaths(), srv, 1366, 768);
  try {
    let L = await layout(S);
    check(L.tree.display === 'none' && L.toggleText === 'Show tree', '1: under 1500 px the tree is hidden at the start and the button says Show tree (' + L.tree.display + ', "' + L.toggleText + '")');
    check(L.toggleFirst, '1: the tree button is the first control of the row that holds the building filter');
    check((await S.page.evaluate((k) => localStorage.getItem(k), TREE_KEY)) === null, '1: opening the page writes no tree choice');
    await shot(S, 'hidden', 1366);
    await S.page.click('#em-tree-toggle');
    await sleep(400);
    L = await layout(S);
    check(L.tree.display !== 'none' && Math.round(L.tree.w) === 320 && L.toggleText === 'Hide tree', '1: Show tree shows a 320 px tree, the button says Hide tree (' + Math.round(L.tree.w) + ' px)');
    check((await S.page.evaluate((k) => localStorage.getItem(k), TREE_KEY)) === 'shown', '1: the choice is kept in localStorage ' + TREE_KEY);
    check(L.docScrollX <= 0 && L.bodyScrollX <= 0, '1366: no sideways page scroll (' + L.docScrollX + ', ' + L.bodyScrollX + ')');
    check(L.tree.y >= L.wrap.y - 10 && Math.abs(L.tree.y + L.tree.h - (L.wrap.y + L.wrap.h)) <= 20, '1366: the tree has the height of the table region (tree ' + Math.round(L.tree.y) + '+' + Math.round(L.tree.h) + ', table ' + Math.round(L.wrap.y) + '+' + Math.round(L.wrap.h) + ')');
    check(L.tree.x + L.tree.w <= L.wrap.x + 1, '1366: the tree is at the left of the table (no overlap)');
    await S.page.setViewportSize({ width: 1920, height: 1080 });
    await sleep(300);
    L = await layout(S);
    check(L.docScrollX <= 0 && L.bodyScrollX <= 0, '1920: no sideways page scroll (' + L.docScrollX + ', ' + L.bodyScrollX + ')');
    check(L.wrap.overflow.indexOf('scroll') >= 0 && L.thSticky === 'sticky', '1: the table wrap scrolls (' + L.wrap.overflow + ') and its header is sticky (' + L.thSticky + ')');
    check(L.stats && L.stats.x <= L.tree.x && L.stats.x + L.stats.w >= L.wrap.x + L.wrap.w - 2, '1: the stats bar stays full width (' + (L.stats && Math.round(L.stats.w)) + ' px)');

    // ---------- 2: content ----------
    const tops = await topLabels(S);
    check(same(tops, ['No building', 'North/South Hall', 'Synth Annex', 'Synth Hall']), '2: top level = the buildings, a slash in a name makes no level, rows with no building are under "No building" (' + tops.join(' | ') + ')');
    const topKinds = await S.page.evaluate(() => [...document.querySelectorAll('#em-tree [aria-level="1"]')].map((e) => e.className));
    check(topKinds.every((k) => /bt-building/.test(k) && !/bt-site/.test(k)), '2: the top level rows have the building kind (icon), not the site kind');
    check((await S.page.evaluate(() => document.querySelectorAll('#em-tree [aria-expanded="true"]').length)) === 0, '2: branches are closed at the first open');
    const unitsAudit = await S.page.evaluate(() => _emTree.units.length);
    check(unitsAudit === 12, '2: Audit View: 12 units in the tree, the phantom row is not one of them (' + unitsAudit + ')');
    await open(S, 'p:Synth Hall');
    let kids = await S.page.evaluate(() => [...document.querySelectorAll('#em-tree [aria-level="2"]')].map((e) => e.className.replace(/bt-row |bt-selected/g, '').trim() + ':' + e.querySelector('.bt-label').textContent));
    check(JSON.stringify(kids) === JSON.stringify(['bt-area:Area 1', 'bt-area:Area 2', 'bt-area:Area 10', 'bt-unit:EF-1']), '2: Synth Hall holds its areas (natural order), then the unit that has no path directly under the building (' + kids.join(', ') + ')');
    await open(S, 'p:Synth Hall/Area 1');
    await open(S, 'p:Synth Hall/Area 2');
    kids = await S.page.evaluate(() => [...document.querySelectorAll('#em-tree [aria-level="3"]')].map((e) => e.querySelector('.bt-label').textContent));
    check(kids.includes('Wing A') && kids.includes('Wing B') && kids.includes('<i>VAV-X</i>'), '2: areas below areas show; a unit name with HTML characters shows as text (' + kids.join(', ') + ')');
    check((await S.page.evaluate(() => document.querySelectorAll('#em-tree i').length)) === 0, '2: names go into the tree as text (no <i> element made)');
    check((await S.page.evaluate(() => document.querySelectorAll('#em-tree .bt-count, #em-tree .bt-mark').length)) === 0, '2: no status marks and no counts in the tree');
    const openSaved = await S.page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), OPEN_KEY);
    check(Array.isArray(openSaved) && openSaved.includes('p:Synth Hall'), '1: the open branches are kept in ' + OPEN_KEY + ' (' + JSON.stringify(openSaved) + ')');

    // ---------- 3: clicks ----------
    await click(S, 'p:Synth Hall');
    check((await S.page.evaluate(() => document.getElementById('em-filter-bldg').value)) === 'Synth Hall', '3: a click on a building sets the building filter (one truth)');
    check(same(await nameCol(S), ['AHU-1', 'VAV-1', 'VAV-2', 'VAV-3', 'VAV-9', 'VAV-4', '<i>VAV-X</i>', 'EF-1']), '3: building click: the table shows that building (' + (await nameCol(S)).join(', ') + ')');
    await click(S, 'p:Synth Hall/Area 1');
    check(same(await nameCol(S), ['AHU-1', 'VAV-1', 'VAV-2', 'VAV-3']), '3/4: area click: the rows of that area and of the areas below it, not "Area 10", not the Annex "Area 1" (' + (await nameCol(S)).join(', ') + ')');
    check(JSON.stringify(await selectedRows(S)) === JSON.stringify(['p:Synth Hall/Area 1']), '3: the area row is the selected row');
    const countText = await S.page.evaluate(() => document.getElementById('em-row-count').textContent);
    check(/^4 units\./.test(countText), '7: the line of #em-row-count counts the units of the tree filter (' + countText + ')');
    await shot(S, 'area-selected-audit', 1920);
    // AND with the type, the search box
    await S.page.selectOption('#em-filter-type', 'ahu');
    await sleep(500);
    check(same(await nameCol(S), ['AHU-1']), '3: the type filter works with the tree filter (AND)');
    check(JSON.stringify(await selectedRows(S)) === JSON.stringify(['p:Synth Hall/Area 1']), '3: a type choice keeps the tree selection');
    await S.page.selectOption('#em-filter-type', '');
    await S.page.fill('#em-filter-search', 'VAV-2');
    await sleep(700);
    check(same(await nameCol(S), ['VAV-2']), '3: the search box works with the tree filter (AND)');
    await S.page.fill('#em-filter-search', '');
    await sleep(700);
    // a unit
    await open(S, 'p:Synth Hall/Area 1/Wing A');
    await click(S, 'u:Synth Hall||VAV-2');
    check(same(await nameCol(S), ['VAV-2']), '3: unit click: the table shows that one row');
    await click(S, 'u:Synth Hall||VAV-2');
    check(same(await nameCol(S), NAMES_ALL), '3: a second click on the selected row ends the filter: all rows again (' + (await nameCol(S)).length + ')');
    check((await selectedRows(S)).length === 0 && (await S.page.evaluate(() => document.getElementById('em-filter-bldg').value)) === '', '3: no row is selected, the building filter is All Buildings');
    // no building, slash building
    await click(S, 'p:No building');
    check(same(await nameCol(S), ['VAV-8']), '3: the "No building" row shows the rows that have no building');
    await click(S, 'p:No building');
    await click(S, 'p:North/South Hall');
    check(same(await nameCol(S), ['VAV-7']), '2/3: a building name with a slash is one building (VAV-7)');
    await click(S, 'p:North/South Hall');

    // ---------- 4: one filter ----------
    const src = await S.page.evaluate(() => ({
      viaFilter: emFilterRows.toString().indexOf('emTreeMatches') >= 0,
      direct: emFilterRows(emLoadMatrix(window._emActivePid).rows, { tree: { building: 'Synth Hall', area: ['Area 1'], rowId: '', id: '' } }).map((r) => r.equipName).sort(),
      list: emTreeMatches({ building: 'Synth Hall', bacnetLocation: '/Synth District/Synth Hall/Area 10' }, { building: 'Synth Hall', area: ['Area 1'], rowId: '' }),
    }));
    check(src.viaFilter, '4: emFilterRows (the one toolbar filter) reads filters.tree');
    check(JSON.stringify(src.direct) === JSON.stringify(['AHU-1', 'VAV-1', 'VAV-2', 'VAV-3']) && src.list === false, '4: the area names are compared as a list ("Area 10" is not under "Area 1")');

    // ---------- 5: the building filter and the tree ----------
    await click(S, 'p:Synth Hall/Area 1');
    await S.page.selectOption('#em-filter-bldg', 'Synth Annex');
    await sleep(500);
    check(JSON.stringify(await selectedRows(S)) === JSON.stringify(['p:Synth Annex']) && same(await nameCol(S), ['VAV-5', 'VAV-6']), '5: a building chosen by hand ends the area filter and the tree selection moves to that building');
    await S.page.selectOption('#em-filter-bldg', '');
    await sleep(500);
    check((await selectedRows(S)).length === 0 && same(await nameCol(S), NAMES_ALL), '5: All Buildings clears the tree selection');

    // ---------- 6: the other views ----------
    for (const [id, label] of [['summary', 'Summary'], ['counts', 'Counts'], ['sequence', 'Sequence']]) {
      await click(S, 'p:Synth Hall/Area 1');
      await view(S, id);
      const hidden = await S.page.evaluate(() => ({ tree: getComputedStyle(document.getElementById('em-tree')).display, btn: getComputedStyle(document.getElementById('em-tree-toggle')).display, tree_: _emFilters.tree, building: _emFilters.building }));
      check(hidden.tree === 'none' && hidden.btn === 'none' && hidden.tree_ === null, '6: ' + label + ': the tree and its button are hidden and the area filter has ended');
      check(hidden.building === 'Synth Hall', '6: ' + label + ': the building filter stays as it works today (' + hidden.building + ')');
      await view(S, 'checklist');
      const back = await layout(S);
      check(back.tree.display !== 'none' && back.toggleDisplay !== 'none', '6: back in the Checklist view the tree and its button show again (' + label + ')');
      check(JSON.stringify(await selectedRows(S)) === JSON.stringify(['p:Synth Hall']), '5/6: the tree selection is the building of the filter (' + label + ')');
      check(same(await nameCol(S), ['AHU-1', 'VAV-1', 'VAV-2', 'VAV-3', 'VAV-9', 'VAV-4', '<i>VAV-X</i>', 'EF-1']), '6: the table is the building rows, none hidden by an area filter (' + label + ')');
      await S.page.selectOption('#em-filter-bldg', '');
      await sleep(400);
    }

    // ---------- Raw View and Audit View: no tree; the phantom row is a Raw View row, not a tree unit ----------
    const unitsChecklist = await S.page.evaluate(() => _emTree.units.length);
    check(unitsChecklist === 12, '2: Checklist: 12 units in the tree, the phantom row is not one of them (' + unitsChecklist + ')');
    for (const id of ['raw', 'audit']) {
      await view(S, id);
      const noTree = await S.page.evaluate(() => ({ tree: getComputedStyle(document.getElementById('em-tree')).display, btn: getComputedStyle(document.getElementById('em-tree-toggle')).display }));
      check(noTree.tree === 'none' && noTree.btn === 'none', '1: ' + id + ': no tree and no Hide tree button');
    }
    await view(S, 'raw');
    check((await nameCol(S)).includes('VAV-4 - Supply Duct'), '2: Raw View lists the phantom row');
    await view(S, 'checklist');

    // ---------- the "Find a room" box still works beside the tree ----------
    await S.page.fill('#rl-search', 'VAV');
    await sleep(600);
    const rl = await S.page.evaluate(() => ({ results: getComputedStyle(document.getElementById('rl-results')).display, table: getComputedStyle(document.getElementById('em-table-wrap')).display, tree: getComputedStyle(document.getElementById('em-tree')).display, rb: document.getElementById('rl-results').getBoundingClientRect(), tb: document.getElementById('em-tree').getBoundingClientRect() }));
    check(rl.results !== 'none' && rl.table === 'none' && rl.tree !== 'none' && rl.tb.x + rl.tb.width <= rl.rb.x + 1, '1: the Find a room results show right of the tree, in place of the table');
    await S.page.fill('#rl-search', '');
    await sleep(400);
    check((await S.page.evaluate(() => getComputedStyle(document.getElementById('em-table-wrap')).display)) !== 'none', '1: clearing the box shows the table again');

    // ---------- Hide tree / Show tree ----------
    await click(S, 'p:Synth Hall/Area 1');
    await shot(S, 'area-selected-audit-b', 1920);
    await S.page.click('#em-tree-toggle');
    await sleep(500);
    L = await layout(S);
    check(L.tree.display === 'none' && L.toggleText === 'Show tree' && (await S.page.evaluate((k) => localStorage.getItem(k), TREE_KEY)) === 'hidden', '1: Hide tree hides the tree and keeps the choice');
    check(same(await nameCol(S), ['AHU-1', 'VAV-1', 'VAV-2', 'VAV-3', 'VAV-9', 'VAV-4', '<i>VAV-X</i>', 'EF-1']), '6: with the tree hidden the area filter has ended (the building rows show)');
    check(L.docScrollX <= 0 && L.wrap.w > 1500, '1920: no sideways page scroll with the tree hidden; the table has the full width (' + Math.round(L.wrap.w) + ')');
    await shot(S, 'tree-hidden', 1920);
    await S.page.setViewportSize({ width: 1366, height: 768 });
    await sleep(300);
    await shot(S, 'tree-hidden', 1366);
    await S.page.click('#em-tree-toggle');
    await sleep(400);
    await S.page.click(treeRow('p:Synth Hall/Area 1') + ' .bt-label').catch(() => {});
    await sleep(500);
    await shot(S, 'area-selected-audit', 1366);
    await open(S, 'p:Synth Hall');
    await open(S, 'p:Synth Hall/Area 2');
    await click(S, 'u:Synth Hall||VAV-4');
    await shot(S, 'unit-selected-checklist', 1366);
    L = await layout(S);
    check(L.docScrollX <= 0 && L.bodyScrollX <= 0, '1366: no sideways page scroll in the Checklist view with the tree shown (' + L.docScrollX + ')');
    check(S.loadErrors.length === 0 && S.errors.length === 0 && S.pageErrors.length === 0, 'no console or page error in part 1 (' + [...S.loadErrors, ...S.errors, ...S.pageErrors].slice(0, 2).join(' | ') + ')');
  } finally { await S.close(); }

  // ===================== Part 2: rows WITHOUT paths (a project whose rows have no path yet); no write on open and on every click =====================
  console.log('[part 2] rows without paths, 1920 x 1080, no write');
  S = await openMatrix('tree-b', rowsWithoutPaths(), srv, 1920, 1080);
  try {
    const L = await layout(S);
    check(L.tree.display !== 'none' && L.toggleText === 'Hide tree', '1: from 1500 px the tree shows at the start');
    check(same(await topLabels(S), ['No building', 'North/South Hall', 'Synth Annex', 'Synth Hall']), '2: no path: the tree is the buildings');
    await open(S, 'p:Synth Hall');
    const kids = await S.page.evaluate(() => [...document.querySelectorAll('#em-tree [aria-level="2"]')].map((e) => e.className.replace(/bt-row /g, '').trim() + ':' + e.querySelector('.bt-label').textContent));
    check(kids.length === 8 && kids.every((k) => /^bt-unit:/.test(k)), '2: no path: the units sit directly under their building and look like every unit (' + kids.length + ' units)');
    await shot(S, 'no-path', 1920);
    const r = await actDump(S, async () => {
      await click(S, 'p:Synth Hall');
      await click(S, 'u:Synth Hall||VAV-1');
      await click(S, 'u:Synth Hall||VAV-1');
      await S.page.click('#em-tree-toggle');
      await S.page.click('#em-tree-toggle');
      await view(S, 'raw');
      await view(S, 'summary');
      await view(S, 'checklist');
    });
    check(r.writes.length === 0 && r.changed.length === 0, '9: opening the page, the tree and every click write nothing to the database (' + short(r) + ')');
  } finally { await S.close(); }

  // ===================== Part 3: speed with 3,000 synthetic rows =====================
  console.log('[part 3] 3,000 rows');
  const big = [];
  for (let i = 0; i < 3000; i++) big.push(row('Synth Building ' + (i % 12), 'VAV-' + i, i % 3 === 0 ? null : 'Wing ' + (i % 7) + '/Area ' + (i % 40)));
  S = await openMatrix('tree-c', big, srv, 1920, 1080);
  try {
    const t = await S.page.evaluate(() => {
      const data = emLoadMatrix(window._emActivePid);
      const time = (fn) => { const a = performance.now(); fn(); return Math.round((performance.now() - a) * 10) / 10; };
      const out = {};
      // The best of 5 runs is the cost of the code: another program on the computer can only make a run longer, never shorter.
      // The requirement is a click that feels immediate (100 ms). The code needs about 45 ms for 3,000 rows; a slower rule (each unit against each unit) needs seconds.
      const best = (run) => Math.min(...[1, 2, 3, 4, 5].map(run));
      out.coldBuildAndMount = best(() => { // the units built again, and a new mount
        _emTree.view.destroy();
        _emTree.view = null;
        _emTree.gen++;
        return time(() => emTreeDraw(data, _emFilters));
      });
      out.cachedSameSelection = best(() => time(() => emTreeDraw(data, _emFilters))); // a key press of the search box
      out.selectionChange = best((run) => {
        _emFilters.building = 'Synth Building ' + run;
        return time(() => emTreeDraw(data, _emFilters));
      });
      out.units = _emTree.units.length;
      return out;
    });
    console.log('  tree time with 3,000 rows (ms): ' + JSON.stringify(t));
    check(t.units === 3000 && t.coldBuildAndMount < 100 && t.cachedSameSelection < 5 && t.selectionChange < 100, '8: the tree adds ' + t.coldBuildAndMount + ' ms (build and mount), ' + t.selectionChange + ' ms (a new selection), ' + t.cachedSameSelection + ' ms (a key press); each under 100 ms');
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
  console.log('[equipment matrix tree] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
