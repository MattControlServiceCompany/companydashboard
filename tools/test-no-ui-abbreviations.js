// tools/test-no-ui-abbreviations.js: no shortened word in the labels of the site (the source check).
// Run: node tools/test-no-ui-abbreviations.js
//
// Matt, 2026-09-23: "Why are we abbreviating words?" Matt, 2026-12-24 (backlog b7cdd105): "you are just abbreviating words that don't fit".
// The rules and the one list of what stays (each form with its reason) are in tools/ui-text-rules.js. This file finds the label texts in the source:
//   1. the text inside <label> <th> <button> <option> <legend> <caption> <summary>
//   2. the text of the attributes title=, placeholder=, aria-label=
//   3. the object properties of a label (label:, lbl:, header:, heading:, caption:, h:) and of a text (title:, subtitle:, text:, tip:, tooltip:, hint:,
//      placeholder:), one string; for text: also a string made of several parts
//   4. the first argument of showToast(...)
//   5. the header variables H_<NAME> of lib/perf-table.js
//   6. headers made by a helper: a small function that builds a <th> from its first argument, every call of it (hdr('Compl.'))
//   7. headers made from a list: ['Month', 'Bill Amt $'].map((h) => `<th>${h}</th>`)
//   8. a cut time word alone in a string that is added to a number: ' yr', ' yrs', '/mo'
//   9. the text that a tag ends, inside a string of markup: '<div class="lbl">Avg kW Reduction</div>'
//  10. a short string that ends with a cut time word after a slash: 'kWh / yr', ' Therms/yr'
//  11. a short string that starts with a capital letter or a number and holds two or more words: a title, a header or an option, wherever the code
//      puts it (a list of headers given to a helper, a pair [id, label], the value of a return): ['Equipment', 'Fan Hrs', 'Est. Waste']
//  12. the text that a tag ends at the start of a string or after a value: rate + '/hr</button>', `${rate}/hr</span>`
// Not read: the point-name dictionaries of the BAS pages (they match real point names: data, not labels) and the release notes (history).
// A label can be built in more ways than a source check can read. The text that the page shows is checked with the same rules in the
// Test Project (tools/test-project/shown-text.js).
'use strict';

const fs = require('fs');
const path = require('path');
const rules = require('./ui-text-rules.js');
const { stringLiteralsOf } = require('./js-string-literals.js');

const REPO = path.join(__dirname, '..');

// The check of new words in capitals does not read these files: their labels hold the vocabulary of the trade (BAS and HVAC equipment names,
// rider codes of utility tariffs as the bill prints them, terms of an estimate). The shortened-word rules read every file, these too.
const CAPITALS_NOT_CHECKED = new Set(
  ['bas-trends.js', 'bas-alarms.js', 'ecm-calculators.js', 'bill-analysis.js', 'csv-import.js', 'pricing-estimator.js', 'budget.js', 'district-calendar.js', 'soo-generator.js', 'pipeline-diagram.js',
    'utility-data.js', 'report-engine.js', 'report-engine-woodland.js', 'calculators.js'].map((name) => 'app/' + name),
);

// app/*.js and two shared files that draw labels (the Meter Performance table, the chart labels). The other lib files hold no label.
const JS_FILES = fs
  .readdirSync(path.join(REPO, 'app'))
  .filter((name) => name.endsWith('.js'))
  .map((name) => 'app/' + name)
  .concat(['lib/perf-table.js', 'lib/shared-charts.js']);
const HTML_FILES = fs.readdirSync(REPO).filter((name) => name.endsWith('.html'));

function lineOf(src, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (src[i] === '\n') line++;
  return line;
}

// No pattern crosses a line end: a label of this code base stays on one line, and a quote of the next statement can then never close a label.
const HEADER_TAGS = 'label|th|button|option|legend|caption|summary';
const TAG_TEXT_RE = new RegExp(`<(${HEADER_TAGS})\\b[^>]*>([^<>\\n]*)</\\1>`, 'gi');
const ATTR_RE = /\b(title|placeholder|aria-label)\s*=\s*"([^"\n]*)"/gi;
const ATTR_RE_SQ = /\b(title|placeholder|aria-label)\s*=\s*'([^'\n]*)'/gi;
const HEADER_PROP_RE = /\b(?:label|lbl|header|heading|caption|h)\s*:\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)")/g;
const TEXT_PROP_RE = /\b(?:title|subtitle|text|tip|tooltip|hint|placeholder)\s*:\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)")/g;
const TOAST_RE = /showToast\(\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)")/g;
const STRING = `(?:'((?:[^'\\\\\\n]|\\\\.)*)'|"((?:[^"\\\\\\n]|\\\\.)*)"|\`([^\`$\\\\\\n]*)\`)`; // one string with no ${...}; three groups
const STRING_RE = new RegExp(STRING, 'g');

