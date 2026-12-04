// tools/test-compliance-optional-co2-libs-2026-12-04.js - the Compliance Work section prints the library prices of the optional room CO2 price, so
// the reader can rebuild the "+$" sum (2026-12-04 claim check; live render: 8 library prices add to the printed optional price). Source check.
'use strict';
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'report-engine.js'), 'utf8');
const fn = src.match(/function _rptA36ComplianceScopeInnerHTML\([\s\S]*?\n}\r?\n/)[0];
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};
ok(/The optional price is the sum of the library prices: /.test(fn), 'Compliance Work names the library prices of the optional price');
ok(/optCompliance\.libs\.map\(function \(L\)/.test(fn) && /_fmtUSD\(L\.price\)/.test(fn), 'each library prints its sensor count and its price from optionalCo2.compliance.libs');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
