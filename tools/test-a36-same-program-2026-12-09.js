// tools/test-a36-same-program-2026-12-09.js - Audit Report rules of Matt 2026-12-09. SYNTHETIC data only.
//   1. Same program, same sequence: units with an identical raw point list share the sequence rows that the units with a screen agree on
//      (_a36DetKnownSequenceRows). Values read on a screen never carry. A row the units disagree on is a setting of each unit: only own rows count.
//      A unit with a different point list, or no point list, gets no rows.
//   2. Share sentences: "On 20 of these 69 terminal units, ..." merge like "On 2 of the 3 units, ..." (_a36DetMergeShareSentences).
//   3. No sample words in client text: never "checked" units, "programs read", "did not read" (Matt: "The audit report is our check of everything").
//   4. Terminal standard text: counts in words for one to nine; units with a different program are a count, never units that lack a feature.
// Run: node tools/test-a36-same-program-2026-12-09.js   (exit 0 = all pass)
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const RE = fs.readFileSync(path.join(__dirname, '..', 'app', 'report-engine.js'), 'utf8');
let failed = 0;
function check(cond, msg) {
  console.log((cond ? 'PASS ' : 'FAIL ') + msg);
  if (!cond) failed++;
}
function fnSrc(name) {
  const idx = RE.search(new RegExp('function ' + name + '[ ]*[(]'));
  if (idx < 0) throw new Error('not found: ' + name);
  let i = RE.indexOf('{', RE.indexOf(')', idx)), d = 0, j = i;
  for (; j < RE.length; j++) {
    if (RE[j] === '{') d++;
    else if (RE[j] === '}' && --d === 0) break;
  }
  return RE.slice(idx, j + 1);
}

// 1. _a36DetKnownSequenceRows
{
  const sb = {};
  vm.createContext(sb);
  vm.runInContext(['_a36DetPointSignature', '_a36DetIsUnitValueFlag', '_a36DetSequenceRowNoValues', '_a36DetKnownSequenceRows'].map(fnSrc).join('\n'), sb);
  const own = {
    U1: [
      { id: 'a', status: 'enabled', flags: {} },
      { id: 'b', status: 'enabled', value: 60, flags: { rhLimit: 60, warmupCycle: true } },
      { id: 'd', status: 'enabled', flags: {} },
    ],
    U2: [
      { id: 'a', status: 'enabled', flags: {} },
      { id: 'c', status: 'enabled', flags: {} },
      { id: 'd', status: 'available_not_enabled', flags: {} },
    ],
  };
  sb._a36DetSequenceIds = (name) => own[name] || [];
  const pts = (list) => ({ pointsRaw: list.map((n) => [n, 1]) });
  const SAME = ['Zone Temp', 'Damper', 'Airflow'];
  const rowsById = { 1: pts(SAME), 2: pts(SAME.slice().reverse()), 3: pts(SAME), 4: pts(SAME.concat('CO2')), 5: {} };
  const units = [1, 2, 3, 4, 5].map((id) => ({ id, name: 'U' + id }));
  const got = sb._a36DetKnownSequenceRows(units, rowsById, 'Lib', 'P');
  const ids = (rows) => rows.map((r) => r.id + ':' + r.status).sort().join(',');
  check(ids(got[2]) === 'a:enabled,b:enabled,c:enabled', '1. a unit with no screen and the same point list takes the agreed rows of its program (a, b, c), not the disputed one (d): ' + ids(got[2]));
  const b3 = got[2].find((r) => r.id === 'b');
  check(b3 && b3.value === undefined && b3.flags.rhLimit === undefined && b3.flags.warmupCycle === true, '1. a carried row has no screen value and no number flag; yes/no flags stay: ' + JSON.stringify(b3));
  check(ids(got[1]) === 'a:enabled,b:enabled,c:enabled,d:available_not_enabled', '1. a unit with a screen keeps its own rows and takes the agreed rows its screen did not show (b): ' + ids(got[1]));
  check(got[0].find((r) => r.id === 'b').value === 60, '1. a unit keeps the value read on its own screen');
  check(got[3].length === 0 && got[4].length === 0, '1. a unit with a different point list, or with no point list, gets no rows');
}

