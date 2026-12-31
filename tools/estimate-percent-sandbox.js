// tools/estimate-percent-sandbox.js - loads the owner of the Cost Estimate percentages into a vm sandbox: EstimateWorkbook (app/estimate-workbook.js) and
// auditEstEffectivePct (app/audit-estimate.js). The cost lines need them since CQ-D1: a contractor quote reaches the client at the quote + overhead + profit.
// The sandbox project has no Cost Estimate settings of its own, so the defaults apply (10% overhead, then 30% profit).
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

module.exports = function loadEstimatePercentages(sb, root) {
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');
  sb.EstimateWorkbook = require(path.join(root, 'app', 'estimate-workbook.js'));
  const src = read('app/audit-estimate.js');
  const at = src.indexOf('function auditEstEffectivePct(');
  if (at < 0) throw new Error('auditEstEffectivePct not found in app/audit-estimate.js');
  vm.runInContext(src.slice(at, src.indexOf('\n}\n', at) + 3), sb);
  if (!('_pricingWorkbookSettings' in sb)) sb._pricingWorkbookSettings = () => null;
};
