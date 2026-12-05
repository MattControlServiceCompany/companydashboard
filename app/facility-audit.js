// app/facility-audit.js - Facility Audit project tab.
// One synced key per project: en_audit_<pid> = { findings: [...], edits: { <autoId>: {...} }, importedAt }.
//   findings  - records the user added or imported (rowId links to the Equipment Matrix row).
//   edits     - the user's changes to automatic findings (status, notes, cost, hours, picture, link).
// Automatic findings are NOT stored: computations/audit-rules.js recomputes them on every read.
// The Deficiency List is a filter on the same records. Set points are NEVER stored or shown here: the
// Set Points section of the Equipment Matrix tab is the one place for them.
// The Coverage view (default) is the internal tracker: computations/audit-coverage.js auditComputeCoverage, render only.
// Screenshot evidence: en_audit_<pid>.evidence = { <auditCovLineKey>: { files:[...], note, who, when } }.
// A Still-need line with evidence counts as covered (auditComputeCoverage gets it passed in). Same synced key.
// Picture list for the Detailed Audit Report: en_audit_<pid>.pictureMap = [{ file, building, equipName, page, cited }], imported
// from a CSV (columns file, library, equipment_or_program, page_shown, cited_in_audit, disposition). The picture files stay on disk;
// the report picks them from a folder the user chooses when the report is made.
// Control sequences for the Detailed Audit Report System Descriptions: en_auditseq_<pid> (own key), imported from a CSV on this tab.
// The mapping and the merge live in app/audit-sequences.js (AuditSequences); this file only picks the file, shows the preview and writes the record.
// Cost and savings link through measureId to the existing measures; no energy math here.

var FA_STATUSES = ['Open', 'Planned', 'Done', 'Dismissed'];
var FA_ISSUE_TYPES = ['Energy Services', 'Optimization', 'Deficiency'];
var FA_EDIT_FIELDS = ['status', 'notes', 'cost', 'hours', 'picture', 'pictureLink', 'how', 'change', 'measureId'];
var _faView = 'coverage';
var _faSeqPending = null; // { pid, fileName, csvRows } of the control sequence file chosen and not imported yet

function faLoad(pid) {
  var d = sget('en_audit_' + pid, null);
  if (!d || typeof d !== 'object') d = {};
  if (!Array.isArray(d.findings)) d.findings = [];
  if (!d.edits || typeof d.edits !== 'object') d.edits = {};
  if (!d.evidence || typeof d.evidence !== 'object' || Array.isArray(d.evidence)) d.evidence = {};
  if (!Array.isArray(d.pictureMap)) d.pictureMap = [];
  return d;
}

function faSave(pid, d) {
  return sset('en_audit_' + pid, d);
}

// Every finding: automatic ones first (recomputed now), then the user's own.
function faAllFindings(pid) {
  var d = faLoad(pid);
  var m = emLoadMatrix(pid);
  var rows = (m && m.rows) || [];
  var autoRaw = auditComputeAutoFindings(rows, { hasGas: emHasGasLookup(pid) });
  var live = {};
  autoRaw.forEach(function (f) {
    live[f.id] = true;
  });
  var stale = Object.keys(d.edits).filter(function (k) {
    return k.indexOf('auto:') === 0 && !live[k];
  });
  if (m && stale.length) {
    stale.forEach(function (k) {
      delete d.edits[k];
    });
    faSave(pid, d);
  }
  var auto = autoRaw.map(function (f) {
    var e = d.edits[f.id] || {};
    var o = Object.assign({ status: '', notes: '', cost: null, hours: null, picture: '', pictureLink: '', how: '', measureId: null }, f);
    FA_EDIT_FIELDS.forEach(function (k) {
      if (e[k] !== undefined) o[k] = e[k];
    });
    return o;
  });
  return auto.concat(d.findings);
}

function faIsDeficiency(f) {
  return !!(f.deficiency || f.cscList || f.issueType === 'Deficiency');
}

