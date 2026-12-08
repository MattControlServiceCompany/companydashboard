/**
 * test-newformat-billdate.js
 *
 * Standalone regression test for backlog 9b6ff356 — the City of Client A
 * "new format" bill reader (app/energy-savings.js, City of Client A rule,
 * _extractNew) read the Penalty Date instead of the printed Bill Date on
 * every new-format bill (11/11 confirmed in the 2026-08-05 Track A
 * verification).
 *
 * The period row prints 5 dates in order:
 *   [BillingPeriodStart, BillingPeriodEnd, BillDate, PenaltyDate, DueDate]
 * confirmed against the printed values on real new-format bills.
 * The buggy code read dates[3] (Penalty Date) first instead of dates[2] (Bill Date).
 *
 * SYNTHETIC fixture only — a fabricated "City of Client A" new-format
 * bill page built from the same structural markers the real _extractNew
 * parser keys off (Customer Account Information header, "USD <district>
 * <name> <address> <account>" row, the 5-date period row, a Previous/
 * Current/Usage meter-read row), with a fake district number, fake
 * building name/address/account number, and fake dollar amounts — no
 * real client identifiers or bill data.
 *
 * Loads the REAL "City of Client A" rule from UTILITY_RULES in
 * app/energy-savings.js via Node's vm module (same source, same code path
 * as production, not a reimplementation).
 *
 * Usage: node tools/test-newformat-billdate.js [path-to-energy-savings.js]
 *   (defaults to ../app/energy-savings.js relative to this file — pass the
 *   path to a PRE-FIX copy to confirm this test fails on the old code)
 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const jsPath = process.argv[2] || path.join(__dirname, '..', 'app', 'energy-savings.js');

function loadLouisburgRule(scriptPath) {
  const src = fs.readFileSync(scriptPath, 'utf8');
  const sandbox = { window: {}, console: { log: () => {}, warn: () => {}, error: () => {} } };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'lib', 'formatting.js'), 'utf8'), sandbox, {
    filename: 'formatting.js',
  });
  vm.runInContext(src, sandbox, { filename: path.basename(scriptPath) });
  const rules = vm.runInContext('typeof UTILITY_RULES !== "undefined" ? UTILITY_RULES : null', sandbox);
  if (!rules) throw new Error('UTILITY_RULES not found in ' + scriptPath);
  const rule = rules.find((r) => r.name === 'City of Louisburg');
  if (!rule) throw new Error('City of Louisburg rule not found in ' + scriptPath);
  return rule;
}

// Builds a synthetic new-format Client A bill page. Only `billDate`,
// `penaltyDate`, and `dueDate` vary between test cases below — everything
// else (fake district/name/address/account/amounts) stays fixed.
function makeSyntheticPage(startDate, endDate, billDate, penaltyDate, dueDate) {
  return (
    `%%PAGE_1%%\n` +
    `City of Louisburg Utility Bill\n` +
    `215 S. Broadway 09-999999-99\n` +
    `Louisburg, KS 66053 Total Amount Due\n` +
    `Customer Service ${billDate} $45.67\n` +
    `louisburgkansas.gov Amount Due After ${dueDate} $47.67\n` +
    `Scan to pay\n` +
    `There will be a charge on all returned checks.\n` +
    `Please return this portion with your payment.\n` +
    `City of Louisburg\n` +
    `Customer Account Information - Retain for your records\n` +
    `USD 999 TEST BUILDING NAME 100 TEST ST 09-999999-99\n` +
    `${startDate} ${endDate} ${billDate} ${penaltyDate} ${dueDate}\n` +
    `100- Water Utility Bill Previous Balance: $45.00\n` +
    `Payments: ($45.00)\n` +
    `Adjustments: $0.00\n` +
    `Penalty: $0.00\n` +
    `Previous Current\n` +
    `Reading Reading Usage\n` +
    `1000 1100 100 WATER 45.67\n` +
    `Current Bill $45.67\n` +
    `Total Amount Due $45.67\n`
  );
}

function main() {
  const rule = loadLouisburgRule(jsPath);
  let failures = 0;

  // Two independent synthetic cases (different fake dates each time) so a
  // hardcoded-return false-pass can't hide — the fix must derive BillDate
  // from the row's position, not memorize one value.
  const cases = [
    { start: '3/1/2026', end: '4/1/2026', bill: '4/5/2026', penalty: '4/20/2026', due: '4/19/2026' },
    { start: '6/2/2026', end: '7/3/2026', bill: '7/8/2026', penalty: '7/24/2026', due: '7/23/2026' },
  ];

  for (const c of cases) {
    const page = makeSyntheticPage(c.start, c.end, c.bill, c.penalty, c.due);
    if (!rule.detect(page)) {
      failures++;
      console.error('FAIL: synthetic page not detected as City of Louisburg new-format');
      continue;
    }
    const result = rule.extract(page);
    const bill = Array.isArray(result) ? result[0] : result;
    if (!bill) {
      failures++;
      console.error('FAIL: extract() returned nothing for synthetic page (bill=' + c.bill + ')');
      continue;
    }
    if (bill.BillDate !== c.bill) {
      failures++;
      console.error(
        'FAIL: BillDate expected ' +
          c.bill +
          ' (printed Bill Date), got ' +
          bill.BillDate +
          (bill.BillDate === c.penalty ? ' (this is the Penalty Date — the reported bug)' : ''),
      );
    } else {
      console.log('PASS: BillDate correctly read as ' + bill.BillDate + ' (not Penalty Date ' + c.penalty + ')');
    }
    if (bill.BillingPeriodStart !== c.start || bill.BillingPeriodEnd !== c.end) {
      failures++;
      console.error(
        'FAIL: BillingPeriodStart/End regressed — expected ' +
          c.start +
          '/' +
          c.end +
          ', got ' +
          bill.BillingPeriodStart +
          '/' +
          bill.BillingPeriodEnd,
      );
    } else {
      console.log(
        'PASS: BillingPeriodStart/End unaffected (' + bill.BillingPeriodStart + ' / ' + bill.BillingPeriodEnd + ')',
      );
    }
  }

  // Two water meters on one page (SYNTHETIC reads). The bill usage is the SUM of the meters' usage, each meter
  // keeps its own reads in _meterReads, and a read line OCR damaged (a comma read as a point) never makes a usage
  // up from the damaged number (defect: 6,899,533 gallons for 22,600 + 39,290).
  {
    const twoMeter = (second) =>
      makeSyntheticPage('3/1/2026', '4/1/2026', '4/5/2026', '4/20/2026', '4/19/2026').replace(
        '1000 1100 100 WATER 45.67\n',
        '6,848,600 6,871,200 22,600 WATER 20.00\n' + second + ' WATER 25.67\n',
      );
    const run = (second) => {
      const out = rule.extract(twoMeter(second));
      const list = Array.isArray(out) ? out : [out];
      return list.find((b) => b && b.Commodity === 'Water');
    };
    const clean = run('6,837,650 6,876,940 39,290');
    const okClean = clean && clean.WaterUsage === 61890 && clean._meterReads && clean._meterReads.length === 2 && clean._meterReads[1].usage === 39290 && clean._meterReads[1].start === 6837650;
    if (!okClean) { failures++; console.error('FAIL: two clean water meters: expected usage 61890 with 2 meter reads, got ' + JSON.stringify(clean && [clean.WaterUsage, clean._meterReads])); }
    else console.log('PASS: two water meters sum to 61890 and keep each meter reads');
    const damaged = run('6.837650 6876940 39.29/');
    if (damaged && damaged.WaterUsage > 100000) { failures++; console.error('FAIL: a damaged read line made a usage of ' + damaged.WaterUsage); }
    else console.log('PASS: a damaged read line makes no usage up (' + (damaged && damaged.WaterUsage) + ')');
  }

  {
    // Gas usage with a damaged printed cell: only the usage that the meter factor proves is stored; else a hold.
    const gasPage = (usageCell) =>
      makeSyntheticPage('3/1/2026', '4/1/2026', '4/5/2026', '4/20/2026', '4/19/2026')
        .replace('1000 1100 100 WATER 45.67\n', '16385 17271 ' + usageCell + ' GAS 742.33\n')
        .replace('Current Bill $45.67', 'Current Bill $742.33')
        .replace('Total Amount Due $45.67\n', 'Total Amount Due $742.33\n');
    const runGas = (usageCell) => {
      const out = rule.extract(gasPage(usageCell));
      const list = Array.isArray(out) ? out : [out];
      return list.find((b) => b && b.Commodity === 'Gas');
    };
    const proved = runGas('901.01');
    const reasons = (proved && proved._gateReasons) || [];
    const okProved = proved && proved.NaturalGasTherms === 901.062 && !reasons.length;
    if (!okProved) { failures++; console.error('FAIL: damaged gas cell 901.01 must give 901.062 by the 4-digit factor, got ' + JSON.stringify(proved && [proved.NaturalGasTherms, reasons])); }
    else console.log('PASS: damaged gas cell gives the proved 901.062');
    const held = runGas('901.40');
    const hr = (held && held._gateReasons) || [];
    const okHeld = held && held.NaturalGasTherms == null && hr.some((x) => /usage not proved by the meter reads/.test(x));
    if (!okHeld) { failures++; console.error('FAIL: an unproved gas usage must be held, got ' + JSON.stringify(held && [held.NaturalGasTherms, hr])); }
    else console.log('PASS: an unproved gas usage is held, never stored from charges');
    // Derived case: no usage cell and no meter reads. The usage must not be made up from the charge.
    const noReads = rule.extract(gasPage('').replace('16385 17271  GAS', 'GAS'));
    const nrb = (Array.isArray(noReads) ? noReads : [noReads]).find((x) => x && x.Commodity === 'Gas');
    const nrr = (nrb && nrb._gateReasons) || [];
    const okDerived = nrb && !nrb.NaturalGasTherms && nrr.some((x) => /usage not read from the bill; derived value 901 from charges - confirm against the bill/.test(x));
    if (!okDerived) { failures++; console.error('FAIL: a usage derived from the charge must be held with the derived value shown, got ' + JSON.stringify(nrb && [nrb.NaturalGasTherms, nrr])); }
    else console.log('PASS: a usage derived from the charge is held, with the derived value shown');
  }

  console.log('');
  if (failures > 0) {
    console.error(failures + ' failure(s) — energy-savings.js under test: ' + jsPath);
    process.exit(1);
  } else {
    console.log('All Louisburg BillDate tests passed — energy-savings.js under test: ' + jsPath);
  }
}

main();
