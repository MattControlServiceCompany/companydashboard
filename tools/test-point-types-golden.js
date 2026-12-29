// tools/test-point-types-golden.js: the type of every reviewed BAS point must not change (item de0d49e5, Matt 2026-12-08).
// tools/point-types-golden-data.js holds [row type, point name, sample value, expected label] for every pair a person reviewed
// (343 judged pairs and 300 sampled pairs of the live pull). The owner is emPointPanelInfo (app/equipment-matrix.js); no second copy of the rules lives here.
// Run: node tools/test-point-types-golden.js        (exit 1 on any difference)
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const sandbox = {
  console,
  window: {},
  document: undefined,
  sget: (k, fb) => fb,
  sset: () => Promise.resolve(),
  DB: { get() {}, set() {}, isReady: () => true },
  getUDBldgs: () => [],
  getProjSavingsData: () => ({ measures: [], blRates: {}, basSetpoint: {} }),
  showToast() {},
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(REPO, 'app/data/point-types-agreed.js'), 'utf8'), sandbox, { filename: 'app/data/point-types-agreed.js' });
vm.runInContext(fs.readFileSync(path.join(REPO, 'app/equipment-matrix.js'), 'utf8'), sandbox, { filename: 'app/equipment-matrix.js' });
const info = vm.runInContext('emPointPanelInfo', sandbox);
const golden = require('./point-types-golden-data.js');
let passed = 0;
const failures = [];
golden.forEach(([cat, name, value, label]) => {
  const got = info(name, cat, value === null ? undefined : value);
  const actual = got.isOther ? '(unmapped)' : got.baseLabel; // the label before the number or letter of the name is added (emKeepQualifier)
  if (actual === label) passed++;
  else failures.push(`${cat} "${name}" = ${value}: got "${actual}", wants "${label}"`);
});
// Second independent review (review2): the expectations are the reviewer's verdicts, in tools/point-types-review-golden.js.
const review = require('./point-types-review-golden.js');
let reviewPassed = 0;
let reviewKept = 0;
const reviewFailures = [];
review.forEach((row) => {
  const got = info(row.name, row.cat, row.value === null ? undefined : row.value);
  const actual = got.isOther ? '(unmapped)' : got.baseLabel; // the label before the number or letter of the name is added (emKeepQualifier)
  const problems = [];
  if (row.unmapped && actual !== '(unmapped)') problems.push('must stay unmapped');
  if (row.expect !== undefined && actual !== row.expect) problems.push('wants "' + row.expect + '"');
  (row.not || []).forEach((bad) => {
    if (actual === bad) problems.push('still the type the reviewer rejected ("' + bad + '")');
  });
  (row.has || []).forEach((word) => {
    if (actual.indexOf(word) === -1) problems.push('must contain "' + word + '"');
  });
  if (problems.length) reviewFailures.push(`review2 ${row.cat} "${row.name}" = ${row.value}: got "${actual}"; ${problems.join('; ')}`);
  else {
    reviewPassed++;
    if (row.keep) reviewKept++;
  }
});
// Third list (round 6): the AGREED TABLE (app/data/point-types-agreed.js: one label per reviewed (row, name, value class) pair, keys are hashes, no names).
// Structure: every value indexes a label; a name that is not in the table is flagged notReviewed.
// Content: when AGREED_PAIRS_FILE points to the temp names file (a JSON map "row|name|class" -> label that the build script writes and that is never committed),
// emPointPanelInfo must give exactly that label for every pair and must not flag it notReviewed; the hash must have 0 collisions over those pairs.
const agreed = require(path.join(REPO, 'app/data/point-types-agreed.js'));
const base = vm.runInContext('emPointPanelInfoBase', sandbox);
const pairKey = vm.runInContext('emPairKey', sandbox);
const pairHash = vm.runInContext('emPairHash', sandbox);
const sampleOf = { empty: undefined, numeric: '1.0', state: 'Normal' };
const liveFailures = [];
let livePassed = 0;
let ruleAgree = 0;
let pairCount = 0;
Object.keys(agreed.rows).forEach((hash) => {
  if (!(agreed.rows[hash] >= 0 && agreed.rows[hash] < agreed.labels.length)) liveFailures.push('table value out of range for ' + hash);
  if (/[|\s]/.test(hash)) liveFailures.push('the table must hold hashes only, no names: ' + hash);
});
if (process.env.AGREED_PAIRS_FILE) {
  const pairs = JSON.parse(fs.readFileSync(process.env.AGREED_PAIRS_FILE, 'utf8'));
  const hashes = {};
  Object.keys(pairs).forEach((key) => {
    pairCount++;
    const [cat, name, valueClass] = key.split('|');
    const want = pairs[key];
    const hash = pairHash(pairKey(cat, name, undefined, valueClass));
    if (hashes[hash] && hashes[hash] !== key) liveFailures.push('hash collision ' + hash);
    hashes[hash] = key;
    const got = info(name, cat, sampleOf[valueClass]);
    if (got.baseLabel !== want || got.isOther) liveFailures.push(`agreed ${key}: got "${got.baseLabel}", wants "${want}"`);
    else if (got.notReviewed) liveFailures.push(`agreed ${key}: a listed pair must not be flagged notReviewed`);
    else livePassed++;
    const ruleOnly = base(name, cat, sampleOf[valueClass]);
    if (!ruleOnly.isOther && ruleOnly.label === want) ruleAgree++;
  });
} else {
  console.log('note: AGREED_PAIRS_FILE not set; the content check of the agreed table was skipped');
}
const unseen = info('Zzz Unlisted Test Point 9', 'ahu', '1.0');
if (!unseen.notReviewed) liveFailures.push('a pair that is not in the table must be flagged notReviewed');
liveFailures.forEach((f) => console.log('FAIL ' + f));
failures.forEach((f) => console.log('FAIL ' + f));
reviewFailures.forEach((f) => console.log('FAIL ' + f));
console.log(`${passed} passed, ${failures.length} failed of ${golden.length} reviewed pairs`);
console.log(`${reviewPassed} passed, ${reviewFailures.length} failed of ${review.length} review2 verdicts (${reviewKept} of them are kept types the reviewer disputed; the reason is in tools/point-types-review-golden.js)`);
console.log(`${livePassed} passed, ${liveFailures.length} failed of ${pairCount} agreed-table pairs (the word rules alone give the same label for ${ruleAgree}; informational)`);
process.exit(failures.length || reviewFailures.length || liveFailures.length ? 1 : 0);
