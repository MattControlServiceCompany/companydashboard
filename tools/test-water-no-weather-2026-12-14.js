// tools/test-water-no-weather-2026-12-14.js - water, sewer and wastewater baselines use NO weather adjustment (Matt 2026-12-01).
// Run: node tools/test-water-no-weather-2026-12-14.js        (checks the working files)
//      BASE_REF=HEAD node tools/test-water-no-weather-2026-12-14.js   (loads computations/ from that git ref: the "before" run)
// SYNTHETIC data only. Owner: isWeatherAdjustedCommodity + getNormRows + buildMoMap (computations/normalization.js).
// Electric and gas known values were captured from the code BEFORE the change (BASE_REF=HEAD run) and must stay the same.
process.env.TZ = 'America/Chicago';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');
const REPO = path.join(__dirname, '..');
let passed = 0,
  failed = 0;
function check(condition, message) {
  if (condition) passed++;
  else {
    failed++;
    console.log('  FAIL: ' + message);
  }
}
const near = (a, b, tol, message) => check(a != null && Math.abs(a - b) <= tol, message + ' (got ' + a + ', want ' + b + ')');
const baseRef = process.env.BASE_REF || '';
const readSource = (rel) => (baseRef ? execFileSync('git', ['show', baseRef + ':' + rel], { cwd: REPO, encoding: 'utf8' }) : fs.readFileSync(path.join(REPO, rel), 'utf8'));