function faEdit(pid, id, field, value) {
  if (FA_EDIT_FIELDS.indexOf(field) === -1) return;
  var d = faLoad(pid);
  if (field === 'cost' || field === 'hours') {
    var n = parseFloat(String(value).replace(/[$,]/g, ''));
    value = isNaN(n) ? null : n;
  }
  if (String(id).indexOf('auto:') === 0) {
    d.edits[id] = d.edits[id] || {};
    d.edits[id][field] = value;
  } else {
    var f = d.findings.filter(function (x) {
      return x.id === id;
    })[0];
    if (!f) return;
    f[field] = value;
  }
  faSave(pid, d);
  if (field === 'status') faRender(pid);
}

function faAdd(pid) {
  var d = faLoad(pid);
  d.findings.push({
    id: 'u' + Date.now().toString(36),
    rowId: null,
    building: '',
    equipment: '',
    type: '',
    issueType: 'Optimization',
    issue: 'New finding',
    change: '',
    how: '',
    picture: '',
    pictureLink: '',
    notes: '',
    needsMod: '',
    measureId: null,
    hours: null,
    cost: null,
    status: 'Open',
    deficiency: false,
    cscList: false,
  });
  faSave(pid, d);
  faRender(pid);
}

function _faWho() {
  try {
    return (typeof currentUser !== 'undefined' && currentUser && (currentUser.name || currentUser.email)) || '';
  } catch (e) {
    return '';
  }
}

function faEvidenceSave(pid, key, filesText, note) {
  var files = String(filesText || '')
    .split(/[,;\r\n]/)
    .map(function (x) {
      return x.trim();
    })
    .filter(Boolean);
  if (!files.length) return false;
  var d = faLoad(pid);
  d.evidence[key] = { files: files, note: String(note || '').trim(), who: _faWho(), when: new Date().toISOString() };
  faSave(pid, d);
  faRender(pid);
  return true;
}

function faEvidenceUndo(pid, key) {
  var d = faLoad(pid);
  delete d.evidence[key];
  faSave(pid, d);
  faRender(pid);
}

function faSetView(pid, v) {
  _faView = v;
  faRender(pid);
}

function _faImportDone(pid, sheets) {
  var m = emLoadMatrix(pid);
  var d = faLoad(pid);
  var res = auditImportSheets(sheets, (m && m.rows) || [], d.findings);
  d.findings = d.findings.concat(res.findings);
  d.importedAt = new Date().toISOString();
  faSave(pid, d);
  faRender(pid, res);
}

function faImportFile(pid, input) {
  var file = input && input.files && input.files[0];
  if (!file) return;
  var isCsv = /\.csv$/i.test(file.name || '');
  var isXlsx = /\.xlsx$/i.test(file.name || '');
  input.value = '';
  if (!isCsv && !isXlsx) {
    showToast(AUDIT_CSV_MESSAGE, 'error');
    return;
  }
  var reader = new FileReader();
  if (isCsv) {
    reader.onload = function () {
      var parsed = auditCsvToSheets(reader.result);
      if (parsed.error) return showToast(parsed.error, 'error');
      _faImportDone(pid, parsed.sheets);
    };
    reader.readAsText(file);
    return;
  }
  reader.onload = async function () {
    try {
      await chLoadLib('xlsx'); // Matt 2026-11-19 d184cc83: load on first use
    } catch (e) {
      showToast('Spreadsheet reader not loaded', 'error');
      return;
    }
    var wb = XLSX.read(reader.result, { type: 'array' });
    var sheets = {};
    [AUDIT_IMPORT_SHEETS.audit, AUDIT_IMPORT_SHEETS.csc].forEach(function (n) {
      if (wb.Sheets[n]) sheets[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '' });
    });
    if (!Object.keys(sheets).length) return showToast(AUDIT_CSV_MESSAGE, 'error');
    _faImportDone(pid, sheets);
  };
  reader.readAsArrayBuffer(file);
}

