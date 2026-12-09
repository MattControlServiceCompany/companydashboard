// Single-source pass 2 (backlog 5e42826b). Synthetic checks, no live data.
// 1. The per-client cost reconciliation reads comma money strings right ("-2,012.04" is -2012.04, not -2).
// 2. The building scorecard reads its use figures from buildingAnnualUse and the load factor from eaYearSummary.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let fails = 0;
const ok = (name, cond) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name);
  if (!cond) fails++;
};

const wd = read('app/report-engine-woodland.js');
ok('Client report: no parseFloat on a bill money field', !/parseFloat\((r\.bill|bill|b|row\.bill)\.(totalCost|kwh|billedKW|demandKW|facKW|customerCharge|rkvaCharge|taxExemptDelivery|billOffset|franchiseFee)\b/.test(wd));

const sc = read('app/scorecard.js');
ok('Scorecard: calls buildingAnnualUse', /buildingAnnualUse\(projId, b\.id\)/.test(sc));
ok('Scorecard: load factor from eaYearSummary', /eaYearSummary\(/.test(sc));
ok('Scorecard: no slice(-12) bill sums', !/slice\(-12\)\.forEach/.test(sc));
ok('Scorecard: gauge labels print the window', (sc.match(/scWindowLabel/g) || []).length >= 4);

// vm: _wdElecCostReconciliation with a comma bill offset
const src = read('app/report-engine-woodland.js');
const start = src.indexOf('function _wdElecCostReconciliation');
const end = start + src.slice(start).search(/\r?\n\}\r?\n/) + 3;
const fmt = read('lib/formatting.js');
const sb = {
  getBillFacKWCost: () => 0,
  getBillKwCost: () => 0,
  getBillKwhCost: () => 0,
  _wdRoundHalfUp: (v) => v,
};
vm.createContext(sb);
vm.runInContext(fmt + '\n' + src.slice(start, end), sb);
const out = sb.eval ? null : vm.runInContext(
  '_wdElecCostReconciliation({rows:[{bill:{totalCost:"1,000.00",billOffset:"-2,012.04",customerCharge:"10.50",facKW:"1,200"}}]})',
  sb,
);
ok('Client report: other charges = 10.50 + -2012.04', out && Math.abs(out.otherCharges - (10.5 - 2012.04)) < 1e-9);
ok('Client report: total reads 1,000.00 as 1000', out && out.total === 1000);
ok('Client report: facKW 1,200 reads 1200', out && out.facKwMax === 1200);
console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