function loadFn(file, name) {
  const src = fs.readFileSync(path.join(REPO, file), 'utf8');
  const found = new RegExp('function ' + name + '[ ]*[(]').exec(src);
  if (!found) throw new Error('not found: ' + name);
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
const ctx = { console };
vm.createContext(ctx);
vm.runInContext(
  readSource('lib/date-helpers.js') + '\n' + readSource('lib/formatting.js') +
    "\nfunction calDaysInMonth(ym){const [y,m]=ym.split('-').map(Number);return new Date(y,m,0).getDate();}\n" +
    'function resolveGasUsageTherms(b){return parseFloat(b.therms)||0;}\n' +
    "var projects = [{ id: 'projX', normBasis: 'calendar' }];\n" +
    ['_fixISO', '_parseISO', 'calcDays'].map((n) => loadFn('app/utility-data.js', n)).join('\n') +
    '\n' +
    ['regression', 'rates', 'savings', 'normalization'].map((f) => readSource('computations/' + f + '.js')).join('\n') +
    '\nthis.getNormRows = getNormRows; this.buildMoMap = buildMoMap; this.baselineMonthValues = baselineMonthValues;' +
    "\nthis.isWeatherAdjusted = typeof isWeatherAdjustedCommodity === 'function' ? isWeatherAdjustedCommodity : null;",
  ctx,
);

// 12 monthly bills of 2025, use follows the heating degree days (gas, water) and cooling degree days (electric).
const hdd = [900, 750, 500, 250, 80, 0, 0, 0, 60, 280, 560, 820];
const cdd = [0, 0, 0, 20, 100, 260, 380, 340, 150, 20, 0, 0];
const months = hdd.map((_, i) => '2025-' + String(i + 1).padStart(2, '0'));
const lastDay = (i) => new Date(2025, i + 1, 0).getDate();
const pad = (i) => String(i + 1).padStart(2, '0');
const weather = {};
months.forEach((ym, i) => (weather[ym] = { hdd: hdd[i], cdd: cdd[i], avgTemp: 50 }));
const billsOf = (build) =>
  months.map((ym, i) => Object.assign({ id: 'b' + i, start: ym + '-01', end: ym + '-' + String(lastDay(i)).padStart(2, '0') }, build(i)));
const meters = {
  Electric: { id: 'e', commodity: 'Electric', baseline: { months }, bills: billsOf((i) => ({ kwh: 10000 + 40 * cdd[i], totalCost: 1000 + 4 * cdd[i] })) },
  Gas: { id: 'g', commodity: 'Gas', baseline: { months }, bills: billsOf((i) => ({ therms: 300 + 2 * hdd[i], totalCost: 300 + 2 * hdd[i] })) },
  Water: { id: 'w', commodity: 'Water', baseline: { months }, bills: billsOf((i) => ({ waterUsage: 50 + 0.1 * hdd[i], totalCost: 400 + hdd[i] })) },
  Sewer: { id: 's', commodity: 'Sewer', baseline: { months }, bills: billsOf((i) => ({ sewerUsage: 50 + 0.1 * hdd[i], totalCost: 400 + hdd[i] })) },
  Wastewater: { id: 'ww', commodity: 'Wastewater', baseline: { months }, bills: billsOf((i) => ({ waterUsage: 50 + 0.1 * hdd[i], totalCost: 400 + hdd[i] })) },
};
const rowsOf = (m) => ctx.getNormRows(m, m.bills, true, weather, 'projX');

// (1) Electric and gas: the weather fit stays. Known values captured BEFORE the change.
// Literals below were captured from the code BEFORE the change (BASE_REF=HEAD run) and are the same after it.
const GAS_JAN_THERMS = 2100;
const EXPECTED = {
  Electric: { jan: 10317.307969233101, jul: 25296.336539854572, sum: 170799.99999999997 },
  Gas: { jan: 2109.5192390769917, jul: 302.8900961956384, sum: 12000 },
};
['Electric', 'Gas'].forEach((c) => {
  const rows = rowsOf(meters[c]);
  const sum = rows.reduce((s, r) => s + r.regrBaseline, 0);
  console.log('  ' + c + ' regrBaseline Jan ' + rows[0].regrBaseline + ' Jul ' + rows[6].regrBaseline + ' sum ' + sum);
  near(rows[0].regrBaseline, EXPECTED[c].jan, 1e-6, c + ' January fit value unchanged');
  near(rows[6].regrBaseline, EXPECTED[c].jul, 1e-6, c + ' July fit value unchanged');
  near(sum, EXPECTED[c].sum, 1e-6, c + ' 12-month fit total unchanged');
});

// (2) Gas baseline map: the weather fit feeds the stored baseline therms (known value).
{
  const m = meters.Gas;
  const rows = rowsOf(m);
  const map = ctx.buildMoMap(m, rows, m.bills, true, true);
  console.log('  gas baseline Jan therms ' + map.gasByMo[0].therms);
  near(map.gasByMo[0].therms, GAS_JAN_THERMS, 1e-6, 'gas baseline January therms unchanged');
}

// (3) Water, sewer, wastewater: no weather term. The baseline is the billed use, split by days.
['Water', 'Sewer', 'Wastewater'].forEach((c) => {
  const m = meters[c];
  const rows = rowsOf(m);
  if (!baseRef) {
    check(rows.every((r) => r.regrBaseline == null), c + ': no row carries a weather-fit value');
    check(!m._reg, c + ': no weather fit attached to the meter');
  }
  const map = ctx.buildMoMap(m, rows, m.bills, true, true);
  near(map.waterByMo[0].kgal, 50 + 0.1 * hdd[0], 1e-6, c + ' January baseline use = billed use');
  near(map.waterByMo[6].kgal, 50, 1e-6, c + ' July baseline use = billed use');
  near(map.waterByMo[0].cost, 400 + hdd[0], 1e-6, c + ' January baseline cost = billed cost');
});

// (4) The one decision function.
if (!baseRef) {
  ['Electric', 'Gas', 'Propane'].forEach((c) => check(ctx.isWeatherAdjusted(c) === true, c + ' is weather adjusted'));
  ['Water', 'Sewer', 'Wastewater', 'Stormwater', 'Steam'].forEach((c) => check(ctx.isWeatherAdjusted(c) === false, c + ' has no weather adjustment'));
}

console.log((baseRef ? '[base ' + baseRef + '] ' : '') + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
