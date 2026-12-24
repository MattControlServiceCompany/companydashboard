// tools/test-check-lists-area-2026-12-22.js - the Point check and Price check lists name building and area, jump to the exact unit and have no scroll box (backlog eb244493).
// Node only, SYNTHETIC rows only. Run: node tools/test-check-lists-area-2026-12-22.js
// Owners under test: app/report-engine.js (a36CheckAreaWords, a36PointCheckGroups, a36PointCheckListHtml, a36PointCheckJump, a36PriceCheckPlace, a36PriceCheckFill), with the real
// emTreeOrderCompare / emTreeMatches (app/equipment-matrix.js), BasDiff (app/bas-diff.js) and _escHtml (lib/formatting.js).
'use strict';
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};
const between = (src, from, to) => {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error('marker not found: ' + from + ' .. ' + to);
  return src.slice(a, b + to.length);
};
const report = read('app/report-engine.js');
const matrix = read('app/equipment-matrix.js');
const formatting = read('lib/formatting.js');

// a small element that records what the code does with it
const fakeDom = (elements) => ({
  getElementById: (id) => elements[id] || null,
});
function load(overrides) {
  const calls = { select: [], removed: [], raw: 0, audit: 0 };
  const elements = overrides.elements || {};
  const sandbox = {
    console, Intl, Object, Array, String, JSON, Math, setTimeout: (fn) => fn(), window: {}, module: undefined,
    document: fakeDom(elements),
    sPTab: () => {},
    emLoadMatrix: () => ({ rows: overrides.rows || [] }),
    _emFilters: { building: 'Old', type: 'x', search: 'y', cols: { equipName: 'other' }, tree: { id: 'old' } },
    _emViewMode: overrides.view || 'audit',
    EM_TREE_KEY: 'k',
    BasTree: { shown: () => true, toggleShown() {} },
    _emTree: { byId: {} },
    emTreeUnits(rows) {
      sandbox._emTree.byId = {};
      rows.forEach((r) => (sandbox._emTree.byId['u:' + r.id] = { building: r.building }));
    },
    emSetAuditView() { calls.audit++; sandbox._emViewMode = 'audit'; },
    emSetRawView() { calls.raw++; sandbox._emViewMode = 'raw'; },
    emTreeSelect(node) {
      calls.select.push(node);
      sandbox._emFilters.tree = { building: 'b', area: [], rowId: node.unitKey, id: node.id };
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(read('app/bas-diff.js'), sandbox, { filename: 'bas-diff.js' });
  vm.runInContext('var BasDiff = window.BasDiff || BasDiff;', sandbox);
  vm.runInContext(between(formatting, 'function _escHtml', "}[c];\n  });\n}"), sandbox);
  vm.runInContext(between(matrix, 'var _emTreeCollator', 'return _emTreeCollator.compare(a.name, b.name);\n}'), sandbox);
  vm.runInContext(between(matrix, 'function emTreeMatches', 'return area[index] === name;\n  });\n}'), sandbox);
  vm.runInContext(between(report, 'function a36PointCheckReview', 'window.a36PointCheckReview = a36PointCheckReview;'), sandbox);
  vm.runInContext(between(report, 'var A36_NO_WEBCTRL_LOCATION', 'window.a36PointCheckJump = a36PointCheckJump;'), sandbox);
  vm.runInContext(between(report, 'function a36PriceCheckPlace', 'window.a36PriceCheckFill = a36PriceCheckFill;'), sandbox);
  sandbox.calls = calls;
  return sandbox;
}

const LOC = (area) => '/Site/Alpha Hall/Floor 1/' + area;
const rows = [
  { id: 'r1', building: 'Alpha Hall', equipName: 'VAV-1', bacnetLocation: LOC('Area 10') },
  { id: 'r2', building: 'Alpha Hall', equipName: 'VAV-2', bacnetLocation: LOC('Area 2') },
  { id: 'r3', building: 'Alpha Hall', equipName: 'VAV-3', bacnetLocation: '' },
  { id: 'r4', building: 'Beta Hall', equipName: 'VAV-1', bacnetLocation: '/Site/Beta Hall/Floor 1/Gym' },
  { id: 'r5', building: 'Alpha Hall', equipName: 'VAV-7', bacnetLocation: LOC('Area 2') },
  { id: 'r6', building: 'Alpha Hall', equipName: 'VAV-7', bacnetLocation: LOC('Area 10') }, // same name as r5, other area
];
const item = (rowId, building, unit, extra) => Object.assign({ kind: 'untyped', open: true, unit, building, rowId, equipName: unit, text: unit + ': no type fits x.', reason: '' }, extra || {});

// 1. grouping and order
{
  const sb = load({ rows });
  const open = [item('r3', 'Alpha Hall', 'VAV-3'), item('r4', 'Beta Hall', 'VAV-1'), item('r1', 'Alpha Hall', 'VAV-1'), item('r2', 'Alpha Hall', 'VAV-2')];
  const groups = sb.a36PointCheckGroups(1, open);
  const heads = groups.map((g) => g.heading);
  ok(JSON.stringify(heads) === JSON.stringify(['Alpha Hall / Floor 1 / Area 2', 'Alpha Hall / Floor 1 / Area 10', 'Alpha Hall / No WebCTRL location', 'Beta Hall / Floor 1 / Gym']),
    '1: groups Building / Area in tree order (Area 2 before Area 10, no location last in its building): ' + JSON.stringify(heads));
  ok(groups.reduce((n, g) => n + g.items.length, 0) === 4, '1: no item is dropped');
  const one = sb.a36PointCheckGroups(1, [item('r1', 'Alpha Hall', 'VAV-1'), item('r3', 'Alpha Hall', 'VAV-3')]).map((g) => g.heading);
  ok(JSON.stringify(one) === JSON.stringify(['Floor 1 / Area 10', 'No WebCTRL location']), '1: one building: the heading is only the area: ' + JSON.stringify(one));
  const lost = sb.a36PointCheckGroups(1, [item('zz', 'Alpha Hall', 'VAV-9')]).map((g) => g.heading);
  ok(lost[0] === 'No WebCTRL location', '1: an item whose row is not found stays in the no-location group');
}

// 2. decided items in their fold, 3. no scroll box, 20 and Show all
{
  const sb = load({ rows });
  const decided = [item('r1', 'Alpha Hall', 'VAV-1', { open: false, reason: 'Because.' })];
  const review = { open: [item('r2', 'Alpha Hall', 'VAV-2')], decided, decidedText: '1 item was decided by the points. It does not need review.' };
  const html = sb.a36PointCheckListHtml(1, review);
  ok(/<details class="a36-pc-decided"><summary[^>]*>1 item was decided[\s\S]*Floor 1 \/ Area 10/.test(html), '2: the decided items stand in groups inside their fold');
  ok(!/max-height|overflow:\s*auto/.test(html), '3: no scroll box in the list');
  const many = (n) => Array.from({ length: n }, (_, i) => item(i % 2 ? 'r1' : 'r2', 'Alpha Hall', 'VAV-' + i, { text: 'VAV-' + i + ': t.' }));
  const h25 = sb.a36PointCheckListHtml(1, { open: many(25), decided: [], decidedText: '' });
  ok((h25.match(/<li hidden/g) || []).length === 5 && /Show all 25 items<\/button>/.test(h25), '3: 25 items: 20 show, 5 hidden, button "Show all 25 items"');
  const h20 = sb.a36PointCheckListHtml(1, { open: many(20), decided: [], decidedText: '' });
  ok(!/hidden|Show all/.test(h20), '3: 20 items: all show, no button');
  const two = sb.a36PointCheckListHtml(1, { open: [item('r1', 'Alpha Hall', 'VAV-1', { text: 'Alpha Hall | VAV-1: no type fits X.' }), item('r9', 'Beta Hall', 'VAV-9', { text: 'Beta Hall | VAV-9: no type fits Y.' })], decided: [], decidedText: '' });
  ok(!/Alpha Hall \| |Beta Hall \| /.test(two) && />VAV-1: no type fits X\./.test(two) && />VAV-9: no type fits Y\./.test(two) && /Alpha Hall/.test(two), '3: two buildings: the heading names the building, the line starts with the unit');
  const one = sb.a36PointCheckListHtml(1, { open: [item('r1', 'Alpha Hall', 'VAV-1', { text: 'Alpha Hall | VAV-1: no type fits X.' })], decided: [], decidedText: '' });
  ok(/Alpha Hall \| VAV-1: no type fits X\./.test(one), '3: one building: no heading names it, so the line keeps the building');
  const removed = [];
  const btn = { parentNode: { querySelectorAll: () => [{ removeAttribute: (n) => removed.push(n) }, { removeAttribute: (n) => removed.push(n) }] }, remove: () => removed.push('button') };
  sb.a36CheckShowAll(btn);
  ok(removed.join() === 'hidden,hidden,button', '3: Show all removes hidden and the button');
}

// 4. the jump shows exactly one unit
{
  const sb = load({ rows });
  sb.a36PointCheckJump(1, 'r5');
  const node = sb.calls.select[0];
  ok(node && node.id === 'u:r5' && node.kind === 'unit' && node.unitKey === 'r5', '4: the jump selects the unit by row id in the tree');
  const tree = sb._emFilters.tree;
  const matching = rows.filter((r) => sb.emTreeMatches(r, { building: 'Alpha Hall', area: [], rowId: tree.rowId, id: tree.id }));
  ok(matching.length === 1 && matching[0].id === 'r5', '4: of two units named VAV-7 in one building the filter keeps only r5');
  ok(sb._emFilters.search === '' && sb._emFilters.type === '' && sb._emFilters.building === '' && !sb._emFilters.cols, '4: the other filters are cleared, the column filters too');
  const hid = load({ rows, view: 'summary' });
  hid.a36PointCheckJump(1, 'r5');
  ok(hid.calls.audit === 1, '4: from a view with no tree the jump sets the Audit View');
}

// 5. price check: place and link
{
  const sb = load({ rows });
  ok(sb.a36PriceCheckPlace({ building: 'Alpha Hall', unit: 'VAV-1, VAV-2' }, rows) === 'Floor 1 / Area 10; Floor 1 / Area 2', '5: the place of an item with two units');
  ok(sb.a36PriceCheckPlace({ building: 'Alpha Hall', unit: 'VAV-7' }, rows) === '', '5: a name two rows share has no place (no guess)');
  ok(sb.a36PriceCheckPlace({ building: 'Alpha Hall', unit: 'VAV Box' }, rows) === '', '5: a name that is no unit has no place');
  ok(sb.a36PriceCheckPlace({ building: 'Alpha Hall', unit: 'VAV-3' }, rows) === 'No WebCTRL location', '5: a unit with no location says so');
  const box = { innerHTML: '', style: {} };
  const btn = { disabled: false };
  const lb = load({ rows, elements: { a36PriceCheckBox: box, a36GenerateBtn: btn } });
  lb.a36PriceCheckItems = () => [
    { id: 'row<1>', item: 'Sensor <b>', building: 'Alpha Hall', unit: 'VAV-1', options: ['Compliance'] },
    { id: 'no-price-catalog', item: 'No price catalog imported', building: '', unit: '', options: ['All options'] },
  ];
  lb.a36PriceCheckFill(1);
  ok(/Area: Floor 1 \/ Area 10\./.test(box.innerHTML) && /Show in the Cost Estimate/.test(box.innerHTML), '5: the item shows its area and the link');
  ok(/Open the Cost Estimate to import the price catalog/.test(box.innerHTML), '5: the item that is no row links to the place where it is fixed');
  ok(/data-id="row&lt;1&gt;"/.test(box.innerHTML) && !/Sensor <b>/.test(box.innerHTML) && !/onclick="[^"]*row</.test(box.innerHTML), '7: values escaped, the id is in a data- attribute');
  ok(btn.disabled === true, '5: Generate stays off while an item has no price');
}

// 6. the link opens the option that holds the item, and marks its row
{
  const pricing = read('app/pricing-estimator.js');
  const run = (storedTier, itemId, option) => {
    const seen = { tier: [], drawn: 0, scrolled: '', opened: false };
    const group = { tagName: 'DETAILS', open: false, parentElement: null };
    const tr = (keys) => ({ getAttribute: () => JSON.stringify(keys), parentElement: group, style: {}, scrollIntoView: () => (seen.scrolled = keys.join()) });
    const sandbox = {
      window: {}, JSON, setTimeout: () => {}, _pricingBldgFilter: { 1: 'Alpha Hall' }, sPTab: () => {},
      _pricingGetEstimate: () => ({ tier: storedTier }), _pricingSetTier: (id, tier) => seen.tier.push(tier), initCostEstimateTab: () => seen.drawn++,
      document: { getElementById: (id) => (/^ptab-/.test(id) ? { querySelectorAll: () => [tr(['a']), tr(['b', 'c'])] } : null) },
    };
    vm.createContext(sandbox);
    vm.runInContext(between(pricing, 'function _pricingShowItem', 'window._pricingShowItem = _pricingShowItem;'), sandbox);
    const target = sandbox._pricingShowItem(1, itemId, option);
    return { seen, target, group, filter: sandbox._pricingBldgFilter[1] };
  };
  const other = run('compliance', 'c', 'Full Scope');
  ok(other.seen.tier.join() === 'full-scope' && other.seen.scrolled === 'b,c' && other.group.open && other.filter === '', '6: another option: the option button is used, the merged row scrolls into view, its group opens, the Building filter is off');
  const same = run('both', 'a', 'Recommended');
  ok(same.seen.tier.length === 0 && same.seen.drawn === 1 && same.seen.scrolled === 'a', '6: Compare holds the Recommended row: the option does not change');
  ok(run('compliance', 'zz', 'Compliance').target === null, '6: an item with no row marks nothing');
}
console.log(fails ? 'FAILED ' + fails : 'ALL PASS');
process.exit(fails ? 1 : 0);
