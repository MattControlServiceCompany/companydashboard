/**
 * test-ems-load-no-rewrite.js (backlog 191c5db9)
 *
 * Rule (Matt 2026-12-06): stored data changes only when the user changes it. Opening the EMS Leads view
 * (energy-department.html emsBoot) must write nothing: no date rewrite, no "not connected" state clearing.
 *   L1  page-load migration step: no save, leads deep-equal before (old dates "3/5/2027", state "Not Connected")
 *   L2  stats / follow-ups / table (with each date sort) / cards for the old-format leads equal the output for the
 *       same leads with ISO dates
 *   L3  CSV import stores ISO dates (the import is the user action that normalizes)
 * Real page source in a vm sandbox. Synthetic data only. Usage: node tools/test-ems-load-no-rewrite.js
 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');

const root = process.env.APP_ROOT || path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'energy-department.html'), 'utf8').replace(/\r\n/g, '\n');
const clone = (o) => JSON.parse(JSON.stringify(o));
let fails = 0;
let passes = 0;
function check(name, ok, detail) {
  if (ok) passes++;
  else fails++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (!ok && detail ? ' -- ' + detail : ''));
}
function slice(a, b) {
  const i = src.indexOf(a);
  const j = src.indexOf(b, i);
  if (i < 0 || j < 0) throw new Error('marker not found: ' + (i < 0 ? a : b));
  return src.slice(i, j);
}

function sandbox() {
  const dom = {};
  const el = (id) => (dom[id] = dom[id] || { id, value: '', innerHTML: '', textContent: '', style: {}, dataset: {} });
  const sb = {
    document: { getElementById: el, querySelectorAll: () => [], querySelector: () => null },
    console: { log() {}, warn() {}, error() {} },
  };
  sb.window = sb;
  sb.__dom = dom;
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(root, 'lib/date-helpers.js'), 'utf8'), sb);
  vm.runInContext(
    `var emsLeads = [], __saves = 0, emsSortCol = null, emsSortAsc = true, emsStageFilter = '', emsPriFilter = '',
     emsCsvHeaders = [], emsCsvRows = [], __modal = null;
     function emsSave() { __saves++; } function emsRenderAll() {} function showToast() {} function emsCloseImport() {}
     function emsBldgId() { return 'b' + Math.random(); } function emsGenId() { return 'id' + Math.random(); }
     function _escHtml(s) { return String(s == null ? '' : s); }
     var EMS_STAGE_CLS = {}; var EMS_STAGES = ['Prospect','Qualifying','Proposal','Won','Lost'];
     function emsShowMigrationModal(c) { __modal = c; }`,
    sb,
  );
  vm.runInContext(slice('const SA_PATTERNS', '              function emsScanMigration'), sb);
  // migration step: old name emsMigrateLeads, new name emsOfferKeyMigration
  const migStart = src.includes('function emsMigrateLeads') ? 'function emsMigrateLeads' : 'function emsOfferKeyMigration';
  vm.runInContext(slice('function emsScanMigration', 'function emsShowMigrationModal'), sb);
  sb.__migName = migStart.replace('function ', '');
  vm.runInContext(slice('function emsFmtNum', 'function emsParseRawDate'), sb);
  vm.runInContext(slice('function emsParseRawDate', 'function emsRenderAll'), sb);
  vm.runInContext(slice('function emsRenderStats', 'function emsCardHTML'), sb);
  vm.runInContext(slice('function emsCardHTML', 'window.emsDragStart'), sb);
  vm.runInContext(slice('window.emsRenderTable', 'window.emsSortTable'), sb);
  vm.runInContext(slice('function emsRenderFollowups', 'function emsRenderAnalytics') , sb);
  vm.runInContext(slice('function emsBldgStateShown', '\n'.repeat(1) + '              function', ) || '', sb);
  return sb;
}

function fmtMDY(d) {
  return d.getMonth() + 1 + '/' + d.getDate() + '/' + d.getFullYear();
}
const soon = new Date(Date.now() + 2 * 86400000);
const past = new Date(Date.now() - 20 * 86400000);
function leads() {
  return [
    { id: 'A', company: 'Alpha Example', stage: 'Prospect', priority: 'High', renewalDate: '3/5/2027', nextActionDate: fmtMDY(past), lastContact: '1/15/2020',
      buildings: [{ id: 'b1', name: 'Main', city: 'Town', state: 'Not Connected' }] },
    { id: 'B', company: 'Beta Example', stage: 'Qualifying', priority: 'Medium', renewalDate: '12/31/2026', nextActionDate: fmtMDY(soon), lastContact: '2026-11-02',
      buildings: [{ id: 'b2', name: 'Main', city: 'City', state: 'not connected yet' }] },
    { id: 'C', company: 'Gamma Example', stage: 'Proposal', priority: 'Low', renewalDate: '2026-02-01', nextActionDate: '2/10/2031', lastContact: '10/9/2025', buildings: [{ id: 'b3', state: 'KS' }] },
  ];
}

// L1
{
  const sb = sandbox();
  const before = leads();
  sb.emsLeads = clone(before);
  vm.runInContext(`emsLeads = ${JSON.stringify(before)}; __saves = 0; ${sb.__migName}();`, sb);
  const after = clone(sb.emsLeads);
  let eq = true;
  try { assert.deepStrictEqual(after, before); } catch (e) { eq = false; }
  check('L1 page-load step writes nothing (emsSave count 0)', vm.runInContext('__saves', sb) === 0, 'saves ' + vm.runInContext('__saves', sb));
  check('L1 leads deep-equal before (dates "3/5/2027" and "Not Connected" kept)', eq, JSON.stringify(after[0]) + ' / ' + after[0].buildings[0].state);
}

// L2
function renderAll(sb, list) {
  vm.runInContext(`emsLeads = ${JSON.stringify(list)}; emsSortCol = null; emsSortAsc = true;`, sb);
  const out = {};
  vm.runInContext('emsRenderStats()', sb);
  out.stats = sb.__dom['emsStatsRow'].innerHTML;
  vm.runInContext('emsRenderFollowups()', sb);
  out.follow = sb.__dom['emsFollowupStats'].innerHTML + (sb.__dom['emsFollowupList'] || {}).innerHTML;
  out.cards = list.map((l) => vm.runInContext(`emsCardHTML(emsLeads.find(function(x){return x.id==='${l.id}'}))`, sb)).join('|');
  ['renewalDate', 'nextActionDate', 'lastContact'].forEach((col) => {
    [true, false].forEach((asc) => {
      vm.runInContext(`emsSortCol = '${col}'; emsSortAsc = ${asc}; emsRenderTable();`, sb);
      out['table_' + col + asc] = JSON.stringify(Object.values(sb.__dom).map((d) => d.innerHTML).filter(Boolean).slice(-1));
      out['rows_' + col + asc] = (sb.__dom['emsTableBody'] || {}).innerHTML || '';
    });
  });
  return out;
}
{
  const sb = sandbox();
  const old = leads();
  const iso = leads().map((l) => {
    ['renewalDate', 'nextActionDate', 'lastContact'].forEach((f) => (l[f] = vm.runInContext(`emsToISODate(${JSON.stringify(l[f])})`, sb)));
    l.buildings.forEach((b) => { if (/not connect/i.test(b.state)) b.state = ''; });
    return l;
  });
  const a = renderAll(sandbox(), old);
  const b = renderAll(sandbox(), iso);
  const sbR = sandbox();
  const keys = Object.keys(a);
  const bad = keys.filter((k) => a[k] !== b[k]);
  check('L2 stats / follow-ups / cards: old-format leads render same as ISO leads', !bad.some((k) => !k.startsWith('table_') && !k.startsWith('rows_')), bad.join(','));
  const rowsBad = bad.filter((k) => k.startsWith('rows_') || k.startsWith('table_'));
  check('L2 table list + each date sort (asc/desc) same as ISO leads', rowsBad.length === 0, rowsBad.join(','));
  check('L2 table rows were captured (test is not vacuous)', /Alpha Example/.test(a['rows_renewalDatetrue'] || a['table_renewalDatetrue'] || ''), 'no rows');
  void sbR;
}

// L3
{
  const sb = sandbox();
  vm.runInContext(slice('window.emsRunImport = function', 'function emsUpdateDupPreview'), sb);
  const doc = sb.document;
  const headers = ['Company', 'Next Action Date', 'Renewal', 'Last Contact'];
  sb.emsCsvHeaders = headers;
  sb.emsCsvRows = [['Delta Example', '3/5/2027', 'sometime in spring', '2026-10-02']];
  ['company', 'nextActionDate', 'renewalDate', 'lastContact'].forEach((f, i) => (sb.__dom['emap-' + i] = { value: f }));
  vm.runInContext('emsLeads = []; __saves = 0; emsRunImport();', sb);
  const l = clone(sb.emsLeads[0] || {});
  check('L3 import stores "3/5/2027" as ISO 2027-03-05', l.nextActionDate === '2027-03-05', JSON.stringify(l.nextActionDate));
  check('L3 import keeps unparseable text and ISO as is', l.renewalDate === 'sometime in spring' && l.lastContact === '2026-10-02', l.renewalDate + ' / ' + l.lastContact);
  void doc;
}
console.log('\n' + passes + ' passed, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