function findAll(pattern, src, isHeader) {
  const out = [];
  pattern.lastIndex = 0;
  let match;
  while ((match = pattern.exec(src))) {
    const text = match.slice(1).reverse().find((group) => group !== undefined); // the last group that matched is the text
    out.push({ text, index: match.index, header: isHeader });
    if (match[0].length === 0) pattern.lastIndex++;
  }
  return out;
}

// text: made of several parts ('...' + value + '...'): the parts are joined with a space. From the key to the comma or the closing bracket of
// its object. A template literal stops the read (its ${...} cannot be followed here). Not a property: the CSS variable --text:, the member
// ".text :" of a choice (a ? b.text : c), and the word in a comment.
const CONCAT_TEXT_KEY_RE = /(?<![-.])\btext\s*:\s*/g;
function findConcatTexts(src) {
  const out = [];
  CONCAT_TEXT_KEY_RE.lastIndex = 0;
  let key;
  while ((key = CONCAT_TEXT_KEY_RE.exec(src))) {
    if (src.slice(src.lastIndexOf('\n', key.index) + 1, key.index).includes('//')) continue;
    const end = Math.min(src.length, CONCAT_TEXT_KEY_RE.lastIndex + 2000);
    const parts = [];
    let depth = 0;
    let quote = null;
    let part = '';
    let stopped = false;
    for (let i = CONCAT_TEXT_KEY_RE.lastIndex; i < end; i++) {
      const c = src[i];
      if (quote) {
        if (c === '\\') { i++; continue; }
        if (c === quote) { parts.push(part); part = ''; quote = null; continue; }
        part += c;
        continue;
      }
      if (c === '`') { stopped = true; break; }
      if (c === "'" || c === '"') { quote = c; continue; }
      if (c === '(' || c === '[' || c === '{') { depth++; continue; }
      if (c === ')' || c === ']' || c === '}') { if (depth === 0) break; depth--; continue; }
      if (c === ',' && depth === 0) break;
    }
    if (!stopped && parts.length) out.push({ text: parts.join(rules.CODE_GAP), index: key.index, header: false });
  }
  return out;
}

// Header variables of lib/perf-table.js: H_NDAYS = rpt ? 'Days' : 'Normalized Days'. Of a choice between two strings only the second one
// (the screen) is read: the first one is the text of the reports, which is fixed (see the header of lib/perf-table.js).
const HEADER_VAR_RES = [
  /\bH_[A-Z_]+\s*=\s*\w+\s*\?\s*(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")\s*:\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")\s*;/g,
  /\bH_[A-Z_]+\s*=\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")\s*;/g,
];

