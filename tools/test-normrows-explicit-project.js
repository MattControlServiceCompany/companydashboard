// tools/test-normrows-explicit-project.js - getNormRows takes the project id from its caller.
// Run: node tools/test-normrows-explicit-project.js
// Rule (Matt, 2026-12-04): a calculation function never reads udSelProjId or another UI selection global; the caller passes the project id.
// SYNTHETIC data only. Loads the REAL functions from computations/ and app/utility-data.js (verbatim), never a copy.
// Two projects: A uses the 'calendar' normalization basis, B uses 'actual'. The UI global points at A.
// A meter of project B must be normalized with B's basis, whatever the UI has selected.
process.env.TZ = 'America/Chicago';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = path.join(__dirname, '..');
let passed = 0,
  failed = 0;
function assert(condition, message) {
  if (condition) passed++;
  else {
    failed++;
    console.log('  FAIL: ' + message);
  }
}

function loadFn(file, name) {
  const src = fs.readFileSync(path.join(REPO, file), 'utf8');
  const found = new RegExp('function ' + name + '[ ]*[(]').exec(src);
  if (!found) throw new Error('not found: ' + name + ' in ' + file);
  const paramStart = src.indexOf('(', found.index);
  let depth = 0,
    paramEnd = paramStart;
  for (; paramEnd < src.length; paramEnd++) {
    if (src[paramEnd] === '(') depth++;
    else if (src[paramEnd] === ')' && --depth === 0) break;
  }
  let braces = 0,
    end = src.indexOf('{', paramEnd);
  for (; end < src.length; end++) {
    if (src[end] === '{') braces++;
    else if (src[end] === '}' && --braces === 0) break;
  }
  return src.slice(found.index, end + 1);
}
const dayFns = ['_fixISO', '_parseISO', 'calcDays'].map((n) => loadFn('app/utility-data.js', n)).join('\n');

const ctx = { console };
vm.createContext(ctx);
const stubs = [
  "function calDaysInMonth(ym){const [y,m]=ym.split('-').map(Number);return new Date(y,m,0).getDate();}",
  'function resolveGasUsageTherms(b){return parseFloat(b.therms)||0;}',
  "var projects = [{ id: 'projA', normBasis: 'calendar' }, { id: 'projB', normBasis: 'actual' }];",
  "var udSelProjId = 'projA';", // the UI selection: project A
].join('\n');
vm.runInContext(
  fs.readFileSync(path.join(REPO, 'lib/formatting.js'), 'utf8') +
    '\n' +
    stubs +
    '\n' +
    dayFns +
    '\n' +
    ['regression', 'savings', 'normalization']
      .map((f) => fs.readFileSync(path.join(REPO, 'computations/' + f + '.js'), 'utf8'))
      .join('\n') +
    '\nthis.getNormRows = getNormRows;',
  ctx,
);

// One Electric meter with a frozen fit (intercept 10 kWh/day, no degree-day slope) and one bill of 20 days in February.
// 'calendar' basis: expected = 10 x 28 calendar days = 280.  'actual' basis: expected = 10 x row.days (billed days of the month).
const bill = { id: 'b1', start: '2025-02-01', end: '2025-02-21', kwh: 500, totalCost: 100 };
const makeMeter = () => ({
  commodity: 'Electric',
  baseline: { months: ['2025-02'], reg: { cdd: { slope: 0, intercept: 10 } } },
});
const weather = { '2025-02': { hdd: 0, cdd: 0, avgTemp: 40 } };
const expectedOf = (rows) => rows.find((r) => r.ym === '2025-02');

const rowsB = ctx.getNormRows(makeMeter(), [bill], true, weather, 'projB');
const rowFeb = expectedOf(rowsB);
assert(!!rowFeb, 'a February row exists');
const billedDays = rowFeb.days;
assert(billedDays !== 28, 'the bill covers fewer days than the month (' + billedDays + ' vs 28), so the two bases differ');
assert(rowFeb.regrBaseline === 10 * billedDays, 'project B (actual basis): expected use = 10 x ' + billedDays + ' (got ' + rowFeb.regrBaseline + ')');

const rowsA = ctx.getNormRows(makeMeter(), [bill], true, weather, 'projA');
assert(expectedOf(rowsA).regrBaseline === 280, 'project A (calendar basis): expected use = 10 x 28 (got ' + expectedOf(rowsA).regrBaseline + ')');

// UI global still points at A; the call for B must still use B's basis (this fails when the function reads the global).
assert(ctx.udSelProjId === 'projA', 'the UI selection is still project A');

console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