// Picture list CSV -> pictureMap rows. Columns are found by name. A row whose disposition starts "Not used" is skipped.
// Returns { map } or { error }.
function faParsePictureList(text) {
  var rows = csvParseText(String(text || '').replace(/^\uFEFF/, ''));
  if (!rows.length) return { error: 'The picture list is empty.' };
  var head = rows[0].map(function (h) {
    return String(h || '').trim().toLowerCase();
  });
  var pos = {};
  ['file', 'library', 'equipment_or_program', 'page_shown', 'cited_in_audit', 'disposition'].forEach(function (c) {
    pos[c] = head.indexOf(c);
  });
  if (pos.file < 0 || pos.library < 0 || pos.equipment_or_program < 0) {
    return { error: 'The picture list needs the columns file, library and equipment_or_program.' };
  }
  function cell(r, c) {
    return pos[c] < 0 || r[pos[c]] == null ? '' : String(r[pos[c]]).trim();
  }
  var map = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (!cell(r, 'file')) continue;
    if (/^not used/i.test(cell(r, 'disposition'))) continue;
    map.push({
      file: cell(r, 'file'),
      building: cell(r, 'library'),
      equipName: cell(r, 'equipment_or_program'),
      page: cell(r, 'page_shown'),
      cited: /^y/i.test(cell(r, 'cited_in_audit')),
    });
  }
  return { map: map };
}

function faImportPictureList(pid, input, after) {
  var file = input && input.files && input.files[0];
  if (!file) return;
  input.value = '';
  var reader = new FileReader();
  reader.onload = function () {
    var res = faParsePictureList(reader.result);
    if (res.error) return showToast(res.error, 'error');
    var d = faLoad(pid);
    d.pictureMap = res.map;
    faSave(pid, d);
    faRender(pid);
    showToast(res.map.length + ' pictures in the list', 'success');
    if (after) after();
  };
  reader.readAsText(file);
}

// Control sequence CSV: choose the file -> preview per library -> Import writes en_auditseq_<pid> (the one owner of the mapping is AuditSequences).
function faSeqChooseFile(pid, input) {
  var file = input && input.files && input.files[0];
  if (!file) return;
  input.value = '';
  var reader = new FileReader();
  reader.onload = function () {
    var parsed = AuditSequences.readSequenceRows(reader.result);
    if (parsed.error) {
      _faSeqPending = null;
      faRender(pid);
      return showToast(parsed.error, 'error');
    }
    _faSeqPending = { pid: pid, fileName: file.name || 'control sequences', csvRows: parsed.csvRows };
    faRender(pid);
  };
  reader.readAsText(file);
}

function faSeqCancel(pid) {
  _faSeqPending = null;
  faRender(pid);
}

function faSeqImport(pid) {
  if (!_faSeqPending || _faSeqPending.pid !== pid) return;
  var existing = sget(AuditSequences.KEY_PREFIX + pid, null); // read now, so a change made by the other user since the preview is kept
  var built;
  try {
    built = AuditSequences.buildRecord(_faSeqPending.csvRows, existing, new Date().toISOString());
  } catch (e) {
    return showToast('Control sequences not imported: ' + e.message, 'error');
  }
  Promise.resolve(sset(AuditSequences.KEY_PREFIX + pid, built.record)).then(
    function () {
      _faSeqPending = null;
      faRender(pid);
      showToast('Control sequences imported: ' + built.rowsWritten + ' rows stored', 'success');
    },
    function () {
      showToast('Control sequences not imported: the record could not be saved', 'error');
    }
  );
}

// The line beside the button: what is stored now.
function _faSeqStored(pid) {
  var record = sget(AuditSequences.KEY_PREFIX + pid, null);
  var rows = record && Array.isArray(record.rows) ? record.rows : [];
  if (!rows.length) return 'No control sequences stored';
  var libraries = {};
  rows.forEach(function (row) {
    libraries[row.library] = true;
  });
  return rows.length + ' control sequence rows stored for ' + Object.keys(libraries).length + ' libraries';
}

