// app/change-history.js - the ONE rule for "what changed in a saved value" and the ONE view of that history (2026-12-03,
// backlog item 3ce20579, V1 = bills).
//
// Browser global (window.ChangeHistory) AND Node module. Two callers:
//   - netlify/functions/kv-sync.js (server): buildRows() after a write has landed. The server holds the old value (already read for
//     the version check), the new value (the request body) and the verified user. It inserts the rows into kv_changes.
//   - the browser (Edit Billing Period): renderHtml() shows the rows that kv-sync returns for ?history=<key>&record=<path>.
//
// The rules (every key rule, id rule and derived-field list comes from app/sync-classification.js; nothing is copied here):
//   - V1 tracks the utility data keys only (SyncClassification.isUtilityDataKey). Any other key is skipped before its value is read.
//   - An array whose items are ALL objects with a present, unique id (SyncClassification.recordId) is compared BY id, at any depth
//     (buildings > meters > bills). Any other array, and an array with a missing or duplicate id, is ONE value: no wrong rows.
//   - A plain object inside a record is flattened to dotted fields (baseline.start).
//   - Ignored: fields that start with "_" (internal flags and caches), the derived meter caches
//     (SyncClassification.DERIVED_METER_FIELDS), and write stamps (IGNORED_STAMP_FIELDS).
//   - Two values are the same when they match after canonical JSON, or when both are numbers or numeric text with the same number
//     ("75912.3040" and "75912.304"), or when both are blank (missing, null, "", [], {}).
//   - Result per record: 'added' (snapshot), 'removed' (snapshot), or one 'changed' row per changed field.
//   - More than MAX_CHANGED_RECORDS_PER_WRITE records in one write: ONE 'key-bulk' summary row instead.
'use strict';

