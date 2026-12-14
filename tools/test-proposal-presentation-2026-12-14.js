// tools/test-proposal-presentation-2026-12-14.js - presentation rules of the Service Proposal text (no number changes). SYNTHETIC values only; plain node (the functions are read
// from the source files and run in a vm sandbox). Run: node tools/test-proposal-presentation-2026-12-14.js   (exit 0 = all pass)
//   1. Overlap lines: the printed saved / printed base rounds to the printed share (4 digits); the fewest decimals that make it true.
//   2. Yearly bills: the basis sentence says the months are split from the yearly total when the bills are yearly totals; real monthly bills keep the old sentence.
//   3. Pagination: the rows of one group (rows marked keepWithNextRow) never split across two pages when the group fits a page.
const vm = require('vm'),
  fs = require('fs'),
  path = require('path'),
  assert = require('assert');
const ROOT = path.join(__dirname, '..');
let n = 0;
const ok = (m) => {
  n++;
  console.log('PASS ' + m);
};
// The source text of one top-level function (or var statement block) from its first line to the closing brace at column 0.
const source = (rel, startRe) => {
  const text = fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
  const m = startRe.exec(text);
  assert.ok(m, 'found ' + startRe);
  const end = text.indexOf('\n}\n', m.index);
  return text.slice(m.index, end + 3);
};
const sb = { console, Math, Number, JSON };
vm.createContext(sb);
vm.runInContext(source('app/report-savings-steps.js', /function _rptSavOverlapQtyFormat\(/), sb);
vm.runInContext("var PRICING_YEARLY_BILLS_WORDS = 'yearly totals; the months are split from the yearly total by a weather model';", sb);
vm.runInContext(source('app/pricing-estimator.js', /function _pricingYearlyBillsNote\(/), sb);
vm.runInContext(source('app/pricing-estimator.js', /function _pricingEstimateBasisText\(/), sb);
vm.runInContext(source('app/report-engine.js', /function _rptPaginateTokens\(/), sb);

// 1. overlap lines
{
  const num = (t) => Number(String(t).replace(/,/g, ''));
  const make = (base, saves) => {
    const shares = saves.map((s) => s / base);
    const remaining = shares.reduce((a, s) => a * (1 - Number(s.toFixed(4))), 1);
    return { base: base, parts: saves.map((s, i) => ({ saved: s, share: shares[i] })), remaining: remaining, saved: base * (1 - remaining) };
  };
  const cases = [make(3050.2, [306.2, 0]), make(73176.4, [1969.3, 22836.4]), make(6521.3, [1169.4]), make(500, [250])];
  cases.forEach((o) => {
    const fmt = sb._rptSavOverlapQtyFormat(JSON.parse(JSON.stringify(o)));
    o.parts.forEach((p) => {
      assert.strictEqual((num(fmt(p.saved)) / num(fmt(o.base))).toFixed(4), p.share.toFixed(4), 'printed saved / printed base = printed share: ' + fmt(p.saved) + ' / ' + fmt(o.base));
    });
  });
  // the case of the review: 306 / 3,050 = 0.1004 was false with whole numbers
  const f = sb._rptSavOverlapQtyFormat(cases[0]);
  assert.strictEqual(f(306.2), '306.2');
  assert.strictEqual(f(0), '0');
  assert.strictEqual(f(3050.2), '3,050.2');
  // a row that is true with whole numbers prints whole numbers
  assert.strictEqual(sb._rptSavOverlapQtyFormat(cases[3])(250), '250');
  ok('overlap lines: the printed arithmetic is true, with the fewest decimals');
}

// 2. yearly bills
{
  const noMonthly = { estimated: 0, of: 3 };
  assert.strictEqual(sb._pricingYearlyBillsNote(noMonthly), '');
  assert.strictEqual(sb._pricingYearlyBillsNote(null), '');
  assert.strictEqual(sb._pricingYearlyBillsNote({ estimated: 3, of: 3 }), 'yearly totals; the months are split from the yearly total by a weather model');
  assert.strictEqual(sb._pricingYearlyBillsNote({ estimated: 2, of: 3 }), 'for 2 of the 3 buildings the bills are yearly totals; the months are split from the yearly total by a weather model');
  const old = "Savings are estimated with engineering formulas for each measure (fan and pump laws, airflow and heat transfer with typical Test City weather) from each building's 2025 utility use and its equipment.";
  assert.strictEqual(sb._pricingEstimateBasisText('2025', 'Test City', noMonthly), old);
  assert.strictEqual(sb._pricingEstimateBasisText('2025', 'Test City'), old);
  assert.strictEqual(
    sb._pricingEstimateBasisText('2025', 'Test City', { estimated: 3, of: 3 }),
    "Savings are estimated with engineering formulas for each measure (fan and pump laws, airflow and heat transfer with typical Test City weather) from each building's 2025 utility use (yearly totals; the months are split from the yearly total by a weather model) and its equipment.",
  );
  ok('basis sentence: real monthly bills keep the old text; yearly totals say the months are split by a weather model');
}

// 3. keep a group together
{
  const row = (g, last) => ({ type: 'row', html: '<tr>' + g + '</tr>', estH: 40, keepWithNextRow: !last });
  // 3 groups of 3 rows (120 px each), a page holds 200 px: the second group never starts on page 1 with only a part
  const tokens = [];
  ['A', 'B', 'C'].forEach((g) => [0, 1, 2].forEach((i) => tokens.push(row(g, i === 2))));
  const chunks = JSON.parse(JSON.stringify(sb._rptPaginateTokens(tokens, 200, 200, 2)));
  chunks.forEach((c) => {
    const groups = {};
    c.forEach((t) => (groups[t.html] = (groups[t.html] || 0) + 1));
    Object.keys(groups).forEach((k) => assert.strictEqual(groups[k], 3, 'group ' + k + ' is whole on its page: ' + JSON.stringify(groups)));
  });
  assert.strictEqual(chunks.length, 3);
  // tokens with no mark split as before
  const plain = tokens.map((t) => ({ type: 'row', html: t.html, estH: 40 }));
  assert.strictEqual(sb._rptPaginateTokens(plain, 200, 200, 2).length, 2);
  // a group taller than a page still splits (it cannot fit)
  const big = [0, 1, 2, 3, 4, 5].map((i) => row('X', i === 5));
  assert.strictEqual(sb._rptPaginateTokens(big, 100, 100, 2).length > 1, true);
  ok('pagination: the rows of a group that fits a page stay on one page; unmarked rows and oversize groups split as before');
}
console.log(n + ' checks passed');
