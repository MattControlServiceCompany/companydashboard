/**
 * test-approved-changes-import.js
 *
 * Import of an approved changes file (Documents > Approved Changes):
 *  1. A CSV cell stays the text of the file. The spreadsheet library made day numbers of equipment "1-05" and of the change "1/2".
 *  2. A CSV in UTF-8 and a CSV in the Windows character set give the same letters.
 *  3. A date cell of a spreadsheet and a date text give the same date; a text that is not a date stays as it is; a 0 stays a 0.
 * The real functions of the app run here with a stub of the spreadsheet library. SYNTHETIC data only.
 * Usage: node tools/test-approved-changes-import.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { fnSource } = require('./bill-flags-sandbox.js');
const ROOT = path.join(__dirname, '..');
let failed = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)));
}

let sheetRows = [];
const shown = [];
const loaded = [];
const context = {
  console,
  TextDecoder,
  showToast: (message) => shown.push({ message }),
  chLoadLib: async (name) => loaded.push(name),
  XLSX: { read: () => ({ SheetNames: ['One'], Sheets: { One: {} } }), utils: { sheet_to_json: () => sheetRows } },
  _acShowImportPreview: (projId, parsed, approvedBy, fileName) => shown.push({ projId, parsed, approvedBy, fileName }),
};
vm.createContext(context);
for (const file of ['lib/date-helpers.js', 'lib/csv-parser.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), context);
const FILE = 'app/csv-import.js';
vm.runInContext(fs.readFileSync(path.join(ROOT, 'lib/formatting.js'), 'utf8'), context);
vm.runInContext(fs.readFileSync(path.join(ROOT, FILE), 'utf8').match(/const _AC_STATUSES = .*;/)[0], context);
const names = ['_acStatusOf', '_acStatusColor', '_renderDocsApproved', 'parseFlexDate', '_flexDateText', '_acReadTable', '_acCompletedDate', '_acProcessImport'];
vm.runInContext(names.map((name) => (name === '_acReadTable' ? 'async ' : '') + fnSource(FILE, name).replace(/^async /, '')).join('\n'), context);

async function importFile(bytes, fileName) {
  shown.length = 0;
  loaded.length = 0;
  context._acProcessImport(900201, await context._acReadTable(bytes, fileName), fileName);
  return shown[0];
}

(async () => {
  const csv = [
    'Building,Equipment,Proposed Change,Existing State,Status,Completed Date',
    'Synth Hall,1-05,1/2,0,Ok,3/4/2026',
    'Synth Hall,00123,Lower to 55°F,5 in,,2026-05-06',
    '"Synth ""B"", Annex",VAV-3,Reset,100,No,11/1/2026 1:45 PM',
    'Synth Hall,AHU 1,Lockout,None,Ok,2/30/2026',
    'Synth Hall,AHU 2,Lockout,None,OK,after the season',
    'Synth Hall,AHU 3,Lockout,None,Approved with a note,',
  ].join('\r\n');
  const wanted = [
    ['Synth Hall', '1-05', '1/2', '0', 'Ok', '2026-03-04'],
    ['Synth Hall', '00123', 'Lower to 55°F', '5 in', 'Pending', '2026-05-06'],
    ['Synth "B", Annex', 'VAV-3', 'Reset', '100', 'No', '2026-11-01'],
    ['Synth Hall', 'AHU 1', 'Lockout', 'None', 'Ok', '2/30/2026'],
    ['Synth Hall', 'AHU 2', 'Lockout', 'None', 'Ok', 'after the season'],
    ['Synth Hall', 'AHU 3', 'Lockout', 'None', 'Approved with a note', ''],
  ];
  const cells = (result) => result.parsed.map((r) => [r.building, r.equipment, r.proposedChange, r.existingState, r.approvalStatus, r.completedDate]);
  const utf8 = await importFile(new Uint8Array(Buffer.from(csv, 'utf8')), 'Synth changes approved by Tester.csv');
  check('CSV: each cell is the text of the file, each date is a date', cells(utf8), wanted);
  check('CSV: the approver comes from the file name', utf8.approvedBy, 'Tester');
  check('CSV: the spreadsheet library is not loaded', loaded.slice(), []);
  const windows = await importFile(new Uint8Array(Buffer.from(csv, 'latin1')), 'Synth changes.CSV');
  check('CSV in the Windows character set gives the same cells', cells(windows), wanted);
  const marked = await importFile(new Uint8Array(Buffer.from('\ufeff' + csv, 'utf8')), 'marked.csv');
  check('CSV with a byte-order mark gives the same cells', cells(marked), wanted);

  sheetRows = [
    ['Building', 'Equipment', 'Proposed Change', 'Existing State', 'Status', 'Completed Date'],
    ['Synth Hall', 'AHU-1', 'Lower', 0, 'Ok', 46085],
    ['Synth Hall', 'AHU-2', 'Lower', '', 'Ok', 46327.572916666664],
    ['Synth Hall', 'AHU-3', 'Lower', 55, 'Ok', 2026],
    ['', '', '', '', '', ''],
  ];
  const workbook = await importFile(new Uint8Array([1]), 'changes.xlsx');
  check('Excel: a date cell, a cell with a time of day (same day), a year alone (stays), a 0 (stays)', cells(workbook), [
    ['Synth Hall', 'AHU-1', 'Lower', '0', 'Ok', '2026-03-04'],
    ['Synth Hall', 'AHU-2', 'Lower', '', 'Ok', '2026-11-01'],
    ['Synth Hall', 'AHU-3', 'Lower', '55', 'Ok', '2026'],
  ]);
  check('Excel: the spreadsheet library is loaded', loaded.slice(), ['xlsx']);

  // The list shows the stored text: "Ok" in any letter case is Ok, another word stays, a completed text is not lost.
  const project = { id: 900201, approvedChanges: utf8.parsed.map((row, index) => Object.assign({ id: index + 1 }, row)) };
  project.approvedChanges[0].approvalStatus = 'OK'; // a row that an older version imported
  context.projects = [project];
  const body = {};
  context._renderDocsApproved(body, 900201);
  const listRows = body.innerHTML.split('<tr data-acid=').slice(1);
  check('list: the selected state of each row', listRows.map((row) => row.match(/<option value="([^"]*)" selected>/)[1]), ['Ok', 'Pending', 'No', 'Ok', 'Ok', 'Approved with a note']);
  check('list: a completed text is in a text field, a date in a date field', listRows.map((row) => row.match(/type="(\w+)" data-field="completedDate" value="([^"]*)"/).slice(1).join(' ')), ['date 2026-03-04', 'date 2026-05-06', 'date 2026-11-01', 'text 2/30/2026', 'text after the season', 'date ']);
  console.log(failed ? failed + ' FAILED' : 'ALL PASSED');
  process.exit(failed ? 1 : 0);
})();
