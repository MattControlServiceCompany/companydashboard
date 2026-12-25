'use strict';
// Tests for the ONE CSV reader and the ONE CSV cell writer (lib/csv-parser.js), and a ratchet that
// stops a second hand-written CSV splitter. SYNTHETIC text only. Run: node tools/test-csv-parser-owner.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');

const sb = {};
vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'lib', 'csv-parser.js'), 'utf8'), sb);
const J = (v) => JSON.stringify(v);

let pass = 0;
let fail = 0;
function t(name, fn) {
  try {
    fn();
    pass++;
    console.log('PASS ' + name);
  } catch (e) {
    fail++;
    console.log('FAIL ' + name + ' -> ' + (e && e.message));
  }
}
const eq = (a, b) => assert.strictEqual(J(a), J(b));

t('known value: a,"b,""c""",d', () => eq(sb.csvParseLine('a,"b,""c""",d'), ['a', 'b,"c"', 'd']));
t('known value with trim: x,,"y z", w ', () => eq(sb.csvParseLine('x,,"y z", w ', ',', { trim: true }), ['x', '', 'y z', 'w']));
t('no trim by default (raw file values)', () => eq(sb.csvParseLine('x,,"y z", w '), ['x', '', 'y z', ' w ']));
t('trim never changes quoted text', () => eq(sb.csvParseLine('" a ", b ', ',', { trim: true }), [' a ', 'b']));
t('space before an opening quote is dropped', () => eq(sb.csvParseLine(' "sp",2'), ['sp', '2']));
t('stray quote in an unquoted cell is plain text (12" pipe)', () => eq(sb.csvParseLine('12" pipe,x'), ['12" pipe', 'x']));
t('empty line gives one empty cell', () => eq(sb.csvParseLine(''), ['']));
t('trailing delimiter gives a last empty cell', () => eq(sb.csvParseLine('a,b,'), ['a', 'b', '']));
t('quoted newline stays in the cell', () => eq(sb.csvParseText('a,"l1\nl2",c\nd,e,f'), [['a', 'l1\nl2', 'c'], ['d', 'e', 'f']]));
t('CRLF and CR end rows', () => eq(sb.csvParseText('a,b\r\nc,d\re,f\r\n'), [['a', 'b'], ['c', 'd'], ['e', 'f']]));
t('byte-order mark is removed', () => eq(sb.csvParseText('﻿Name,Value\nx,1'), [['Name', 'Value'], ['x', '1']]));
t('blank lines are dropped', () => eq(sb.csvParseText('a,b\n\n\nc,d\n'), [['a', 'b'], ['c', 'd']]));
t('no trailing empty row after the last line break', () => eq(sb.csvParseText('a\nb\n').length, 2));
t('empty text gives no rows', () => eq(sb.csvParseText(''), []));
t('WebCTRL report row with a space after a closing quote ("" ,)', () =>
  eq(sb.csvParseText('"" ,"" ,"Normal","Awards Night\n11/12/2026"\n'), [['', '', 'Normal', 'Awards Night\n11/12/2026']]));
t('semicolon delimiter', () => eq(sb.csvParseLine('a;"b;c";d', ';'), ['a', 'b;c', 'd']));
t('semicolon delimiter through csvParseText opts', () => eq(sb.csvParseText('a;b\nc;"d;e"', { delim: ';' }), [['a', 'b'], ['c', 'd;e']]));
t('unterminated quote keeps the rest as text (no crash)', () => eq(sb.csvParseLine('a,"b,c'), ['a', 'b,c']));

