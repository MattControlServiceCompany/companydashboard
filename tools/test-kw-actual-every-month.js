#!/usr/bin/env node
// tools/test-kw-actual-every-month.js - 2026-12-01. SYNTHETIC data only (no client data).
// Matt's standing definition 3 (_context/decisions/2026-12-01-baseline-standing-definitions.md): kW = Actual kW (bill field
// demandKW) for EVERY month, never Billed kW. computations/rates.js has no kW basis switch (KW_ACTUAL_FROM_YM, kwBasisForYm are gone).
// Billed kW is used only inside the kW rate (demand charge over Billed kW, TDC over TDC kW, facilities over Facilities kW).
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = path.join(__dirname, '..');
let passed = 0,
  failed = 0;
const near = (a, b, t) => Math.abs(a - b) <= (t || 1e-9);
function check(c, msg) {
  if (c) passed++;
  else {
    failed++;
    console.log('  FAIL: ' + msg);
  }
}
const S = { console };
S.window = S;
vm.createContext(S);
for (const rel of ['lib/date-helpers.js', 'lib/formatting.js', 'computations/rates.js', 'computations/regression.js'])
  vm.runInContext(fs.readFileSync(path.join(REPO, rel), 'utf8'), S, { filename: rel });

// billed 200 kW, Actual 157 kW, TDC 157 kW, facilities 180 kW; demand $2000 (10/billed kW), TDC $314 (2/TDC kW), facilities $540 (3/fac kW)
const bill = { billedKW: '200', demandKW: '157', tdcKW: '157', facKW: '180', demandCharge: '2000', tdcCharge: '314', facilitiesCharge: '540' };

console.log('1. no basis switch');
check(typeof S.KW_ACTUAL_FROM_YM === 'undefined', 'KW_ACTUAL_FROM_YM is gone');
check(typeof S.kwBasisForYm === 'undefined', 'kwBasisForYm is gone');
for (const f of ['computations/rates.js', 'computations/regression.js', 'computations/savings.js', 'app/report-engine.js', 'lib/perf-table.js', 'app/utility-data.js']) {
  const src = fs.readFileSync(path.join(REPO, f), 'utf8');
  check(!/KW_ACTUAL_FROM_YM|kwBasisForYm/.test(src), f + ' has no kW basis switch');
}

console.log('2. the kW of a month is Actual kW, before and after 2026-07');
check(S.getBillSavingsKw(bill) === 157, 'a bill: Actual 157 (not Billed 200)');
check(S.getMonthSavingsKw([bill]) === 157, 'one bill: month kW = 157');
check(S.getMonthSavingsKw([bill, Object.assign({}, bill, { demandKW: '120' })]) === 157, 'two bills: the highest Actual kW');
check(S.getBillSavingsKw({ billedKW: '70' }) === 70, 'a bill with no Actual kW falls back to Billed kW');
check(S.getBillSavingsKw({ demandKW: '70', billedKW: '90' }) === 70, 'Actual kW wins when both exist');

console.log('3. the $/kW rate of every month is the total actual kW rate');
check(near(S.getMonthKwRate([bill]), 10 + 2 + 3, 1e-9), 'rate = 2000/200 + 314/157 + 540/180 = 15');

console.log('4. kW dollars = (baseline kW - Actual kW) x rate, for a 2026-03 month');
check(near((190 - S.getMonthSavingsKw([bill])) * S.getMonthKwRate([bill]), 33 * 15, 1e-9), 'kW dollars = (190 - 157) x 15 = 495');

console.log('5. the baseline kW of every month is the frozen Actual fit at baseline weather; stored normByYm (old Billed fit) is never read');
S.kb = { fits: { actual: { intercept: 50, slope: 0.1 } }, actualByCalMo: { '02': 55, '08': 80 }, normByYm: { '2026-02': 999, '2026-08': 999, '2025-02': 999 } };
const kwb = vm.runInContext("computeKwCddRegression([], [{ym:'2025-02',cdd:1},{ym:'2026-02',cdd:500},{ym:'2026-08',cdd:500},{ym:'2026-09',cdd:0}], [], true, kb)", S);
check(kwb['2026-02'] === 55 && kwb['2025-02'] === 55, 'Jan-Jun 2026 and 2025 month: actualByCalMo 55, not normByYm 999');
check(kwb['2026-08'] === 80, '2026-08: actualByCalMo 80');
check(kwb['2026-09'] === undefined, 'no baseline-year month = no baseline kW');

console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