function _faSeqPreview(pid) {
  var pending = _faSeqPending;
  if (!pending || pending.pid !== pid) return '';
  var preview = AuditSequences.preview(pending.csvRows, sget(AuditSequences.KEY_PREFIX + pid, null));
  var totals = { csvRows: 0, rowsKept: 0, rowsDropped: 0, replacedRows: 0, lostSettings: 0 };
  var bodyRows = preview.libraries
    .map(function (item) {
      Object.keys(totals).forEach(function (key) {
        totals[key] += item[key];
      });
      var problems = item.unmappedIds.concat(
        item.badStatuses.map(function (status) {
          return 'status "' + status + '"';
        })
      );
      return (
        '<tr><td>' + _escHtml(item.library || '(no library name)') + '</td><td class="fa-num">' + item.csvRows + '</td><td class="fa-num">' + item.rowsKept +
        '</td><td class="fa-num">' + item.rowsDropped + '</td><td>' + (problems.length ? _escHtml(problems.join(', ')) : 'None') +
        '</td><td class="fa-num">' + item.replacedRows + '</td></tr>'
      );
    })
    .join('');
  var totalRow =
    '<tr class="fa-total"><td>All libraries</td><td class="fa-num">' + totals.csvRows + '</td><td class="fa-num">' + totals.rowsKept + '</td><td class="fa-num">' +
    totals.rowsDropped + '</td><td></td><td class="fa-num">' + totals.replacedRows + '</td></tr>';
  var notes = '';
  if (preview.blockers.length) {
    notes += '<div class="fa-line">The import is blocked until these are fixed in the file: ' + _escHtml(preview.blockers.join(' ')) + '</div>';
  }
  if (totals.lostSettings) {
    notes += '<div class="fa-line">Stored rows with a setpoint value or reset limits that have no matching row in the new file: ' + totals.lostSettings + '. Those values are lost. Matching rows keep theirs.</div>';
  }
  var pidAttr = _escHtml(pid);
  return (
    '<div class="fa-review fa-seq-preview"><div class="fa-line"><b>Control sequences: ' + _escHtml(pending.fileName) + '</b></div>' +
    '<div class="fa-sub">Rows kept are stored. Rows dropped are options that are off or equipment the report does not describe. ' +
    'The import replaces the stored rows of each library in the preview and leaves other libraries as they are.</div>' +
    _faCovTable([['Library'], ['Rows in the file', 1], ['Rows kept', 1], ['Rows dropped', 1], ['Unmapped sequence ids'], ['Stored rows replaced', 1]], bodyRows, totalRow) +
    notes +
    '<div class="fa-bar"><button class="fa-btn" data-action="seq-import" data-pid="' + pidAttr + '"' + (preview.canImport ? '' : ' disabled') + '>Import</button>' +
    '<button class="fa-btn" data-action="seq-cancel" data-pid="' + pidAttr + '">Cancel</button></div></div>'
  );
}

function _faStatusChip(pid, f) {
  return (
    '<select class="fa-chip" aria-label="Status" data-pid="' +
    _escHtml(pid) +
    '" data-id="' +
    _escHtml(f.id) +
    '" data-field="status"><option value="">No status</option>' +
    FA_STATUSES.map(function (s) {
      return '<option' + (f.status === s ? ' selected' : '') + '>' + s + '</option>';
    }).join('') +
    '</select>'
  );
}

function _faField(pid, f, field, label, wide) {
  var v = f[field] == null ? '' : f[field];
  return (
    '<label class="fa-fld' +
    (wide ? ' fa-wide' : '') +
    '"><span>' +
    label +
    '</span><input data-pid="' +
    _escHtml(pid) +
    '" data-id="' +
    _escHtml(f.id) +
    '" data-field="' +
    _escHtml(field) +
    '" value="' +
    _escHtml(v) +
    '"></label>'
  );
}

