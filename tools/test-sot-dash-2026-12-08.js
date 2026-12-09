// Dashboard est. EUI, no-baseline cost and actual current cost come from buildingAnnualUse (backlog 5e42826b, D21-D23). Synthetic.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let fails = 0;
const ok = (n, c) => {
  console.log((c ? 'PASS ' : 'FAIL ') + n);
  if (!c) fails++;
};
const core = read('app/core.js');
ok('core.js: no all-bills / 12 EUI fallback', !/billedSqft/.test(core) && !/annualizedAllCost = totalBillCount/.test(core));
ok('core.js: est. EUI reads projectAnnualUse', /projectAnnualUse\(projId\)/.test(core));
ok('core.js: no-baseline cost reads buildingAnnualUse', /buildingAnnualUse\(projId, b\.id\)/.test(core));
ok('core.js: no last-12-bills current cost', !/bills\.slice\(-12\)\.forEach\(\(bill\) => \{\s*curCost/.test(core));

const ud = read('app/utility-data.js');
const s = ud.indexOf('function bldgsAnnualUse'); // bldgsAnnualUse and projectAnnualUse follow each other
const pStart = ud.indexOf('function projectAnnualUse');
const e = pStart + ud.slice(pStart).search(/\r?\n\}\r?\n/) + 3;
const sb = {
  getBaselineEligibleBldgs: () => [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
  buildingAnnualUse: (p, id) => ({ a: { cost: 1000, kBtu: 600000, sqft: 10000 }, b: { cost: 500, kBtu: 200000, sqft: 5000 }, c: null }[id]),
  computePeriodEUI: (kBtu, mo, sqft) => (kBtu / mo) * 12 / sqft,
};
vm.createContext(sb);
vm.runInContext(ud.slice(s, e), sb);
const r = vm.runInContext('projectAnnualUse("p")', sb);
ok('projectAnnualUse: sums buildings with a window (cost 1500, 2 of 3, 15000 sf)', r.cost === 1500 && r.buildings === 2 && r.of === 3 && r.sqft === 15000);
ok('projectAnnualUse: EUI = 800000 kBtu / 15000 sf = 53.333', Math.abs(r.eui - 800000 / 15000) < 1e-9);
sb.buildingAnnualUse = () => null;
ok('projectAnnualUse: no window anywhere = null', vm.runInContext('projectAnnualUse("p")', sb) === null);
console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
