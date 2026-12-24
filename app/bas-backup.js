// app/bas-backup.js - the import of a WebCTRL full backup into the Equipment Matrix (backlog 21142d60).
// The backup is read by the local reader (tools/trend-zip-reader.js, tools/webctrl-backup-pack.py): this file reads the PACK that the reader serves.
// Rules that decide everything below (Matt, 2026-12-23):
//   1. A backup unit never makes a matrix row. The Equipment Matrix stays the one list of units.
//   2. A backup value never replaces a matrix value. The only matrix field that the import fills is an EMPTY bacnetLocation (the WebCTRL path of the unit).
//   3. Nothing is written before the user presses Import in the review. Import writes: the empty paths (en_eqmatrix_<pid>), the air handler links
//      (en_bas_airsource_<pid>, through AirSource.withLinks, the one owner) and the record en_bas_backup_<pid> (each is one save).
//   4. Every view of backup facts shows the backup date. A match that is not proven is listed, never picked.
//   5. Pictures are not uploaded and not written into the picture list (en_audit_<pid>.pictureMap): the viewer loads them from the reader.
// Pure functions first (CommonJS module, tested by tools/test-bas-backup-2026-12-23.js), then the screens (browser only).
//
// Record en_bas_backup_<pid>:
//   { v:1, servers: { "<server>": { backupDate:"YYYY-MM-DD", backupLocal, file, importedAt, by, buildingMap:{ "<backup building>": "<matrix building>" | "" },
//       programs:[name], controllers:[ref], units:{ "<row id>": { ref, program:index, controller:index, occupancy:[unit name], notes, graphics:n, logic:n, trendPoints:n } } } } }
//   trendPoints = the number of trend points that WebCTRL holds for the unit (trend-points.csv of the pack). The list itself is never saved: the viewer reads it from the reader.
(function (root) {
  'use strict';

  var AirSource = typeof require === 'function' && typeof module !== 'undefined' && module.exports ? require('./air-source.js') : root.AirSource;
  var BasDiff = typeof require === 'function' && typeof module !== 'undefined' && module.exports ? require('./bas-diff.js') : root.BasDiff;
  var AuditLog = typeof require === 'function' && typeof module !== 'undefined' && module.exports ? require('./bas-audit-log.js') : root.BasAuditLog;
  var KEY_PREFIX = 'en_bas_backup_';
  var NO_BUILDING = '(directly under the site)';

  function normal(text) {
    return AirSource.normalName(text);
  }

  /* ── pack files ─────────────────────────────────────────────────────────────────────────────────────────── */

  /** JSONL text -> { header, records }. The first line of a pack file is { "_header": {...} }. */
  function parseJsonl(text) {
    var header = null;
    var records = [];
    String(text || '')
      .split(/\r?\n/)
      .forEach(function (line) {
        if (!line.trim()) return;
        var one = JSON.parse(line);
        if (one && one._header && !header) header = one._header;
        else records.push(one);
      });
    return { header: header, records: records };
  }

  /** The rows of picture-list.csv (a table, header row first) -> [{ file, building, name, page, location, ref, kind }]. kindOf(page) = ecPictureKind (the one owner). */
  function parsePictures(table, kindOf) {
    if (!table || !table.length) return [];
    var head = table[0].map(function (cell) {
      return String(cell || '').trim().toLowerCase();
    });
    var at = function (name) {
      return head.indexOf(name);
    };
    var cols = { file: at('file'), building: at('library'), name: at('equipment_or_program'), page: at('page_shown'), location: at('location'), ref: at('unit_ref') };
    if (cols.file < 0 || cols.ref < 0) return [];
    return table
      .slice(1)
      .filter(function (cells) {
        return cells && cells[cols.file] && cells[cols.ref];
      })
      .map(function (cells) {
        var page = cells[cols.page] || '';
        return { file: cells[cols.file], building: cells[cols.building] || '', name: cells[cols.name] || '', page: page, location: cells[cols.location] || '', ref: cells[cols.ref], kind: kindOf(page) };
      });
  }

  /** The rows of trend-points.csv (a table, header row first) -> [{ ref, path, first, last, records }]. Every row is kept, internal trends too. */
  function parseTrendPoints(table) {
    if (!table || !table.length) return [];
    var head = table[0].map(function (cell) {
      return String(cell || '').trim().toLowerCase();
    });
    var cols = { ref: head.indexOf('unit_ref'), path: head.indexOf('point_path'), first: head.indexOf('oldest_sample'), last: head.indexOf('newest_sample'), records: head.indexOf('record_count') };
    if (cols.ref < 0 || cols.path < 0) return [];
    return table
      .slice(1)
      .filter(function (cells) {
        return cells && cells[cols.ref] && cells[cols.path];
      })
      .map(function (cells) {
        return { ref: cells[cols.ref], path: cells[cols.path], first: cells[cols.first] || '', last: cells[cols.last] || '', records: Number(cells[cols.records]) || 0 };
      });
  }

  /** The number of trend points of each unit: { "<unit ref>": n }. */
  function trendCountsOf(points) {
    var counts = {};
    points.forEach(function (point) {
      counts[point.ref] = (counts[point.ref] || 0) + 1;
    });
    return counts;
  }

  var STALE_DAYS = 30;

  /** The list of one unit, sorted by name: [{ name, first, last, records, staleSince }]. staleSince = the date of the newest sample when it is more than 30 days older than the backup date, else ''. */
  function trendListOf(points, ref, backupDate) {
    var backupTime = new Date(String(backupDate) + 'T00:00:00Z').getTime();
    return points
      .filter(function (point) {
        return point.ref === ref;
      })
      .sort(function (a, b) {
        return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
      })
      .map(function (point) {
        var lastDay = String(point.last).slice(0, 10);
        var lastTime = new Date(lastDay + 'T00:00:00Z').getTime();
        var stale = !isNaN(backupTime) && !isNaN(lastTime) && backupTime - lastTime > STALE_DAYS * 86400000;
        return { name: point.path, first: String(point.first).slice(0, 10), last: lastDay, records: point.records, staleSince: stale ? lastDay : '' };
      });
  }

  /** The table of the list of one unit (the one owner of its look; the test counts its rows). */
  function trendListHtml(list) {
    var cell = 'padding:2px 8px 2px 0;vertical-align:top;color:var(--text)';
    var day = function (ymd) {
      return ymd ? _escHtml(dateText(ymd)) : 'None';
    };
    var rows = list
      .map(function (one) {
        return (
          '<tr data-bk-trend-row><td style="' + cell + ';word-break:break-all">' + _escHtml(one.name) + '</td><td style="' + cell + '">' + day(one.first) + '</td><td style="' + cell + '">' + day(one.last) +
          (one.staleSince ? '<div style="color:var(--amber);font-weight:600">No new sample since ' + _escHtml(dateText(one.staleSince)) + '</div>' : '') + '</td><td style="' + cell + ';text-align:right">' + one.records.toLocaleString() + '</td></tr>'
        );
      })
      .join('');
    return (
      '<div style="max-height:240px;overflow:auto;margin-top:6px"><table style="border-collapse:collapse;font-size:12px;width:100%"><thead><tr style="color:var(--text3);text-align:left"><th style="padding:2px 8px 2px 0">Name</th><th style="padding:2px 8px 2px 0">First sample</th><th style="padding:2px 8px 2px 0">Last sample</th><th style="padding:2px 0;text-align:right">Records</th></tr></thead><tbody>' +
      rows + '</tbody></table></div>'
    );
  }

  /** "2026-12-01" -> "December 1, 2026". */
  function dateText(ymd) {
    var m = /^(\d{4})-(\d\d)-(\d\d)/.exec(String(ymd || ''));
    if (!m) return String(ymd || '');
    return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  }

  /** The date of a backup file name ("..._20261201_0500_full.zip") as "YYYY-MM-DD", else ''. */
  function dateOfFileName(name) {
    var m = /(\d{4})(\d\d)(\d\d)_\d{4}_full\.zip$/i.exec(String(name || ''));
    return m ? m[1] + '-' + m[2] + '-' + m[3] : '';
  }

  /** The area of a unit as the Equipment Matrix reads a path: every node after the building, joined with " / " (BasDiff.areaParts, the one place that cuts a path). */
  function unitLocation(unit) {
    return '/' + (unit.path || []).join('/');
  }
  function unitArea(unit) {
    return BasDiff.areaParts(unitLocation(unit)).join(' / ');
  }

  /** "First Floor > Room 101 - VAV-1": the unit named with its area and room. A unit at building level has no area: the name only. */
  function unitLabel(unit) {
    var area = unitArea(unit);
    return area ? area + ' > ' + unit.name : unit.name;
  }

  function groupBy(list, keyOf) {
    var out = {};
    list.forEach(function (item) {
      var key = keyOf(item);
      (out[key] = out[key] || []).push(item);
    });
    return out;
  }

  /* ── the building map ───────────────────────────────────────────────────────────────────────────────────── */

  /**
   * The proposal of the building map: for each backup building the matrix building that holds the most EQUAL full unit names (at least half of the
   * units of the smaller side, and at least twice as many as the second best); else the building whose name matches (matchName, btMatchBuildingName).
   * A matrix building is proposed once. -> { map: { backup building: matrix building | '' }, how: { backup building: 'names' | 'name' | '' }, equal: { backup building: n } }
   */
  function proposeBuildingMap(units, rows, options) {
    options = options || {};
    var matchName = options.matchName || function () { return null; };
    var unitsBy = groupBy(units, function (unit) { return unit.building || ''; });
    var rowsBy = groupBy(
      (rows || []).filter(function (row) { return row && row.building; }),
      function (row) { return row.building; }
    );
    var matrixNames = Object.keys(rowsBy);
    var nameSets = {};
    matrixNames.forEach(function (name) {
      nameSets[name] = {};
      rowsBy[name].forEach(function (row) { nameSets[name][normal(row.equipName)] = true; });
    });
    var picks = [];
    Object.keys(unitsBy).forEach(function (backupName) {
      if (!backupName) return;
      var backupNames = {};
      unitsBy[backupName].forEach(function (unit) { backupNames[normal(unit.name)] = true; });
      var scores = matrixNames
        .map(function (name) {
          return { matrix: name, equal: Object.keys(backupNames).filter(function (key) { return nameSets[name][key]; }).length };
        })
        .sort(function (a, b) { return b.equal - a.equal || (a.matrix < b.matrix ? -1 : 1); });
      var best = scores[0];
      var second = scores[1] || { equal: 0 };
      if (best && best.equal > 0 && best.equal * 2 >= Math.min(unitsBy[backupName].length, rowsBy[best.matrix].length) && best.equal >= second.equal * 2) picks.push({ backup: backupName, matrix: best.matrix, equal: best.equal });
    });
    var map = {};
    var how = {};
    var equal = {};
    var taken = {};
    picks.sort(function (a, b) { return b.equal - a.equal; }).forEach(function (pick) {
      if (taken[pick.matrix]) return;
      taken[pick.matrix] = true;
      map[pick.backup] = pick.matrix;
      how[pick.backup] = 'names';
      equal[pick.backup] = pick.equal;
    });
    Object.keys(unitsBy).forEach(function (backupName) {
      if (!backupName || map[backupName]) {
        if (!backupName) map[backupName] = '';
        return;
      }
      var found = matchName(backupName, matrixNames.filter(function (name) { return !taken[name]; }).map(function (name) { return { id: name, name: name }; }));
      map[backupName] = found || '';
      how[backupName] = found ? 'name' : '';
      if (found) taken[found] = true;
    });
    return { map: map, how: how, equal: equal };
  }

  /* ── the match and the review ───────────────────────────────────────────────────────────────────────────── */

  /** A WebCTRL location in its compared form (the one rule of sameLocation and of the log of a unit). */
  function locationKey(text) {
    return BasDiff.pathParts(text).map(normal).join('/');
  }

  function sameLocation(a, b) {
    return locationKey(a) === locationKey(b);
  }

  /* ── the settings of a unit (settings-small.jsonl, program-defaults.jsonl), the compare list and the operator changes (audit-log.csv) ──────────────── */
  // The pack holds, for each unit, ONLY the values that someone changed on the unit ("saved"). A value that is not there is the value of the program ("default").
  // The reader answers one unit at a time (tools/webctrl-backup-reader.js): the browser never loads program-defaults.jsonl or audit-log.csv.
  // The block names differ from program to program: a setting is known by its last name and the name of its block (airflow: flow_tab, set points: setpoints).
  // The words for the airflow fields are those of the Airflow Configuration screen of a WebCTRL box; the set point words are the field names with spaces.
  var SETTING_GROUPS = [
    { id: 'airflow', title: 'Airflow setup', block: 'flow_tab', unit: 'CFM', fields: [['max_cool', 'Cooling maximum'], ['max_heat', 'Heating maximum'], ['occ_min', 'Occupied minimum'], ['unocc_min', 'Unoccupied minimum']] },
    { id: 'temperature', title: 'Temperature set points', block: 'setpoints', unit: '\u00B0F', fields: [['occupied_cooling', 'Occupied cooling'], ['occupied_heating', 'Occupied heating'], ['unoccupied_cooling', 'Unoccupied cooling'], ['unoccupied_heating', 'Unoccupied heating']] },
  ];
  var COMPARE_MIN_UNITS = 5;

  /** The group and the field of a key such as "airflow/flow_tab/max_cool", or null when the key is not one of the airflow or set point settings. */
  function settingOfKey(key) {
    var parts = String(key).split('/');
    if (parts.length < 2) return null;
    var field = parts[parts.length - 1];
    var block = parts[parts.length - 2];
    for (var i = 0; i < SETTING_GROUPS.length; i++) {
      var group = SETTING_GROUPS[i];
      if (group.block !== block) continue;
      for (var j = 0; j < group.fields.length; j++) {
        if (group.fields[j][0] === field) return { group: group.id, field: field, label: group.fields[j][1], unit: group.unit, title: group.title };
      }
    }
    return null;
  }

  /** { key, value } of one setting in a map of keys to values (the keys of the programs differ in their first name), else null. */
  function findSetting(values, groupId, field) {
    var keys = Object.keys(values || {});
    for (var i = 0; i < keys.length; i++) {
      var one = settingOfKey(keys[i]);
      if (one && one.group === groupId && one.field === field) return { key: keys[i], value: values[keys[i]] };
    }
    return null;
  }

  /** The table of the settings of one unit. info = { saved, default } as the reader answers. -> { groups: [{ title, unit, rows: [{ label, key, value, changed, programValue }] }], other: [{ key, value, programValue }] }. */
  function settingsTable(info) {
    var saved = info.saved || {};
    var program = info.default || {};
    var used = {};
    var groups = SETTING_GROUPS.map(function (group) {
      var rows = [];
      group.fields.forEach(function (pair) {
        var own = findSetting(saved, group.id, pair[0]);
        var base = findSetting(program, group.id, pair[0]);
        var found = own || base;
        if (!found) return;
        used[found.key] = true;
        rows.push({ label: pair[1], key: found.key, value: found.value, changed: !!own, programValue: base ? base.value : null });
      });
      return { title: group.title, unit: group.unit, rows: rows };
    });
    var other = Object.keys(saved)
      .filter(function (key) { return !used[key]; })
      .sort()
      .map(function (key) { return { key: key, value: saved[key], programValue: Object.prototype.hasOwnProperty.call(program, key) ? program[key] : null }; });
    return { groups: groups, other: other };
  }

  /** A number as people read it ("74.00" -> "74", "77.99999999999999" -> "78", "1570" -> "1,570"); any other text stays as it is. The backup holds converted values with rounding noise: 2 decimals are enough for CFM and \u00B0F. */
  function numberText(value) {
    var text = String(value).trim();
    return text !== '' && isFinite(Number(text)) ? Number(text).toLocaleString('en-US', { maximumFractionDigits: 2 }) : text;
  }

  /** The table of the settings of one unit as HTML (the one owner of its look; the test counts its rows). */
  function settingsHtml(table, programName) {
    var cell = 'padding:2px 12px 2px 0;vertical-align:top;color:var(--text)';
    var headCell = 'padding:2px 12px 2px 0;text-align:left;color:var(--text3)';
    var withUnit = function (value, unit) {
      return value === null || value === undefined || value === '' ? 'None' : unit ? _escHtml(numberText(value)) + ' ' + _escHtml(unit) : _escHtml(value);
    };
    var head = '<thead><tr><th style="' + headCell + '">Setting</th><th style="' + headCell + '">This unit</th><th style="' + headCell + '">Program value</th></tr></thead>';
    var groupHtml = table.groups
      .map(function (group) {
        var body = group.rows.length
          ? group.rows
              .map(function (row) {
                return (
                  '<tr data-bk-setting-row><td style="' + cell + '" title="' + _escHtml(row.key) + '">' + _escHtml(row.label) + '</td><td style="' + cell + '">' + withUnit(row.value, group.unit) + (row.changed ? '' : ' (program value)') +
                  '</td><td style="' + cell + '">' + withUnit(row.programValue, group.unit) + '</td></tr>'
                );
              })
              .join('')
          : '<tr><td colspan="3" style="' + cell + '">The program ' + _escHtml(programName || '') + ' has no setting of this group, and none is saved on this unit.</td></tr>';
        return '<div style="font-weight:600;margin:8px 0 2px;color:var(--text)">' + _escHtml(group.title) + '</div><table style="border-collapse:collapse;font-size:12px;width:100%">' + head + '<tbody>' + body + '</tbody></table>';
      })
      .join('');
    var otherHtml = table.other.length
      ? '<details style="margin-top:8px"><summary style="cursor:pointer;color:var(--accent);font-weight:600">Other changed settings (' + table.other.length.toLocaleString() + ')</summary>' +
        '<table style="border-collapse:collapse;font-size:12px;width:100%;margin-top:4px">' + head + '<tbody>' +
        table.other
          .map(function (row) {
            return '<tr data-bk-setting-row><td style="' + cell + ';word-break:break-all">' + _escHtml(row.key) + '</td><td style="' + cell + ';word-break:break-all">' + withUnit(row.value, '') + '</td><td style="' + cell + ';word-break:break-all">' + withUnit(row.programValue, '') + '</td></tr>';
          })
          .join('') +
        '</tbody></table></details>'
      : '<div style="margin-top:8px;color:var(--text)">No other setting is changed on this unit.</div>';
    return groupHtml + otherHtml;
  }

  /** "12/22/2025 6:54:04 AM" (as the log writes it) -> "Dec 22, 2025, 6:54 AM", from the iso text that the log parser makes. */
  function logTimeText(iso) {
    var m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(String(iso));
    if (!m) return String(iso);
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var hour = +m[4] % 12 || 12;
    return months[+m[2] - 1] + ' ' + +m[3] + ', ' + m[1] + ', ' + hour + ':' + m[5] + ' ' + (+m[4] < 12 ? 'AM' : 'PM');
  }

  /** The log writes a line end, a tab and the narrow space of a time as codes (\\000d\\000a, \\0009, \\202f). Those four codes only: no other code is in the log. */
  function plainLogText(text) {
    return String(text === null || text === undefined ? '' : text)
      .replace(/\\000d\\000a/gi, '\n')
      .replace(/\\000[da]/gi, '\n')
      .replace(/\\0009|\\202f/gi, ' ');
  }
  /** A record of an alarm that an operator acknowledged or deleted: it changes nothing on the unit. */
  var ALARM_RECORD = /^(Acknowledged|Deleted) "[^"]*" alarm\b/;

  /** The operator changes of one unit, newest first, and apart from them the alarm records. result = the answer of the reader { location, shared, rows }. -> { shared, events: [{ iso, when, what, details, operator }], alarms: [same], unread } */
  function changeListOf(result) {
    var head = ['Date', 'Description', 'Details', 'Location', 'Operator'];
    var parsed = AuditLog.parseRows([head].concat(result.rows || []));
    var events = (parsed.events || [])
      .map(function (event, order) { return { iso: event.iso, when: logTimeText(event.iso), what: plainLogText(event.desc), details: plainLogText(event.details), operator: event.op, order: order }; })
      .sort(function (a, b) { return a.iso < b.iso ? 1 : a.iso > b.iso ? -1 : b.order - a.order; });
    var isAlarm = function (event) { return ALARM_RECORD.test(event.what); };
    return {
      location: result.location,
      shared: result.shared || 0,
      events: events.filter(function (event) { return !isAlarm(event); }),
      alarms: events.filter(isAlarm),
      unread: (result.rows || []).length - events.length,
    };
  }

  function changeListHtml(list) {
    if (list.shared > 1) return '<div style="color:var(--text);margin-top:4px">' + list.shared.toLocaleString() + ' units of the backup have the exact location ' + _escHtml(list.location) + '. The log cannot say which unit a record belongs to, so no list is shown.</div>';
    if (!list.events.length && !list.alarms.length && !list.unread) return '<div style="color:var(--text);margin-top:4px">The log of the backup holds no record for the exact location ' + _escHtml(list.location) + '.</div>';
    var cell = 'padding:2px 12px 2px 0;vertical-align:top;color:var(--text)';
    var headCell = 'padding:2px 12px 2px 0;text-align:left;color:var(--text3)';
    var tableOf = function (events) {
      return (
        '<table style="border-collapse:collapse;font-size:12px;width:100%;margin-top:4px"><thead><tr><th style="' + headCell + '">Date and time</th><th style="' + headCell + '">What changed</th><th style="' + headCell + '">Operator</th></tr></thead><tbody>' +
        events
          .map(function (event) {
            return (
              '<tr data-bk-change-row><td style="' + cell + ';white-space:nowrap">' + _escHtml(event.when) + '</td><td style="' + cell + ';word-break:break-word"><b style="white-space:pre-line">' + _escHtml(event.what) + '</b>' +
              (event.details ? '<div style="white-space:pre-wrap">' + _escHtml(event.details) + '</div>' : '') + '</td><td style="' + cell + '">' + _escHtml(event.operator) + '</td></tr>'
            );
          })
          .join('') +
        '</tbody></table>'
      );
    };
    return (
      '<div style="color:var(--text);margin-top:4px" data-bk-change-count>' + (list.events.length ? plural(list.events.length, 'record', 'records') + ', newest first.' : 'No operator change is in the log for this unit.') + (list.unread ? ' ' + list.unread.toLocaleString() + ' more records have a date that could not be read and are not shown.' : '') + '</div>' +
      (list.events.length ? tableOf(list.events) : '') +
      (list.alarms.length
        ? '<details style="margin-top:8px" data-bk-change-alarms><summary style="cursor:pointer;color:var(--accent);font-weight:600">Alarms acknowledged or deleted (' + list.alarms.length.toLocaleString() + ')</summary>' + tableOf(list.alarms) + '</details>'
        : '')
    );
  }

  // The compare list. Units of one building and one program (5 units or more) are compared with each other; a unit that differs from most of them gets a line.
  function effectiveSetting(entry, programValues, groupId, field) {
    var own = findSetting(entry.saved, groupId, field);
    if (own) return own.value;
    var base = findSetting((programValues || {})[entry.program], groupId, field);
    return base ? base.value : null;
  }
  /** The heating maximum against the cooling maximum, on the values as they are shown: 'Above', 'Equal' or 'Below'. */
  function airflowRelation(heat, cool) {
    if (numberText(heat) === numberText(cool)) return 'Equal';
    return Number(heat) > Number(cool) ? 'Above' : 'Below';
  }
  /** The value that more than half of the entries share: { key, count } or null. entries = [{ key }]. */
  function majorityOf(entries) {
    var counts = {};
    entries.forEach(function (entry) { counts[entry.key] = (counts[entry.key] || 0) + 1; });
    var best = null;
    Object.keys(counts).forEach(function (key) {
      if (!best || counts[key] > best.count) best = { key: key, count: counts[key] };
    });
    return best && best.count * 2 > entries.length ? best : null;
  }
  /** The compare list. units = the lines of units.jsonl; records = { ref: { program, saved } } (settings-small.jsonl); programValues = { program: { key: value } } (the reader). -> { lines, groups: [{ building, program, units }], missing } */
  function compareSettings(units, records, programValues) {
    var out = { lines: [], groups: [], missing: 0 };
    var groups = {};
    units.forEach(function (unit) {
      var record = records[unit.ref];
      if (!record) {
        out.missing++;
        return;
      }
      var key = (unit.building || '') + '\n' + (record.program || '');
      (groups[key] = groups[key] || []).push({ unit: unit, program: record.program, saved: record.saved || {} });
    });
    Object.keys(groups).forEach(function (key) {
      var members = groups[key];
      if (members.length < COMPARE_MIN_UNITS) return;
      var building = members[0].unit.building || NO_BUILDING;
      var program = members[0].program || '';
      out.groups.push({ building: building, program: program, units: members.length });
      var add = function (member, order, setting, thisUnit, majority, total, mostText) {
        out.lines.push({ building: building, program: program, unitRef: member.unit.ref, unit: unitLabel(member.unit), order: order, setting: setting, thisUnit: thisUnit, most: majority.count.toLocaleString() + ' of ' + total.toLocaleString() + ' units: ' + mostText });
      };
      var order = 0;
      // Airflow setup: only the relation of the heating maximum to the cooling maximum, and an occupied minimum of 0 or empty.
      var hasAirflow = members.filter(function (member) {
        return SETTING_GROUPS[0].fields.some(function (pair) { return effectiveSetting(member, programValues, 'airflow', pair[0]) !== null; });
      });
      var relation = hasAirflow
        .map(function (member) {
          var heat = effectiveSetting(member, programValues, 'airflow', 'max_heat');
          var cool = effectiveSetting(member, programValues, 'airflow', 'max_cool');
          if (heat === null || cool === null || !isFinite(Number(heat)) || !isFinite(Number(cool)) || String(heat).trim() === '' || String(cool).trim() === '') return null;
          var word = airflowRelation(heat, cool);
          return { member: member, key: word, heat: numberText(heat), cool: numberText(cool) };
        })
        .filter(Boolean);
      var relationMost = majorityOf(relation);
      if (relationMost) {
        relation.filter(function (entry) { return entry.key !== relationMost.key; }).forEach(function (entry) {
          add(entry.member, order, 'Heating maximum against cooling maximum', entry.key + ' (' + entry.heat + ' CFM against ' + entry.cool + ' CFM)', relationMost, relation.length, relationMost.key);
        });
      }
      order++;
      var minimum = hasAirflow.map(function (member) {
        var value = effectiveSetting(member, programValues, 'airflow', 'occ_min');
        var empty = value === null || String(value).trim() === '' || Number(value) === 0;
        return { member: member, key: empty ? '0 or empty' : 'More than 0', shown: empty ? (value === null || String(value).trim() === '' ? 'Empty' : '0 CFM') : numberText(value) + ' CFM' };
      });
      var minimumMost = majorityOf(minimum);
      if (minimumMost) {
        minimum.filter(function (entry) { return entry.key !== minimumMost.key; }).forEach(function (entry) {
          add(entry.member, order, 'Occupied minimum', entry.shown, minimumMost, minimum.length, minimumMost.key);
        });
      }
      order++;
      // Temperature set points: the value of the unit against the value of most units.
      SETTING_GROUPS[1].fields.forEach(function (pair) {
        var entries = members
          .map(function (member) {
            var value = effectiveSetting(member, programValues, 'temperature', pair[0]);
            return value === null || String(value).trim() === '' ? null : { member: member, key: numberText(value) };
          })
          .filter(Boolean);
        var most = majorityOf(entries);
        if (most) {
          entries.filter(function (entry) { return entry.key !== most.key; }).forEach(function (entry) {
            add(entry.member, order, pair[1], entry.key + ' ' + SETTING_GROUPS[1].unit, most, entries.length, most.key + ' ' + SETTING_GROUPS[1].unit);
          });
        }
        order++;
      });
    });
    var natural = function (a, b) { return a.localeCompare(b, 'en', { numeric: true }); };
    out.lines.sort(function (a, b) { return natural(a.building, b.building) || natural(a.unit, b.unit) || a.order - b.order; });
    out.groups.sort(function (a, b) { return natural(a.building, b.building) || natural(a.program, b.program); });
    return out;
  }

  /** The relation of the heating maximum to the cooling maximum for the units of one building (the numbers the review of the airflow shows): { withCooling, above, equal, below }. */
  function airflowRelationCounts(units, records, programValues, building) {
    var out = { withCooling: 0, above: 0, equal: 0, below: 0 };
    units.forEach(function (unit) {
      var record = records[unit.ref];
      if (!record || unit.building !== building) return;
      var cool = effectiveSetting({ program: record.program, saved: record.saved || {} }, programValues, 'airflow', 'max_cool');
      var heat = effectiveSetting({ program: record.program, saved: record.saved || {} }, programValues, 'airflow', 'max_heat');
      if (cool === null || String(cool).trim() === '' || !isFinite(Number(cool))) return;
      out.withCooling++;
      if (heat === null || String(heat).trim() === '' || !isFinite(Number(heat))) return;
      out[airflowRelation(heat, cool).toLowerCase()]++;
    });
    return out;
  }

  var COMPARE_COLUMNS = ['Building', 'Program', 'Area and room', 'Setting', 'This unit', 'Most units'];

  /** The sheet of the compare list: the same lines and columns as the window. ExcelJS is passed in (as in ecBuildWorkbook of the Checklist). */
  function compareWorkbook(ExcelJSLib, lines) {
    var workbook = new ExcelJSLib.Workbook();
    var sheet = workbook.addWorksheet('Compare settings', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.addRow(COMPARE_COLUMNS);
    lines.forEach(function (line) {
      sheet.addRow([line.building, line.program, line.unit, line.setting, line.thisUnit, line.most]);
    });
    sheet.getRow(1).font = { bold: true };
    [28, 26, 40, 34, 36, 30].forEach(function (width, index) {
      sheet.getColumn(index + 1).width = width;
      sheet.getColumn(index + 1).alignment = { vertical: 'top', wrapText: true };
    });
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, sheet.rowCount), column: COMPARE_COLUMNS.length } };
    return workbook;
  }

  /** Units of one name against the rows of one name (one building). Area settles a shared name only when exactly one unit and one row have that area. */
  function matchOneName(units, rowsOfName, out) {
    var unitsLeft = units.slice();
    var rowsLeft = rowsOfName.slice();
    if (unitsLeft.length === 1 && rowsLeft.length === 1) {
      out.matched.push({ unit: unitsLeft[0], row: rowsLeft[0] });
      return;
    }
    var areaOfRow = function (row) {
      return row.bacnetLocation ? BasDiff.areaParts(row.bacnetLocation).map(normal).join('/') : null;
    };
    var areaOfUnit = function (unit) {
      return BasDiff.areaParts(unitLocation(unit)).map(normal).join('/');
    };
    var areas = {};
    unitsLeft.forEach(function (unit) { areas[areaOfUnit(unit)] = true; });
    Object.keys(areas).forEach(function (area) {
      var us = unitsLeft.filter(function (unit) { return areaOfUnit(unit) === area; });
      var rs = rowsLeft.filter(function (row) { return areaOfRow(row) === area; });
      if (us.length === 1 && rs.length === 1) {
        out.matched.push({ unit: us[0], row: rs[0] });
        unitsLeft = unitsLeft.filter(function (unit) { return unit !== us[0]; });
        rowsLeft = rowsLeft.filter(function (row) { return row !== rs[0]; });
      }
    });
    if (unitsLeft.length && rowsLeft.length) out.several.push({ name: units[0].name, units: unitsLeft, rows: rowsLeft });
    else if (unitsLeft.length) unitsLeft.forEach(function (unit) { out.notInMatrix.push(unit); });
    else rowsLeft.forEach(function (row) { out.notInBackup.push(row); });
  }

  /**
   * The review of an import. input = { units, rows (every Equipment Matrix row, sub programs too: the backup holds them as units), buildingMap, airStore (en_bas_airsource_<pid>), fromText }.
   * Nothing is written. -> { buildings, matched [{unit,row}], several [{name,units,rows}], notInMatrix [unit], notInProject (units), notInBackup [row],
   *   areas { fill [{row,unit,location}], equal, different [{row,unit,location}] },
   *   air { added [{row,unit,source}], changed [{row,unit,source,was}], same, two [{row,unit,names}], notInBuilding [{row,unit,source}], oneWay, changes { rowId: { source, from } } } }
   */
  function plan(input) {
    var rows = (input.rows || []).filter(Boolean);
    var buildingMap = input.buildingMap || {};
    var rowsBy = groupBy(rows, function (row) { return row.building || ''; });
    var unitsBy = groupBy(input.units || [], function (unit) { return unit.building || ''; });
    var out = { buildings: [], matched: [], several: [], notInMatrix: [], notInProject: 0, notInBackup: [], areas: { fill: [], equal: 0, different: [] }, air: null };
    Object.keys(unitsBy)
      .sort()
      .forEach(function (backupName) {
        var group = unitsBy[backupName];
        var target = buildingMap[backupName] || '';
        out.buildings.push({ name: backupName, unitCount: group.length, matrixName: target });
        if (!backupName || !target || !rowsBy[target]) {
          out.notInProject += group.length;
          return;
        }
        var unitsOfName = groupBy(group, function (unit) { return normal(unit.name); });
        var rowsOfName = groupBy(rowsBy[target], function (row) { return normal(row.equipName); });
        Object.keys(unitsOfName).forEach(function (key) {
          if (!rowsOfName[key]) unitsOfName[key].forEach(function (unit) { out.notInMatrix.push(unit); });
          else matchOneName(unitsOfName[key], rowsOfName[key], out);
        });
        Object.keys(rowsOfName).forEach(function (key) {
          if (!unitsOfName[key]) rowsOfName[key].forEach(function (row) { out.notInBackup.push(row); });
        });
      });
    // A row that two units claim (two backup buildings on one matrix building) is proof for neither.
    var claims = groupBy(out.matched, function (pair) { return pair.row.id; });
    Object.keys(claims).forEach(function (rowId) {
      if (claims[rowId].length < 2) return;
      out.matched = out.matched.filter(function (pair) { return pair.row.id !== rowId; });
      out.several.push({ name: claims[rowId][0].unit.name, units: claims[rowId].map(function (pair) { return pair.unit; }), rows: [claims[rowId][0].row] });
    });
    out.matched.forEach(function (pair) {
      var location = unitLocation(pair.unit);
      var item = { row: pair.row, unit: pair.unit, location: location };
      if (!pair.row.bacnetLocation) out.areas.fill.push(item);
      else if (sameLocation(pair.row.bacnetLocation, location)) out.areas.equal++;
      else out.areas.different.push(item);
    });
    out.air = planAir(out.matched, rows, input.airStore, input.fromText || '');
    return out;
  }

  function planAir(matched, rows, airStore, fromText) {
    var unitOfRow = {};
    var incoming = [];
    var air = { added: [], changed: [], same: 0, two: [], notInBuilding: [], unmatched: [], oneWay: 0, changes: {} };
    matched.forEach(function (pair) {
      unitOfRow[pair.row.id] = pair.unit;
      var handlers = pair.unit.airHandlers || [];
      if (handlers.length > 1) {
        air.two.push({ row: pair.row, unit: pair.unit, names: handlers.map(function (handler) { return handler.name; }) });
        return;
      }
      if (handlers.length === 1) {
        if (pair.unit.airHandlerAgree === false) air.oneWay++;
        incoming.push({ rowId: pair.row.id, building: '', unit: '', source: handlers[0].name });
      }
    });
    var planned = AirSource.planImport(rows, airStore, incoming, fromText, '');
    var notIn = {};
    planned.notInBuilding.forEach(function (item) {
      notIn[item.row.id] = true;
      air.notInBuilding.push({ row: item.row, unit: unitOfRow[item.row.id], source: item.source });
    });
    var wrap = function (item) {
      return { row: item.row, unit: unitOfRow[item.row.id], source: item.source, was: item.was };
    };
    air.added = planned.added.filter(function (item) { return !notIn[item.row.id]; }).map(wrap);
    air.changed = planned.changed.filter(function (item) { return !notIn[item.row.id]; }).map(wrap);
    air.same = planned.same.length;
    air.unmatched = planned.unmatched;
    Object.keys(planned.changes).forEach(function (rowId) {
      if (!notIn[rowId]) air.changes[rowId] = planned.changes[rowId];
    });
    return air;
  }

  /** The air handler changes to save: every new link, and the changed links the user ticked (tickedRowIds: { rowId: true }). */
  function airChangesToSave(review, tickedRowIds) {
    var changes = {};
    var changedIds = {};
    review.air.changed.forEach(function (item) { changedIds[item.row.id] = true; });
    Object.keys(review.air.changes).forEach(function (rowId) {
      if (!changedIds[rowId] || (tickedRowIds && tickedRowIds[rowId])) changes[rowId] = review.air.changes[rowId];
    });
    return changes;
  }

  /** Puts the path of the backup on every matched row whose bacnetLocation is EMPTY (in place, rows of the loaded matrix). -> number of rows filled. */
  function fillLocations(rows, review) {
    var byId = {};
    rows.forEach(function (row) { byId[row.id] = row; });
    var count = 0;
    review.areas.fill.forEach(function (item) {
      var row = byId[item.row.id];
      if (row && !row.bacnetLocation) {
        row.bacnetLocation = item.location;
        count++;
      }
    });
    return count;
  }

  /* ── the record ─────────────────────────────────────────────────────────────────────────────────────────── */

  /**
   * The record with this backup added (the record of another server is kept as it is). args = { header (pack-info _header), file, now (ISO), by, buildingMap,
   * review (plan result), unitNames: { ref: name }, pictureCounts: { ref: { graphic, program } }, trendCounts: { ref: n } (trendCountsOf; absent when the pack has no trend-points.csv) }.
   */
  function withBackup(record, args) {
    var servers = {};
    Object.keys((record && record.servers) || {}).forEach(function (name) { servers[name] = record.servers[name]; });
    var programs = [];
    var controllers = [];
    var indexIn = function (list, value) {
      var at = list.indexOf(value);
      if (at < 0) {
        list.push(value);
        at = list.length - 1;
      }
      return at;
    };
    var units = {};
    args.review.matched.forEach(function (pair) {
      var unit = pair.unit;
      var counts = (args.pictureCounts && args.pictureCounts[unit.ref]) || {};
      var one = { ref: unit.ref };
      if (unit.program) one.program = indexIn(programs, unit.program);
      if (unit.controller) one.controller = indexIn(controllers, unit.controller);
      var sensors = (unit.occupancySources || [])
        .map(function (source) { return (args.unitNames && args.unitNames[source.unit]) || source.unit.replace(/^#/, ''); })
        .filter(function (name, i, all) { return all.indexOf(name) === i; });
      if (sensors.length) one.occupancy = sensors;
      if (unit.notes) one.notes = unit.notes;
      if (counts.graphic) one.graphics = counts.graphic;
      if (counts.program) one.logic = counts.program;
      if (args.trendCounts) one.trendPoints = args.trendCounts[unit.ref] || 0;
      units[pair.row.id] = one;
    });
    var map = {};
    Object.keys(args.buildingMap || {}).forEach(function (name) { if (name) map[name] = args.buildingMap[name]; });
    servers[args.header.server] = {
      backupDate: args.header.backupDate,
      backupLocal: args.header.backupLocal,
      file: args.file,
      importedAt: args.now,
      by: args.by || '',
      buildingMap: map,
      programs: programs,
      controllers: controllers,
      units: units,
    };
    return { v: 1, servers: servers };
  }

  /** True when two records hold the same facts (the time and the user of the import are not compared). */
  function sameFacts(recordA, recordB) {
    var strip = function (record) {
      var servers = {};
      Object.keys((record && record.servers) || {}).forEach(function (name) {
        var copy = Object.assign({}, record.servers[name]);
        delete copy.importedAt;
        delete copy.by;
        servers[name] = copy;
      });
      return JSON.stringify(servers);
    };
    return strip(recordA) === strip(recordB);
  }

  /** The backup facts of one matrix row: the newest server that holds it. null when no backup holds the row. */
  function factsOf(record, rowId) {
    var servers = (record && record.servers) || {};
    var names = Object.keys(servers).filter(function (name) { return servers[name].units && servers[name].units[rowId]; });
    if (!names.length) return null;
    names.sort(function (a, b) { return servers[a].backupDate < servers[b].backupDate ? 1 : -1; });
    var server = servers[names[0]];
    var unit = server.units[rowId];
    return {
      server: names[0],
      backupDate: server.backupDate,
      dateText: dateText(server.backupDate),
      file: server.file,
      ref: unit.ref,
      program: unit.program !== undefined ? server.programs[unit.program] : '',
      controller: unit.controller !== undefined ? server.controllers[unit.controller] : '',
      occupancy: unit.occupancy || [],
      notes: unit.notes || '',
      // The counts are numbers: a text in a shared record can never reach the page as HTML.
      graphics: Number(unit.graphics) || 0,
      logic: Number(unit.logic) || 0,
      trendPoints: unit.trendPoints === undefined ? null : Number(unit.trendPoints) || 0, // null: the record was imported before the counts existed
    };
  }

  /** True when the backup file was imported into this record. */
  function isImported(record, fileName) {
    var servers = (record && record.servers) || {};
    return Object.keys(servers).some(function (name) { return servers[name].file === fileName; });
  }

  /* ── screens (browser only) ─────────────────────────────────────────────────────────────────────────────── */
  // The reader is the one of the trend zip loader (BT_TZ_READER_URL, app/bas-trends.js), on this PC only (btTzLoaderAvailable).
  var _bk = { list: null, packs: {}, session: null, pollTimer: null };
  var DIALOG_ID = 'bk-dialog';

  function readerUrl() {
    return typeof BT_TZ_READER_URL === 'string' ? BT_TZ_READER_URL : 'http://127.0.0.1:8899';
  }
  function readerAvailable() {
    return typeof btTzLoaderAvailable === 'function' && btTzLoaderAvailable();
  }
  function readerFetch(pathAndQuery, options) {
    return fetch(readerUrl() + pathAndQuery, options).then(function (response) {
      if (!response.ok) throw new Error('The reader answered ' + response.status);
      return response;
    });
  }

  /** The full backups the reader lists: { files, down }. Never rejects: a reader that is not running is "down". */
  function listBackups() {
    if (!readerAvailable()) return Promise.resolve({ files: [], down: true });
    return readerFetch('/backup/list')
      .then(function (response) { return response.json(); })
      .then(function (body) {
        _bk.list = { files: body.files || [], down: false };
        return _bk.list;
      })
      .catch(function () {
        _bk.list = { files: [], down: true };
        return _bk.list;
      });
  }

  /** The newest backup of the list (by the date in its name, else by its file time). */
  function newestOf(files) {
    return (files || []).slice().sort(function (a, b) {
      var da = dateOfFileName(a.name) || '';
      var db = dateOfFileName(b.name) || '';
      return da === db ? b.mtime - a.mtime : da < db ? 1 : -1;
    })[0] || null;
  }

  function dateOfFile(file) {
    return (file.pack && file.pack.info && file.pack.info._header && file.pack.info._header.backupDate) || dateOfFileName(file.name) || '';
  }

  /** The button "WebCTRL backup" beside "Import CSVs", and one line when the newest backup is not imported yet. Only on this PC and only when the reader lists a backup. */
  function mountButton(pid) {
    if (!document.getElementById('em-backup-slot')) return Promise.resolve();
    return listBackups().then(function (list) {
      var slot = document.getElementById('em-backup-slot');
      if (!slot) return;
      var newest = newestOf(list.files);
      if (!newest) {
        slot.innerHTML = '';
        return;
      }
      var imported = isImported(sget(KEY_PREFIX + pid, null), newest.name);
      slot.innerHTML =
        '<button id="em-backup-btn" class="btn btn-ghost btn-sm" type="button" data-bk-open="' + _escHtml(pid) + '" title="Read the WebCTRL backup of this server. You see what it changes before anything is saved." style="height:28px;font-size:11px">WebCTRL backup</button>' +
        (imported ? '' : '<span id="em-backup-line" style="font-size:11px;color:var(--amber);font-weight:600;margin-left:6px">WebCTRL backup of ' + _escHtml(dateText(dateOfFile(newest))) + ' found, not imported yet</span>');
    });
  }

  function dialog(title, body, foot) {
    _ecAirShow(DIALOG_ID, _ecAirDialogHtml(DIALOG_ID, title, body, foot));
  }
  function closeDialog() {
    var box = document.getElementById(DIALOG_ID);
    if (box) box.remove();
    if (_bk.pollTimer) clearTimeout(_bk.pollTimer);
    _bk.pollTimer = null;
    _bk.session = null;
  }
  var CLOSE_BUTTON = '<button type="button" class="btn btn-ghost btn-sm" data-bk-cancel>Close</button>';
  var NOTE_STYLE = 'margin:0 0 8px;color:var(--text)';
  var WARN_STYLE = 'margin:0 0 8px;color:var(--amber);font-weight:600';

  /** Opens the review of the newest backup. When it has no pack yet the reader builds it first (about two minutes); the page stays usable. */
  function open(pid) {
    dialog('WebCTRL backup', '<p style="' + NOTE_STYLE + '">Looking for the WebCTRL backup...</p>', CLOSE_BUTTON);
    _bk.session = { pid: pid, stage: 'list' };
    return listBackups().then(function (list) {
      if (!document.getElementById(DIALOG_ID)) return;
      var newest = newestOf(list.files);
      if (!newest) return dialog('WebCTRL backup', '<p style="' + NOTE_STYLE + '">The reader does not list a WebCTRL backup. Start the reader on this PC and put the full backup file in its backup folder.</p>', CLOSE_BUTTON);
      return step(pid, newest);
    });
  }

  function step(pid, file) {
    if (!document.getElementById(DIALOG_ID)) return;
    var pack = file.pack || { state: 'none' };
    var where = '<p style="' + NOTE_STYLE + '">Backup file <b>' + _escHtml(file.name) + '</b>.</p>';
    if (pack.state === 'ready') return loadReview(pid, file);
    if (pack.state === 'failed') {
      return dialog('WebCTRL backup', where + '<p style="' + WARN_STYLE + '">The backup could not be read: ' + _escHtml(pack.message || 'no message') + '</p>', CLOSE_BUTTON + '<button type="button" class="btn btn-ghost btn-sm" data-bk-build="' + _escHtml(file.name) + '" style="font-weight:700">Try again</button>');
    }
    if (pack.state === 'none') {
      return readerFetch('/backup/build?name=' + encodeURIComponent(file.name), { method: 'POST' }).then(
        function () { poll(pid, file.name); },
        function () { dialog('WebCTRL backup', where + '<p style="' + WARN_STYLE + '">The reader could not start the read.</p>', CLOSE_BUTTON); }
      );
    }
    dialog('WebCTRL backup', where + '<p style="' + NOTE_STYLE + '">Reading the backup: <b>' + (pack.seconds || 0) + ' seconds</b> so far. This takes about two minutes. You can close this window and keep working: the read goes on, and you open "WebCTRL backup" again when it is done.</p><p style="' + NOTE_STYLE + '">' + _escHtml(pack.message || '') + '</p>', CLOSE_BUTTON);
    poll(pid, file.name);
  }

  function poll(pid, name) {
    if (_bk.pollTimer) clearTimeout(_bk.pollTimer);
    _bk.pollTimer = setTimeout(function () {
      if (!document.getElementById(DIALOG_ID)) return;
      listBackups().then(function (list) {
        var file = (list.files || []).filter(function (one) { return one.name === name; })[0];
        if (file) step(pid, file);
      });
    }, 2000);
  }

  /** The pack of a backup: { file, info, units, unitNames, pictures } (read once, kept while the page is open). */
  function loadPack(file) {
    var key = file.name + '|' + file.size + '|' + file.mtime;
    if (_bk.packs[key]) return Promise.resolve(_bk.packs[key]);
    var text = function (name) {
      return readerFetch('/backup/pack?name=' + encodeURIComponent(file.name) + '&file=' + encodeURIComponent(name)).then(function (response) { return response.text(); });
    };
    // An older pack may hold no trend-points.csv: the counts are then missing (null), never made up.
    var trendText = text('trend-points.csv').catch(function () { return null; });
    return Promise.all([text('pack-info.json'), text('units.jsonl'), text('picture-list.csv'), trendText]).then(function (texts) {
      var units = parseJsonl(texts[1]).records;
      var unitNames = {};
      units.forEach(function (unit) { unitNames[unit.ref] = unit.name; });
      var pack = { file: file, info: JSON.parse(texts[0]), units: units, unitNames: unitNames, pictures: parsePictures(csvParseText(texts[2]), ecPictureKind), trendCounts: texts[3] === null ? null : trendCountsOf(parseTrendPoints(csvParseText(texts[3]))) };
      _bk.packs[key] = pack;
      return pack;
    });
  }

  function matrixBuildingNames(rows) {
    var seen = {};
    rows.forEach(function (row) {
      if (row && row.building) seen[row.building] = true;
    });
    return Object.keys(seen).sort(function (a, b) { return a.localeCompare(b); });
  }

  function fromTextOf(pack) {
    return 'WebCTRL backup of ' + dateText(pack.info._header.backupDate);
  }

  function loadReview(pid, file) {
    var data = emLoadMatrix(pid);
    if (!data) return dialog('WebCTRL backup', '<p style="' + NOTE_STYLE + '">The Equipment Matrix is not loaded yet. Try again in a moment.</p>', CLOSE_BUTTON);
    return loadPack(file).then(
      function (pack) {
        if (!document.getElementById(DIALOG_ID)) return;
        var header = pack.info._header;
        var record = sget(KEY_PREFIX + pid, null);
        var saved = (record && record.servers && record.servers[header.server] && record.servers[header.server].buildingMap) || null;
        var proposal = proposeBuildingMap(pack.units, data.rows, { matchName: btMatchBuildingName });
        var matrixNames = matrixBuildingNames(data.rows);
        var map = {};
        Object.keys(proposal.map).forEach(function (name) {
          map[name] = saved && saved[name] !== undefined && matrixNames.indexOf(saved[name]) >= 0 ? saved[name] : proposal.map[name];
        });
        _bk.session = { pid: pid, stage: 'review', pack: pack, map: map, proposal: proposal, ticked: {}, matrixNames: matrixNames, review: null };
        renderReview();
      },
      function () {
        dialog('WebCTRL backup', '<p style="' + WARN_STYLE + '">The pack files could not be read from the reader.</p>', CLOSE_BUTTON);
      }
    );
  }

  function currentReview() {
    var session = _bk.session;
    var data = emLoadMatrix(session.pid);
    return plan({ units: session.pack.units, rows: data.rows, buildingMap: session.map, airStore: sget(EC_AIR_KEY + session.pid, null), fromText: fromTextOf(session.pack) });
  }

  function listHtml(attribute, items) {
    if (!items.length) return '';
    return (
      '<details style="margin:0 0 8px 0;color:var(--text)"><summary style="cursor:pointer;color:var(--accent);font-weight:600">Show the list</summary>' +
      '<ul ' + attribute + ' style="margin:4px 0 0 18px;max-height:180px;overflow:auto">' +
      items.map(function (text) { return '<li>' + _escHtml(text) + '</li>'; }).join('') +
      '</ul></details>'
    );
  }
  function para(html) {
    return '<p style="' + NOTE_STYLE + '">' + html + '</p>';
  }
  function heading(text) {
    return '<div style="font-weight:700;margin:12px 0 6px;color:var(--text)">' + _escHtml(text) + '</div>';
  }
  function rowLabel(row) {
    return (row.bacnetLocation ? BasDiff.areaParts(row.bacnetLocation).join(' / ') + ' > ' : '') + row.equipName;
  }
  function plural(n, one, many) {
    return n.toLocaleString() + ' ' + (n === 1 ? one : many);
  }

  /** The numbers of the review (the screen, the test and the report read the same object). */
  function reviewCounts(review) {
    return {
      matched: review.matched.length,
      severalUnits: review.several.reduce(function (sum, group) { return sum + group.units.length; }, 0),
      notInMatrix: review.notInMatrix.length,
      notInBackup: review.notInBackup.length,
      notInProject: review.notInProject,
      fill: review.areas.fill.length,
      equal: review.areas.equal,
      different: review.areas.different.length,
      airAdded: review.air.added.length,
      airChanged: review.air.changed.length,
      airSame: review.air.same,
      airTwo: review.air.two.length,
      airNotInBuilding: review.air.notInBuilding.length,
    };
  }

  function renderReview() {
    var session = _bk.session;
    if (!session || session.stage !== 'review') return;
    var header = session.pack.info._header;
    var review = currentReview();
    session.review = review;
    var counts = reviewCounts(review);
    var option = function (value, label, selected) {
      return '<option value="' + _escHtml(value) + '"' + (selected ? ' selected' : '') + '>' + _escHtml(label) + '</option>';
    };
    var buildingRows = review.buildings
      .map(function (building) {
        var choose = building.name
          ? '<select data-bk-building="' + _escHtml(building.name) + '" aria-label="Building in this project for ' + _escHtml(building.name) + '" style="font-size:12px;padding:3px 6px;background:var(--s2);border:1px solid var(--border);color:var(--text);border-radius:4px;max-width:100%">' +
            option('', 'Not in this project', !building.matrixName) +
            session.matrixNames.map(function (name) { return option(name, name, name === building.matrixName); }).join('') +
            '</select>'
          : 'Not in this project';
        return '<tr><td style="padding:2px 6px 2px 0">' + _escHtml(building.name || NO_BUILDING) + '</td><td style="padding:2px 6px;text-align:center">' + building.unitCount.toLocaleString() + '</td><td style="padding:2px 0">' + choose + '</td></tr>';
      })
      .join('');
    var airChanged = review.air.changed
      .map(function (item) {
        return (
          '<label style="display:block;margin:2px 0"><input type="checkbox" data-bk-tick="' + _escHtml(item.row.id) + '"' + (session.ticked[item.row.id] ? ' checked' : '') + '> ' +
          _escHtml(unitLabel(item.unit) + ': ' + item.was + ' -> ' + item.source) + '</label>'
        );
      })
      .join('');
    var severalText = review.several.map(function (group) {
      return group.name + ': ' + plural(group.units.length, 'unit', 'units') + ' in the backup (' + group.units.map(function (unit) { return unitArea(unit) || 'building level'; }).join(', ') + '), ' + plural(group.rows.length, 'row', 'rows') + ' in the matrix';
    });
    var body =
      para('<b>Server ' + _escHtml(header.server) + '.</b> State of the server on ' + _escHtml(dateText(header.backupDate)) + ' (' + _escHtml(header.backupLocal) + '). Nothing is saved until you press Import. A unit of the backup is never added to the Equipment Matrix, and no value of the matrix is replaced.') +
      heading('Buildings') +
      '<table style="border-collapse:collapse;color:var(--text);width:100%"><thead><tr><th style="text-align:left;padding:2px 6px 2px 0">Building in the backup</th><th style="padding:2px 6px">Units</th><th style="text-align:left;padding:2px 0">Building in this project</th></tr></thead><tbody>' + buildingRows + '</tbody></table>' +
      heading('Units') +
      para('<b>Matched to one row: ' + counts.matched.toLocaleString() + '.</b>') +
      para('<b>Matched to several rows: ' + plural(counts.severalUnits, 'unit', 'units') + '.</b> A name that is on more than one unit, and nothing else that is equal settles it. These are listed, not set.') +
      listHtml('data-bk-several', severalText) +
      para('<b>In the backup, not in the matrix: ' + counts.notInMatrix.toLocaleString() + '.</b> These are listed, not added.') +
      listHtml('data-bk-notinmatrix', review.notInMatrix.map(unitLabel)) +
      para('<b>In the matrix, not in the backup: ' + counts.notInBackup.toLocaleString() + '.</b> These rows stay as they are.') +
      listHtml('data-bk-notinbackup', review.notInBackup.map(function (row) { return row.building + ' / ' + rowLabel(row); })) +
      (counts.notInProject ? para('Units of backup buildings that are not in this project: ' + counts.notInProject.toLocaleString() + '.') : '') +
      heading('Areas') +
      para('<b>Get an area: ' + counts.fill.toLocaleString() + '.</b> The row has no WebCTRL path. It gets the path of the backup. <b>Equal already: ' + counts.equal.toLocaleString() + '.</b> <b>Another area: ' + counts.different.toLocaleString() + '.</b> These rows keep their path.') +
      listHtml('data-bk-different', review.areas.different.map(function (item) { return item.row.equipName + ': matrix ' + item.row.bacnetLocation + ', backup ' + item.location; })) +
      heading('Air handlers') +
      para('<b>New: ' + counts.airAdded.toLocaleString() + '.</b> A unit with no air handler saved yet gets the air handler of the backup. <b>Equal: ' + counts.airSame.toLocaleString() + '.</b>') +
      para('<b>Changed: ' + counts.airChanged.toLocaleString() + '.</b> ' + (counts.airChanged ? 'The backup names another air handler than the one saved. Tick a unit to replace its air handler (old value, then new value):' : 'No saved air handler differs.')) +
      (airChanged ? '<div data-bk-air-changed style="max-height:180px;overflow:auto;margin:0 0 8px 0;color:var(--text)">' + airChanged + '</div>' : '') +
      para('<b>Two candidates: ' + counts.airTwo.toLocaleString() + '.</b> The backup links these units to two air handlers. They are listed, not set.') +
      listHtml('data-bk-air-two', review.air.two.map(function (item) { return unitLabel(item.unit) + ': ' + item.names.join(' or '); })) +
      (counts.airNotInBuilding ? para('<b>Air handler not in the matrix building: ' + counts.airNotInBuilding.toLocaleString() + '.</b> The backup names an air handler that is not an air handler row of the building. These are listed, not set.') + listHtml('data-bk-air-notin', review.air.notInBuilding.map(function (item) { return unitLabel(item.unit) + ': ' + item.source; })) : '') +
      (review.air.oneWay ? para(review.air.oneWay.toLocaleString() + ' of the units with one air handler are linked in one direction only in the backup.') : '');
    var changeCount = review.areas.fill.length + Object.keys(airChangesToSave(review, session.ticked)).length;
    var record = sget(KEY_PREFIX + session.pid, null);
    var nothing = !review.matched.length || (!changeCount && !!record && sameFacts(record, buildRecord(review)));
    dialog(
      'WebCTRL backup of ' + dateText(header.backupDate),
      body,
      '<button type="button" class="btn btn-ghost btn-sm" data-bk-compare title="Units of the same building and program whose settings differ from most units. Nothing is saved.">Compare the settings</button><button type="button" class="btn btn-ghost btn-sm" data-bk-cancel>Cancel</button><button type="button" class="btn btn-ghost btn-sm" data-bk-import' + (nothing ? ' disabled' : '') + ' style="font-weight:700">' + (!review.matched.length ? 'Nothing matched' : nothing ? 'Nothing to import' : 'Import') + '</button>'
    );
  }

  function pictureCountsOf(pack) {
    var counts = {};
    pack.pictures.forEach(function (picture) {
      var one = (counts[picture.ref] = counts[picture.ref] || { graphic: 0, program: 0 });
      if (picture.kind === 'graphic') one.graphic++;
      else if (picture.kind === 'program') one.program++;
    });
    return counts;
  }

  function buildRecord(review) {
    var session = _bk.session;
    return withBackup(sget(KEY_PREFIX + session.pid, null), {
      header: session.pack.info._header,
      file: session.pack.file.name,
      now: new Date().toISOString(),
      by: _faWho(),
      buildingMap: session.map,
      review: review,
      unitNames: session.pack.unitNames,
      pictureCounts: pictureCountsOf(session.pack),
      trendCounts: session.pack.trendCounts,
    });
  }

  /** Import: the review is made again from the saved data, then ONE save for the matrix paths, ONE for the air handler links, ONE for the record. */
  function importNow() {
    var session = _bk.session;
    if (!session || session.stage !== 'review') return Promise.resolve();
    var pid = session.pid;
    var data = emLoadMatrix(pid);
    if (!data) return Promise.resolve();
    var review = currentReview();
    var filled = fillLocations(data.rows, review);
    var changes = airChangesToSave(review, session.ticked);
    var linkCount = Object.keys(changes).length;
    var oldRecord = sget(KEY_PREFIX + pid, null);
    var record = buildRecord(review);
    var recordChanged = !(oldRecord && sameFacts(oldRecord, record));
    var date = dateText(session.pack.info._header.backupDate);
    var chain = Promise.resolve();
    if (filled) chain = chain.then(function () { return emSaveMatrix(pid, data); });
    if (linkCount) chain = chain.then(function () { return sset(EC_AIR_KEY + pid, AirSource.withLinks(sget(EC_AIR_KEY + pid, null), changes, _faWho(), new Date().toISOString())); });
    if (recordChanged) chain = chain.then(function () { return sset(KEY_PREFIX + pid, record); });
    return chain.then(
      function () {
        _bk.lastRecordBytes = JSON.stringify(record).length;
        closeDialog();
        showToast('WebCTRL backup of ' + date + ': ' + filled.toLocaleString() + ' areas set, ' + linkCount.toLocaleString() + ' air handler links saved, ' + review.matched.length.toLocaleString() + ' units matched', 'success');
        var fresh = emLoadMatrix(pid);
        if (fresh && typeof emRenderTable === 'function') emRenderTable(fresh, _emFilters);
        mountButton(pid);
      },
      function () {
        showToast('The WebCTRL backup could not be saved', 'error');
      }
    );
  }

  /* ── the facts of a unit, and the pictures ──────────────────────────────────────────────────────────────── */

  /** The line "Trend points in WebCTRL" of the unit details, with the link that opens the list (nothing of the list is saved). */
  function trendLine(rowId, facts) {
    return (
      '<div style="font-size:12px;padding:2px 0"><span style="color:var(--text3)">Trend points in WebCTRL (backup of ' + _escHtml(facts.dateText) + '):</span> ' + facts.trendPoints.toLocaleString() +
      (facts.trendPoints ? ' <a href="#" data-bk-trends="' + _escHtml(rowId) + '" style="color:var(--accent);font-weight:600">Show the list</a>' : '') + '<div data-bk-trend-list></div></div>'
    );
  }

  /** Runs read(file) with the ready pack of the backup that holds the unit (facts.file); a toast says why when it cannot. */
  function withReadyPack(facts, read) {
    return listBackups().then(function (list) {
      var file = (list.files || []).filter(function (one) { return one.name === facts.file; })[0];
      if (!file || !file.pack || file.pack.state !== 'ready') {
        showToast('The pack of this backup is not on this computer. Open "WebCTRL backup" in the Equipment Matrix to read it.', 'info');
        return;
      }
      return read(file);
    });
  }

  /** Opens the list of the trend points of one unit under its line. The list is read from the reader now; it is not stored. */
  function openTrendList(pid, rowId, box) {
    var facts = factsOf(sget(KEY_PREFIX + pid, null), rowId);
    if (!facts || !box) return Promise.resolve();
    if (box.firstChild) {
      box.innerHTML = '';
      return Promise.resolve();
    }
    if (!readerAvailable()) {
      showToast('The list of trend points opens on the computer that has the WebCTRL backup and the reader.', 'info');
      return Promise.resolve();
    }
    return withReadyPack(facts, function (file) {
      return readerFetch('/backup/pack?name=' + encodeURIComponent(file.name) + '&file=trend-points.csv')
        .then(function (response) { return response.text(); })
        .then(function (text) {
          box.innerHTML = trendListHtml(trendListOf(parseTrendPoints(csvParseText(text)), facts.ref, facts.backupDate));
        })
        .catch(function () {
          showToast('The list of trend points could not be read from the reader.', 'error');
        });
    });
  }

  /** The line "Settings in WebCTRL" or "Changes by operators" of the unit details, with the link that opens it (nothing is stored). kind: 'settings' | 'changes'. */
  function readLine(rowId, facts, kind) {
    var settings = kind === 'settings';
    return (
      '<div style="font-size:12px;padding:2px 0"><span style="color:var(--text3)">' + (settings ? 'Settings in WebCTRL' : 'Changes by operators') + ' (backup of ' + _escHtml(facts.dateText) + '):</span> ' +
      '<a href="#" data-bk-' + kind + '="' + _escHtml(rowId) + '" style="color:var(--accent);font-weight:600">' + (settings ? 'Show the settings' : 'Show the changes') + '</a><div data-bk-' + kind + '-list></div></div>'
    );
  }

  /** Opens (or closes) the list of one unit under its line. read(file, facts) -> Promise of the HTML. The answer of the reader is shown now and not stored. */
  function openReadList(pid, rowId, box, what, read) {
    var facts = factsOf(sget(KEY_PREFIX + pid, null), rowId);
    if (!facts || !box) return Promise.resolve();
    if (box.firstChild) {
      box.innerHTML = '';
      return Promise.resolve();
    }
    if (!readerAvailable()) {
      showToast('The ' + what + ' open on the computer that has the WebCTRL backup and the reader.', 'info');
      return Promise.resolve();
    }
    return withReadyPack(facts, function (file) {
      return read(file, facts).then(
        function (html) { box.innerHTML = html; },
        function () { showToast('The ' + what + ' could not be read from the reader.', 'error'); }
      );
    });
  }
  function openSettings(pid, rowId, box) {
    return openReadList(pid, rowId, box, 'settings', function (file, facts) {
      return readerFetch('/backup/unit-settings?name=' + encodeURIComponent(file.name) + '&ref=' + encodeURIComponent(facts.ref))
        .then(function (response) { return response.json(); })
        .then(function (info) { return settingsHtml(settingsTable(info), info.program); });
    });
  }
  function openChanges(pid, rowId, box) {
    return openReadList(pid, rowId, box, 'changes', function (file, facts) {
      return readerFetch('/backup/unit-changes?name=' + encodeURIComponent(file.name) + '&ref=' + encodeURIComponent(facts.ref))
        .then(function (response) { return response.json(); })
        .then(function (result) { return changeListHtml(changeListOf(result)); });
    });
  }

  /* ── the compare window (the window of the WebCTRL backup) ──────────────────────────────────────────────── */
  var COMPARE_ID = 'bk-compare';

  function compareHtml(compare) {
    var buildings = compare.result.groups.map(function (group) { return group.building; }).filter(function (name, i, all) { return all.indexOf(name) === i; });
    var shown = compare.result.lines.filter(function (line) { return !compare.filter || line.building === compare.filter; });
    var cell = 'padding:2px 12px 2px 0;vertical-align:top;color:var(--text)';
    var headCell = 'padding:2px 12px 2px 0;text-align:left;color:var(--text3)';
    var shownGroups = compare.result.groups.filter(function (group) { return !compare.filter || group.building === compare.filter; });
    var groupCount = shownGroups.length;
    var unitCount = shownGroups.reduce(function (sum, group) { return sum + group.units; }, 0);
    return (
      para('Groups of ' + COMPARE_MIN_UNITS + ' units or more in the same building with the same program: <b>' + plural(groupCount, 'group', 'groups') + '</b>, <b>' + plural(unitCount, 'unit', 'units') + '</b>. A line is a unit that differs from most units of its group. The airflow lines give only the relation of the heating maximum to the cooling maximum, and an occupied minimum of 0 or empty. State of the server on ' + _escHtml(compare.dateText) + '.') +
      '<label style="display:block;margin:0 0 8px;color:var(--text)">Building <select data-bk-compare-building aria-label="Building" style="font-size:12px;padding:3px 6px;background:var(--s2);border:1px solid var(--border);color:var(--text);border-radius:4px;max-width:100%">' +
      '<option value="">All buildings</option>' +
      buildings.map(function (name) { return '<option value="' + _escHtml(name) + '"' + (name === compare.filter ? ' selected' : '') + '>' + _escHtml(name) + '</option>'; }).join('') +
      '</select></label>' +
      para('<b data-bk-compare-count>' + shown.length.toLocaleString() + '</b> ' + (shown.length === 1 ? 'line.' : 'lines.') + (compare.result.missing ? ' ' + compare.result.missing.toLocaleString() + ' units have no settings record in the backup and are not compared.' : '')) +
      (shown.length
        ? '<table data-bk-compare-table style="border-collapse:collapse;font-size:12px;width:100%"><thead><tr>' + COMPARE_COLUMNS.map(function (name) { return '<th style="' + headCell + '">' + _escHtml(name) + '</th>'; }).join('') + '</tr></thead><tbody>' +
          shown.map(function (line) {
            return '<tr data-bk-compare-row>' + [line.building, line.program, line.unit, line.setting, line.thisUnit, line.most].map(function (text) { return '<td style="' + cell + ';word-break:break-word">' + _escHtml(text) + '</td>'; }).join('') + '</tr>';
          }).join('') + '</tbody></table>'
        : para('No unit differs from most units of its group.'))
    );
  }

  function renderCompare() {
    var compare = _bk.session && _bk.session.compare;
    if (!compare) return;
    var shown = compare.result.lines.filter(function (line) { return !compare.filter || line.building === compare.filter; });
    _ecAirShow(COMPARE_ID, _ecAirDialogHtml(COMPARE_ID, 'Compare the settings, backup of ' + compare.dateText,
      compareHtml(compare),
      '<button type="button" class="btn btn-ghost btn-sm" data-bk-compare-close>Close</button><button type="button" class="btn btn-ghost btn-sm" data-bk-compare-xlsx' + (shown.length ? '' : ' disabled') + ' style="font-weight:700">Download Excel</button>'));
  }

  /** Reads the settings of all units of the pack and compares them. Nothing is stored. The program values come from the reader (it holds the 29 MB file of the programs). */
  function openCompare() {
    var session = _bk.session;
    if (!session || session.stage !== 'review') return Promise.resolve();
    var file = session.pack.file;
    var read = function (url, asText) {
      return readerFetch(url).then(function (response) { return asText ? response.text() : response.json(); });
    };
    showToast('Reading the settings of the units...', 'info');
    return Promise.all([
      read('/backup/pack?name=' + encodeURIComponent(file.name) + '&file=settings-small.jsonl', true),
      read('/backup/program-values?name=' + encodeURIComponent(file.name), false),
    ]).then(
      function (answers) {
        var records = {};
        parseJsonl(answers[0]).records.forEach(function (one) { records[one.ref] = { program: one.program, saved: one.saved || {} }; });
        session.compare = { filter: '', dateText: dateText(session.pack.info._header.backupDate), result: compareSettings(session.pack.units, records, answers[1].programs) };
        renderCompare();
      },
      function () {
        showToast('The settings could not be read from the reader. The pack may be an older one: open the backup again.', 'error');
      }
    );
  }

  function exportCompare() {
    var compare = _bk.session && _bk.session.compare;
    if (!compare) return Promise.resolve();
    var shown = compare.result.lines.filter(function (line) { return !compare.filter || line.building === compare.filter; });
    return chLoadLib('exceljs').then(
      function () {
        return compareWorkbook(ExcelJS, shown).xlsx.writeBuffer().then(function (buffer) {
          var url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
          var link = document.createElement('a');
          link.href = url;
          link.download = 'webctrl-backup-compare-settings-' + _bk.session.pid + '.xlsx';
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          URL.revokeObjectURL(url);
          showToast('Exported ' + shown.length.toLocaleString() + ' lines');
        });
      },
      function () {
        showToast('Excel library not loaded', 'error');
      }
    );
  }

  /** The block of the unit details (Equipment Matrix) with the backup facts of one row, with the backup date. '' when no backup holds the row. */
  function detailHtml(pid, row) {
    var facts = factsOf(sget(KEY_PREFIX + pid, null), row.id);
    if (!facts) return '';
    var air = AirSource.airHandlerOf(row, sget(EC_AIR_KEY + pid, null));
    var line = function (label, value) {
      return '<div style="font-size:12px;padding:2px 0"><span style="color:var(--text3)">' + _escHtml(label) + ':</span> ' + _escHtml(value) + '</div>';
    };
    return (
      '<div data-bk-facts style="margin-bottom:16px"><div style="font-weight:600;font-size:12px;color:var(--text2);text-transform:uppercase;letter-spacing:0.05em;margin-bottom:8px">WebCTRL backup, ' + _escHtml(facts.dateText) + '</div>' +
      line('Server', facts.server) +
      line('Area', row.bacnetLocation ? BasDiff.areaParts(row.bacnetLocation).join(' / ') || 'Building level' : 'Not set') +
      (facts.trendPoints === null ? '' : trendLine(row.id, facts)) +
      line('Control program', facts.program || 'Not in the backup') +
      readLine(row.id, facts, 'settings') +
      readLine(row.id, facts, 'changes') +
      line('Air handler', air ? air.source : 'Not known') +
      line('Occupancy sensor units', facts.occupancy.length ? facts.occupancy.join(', ') : 'None') +
      line('Notes', facts.notes || 'None') +
      '</div>'
    );
  }

  /** The line of the Checklist "What we have" block for the backup of this project. { loaded, text }. */
  function summaryLine(pid, rows) {
    var record = sget(KEY_PREFIX + pid, null);
    var servers = (record && record.servers) || {};
    var names = Object.keys(servers);
    if (!names.length) return { loaded: false, text: '' };
    var held = rows.filter(function (row) { return factsOf(record, row.id); }).length;
    var newest = names.sort(function (a, b) { return servers[a].backupDate < servers[b].backupDate ? 1 : -1; })[0];
    return { loaded: true, text: held.toLocaleString() + ' of ' + rows.length.toLocaleString() + ' units. Backup of ' + dateText(servers[newest].backupDate) + ', server ' + newest + (readerAvailable() ? '' : '. The pictures open on the computer that has the backup') };
  }

  /** Opens the pictures of one unit and kind from the backup in the picture viewer of the Checklist. kind: 'graphic' | 'program'. */
  function openPictures(pid, rowId, kind, unitName) {
    var facts = factsOf(sget(KEY_PREFIX + pid, null), rowId);
    if (!facts) return Promise.resolve();
    if (!readerAvailable()) {
      showToast('The backup pictures open on the computer that has the WebCTRL backup and the reader.', 'info');
      return Promise.resolve();
    }
    return withReadyPack(facts, function (file) {
      return loadPack(file).then(function (pack) {
        var pictures = pack.pictures.filter(function (picture) { return picture.ref === facts.ref && picture.kind === kind; });
        if (!pictures.length) return showToast('The backup holds no picture of this kind for this unit.', 'info');
        ecOpenBackupPictures({ title: viewerTitle(unitName, kind, facts.dateText), pictures: pictures, backup: { file: facts.file } });
      });
    });
  }

  /** The title of the viewer for backup pictures. A graphic has no live values. */
  function viewerTitle(unitName, kind, date) {
    return unitName + ': ' + (kind === 'graphic' ? 'Graphic' : 'Program') + ' (WebCTRL backup, ' + date + (kind === 'graphic' ? ': no live values' : '') + ')';
  }

  /** The figures of the viewer. Each picture is loaded from the reader into a blob (the page policy allows blob images only). */
  function figuresHtml(item) {
    return item.pictures
      .map(function (picture, i) {
        return (
          '<figure style="margin:0 0 14px"><div id="bk-pic-' + i + '" style="color:var(--text)">Loading the picture...</div>' +
          '<figcaption style="color:var(--text);margin-top:4px">' + _escHtml(picture.file) + (picture.page ? ' (' + _escHtml(picture.page) + ')' : '') + '</figcaption></figure>'
        );
      })
      .join('');
  }
  function fillFigures(item) {
    item.pictures.forEach(function (picture, i) {
      var box = document.getElementById('bk-pic-' + i);
      if (!box) return;
      readerFetch('/backup/picture?name=' + encodeURIComponent(item.backup.file) + '&file=' + encodeURIComponent(picture.file))
        .then(function (response) { return response.blob(); })
        .then(function (blob) {
          box.innerHTML = '<img alt="' + _escHtml(picture.file) + '" style="max-width:100%">';
          box.firstChild.src = URL.createObjectURL(blob);
        })
        .catch(function () {
          box.textContent = 'This picture could not be read from the reader: ' + picture.file;
        });
    });
  }

  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('click', function (event) {
      var target = event.target && event.target.closest ? event.target : null;
      if (!target) return;
      var opener = target.closest('[data-bk-open]');
      if (opener) return open(opener.getAttribute('data-bk-open'));
      if (target.closest('[data-bk-cancel]')) return closeDialog();
      var rebuild = target.closest('[data-bk-build]');
      if (rebuild && _bk.session) return step(_bk.session.pid, { name: rebuild.getAttribute('data-bk-build'), pack: { state: 'none' } });
      if (target.closest('[data-bk-import]')) return importNow();
      var trends = target.closest('[data-bk-trends]');
      if (trends) {
        event.preventDefault();
        return openTrendList(window._emActivePid, trends.getAttribute('data-bk-trends'), trends.parentNode.querySelector('[data-bk-trend-list]'));
      }
      var settings = target.closest('[data-bk-settings]');
      if (settings) {
        event.preventDefault();
        return openSettings(window._emActivePid, settings.getAttribute('data-bk-settings'), settings.parentNode.querySelector('[data-bk-settings-list]'));
      }
      var changes = target.closest('[data-bk-changes]');
      if (changes) {
        event.preventDefault();
        return openChanges(window._emActivePid, changes.getAttribute('data-bk-changes'), changes.parentNode.querySelector('[data-bk-changes-list]'));
      }
      if (target.closest('[data-bk-compare]')) return openCompare();
      if (target.closest('[data-bk-compare-close]')) {
        var compareBox = document.getElementById(COMPARE_ID);
        if (compareBox) compareBox.remove();
        return;
      }
      if (target.closest('[data-bk-compare-xlsx]')) return exportCompare();
      var picture = target.closest('[data-bk-pictures]');
      if (picture) {
        event.preventDefault();
        return openPictures(window._emActivePid, picture.getAttribute('data-bk-pictures'), picture.getAttribute('data-bk-kind'), picture.getAttribute('data-bk-unit'));
      }
    });
    document.addEventListener('change', function (event) {
      var target = event.target;
      if (!target || !target.getAttribute || !_bk.session || _bk.session.stage !== 'review') return;
      if (target.hasAttribute('data-bk-compare-building')) {
        if (_bk.session.compare) _bk.session.compare.filter = target.value;
        return renderCompare();
      }
      var building = target.getAttribute('data-bk-building');
      if (building !== null) {
        _bk.session.map[building] = target.value;
        return renderReview();
      }
      var tick = target.getAttribute('data-bk-tick');
      if (tick !== null) {
        if (target.checked) _bk.session.ticked[tick] = true;
        else delete _bk.session.ticked[tick];
        renderReview();
      }
    });
  }

  var api = {
    KEY_PREFIX: KEY_PREFIX,
    NO_BUILDING: NO_BUILDING,
    parseJsonl: parseJsonl,
    parsePictures: parsePictures,
    parseTrendPoints: parseTrendPoints,
    trendCountsOf: trendCountsOf,
    trendListOf: trendListOf,
    trendListHtml: trendListHtml,
    dateText: dateText,
    dateOfFileName: dateOfFileName,
    unitLocation: unitLocation,
    locationKey: locationKey,
    SETTING_GROUPS: SETTING_GROUPS,
    settingOfKey: settingOfKey,
    settingsTable: settingsTable,
    settingsHtml: settingsHtml,
    changeListOf: changeListOf,
    changeListHtml: changeListHtml,
    compareSettings: compareSettings,
    airflowRelationCounts: airflowRelationCounts,
    compareWorkbook: compareWorkbook,
    openSettings: openSettings,
    openChanges: openChanges,
    unitArea: unitArea,
    unitLabel: unitLabel,
    proposeBuildingMap: proposeBuildingMap,
    plan: plan,
    airChangesToSave: airChangesToSave,
    fillLocations: fillLocations,
    withBackup: withBackup,
    sameFacts: sameFacts,
    factsOf: factsOf,
    isImported: isImported,
    mountButton: mountButton,
    open: open,
    detailHtml: detailHtml,
    trendLine: trendLine,
    openTrendList: openTrendList,
    summaryLine: summaryLine,
    viewerTitle: viewerTitle,
    figuresHtml: figuresHtml,
    fillFigures: fillFigures,
    reviewCounts: reviewCounts,
    readerAvailable: readerAvailable,
    _state: _bk, // read by the page tests only
    lastRecordBytes: function () {
      return _bk.lastRecordBytes || 0;
    },
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BasBackup = api;
})(typeof window !== 'undefined' ? window : this);