// 2. _a36DetMergeShareSentences: the "these" form merges, and keeps its words
{
  const sb = {};
  vm.createContext(sb);
  vm.runInContext(fnSrc('_a36DetMergeShareSentences'), sb);
  const out = sb._a36DetMergeShareSentences([
    { fn: 'zone', text: 'On 20 of these 69 terminal units, the minimum airflow rises with CO2.' },
    { fn: 'zone', text: 'On 20 of these 69 terminal units, the BAS learns the zone.' },
    { fn: 'zone', text: 'On two of the three units, the fan runs.' },
  ]);
  check(out.length === 2 && out[0].text === 'On 20 of these 69 terminal units, the minimum airflow rises with CO2; and the BAS learns the zone.', '2. "On N of these M" sentences merge: ' + JSON.stringify(out));
  check(out[1].text === 'On two of the three units, the fan runs.', '2. "of the" stays "of the": ' + out[1].text);
}

// 3. No sample words in the strings of the client report text
{
  const banned = [/checked terminal unit/, /checked units?\b/, /checked heaters?/, /checked exhaust fan/, /programs? read\b/, /did not read the other/, /The programs the audit read/, /We checked </];
  const strings = RE.match(/'[^'\n]*'/g) || [];
  banned.forEach((re) => {
    const hit = strings.filter((s) => re.test(s));
    check(hit.length === 0, '3. no client string matches ' + re + (hit.length ? ': ' + hit.slice(0, 3).join(' | ') : ''));
  });
}

// 4. _a36TerminalStandardText
{
  const sb = {};
  vm.createContext(sb);
  vm.runInContext(fnSrc('_a36DetJoin') + '\n' + fnSrc('_a36DetCountWord') + '\n' + fnSrc('_a36TerminalStandardText'), sb);
  const STD = vm.runInContext('(' + RE.slice(RE.indexOf('[', RE.indexOf('var A36_TERM_STD =')), RE.indexOf('];', RE.indexOf('var A36_TERM_STD =')) + 1) + ')', sb);
  sb.A36_TERM_STD = STD;
  const k = (i) => STD[i].key;
  const items = (n, lacks) => Array.from({ length: n }, (_, i) => ({ name: 'T-' + i, category: 'vav', lacks }));
  const t1 = sb._a36TerminalStandardText({ total: 103, read: 70, otherProgram: 33, items: items(10, [k(0), k(1), k(3)]).concat(items(60, [k(0), k(1)])) });
  check(t1.headline === 'Of the 103 terminal units, 70 have no ' + STD[0].noun + ' and no ' + STD[1].noun + ', and 10 of these have no ' + STD[3].noun + '.', '4. features all known units lack are named together; a feature of some follows with its count: ' + t1.headline);
  check(t1.otherNote === ' The other 33 terminal units have a different setup on the building automation system.' && !/control program/.test(t1.impact), '4. the units with a different program are a count of the observation, not the Impact: ' + t1.otherNote);
  const t2 = sb._a36TerminalStandardText({ total: 9, read: 9, otherProgram: 0, items: items(9, [k(0)]) });
  check(t2.headline === 'The terminal units have no ' + STD[0].noun + '.' && !/control program/.test(t2.impact), '4. every unit known: no count and no program sentence: ' + t2.headline);
  const t3 = sb._a36TerminalStandardText({ total: 14, read: 3, otherProgram: 1, items: items(3, [k(0)]) });
  check(t3.headline === 'Of the 14 terminal units, three have no ' + STD[0].noun + '.' && t3.otherNote === ' One other terminal unit has a different setup on the building automation system.' && !/control program/.test(t3.impact), '4. units with no point list of their own get no program claim: ' + t3.headline + ' //' + t3.otherNote);
}

process.exit(failed ? 1 : 0);