// ONE delegated listener per tab body. Data never goes into a handler string.
function _faBindChange(body) {
  if (body._faBound) return;
  body._faBound = true;
  body.addEventListener('change', function (ev) {
    var t = ev.target;
    if (!t || !t.dataset) return;
    if (t.dataset.action === 'import') faImportFile(t.dataset.pid, t);
    else if (t.dataset.action === 'picture-list') faImportPictureList(t.dataset.pid, t);
    else if (t.dataset.action === 'seq-file') faSeqChooseFile(t.dataset.pid, t);
    else if (t.dataset.field && t.dataset.id) faEdit(t.dataset.pid, t.dataset.id, t.dataset.field, t.value);
  });
  body.addEventListener('click', function (ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest('[data-action]') : null;
    if (!t || !t.dataset) return;
    if (t.dataset.action === 'view') faSetView(t.dataset.pid, t.dataset.view);
    else if (t.dataset.action === 'add') faAdd(t.dataset.pid);
    else if (t.dataset.action === 'seq-import') faSeqImport(t.dataset.pid);
    else if (t.dataset.action === 'seq-cancel') faSeqCancel(t.dataset.pid);
    else if (t.dataset.action === 'shot-undo') faEvidenceUndo(t.dataset.pid, t.dataset.key);
    else if (t.dataset.action === 'shot-save') {
      var box = t.closest('.fa-shot');
      var inputs = box ? box.querySelectorAll('input') : [];
      faEvidenceSave(t.dataset.pid, t.dataset.key, inputs[0] && inputs[0].value, inputs[1] && inputs[1].value);
    }
  });
}

function _faRow(pid, f) {
  var detail =
    '<details><summary>More</summary><div class="fa-detail">' +
    _faField(pid, f, 'picture', 'Picture file name', true) +
    _faField(pid, f, 'pictureLink', 'Picture link (optional)', true) +
    _faField(pid, f, 'hours', 'Hours to fix') +
    _faField(pid, f, 'cost', 'Cost ($)') +
    _faField(pid, f, 'measureId', 'Savings measure id') +
    '</div></details>';
  return (
    '<tr><td>' +
    _escHtml(f.building) +
    '</td><td>' +
    _escHtml(f.equipment) +
    '</td><td>' +
    _escHtml(f.type) +
    '</td><td>' +
    _escHtml(f.issueType) +
    (f.auto ? '<div class="fa-sub">Automatic</div>' : '') +
    '</td><td>' +
    _escHtml(f.issue) +
    '</td><td>' +
    _faCellInput(pid, f, 'change', 'Type of Optimization') +
    '</td><td>' +
    _faCellInput(pid, f, 'how', 'How do we accomplish') +
    '</td><td>' +
    _faCellInput(pid, f, 'notes', 'Notes') +
    detail +
    '</td><td>' +
    _faStatusChip(pid, f) +
    '</td></tr>'
  );
}

function _faCellInput(pid, f, field, label) {
  var v = f[field] == null ? '' : f[field];
  return (
    '<textarea class="fa-cell" rows="2" aria-label="' +
    label +
    '" data-pid="' +
    _escHtml(pid) +
    '" data-id="' +
    _escHtml(f.id) +
    '" data-field="' +
    _escHtml(field) +
    '">' +
    _escHtml(v) +
    '</textarea>'
  );
}

function _faFindingsTable(pid, list) {
  if (!list.length) return '<div class="fa-empty">No findings yet.</div>';
  return (
    '<div class="ch-tbl-outer fa-outer fa-scroll"><table class="fa-tbl"><thead><tr><th>Building</th><th>Equipment</th><th>Type</th><th>Issue Type</th><th>Issue</th><th>Type of Optimization</th><th>How do we accomplish</th><th>Notes</th><th>Status</th></tr></thead><tbody>' +
    list
      .map(function (f) {
        return _faRow(pid, f);
      })
      .join('') +
    '</tbody></table></div>'
  );
}

