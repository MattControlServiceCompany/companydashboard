// tools/test-meter-month-rates.js: the month rate of a building with several meters of a fuel (sumMeterMonthMaps, computations/normalization.js).
// The function kept the rate of the FIRST meter, so the HVAC load page priced the use of the whole building at the rate of one meter.
// The rate of a month is the average of its meters weighted by the use it is charged on. Synthetic numbers, no browser.
// Run: node tools/test-meter-month-rates.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const source = fs.readFileSync(path.join(REPO, 'computations', 'normalization.js'), 'utf8');
const start = source.indexOf('function sumMeterMonthMaps(');
const end = source.indexOf('\n}', start) + 2;
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(source.slice(start, end), sandbox);
const sumMeterMonthMaps = sandbox.sumMeterMonthMaps;

let passed = 0, failed = 0;
function check(ok, text) { if (ok) { passed++; console.log('  ok: ' + text); } else { failed++; console.log('  FAIL: ' + text); } }
const near = (a, b) => typeof a === 'number' && Math.abs(a - b) < 1e-9;

// electric: 1,000 kWh at $0.10 and 3,000 kWh at $0.06 = $280 for 4,000 kWh = $0.07
const large = { kwh: 3000, energyCost: 180, kwhRate: 0.06, billedKW: 30, kwRate: 10, demandKW: 25, kwRateTotal: 14, hdd: 500, normDays: 31 };
const small = { kwh: 1000, energyCost: 100, kwhRate: 0.1, billedKW: 10, kwRate: 6, demandKW: 5, kwRateTotal: 8, hdd: 500, normDays: 31 };
const january = (first, second) => sumMeterMonthMaps([{ elecByMo: { 0: first } }, { elecByMo: { 0: second } }], 'elecByMo')[0];
const both = january(small, large);
check(both.kwh === 4000 && both.energyCost === 280, 'use and cost are added (' + both.kwh + ' kWh, $' + both.energyCost + ')');
check(near(both.kwhRate, 0.07) && near(both.kwhRate * both.kwh, both.energyCost), 'the $/kWh of the month gives the cost of both meters (' + both.kwhRate + ')');
check(near(both.kwRate, 9) && near(both.kwRateTotal, 13), 'the $/kW is weighted by the Billed kW (' + both.kwRate + '), the total $/kW by the Actual kW (' + both.kwRateTotal + ')');
const turned = january(large, small);
check(['kwhRate', 'kwRate', 'kwRateTotal'].every((field) => near(turned[field], both[field])), 'the order of the meters does not change a rate');
check(both.hdd === 500 && both.normDays === 31, 'degree days and days are not added');

// a meter with no rate or no use in the month does not change the rate
check(near(january(large, { kwh: 500, kwhRate: 0 }).kwhRate, 0.06), 'a meter with use and no charge does not lower the rate');
check(near(january({ kwh: 0, kwhRate: 0 }, small).kwhRate, 0.1), 'a meter with no use does not hide the rate of the other meter');
check(january({ kwh: 0, kwhRate: 0 }, { kwh: 0, kwhRate: 0 }).kwhRate === 0, 'no rate stays 0');

// one meter keeps its own rate, also when it has a rate and no use
check(sumMeterMonthMaps([{ elecByMo: { 3: { kwh: 0, kwhRate: 0.08 } } }], 'elecByMo')[3].kwhRate === 0.08, 'one meter: its own rate');
check(sumMeterMonthMaps([{ elecByMo: { 3: small } }, { elecByMo: { 4: large } }], 'elecByMo')[3].kwhRate === 0.1, 'a month with a bill of one meter: the rate of that meter');

const gas = sumMeterMonthMaps([{ gasByMo: { 0: { therms: 100, cost: 120, rate: 1 } } }, { gasByMo: { 0: { therms: 300, cost: 200, rate: 0.6 } } }], 'gasByMo')[0];
check(gas.therms === 400 && near(gas.rate, 0.7), 'gas: the $/therm is weighted by therms (' + gas.rate + ')');
const propane = sumMeterMonthMaps([{ propaneByMo: { 0: { gallons: 50, cost: 100, rate: 2, rateYear: 2 } } }, { propaneByMo: { 0: { gallons: 150, cost: 270, rate: 1.8, rateYear: 1.6 } } }], 'propaneByMo')[0];
check(near(propane.rate, 1.85) && near(propane.rateYear, 1.7), 'propane: the $/gallon is weighted by gallons (' + propane.rate + ', ' + propane.rateYear + ')');
check(small.kwh === 1000 && small.kwhRate === 0.1 && large.kwh === 3000, 'the month of a meter itself is not changed');

console.log('[meter month rates] ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
