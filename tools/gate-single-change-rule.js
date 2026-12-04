/**
 * gate-single-change-rule.js  (single source of truth, Matt 2026-10-05; change history item 3ce20579, 2026-12-03)
 *
 * The rule "which keys are bill data, which field is derived, how a record is identified, what changed" has ONE owner:
 *   key rule, derived-field list, record id   -> app/sync-classification.js (isUtilityDataKey, DERIVED_METER_FIELDS, recordId)
 *   what changed (diff, caps, view)           -> app/change-history.js
 * Fails when a second copy appears:
 *   1. the derived-cache list literal outside sync-classification.js
 *   2. the utility key pattern en_utility_(cust_...|digits) outside sync-classification.js
 *   3. a second diffChanges / buildRows definition
 *   4. change-history.js does not read the key rule, the derived list and the id rule from SyncClassification
 *   5. kv-sync.js sends anything but a read or an insert to kv_changes (append-only; the kv_history trim must not touch it)
 *
 * Usage: node tools/gate-single-change-rule.js [repo-root]
 */
const fs = require('fs');
const path = require('path');
const REPO = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, '..');
const problems = [];
const OWNER_RULES = 'app/sync-classification.js';
const OWNER_DIFF = 'app/change-history.js';
const files = [];
['app', 'netlify/functions', 'netlify/lib', 'computations', 'lib', 'scripts'].forEach((dir) => {
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\.(js|mjs)$/.test(e.name)) files.push(path.relative(REPO, full).split(path.sep).join('/'));
    });
  };
  walk(path.join(REPO, dir));
});
const text = {};
files.forEach((f) => (text[f] = fs.readFileSync(path.join(REPO, f), 'utf8')));

files.forEach((f) => {
  if (f !== OWNER_RULES && /\[\s*['"]_savingsCache['"]\s*,\s*['"]_savingsCacheKey['"]/.test(text[f])) problems.push('1: a second derived-cache list in ' + f);
  if (f !== OWNER_RULES && /en_utility_[(]cust_[.][+][|]/.test(text[f])) problems.push('2: a second copy of the utility key pattern in ' + f);
  if (f !== OWNER_DIFF && /function\s+(diffChanges|buildRows)\b/.test(text[f])) problems.push('3: a second diff function in ' + f);
});
const ch = text[OWNER_DIFF] || '';
['isUtilityDataKey', 'DERIVED_METER_FIELDS', 'recordId'].forEach((name) => {
  if (!new RegExp('SC[.]' + name + '[(]?').test(ch)) problems.push('4: ' + OWNER_DIFF + ' does not use SyncClassification.' + name);
});
const kv = text['netlify/functions/kv-sync.js'] || '';
const blockRe = /fetch\(\s*`[^`]*kv_changes[^`]*`\s*,\s*\{([^}]*)\}/g;
let m;
let blocks = 0;
while ((m = blockRe.exec(kv))) {
  blocks++;
  if (/method:\s*'(DELETE|PATCH|PUT)'/.test(m[1])) problems.push('5: kv-sync.js changes or deletes kv_changes rows (append-only table)');
}
if (!blocks) problems.push('5: no kv_changes request found in kv-sync.js (gate pattern out of date)');
if (/kv_changes[^\n]*\bDELETE\b|DELETE[^\n]*kv_changes/.test(kv.replace(/\/\/[^\n]*/g, ''))) problems.push('5: kv-sync.js code mentions DELETE with kv_changes');

if (problems.length) {
  console.error('gate-single-change-rule FAIL\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.log('gate-single-change-rule PASS');
