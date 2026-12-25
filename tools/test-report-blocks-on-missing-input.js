// tools/test-report-blocks-on-missing-input.js - no report of any type is built while a bill or a month of weather
// is missing (Matt 2026-11-03, 2026-12-18). Weather is tested directly: the reporting months' CDD (kW baseline) and the baseline months' HDD and CDD. The reason is an internal message in the Generate Report dialog.
// Run: node tools/test-report-blocks-on-missing-input.js   SYNTHETIC stubs only.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
let passed = 0,
  failed = 0;
function assert(c, m) {
  if (c) { passed++; console.log('  ok   ' + m); } else { failed++; console.log('  FAIL ' + m); }
}
function sandbox(state) {
  const els = { rptV2BlockedMsg: { style: { display: 'none' }, textContent: '' }, rptPreviewPages: { innerHTML: '' } };
  const sb = {
    console, state, els, window: { addEventListener() {} }, collected: 0, toasts: [],
    document: { getElementById: (id) => els[id] || null },
    showToast: (t) => sb.toasts.push(t),
    getReportCoverage: () => state.cov,
    getUDBldgs: () => [{ id: 'b', name: 'Synth Hall', meters: [state.meter] }].concat(state.otherBuildings || []),
    getWeatherForBuilding: () => ({ byYm: state.wx }),
    _rptMeterEligible: () => '',
    _presentedApplied: () => [],
    billMonth: (b) => b.ym,
    weatherWaitingLabel: (y) => y.map((x) => ({ '2026-08': 'Aug 2026', '2026-09': 'Sep 2026' }[x] || x)).join(', '),
    _rptV2ReadConfig: () => ({ projId: 1, reportType: state.type || 'quarterly', buildingIds: state.buildingIds || ['b'], meterIds: [], sections: state.sections || ['x'] }),
    projects: [Object.assign({ id: 1 }, state.project)],
    projectEmissionsState: () => state.emissionsState,
    EMISSIONS_STATE_UNKNOWN: 'The state of the buildings is not known.',
    _rptSelectedPeriod: () => ({ quarter: 3, year: 2026 }),
    collectReportData: () => { sb.collected++; return null; },
  };
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(REPO, 'lib/date-helpers.js'), 'utf8'), sb);
  vm.runInContext(fs.readFileSync(path.join(REPO, 'computations/csc.js'), 'utf8'), sb);
  vm.runInContext(fs.readFileSync(path.join(REPO, 'computations/report-data.js'), 'utf8'), sb);
  vm.runInContext('getReportCoverage = function () { return state.cov; }', sb); // the stub replaces the real coverage rule
  vm.runInContext('reportRequestRange = function () { return state.type ? null : { startYm: "2026-07", endYm: "2026-09" }; }', sb); // no fixed period for the other types
  vm.runInContext(fs.readFileSync(path.join(REPO, 'app/report-preview.js'), 'utf8'), sb);
  return sb;
}
const BL = ['2025-07', '2025-08', '2025-09'];
const RP = ['2026-07', '2026-08', '2026-09'];
const meter = { id: 'm', commodity: 'Electric', baseline: { months: BL }, bills: RP.map((ym) => ({ ym })) };
function wxOf(skip) {
  const o = {};
  BL.concat(RP).forEach((ym) => (o[ym] = { hdd: 10, cdd: 20 }));
  Object.keys(skip || {}).forEach((ym) => (o[ym] = skip[ym]));
  return o;
}
const complete = { hasData: true, complete: true, missing: [], yms: ['2026-07', '2026-08', '2026-09'] };

console.log('--- missing weather month: no report, internal message names the month ---');
let sb = sandbox({ cov: complete, meter, wx: wxOf({ '2026-09': { hdd: 5, cdd: null } }) });
vm.runInContext('_rptGeneratePreviewNow({}, { added: [], errors: [] })', sb);
assert(sb.collected === 0, 'collectReportData not called, so no report is built');
assert(sb.els.rptV2BlockedMsg.style.display === '' && /Report not generated/.test(sb.els.rptV2BlockedMsg.textContent), 'message shown inline in the dialog');
assert(/Weather data missing: Sep 2026/.test(sb.els.rptV2BlockedMsg.textContent), 'message names Sep 2026: ' + sb.els.rptV2BlockedMsg.textContent);

