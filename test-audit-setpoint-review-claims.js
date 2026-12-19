// Setpoint Programming Review makes no "Not Scheduled"/"no setpoint programmed" claim for data
// that is merely absent. SYNTHETIC data only. Run: node test-audit-setpoint-review-claims.js
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const src = fs.readFileSync(__dirname + '/app/report-engine.js', 'utf8');
const start = src.indexOf('function rptPageASHRAE36SetpointReview(');
let i = src.indexOf('{', start), depth = 0, end = i;
for (; end < src.length; end++) { if (src[end] === '{') depth++; else if (src[end] === '}' && --depth === 0) break; }
const ctx = {
  console,
  rptBuildingDisplayName: (n) => n,
  rptBuildingNameSort: (a, b) => a.localeCompare(b),
  rptPage: (n, t, body) => body,
  _rptPaginateTokens: () => [],
};
vm.createContext(ctx);
// Capture the table body by stubbing the paginator-facing helpers is fragile; instead run and
// collect all strings that reach rptPage / the paginator via a recording stub.
let seen = '';
ctx.rptPage = (n, t, body) => { seen += body; return body; };

Object.assign(ctx, {
  _a36DisplayName: (b) => b.name, _rptMeasureTableTokens: () => null, _rptMeasureHtmlH: () => null,
  _rptContentBudget: () => 1000, RPT_SECTION_HEAD_PX: 14,
  _rptPaginateWithTail: (tokens) => { tokens.forEach((t) => { seen += t.html; }); return [tokens]; },
  _injectPageNumbers: (x) => x,
  // helpers the review shares with the Detailed report (names list, HTML escape)
  _a36DetJoin: (list) => (list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1]),
  _escHtml: (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
});
// The word for the sites (library / building) is the one owner _a36BuildingNouns, read from the source with its capital form.
const nounStart = src.indexOf('function _a36BuildingNouns(');
const nounEnd = src.indexOf('// The equipment types of the whole report', nounStart);
if (nounStart < 0 || nounEnd < 0) throw new Error('_a36BuildingNouns not found');
vm.runInContext(src.slice(nounStart, nounEnd), ctx);
// The building rows come from the shared helpers above the page function (_a36SetpointBuildingRows).
const helpers = src.indexOf("function _a36SetpointKindsText(");  // first of the helpers the page uses (kinds text, rooms-left-out text, unoccupied basis)
if (helpers < 0 || helpers > start) throw new Error("setpoint helpers not found");
vm.runInContext(src.slice(helpers, end + 1), ctx);
// spDiff of each zone comes from the real owner (emSetpointsDifferFromStandard), as collectASHRAE36Data gives it to the page.
const em = fs.readFileSync(__dirname + '/app/equipment-matrix.js', 'utf8');
const diffStart = em.indexOf('var EM_SP_STANDARD_TOLERANCE_F');
const diffEnd = em.indexOf('/* ── emLoadSpOverrides', diffStart);
if (diffStart < 0 || diffEnd < 0) throw new Error('emSetpointsDifferFromStandard not found');
vm.runInContext(em.slice(diffStart, diffEnd), ctx);
const STANDARD = { occHeat: 70, occCool: 74, unoccHeat: null, unoccCool: null }; // the printed standard (EM_SP_DEFAULTS 70 / 74)
const res = (st, a) => ({ checkKey: st, actualValue: a, gl36Default: 70, status: a === null ? 'NOT_SCHEDULED' : 'PASS', intentionalFlag: false });
const sp = (h, c) => ({
  hasAnyData: h !== null || c !== null, hasAnyNotScheduled: h === null || c === null,
  results: [res('occHeat', h), res('occCool', c), res('unoccHeat', null), res('unoccCool', null), res('deadband', null), res('co2', null)],
});
const zone = (spCompliance) => ({ category: 'vav', spCompliance, spDiff: ctx.emSetpointsDifferFromStandard(spCompliance, STANDARD) });
const d = {
  project: { name: 'Synthetic' }, rawDate: '2026-01-01',
  buildings: [
    { name: 'Has Data', equipResults: [zone(sp(70, 74)), zone(sp(null, null))] },
    { name: 'No Data', equipResults: [zone(sp(null, null))] },
    // every zone with data is a mechanical room: no zone is judged, so the page must not say "All 0 zones match"
    { name: 'Plant Only', equipResults: [zone(Object.assign(sp(70, 74), { zoneType: 'mechanical' }))] },
  ],
};
try { ctx.rptPageASHRAE36SetpointReview(1, d); } catch (e) { console.log('threw', e.message); }
assert(!/Not Scheduled|no setpoint programmed/i.test(seen), 'no absent-data claim');
assert(/Has Data/.test(seen) && /The zone matches the standard defaults/.test(seen) && !/All 2 zones/.test(seen), 'data building listed, zone count excludes no-data zone (one zone: "The zone matches")');
// The left-out note names the building (Matt, 2026-11-11: say which buildings are left out and why); it is never a table row.
assert(!/<td[^>]*>(?:(?!<\/td>)[\s\S])*No Data/.test(seen), 'no-data building not listed as a row');
assert(!/No Data/.test(seen.replace(/<[^>]+>/g, '')), 'the report prints no note about a building left out and no row for it (Matt 2026-12-10: the report never tells the reader that units were left out)');
// A library with no zone judged is never "All 0 zones match the standard defaults" (Matt 2026-12-07 defect): it says no zone was judged and names the rooms left out.
const plain = seen.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
assert(/Plant Only/.test(plain), 'the library with only a mechanical room is listed');
assert(!/All 0 zones? match/.test(plain), 'no "All 0 zones match" sentence');
assert(/Plant Only[\s\S]*Current setpoints/.test(plain), 'a no-zone-judged row prints its current setpoints');
assert(!/The count and the averages leave out/.test(plain), 'no sentence names the rooms left out (Matt 2026-12-10)');
assert(/1 with no zones judged against the standard defaults/.test(plain), 'the total names the library with no zone judged');
console.log('OK');