const ChangeHistory = (() => {
  const SC = typeof module !== 'undefined' && module.exports ? require('./sync-classification.js') : window.SyncClassification;

  const MAX_CHANGED_RECORDS_PER_WRITE = 200;
  // A stored value longer than this (JSON characters) is replaced by a short placeholder so one big array cannot bloat a row.
  const MAX_VALUE_CHARS = 50 * 1024;
  const IGNORED_STAMP_FIELDS = ['updatedAt', 'updated_at', 'modifiedAt', 'lastModified'];

  const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const isBlank = (v) =>
    v === undefined ||
    v === null ||
    v === '' ||
    (Array.isArray(v) && v.length === 0) ||
    (isPlain(v) && Object.keys(v).length === 0);
  const isNumeric = (v) => (typeof v === 'number' ? isFinite(v) : typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v));

  function isTrackedKey(key) {
    return SC.isUtilityDataKey(key);
  }
  function isIgnoredField(name) {
    return name.charAt(0) === '_' || SC.DERIVED_METER_FIELDS.indexOf(name) >= 0 || IGNORED_STAMP_FIELDS.indexOf(name) >= 0;
  }

  // A copy of a value with every ignored field removed at every depth.
  function clean(value) {
    if (Array.isArray(value)) return value.map(clean);
    if (!isPlain(value)) return value;
    const out = {};
    Object.keys(value).forEach((name) => {
      if (!isIgnoredField(name)) out[name] = clean(value[name]);
    });
    return out;
  }
  function sameValue(a, b) {
    if (isBlank(a) && isBlank(b)) return true;
    if (a === b) return true;
    if (isNumeric(a) && isNumeric(b)) return Number(a) === Number(b);
    return SC.canonicalJSON(clean(a)) === SC.canonicalJSON(clean(b));
  }
  function capValue(value) {
    if (value === undefined) return null;
    const text = JSON.stringify(value);
    if (text !== undefined && text.length > MAX_VALUE_CHARS) return { truncated: true, chars: text.length, preview: text.slice(0, 200) };
    return value;
  }

  // Items all plain objects with a present id, no id twice (ids compared as text: 7 and "7" are the same id).
  function hasUniqueIds(list) {
    const seen = {};
    for (let i = 0; i < list.length; i++) {
      if (!isPlain(list[i])) return false;
      const id = SC.recordId(list[i]);
      if (id === undefined || id === null || id === '') return false;
      if (seen[String(id)]) return false;
      seen[String(id)] = true;
    }
    return true;
  }
  // Both sides are lists by id (a blank side counts as an empty list); at least one side holds items.
  function asIdLists(a, b) {
    const left = Array.isArray(a) ? a : isBlank(a) ? [] : null;
    const right = Array.isArray(b) ? b : isBlank(b) ? [] : null;
    if (!left || !right || (!left.length && !right.length)) return null;
    return hasUniqueIds(left) && hasUniqueIds(right) ? { left, right } : null;
  }

  function labelOfRecord(item) {
    if (!isPlain(item)) return '';
    const text =
      item.name || item.label || (item.start && item.end ? item.start + ' to ' + item.end : '') || item.billDate || item.meter || '';
    return String(text).slice(0, 120);
  }

  function diffObjects(oldObj, newObj, ctx, record) {
    const names = Object.keys(oldObj);
    Object.keys(newObj).forEach((name) => {
      if (names.indexOf(name) < 0) names.push(name);
    });
    names.forEach((name) => {
      if (!isIgnoredField(name)) diffField(oldObj[name], newObj[name], ctx, record, [name]);
    });
  }
  function diffField(a, b, ctx, record, segments) {
    if (sameValue(a, b)) return;
    const lists = asIdLists(a, b);
    if (lists) return diffIdLists(lists.left, lists.right, ctx, record, segments);
    if ((isPlain(a) || isBlank(a)) && (isPlain(b) || isBlank(b))) {
      const left = isPlain(a) ? a : {};
      const right = isPlain(b) ? b : {};
      const names = Object.keys(left);
      Object.keys(right).forEach((name) => {
        if (names.indexOf(name) < 0) names.push(name);
      });
      names.forEach((name) => {
        if (!isIgnoredField(name)) diffField(left[name], right[name], ctx, record, segments.concat(name));
      });
      return;
    }
    ctx.rows.push({ recordPath: record.path, recordLabel: record.label, op: 'changed', field: segments.join('.'), oldValue: clean(a), newValue: clean(b) });
  }
  function diffIdLists(left, right, ctx, record, segments) {
    const base = (record.path ? record.path + '/' : '') + segments.join('/');
    const oldById = {};
    left.forEach((item) => {
      oldById[String(SC.recordId(item))] = item;
    });
    const newIds = {};
    right.forEach((item) => {
      const id = String(SC.recordId(item));
      newIds[id] = true;
      const path = base + '/' + id;
      if (!(id in oldById)) {
        ctx.rows.push({ recordPath: path, recordLabel: labelOfRecord(item), op: 'added', field: null, oldValue: null, newValue: clean(item) });
      } else {
        diffObjects(oldById[id], item, ctx, { path, label: labelOfRecord(item) });
      }
    });
    left.forEach((item) => {
      const id = String(SC.recordId(item));
      if (!newIds[id]) {
        ctx.rows.push({ recordPath: base + '/' + id, recordLabel: labelOfRecord(item), op: 'removed', field: null, oldValue: clean(item), newValue: null });
      }
    });
  }

  // diffChanges(key, oldValue, newValue) -> [{recordPath, recordLabel, op, field, oldValue, newValue}]. [] for a key V1 does not track
  // (its values are never read) and for a write that changes nothing that counts.
  function diffChanges(key, oldValue, newValue) {
    if (!isTrackedKey(key)) return [];
    const ctx = { rows: [] };
    const record = { path: '', label: '' };
    if (isPlain(oldValue) && isPlain(newValue)) diffObjects(oldValue, newValue, ctx, record);
    else if (!sameValue(oldValue, newValue)) {
      ctx.rows.push({ recordPath: '', recordLabel: '', op: 'changed', field: '(whole value)', oldValue: clean(oldValue), newValue: clean(newValue) });
    }
    return ctx.rows;
  }

  // The rows kv-sync inserts for ONE landed write.
  //   kind 'write'   : a normal write over an existing row; oldValue and newValue are the stored value and the new value.
  //   kind 'created' : the first write of a new key (no old value): one 'key-created' row, not one 'added' per record.
  //   kind 'deleted' : a tombstone: one 'key-deleted' row.
  // version = the kv version AFTER the write. Returns database rows (snake_case); [] when there is nothing to record.
  function buildRows({ key, version, kind, oldValue, newValue, changedBy, source }) {
    if (!isTrackedKey(key)) return [];
    const stamp = (row) => ({
      key,
      version,
      record_path: row.recordPath,
      record_label: row.recordLabel || null,
      op: row.op,
      field: row.field === undefined ? null : row.field,
      old_value: capValue(row.oldValue),
      new_value: capValue(row.newValue),
      changed_by: changedBy,
      source: source || null,
    });
    if (kind === 'created') return [stamp({ recordPath: '', recordLabel: '', op: 'key-created', field: null, oldValue: null, newValue: null })];
    if (kind === 'deleted') return [stamp({ recordPath: '', recordLabel: '', op: 'key-deleted', field: null, oldValue: null, newValue: null })];
    const rows = diffChanges(key, oldValue, newValue);
    const records = {};
    rows.forEach((row) => {
      records[row.recordPath] = true;
    });
    const recordCount = Object.keys(records).length;
    if (recordCount > MAX_CHANGED_RECORDS_PER_WRITE) {
      const summary = {
        changedRecords: recordCount,
        changedFields: rows.filter((row) => row.op === 'changed').length,
        addedRecords: rows.filter((row) => row.op === 'added').length,
        removedRecords: rows.filter((row) => row.op === 'removed').length,
        note: 'Too many records changed in one save to list one by one. The whole value before this save is in kv_history (version ' + (version - 1) + ') while that copy is kept.',
      };
      return [stamp({ recordPath: '', recordLabel: '', op: 'key-bulk', field: null, oldValue: null, newValue: summary })];
    }
    return rows.map(stamp);
  }

  // ---- corrections recorded on the bill itself (before change history) -------------------------------------------------------
  // The ONE parser of the records the bill row carries: _auto_corrected_<field> (read-chain rule, computations/bill-flags.js, and the
  // PDF re-read, computations/bill-repair.js; only while the corrected value is still the value in the cell), _userCorrected_<field>
  // and the older _userCorrected[field] map. Returns [{field, kind:'auto'|'user', original, corrected, note, by, at}].
  // Moved here from app/utility-data.js (the old read-correction and bill-history functions, removed 2026-12-03).
  const READ_CORRECTION_LABELS = { startRead: 'Start Read', endRead: 'End Read', readDifference: 'Read Difference' };
  function dayOf(v) {
    const d = v ? new Date(v) : null;
    return d && !isNaN(d) ? d.toISOString().slice(0, 10) : '';
  }
  function correctionRecords(row) {
    const out = [];
    if (!row || typeof row !== 'object') return out;
    Object.keys(row).forEach((k) => {
      if (k.indexOf('_auto_corrected_') !== 0) return;
      const rec = row[k];
      const field = k.slice('_auto_corrected_'.length);
      if (!rec || typeof rec !== 'object' || rec.original === undefined || rec.corrected === undefined) return;
      if (String(rec.corrected) !== String(row[field])) return;
      out.push({ field, kind: 'auto', original: rec.original, corrected: rec.corrected, note: rec.reason || '', by: '', at: dayOf(rec.ts ? Number(rec.ts) : rec.at) });
    });
    const seen = {};
    Object.keys(row).forEach((k) => {
      const m = /^_userCorrected_(.+)$/.exec(k);
      const rec = m && row[k];
      if (!rec || typeof rec !== 'object' || rec.original === undefined || rec.corrected === undefined) return;
      seen[m[1]] = 1;
      out.push({ field: m[1], kind: 'user', original: rec.original, corrected: rec.corrected, note: '', by: String(rec.by || rec.user || rec.email || ''), at: dayOf(rec.ts ? Number(rec.ts) : rec.at) });
    });
    const uc = row._userCorrected;
    if (uc && typeof uc === 'object') {
      Object.keys(uc).forEach((f) => {
        const rec = uc[f];
        if (seen[f] || !rec || typeof rec !== 'object' || rec.original === undefined) return;
        out.push({ field: f, kind: 'user', original: rec.original, corrected: row[f], note: '', by: String(rec.by || rec.user || rec.email || ''), at: dayOf(rec.at || rec.ts) });
      });
    }
    return out;
  }

  // ---- the view -------------------------------------------------------------------------------------------------------------
  // renderHtml(rows, opts): rows = kv_changes rows of ONE record, oldest first (what ?history= returns).
  //   opts.escape(text)           required: the site HTML escaper (_escHtml). Every text goes through it.
  //   opts.labelOf(field)         field name -> label. Default: the field name.
  //   opts.formatValue(field, v)  value -> text. Default: blank, JSON text or String(v).
  //   opts.noun                   "bill" in the sentence when nothing is recorded.
  //   opts.corrections            correctionRecords(row): shown first as "Correction recorded on the bill (before change history)".
  //   opts.loadFailed             true when the history read failed: the corrections still show, then a plain failure sentence.
  // Order: "Value when history began" (or the added snapshot), then every change in time order, then a removal.
  function renderHtml(rows, opts) {
    if (!opts || typeof opts.escape !== 'function') throw new Error('ChangeHistory.renderHtml needs opts.escape');
    const esc = opts.escape;
    const noun = opts.noun || 'record';
    const labelOf = opts.labelOf || ((field) => field);
    const formatValue =
      opts.formatValue ||
      ((field, value) => (value === null || value === undefined || value === '' ? 'blank' : typeof value === 'object' ? JSON.stringify(value) : String(value)));
    const show = (field, value) => (value === null || value === undefined || value === '' ? 'blank' : formatValue(field, value));
    const when = (iso) => {
      const d = new Date(iso);
      return isNaN(d) ? String(iso || '') : d.toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    };
    // Date and time on two lines: one line of both would widen the table and push the Source column out of the window.
    const whenCell = (iso) => {
      const d = new Date(iso);
      if (isNaN(d)) return esc(String(iso || ''));
      const part = (opt) => '<span style="white-space:nowrap">' + esc(d.toLocaleString('en-US', opt)) + '</span>';
      return part({ year: 'numeric', month: 'short', day: 'numeric' }) + '<br>' + part({ hour: 'numeric', minute: '2-digit' });
    };
    const cell = 'style="padding:5px 8px;border-right:1px solid var(--border);border-bottom:1px solid var(--border);vertical-align:top"';
    const head = 'style="padding:6px 8px;background:var(--s1);color:var(--text2);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;text-align:left;border-right:1px solid var(--border);border-bottom:1px solid var(--border2)"';
    const table = (heads, bodyRows) =>
      '<div style="border:1px solid var(--border);border-radius:6px;overflow:hidden;margin:4px 0 10px"><table style="width:100%;border-collapse:separate;border-spacing:0;font-size:12px;color:var(--text)"><thead><tr>' +
      heads.map((h) => '<th ' + head + '>' + esc(h) + '</th>').join('') +
      '</tr></thead><tbody>' +
      bodyRows.join('') +
      '</tbody></table></div>';
    const tr = (cells) => '<tr>' + cells.map((c) => '<td ' + cell + '>' + c + '</td>').join('') + '</tr>';

    const list = Array.isArray(rows) ? rows : [];
    const corrections = Array.isArray(opts.corrections) ? opts.corrections : [];
    let html = '<div class="ef-section">Change history</div><div style="font-size:12px;color:var(--text)">';
    if (corrections.length) {
      html += '<div style="font-weight:700;margin-top:4px">Correction recorded on the bill (before change history)</div>';
      html += '<div style="color:var(--text2)">These records are stored on the bill itself. They have no recorded user or time unless a date is shown.</div>';
      html += table(
        ['Field', 'Original value', 'Corrected to', 'Reason'],
        corrections.map((c) => {
          const why = c.kind === 'auto' ? c.note || 'Corrected automatically' : 'Changed by a user' + (c.by ? ' (' + c.by + ')' : '');
          return tr([esc(labelOf(c.field)), esc(show(c.field, c.original)), esc(show(c.field, c.corrected)), esc(why + (c.at ? ' on ' + c.at : ''))]);
        }),
      );
    }
    if (opts.loadFailed) {
      return html + '<div>Change history could not be loaded. Check the connection and open this window again.</div></div>';
    }
    if (!list.length) {
      return html + '<div>No changes have been recorded for this ' + esc(noun) + ' since change history began.</div></div>';
    }
    const added = list.find((r) => r.op === 'added');
    const changes = list.filter((r) => r.op === 'changed');
    const removed = list.filter((r) => r.op === 'removed');

    if (added) {
      const snapshot = added.new_value && typeof added.new_value === 'object' && !added.new_value.truncated ? added.new_value : {};
      const fields = Object.keys(snapshot).filter((f) => f !== 'id' && !isBlank(snapshot[f]) && !isPlain(snapshot[f]) && !Array.isArray(snapshot[f]));
      html += '<div style="font-weight:700;margin-top:4px">Added: original values</div>';
      html += '<div style="color:var(--text2)">Added by ' + esc(added.changed_by) + ' on ' + esc(when(added.changed_at)) + (added.source ? ' (' + esc(added.source) + ')' : '') + '.</div>';
      html += table(['Field', 'Value'], fields.map((f) => tr([esc(labelOf(f)), esc(show(f, snapshot[f]))])));
    } else if (changes.length) {
      const firstOld = {};
      const order = [];
      changes.forEach((r) => {
        if (!(r.field in firstOld)) {
          firstOld[r.field] = r.old_value;
          order.push(r.field);
        }
      });
      html += '<div style="font-weight:700;margin-top:4px">Value when history began</div>';
      html += '<div style="color:var(--text2)">Only the fields changed since then are listed. Every other field is unchanged.</div>';
      html += table(['Field', 'Value'], order.map((f) => tr([esc(labelOf(f)), esc(show(f, firstOld[f]))])));
    }
    if (changes.length) {
      html += '<div style="font-weight:700">Changes</div>';
      html += table(
        ['When', 'Who', 'Field', 'Was', 'Now', 'Source'],
        changes.map((r) =>
          tr([whenCell(r.changed_at), esc(r.changed_by), esc(labelOf(r.field)), esc(show(r.field, r.old_value)), esc(show(r.field, r.new_value)), esc(r.source || '')]),
        ),
      );
    }
    removed.forEach((r) => {
      html += '<div style="margin-bottom:6px"><b>Removed</b> by ' + esc(r.changed_by) + ' on ' + esc(when(r.changed_at)) + (r.source ? ' (' + esc(r.source) + ')' : '') + '.</div>';
    });
    return html + '</div>';
  }

  return { MAX_CHANGED_RECORDS_PER_WRITE, MAX_VALUE_CHARS, IGNORED_STAMP_FIELDS, isTrackedKey, diffChanges, buildRows, renderHtml, correctionRecords, READ_CORRECTION_LABELS };
})();

if (typeof window !== 'undefined') window.ChangeHistory = ChangeHistory;
if (typeof module !== 'undefined') module.exports = ChangeHistory;
