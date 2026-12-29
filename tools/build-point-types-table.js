// Builds app/data/point-types-agreed.js (item de0d49e5, round 9b).
// usage: node tools/build-point-types-table.js <pairs.json> <names.json> [out.js]
//   pairs.json: { "rowtype|lowercase name|valueclass": "label" } (the agreed pairs; temp data, never committed)
//   names.json: { key: { name: "Original Case Name" } } (original-case names; temp data, never committed)
// Add mode: node tools/build-point-types-table.js --add <pairs.json> [out.js]
//   keeps every key of the current table and adds the given pairs that are not in it; the labels come from the site (emPointPanelInfo) and go through the sanitizer.
// Steps, in order: (1) the label rules in app/equipment-matrix.js (emSpecificPointLabel) run on every pair, general or not;
// (2) the label sanitizer (tools/point-label-sanitize.js); (3) consistency: one normalized name + value class + row type = one label;
// (4) hash the keys and write the table. The table holds no point names.
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.join(__dirname, '..');
const sanitize = require('./point-label-sanitize.js');
const ADD_MODE = process.argv[2] === '--add';
const pairs = JSON.parse(fs.readFileSync(process.argv[ADD_MODE ? 3 : 2], 'utf8'));
const names = ADD_MODE ? {} : JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
const OUT = process.argv[4] || path.join(ROOT, 'app/data/point-types-agreed.js');
const sb = { console: { log() {}, warn() {}, info() {}, error() {} }, window: {}, document: undefined, sget: (k, f) => f, sset: () => Promise.resolve(), DB: { get() {}, set() {}, isReady: () => true }, getUDBldgs: () => [], getProjSavingsData: () => ({ measures: [], blRates: {}, basSetpoint: {} }), showToast() {} };
vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'app/equipment-matrix.js'), 'utf8'), sb);
const specificLabel = vm.runInContext('emSpecificPointLabel', sb);
const pairHash = vm.runInContext('emPairHash', sb);
let ruleChanged = 0;
Object.keys(pairs).forEach(function (key) {
  const parts = key.split('|'), valueClass = parts[parts.length - 1], rowType = parts[0];
  const rawName = (names[key] && names[key].name) || parts.slice(1, -1).join('|');
  const sample = valueClass === 'numeric' ? '1.0' : valueClass === 'state' ? 'On' : '';
  const next = sanitize(ADD_MODE ? pairs[key] : specificLabel(rawName, rowType, pairs[key], sample), rowType);
  if (next !== pairs[key]) { ruleChanged++; pairs[key] = next; }
});
// Consistency: same row type + value class + name without digits and punctuation (the BACnet type suffix ANI, BNO and so on stays: it tells a different point) = one label (the most common one; a tie goes to the longer label).
const groups = {};
Object.keys(pairs).forEach(function (key) {
  const parts = key.split('|'), valueClass = parts.pop(), rowType = parts[0], name = parts.slice(1).join('|');
  const norm = name.replace(/[^a-z]+/g, ' ').replace(/\s+/g, ' ').trim();
  const groupKey = rowType + '|' + valueClass + '|' + norm;
  (groups[groupKey] = groups[groupKey] || []).push(key);
});
let consistencyChanged = 0, consistencyGroups = 0;
Object.keys(groups).forEach(function (groupKey) {
  const keys = groups[groupKey], count = {};
  keys.forEach(function (key) { count[pairs[key]] = (count[pairs[key]] || 0) + 1; });
  const labelList = Object.keys(count);
  if (labelList.length < 2) return;
  consistencyGroups++;
  labelList.sort(function (a, b) { return count[b] - count[a] || b.length - a.length || (a < b ? -1 : 1); });
  keys.forEach(function (key) { if (pairs[key] !== labelList[0]) { pairs[key] = labelList[0]; consistencyChanged++; } });
});
const byName = {};
Object.keys(pairs).forEach(function (key) {
  const parts = key.split('|'), nameKey = parts[0] + '|' + parts.slice(1, -1).join('|');
  (byName[nameKey] = byName[nameKey] || {})[parts[parts.length - 1]] = pairs[key];
});
const labels = [], labelIndex = {}, table = {}, seen = {};
const currentTable = ADD_MODE ? require('../app/data/point-types-agreed.js') : { labels: [], rows: {} };
// An existing key keeps its label by TEXT: the label list drops a label that stands twice, so an old index may not be the new one.
Object.keys(currentTable.rows).forEach(function (hash) { table[hash] = indexOfLabel(currentTable.labels[currentTable.rows[hash]]); });
let collisions = 0, anyKeys = 0, exactKeys = 0;
function indexOfLabel(label) { if (!(label in labelIndex)) { labelIndex[label] = labels.length; labels.push(label); } return labelIndex[label]; }
function put(plainKey, label) { const hash = pairHash(plainKey); if (hash in currentTable.rows) return; if (hash in seen && seen[hash] !== plainKey) collisions++; seen[hash] = plainKey; table[hash] = indexOfLabel(label); }
Object.keys(byName).forEach(function (nameKey) {
  const classes = byName[nameKey], distinct = Object.keys(classes).map(function (c) { return classes[c]; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
  if (distinct.length === 1 && Object.keys(classes).length > 1) { put(nameKey + '|*', distinct[0]); anyKeys++; }
  else Object.keys(classes).forEach(function (c) { put(nameKey + '|' + c, classes[c]); exactKeys++; });
});
const lines = Object.keys(table).sort().map(function (hash) { return '  ' + JSON.stringify(hash) + ': ' + table[hash]; });
const out = '/* Agreed point types (item de0d49e5): the one agreed label for each reviewed (row type, point name, value class) pair.\n   Key = base-36 53-bit hash (emPairHash in app/equipment-matrix.js) of the pair key; the table holds no point names. Value = index into labels.\n   A name whose value classes all agree has one "any value class" key. emPointPanelInfo reads this table FIRST; the word rules only type a name that is not here and then set notReviewed.\n   Built by tools/build-point-types-table.js from the label rules; never edited by hand. */\nvar EM_AGREED_POINT_TYPES = {\n labels: ' + JSON.stringify(labels) + ',\n rows: {\n' + lines.join(',\n') + '\n }\n};\nif (typeof module !== \'undefined\') module.exports = EM_AGREED_POINT_TYPES;\n';
fs.writeFileSync(OUT, out);
console.log(JSON.stringify({ pairs: Object.keys(pairs).length, ruleChanged, consistencyGroups, consistencyChanged, tableKeys: lines.length, anyKeys, exactKeys, labels: labels.length, collisions }));
