// tools/test-generic-bill-2026-12-23.js: a bill with a layout that no reader rule knows gets its commodity and its cost, or it is held for review.
// SYNTHETIC text only. Usage: node tools/test-generic-bill-2026-12-23.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const sandbox = { window: {}, TextEncoder, console: { log() {}, warn() {}, error() {} } };
vm.createContext(sandbox);
for (const file of ['lib/date-helpers.js', 'lib/formatting.js', 'lib/unit-conversion.js', 'app/energy-savings.js'])
  vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), sandbox, { filename: file });
const genericRule = vm.runInContext('UTILITY_RULES', sandbox).find((rule) => rule.name === 'Generic Utility');

let failed = 0;
const check = (name, ok, got) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  got ' + JSON.stringify(got)));
  if (!ok) failed++;
};
const read = (...lines) =>
  genericRule.extract(['Test Electric Cooperative', 'Account Number: 1000001', 'Billing from 01/01/2026 to 01/31/2026', ...lines].join('\n'));

const electric = read('Usage 1,500 kWh', 'Total Due $ 205.50');
check('a kWh bill is Electric', electric.Commodity === 'Electric', electric.Commodity);
check('with no balance from before, the cost is the amount due', electric.TotalCurrentCharges === '205.50', electric.TotalCurrentCharges);
check('it is not held', !electric._manualReview, electric._manualReviewLabel);
check('the full name of the utility is read', electric.UtilityCompany === 'Test Electric Cooperative', electric.UtilityCompany);

const gas = read('Usage 120 therms', 'Previous Balance $ 50.00', 'Current Charges $ 90.25', 'Total Due $ 140.25');
check('a therms bill is Gas', gas.Commodity === 'Gas', gas.Commodity);
check('the printed current charges win over the amount due', gas.TotalCurrentCharges === '90.25', gas.TotalCurrentCharges);

const carried = read('Usage 1,500 kWh', 'Previous Balance $ 50.00', 'Total Due $ 255.50');
check('a balance from before and no printed current charges: no cost is taken', !carried.TotalCurrentCharges, carried.TotalCurrentCharges);
check('and the bill is held with the reason', carried._manualReview === true && /current charges/.test(carried._manualReviewLabel), carried._manualReviewLabel);

const both = read('Usage 1,500 kWh', 'Usage 120 therms', 'Total Due $ 205.50');
check('kWh and therms on one page: held, no commodity', both._manualReview === true && !both.Commodity, [both.Commodity, both._manualReviewLabel]);

const cover = read('Thank you for your payment', 'Total Due $ 205.50');
check('a page with no usage stays as it was read', !cover.Commodity && !cover.TotalCurrentCharges && !cover._manualReview, cover);

console.log(failed ? failed + ' FAILED' : 'ALL PASSED');
process.exit(failed ? 1 : 0);