console.log('--- a shared savings report needs the contract years and the escalation ---');
const terms = { contractType: 'sharedSavings', start: '2025-12-17', end: '2028-12-17', escalation: 3.5 };
[
  ['years from the contract dates', terms, ''],
  ['stored years, no dates', { contractType: 'sharedSavings', contractYears: 4, escalation: 0 }, ''],
  ['no escalation', Object.assign({}, terms, { escalation: null }), 'Enter the utility escalation in'],
  ['no years and no escalation', { contractType: 'sharedSavings', start: '2025-12-17' }, 'Enter the contract years and the utility escalation in'],
  ['a fixed project needs none of them', { contractType: 'fixedProject' }, ''],
].forEach(([name, project, message]) => {
  const run = sandbox({ cov: complete, meter, wx: wxOf(), project });
  vm.runInContext('_rptGeneratePreviewNow({}, { added: [], errors: [] })', run);
  const text = run.els.rptV2BlockedMsg.textContent;
  assert(message ? run.collected === 0 && text.includes(message) : run.collected === 1, name + ': ' + (message || 'the report is made') + ' (' + text + ')');
});
const termsOf = (project) => vm.runInContext('getContractTerms(' + JSON.stringify(project) + ')', sb);
assert(termsOf(terms).years === 3 && termsOf(terms).escalation === 3.5, 'three years from the contract dates');
assert(termsOf(Object.assign({ contractYears: 5 }, terms)).years === 5, 'the number in Project Settings is used first');

console.log('--- two buildings of the report with one name ---');
[[['b', 7], 0], [['b'], 1]].forEach(([buildingIds, built]) => {
  const run = sandbox({ cov: complete, meter, wx: wxOf(), buildingIds, otherBuildings: [{ id: 7, name: 'Synth Hall', meters: [] }] });
  vm.runInContext('_rptGeneratePreviewNow({}, { added: [], errors: [] })', run);
  assert(run.collected === built && /Two buildings have the name "Synth Hall"/.test(run.els.rptV2BlockedMsg.textContent) === !built, buildingIds.length + ' selected: ' + (built ? 'the report is made' : 'no report, the message names the building'));
});

console.log('--- emission figures need the state of the buildings ---');
[['environmentalImpact', '', 0], ['boardSummary', '', 0], ['environmentalImpact', 'KS', 1], ['x', '', 1]].forEach(([section, emissionsState, built]) => {
  sb = sandbox({ cov: complete, meter, wx: wxOf(), sections: [section], emissionsState });
  vm.runInContext('_rptGeneratePreviewNow({}, { added: [], errors: [] })', sb);
  assert(sb.collected === built && /state of the buildings is not known/.test(sb.els.rptV2BlockedMsg.textContent) === !built, 'section ' + section + ', state "' + emissionsState + '": ' + (built ? 'the report is built' : 'no report, the dialog says why'));
});

console.log('--- missing baseline month HDD: no report, message names the baseline month ---');
sb = sandbox({ cov: complete, meter, wx: wxOf({ '2025-08': { hdd: null, cdd: 3 } }) });
vm.runInContext('_rptGeneratePreviewNow({}, { added: [], errors: [] })', sb);
assert(sb.collected === 0, 'collectReportData not called');
assert(/Baseline weather data missing: 2025-08/.test(sb.els.rptV2BlockedMsg.textContent), 'message names the baseline month: ' + sb.els.rptV2BlockedMsg.textContent);

console.log('--- reporting month with HDD missing but CDD present: report is built (contract needs only CDD there) ---');
sb = sandbox({ cov: complete, meter, wx: wxOf({ '2026-09': { hdd: null, cdd: 4 } }) });
vm.runInContext('_rptGeneratePreviewNow({}, { added: [], errors: [] })', sb);
assert(sb.collected === 1, 'collectReportData called');

console.log('--- missing bill: no report, message names the bill ---');
sb = sandbox({ cov: { hasData: true, complete: false, missing: [{ commodity: 'Gas', building: 'High School', ym: '2026-09' }], yms: ['2026-07', '2026-08', '2026-09'] }, meter, wx: wxOf() });
vm.runInContext('_rptGeneratePreviewNow({}, { added: [], errors: [] })', sb);
assert(sb.collected === 0, 'collectReportData not called');
assert(/Bills missing: Gas High School 2026-09/.test(sb.els.rptV2BlockedMsg.textContent), 'message names the bill: ' + sb.els.rptV2BlockedMsg.textContent);