// Shown only on the render right after an import (res passed in); never stored.
function _faImportReview(r) {
  if (!r) return '';
  var h =
    '<details class="fa-review" open><summary>Import: ' +
    r.matched +
    ' matched to the matrix, ' +
    r.unmatched.length +
    ' not matched, ' +
    r.duplicates +
    ' already here</summary>';
  if (r.unmatched.length) {
    h +=
      '<div class="fa-sub">These rows were kept as free text. Check the equipment name.</div><ul>' +
      r.unmatched
        .map(function (u) {
          return (
            '<li>' + _escHtml(u.sheet) + ' row ' + u.rowNum + ': ' + _escHtml(u.building) + ' / ' + _escHtml(u.equipment) + ' - ' + _escHtml(u.reason) + '</li>'
          );
        })
        .join('') +
      '</ul>';
  }
  return h + '</details>';
}

var _faCss =
  '.fa-wrap{padding:16px;color:var(--text)}' +
  '.fa-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}' +
  '.fa-btn,.fa-pill{background:var(--s3);color:var(--text);border:1px solid var(--border);border-radius:6px;padding:6px 12px;font-size:12px;cursor:pointer}' +
  '.fa-pill.on{background:var(--accent-dim);border-color:var(--accent)}' +
  '.fa-outer{border:1px solid var(--border);border-radius:6px;overflow:hidden}' +
  '.fa-scroll{overflow-x:auto}' +
  '.fa-tbl{width:100%;border-collapse:separate;border-spacing:0;table-layout:auto;font-size:12px}' +
  '.fa-tbl th{background:var(--s1);color:var(--text);text-align:left;padding:6px;font-size:11px;white-space:nowrap}' +
  '.fa-tbl th,.fa-tbl td{border-right:1px solid var(--border);border-bottom:1px solid var(--border);padding:6px;vertical-align:top;overflow-wrap:anywhere;color:var(--text)}' +
  '.fa-tbl th:last-child,.fa-tbl td:last-child{border-right:none}' +
  '.fa-tbl tbody tr:last-child td{border-bottom:none}' +
  '.fa-tbl td{min-width:90px}' +
  '.fa-sub{font-size:11px;color:var(--text)}' +
  '.fa-chip{background:var(--s3);color:var(--text);border:1px solid var(--border);border-radius:10px;padding:2px 6px;font-size:11px}' +
  '.fa-detail{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}' +
  '.fa-fld{display:flex;flex-direction:column;font-size:11px;gap:2px;flex:1 1 140px}' +
  '.fa-fld.fa-wide{flex-basis:100%}' +
  '.fa-fld input{background:var(--s2);color:var(--text);border:1px solid var(--border);border-radius:4px;padding:4px 6px;font-size:12px}' +
  '.fa-line{flex-basis:100%;font-size:12px}' +
  '.fa-cell{width:100%;min-width:140px;box-sizing:border-box;background:var(--s2);color:var(--text);border:1px solid var(--border);border-radius:4px;padding:4px 6px;font-size:12px;font-family:inherit;resize:vertical}' +
  '.fa-vscroll{overflow:visible}' +
  '.fa-tbl tr.fa-total td{font-weight:600;background:var(--s1)}' +
  '.fa-tbl td.fa-num,.fa-tbl th.fa-num{text-align:right;white-space:nowrap}' +
  '.fa-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px;margin-bottom:12px}' +
  '.fa-big{font-size:20px;font-weight:600}' +
  '.fa-empty{padding:24px;text-align:center}' +
  '.fa-btn[disabled]{opacity:.5;cursor:not-allowed}' +
  '.fa-review{border:1px solid var(--border);border-radius:6px;padding:8px;margin-bottom:12px;font-size:12px}' +
  '.fa-tbl summary{cursor:pointer}' +
  '@media (max-width:700px){.fa-need{table-layout:fixed}.fa-need td{min-width:0}.fa-need th:nth-child(1){width:18%}.fa-need th:nth-child(2){width:11%}.fa-need th:nth-child(3){width:19%}.fa-need th:nth-child(4){width:20%}.fa-need th:nth-child(5){width:32%}.fa-need th{white-space:normal}}';

