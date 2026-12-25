// Pass 3 (backlog 5e42826b): one owner for load factor, period EUI, gas therms and bill number reads. Source checks, no live data.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let fails = 0;
const ok = (n, c) => {
  console.log((c ? 'PASS ' : 'FAIL ') + n);
  if (!c) fails++;
};
const ud = read('app/utility-data.js');
ok('utility-data: no inline kWh / (kW x 24 x days) load factor', !/\* 24 \* (days|normDays|elecByMo\[mo\]\.normDays|e\.normDays)\)/.test(ud));
ok('utility-data: load factor reads eaLoadFactor', (ud.match(/eaLoadFactor\(/g) || []).length >= 7);
ok('calculators: load factor reads eaLoadFactor', /eaLoadFactor\(kwh, kw, 24 \* days\)/.test(read('app/calculators.js')));
const gs = read('app/graphics-setpoints.js');
// The 12-month EUI card reads the owner bldgsAnnualUse (app/utility-data.js; its eui is computePeriodEUI over the summed kBtu and area), 2026-12-09 one month-use owner.
ok('graphics-setpoints: 12-month EUI reads bldgsAnnualUse (computePeriodEUI) and month EUI computeMonthlyEUI', !/\* 12\) \/ sqft/.test(gs) && /bldgsAnnualUse\(/.test(gs) && /sum\.eui = sum\.sqft > 0 \? computePeriodEUI\(sum\.kBtu, 12, sum\.sqft\)/.test(ud) && /computeMonthlyEUI\(moKbtu/.test(gs));
ok('utility-data: radar EUI reads computePeriodEUI', /computePeriodEUI\(siteKBtu, 12, sqft\)/.test(ud));
ok('anomaly-detection: the use of a bill reads getBillUsageOrNull', /getBillUsageOrNull\(b, m\.commodity\)/.test(read('computations/anomaly-detection.js')));
['app/pipeline-diagram.js', 'app/utility-data.js'].forEach((f) =>
  ok(f + ': gas usage reads resolveGasUsageTherms', /m\.commodity === 'Gas' \? resolveGasUsageTherms\(b\)/.test(read(f))),
);
const core = read('app/core.js');
ok('core.js: no all-bills use tally', !/allKwh|allTherms|allPropane/.test(core));
console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
