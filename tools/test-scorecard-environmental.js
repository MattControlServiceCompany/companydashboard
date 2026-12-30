// tools/test-scorecard-environmental.js — the Scorecard Environmental Impact panel shows equivalents when the
// building has savings. SYNTHETIC data only. Run: node tools/test-scorecard-environmental.js
// The saved energy comes from getMeterSavings().unitsByYM, totalled by totalUnitsWithPresented over the
// SAME months as the dollar figure (billableSavingsWithPresented), then calculatePollutionCredits (real file).
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { fnSource } = require('./bill-flags-sandbox.js'); // the shared extractor of one real function
const REPO = path.join(__dirname, '..');
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};

function render(unitsByYM, byYM, building) {
  const calls = { dollarYms: null, unitYms: null, unitIn: null };
  const sb = { console, window: {}, document: {}, requestAnimationFrame: function () {} };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(REPO, 'computations/pollution.js'), 'utf8'), sb);
  // The real bill-cost owners (formatting, rates, and the cost-basis and actual-cost functions of normalization.js), never stubs.
  vm.runInContext(fs.readFileSync(path.join(REPO, 'lib/formatting.js'), 'utf8'), sb);
  vm.runInContext(fs.readFileSync(path.join(REPO, 'computations/rates.js'), 'utf8'), sb);
  vm.runInContext(
    ['getProjectCostBasis', 'getBillChargesCost', 'getBillFixedCost'].map((n) => fnSource('computations/normalization.js', n)).join('\n'),
    sb,
  );
  vm.runInContext(
    [
      'function isBaselineExcluded(){return false;}',
      'function getMeterSavings(){return {byYM:' + JSON.stringify(byYM) + ',unitsByYM:' + JSON.stringify(unitsByYM) + '};}',
      'function weatherWaitingQuarters(){return {};}',
      'function quarterKeyOfYM(y){return y.slice(0,4);}',
      'function billMonth(b){return b.start.slice(0,7);}',
      'function resolveGasUsageTherms(b){return b.therms||0;}',
      'function computeKBtu(){return 0;} function energyStarEstimate(){return {kind:"none",score:0,percent:0,typeName:"",headline:"—",sub:"no estimate",hover:"no estimate"};}',
      'function buildingAnnualUse(){return null;} // no 12-month window in this synthetic building: the figures are dashes',
      'function weatherWaitingLabel(){return "";} function savingsSignColor(){return "x";} function _escHtml(s){return s;}',
      'function billableSavingsWithPresented(p,yms,pb){__calls.dollarYms=yms.slice();var t=0;Object.keys(pb).forEach(function(k){yms.forEach(function(y){t+=pb[k][y]||0;});});var o={};Object.keys(pb).forEach(function(k){o[k]=t;});return {byBldg:o};}',
      'function totalUnitsWithPresented(p,yms,pu){__calls.unitYms=yms.slice();__calls.unitIn=pu;var r={kwh:0,therms:0,gallons:0};Object.keys(pu).forEach(function(k){yms.forEach(function(y){var u=pu[k][y];if(u){r.kwh+=u.kwh;r.therms+=u.therms;r.gallons+=u.gallons;}});});return r;}',
    ].join('\n'),
    Object.assign(sb, { __calls: calls }),
  );
  sb.sget = () => [{ id: 1 }];
  sb.getUDBldgs = () => [];
  vm.runInContext(fnSource('app/utility-data.js', 'zipFromAddressText') + fnSource('app/utility-data.js', 'projectEmissionsState'), sb);
  const src = fs.readFileSync(path.join(REPO, 'app/scorecard.js'), 'utf8');
  vm.runInContext(src, sb, { filename: 'app/scorecard.js' });
  const pane = { innerHTML: '' };
  const b = Object.assign({ id: 'b1', name: 'Synthetic Hall', sqft: 50000, state: 'KS', meters: [{ id: 'm1', commodity: 'Electric', bills: [{ start: '2026-01-01', kwh: 1 }] }] }, building);
  vm.runInContext('renderBuildingScorecardPane', sb);
  sb.renderBuildingScorecardPane(pane, b, 1);
  return { html: pane.innerHTML, calls, sb };
}

const ym = (n) => '2026-' + String(n).padStart(2, '0');
const unitsByYM = {};
const byYM = {};
for (let i = 1; i <= 6; i++) {
  unitsByYM[ym(i)] = { kwh: 20000, kw: 5, therms: 100, gallons: 0 };
  byYM[ym(i)] = 500;
}
let r = render(unitsByYM, byYM);
ok(/cars removed/.test(r.html), 'savings present: panel shows cars removed');
ok(!/Savings data required/.test(r.html), 'savings present: no fallback message');
ok(JSON.stringify(r.calls.unitYms) === JSON.stringify(r.calls.dollarYms), 'units and dollars use the same months');
ok(r.calls.unitIn.b1['2026-03'].kwh === 20000, 'units are keyed by building and month');
const pc = r.sb.calculatePollutionCredits(120000, 600, 0, 'KS');
ok(pc.equivalents.carsRemoved > 0, 'pollution factors give cars for 120000 kWh');
const cars = new RegExp('<strong>' + r.sb._scFmtN(pc.equivalents.carsRemoved) + '</strong><span>cars removed').test(r.html);
ok(cars, 'cars shown = calculatePollutionCredits for the 6-month kWh and therms total');

// a fuel whose use rose subtracts: 41,150 kWh more and 1,891 therms less is a net increase of CO2 in Kansas
const month1 = (kwh, therms) => ({ '2026-01': { kwh, kw: 0, therms, gallons: 0 } });
r = render(month1(-41150, 1891), { '2026-01': 900 });
ok(!/cars removed|trees planted/.test(r.html), 'net increase: no cars removed and no trees planted, although gas fell');
ok(/Carbon dioxide emissions are above baseline/.test(r.html) && !/Savings data required/.test(r.html), 'net increase: the panel says why');
r = render(month1(-16130, 9380), { '2026-01': 900 });
ok(/<strong>10<\/strong><span>cars removed/.test(r.html) && /<strong>741<\/strong><span>trees planted/.test(r.html), 'electricity up, gas down: the signed net gives 10 cars and 741 trees');
r = render(month1(120000, 0), { '2026-01': 900 }, { state: '', addr: '1 Main St, Sampletown, MO 64000' });
ok(new RegExp('<strong>' + r.sb._scFmtN(r.sb.calculatePollutionCredits(120000, 0, 0, 'MO').equivalents.carsRemoved) + '</strong><span>cars removed').test(r.html), 'a building with a Missouri address uses the Missouri factors');

ok(!/state of the buildings is not known/.test(r.html), 'state known: no note');
r = render(month1(120000, 0), { '2026-01': 900 }, { state: '', addr: '1 Main St' });
ok(/state of the buildings is not known[^<]*ZIP code/.test(r.html), 'no state and no ZIP: the panel says so and what to enter');

r = render({}, {});
ok(/Savings data required/.test(r.html), 'no savings: fallback message still shows');
process.exit(fails ? 1 : 0);