// A header helper: a small function that puts its first argument inside a <th> (const hdr = (t, a) => `<th ...>${t}</th>`).
// Every call of the helper with a string gives one header text.
const ARROW_HELPER_RE = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:\(\s*([A-Za-z_$][\w$]*)[^)\n]*\)|([A-Za-z_$][\w$]*))\s*=>\s*([^\n]{0,400})/g;
const FUNCTION_HELPER_RE = /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(\s*([A-Za-z_$][\w$]*)[^)\n]*\)\s*\{\s*return\s+([^\n]{0,400})/g;
function findHelperHeaders(src) {
  const helpers = new Set();
  const note = (name, parameter, body) => {
    const cell = body.indexOf('<th');
    if (cell >= 0 && new RegExp('(\\$\\{|\\+\\s*)' + parameter.replace(/\$/g, '\\$') + '\\s*(\\}|\\+)').test(body.slice(cell))) helpers.add(name);
  };
  let match;
  ARROW_HELPER_RE.lastIndex = 0;
  while ((match = ARROW_HELPER_RE.exec(src))) note(match[1], match[2] || match[3], match[4]);
  FUNCTION_HELPER_RE.lastIndex = 0;
  while ((match = FUNCTION_HELPER_RE.exec(src))) note(match[1], match[2], match[3]);
  const out = [];
  helpers.forEach((name) => {
    findAll(new RegExp('(?<![\\w$.])' + name.replace(/\$/g, '\\$') + '\\(\\s*' + STRING, 'g'), src, true).forEach((call) => out.push(call));
  });
  return out;
}

// Headers made from a list of strings: ['Month', 'Days'].map((h) => `<th>${h}</th>`). The <th> is in the 300 characters after the list.
const HEADER_LIST_RE = /\[((?:\s*(?:'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")\s*,?)+)\]\s*\.\s*(?:map|forEach)\s*\(([^\n]{0,300})/g;
function findListHeaders(src) {
  const out = [];
  HEADER_LIST_RE.lastIndex = 0;
  let match;
  while ((match = HEADER_LIST_RE.exec(src))) {
    if (!match[2].includes('<th')) continue;
    findAll(STRING_RE, match[1], true).forEach((item) => out.push({ text: item.text, index: match.index, header: true }));
  }
  return out;
}

// The text that a tag ends, inside a string of markup: '<div class="lbl">Avg kW Reduction</div>'. The string parts are text; the code between
// two parts (' + value + ') is not. It is read as the page shows it (ui-text-rules.js, options.shown): a short form of the trade that only
// the labels write in full is not looked for here, and the check of new words in capitals does not read it (status words: PASS, OK).
const TAG_END_TEXT_RE = />([^<>{}`\n]{2,90})<\//g;
function textPartsOf(raw) {
  const quote = /'\s*\+|\+\s*'/.test(raw) ? "'" : /"\s*\+|\+\s*"/.test(raw) ? '"' : null;
  if (!quote) return raw;
  return raw
    .split(quote)
    .filter((part, position) => position % 2 === 0)
    .join(rules.CODE_GAP);
}
function findTagEndTexts(src) {
  const out = [];
  TAG_END_TEXT_RE.lastIndex = 0;
  let match;
  while ((match = TAG_END_TEXT_RE.exec(src))) {
    const text = textPartsOf(match[1]).trim();
    if (text) out.push({ text, index: match.index, header: false, shown: true });
  }
  return out;
}

// A cut time word alone in a string, added to a number: years + ' yrs', cost + '/mo', count + ' mo)'. The space or the slash at the start tells
// a text from a key.
const CUT_TIME_WORD = `(['"\`])(\\s+|\\s*\\/\\s*)(yrs?|mos?|hrs?|wks?)\\.?[),;:]*\\s*\\1`;
const CUT_TIME_WORD_RE = new RegExp(CUT_TIME_WORD, 'gi');
const CUT_TIME_WORD_ONLY_RE = new RegExp('^' + CUT_TIME_WORD + '$', 'i');
// A short string that ends with a cut time word after a slash: 'kWh / yr', ' Therms/yr'. Not read: a unit value of the measure calculators
// (unit: 'kWh/yr', out.unit === 'kWh/yr'): the page shows it in full through ecmUnitText (app/ecm-calculators.js).
const PER_END_RE = /(['"`])([^'"`\n$]{0,30}\/\s?(yrs?|mos?|hrs?|wks?|qtr))\s*\1/gi;
const UNIT_VALUE_BEFORE_RE = /\bunit\s*(?::|===|!==)\s*$/;

// A title, a header or an option as one string: it starts with a capital letter or a number, holds a space or a slash, and holds no character of
// markup or code. Read as the page shows it (ui-text-rules.js, options.shown), as a sentence (a dot at the end of a message is not a cut word).
// A space that does not break (\u00a0) is a space. Not read: a unit value of the measure calculators (see reader 10).
const TITLE_STRING_RE = /^[A-Z0-9$%(≥][^<>{}=;_\\|*^[\]]{2,59}$/;
function findTitleStrings(src) {
  const out = [];
  stringLiteralsOf(src).forEach((literal) => {
    if (literal.quote === '`') return;
    const text = literal.text.replace(/\u00a0/g, ' ').trim();
    if (!TITLE_STRING_RE.test(text) || !/[ /]/.test(text) || UNIT_VALUE_BEFORE_RE.test(src.slice(Math.max(0, literal.index - 20), literal.index))) return;
    out.push({ text, index: literal.index, header: false, shown: true });
  });
  return out;
}

// The text that a tag ends at the start of a string or after a value: rate + '/hr</button>', `${rate}/hr</span>`. Read as the page shows it.
const STRING_START_TAG_END_RE = /(['"}])([^<>{}'"`\n$]{1,60})<\/[a-z][a-z0-9]*>/g;
function findStringStartTagEndTexts(src) {
  return findAll(STRING_START_TAG_END_RE, src, false).map((item) => ({ ...item, shown: true }));
}

// The release notes (app/site-functions.js) are history: they are not read.
function releaseNotesRange(src) {
  const start = src.indexOf('var RELEASE_NOTES = [');
  if (start === -1) return null;
  const open = src.indexOf('[', start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '[') depth++;
    else if (src[i] === ']' && --depth === 0) return [open, i];
  }
  return [open, src.length];
}

// ${...} is code, not text: the name of a variable inside it (yr, mo) is not a word of the label.
const withoutCode = (text) => text.replace(/\$\{[^}]*\}/g, rules.CODE_GAP);

/** Every label text of one source: [{ text, index, header }]. header = one phrase (a header, a button, an option), not a sentence. */
function labelTextsOf(src) {
  return [].concat(
    findAll(TAG_TEXT_RE, src, true),
    findAll(ATTR_RE, src, false),
    findAll(ATTR_RE_SQ, src, false),
    findAll(HEADER_PROP_RE, src, true),
    findAll(TEXT_PROP_RE, src, false),
    findAll(TOAST_RE, src, false),
    findConcatTexts(src),
    HEADER_VAR_RES.flatMap((pattern) => findAll(pattern, src, true)),
    findHelperHeaders(src),
    findListHeaders(src),
    findTagEndTexts(src),
    findTitleStrings(src),
    findStringStartTagEndTexts(src),
  );
}

/** The hits of one source: [{ file, line, word, text }]. */
function scanSource(src, file) {
  const hits = [];
  const notes = releaseNotesRange(src);
  const inNotes = (index) => notes && index >= notes[0] && index <= notes[1];
  const hit = (index, word, text) => hits.push({ file, line: lineOf(src, index), word, text: text.split(rules.CODE_GAP).join(' … ').slice(0, 140) });
  labelTextsOf(src).forEach(({ text: rawText, index, header, shown }) => {
    if (!rawText || inNotes(index) || rules.frozenReportText(file, rawText)) return;
    const text = withoutCode(rawText);
    rules.shortenedWordsIn(text, { header, shown }).forEach((found) => {
      if (!rules.allowedHere(found.found, file, rawText)) hit(index, found.found + ' -> ' + found.write, text);
    });
    if (!shown && !CAPITALS_NOT_CHECKED.has(file)) rules.capitalWordsIn(text).forEach((token) => hit(index, 'new word in capitals: ' + token, text));
  });
  CUT_TIME_WORD_RE.lastIndex = 0;
  let match;
  while ((match = CUT_TIME_WORD_RE.exec(src))) if (!inNotes(match.index)) hit(match.index, match[3] + ' -> the full word', match[0]);
  PER_END_RE.lastIndex = 0;
  while ((match = PER_END_RE.exec(src))) {
    if (inNotes(match.index) || CUT_TIME_WORD_ONLY_RE.test(match[0]) || UNIT_VALUE_BEFORE_RE.test(src.slice(Math.max(0, match.index - 20), match.index))) continue;
    const per = rules.shortenedWordsIn(match[2], { shown: true }).find((found) => found.rule === 'per');
    if (per && !rules.frozenReportText(file, match[0])) hit(match.index, per.found + ' -> ' + per.write, match[0]);
  }
  const seen = new Set(); // one text can be found by two patterns (a label: property inside a tag)
  return hits.filter((h) => {
    const key = h.line + ':' + h.word + ':' + h.text;
    return seen.has(key) ? false : seen.add(key);
  });
}

// ---- the check must find the miss of 2026-12-24: the card "Service Proposal Measures" as it was (headers made by a helper, cut words with a dot,
// "/ yr", a cut time word after a number). If a change of the patterns stops finding one of them, this test fails. ----
const OLD_CARD = [
  "const hdr = (t, a) => `<th style=\"${th};${a || ''}\">${t}</th>`;",
  "const cell = `<td>${r.display.years + (r.display.years === 1 ? ' yr' : ' yrs')}</td>`;",
  "const head = `${hdr('Measure')}${hdr('Building')}${hdr('Compl.', 'text-align:center')}${hdr('Rec.', 'text-align:center')}${hdr('Full', 'text-align:center')}${hdr('Opt.', 'text-align:center')}${hdr('kWh / yr', right)}${hdr('Therms / yr', right)}${hdr('$ Estimated / yr', right)}`;",
].join('\n');
const OLD_CARD_FINDS = ['Compl.', 'Rec.', 'Opt.', '/ yr', 'yr ->', 'yrs ->'];
function oldCardMisses() {
  const found = scanSource(OLD_CARD, 'old card').map((h) => h.word);
  return OLD_CARD_FINDS.filter((want) => !found.some((word) => word.startsWith(want)));
}

function run() {
  const misses = oldCardMisses();
  if (misses.length) {
    console.error('FAIL: the check does not find these shortened words of the old card "Service Proposal Measures": ' + misses.join(', '));
    process.exit(1);
  }
  const hits = [];
  JS_FILES.concat(HTML_FILES).forEach((file) => scanSource(fs.readFileSync(path.join(REPO, file), 'utf8'), file).forEach((h) => hits.push(h)));
  if (hits.length) {
    console.error(`FAIL: ${hits.length} shortened word(s) in labels:\n`);
    hits.forEach((h) => console.error(`  ${h.file}:${h.line}  [${h.word}]  "${h.text}"`));
    console.error('\nWrite the full word. What stays, each form with its reason: ALLOWED_ABBREVIATIONS in tools/ui-text-rules.js.');
    process.exit(1);
  }
  console.log('PASS: no shortened word in the labels of app/*.js, lib/perf-table.js, lib/shared-charts.js and *.html; the check finds the old card "Service Proposal Measures".');
}

if (require.main === module) run();
module.exports = { labelTextsOf, scanSource, oldCardMisses, JS_FILES, HTML_FILES };
