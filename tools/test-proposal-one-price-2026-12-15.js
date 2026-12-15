// One unit price for each item in every option and in the optional section (Matt 2026-12-15). Synthetic data only.
// Run: node tools/test-proposal-one-price-2026-12-15.js   (exit 0 = all pass)
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'pricing-estimator.js'), 'utf8');
const a = src.indexOf('function _pricingOnePricePerRow');
const b = src.indexOf('/* \u2500\u2500 Compute footer totals');
let fails = 0;
const ok = (c, m) => {
  if (!c) fails++;
  console.log((c ? 'PASS ' : 'FAIL ') + m);
};
ok(a > 0 && b > a, 'the one-price functions are in app/pricing-estimator.js');
const ctx = {
  _rptA36ItemName: (r) => r.label,
  _pricingZoneCo2SavingsEstimate: (projId, rows, est, totals) => ({ rebuiltFrom: totals.grand }),
  Math,
};
vm.createContext(ctx);
vm.runInContext(src.slice(a, b), ctx);
const wb = (rowShares) => ({ method: 'workbook', rowShares, grand: 0, phase1: 0, phase2: 0, workbook: { chain: [{ key: 'x', label: 'x', amount: 1 }, { key: 'total', label: 'Total', amount: 0 }] } });
const row = (id, label, qty, seqKey) => ({ id, _baseId: id, label, qty, phase: 1, seqKey });
// the same sensor in two libraries and three options at different shares; two kinds of one label
const rows = { compliance: [row('a1', 'Sensor', 2), row('d1', 'Program', 1, 'ahu'), row('d2', 'Program', 4, 'zone')], recommended: [row('a1', 'Sensor', 2), row('b1', 'Sensor', 3)], 'full-scope': [row('a1', 'Sensor', 2), row('b1', 'Sensor', 3), row('d1', 'Program', 1, 'ahu'), row('d2', 'Program', 4, 'zone')] };
const totals = {
  compliance: wb({ a1: 755, d1: 340, d2: 340 }),
  recommended: wb({ a1: 755, b1: 1132 }),
  'full-scope': wb({ a1: 750, b1: 1135, d1: 330, d2: 336 }),
};
const optional = { recommended: { rows: [row('o1', 'Sensor', 5), row('o2', 'Program', 5, 'zone')], totals: wb({ o1: 1890, o2: 410 }) } };
vm.runInContext('_pricingOnePricePerRow', ctx);
ctx._pricingOnePricePerRow(totals, rows);
ctx._pricingOnePricePerItem(1, {}, optional, totals, rows);
const unit = (t, id, qty) => t.rowShares[id] / qty;
// Sensor: highest unit = 1135/3 = 378.33 -> 379
ok([unit(totals.compliance, 'a1', 2), unit(totals.recommended, 'a1', 2), unit(totals['full-scope'], 'a1', 2), unit(totals.recommended, 'b1', 3), unit(totals['full-scope'], 'b1', 3), unit(optional.recommended.totals, 'o1', 5)].every((u) => u === 379), 'every row of one item has one unit price, the highest raised to the next whole dollar (379)');
ok(totals.compliance.rowShares.a1 === 758 && totals['full-scope'].rowShares.b1 === 1137, 'share = unit price x quantity in whole dollars');
// Program: two kinds under one label keep their own unit price (the mixed hardware case)
ok(totals.compliance.rowShares.d1 === 340 && totals.compliance.rowShares.d2 === 4 * 85 && optional.recommended.totals.rowShares.o2 === 5 * 85, 'one label with two sequences stays two items (340 for the air handler, 85 a unit for zones)');
ok(totals.compliance.grand === 758 + 340 + 340 && totals.recommended.grand === 758 + 1137 && totals['full-scope'].grand === 758 + 1137 + 340 + 340, 'each option total = the sum of its rows');
ok(optional.recommended.totals.grand === 1895 + 425 && optional.recommended.estimate.rebuiltFrom === optional.recommended.totals.grand, 'the optional total = the sum of its rows and its estimate is rebuilt from it');
ok(totals.compliance.workbook.chain.some((c) => c.key === 'onePrice') && totals.compliance.workbook.chain.slice(-1)[0].amount === totals.compliance.grand, 'the chain ends at the new total');
// The two kinds of occupancy-based ventilation are two lines, each with its own name and one unit cost (Matt 2026-12-15: "They are 100% different parts and savings").
const engine = fs.readFileSync(path.join(__dirname, '..', 'app', 'report-engine.js'), 'utf8');
const plainOf = (key) => ((new RegExp('\\n  ' + key + ": \\{ plain: '([^']+)'").exec(engine)) || [])[1];
ok(plainOf('demandCtrl') === 'occupancy-based ventilation (air handling units)' && plainOf('vav_dcv') === 'occupancy-based ventilation (zone terminals)', 'the air handler and the zone terminal work have two names in A36_SCOPE_PROGRAM, the Audit names in sentence case');
ok(ctx._pricingItemKey({ label: 'Occupancy-based ventilation (air handling units)', seqKey: 'demandCtrl' }) !== ctx._pricingItemKey({ label: 'Occupancy-based ventilation (zone terminals)', seqKey: 'vav_dcv' }), 'the two lines are two items for the one unit price');
// The Itemized lines print whole-dollar unit costs; a line total is unit x quantity; no line prints $0 (Matt 2026-12-15: "How can something in the itemized list have $0 cost????").
const fnSlice = (name) => {
  const start = engine.indexOf('function ' + name + '(');
  let depth = 0;
  let i = engine.indexOf('{', start);
  const from = i;
  for (; i < engine.length; i++) {
    if (engine[i] === '{') depth++;
    else if (engine[i] === '}' && --depth === 0) break;
  }
  return engine.slice(start, i + 1);
};
const engineCtx = { rptBuildingDisplayName: (b) => b, _rptA36ItemName: (r) => r.item, _hwRowKeyMatchesBlocking: () => false, SEQUENCE_BLOCKING_SENSORS: {}, _rptSavSum: (a) => a.reduce((x, y) => x + y, 0), _rptSavShares: (w, t) => w.map((x) => x), _RPT_A36_DASH: '\u2014', _fmtUSD: (n) => (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US'), Math, String };
vm.createContext(engineCtx);
vm.runInContext(fnSlice('_rptA36UnitCostText') + '\n' + fnSlice('_rptA36AppendixLineEntries'), engineCtx);
const shares = { r1: 1720, r2: 53, r3: 0 };
const entries = engineCtx._rptA36AppendixLineEntries(
  { price: 1773, savings: null, noClaim: true, rows: [{ id: 'r1', building: 'A', qty: 2, phase: 1, item: 'x' }, { id: 'r2', building: 'A', qty: 1, phase: 1, item: 'y' }, { id: 'r3', building: 'A', qty: 1, phase: 1, item: 'z', coveredByDevice: true, lineTotal: 0 }] },
  shares,
);
ok(engineCtx._rptA36UnitCostText(5000) === '$5,000' && engineCtx._rptA36UnitCostText(53) === '$53' && !/\./.test(engineCtx._rptA36UnitCostText(859.99)), 'the unit cost prints whole dollars with no cents');
ok(entries.every((e) => e.price > 0), 'no Itemized entry prints $0');
ok(entries.every((e) => e.price === shares[e.row.id]), 'each entry price is the workbook share of its row (unit price x quantity), so unit cost x quantity = the printed cost');
// A measure name is an Audit type name (Matt 2026-12-15: the proposal matches the sent Audit Report); an override is Audit type 7 "Manual override", never a part of a sequence measure.
const AUDIT_TYPE_NAMES = ['Zone setpoints differ from standard', 'Terminal unit programs below the standard', 'No photocell on exterior lighting', 'No occupancy control on interior lighting', 'No building power meter', 'Terminal airflow sensor point missing', 'Manual override', 'Sequence disabled'];
const measureCtx = { _rptA36MeasureRowName: (l) => l, Math, String, RegExp };
vm.createContext(measureCtx);
vm.runInContext(engine.slice(engine.indexOf('var _RPT_A36_AUDIT_MEASURE_NAMES'), engine.indexOf('function _rptA36MeasureShortName(label) {')) + fnSlice('_rptA36MeasureShortName'), measureCtx);
const shortOf = (l) => measureCtx._rptA36MeasureShortName(l);
ok(shortOf('Remove the manual override on the hot water differential pressure setpoint') === 'Manual override' && shortOf('Remove the manual override on the supply air temperature setpoint') === 'Manual override', 'a manual override is the Audit type 7 "Manual override", not the sequence it frees');
ok(['Zone setpoints', 'Terminal unit program update', 'Exterior lighting photocell', 'Occupancy sensors for interior lighting', 'Lighting occupancy control', 'Building power meter', 'Terminal airflow sensor: zone controllers'].every((l) => AUDIT_TYPE_NAMES.indexOf(shortOf(l)) >= 0), 'every measure that has an Audit type prints the Audit type name');
ok(shortOf('Chilled water pump differential pressure reset') === 'Chilled water pump differential pressure reset' && !/Hot water supply temperature reset|Chilled water pump differential pressure reset/.test(Object.values(measureCtx._RPT_A36_AUDIT_MEASURE_NAMES).join('|')), 'no measure name outside the Audit list is made by the name map (the override names are gone with the override fold)');
process.exit(fails ? 1 : 0);
