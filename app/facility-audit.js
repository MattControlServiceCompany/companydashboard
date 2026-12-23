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
// from a CSV (columns file, library, equipment_or_program, page_shown, cited_in_audit, disposition) and put on units in the Equipment Matrix
// Checklist. An import MERGES (faMergePictureList): it adds new pictures marked check and never changes or removes an entry. The picture files
// are in the site picture store (app/picture-folder.js); the report picks them from there or from a folder the user chooses.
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
  ['file', 'library', 'equipment_or_program', 'page_shown', 'cited_in_audit', 'disposition', 'location'].forEach(function (c) {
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
    var entry = {
      file: cell(r, 'file'),
      building: cell(r, 'library'),
      equipName: cell(r, 'equipment_or_program'),
      page: cell(r, 'page_shown'),
      cited: /^y/i.test(cell(r, 'cited_in_audit')),
    };
    // The optional column location = the WebCTRL location of the unit (Equipment Matrix, column Location): it parts units that share one name.
    if (cell(r, 'location')) entry.location = cell(r, 'location');
    map.push(entry);
  }
  return { map: map };
}

// ── Picture list: merge, never replace (backlog 1637eac4, part 2) ──────────────────────────────────────────────────────────
// One entry = one picture on one unit: { file, building, equipName, page, cited } plus an optional location (the WebCTRL location of the unit; it
// is stored when the unit name is on more than one row of the building, and only the row with that location owns the entry) plus, for an entry made after part 2, source ('user' or
// 'claude'), check (true while a person has not looked at it) and at (ISO time). An entry with no such field is as it was: confirmed.
// en_audit_<pid>.checklist = { notNeeded: { "<row id>|<kind>": { reason, by, at } }, removed: { "<picture key>": { by, at } } } (written here and
// by app/equipment-checklist.js). The key en_audit_<pid> is NOT a merged list in the sync (app/db.js): the later save wins for the whole record. So
// every change reads the record again right before the save (faUpdate), changes only its own part and saves once.
var FA_PICTURE_PAGE = { graphic: 'graphic', program: 'properties: control program tab', schedule: 'schedules: view', other: 'other picture' };

