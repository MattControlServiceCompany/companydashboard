// tools/test-compliance-optional-co2-libs-2026-12-04.js - the optional room CO2 price of the Service Proposal comes from the one cost data owner and prints in the tables (source check).
// 2026-12-14: the optional room CO2 table of the work pages (library prices, sentences) was removed with the redesign; the price is a row of the Cost Summary and of the Cost Estimate.
'use strict';
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'report-engine.js'), 'utf8');
const fnOf = (name) => src.match(new RegExp('function ' + name + '\\([\\s\\S]*?\\n}\\r?\\n'))[0];
const summary = fnOf('_rptA36CostSummaryHTML');
const pricing = fnOf('rptPageASHRAE36ProposalPricing');
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};
ok(/cost\.optionalCo2\[k\]/.test(summary) && /_fmtUSD\(o\.price\)/.test(summary) && /\['recommended', 'compliance'\]/.test(summary), 'the Cost Summary has an Optional CO2 sensors row for Recommended and Compliance with the price of optionalCo2.<option>.price');
ok(/optionalCo2/.test(pricing) && /_fmtUSD\(/.test(pricing), 'the Cost Estimate page prints the optional room CO2 price from the same data');
ok(!/function _rptA36OptionalCo2Blocks/.test(src), 'the optional room CO2 sentences and library table of the work pages are gone');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
