// tools/test-compliance-optional-co2-libs-2026-12-04.js - the optional room CO2 table of the Service Proposal work pages prints the library prices of the optional room CO2 price, so
// the reader can rebuild the "+$" sum (2026-12-04 claim check; live render: 8 library prices add to the printed optional price). Source check.
'use strict';
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'report-engine.js'), 'utf8');
const fn = src.match(/function _rptA36OptionalCo2Blocks\([\s\S]*?\n}\r?\n/)[0];
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};
ok(/Each option price is the sum of the library prices below/.test(fn), 'the optional table names the library prices of the optional price');
ok(/L\.price != null \? '\+' \+ _fmtUSD\(L\.price\)/.test(fn) && /cost\.optionalCo2\[k\]\.libs/.test(fn), 'each library prints its price from optionalCo2.<option>.libs, for Recommended and Compliance');
ok(/'Total'/.test(fn) && /_fmtUSD\(cost\.optionalCo2\[k\]\.price\)/.test(fn), 'a Total row prints the option price (optionalCo2.<option>.price), the sum of the rows');
ok(/var tail = sentences\.concat\(\[otherText\]\)/.test(fn), 'the savings of the rooms in the table print before the rooms that are not recommended (2026-12-13: "do not repay" read as the payback of the table rooms)');
ok(/var compSentence = tiers\.indexOf\('compliance'\) > -1 \?/.test(fn), 'the Compliance room sentence stays with the Compliance price, box on or off');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
