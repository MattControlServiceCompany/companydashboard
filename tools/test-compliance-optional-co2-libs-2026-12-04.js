// tools/test-compliance-optional-co2-libs-2026-12-04.js - the optional room CO2 price of the Service Proposal comes from the one cost data owner and prints in the Cost Summary (source check).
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
ok(/cost\.optionalCo2\.recommended \|\| cost\.optionalCo2\.compliance/.test(summary) && /_fmtUSD\(co2Opt\.price\)/.test(summary), 'the Cost Summary has one Optional room CO2 sensors row (the same scope in Recommended and Compliance, Matt 2026-12-14) with the price of optionalCo2.<option>.price');
ok(!/Cost Estimate<\/div>/.test(pricing) && /Itemized/.test(pricing), 'the Cost Estimate table is gone from the pricing function (the Cost Summary holds the prices); the itemized pages stay');
ok(!/function _rptA36OptionalCo2Blocks/.test(src), 'the optional room CO2 sentences and library table of the work pages are gone');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
