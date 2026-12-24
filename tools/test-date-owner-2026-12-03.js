// tools/test-date-owner-2026-12-03.js - duplicate-audit M10 / N-H6: ONE converter of bill date text to "YYYY-MM-DD".
// Run: node tools/test-date-owner-2026-12-03.js
// SYNTHETIC strings only (the shapes were read from the live bill data: M/D/YYYY, MM/DD/YYYY, M/DD/YY, MM/DD/YY, ISO).
// Loads the REAL files, never a copy.
//   C1  contract of toIsoDate (lib/date-helpers.js), which calls extractedDateToISO (computations/bill-repair.js)
//   C2  the values the three old copies (toISO, _bcrToISO, toDate) returned for real bill text are unchanged
//   T   "today" is the local day (localISODate), never the UTC day, which is tomorrow after 6 PM in US Central time
//   G   gate: the copies are gone from the bill files; the dead functions are gone from the tree
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
const REPO = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(REPO, f), 'utf8');
let passed = 0,
  failed = 0;
function assertEqual(actual, expected, label) {
  if (actual === expected) passed++;
  else {
    failed++;
    console.log('  FAIL: ' + label + ' expected ' + JSON.stringify(expected) + ' got ' + JSON.stringify(actual));
  }
}
function assertTrue(cond, label) {
  assertEqual(!!cond, true, label);
}

const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(read('computations/bill-repair.js'), sandbox);
vm.runInContext(read('lib/date-helpers.js'), sandbox);
const toIsoDate = (text) => vm.runInContext('toIsoDate', sandbox)(text);

// C1 the contract. Each row: input text, expected output.
const contractRows = [
  ['1/19/26', '2026-01-19'],
  ['01/19/2026', '2026-01-19'],
  ['2026-01-19', '2026-01-19'],
  ['2026/01/19', '2026-01-19'],
  ['2026-1-9', '2026-01-09'],
  ['2026/1/9', '2026-01-09'],
  ['01-19-26', '2026-01-19'],
  ['1-9-2026', '2026-01-09'],
  ['Jan 19, 2026', 'Jan 19, 2026'], // unreadable text is returned unchanged
  ['19-Jan-26', '19-Jan-26'],
  ['junk', 'junk'],
  ['', ''],
  [null, ''],
  [undefined, ''],
];
contractRows.forEach(([input, expected]) => assertEqual(toIsoDate(input), expected, 'C1 ' + JSON.stringify(input)));

// C2 shapes read from the live bills (2026-12-03 pull). The OLD copies returned the same value for each.
const liveRows = [
  ['10/28/2026', '2026-10-28'],
  ['5/01/24', '2024-05-01'],
  ['10/01/24', '2024-10-01'],
  ['1/12/2026', '2026-01-12'],
  ['2026-08-07', '2026-08-07'],
];
liveRows.forEach(([input, expected]) => assertEqual(toIsoDate(input), expected, 'C2 ' + input));
// The billing-gap check (app/bill-analysis.js toDate) reads noon local of the converted date.
const noonLocal = new Date(toIsoDate('1/19/26') + 'T12:00:00');
assertEqual(noonLocal.getFullYear() * 10000 + (noonLocal.getMonth() + 1) * 100 + noonLocal.getDate(), 20260119, 'C2 toDate day');
assertEqual(noonLocal.getHours(), 12, 'C2 toDate hour');

// T today: 9:30 PM on December 23 in US Central time is already December 24 in UTC. The page must show December 23.
const lateEvening = "const helpers = require('fs').readFileSync(process.argv[1], 'utf8'); const lateEvening = new Date('2026-12-24T03:30:00Z'); process.stdout.write(new Function(helpers + '; return localISODate;')()(lateEvening) + ' ' + lateEvening.toISOString().slice(0, 10));";
const child = spawnSync(process.execPath, ['-e', lateEvening, path.join(REPO, 'lib/date-helpers.js')], { encoding: 'utf8', env: Object.assign({}, process.env, { TZ: 'America/Chicago' }) });
assertEqual(child.stdout, '2026-12-23 2026-12-24', 'T the local day of a late evening, beside the UTC day');
const pageSources = ['app', 'computations', 'lib'].reduce((list, dir) => list.concat(fs.readdirSync(path.join(REPO, dir)).filter((f) => /\.js$/.test(f)).map((f) => dir + '/' + f)), ['site-ui.js']).concat(fs.readdirSync(REPO).filter((f) => /\.html$/.test(f)));
const utcToday = /new Date\(\)\s*\.toISOString\(\)\s*\.(slice\(0, *10\)|substring\(0, *10\)|split\(['"]T['"]\)\[0\])/;
pageSources.forEach((file) => {
  const lines = read(file).split('\n').map((text, i) => (utcToday.test(text) ? i + 1 : 0)).filter(Boolean);
  assertEqual(lines.join(','), '', 'T ' + file + ' takes "today" from localISODate(), not from the UTC date (lines)');
});

const helperUsers = pageSources.filter((file) => /\.js$/.test(file) && file !== 'lib/date-helpers.js' && /\blocalISODate(Time)?\(/.test(read(file)));
pageSources.filter((file) => /\.html$/.test(file)).forEach((page) => {
  const html = read(page);
  const needs = /\blocalISODate\(/.test(html) || helperUsers.some((file) => html.includes('src="' + file + '?'));
  if (needs) assertTrue(html.includes('src="lib/date-helpers.js?'), 'T ' + page + ' loads lib/date-helpers.js (a file on this page uses localISODate)');
});

// G gate
const billFiles = ['app/bill-analysis.js', 'app/bill-corrections-review.js', 'computations/bill-flags.js'];
billFiles.forEach((file) => {
  const src = read(file);
  assertTrue(!/\bconst toISO\s*=/.test(src), 'G ' + file + ' has no local toISO');
  assertTrue(!/\b_bcrToISO\b/.test(src), 'G ' + file + ' has no _bcrToISO');
  assertTrue(!/\bconst iso\s*=\s*extractedDateToISO/.test(src), 'G ' + file + ' has no alias of the owner');
});
const calendarSrc = read('app/district-calendar.js');
assertTrue(/function toISO\(y, m, d\)/.test(calendarSrc), 'G district-calendar toISO(y,m,d) is the (year, 0-based month, day) writer, a different contract, kept');
const deadFunctions = {
  'app/district-calendar.js': ['dcTab', 'dcLoadURL', 'dcDrop', 'dcFileChosen', 'dcNav', 'dcFilterEvents', 'dcClear', 'dcExport', 'distCalParse', 'parseDistCal', 'loadDefaultTemplate', 'loadTemplate', 'generateContract'],
  'app/bill-analysis.js': ['updateQueueBatchProj', 'setQueueRowProject', 'queueDrillIn', 'dumpCurrentBill', 'exitQueueDrillIn'],
};
Object.keys(deadFunctions).forEach((file) => {
  const src = read(file);
  deadFunctions[file].forEach((name) => assertTrue(!new RegExp('\b' + name + '\b').test(src), 'G ' + name + ' is gone from ' + file));
});

console.log('test-date-owner-2026-12-03: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
