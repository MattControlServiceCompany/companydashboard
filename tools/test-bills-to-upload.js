// Unit test: projectBillsToUpload (computations/report-data.js) - the one list of the bills to upload for a project.
// Synthetic fixture only. Run: node tools/test-bills-to-upload.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = path.resolve(__dirname, '..');
const sb = { console, Set, Map, WeakMap, Date, Math, Number, String, Array, Object, JSON, RegExp, parseInt, parseFloat };
sb.window = sb;
sb.DELIVERY_COMMODITIES = new Set(['Propane']);
const ctx = vm.createContext(sb);
const ud = fs.readFileSync(path.join(REPO, 'app/utility-data.js'), 'utf8');
['_fixISO', '_parseISO', 'calcDays'].forEach((n) => {
  const i = ud.indexOf('function ' + n + '(');
  new vm.Script(ud.slice(i, ud.indexOf('\n}', i) + 2)).runInContext(ctx);
});
['lib/date-helpers.js', 'computations/normalization.js', 'computations/report-data.js'].forEach((f) =>
  new vm.Script(fs.readFileSync(path.join(REPO, f), 'utf8'), { filename: f }).runInContext(ctx),
);
// monthly bills: each starts where the last one ended (month starts on the 1st)
function monthly(fromYm, n, skip) {
  const out = [];
  let y = Number(fromYm.slice(0, 4)), m = Number(fromYm.slice(5, 7));
  for (let i = 0; i < n; i++) {
    const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
    const a = y + '-' + String(m).padStart(2, '0') + '-01', b = ny + '-' + String(nm).padStart(2, '0') + '-01';
    if (!(skip || []).includes(i)) out.push({ id: 'b' + i, start: a, end: b });
    y = ny; m = nm;
  }
  return out;
}
let buildings, excluded;
sb.getUDBldgs = () => buildings;
sb.isBaselineExcluded = (p, id) => excluded.includes(id);
const mk = (id, commodity, bills, extra) => Object.assign({ id, commodity, provider: 'Prov', account: 'A-' + id, meter: 'M-' + id, bills }, extra || {});
let fail = 0;
const eq = (name, a, b) => {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (!ok) fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' got ' + JSON.stringify(a) + ' want ' + JSON.stringify(b)));
};
const TODAY = '2026-12-30';
// nothing missing: 12 monthly bills Jan-Dec 2026 (the last ends Jan 1 2027, after today)
excluded = [];
buildings = [{ id: 'b1', name: 'School', meters: [mk('e1', 'Electric', monthly('2026-01', 12))] }];
eq('nothing missing', ctx.projectBillsToUpload('p', TODAY), []);
// one gap: bill 5 (Jun) missing
buildings = [{ id: 'b1', name: 'School', meters: [mk('e1', 'Electric', monthly('2026-01', 12, [5]))] }];
let r = ctx.projectBillsToUpload('p', TODAY);
eq('gap: one row, dates, one bill', r.map((x) => [x.kind, x.from, x.to, x.count, x.account, x.meterNumber, x.inBaseline]), [['gap', '2026-06-01', '2026-07-01', 1, 'A-e1', 'M-e1', true]]);
// two periods missing in a row: count 2 proven (31-day bills, 28..31 range: 61 days fits only 2)
buildings = [{ id: 'b1', name: 'School', meters: [mk('e1', 'Electric', monthly('2026-01', 12, [4, 5]))] }];
r = ctx.projectBillsToUpload('p', TODAY);
eq('two periods missing: one row, count 2', r.map((x) => [x.kind, x.from, x.to, x.count]), [['gap', '2026-05-01', '2026-07-01', 2]]);
// late: last bill ends Oct 1; rhythm 31 days; Dec 30 is after Oct 1 + longest period
buildings = [{ id: 'b1', name: 'School', meters: [mk('e1', 'Electric', monthly('2026-01', 9)), mk('e2', 'Electric', monthly('2026-01', 12))] }];
r = ctx.projectBillsToUpload('p', TODAY);
eq('late: one row after the last bill', r.map((x) => [x.kind, x.from]), [['late', '2026-10-01']]);
// not late yet: last bill ends Dec 1, the next period is not over
buildings = [{ id: 'b1', name: 'School', meters: [mk('e1', 'Electric', monthly('2026-01', 11))] }];
eq('not late while the next period is running', ctx.projectBillsToUpload('p', TODAY), []);
// bill date lag: bills come 20 days after the period end
const lagged = monthly('2026-01', 10).map((x, i) => Object.assign(x, { billDate: new Date(Date.parse(x.end) + 20 * 86400000).toISOString().slice(0, 10) }));
buildings = [{ id: 'b1', name: 'School', meters: [mk('e1', 'Electric', lagged)] }];
eq('lag: last period ended Nov 1, next period ended Dec 1, bill date 20 days later: late on Dec 30', ctx.projectBillsToUpload('p', '2026-12-30').map((x) => x.kind), ['late']);
eq('lag: not late on Dec 15', ctx.projectBillsToUpload('p', '2026-12-15'), []);
// delivery meter (propane): never late, never a gap
buildings = [{ id: 'b1', name: 'School', meters: [mk('p1', 'Propane', [{ id: 'd1', start: '2026-01-05', end: '2026-01-05' }, { id: 'd2', start: '2026-06-05', end: '2026-06-05' }]), mk('e1', 'Electric', monthly('2026-01', 12))] }];
eq('delivery meter: no row', ctx.projectBillsToUpload('p', TODAY), []);
// closed meter (active === false): no row
buildings = [{ id: 'b1', name: 'School', meters: [mk('e1', 'Electric', monthly('2026-01', 12, [5]), { active: false }), mk('e2', 'Electric', monthly('2026-01', 12))] }];
eq('closed meter: no row', ctx.projectBillsToUpload('p', TODAY), []);
// excluded meter (not in baseline): listed, flagged
excluded = ['e1'];
buildings = [{ id: 'b1', name: 'School', meters: [mk('e1', 'Water', monthly('2026-01', 12, [5])), mk('e2', 'Electric', monthly('2026-01', 12))] }];
eq('excluded meter: listed, not in baseline', ctx.projectBillsToUpload('p', TODAY).map((x) => [x.commodity, x.inBaseline]), [['Water', false]]);
// a project that no longer gets bills (newest bill 300 days old): no late row, gaps still show
excluded = [];
buildings = [{ id: 'b1', name: 'Old', meters: [mk('e1', 'Electric', monthly('2025-01', 12, [3])), mk('e2', 'Gas', monthly('2025-01', 8))] }];
eq('closed project: gap only, no late', ctx.projectBillsToUpload('p', TODAY).map((x) => x.kind), ['gap']);
// a meter with fewer than 3 bills has no rhythm: no late row
buildings = [{ id: 'b1', name: 'School', meters: [mk('e1', 'Electric', monthly('2026-01', 2)), mk('e2', 'Electric', monthly('2026-01', 12))] }];
eq('two bills: no rhythm, no late row', ctx.projectBillsToUpload('p', TODAY), []);
// order: buildings in project order, newest first inside a building
buildings = [
  { id: 'b1', name: 'A', meters: [mk('e1', 'Electric', monthly('2026-01', 12, [2, 8]))] },
  { id: 'b2', name: 'B', meters: [mk('e2', 'Electric', monthly('2026-01', 12, [3]))] },
];
eq('order', ctx.projectBillsToUpload('p', TODAY).map((x) => x.bldgId + ' ' + x.from), ['b1 2026-09-01', 'b1 2026-03-01', 'b2 2026-04-01']);
// ---- folder check merge: billsToUploadWithFolder (app/utility-data.js) ----
sb.fmtDate = (d) => d;
{
  const ba = fs.readFileSync(path.join(REPO, 'app/bill-analysis.js'), 'utf8');
  const i = ba.indexOf('function _acctFuzzyMatch(');
  new vm.Script(ba.slice(i, ba.indexOf('\n}', i) + 2)).runInContext(ctx);
  ['billsToUploadDates', 'billsToUploadOverlap', 'billsToUploadWithFolder'].forEach((n) => {
    const j = ud.indexOf('function ' + n + '(');
    new vm.Script(ud.slice(j, ud.indexOf('\n}', j) + 2)).runInContext(ctx);
  });
}
const gapRow = (acct, from, to) => ({ bldgId: 'b1', bldgName: 'School', utilities: ['Electric'], account: acct, kind: 'gap', from, to });
const accts = [{ account: 'A-100', bldgId: 'b1', bldgName: 'School', commodity: 'Electric', baseline: true }, { account: 'A-200', bldgId: 'b1', bldgName: 'School', commodity: 'Electric', baseline: false }];
const fb = (account, start, end, result, page) => ({ account, commodity: 'Electric', start, end, page: page === undefined ? 1 : page, result });
const fold = (files, more) => Object.assign({ checkedAt: '2026-12-30T10:00:00Z', complete: true, files }, more || {});
const show = (rows, folder) => ctx.billsToUploadWithFolder(rows, folder, accts).map((x) => [x.bldgName, x.account, x.dates, x.fileText]);
const R1 = [gapRow('A-100', '2026-06-01', '2026-07-01')];
eq('folder not checked', show(R1, null), [['School', 'A-100', '2026-06-01 to 2026-07-01', 'Folder not checked']]);
eq('file found fills the File cell', show(R1, fold({ h1: { name: 'one.pdf', bills: [fb('A-100', '2026-06-01', '2026-07-01', 'read', 3)] } })), [['School', 'A-100', '2026-06-01 to 2026-07-01', 'one.pdf, page 3']]);
eq('not in the folder', show(R1, fold({ h1: { name: 'one.pdf', bills: [fb('A-100', '2026-02-01', '2026-03-01', 'saved', 2)] } })), [['School', 'A-100', '2026-06-01 to 2026-07-01', 'Not in the folder']]);
eq('bill saved later: row of the folder gone', show([], fold({ h1: { name: 'one.pdf', bills: [fb('A-100', '2026-06-01', '2026-07-01', 'saved', 3)] } })), []);
eq('unsaved bill of a baseline account is a row of its own', show([], fold({ h1: { name: 'two.pdf', bills: [fb('A-100', '2026-08-01', '2026-09-01', 'held', 5)] } })), [['School', 'A-100', '2026-08-01 to 2026-09-01', 'two.pdf, page 5']]);
eq('unsaved bill outside the baseline: no row', show([], fold({ h1: { name: 'x.pdf', bills: [fb('ZZ-9', '2026-08-01', '2026-09-01', 'read', 1)] } })), []);
eq('unreadable file: a row with the name', show([], fold({ h1: { name: 'bad.pdf', bills: [fb('', '', '', 'failed', null)] } })), [['Not known', 'Not known', 'Could not be read', 'bad.pdf']]);
eq('unreadable page of a bill outside the baseline: no row', show([], fold({ h1: { name: 'bad.pdf', bills: [fb('ZZ-9', '', '', 'failed', 4)] } })), []);
eq('same bill in two files: one row', show([], fold({ h1: { name: 'a.pdf', bills: [fb('A-100', '2026-08-01', '2026-09-01', 'read', 1)] }, h2: { name: 'b.pdf', bills: [fb('A-100', '2026-08-01', '2026-09-01', 'read', 2)] } })).length, 1);
eq('a row of the list and the same bill in the folder: one row', show(R1, fold({ h1: { name: 'a.pdf', bills: [fb('A-100', '2026-06-01', '2026-07-01', 'read', 1)] } })).length, 1);
eq('account outside the baseline: no row of its own', ctx.billsToUploadWithFolder([], fold({ h1: { name: 'a.pdf', bills: [fb('A-200', '2026-08-01', '2026-09-01', 'read', 1)] } }), accts).length, 0);
eq('baseline excluded account is not offered', ctx.billsToUploadWithFolder([], fold({ h1: { name: 'a.pdf', bills: [fb('A-100', '2026-08-01', '2026-09-01', 'read', 1)] } }), []).length, 0);
eq('not complete: not found yet', show(R1, fold({}, { complete: false })), [['School', 'A-100', '2026-06-01 to 2026-07-01', 'Not found yet']]);
eq('blank page of a file with the same bill: says so', show(R1, fold({ h1: { name: 'scan.pdf', pages: 4, blank: [3], bills: [fb('A-100', '2026-06-01', '2026-07-01', 'saved', 2)] } })), [['School', 'A-100', '2026-06-01 to 2026-07-01', 'scan.pdf, page 3 of 4 has no readable text']]);
eq('blank page of a file with a sibling account of the building: says so', show(R1, fold({ h1: { name: 'scan.pdf', pages: 4, blank: [3], bills: [fb('A-200', '2026-06-01', '2026-07-01', 'saved', 2)] } })), [['School', 'A-100', '2026-06-01 to 2026-07-01', 'scan.pdf, page 3 of 4 has no readable text']]);
eq('two meters on one account: the file has only the other meter', show(R1, fold({ h1: { name: 'scan.pdf', bills: [fb('A-100', '2026-06-01', '2026-07-01', 'saved', 3)] } })), [['School', 'A-100', '2026-06-01 to 2026-07-01', 'scan.pdf has only the other meter of this account']]);
eq('a saved bill of another account: Not in the folder', show(R1, fold({ h1: { name: 'scan.pdf', bills: [fb('ZZ-9', '2026-06-01', '2026-07-01', 'saved', 3)] } })), [['School', 'A-100', '2026-06-01 to 2026-07-01', 'Not in the folder']]);
eq('blank page of a file with another account: not used', show(R1, fold({ h1: { name: 'scan.pdf', pages: 4, blank: [3], bills: [fb('ZZ-9', '2026-06-01', '2026-07-01', 'saved', 2)] } })), [['School', 'A-100', '2026-06-01 to 2026-07-01', 'Not in the folder']]);
eq('found flag', ctx.billsToUploadWithFolder(R1, fold({ h1: { name: 'one.pdf', bills: [fb('A-100', '2026-06-01', '2026-07-01', 'read', 3)] } }), accts).map((x) => x.found), [true]);
process.exit(fail ? 1 : 0);