function _faCovTable(heads, rowsHtml, totalHtml, cls) {
  return (
    '<div class="ch-tbl-outer fa-outer fa-vscroll"><table class="fa-tbl' + (cls ? ' ' + cls : '') + '"><thead><tr>' +
    heads
      .map(function (h) {
        return '<th' + (h[1] ? ' class="fa-num"' : '') + '>' + _escHtml(h[0]) + '</th>';
      })
      .join('') +
    '</tr></thead><tbody>' +
    rowsHtml +
    (totalHtml || '') +
    '</tbody></table></div>'
  );
}

function _faCovTally(list, total, label) {
  var h = list
    .map(function (r) {
      return '<tr><td>' + _escHtml(r.name) + '</td><td class="fa-num">' + r.covered + ' of ' + r.total + '</td><td class="fa-num">' + r.pct + '%</td></tr>';
    })
    .join('');
  var t = '<tr class="fa-total"><td>All</td><td class="fa-num">' + total.covered + ' of ' + total.total + '</td><td class="fa-num">' + total.pct + '%</td></tr>';
  return _faCovTable([[label], ['Covered', 1], ['%', 1]], h, t);
}

// Coverage view: render only. Every number comes from auditComputeCoverage.
function _faCoverageView(pid) {
  var m = emLoadMatrix(pid);
  var rows = (m && m.rows) || [];
  if (!rows.length) return '<div class="fa-empty">No equipment yet. Import the BAS points in the Equipment Matrix first.</div>';
  var c = auditComputeCoverage(rows, faLoad(pid).evidence);
  var need = c.stillNeed
    .map(function (n) {
      var form =
        '<details class="fa-shot"><summary>Seen in screenshot</summary><div class="fa-detail">' +
        '<label class="fa-fld fa-wide">Screenshot file name(s), comma between<input type="text"></label>' +
        '<label class="fa-fld fa-wide">Note (optional), for example: unit has no economizer<input type="text"></label>' +
        '<button class="fa-btn" data-action="shot-save" data-pid="' + _escHtml(pid) + '" data-key="' + _escHtml(n.key) + '">Save</button></div></details>';
      return (
        '<tr><td>' + _escHtml(n.type) + '</td><td class="fa-num">' + n.units + '</td><td>' + _escHtml(n.buildings.join(', ')) + '</td><td>' + _escHtml(n.example) + '</td><td>' + _escHtml(n.reason) + form + '</td></tr>'
      );
    })
    .join('');
  var shots = c.screenshotCovered
    .map(function (n) {
      var e = n.evidence || {};
      return (
        '<tr><td>' + _escHtml(n.type) + '</td><td class="fa-num">' + n.units + '</td><td>' + _escHtml(n.buildings.join(', ')) + '</td><td>' + _escHtml((e.files || []).join(', ')) +
        '</td><td>' + _escHtml(e.note || '') + '</td><td>' + _escHtml(e.who || '') + '</td><td>' + _escHtml(e.when ? String(e.when).slice(0, 10) : '') +
        '</td><td><button class="fa-btn" data-action="shot-undo" data-pid="' + _escHtml(pid) + '" data-key="' + _escHtml(n.key) + '">Undo</button></td></tr>'
      );
    })
    .join('');
  var groups = c.groups
    .map(function (g) {
      return (
        '<tr><td>' + _escHtml(g.type) + '</td><td class="fa-num">' + g.units + '</td><td>' + _escHtml(g.buildings.join(', ')) + '</td><td>' + (g.covered ? 'Covered' + (g.notInBasText ? ' (not in BAS: ' + _escHtml(g.notInBasText) + ')' : '') : 'Need data') + '</td></tr>'
      );
    })
    .join('');
  return (
    '<div class="fa-bar"><span class="fa-big">' + c.pct + '% covered</span><span class="fa-sub">' + c.covered + ' of ' + c.total + ' units, in ' + c.groups.length + ' groups of identical BAS points. ' +
    'Equipment with the same BAS points as a covered unit counts as covered. Serving units are checked for their supply air temperature set point only. A point the BAS does not have is shown as not in BAS and counts as covered.</span></div>' +
    '<div class="fa-cols"><div><div class="fa-sub">By building</div>' + _faCovTally(c.buildings, c, 'Building') + '</div>' +
    '<div><div class="fa-sub">By system type</div>' + _faCovTally(c.types, c, 'System type') + '</div></div>' +
    '<div class="fa-sub">Still need (' + c.stillNeed.length + ')</div>' +
    (need
      ? _faCovTable([['System type'], ['Units', 1], ['Buildings'], ['Example'], ['Why']], need, '', 'fa-need')
      : '<div class="fa-empty">Nothing else needed.</div>') +
    (shots
      ? '<details style="margin-top:12px"><summary class="fa-sub">Covered by screenshot (' + c.screenshotCovered.length + ')</summary>' +
        _faCovTable([['System type'], ['Units', 1], ['Buildings'], ['Screenshot'], ['Note'], ['Who'], ['When'], ['']], shots) + '</details>'
      : '') +
    '<div class="fa-sub" style="margin-top:12px">Groups of identical BAS points (' + c.groups.length + ')</div>' +
    _faCovTable([['System type'], ['Units', 1], ['Buildings'], ['Status']], groups)
  );
}