console.log('--- cumulative, current and custom: the same gate, and the message names the last complete month ---');
const gapInSeptember = { hasData: true, complete: false, missing: [{ commodity: 'Gas', building: 'Test Building 1', ym: '2026-09' }], yms: ['2026-07', '2026-08', '2026-09'] };
['cumulative', 'current', 'custom'].forEach((type) => {
  sb = sandbox({ type, cov: gapInSeptember, meter, wx: wxOf() });
  vm.runInContext('_rptGeneratePreviewNow({}, { added: [], errors: [] })', sb);
  assert(sb.collected === 0, type + ': not built while a bill is missing');
  assert(/Bills missing: Gas Test Building 1 2026-09\..*Custom Date Range and end in Aug 2026\./.test(sb.els.rptV2BlockedMsg.textContent), type + ': ' + sb.els.rptV2BlockedMsg.textContent);
  sb = sandbox({ type, cov: complete, meter, wx: wxOf() });
  vm.runInContext('_rptGeneratePreviewNow({}, { added: [], errors: [] })', sb);
  assert(sb.collected === 1, type + ': built when every bill is there');
});
sb = sandbox({ type: 'cumulative', cov: Object.assign({}, gapInSeptember, { missing: [{ commodity: 'Gas', building: 'Test Building 1', ym: '2026-07' }] }), meter, wx: wxOf() });
vm.runInContext('_rptGeneratePreviewNow({}, { added: [], errors: [] })', sb);
assert(sb.collected === 0 && !/Custom Date Range/.test(sb.els.rptV2BlockedMsg.textContent), 'the first month is open: no shorter period is offered');

console.log('--- annual: the year the user picked decides the months; the running year ends at the last month with bills ---');
const thisYear = new Date().getFullYear();
sb = sandbox({ cov: complete, meter, wx: wxOf() });
const periodOf = (year) => JSON.stringify(vm.runInContext('_rptSelectedPeriod({ reportType: "annual", year: ' + year + ' })', sb));
assert(periodOf(thisYear - 1) === JSON.stringify({ year: thisYear - 1, startYm: thisYear - 1 + '-01', endYm: thisYear - 1 + '-12' }), 'last year = January to December: ' + periodOf(thisYear - 1));
assert(periodOf(thisYear) === JSON.stringify({ year: thisYear, startYm: thisYear + '-01', endYm: '' }), 'this year = from January, no last month: ' + periodOf(thisYear));

console.log('--- a period with no bill after the baseline: no report ---');
sb = sandbox({ cov: { hasData: false, complete: false, missing: [], yms: [] }, meter, wx: wxOf() });
vm.runInContext('_rptGeneratePreviewNow({}, { added: [], errors: [] })', sb);
assert(sb.collected === 0 && /No bill after the baseline in this period\./.test(sb.els.rptV2BlockedMsg.textContent), 'message: ' + sb.els.rptV2BlockedMsg.textContent);

console.log('--- Refresh Report: the same check, the report on screen stays ---');
sb = sandbox({ cov: gapInSeptember, meter, wx: wxOf() });
vm.runInContext('_reportConfig = _rptV2ReadConfig(); refreshReportPreview()', sb);
assert(sb.collected === 0 && /^Report not refreshed\. Bills missing: Gas Test Building 1 2026-09\./.test(sb.toasts[0] || ''), 'message: ' + sb.toasts[0]);

console.log('--- an error in the report data: no report, a message, the report on screen stays ---');
['_rptGeneratePreviewNow({}, { added: [], errors: [] })', '_reportConfig = _rptV2ReadConfig(); refreshReportPreview()'].forEach((action) => {
  sb = sandbox({ cov: complete, meter, wx: wxOf() });
  sb.console = { error() {}, log() {}, warn() {} };
  sb.collectReportData = () => { throw new Error('made-up error'); };
  vm.runInContext(action, sb);
  assert(sb.toasts.join() === 'Report not made. An error in the report data: made-up error' && sb.els.rptPreviewPages.innerHTML === '', 'one message: ' + sb.toasts.join());
});

console.log('--- complete data: report is built, no message ---');
sb = sandbox({ cov: complete, meter, wx: wxOf() });
vm.runInContext('_rptGeneratePreviewNow({}, { added: [], errors: [] })', sb);
assert(sb.collected === 1, 'collectReportData called');
assert(sb.els.rptV2BlockedMsg.style.display === 'none' && sb.els.rptV2BlockedMsg.textContent === '', 'no message');

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
