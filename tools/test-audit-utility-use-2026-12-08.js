// tools/test-audit-utility-use-2026-12-08.js - backlog 91336843: the Utility Use section of the Audit Report reads the bills of the CUSTOMER blob
// (en_utility_<customerId>, listed in en_customers), not a key of the project id. SYNTHETIC data, no browser: the real owners run in a Node vm.
// Run: node tools/test-audit-utility-use-2026-12-08.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

const PID = 9100;
const CID = 'cust_synth1';
function bills(kwhBase) {
  const out = [];
  for (const y of [2024, 2025]) for (let m = 1; m <= 12; m++) {
    const mm = String(m).padStart(2, '0');
    const last = new Date(y, m, 0).getDate();
    out.push({ id: 'b' + y + mm, start: y + '-' + mm + '-01', end: y + '-' + mm + '-' + last, days: last, kwh: kwhBase + m, totalCost: 1000 + m });
  }
  return out;
}
const bldg = (id, name, base) => ({ id, name, sqft: 20000, meters: [{ id: 'm' + id, name: 'Electric', commodity: 'Electric', billUnit: 'kWh', inclusive: true, bills: bills(base) }] });
const STORE = {
  en_projects: [{ id: PID, name: 'Synthetic Libraries', customerId: CID, scope: { buildingIds: ['b1', 'b2'] } }],
  en_customers: [{ id: CID, name: 'Synthetic' }],
  ['en_utility_' + CID]: { buildings: [bldg('b1', 'Alpha Library', 10000), bldg('b2', 'Beta Library', 20000), bldg('b3', 'Other Building', 5000)] },
};
function makeSandbox(store) {
  const sb = {
    console, TextEncoder, TextDecoder, URL, Blob, structuredClone, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0,
    document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, classList: { add() {} } }) },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, navigator: { userAgent: 'node' },
    sget: (k, d) => (store[k] === undefined ? d : JSON.parse(JSON.stringify(store[k]))), sset() { return Promise.resolve(); },
    DB: { isReady: () => true, get: (k, d) => (store[k] === undefined ? d : store[k]), set() {}, remove() {}, on() {}, onChange() {} },
  };
  sb.window = sb; sb.self = sb; sb.addEventListener = () => {};
  vm.createContext(sb);
  ['lib/date-helpers.js', 'lib/formatting.js', 'lib/unit-conversion.js', 'lib/bill-row.js', 'computations/physics.js', 'computations/rates.js', 'computations/savings.js', 'computations/eui.js', 'computations/bill-flags.js', 'computations/bill-layout.js', 'computations/regression.js', 'computations/normalization.js', 'computations/hvac-enduse.js', 'app/utility-data.js', 'app/equipment-matrix.js', 'app/report-engine.js'].forEach((f) => {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sb, { filename: f });
  });
  vm.runInContext('projects = sget("en_projects", []); utilityData = {}; sget("en_customers", []).forEach(function (c) { var d = sget("en_utility_" + c.id, null); if (d) utilityData[c.id] = d; });', sb);
  return sb;
}
const probe = '(function () { var d = { project: { id: ' + PID + ', name: "x" }, buildings: [{ name: "Alpha Library" }, { name: "Beta Library" }] }; var ua = _a36UtilityAcrossData(d); return ua ? { year: ua.year, n: ua.rows.length } : null; })()';

// 1. with the customer blob loaded, the section has its data: both library buildings, last complete year 2025; the building outside the project scope is not read
const withData = vm.runInContext(probe, makeSandbox(STORE));
ok(withData && withData.n === 2 && withData.year === 2025, 'customer blob loaded: Utility Use data for 2 libraries, year 2025 ' + JSON.stringify(withData));
// 2. the bills are NOT found under a project-id key: a data set that holds only keys with the project id (a test seed) prints no Utility Use section
const idOnly = {};
Object.keys(STORE).forEach((k) => { if (k.indexOf(String(PID)) >= 0) idOnly[k] = STORE[k]; });
idOnly.en_projects = STORE.en_projects;
const without = vm.runInContext(probe, makeSandbox(idOnly));
ok(without === null, 'seed without en_customers and the customer key: the section is absent (this is what the 2026-12-08 verification render did)');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