// writer
t('csvCell: plain value is not quoted', () => assert.strictEqual(sb.csvCell('abc'), 'abc'));
t('csvCell: null and undefined give an empty cell', () => assert.strictEqual(sb.csvCell(null) + sb.csvCell(undefined), ''));
t('csvCell: numbers and booleans', () => assert.strictEqual(sb.csvCell(12.5) + '|' + sb.csvCell(false) + '|' + sb.csvCell(0), '12.5|false|0'));
t('csvCell: comma, quote and line break are quoted and quotes are doubled', () => {
  assert.strictEqual(sb.csvCell('a,b'), '"a,b"');
  assert.strictEqual(sb.csvCell('say "hi"'), '"say ""hi"""');
  assert.strictEqual(sb.csvCell('l1\nl2'), '"l1\nl2"');
  assert.strictEqual(sb.csvCell('l1\rl2'), '"l1\rl2"');
});
t('csvCell: delimiter argument', () => {
  assert.strictEqual(sb.csvCell('a;b', ';'), '"a;b"');
  assert.strictEqual(sb.csvCell('a,b', ';'), 'a,b');
});
t('csvCell: a text that a spreadsheet would run as a formula gets an apostrophe; numbers, phone numbers and plain text do not', () => {
  ['=1+1', '@SUM(A1)', '\t=1', '+HYPERLINK("x")', "-2+cmd|' /C x'!A0"].forEach((text) => assert.ok(/^"?'/.test(sb.csvCell(text)), text));
  ['-12.5', '+1 (2) 3-4', '-', '- none', '-10 F', 'a=b', -4].forEach((text) => assert.strictEqual(sb.csvCell(text), String(text)));
});
t('round trip: a formula text comes back as it was', () => {
  const cells = ['=1+1', '@x', '+f(a)', "'quoted'", "-2+cmd|'x'!A0", "'"];
  eq(sb.csvParseText(cells.map((cell) => sb.csvCell(cell)).join(',') + '\n1')[0], cells);
});
t('round trip: writer then reader gives the same cells', () => {
  const cells = ['plain', 'a,b', 'say "hi"', 'l1\nl2', ' lead and trail ', '', '5" pipe', '12/1/2026, 3:00:00 PM'];
  const line = cells.map((c) => sb.csvCell(c)).join(',');
  eq(sb.csvParseText(line)[0], cells);
});

// ratchet: no second CSV splitter in app/ lib/ computations/
function walk(dir, out) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.js$/.test(e.name)) out.push(p);
  });
  return out;
}
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const files = ['app', 'lib', 'computations'].reduce((acc, d) => walk(path.join(ROOT, d), acc), []);
// Functions named like a CSV parser that are NOT splitters: each one reads columns of a known file and calls the owner.
const NAMED_OK = {
  baParseCSV: 'app/bas-alarms.js',
  btParseCSV: 'app/bas-trends.js',
  parseBillCsv: 'app/csv-import.js',
  parseBillCsvText: 'app/csv-import.js',
  emParseEffectiveSchedulesCSV: 'app/equipment-matrix.js',
  parsePricingCSV: 'app/pricing-estimator.js',
  // Out of scope of batch B1, still own their reading (listed in the audit as N-H1; later batch):
  wddParseCSV: 'app/utility-data.js',
  parsePresentedCsv: 'computations/savings.js',
};
// Files that still hold a hand-written quote-state loop (inQ / inQuote). Only out-of-scope foundation files.
const QUOTE_LOOP_OK = ['computations/savings.js'];
t('ratchet: no function named like a CSV splitter or parser outside the allow-list', () => {
  const bad = [];
  files.forEach((f) => {
    if (rel(f) === 'lib/csv-parser.js') return;
    const src = fs.readFileSync(f, 'utf8');
    const re = /function\s+(\w*(?:split|parse)\w*csv\w*)/gi;
    let m;
    while ((m = re.exec(src))) {
      if (NAMED_OK[m[1]] !== rel(f)) bad.push(rel(f) + ' ' + m[1]);
    }
  });
  assert.deepStrictEqual(bad, []);
});
t('ratchet: no hand-written quote-state loop (inQ / inQuote) outside the owner and the allow-list', () => {
  const bad = [];
  files.forEach((f) => {
    const r = rel(f);
    if (r === 'lib/csv-parser.js' || QUOTE_LOOP_OK.indexOf(r) >= 0) return;
    if (/\binQ(?:uote)?\b/.test(fs.readFileSync(f, 'utf8'))) bad.push(r);
  });
  assert.deepStrictEqual(bad, []);
});
t('ratchet: no second CSV cell writer (doubled quote marks) outside the owner', () => {
  const bad = files.filter((f) => rel(f) !== 'lib/csv-parser.js' && fs.readFileSync(f, 'utf8').includes(`.replace(/"/g, '""')`)).map(rel);
  assert.deepStrictEqual(bad, []);
});
t('ratchet: the old splitter names are gone from app/ lib/ tools/', () => {
  const dirs = ['app', 'lib', 'tools'].reduce((acc, d) => walk(path.join(ROOT, d), acc), []);
  const names = /\b(baSplitCSV|btSplitCSVLine|splitCsvLine|emParseCSVText)\b/;
  const bad = dirs.filter((f) => rel(f) !== 'tools/test-csv-parser-owner.js' && names.test(fs.readFileSync(f, 'utf8'))).map(rel);
  assert.deepStrictEqual(bad, []);
});

console.log(pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