function faRender(pid, importResult) {
  pid = pid || window._activeProjId;
  var body = document.getElementById('ptab-facility-audit-body-' + pid);
  if (!body) return;
  var m = emLoadMatrix(pid);
  if (m === null) {
    body.innerHTML = '<div class="fa-empty">Loading...</div>';
    return;
  }
  _faBindChange(body);
  var all = faAllFindings(pid);
  var defs = all.filter(faIsDeficiency);
  var open = all.filter(function (f) {
    return f.status !== 'Done' && f.status !== 'Dismissed';
  });
  var shown = _faView === 'deficiency' ? defs : all;
  var pills = [
    ['coverage', 'Coverage'],
    ['findings', 'All findings'],
    ['deficiency', 'Deficiency list'],
  ]
    .map(function (v) {
      return '<button class="fa-pill' + (_faView === v[0] ? ' on' : '') + '" data-action="view" data-pid="' + _escHtml(pid) + '" data-view="' + _escHtml(v[0]) + '">' + v[1] + '</button>';
    })
    .join('');
  body.innerHTML =
    '<style>' +
    _faCss +
    '</style><div class="fa-wrap"><div class="fa-bar">' +
    pills +
    '<label class="fa-btn">Import picture list (CSV)<input type="file" accept=".csv" style="display:none" data-action="picture-list" data-pid="' +
    _escHtml(pid) +
    '"></label><span class="fa-sub">' +
    faLoad(pid).pictureMap.length +
    ' pictures in the list</span><label class="fa-btn">Import control sequences (CSV)<input type="file" accept=".csv" style="display:none" data-action="seq-file" data-pid="' +
    _escHtml(pid) +
    '"></label><span class="fa-sub">' +
    _escHtml(_faSeqStored(pid)) +
    '</span>' +
    (_faView === 'coverage'
      ? ''
      : '<span class="fa-sub">' + all.length + ' findings, ' + open.length + ' not done, ' + defs.length + ' deficiencies</span>') +
    '</div>' +
    (_faView === 'coverage' ? '' : '<div class="fa-bar"><button class="fa-btn" data-action="add" data-pid="' +
    _escHtml(pid) +
    '">Add finding</button><label class="fa-btn">Import audit workbook or CSV<input type="file" accept=".xlsx,.csv" style="display:none" data-action="import" data-pid="' +
    _escHtml(pid) +
    '"></label></div>') +
    _faSeqPreview(pid) +
    _faImportReview(importResult) +
    (_faView === 'coverage' ? _faCoverageView(pid) : _faFindingsTable(pid, shown)) +
    '</div>';
}

function initFacilityAuditTab(pid) {
  faRender(pid);
}