function _faNorm(text) {
  return String(text == null ? '' : text).replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * The identity of an entry: the picture file on one unit of one building (case and runs of spaces do not matter). An entry with a location
 * (units that share a name) holds it too; an entry without one keeps the key it always had.
 */
function faPictureKey(entry) {
  var parts = [entry.file, entry.building, entry.equipName];
  if (entry.location) parts.push(entry.location);
  return parts.map(_faNorm).join('|');
}

/**
 * The merge of a picture list into the stored list. existing stays exactly as it is (no entry is changed or removed). Each incoming entry
 * is new (added with source 'claude', check true, at), already there (same picture on the same unit: nothing), or declined (the user removed
 * that picture from that unit before: removedKeys). Returns { merged, added, known, declined }.
 */
function faMergePictureList(existing, incoming, removedKeys, nowIso) {
  var have = {};
  existing.forEach(function (entry) {
    have[faPictureKey(entry)] = true;
  });
  var added = [];
  var known = [];
  var declined = [];
  incoming.forEach(function (entry) {
    var key = faPictureKey(entry);
    if (have[key]) return known.push(entry);
    have[key] = true; // a second line for the same picture and unit in the file is "already there"
    if (removedKeys && removedKeys[key]) return declined.push(entry);
    added.push(Object.assign({}, entry, { source: 'claude', check: true, at: nowIso }));
  });
  return { merged: existing.concat(added), added: added, known: known, declined: declined };
}

/** The pictures of a list that wait for a look, and the list the client report may read (no entry that waits). */
function faReportPictureMap(pid) {
  var map = faLoad(pid).pictureMap;
  var waiting = map.filter(function (entry) {
    return entry.check === true;
  });
  return { map: waiting.length ? map.filter(function (entry) { return entry.check !== true; }) : map, waiting: waiting.length };
}

/**
 * One change of the audit record: reads the record now (a change of the other user since the page opened is in it), lets change(record) set
 * its own part (it assigns a new array or object, it never changes one in place) and saves once. Resolves true when saved.
 */
function faUpdate(pid, change) {
  var record = faLoad(pid);
  if (change(record) === false) return Promise.resolve(false);
  return Promise.resolve(faSave(pid, record)).then(function () {
    return true;
  });
}

/** What an import of this list would do now. { added, known, declined, unitMissing, notInStore, matrixLoaded, storeKnown }. */
function faPlanPictureImport(pid, incoming, nowIso) {
  var record = faLoad(pid);
  var result = faMergePictureList(record.pictureMap, incoming, (record.checklist || {}).removed, nowIso);
  var matrix = emLoadMatrix(pid);
  var units = {};
  ((matrix && matrix.rows) || []).forEach(function (row) {
    if (!emIsPhantomRow(row)) units[_faNorm(row.building) + '|' + _faNorm(row.equipName)] = true;
  });
  result.matrixLoaded = !!matrix;
  result.unitMissing = matrix
    ? result.added.filter(function (entry) {
        return !units[_faNorm(entry.building) + '|' + _faNorm(entry.equipName)];
      })
    : [];
  var inStore = {};
  pictureStoreNames(pid).forEach(function (name) {
    inStore[name] = true;
  });
  result.storeKnown = pictureStoreAvailable();
  result.notInStore = result.storeKnown
    ? result.added.filter(function (entry) {
        return !inStore[entry.file];
      })
    : [];
  return result;
}

var _faPictureImport = null; // { pid, fileName, incoming, after } while the summary dialog is open

function _faImportClose() {
  var old = document.getElementById('fa-pic-import');
  if (old) old.remove();
  _faPictureImport = null;
}

function _faImportLines(entries, limit) {
  return entries
    .slice(0, limit)
    .map(function (entry) {
      var area = entry.location ? BasDiff.areaParts(entry.location).join(' / ') : '';
      return '<li>' + _escHtml(entry.file) + ' on ' + _escHtml((area ? area + ' / ' : '') + entry.equipName) + ' (' + _escHtml(entry.building) + ')</li>';
    })
    .join('');
}

/** The summary before anything is saved: new, already there, unit not found, not in the store yet. "Add N pictures" saves; "Cancel" saves nothing. */
function _faImportDialog() {
  var pending = _faPictureImport;
  var old = document.getElementById('fa-pic-import');
  if (old) old.remove();
  var plan = faPlanPictureImport(pending.pid, pending.incoming, new Date().toISOString());
  var count = plan.added.length;
  var block = function (text) {
    return '<p style="margin:0 0 8px;color:var(--text)">' + text + '</p>';
  };
  var body =
    block('The file <b>' + _escHtml(pending.fileName) + '</b> lists ' + pending.incoming.length + (pending.incoming.length === 1 ? ' picture.' : ' pictures.')) +
    block('<b>New: ' + count + '.</b> ' + (count ? 'They are added to the picture list and marked Check. They wait for your look and stay out of client reports until you confirm them. Nothing you made or confirmed is changed.' : 'Nothing new to add.')) +
    block('<b>Already there: ' + plan.known.length + '.</b> These stay as they are.') +
    (plan.declined.length ? block('<b>Removed by you before: ' + plan.declined.length + '.</b> They are not added again.') : '') +
    (plan.unitMissing.length
      ? block('<b>Unit not found in the points list: ' + plan.unitMissing.length + '.</b> They are added, marked Check, and show under "On a picture, not in the points list". Choose the right unit when you look at them.') +
        '<ul data-fa-import-missing style="margin:0 0 8px 18px;color:var(--text)">' + _faImportLines(plan.unitMissing, plan.unitMissing.length) + '</ul>'
      : '') +
    (!plan.matrixLoaded ? block('The points list of this project is not loaded, so the units could not be checked.') : '') +
    (plan.storeKnown
      ? block('<b>Picture not in the site picture store yet: ' + plan.notInStore.length + '.</b>' + (plan.notInStore.length ? ' They are added. Add the picture files with "Choose from this computer" in the picture dialog or with the picture upload tool.' : ''))
      : block('The site picture store is off (you are not signed in), so the picture files could not be checked.'));
  document.body.insertAdjacentHTML(
    'beforeend',
    '<div id="fa-pic-import" class="modal-bg open" style="z-index:1200"><div class="modal" style="width:760px;max-width:95vw;max-height:90vh;overflow:hidden">' +
      '<div class="modal-hdr"><div class="modal-title">Add pictures from the picture list</div></div>' +
      '<div class="modal-body" style="padding:14px 20px;flex:1 1 auto;min-height:0;overflow:auto">' + body + '</div>' +
      '<div style="display:flex;gap:8px;justify-content:flex-end;padding:12px 20px;border-top:1px solid var(--border)">' +
      '<button type="button" class="btn btn-ghost btn-sm" data-fa-import-cancel>Cancel</button>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-fa-import-add' + (count ? '' : ' disabled') + ' style="font-weight:700">' + (count ? 'Add ' + count + (count === 1 ? ' picture' : ' pictures') : 'Nothing to add') + '</button>' +
      '</div></div></div>'
  );
}

function _faImportConfirm() {
  var pending = _faPictureImport;
  if (!pending) return;
  var added = 0;
  faUpdate(pending.pid, function (record) {
    var result = faMergePictureList(record.pictureMap, pending.incoming, (record.checklist || {}).removed, new Date().toISOString());
    added = result.added.length;
    if (!added) return false;
    record.pictureMap = result.merged;
  }).then(
    function () {
      var after = pending.after;
      var pid = pending.pid;
      _faImportClose();
      faRender(pid);
      showToast(added ? added + (added === 1 ? ' picture added. It waits' : ' pictures added. They wait') + ' for your look.' : 'No new pictures to add.', added ? 'success' : 'info');
      if (after) after();
    },
    function () {
      showToast('The picture list could not be saved.', 'error');
    }
  );
}

/** Reads a picture list file (CSV), shows what the merge would do, and adds the new pictures only after a click on "Add". Never replaces the stored list. */
function faImportPictureList(pid, input, after) {
  var file = input && input.files && input.files[0];
  if (!file) return;
  input.value = '';
  var reader = new FileReader();
  reader.onload = function () {
    var res = faParsePictureList(reader.result);
    if (res.error) return showToast(res.error, 'error');
    _faPictureImport = { pid: pid, fileName: file.name || 'picture list', incoming: res.map, after: after };
    _faImportDialog();
  };
  reader.readAsText(file);
}

(function () {
  if (typeof document === 'undefined' || !document.addEventListener) return;
  document.addEventListener('click', function (event) {
    var target = event.target && event.target.closest ? event.target : null;
    if (!target) return;
    if (target.closest('[data-fa-import-cancel]')) _faImportClose();
    else if (target.closest('[data-fa-import-add]')) _faImportConfirm();
  });
})();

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
    else if (t.dataset.action === 'open-checklist') faOpenChecklist();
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

// The Checklist (app/equipment-checklist.js) is the one list by unit; the Coverage view never lists units one by one (Matt 2026-10-29).
function faOpenChecklist() {
  sPTab('matrix');
  setTimeout(emSetChecklistView, 150); // the tab draws first, as in a36PointCheckJump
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
      : '<div class="fa-empty">No BAS points needed.</div>') +
    '<div class="fa-sub" style="margin-top:6px">This page checks the BAS points only. The Checklist in the Equipment Matrix shows the pictures, programs and schedules still to get for each unit. ' +
    '<button class="fa-btn" data-action="open-checklist">Open the Checklist</button></div>' +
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
