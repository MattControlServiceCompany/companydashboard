// app/bas-backup.js - the import of a WebCTRL full backup into the Equipment Matrix (backlog 21142d60).
// The backup file is read by the local reader (tools/trend-zip-reader.js, tools/webctrl-backup-pack.py). The import reads the PACK that the reader serves;
// every view reads the data from the shared file store of the site.
// Rules that decide everything below (Matt, 2026-12-23 and 2026-12-24):
//   1. The import keeps the list of units right (Matt, 2026-12-29: the backup is the source of truth for what is in WebCTRL now). A unit with no row gets a row, a renamed unit gets its
//      present name, a row for several units is split, a unit that WebCTRL deleted is marked. app/matrix-refresh.js holds these rules; the review shows each change before Import.
//   2. A backup value never replaces a matrix value. The matrix fields that the import fills are an EMPTY bacnetLocation (the WebCTRL path of the unit) and the fields of the refresh
//      (unitRef, serverName, program, the present name with the earlier names in formerNames, the points that the row lacks). A row id is never changed. A point is never deleted.
//   3. Nothing is written before the user presses Import in the review. Import first sends the data of the backup to the shared file store (only the
//      files that are not there yet), then writes: the empty paths (en_eqmatrix_<pid>), the air handler links (en_bas_airsource_<pid>, through
//      AirSource.withLinks, the one owner) and the record en_bas_backup_<pid>. Each is one save. The import runs in DB.userWork (IMPORT_CAUSE): the
//      upload takes minutes, and a save with no cause that comes long after the click would stay in this browser (the save gate of app/db.js).
//   4. Every view of backup facts shows the backup date. A match that is not proven is listed, never picked.
//   5. The data of a backup is for every signed-in user on any computer (Matt, 2026-12-24). The import puts it into the shared file store (the bucket
//      of pdf-sync, the store of the audit pictures) as the files that tools/webctrl-backup-share.js cuts, key "backup/<server>/<sha256>". The record
//      holds ONE pointer to the list of those files; it is saved only after every upload worked. Every view reads from that store: the settings, the
//      operator changes, the trend point list, the pictures, the schedules, the alarms, the network links and the compare window. No view asks the
//      reader. Pictures are not written into the picture list (en_audit_<pid>.pictureMap).
// Pure functions first (CommonJS module, tested by tools/test-bas-backup-2026-12-23.js), then the screens (browser only).
//
// Record en_bas_backup_<pid>:
//   { v:1, servers: { "<server>": { backupDate:"YYYY-MM-DD", backupLocal, file, importedAt, by, buildingMap:{ "<backup building>": "<matrix building>" | "" }, declined:[backup building the user chose not to add],
//       programs:[name], controllers:[ref], units:{ "<row id>": { ref, program:index, controller:index, occupancy:[unit name], notes, graphics:n, logic:n, trendPoints:n } },
//       share:{ key, sha256, size, files, bytes } } } }
//   share = the pointer to the list of the stored files of this backup (files, bytes = how many files and bytes the store holds for it). A record that
//   was imported before 2026-12-24 has no pointer: its views say so, and the next import adds it.
//   trendPoints = the number of trend points that WebCTRL holds for the unit (trend-points.csv of the pack). The list itself is in the shared file store.
(function (root) {
  'use strict';

  var AirSource = typeof require === 'function' && typeof module !== 'undefined' && module.exports ? require('./air-source.js') : root.AirSource;
  var BasDiff = typeof require === 'function' && typeof module !== 'undefined' && module.exports ? require('./bas-diff.js') : root.BasDiff;
  var AuditLog = typeof require === 'function' && typeof module !== 'undefined' && module.exports ? require('./bas-audit-log.js') : root.BasAuditLog;
  var MatrixRefresh = typeof require === 'function' && typeof module !== 'undefined' && module.exports ? require('./matrix-refresh.js') : root.MatrixRefresh;
  var KEY_PREFIX = 'en_bas_backup_';
  var NO_BUILDING = '(directly under the site)';
  // The choice "Add as new building" in session.map (a value that no building name has). resolveBuildingMap() turns it into the name of the new building.
  var NEW_BUILDING = '__new_building__';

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
   * A matrix building is proposed once. options.extraNames = the names of project buildings that no matrix row holds (a building with no rows yet): the name rule tries them too, with the name of the
   * backup building and with the name that a new building would get (newBuildingName), so a building is not added twice under a near name.
   * -> { map: { backup building: matrix building | '' }, how: { backup building: 'names' | 'name' | '' }, equal: { backup building: n }, add: { backup building with no match: the name of the new building } }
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
    var candidates = matrixNames.concat((options.extraNames || []).filter(function (name) { return name && matrixNames.indexOf(name) < 0; }));
    var add = {};
    Object.keys(unitsBy).forEach(function (backupName) {
      if (!backupName || map[backupName]) {
        if (!backupName) map[backupName] = '';
        return;
      }
      var open = candidates.filter(function (name) { return !taken[name]; }).map(function (name) { return { id: name, name: name }; });
      var found = matchName(backupName, open) || matchName(newBuildingName(backupName), open);
      map[backupName] = found || '';
      how[backupName] = found ? 'name' : '';
      if (found) taken[found] = true;
      else add[backupName] = newBuildingName(backupName);
    });
    return { map: map, how: how, equal: equal, add: add };
  }

  /** The name of a building that the import adds to the project: the backup name with a leading project number ("P26067 - ") cut off (MatrixRefresh.plainBuildingName, the one rule of that cut). */
  function newBuildingName(backupName) {
    return MatrixRefresh.plainBuildingName(backupName);
  }

  /**
   * The choices of the review as the refresh and the record need them. choices = session.map ({ backup building: a building name | '' (do not add) | NEW_BUILDING }); existingNames = the buildings of the project.
   * -> { map: { backup building: building name | '' }, newNames: [the buildings to create, each once], declined: [backup buildings set to "Do not add"] }.
   * A new name that equals a building of the project (any case) is that building, spelled as the project spells it: it is not created again.
   */
  function resolveBuildingMap(choices, existingNames) {
    var out = { map: {}, newNames: [], declined: [] };
    var spelled = {};
    (existingNames || []).forEach(function (name) { if (name) spelled[String(name).toLowerCase()] = name; });
    Object.keys(choices || {}).sort().forEach(function (backupName) {
      var choice = choices[backupName];
      if (choice !== NEW_BUILDING) {
        out.map[backupName] = choice || '';
        if (backupName && !choice) out.declined.push(backupName);
        return;
      }
      var name = newBuildingName(backupName);
      var key = name.toLowerCase();
      if (!spelled[key]) {
        spelled[key] = name;
        out.newNames.push(name);
      }
      out.map[backupName] = spelled[key];
    });
    return out;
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
  var CELL = 'padding:2px 12px 2px 0;vertical-align:top;color:var(--text)'; // a cell and a head cell of the small tables of the views
  var HEAD_CELL = 'padding:2px 12px 2px 0;text-align:left;color:var(--text3)';
  var CENTERED_HEADS = { Priority: true, Critical: true }; // the values of these columns are in the center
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

  /** The rows of the log ([Date, Description, Details, Location, Operator]) as events, newest first: [{ iso, when, what, details, place, operator }]. A row with a date that cannot be read is left out: the caller says how many. */
  function logEventsOf(rows) {
    var head = ['Date', 'Description', 'Details', 'Location', 'Operator'];
    var parsed = AuditLog.parseRows([head].concat(rows || []));
    return (parsed.events || [])
      .map(function (event, order) { return { iso: event.iso, when: logTimeText(event.iso), what: plainLogText(event.desc), details: plainLogText(event.details), place: event.loc, operator: event.op, order: order }; })
      .sort(function (a, b) { return a.iso < b.iso ? 1 : a.iso > b.iso ? -1 : b.order - a.order; });
  }

  /** The operator changes of one unit, newest first, and apart from them the alarm records. result = the record of the unit in the changes file { location, shared, rows }. -> { location, shared, events: [logEventsOf], alarms: [same], unread } */
  function changeListOf(result) {
    var events = logEventsOf(result.rows);
    var isAlarm = function (event) { return ALARM_RECORD.test(event.what); };
    return {
      location: result.location,
      shared: result.shared || 0,
      events: events.filter(function (event) { return !isAlarm(event); }),
      alarms: events.filter(isAlarm),
      unread: (result.rows || []).length - events.length,
    };
  }

  /** The table of log events (the one owner of its look). withPlace adds the column of the WebCTRL place of each event. */
  function changeTableHtml(events, withPlace) {
    return (
      '<table style="border-collapse:collapse;font-size:12px;width:100%;margin-top:4px"><thead><tr><th style="' + HEAD_CELL + '">Date and time</th>' + (withPlace ? '<th style="' + HEAD_CELL + '">Place in WebCTRL</th>' : '') +
      '<th style="' + HEAD_CELL + '">What changed</th><th style="' + HEAD_CELL + '">Operator</th></tr></thead><tbody>' +
      events
        .map(function (event) {
          return (
            '<tr data-bk-change-row><td style="' + CELL + ';white-space:nowrap">' + _escHtml(event.when) + '</td>' + (withPlace ? '<td style="' + CELL + ';word-break:break-word">' + (event.place && event.place !== '-' ? _escHtml(event.place) : 'None') + '</td>' : '') +
            '<td style="' + CELL + ';word-break:break-word"><b style="white-space:pre-line">' + _escHtml(event.what) + '</b>' +
            (event.details ? '<div style="white-space:pre-wrap">' + _escHtml(event.details) + '</div>' : '') + '</td><td style="' + CELL + '">' + _escHtml(event.operator) + '</td></tr>'
          );
        })
        .join('') +
      '</tbody></table>'
    );
  }

  function changeListHtml(list) {
    if (list.shared > 1) return '<div style="color:var(--text);margin-top:4px">' + list.shared.toLocaleString() + ' units of the backup have the exact location ' + _escHtml(list.location) + '. The log cannot say which unit a record belongs to, so no list is shown.</div>';
    if (!list.events.length && !list.alarms.length && !list.unread) return '<div style="color:var(--text);margin-top:4px">The log of the backup holds no record for the exact location ' + _escHtml(list.location) + '.</div>';
    var tableOf = function (events) { return changeTableHtml(events, false); };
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
   * The review of an import. input = { units, rows (every Equipment Matrix row, sub programs too: the backup holds them as units), buildingMap, airStore (en_bas_airsource_<pid>), fromText,
   * server (the WebCTRL server of the backup: a row that already holds the reference name of a unit of this server is that unit, however its name is spelled) }.
   * Nothing is written. -> { buildings, matched [{unit,row}], several [{name,units,rows}], notInMatrix [unit], notInProject (units), notAdded [{unit, reason}] (the units of notInProject, each with its reason), notInBackup [row],
   *   areas { fill [{row,unit,location}], equal, different [{row,unit,location}] },
   *   air { added [{row,unit,source}], changed [{row,unit,source,was}], same, two [{row,unit,names}], notInBuilding [{row,unit,source}], oneWay, changes { rowId: { source, from } } } }
   */
  function plan(input) {
    var rows = (input.rows || []).filter(Boolean);
    var buildingMap = input.buildingMap || {};
    var rowsBy = groupBy(rows, function (row) { return row.building || ''; });
    var unitsBy = groupBy(input.units || [], function (unit) { return unit.building || ''; });
    var out = { buildings: [], matched: [], several: [], notInMatrix: [], notInProject: 0, notAdded: [], notInBackup: [], areas: { fill: [], equal: 0, different: [] }, air: null };
    Object.keys(unitsBy)
      .sort()
      .forEach(function (backupName) {
        var group = unitsBy[backupName];
        var target = buildingMap[backupName] || '';
        out.buildings.push({ name: backupName, unitCount: group.length, matrixName: target });
        if (!backupName || !target || !rowsBy[target]) {
          out.notInProject += group.length;
          group.forEach(function (unit) { out.notAdded.push({ unit: unit, reason: !backupName ? 'The unit is directly under the site, with no building.' : !target ? 'The backup building is set to "Do not add".' : 'The building "' + target + '" has no row after the refresh.' }); });
          return;
        }
        var rowsOfRef = groupBy(rowsBy[target].filter(function (row) { return input.server && row.serverName === input.server && row.unitRef; }), function (row) { return row.unitRef; });
        var joinedRows = [];
        var unitsByName = group.filter(function (unit) {
          var rowsHere = rowsOfRef[unit.ref];
          if (!rowsHere || rowsHere.length !== 1) return true;
          joinedRows.push(rowsHere[0]);
          out.matched.push({ unit: unit, row: rowsHere[0] });
          return false;
        });
        var unitsOfName = groupBy(unitsByName, function (unit) { return normal(unit.name); });
        var rowsOfName = groupBy(rowsBy[target].filter(function (row) { return joinedRows.indexOf(row) < 0; }), function (row) { return normal(row.equipName); });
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
   * The record with this backup added (the record of another server is kept as it is; an earlier backup of the same server is replaced). args = { header (pack-info _header), file, now (ISO), by, buildingMap, declined [backup building the user chose not to add],
   * review (plan result), unitNames: { ref: name }, pictureCounts: { ref: { graphic, program } }, trendCounts: { ref: n } (trendCountsOf; absent when the pack has no trend-points.csv),
   * share: the pointer to the list of the stored files (absent when the files are not in the shared store) }.
   */
  function withBackup(record, args) {
    var servers = {};
    var earlier = heldServerOf(record, args.header.server, args.file);
    if (earlier && record.servers[earlier].backupDate > args.header.backupDate) return record; // a newer backup of this server is held: an older one never replaces it
    Object.keys((record && record.servers) || {}).forEach(function (name) { if (name !== earlier) servers[name] = record.servers[name]; });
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
    if (args.share) servers[args.header.server].share = args.share;
    if (args.declined && args.declined.length) servers[args.header.server].declined = args.declined.slice().sort(); // backup buildings that the user chose not to add (the next import keeps that choice)
    return { v: 1, servers: servers };
  }

  /** True when two records hold the same facts and the same pointer to the stored files (the time and the user of the import are not compared). */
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

  /** The server in the name of a full backup file ("<server>_YYYYMMDD_HHMM_full.zip"), or '' when the file has another name. */
  function serverOfFileName(fileName) {
    var match = /^(.+)_\d{8}_\d{4}_full\.zip$/i.exec(String(fileName || ''));
    return match ? match[1] : '';
  }

  /** The name under which a record holds this server, or ''. A server that was copied from another one can have been saved under the name of that other one: the file name tells it. */
  function heldServerOf(record, server, fileName) {
    var servers = (record && record.servers) || {};
    if (servers[server]) return server;
    var ofFile = serverOfFileName(fileName);
    return (ofFile && Object.keys(servers).filter(function (name) { return serverOfFileName(servers[name].file) === ofFile; })[0]) || '';
  }

  /**
   * The backup file of the reader that waits for its import in this project, or null. A project with no record yet: the newest file of a server that no other
   * project holds (otherRecords; the backup of another client is never offered here as waiting). A project with a record:
   * the newest file of a server that the record holds, when it is newer than the backup of the record. A file of another server is never named here: the user picks it in the review.
   */
  function waitingFile(files, record, otherRecords) {
    var servers = (record && record.servers) || {};
    if (!Object.keys(servers).length) {
      return newestOf((files || []).filter(function (file) {
        return !(otherRecords || []).some(function (otherRecord) { return !!heldServerOf(otherRecord, serverOfFileName(file.name), file.name); });
      }));
    }
    return newestOf((files || []).filter(function (file) {
      var held = heldServerOf(record, serverOfFileName(file.name), file.name);
      return !!held && !isImported(record, file.name) && dateOfFile(file) > (servers[held].backupDate || '');
    }));
  }

  /** The backup records of all the other projects. */
  function recordsOfOtherProjects(pid) {
    return sget('en_projects', [])
      .filter(function (project) { return String(project.id) !== String(pid); })
      .map(function (project) { return sget(KEY_PREFIX + project.id, null); })
      .filter(Boolean);
  }

  /** The server of a record with the newest backup date, or '' when the record holds none. */
  function newestServerOf(record) {
    var servers = (record && record.servers) || {};
    return Object.keys(servers).sort(function (a, b) { return servers[a].backupDate < servers[b].backupDate ? 1 : -1; })[0] || '';
  }

  /* ── the data of a backup in the shared file store (the files that tools/webctrl-backup-share.js cuts) ───── */
  // The list of a share names every stored file: { header, counts, groups: [{ id, building, refs }], files: { <name>: { sha256, size } },
  // programs: { <program>: <name> }, pictures: { <picture file>: { sha256, size } }, otherChanges, otherTrendPoints }. A group is a part of a building: one click on a unit
  // downloads only the small files of its group. The functions below turn the content of one file into what a view shows. All text of a backup is
  // untrusted: every view escapes it.

  /** { groupOf: { <unit ref>: <group id> }, buildings: [name] } of the list of a share. */
  function shareIndex(manifest) {
    var groupOf = {};
    var buildings = [];
    (manifest.groups || []).forEach(function (group) {
      if (buildings.indexOf(group.building) < 0) buildings.push(group.building);
      group.refs.forEach(function (ref) { groupOf[ref] = group.id; });
    });
    return { groupOf: groupOf, buildings: buildings };
  }

  function noteHtml(text) {
    return '<div data-bk-note style="color:var(--text);margin-top:4px">' + _escHtml(text) + '</div>';
  }
  function plural(n, one, many) {
    return n.toLocaleString() + ' ' + (n === 1 ? one : many);
  }
  function scrollBox(html) {
    return '<div style="max-height:300px;overflow:auto;margin-top:4px">' + html + '</div>';
  }
  function tableHtml(heads, rowsHtml) {
    return '<table style="border-collapse:collapse;font-size:12px;width:100%"><thead><tr>' + heads.map(function (head) { return '<th style="' + HEAD_CELL + (CENTERED_HEADS[head] ? ';text-align:center' : '') + '">' + _escHtml(head) + '</th>'; }).join('') + '</tr></thead><tbody>' + rowsHtml + '</tbody></table>';
  }
  function cellHtml(text, extraStyle) {
    return '<td style="' + CELL + (extraStyle || ';word-break:break-word') + '">' + _escHtml(text) + '</td>';
  }

  /** Every value that is saved on one unit, beside the value of its program. saved = the "saved" map of the full settings; programDefault = the "default" map of the program, or null. -> { rows: [{ key, value, programValue }], program: [{ key, value }] } */
  function allValuesTable(saved, programDefault) {
    var own = saved || {};
    var base = programDefault || {};
    var has = function (map, key) { return Object.prototype.hasOwnProperty.call(map, key); };
    return {
      rows: Object.keys(own).sort().map(function (key) { return { key: key, value: own[key], programValue: has(base, key) ? base[key] : null }; }),
      program: Object.keys(base).filter(function (key) { return !has(own, key); }).sort().map(function (key) { return { key: key, value: base[key] }; }),
    };
  }
  function allValuesHtml(table, programName, programKnown) {
    var value = function (text) { return text === null || text === undefined || text === '' ? 'None' : text; };
    var own = table.rows.map(function (row) { return '<tr data-bk-value-row>' + cellHtml(row.key, ';word-break:break-all') + cellHtml(value(row.value), ';word-break:break-all') + cellHtml(value(row.programValue), ';word-break:break-all') + '</tr>'; }).join('');
    var program = table.program.map(function (row) { return '<tr data-bk-program-row>' + cellHtml(row.key, ';word-break:break-all') + cellHtml(value(row.value), ';word-break:break-all') + '</tr>'; }).join('');
    return (
      '<div data-bk-value-count style="color:var(--text);margin-top:4px">' + plural(table.rows.length, 'value is', 'values are') + ' saved on this unit. A value that is not saved on the unit is the value of the program' + (programName ? ' ' + _escHtml(programName) : '') + '.</div>' +
      (table.rows.length ? scrollBox(tableHtml(['Setting', 'This unit', 'Program value'], own)) : '') +
      (programKnown
        ? '<details style="margin-top:8px"><summary style="cursor:pointer;color:var(--accent);font-weight:600">Values of the program that this unit does not change (' + table.program.length.toLocaleString() + ')</summary>' + scrollBox(tableHtml(['Setting', 'Program value'], program)) + '</details>'
        : noteHtml('The backup holds no values of the program' + (programName ? ' ' + programName : '') + '.'))
    );
  }

  /** The network links of one unit. links = the records of a links file. -> [{ out, point, other, otherPoint }] (out: the link starts at this unit), the links that start here first, then by point. */
  function linkListOf(links, ref) {
    var list = [];
    (links || []).forEach(function (link) {
      if (link.from === ref) list.push({ out: true, point: link.fromPoint, other: link.to, otherPoint: link.toPoint });
      if (link.to === ref) list.push({ out: false, point: link.toPoint, other: link.from, otherPoint: link.fromPoint });
    });
    return list.sort(function (a, b) { return a.out !== b.out ? (a.out ? -1 : 1) : a.point < b.point ? -1 : a.point > b.point ? 1 : 0; });
  }
  /** The air handler that the network links name for a unit of the backup (the facts airHandlers and airHandlerAgree of the unit), as one sentence. */
  function airHandlerText(unit) {
    var handlers = (unit && unit.airHandlers) || [];
    if (!handlers.length) return 'The network links of the backup name no air handler for this unit.';
    var names = handlers.map(function (handler) { return handler.name || String(handler.ref).replace(/^#/, ''); });
    if (handlers.length > 1) return 'The network links of the backup name ' + handlers.length + ' air handlers for this unit: ' + names.join(' or ') + '. They are listed, not set.';
    return 'Air handler by the network links of the backup: ' + names[0] + (unit.airHandlerAgree ? ' (the links of both directions name it).' : ' (the links of one direction name it).');
  }
  function linkListHtml(list, labels, unit) {
    var name = function (ref) { return (labels && labels[ref]) || String(ref).replace(/^#/, ''); };
    var rows = list.map(function (link) { return '<tr data-bk-link-row>' + cellHtml(link.point, ';word-break:break-all') + cellHtml(link.out ? 'Links to' : 'Linked from', ';white-space:nowrap') + cellHtml(name(link.other)) + cellHtml(link.otherPoint, ';word-break:break-all') + '</tr>'; }).join('');
    return (
      noteHtml(airHandlerText(unit)) +
      '<div data-bk-link-count style="color:var(--text);margin-top:4px">' + (list.length ? plural(list.length, 'network link', 'network links') + ' between this unit and other units.' : 'The backup holds no network link between this unit and another unit.') + '</div>' +
      (list.length ? scrollBox(tableHtml(['Point of this unit', 'Link', 'Other unit', 'Point of the other unit'], rows)) : '')
    );
  }

  var DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  /**
   * The days of a schedule in words. A backup holds them as 8 marks: the first mark is not used, the next 7 are Monday to Sunday (proven by the names of
   * the schedules of a real backup: a schedule named for Saturday has 00000010, for Sunday 00000001, for the work week 01111100). Another form is shown as it is.
   */
  function scheduleDaysText(mask) {
    var text = String(mask === null || mask === undefined ? '' : mask);
    if (!/^0[01]{7}$/.test(text)) return text || 'Not given';
    var days = DAY_NAMES.filter(function (name, index) { return text.charAt(index + 1) === '1'; });
    if (days.length === 7) return 'Every day';
    if (!days.length) return 'No day';
    var first = DAY_NAMES.indexOf(days[0]);
    var inOneRun = days.every(function (name, index) { return DAY_NAMES.indexOf(name) === first + index; });
    return inOneRun && days.length > 2 ? days[0] + ' to ' + days[days.length - 1] : days.join(', ');
  }
  /** True when the record of the schedules file is a place of the WebCTRL tree with its own schedules (the decoder writes the type 502 for it); else it is a schedule group. */
  function isSchedulePlace(owner) {
    return owner.ownerType === 502;
  }
  /**
   * The schedules that concern one unit: of a schedule group that has the unit as a member, or of a place of the WebCTRL tree at or above the unit.
   * owners = the records of the schedules file. -> [{ title, schedules, members }]. The list says where a schedule is set; it does not say which schedule runs the unit.
   */
  function unitSchedulesOf(owners, unit) {
    var place = locationKey(unitLocation(unit) + '/' + unit.name);
    var list = [];
    (owners || []).forEach(function (owner) {
      if (!(owner.schedules || []).length) return;
      if (isSchedulePlace(owner)) {
        var scope = locationKey(owner.scope);
        if (place === scope || place.indexOf(scope + '/') === 0) list.push({ title: 'Place ' + owner.scope + ' (this unit is at or below this place)', schedules: owner.schedules, members: [] });
      } else if ((owner.members || []).some(function (member) { return member.ref === unit.ref; })) {
        list.push({ title: 'Schedule group ' + owner.owner + ' at ' + owner.scope + ' (this unit is a member)', schedules: owner.schedules, members: [] });
      }
    });
    return list;
  }
  /** Every record of the schedules file for the list of the whole server: [{ title, schedules, members: [name] }]. */
  function allSchedulesOf(owners) {
    return (owners || []).map(function (owner) {
      var members = (owner.members || []).map(function (member) { return member.name || String(member.ref).replace(/^#/, ''); });
      return {
        title: isSchedulePlace(owner) ? 'Place ' + owner.scope : 'Schedule group ' + owner.owner + ' at ' + owner.scope + ', ' + plural(members.length, 'member unit', 'member units'),
        schedules: owner.schedules || [],
        members: members,
      };
    });
  }
  function scheduleListHtml(list) {
    return list
      .map(function (owner) {
        var rows = owner.schedules
          .map(function (schedule) {
            var times = (schedule.transitions || []).map(function (step) { return step.time + ' ' + step.category_value; }).join(', ');
            var other = Object.keys(schedule.other || {}).map(function (key) { return key + ': ' + schedule.other[key]; }).join(', ');
            return '<tr data-bk-schedule-row>' + cellHtml(schedule.name + (other ? ' (' + other + ')' : '')) + cellHtml(schedule.category || 'None') + cellHtml(scheduleDaysText(schedule.days)) + cellHtml(times || 'None') + cellHtml(schedule.priority === null || schedule.priority === undefined ? 'None' : String(schedule.priority), ';text-align:center') + '</tr>';
          })
          .join('');
        return (
          '<div data-bk-schedule-owner style="font-weight:600;margin:8px 0 2px;color:var(--text);word-break:break-word">' + _escHtml(owner.title) + '</div>' +
          (owner.schedules.length ? tableHtml(['Schedule', 'Category', 'Days', 'Times and values', 'Priority'], rows) : noteHtml('This schedule group holds no schedule.')) +
          (owner.members.length ? '<details style="margin-top:4px;color:var(--text)"><summary style="cursor:pointer;color:var(--accent);font-weight:600">Show the member units</summary><div style="margin-top:4px;word-break:break-word">' + _escHtml(owner.members.join(', ')) + '</div></details>' : '')
        );
      })
      .join('');
  }

  /** A time of the alarm table (milliseconds since 1970, as text) as "Dec 1, 2026, 5:15 AM" in the time of this computer; '' when the record holds no time. */
  function alarmTimeText(value) {
    var time = Number(value);
    if (!time || !isFinite(time)) return '';
    return new Date(time).toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
  /**
   * The alarm records, newest first. rows = the records of the alarms file; unitId = the id of one unit, or null for all records.
   * The state 2 is an alarm and the state 0 is a return to normal (proven on a real backup: every record with the state 0 holds its own time as the
   * return time, and its text says "normal"); another state is shown as its number.
   */
  function alarmListOf(rows, unitId) {
    return (rows || [])
      .filter(function (row) { return unitId === null || String(row.equipment_dbid_) === String(unitId); })
      .map(function (row) {
        var state = String(row.to_state_);
        return {
          time: Number(row.generation_time_) || 0,
          when: alarmTimeText(row.generation_time_),
          kind: state === '2' ? 'Alarm' : state === '0' ? 'Return to normal' : 'State ' + state,
          text: String(row.short_text_ === null || row.short_text_ === undefined ? '' : row.short_text_),
          category: String(row.category_ || ''),
          critical: String(row.critical_) === '1',
          returned: Number(row.return_time_) > Number(row.generation_time_) ? alarmTimeText(row.return_time_) : '',
          acknowledged: alarmTimeText(row.ack_time_),
          unitId: String(row.equipment_dbid_),
        };
      })
      .sort(function (a, b) { return b.time - a.time; });
  }
  /** The table of alarm records. unitOfId (optional) = { <unit id>: label }: adds the column of the unit, for the list of the whole server. */
  function alarmListHtml(list, unitOfId) {
    if (!list.length) return noteHtml(unitOfId ? 'The backup holds no alarm record.' : 'The backup holds no alarm record for this unit.');
    var rows = list
      .map(function (alarm) {
        return (
          '<tr data-bk-alarm-row>' + cellHtml(alarm.when || 'None', ';white-space:nowrap') + (unitOfId ? cellHtml(unitOfId[alarm.unitId] || 'Not a unit of the backup', ';min-width:170px;word-break:break-word') : '') + cellHtml(alarm.kind, ';white-space:nowrap') + cellHtml(alarm.text, ';min-width:120px;word-break:break-word') +
          cellHtml(alarm.category || 'None', ';white-space:nowrap') + cellHtml(alarm.critical ? 'Yes' : 'No', ';text-align:center') + cellHtml(alarm.returned || 'None', ';white-space:nowrap') + cellHtml(alarm.acknowledged || 'None', ';white-space:nowrap') + '</tr>'
        );
      })
      .join('');
    return (
      '<div data-bk-alarm-count style="color:var(--text);margin-top:4px">' + plural(list.length, 'record', 'records') + ', newest first. The times are in the time of this computer.</div>' +
      scrollBox(tableHtml(['Date and time'].concat(unitOfId ? ['Unit'] : [], ['Record', 'Alarm text', 'Category', 'Critical', 'Returned to normal', 'Acknowledged']), rows))
    );
  }

  var OTHER_CHANGES_SHOWN = 200;
  /** The log records that are at no single unit: the events that hold the text of the filter, at most OTHER_CHANGES_SHOWN of them. -> { shown: [event], matched } */
  function otherChangesShown(events, filterText) {
    var wanted = String(filterText || '').trim().toLowerCase();
    var matched = wanted ? events.filter(function (event) { return (event.place + '\n' + event.what + '\n' + event.details + '\n' + event.operator).toLowerCase().indexOf(wanted) >= 0; }) : events;
    return { shown: matched.slice(0, OTHER_CHANGES_SHOWN), matched: matched.length };
  }

  /** The trend points that belong to a device or an area of WebCTRL and to no unit, one list per device or area. */
  function otherTrendsHtml(points, backupDate) {
    var refs = points.map(function (point) { return point.ref; }).filter(function (ref, index, all) { return all.indexOf(ref) === index; }).sort();
    if (!refs.length) return noteHtml('Every trend point of the backup belongs to a unit.');
    return refs
      .map(function (ref) { return '<div data-bk-trend-owner style="font-weight:600;margin:8px 0 2px;color:var(--text);word-break:break-word">' + _escHtml(String(ref).replace(/^#/, '')) + '</div>' + trendListHtml(trendListOf(points, ref, backupDate)); })
      .join('');
  }

  /** The rows of the air handler list of a backup (a table, header row first) -> [{ building, unit, airHandler, bothDirections }]. */
  function parseAirHandlers(table) {
    if (!table || !table.length) return [];
    var head = table[0].map(function (cell) { return String(cell || '').trim().toLowerCase(); });
    var cols = { building: head.indexOf('building'), unit: head.indexOf('unit'), airHandler: head.indexOf('air_handler'), direction: head.indexOf('link_direction') };
    if (cols.unit < 0 || cols.airHandler < 0) return [];
    return table
      .slice(1)
      .filter(function (cells) { return cells && cells[cols.unit]; })
      .map(function (cells) { return { building: cells[cols.building] || '', unit: cells[cols.unit], airHandler: cells[cols.airHandler] || '', bothDirections: cells[cols.direction] === 'both' }; });
  }
  function airHandlerListHtml(list) {
    if (!list.length) return noteHtml('The network links of the backup name exactly one air handler for no unit.');
    var rows = list.map(function (one) { return '<tr data-bk-air-row>' + cellHtml(one.building || NO_BUILDING) + cellHtml(one.unit) + cellHtml(one.airHandler) + cellHtml(one.bothDirections ? 'Both directions' : 'One direction', ';white-space:nowrap') + '</tr>'; }).join('');
    return (
      '<div style="color:var(--text);margin-top:4px">' + plural(list.length, 'unit has', 'units have') + ' exactly one air handler by the network links. A unit with two candidates is not in this list: open the unit to see them.</div>' +
      scrollBox(tableHtml(['Building', 'Unit', 'Air handler', 'Links that name it'], rows))
    );
  }

  /** True when the backup file was imported into this record. */
  function isImported(record, fileName) {
    var servers = (record && record.servers) || {};
    return Object.keys(servers).some(function (name) { return servers[name].file === fileName; });
  }

  /* ── screens (browser only) ─────────────────────────────────────────────────────────────────────────────── */
  // The reader is the one of the trend zip loader (BT_TZ_READER_URL, app/bas-trends.js), on the computer that runs it (btTzLoaderAvailable).
  // Only the import asks the reader. Every view reads the shared file store (openShare).
  var _bk = { list: null, packs: {}, shares: {}, session: null, compare: null, pollTimer: null };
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

  /* -- the shared file store: the one read path of every view, for every signed-in user on any computer -- */
  var SHARE_PREFIX = 'backup/'; // key of a stored file: backup/<server>/<sha256 of the file> (the server never changes a key: the same content is sent once)
  var IMPORT_CAUSE = 'WebCTRL backup: import'; // the cause of every save of the import (rule 3)
  var UPLOAD_PARALLEL = 3;
  var GROUPS_PARALLEL = 6; // downloads at a time of the compare window
  var UPLOAD_TRIES = 3;
  var MARK_EVERY = 25; // the mark of the sent files is written after this many files
  var UPLOAD_STOPPED = 'the window was closed';
  var SENT_PREFIX = 'backup-sent|'; // the mark in this browser that names the files that an import sent; it goes away when the import is finished
  // The ONE sentence a user sees when a view cannot show the data (never an empty place).
  var TEXT_SIGN_IN = 'Sign in to open the data of the WebCTRL backup. It is in the shared file store of the site.';
  var TEXT_NOT_SHARED = 'This backup was imported before the site shared the backup data. Import it again on the computer that has the backup file. Then every user can open this.';
  var TEXT_DOWNLOAD = 'The data of the WebCTRL backup could not be downloaded from the shared file store. Check the connection and try again.';
  var TEXT_NO_BACKUP = 'No WebCTRL backup is imported into this project.';
  var TEXT_NOT_IN_BACKUP = 'The data of this backup does not hold this unit.';
  var SELECT_STYLE = 'font-size:12px;padding:3px 6px;background:var(--s2);border:1px solid var(--border);color:var(--text);border-radius:4px;max-width:100%';

  /** The sentence for the page of a failed read: one of the texts above; any other failure is a failed download. */
  function sentenceOf(error) {
    var text = error && error.message;
    if ([TEXT_SIGN_IN, TEXT_NOT_SHARED, TEXT_NO_BACKUP, TEXT_NOT_IN_BACKUP].indexOf(text) >= 0) return text;
    console.warn('[WebCTRL backup]', error);
    return TEXT_DOWNLOAD;
  }
  function warnHtml(text) {
    return '<div data-bk-message style="color:var(--amber);font-weight:600;margin-top:4px">' + _escHtml(text) + '</div>';
  }
  function megabytes(bytes) {
    return (bytes / 1e6).toFixed(1) + ' MB';
  }
  /** The store works for a signed-in user (the gate of the picture store) in a browser that can unpack gzip. */
  function shareStoreAvailable() {
    return typeof pictureStoreAvailable === 'function' && pictureStoreAvailable() && typeof DecompressionStream === 'function';
  }
  function shareKey(server, sha256) {
    return SHARE_PREFIX + btShareKeyPart(server) + '/' + sha256;
  }
  /** One stored file as a File: from the cache of this browser by its sha256, else ONE download with the checksum checked (the path of the picture store). */
  function storedFile(server, name, entry) {
    return _pictureStoreOpenEntry(name, { key: shareKey(server, entry.sha256), sha256: entry.sha256, mtime: 0 }).then(function (file) {
      if (!file) throw new Error(TEXT_DOWNLOAD);
      return file;
    });
  }
  /** The text of one stored file (gzip). */
  function storedText(server, name, entry) {
    return storedFile(server, name, entry)
      .then(function (file) { return file.arrayBuffer(); })
      .then(function (buffer) { return btShareStreamBytes(new Uint8Array(buffer), new DecompressionStream('gzip')); })
      .then(function (bytes) { return new TextDecoder().decode(bytes); });
  }
  function jsonlRecords(text) {
    return parseJsonl(text).records;
  }
  function picturesOfText(text) {
    return parsePictures(csvParseText(text), ecPictureKind);
  }

  /**
   * The share of one server of the project record: { server, backupDate, dateText, manifest, groupOf, buildings, read(name, parse) }. read gives the
   * parsed content of one stored file: it is downloaded once (then it comes from the cache of this browser) and parsed once per page.
   * Rejects with the reason: no backup, a record with no stored files, a user who is not signed in, a failed download (sentenceOf gives the sentence).
   */
  function openShare(pid, serverName) {
    var record = sget(KEY_PREFIX + pid, null);
    var name = serverName || newestServerOf(record);
    var server = name && record && record.servers ? record.servers[name] : null;
    if (!server) return Promise.reject(new Error(TEXT_NO_BACKUP));
    if (!server.share) return Promise.reject(new Error(TEXT_NOT_SHARED));
    if (!shareStoreAvailable()) return Promise.reject(new Error(TEXT_SIGN_IN));
    var listSha = server.share.sha256;
    if (!_bk.shares[listSha]) {
      _bk.shares[listSha] = storedText(name, 'list', server.share).then(function (text) {
        var manifest = JSON.parse(text);
        var index = shareIndex(manifest);
        var parsed = {};
        return {
          server: name,
          backupDate: server.backupDate,
          dateText: dateText(server.backupDate),
          manifest: manifest,
          groupOf: index.groupOf,
          buildings: index.buildings,
          read: function (fileName, parse) {
            var entry = manifest.files[fileName];
            if (!entry) return Promise.reject(new Error(TEXT_DOWNLOAD));
            if (!parsed[fileName]) {
              parsed[fileName] = storedText(name, fileName, entry).then(parse);
              parsed[fileName].catch(function () { delete parsed[fileName]; }); // a failed read is tried again on the next click
            }
            return parsed[fileName];
          },
        };
      });
      _bk.shares[listSha].catch(function () { delete _bk.shares[listSha]; });
    }
    return _bk.shares[listSha];
  }
  /** The parsed file of the group of one unit ("units", "settings", "changes", ...). */
  function groupFile(share, role, ref, parse) {
    var group = share.groupOf[ref];
    return group ? share.read(role + '/' + group, parse) : Promise.reject(new Error(TEXT_NOT_IN_BACKUP));
  }
  /** The line of one unit in the unit file of its group, or null. */
  function unitOf(share, ref) {
    return groupFile(share, 'units', ref, jsonlRecords).then(function (units) {
      return units.filter(function (unit) { return unit.ref === ref; })[0] || null;
    });
  }
  /** { labels: { <ref>: "Building > Area > Name" }, ids: { <unit id>: <ref> } } of every unit of the backup. */
  function unitNamesOf(share) {
    return share.read('unit-names', JSON.parse);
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

  /**
   * What the "Import" and "Manage" menus of the Equipment Matrix show of the backup: the item "WebCTRL backup" and the item "Deleted in WebCTRL (n)".
   * Every user gets the item when the project holds a backup record: the window shows the data of the shared file store. On the computer of the reader it also
   * shows when the reader lists a backup. One line beside the toolbar (#em-backup-slot) says what waits there: a backup that is not imported yet, or a record
   * whose data is not in the shared store yet. menuState(pid) is what the menus read when they open.
   */
  function menuState(pid) {
    return _bk.menu && _bk.menu.pid === pid ? _bk.menu : { pid: pid, backup: false, deletedCount: 0 };
  }
  function mountButton(pid) {
    if (!document.getElementById('em-backup-slot')) return Promise.resolve();
    return listBackups().then(function (list) {
      var slot = document.getElementById('em-backup-slot');
      if (!slot) return;
      var record = sget(KEY_PREFIX + pid, null);
      var newest = newestOf(list.files);
      var held = newestServerOf(record);
      var matrix = typeof emLoadMatrix === 'function' ? emLoadMatrix(pid) : null;
      var deletedCount = matrix && matrix.deletedRows ? matrix.deletedRows.length : 0;
      _bk.menu = { pid: pid, backup: !!(newest || held), deletedCount: deletedCount };
      if (!newest && !held) {
        slot.innerHTML = '';
        return;
      }
      var line = '';
      var waiting = waitingFile(list.files, record, recordsOfOtherProjects(pid));
      if (waiting) line = 'WebCTRL backup of ' + dateText(dateOfFile(waiting)) + ' found, not imported yet';
      else if (newest && held && !record.servers[held].share) line = 'WebCTRL backup of ' + dateText(record.servers[held].backupDate) + ': import it again to share its data with every user';
      slot.innerHTML = line ? '<span id="em-backup-line" style="font-size:11px;color:var(--amber);font-weight:600">' + _escHtml(line) + '</span>' : '';
    });
  }

  /** The rows that WebCTRL deleted (data.deletedRows of the matrix): who, when, and the line of the log. They are kept, never counted as equipment. */
  function openDeleted(pid) {
    var data = emLoadMatrix(pid);
    var rows = (data && data.deletedRows) || [];
    var lines = rows
      .map(function (row) {
        var mark = row.webctrlDeleted || {};
        return '<tr><td style="padding:2px 8px 2px 0">' + _escHtml(row.building || '') + '</td><td style="padding:2px 8px">' + _escHtml(row.equipName || '') + '</td><td style="padding:2px 0 2px 8px">Deleted in WebCTRL on ' + _escHtml(dateText(mark.date)) + ', seen in the backup of ' + _escHtml(dateText(mark.seenInBackup)) + '</td></tr>';
      })
      .join('');
    dialog(
      'Deleted in WebCTRL',
      para('These rows are of units that WebCTRL deleted. Their data is kept. They are not counted as equipment.') + (lines ? '<table data-bk-deleted-table style="border-collapse:collapse;color:var(--text);width:100%"><thead><tr><th style="text-align:left;padding:2px 8px 2px 0">Building</th><th style="text-align:left;padding:2px 8px">Equipment</th><th style="text-align:left;padding:2px 0 2px 8px">What the backup says</th></tr></thead><tbody>' + lines + '</tbody></table>' : para('No row is marked.')),
      CLOSE_BUTTON
    );
  }

  function dialog(title, body, foot, width) {
    _ecAirShow(DIALOG_ID, _ecAirDialogHtml(DIALOG_ID, title, body, foot, width));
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

  /**
   * Opens the window "WebCTRL backup". Every user gets the data of the shared file store (openShared). On the computer of the reader, a backup that is
   * not imported yet, or whose data is not in the shared store yet, opens its review first: the import is the next step there.
   */
  function open(pid) {
    if (!readerAvailable()) return openShared(pid);
    var record = sget(KEY_PREFIX + pid, null);
    var held = newestServerOf(record);
    return openReview(pid, function (files) {
      return !!held && (!files.length || (!waitingFile(files, record) && !!record.servers[held].share));
    });
  }

  /** Opens the review of a backup file of this computer: the picked one (fileName), else the one that waits for its import, else the newest. sharedFirst(files) true = show the data of the shared store, not the review. When the file has no pack yet the reader builds it first (about two minutes); the page stays usable. */
  function openReview(pid, sharedFirst, fileName) {
    dialog('WebCTRL backup', '<p style="' + NOTE_STYLE + '">Looking for the WebCTRL backup...</p>', CLOSE_BUTTON);
    _bk.session = { pid: pid, stage: 'list' };
    return listBackups().then(function (list) {
      if (!document.getElementById(DIALOG_ID)) return;
      if (sharedFirst && sharedFirst(list.files)) return openShared(pid);
      var picked = list.files.filter(function (file) { return file.name === fileName; })[0];
      var file = picked || waitingFile(list.files, sget(KEY_PREFIX + pid, null), recordsOfOtherProjects(pid)) || newestOf(list.files);
      if (!file) return dialog('WebCTRL backup', '<p style="' + NOTE_STYLE + '">The reader does not list a WebCTRL backup. Start the reader on this PC and put the full backup file in its backup folder.</p>', CLOSE_BUTTON);
      return step(pid, file);
    });
  }

  /** The choice of the backup file in the review, when the reader lists more than one (a project can hold the backups of several servers). */
  function filePickHtml(selected) {
    var files = ((_bk.list && _bk.list.files) || []).slice().sort(function (a, b) { return a.name < b.name ? -1 : 1; });
    if (files.length < 2) return '';
    return '<label style="display:block;margin:0 0 8px;color:var(--text)">Backup file <select data-bk-file-pick aria-label="Backup file" style="' + SELECT_STYLE + '">' + files.map(function (file) { return '<option value="' + _escHtml(file.name) + '"' + (file.name === selected ? ' selected' : '') + '>' + _escHtml(file.name) + '</option>'; }).join('') + '</select></label>';
  }

  /* -- the window for every user: the data of the backup in the shared file store -- */
  var SERVER_LISTS = [
    ['schedules', 'Schedules', 'Show the schedules'],
    ['alarms', 'Alarms', 'Show the alarms'],
    ['other', 'Changes by operators at no single unit', 'Show the changes'],
    ['trends', 'Trend points of a device or an area, not of a unit', 'Show the list'],
    ['air', 'Air handlers by the network links', 'Show the list'],
    ['pictures', 'Pictures', 'Show the list'],
  ];

  /** Opens the data of the backup of one server of the record (the newest when none is named). A user who cannot get it sees the one sentence that says why. */
  function openShared(pid, serverName) {
    var session = (_bk.session = { pid: pid, stage: 'shared', server: serverName || newestServerOf(sget(KEY_PREFIX + pid, null)), share: null, message: '', building: '', units: null, picked: '' });
    renderShared();
    return openShare(pid, session.server).then(
      function (share) {
        session.share = share;
        renderShared();
      },
      function (error) {
        session.message = sentenceOf(error);
        renderShared();
      }
    );
  }

  function serverListCount(kind, share) {
    var counts = share.manifest.counts || {};
    if (kind === 'schedules') return plural(Number(counts.scheduleOwners) || 0, 'place or group', 'places and groups');
    if (kind === 'alarms') return plural(Number(counts.alarmRows) || 0, 'record', 'records');
    if (kind === 'other') return plural(Number(share.manifest.otherChanges) || 0, 'record', 'records');
    if (kind === 'trends') return plural(Number(share.manifest.otherTrendPoints) || 0, 'trend point', 'trend points');
    if (kind === 'pictures') return plural(Number(counts.pictures) || 0, 'picture', 'pictures');
    return '';
  }

  function renderShared() {
    var session = _bk.session;
    if (!session || session.stage !== 'shared') return;
    var servers = (sget(KEY_PREFIX + session.pid, null) || {}).servers || {};
    var server = servers[session.server];
    var title = server ? 'WebCTRL backup of ' + dateText(server.backupDate) : 'WebCTRL backup';
    var foot = (readerAvailable() ? '<button type="button" class="btn btn-ghost btn-sm" data-bk-review title="Read the backup file of this computer. You see what an import changes before anything is saved.">Import from this computer</button>' : '') + CLOSE_BUTTON;
    var names = Object.keys(servers);
    var choose = names.length > 1
      ? '<label style="display:block;margin:0 0 8px;color:var(--text)">Server <select data-bk-server-pick aria-label="Server" style="' + SELECT_STYLE + '">' + names.map(function (name) { return '<option value="' + _escHtml(name) + '"' + (name === session.server ? ' selected' : '') + '>' + _escHtml(name) + '</option>'; }).join('') + '</select></label>'
      : '';
    var intro = server ? para('<b>Server ' + _escHtml(session.server) + '.</b> State of the server on ' + _escHtml(dateText(server.backupDate)) + (server.backupLocal ? ' (' + _escHtml(server.backupLocal) + ')' : '') + '.') : '';
    if (!session.share) {
      return dialog(title, choose + intro + (session.message ? '<p data-bk-message style="' + WARN_STYLE + '">' + _escHtml(session.message) + '</p>' : para('Reading the data of the backup from the shared file store...')), foot);
    }
    var share = session.share;
    var counts = share.manifest.counts || {};
    var count = function (value, one, many) { return plural(Number(value) || 0, one, many); };
    var body =
      choose +
      intro +
      para('Every signed-in user can open this data on any computer. It is in the shared file store of the site. Nothing in this window changes the Equipment Matrix.') +
      '<p data-bk-counts style="' + NOTE_STYLE + '">' +
      [count(counts.units, 'unit', 'units'), count(counts.programs, 'control program', 'control programs'), count(counts.trendPoints, 'trend point', 'trend points'), count(counts.links, 'network link', 'network links'), count(counts.auditRows, 'log record', 'log records'), count(counts.pictures, 'picture', 'pictures')].join(', ') +
      '.</p>' +
      heading('A unit of the backup') +
      para('Choose a unit to open its settings, operator changes, trend points, network links, schedules, alarms and pictures. A unit that is not in the Equipment Matrix opens here too.') +
      '<div data-bk-picker>' + pickerHtml(share, session) + '</div><div data-bk-picked></div>' +
      heading('Lists of the whole server') +
      SERVER_LISTS.map(function (list) {
        var countText = serverListCount(list[0], share);
        return (
          '<div style="font-size:12px;padding:2px 0;color:var(--text)"><span style="color:var(--text3)">' + list[1] + (countText ? ' (' + countText + ')' : '') + ':</span> ' +
          '<a href="#" data-bk-list="' + list[0] + '" style="color:var(--accent);font-weight:600">' + list[2] + '</a><div data-bk-list-box="' + list[0] + '"></div></div>'
        );
      }).join('');
    dialog(title, body, '<button type="button" class="btn btn-ghost btn-sm" data-bk-compare title="Units of the same building and program whose settings differ from most units. Nothing is saved.">Compare the settings</button>' + foot, 1100);
  }

  /** The two lists that choose a unit of the backup: the building, then the units of that building in the order of the WebCTRL tree. */
  function pickerHtml(share, session) {
    var buildingOptions = share.buildings.map(function (name, index) { return '<option value="' + index + '"' + (session.building === String(index) ? ' selected' : '') + '>' + _escHtml(name || NO_BUILDING) + '</option>'; }).join('');
    var unitOptions = (session.units || []).map(function (one) { return '<option value="' + _escHtml(one.ref) + '"' + (session.picked === one.ref ? ' selected' : '') + '>' + _escHtml(one.label) + '</option>'; }).join('');
    return (
      '<label style="display:inline-block;margin:0 12px 6px 0;color:var(--text)">Building <select data-bk-pick-building aria-label="Building of the backup" style="' + SELECT_STYLE + '"><option value="">Choose a building</option>' + buildingOptions + '</select></label>' +
      (session.units ? '<label style="display:inline-block;margin:0 0 6px;color:var(--text)">Unit <select data-bk-pick-unit aria-label="Unit of the backup" style="' + SELECT_STYLE + '"><option value="">Choose a unit (' + session.units.length.toLocaleString() + ')</option>' + unitOptions + '</select></label>' : '')
    );
  }
  function sharedBox(selector) {
    return document.querySelector('#' + DIALOG_ID + ' ' + selector);
  }
  function pickBuilding(value) {
    var session = _bk.session;
    if (!session || session.stage !== 'shared' || !session.share) return Promise.resolve();
    var share = session.share;
    session.building = value;
    session.units = null;
    session.picked = '';
    var redraw = function (pickedHtml) {
      if (_bk.session !== session) return;
      if (sharedBox('[data-bk-picker]')) sharedBox('[data-bk-picker]').innerHTML = pickerHtml(share, session);
      if (sharedBox('[data-bk-picked]')) sharedBox('[data-bk-picked]').innerHTML = pickedHtml;
    };
    if (value === '') {
      redraw('');
      return Promise.resolve();
    }
    var building = share.buildings[Number(value)];
    return unitNamesOf(share).then(
      function (names) {
        var prefix = building ? building + ' > ' : '';
        var units = [];
        share.manifest.groups.forEach(function (group) {
          if (group.building !== building) return;
          group.refs.forEach(function (ref) {
            var label = names.labels[ref] || String(ref).replace(/^#/, '');
            units.push({ ref: ref, label: prefix && label.indexOf(prefix) === 0 ? label.slice(prefix.length) : label });
          });
        });
        if (session.building !== value) return;
        session.units = units;
        redraw('');
      },
      function (error) { redraw(warnHtml(sentenceOf(error))); }
    );
  }
  function pickUnit(ref) {
    var session = _bk.session;
    if (!session || session.stage !== 'shared' || !session.share) return Promise.resolve();
    var share = session.share;
    var box = sharedBox('[data-bk-picked]');
    session.picked = ref;
    if (!box) return Promise.resolve();
    if (!ref) {
      box.innerHTML = '';
      return Promise.resolve();
    }
    box.innerHTML = noteHtml('Reading the unit...');
    return Promise.all([unitOf(share, ref), share.read('picture-list', picturesOfText), unitNamesOf(share)]).then(
      function (parts) {
        if (_bk.session === session && session.picked === ref) box.innerHTML = parts[0] ? pickedUnitHtml(share, parts[0], parts[1], parts[2].labels) : noteHtml(TEXT_NOT_IN_BACKUP);
      },
      function (error) {
        if (_bk.session === session && session.picked === ref) box.innerHTML = warnHtml(sentenceOf(error));
      }
    );
  }
  function factLine(label, value) {
    return '<div style="font-size:12px;padding:2px 0"><span style="color:var(--text3)">' + _escHtml(label) + ':</span> ' + _escHtml(value) + '</div>';
  }
  /** The facts of one unit of the backup (the line of its unit file), its pictures and the lines that open its views. */
  function pickedUnitHtml(share, unit, pictures, labels) {
    var sensors = (unit.occupancySources || [])
      .map(function (source) { return labels[source.unit] || String(source.unit).replace(/^#/, ''); })
      .filter(function (name, index, all) { return all.indexOf(name) === index; });
    var countOf = function (kind) { return pictures.filter(function (picture) { return picture.ref === unit.ref && picture.kind === kind; }).length; };
    var pictureLinks = pictureLinksHtml({ graphic: countOf('graphic'), program: countOf('program') }, function (kind) {
      return 'data-bk-unit-pictures="' + kind + '" data-bk-server="' + _escHtml(share.server) + '" data-bk-ref="' + _escHtml(unit.ref) + '" data-bk-unit="' + _escHtml(unit.name) + '"';
    });
    return (
      '<div data-bk-facts style="margin:6px 0 4px;padding:8px 10px;border:1px solid var(--border);border-radius:6px">' +
      '<div data-bk-picked-name style="font-weight:600;font-size:12px;color:var(--text);margin-bottom:4px;word-break:break-word">' + _escHtml(unitLabel(unit)) + '</div>' +
      factLine('Building', unit.building || NO_BUILDING) +
      factLine('Control program', unit.program || 'Not in the backup') +
      factLine('Controller', unit.controller ? String(unit.controller).replace(/^#/, '') : 'Not in the backup') +
      factLine('Device', unit.device || 'Not in the backup') +
      factLine('Values saved on the unit', (Number(unit.ownCount) || 0).toLocaleString()) +
      factLine('Occupancy sensor units', sensors.length ? sensors.join(', ') : 'None') +
      factLine('Notes', unit.notes || 'None') +
      pictureLine(share.dateText, pictureLinks) +
      viewLines(share.server, unit.ref, share.dateText, null) +
      '</div>'
    );
  }

  /* The lists of the whole server (the second part of the window). Each gives the HTML of its box. */
  function otherFileCount(share) {
    return Object.keys(share.manifest.files).filter(function (name) { return name.indexOf('changes-other/') === 0; }).length;
  }
  /** Reads the next file of the log records that are at no single unit (the newest records are in the first file). state = share.other. */
  function readOtherFile(share, state) {
    if (state.filesRead >= otherFileCount(share)) return Promise.resolve();
    return share.read('changes-other/' + (state.filesRead + 1), JSON.parse).then(function (rows) {
      state.filesRead++;
      state.rows = state.rows.concat(rows);
      state.events = logEventsOf(state.rows);
    });
  }
  function otherHeadHtml(share, state) {
    var unread = state.rows.length - state.events.length;
    return (
      (Number(share.manifest.otherChanges) || 0).toLocaleString() + ' records of the log are at no single unit: at a building, at an area, or at no place. ' + state.events.length.toLocaleString() + ' are read, the newest first.' +
      (unread ? ' ' + unread.toLocaleString() + ' more have a date that could not be read and are not shown.' : '') +
      (state.filesRead < otherFileCount(share) ? ' <a href="#" data-bk-other-more style="color:var(--accent);font-weight:600">Read older records</a>' : '')
    );
  }
  function otherResultHtml(state) {
    var result = otherChangesShown(state.events, state.filter);
    return (
      '<div data-bk-other-count style="color:var(--text);margin-top:4px">' +
      (result.matched > result.shown.length ? 'The first ' + result.shown.length.toLocaleString() + ' of ' + result.matched.toLocaleString() + ' records' : plural(result.matched, 'record', 'records')) +
      (state.filter.trim() ? ' with this text' : '') + ', newest first.</div>' +
      (result.shown.length ? scrollBox(changeTableHtml(result.shown, true)) : '')
    );
  }
  function pictureListHtml(pictures) {
    if (!pictures.length) return noteHtml('The backup holds no picture.');
    var rows = pictures
      .map(function (picture, index) {
        return '<tr data-bk-picture-row>' + cellHtml(picture.building || NO_BUILDING) + cellHtml(picture.name) + cellHtml(picture.page || 'None') + '<td style="' + CELL + '"><a href="#" data-bk-picture="' + index + '" style="color:var(--accent);font-weight:600">Open</a></td></tr>';
      })
      .join('');
    return scrollBox(tableHtml(['Building', 'Unit or program', 'Page', 'Picture'], rows));
  }
  var SERVER_VIEWS = {
    schedules: function (share) {
      return share.read('schedules', jsonlRecords).then(function (owners) {
        var list = allSchedulesOf(owners);
        return list.length ? scrollBox(scheduleListHtml(list)) : noteHtml('The backup holds no schedule.');
      });
    },
    alarms: function (share) {
      return Promise.all([share.read('alarms', jsonlRecords), unitNamesOf(share)]).then(function (parts) {
        var unitOfId = {};
        Object.keys(parts[1].ids).forEach(function (id) { unitOfId[id] = parts[1].labels[parts[1].ids[id]]; });
        return alarmListHtml(alarmListOf(parts[0], null), unitOfId);
      });
    },
    other: function (share) {
      var state = (share.other = share.other || { rows: [], events: [], filesRead: 0, filter: '' });
      return (state.filesRead ? Promise.resolve() : readOtherFile(share, state)).then(function () {
        return (
          '<div data-bk-other-head style="color:var(--text);margin-top:4px">' + otherHeadHtml(share, state) + '</div>' +
          '<label style="display:block;margin:6px 0;color:var(--text)">Find <input type="search" data-bk-other-find value="' + _escHtml(state.filter) + '" placeholder="A place, an operator or a word" style="' + SELECT_STYLE + ';width:60%"></label>' +
          '<div data-bk-other-result>' + otherResultHtml(state) + '</div>'
        );
      });
    },
    trends: function (share) {
      return share.read('trend-points-other', function (text) { return parseTrendPoints(csvParseText(text)); }).then(function (points) { return otherTrendsHtml(points, share.backupDate); });
    },
    air: function (share) {
      return share.read('air-handlers', function (text) { return parseAirHandlers(csvParseText(text)); }).then(airHandlerListHtml);
    },
    pictures: function (share) {
      return share.read('picture-list', picturesOfText).then(pictureListHtml);
    },
  };
  function openServerList(link) {
    var session = _bk.session;
    var kind = link.getAttribute('data-bk-list');
    var box = link.parentNode.querySelector('[data-bk-list-box="' + kind + '"]');
    if (!session || session.stage !== 'shared' || !session.share || !box || !SERVER_VIEWS[kind]) return Promise.resolve();
    return fillBox(box, function () { return SERVER_VIEWS[kind](session.share); });
  }
  /** "Read older records" of the list of the changes at no single unit: reads the next file and shows the list again with the same filter. */
  function readMoreOtherChanges() {
    var share = _bk.session && _bk.session.share;
    if (!share || !share.other) return Promise.resolve();
    return readOtherFile(share, share.other).then(
      function () {
        if (sharedBox('[data-bk-other-head]')) sharedBox('[data-bk-other-head]').innerHTML = otherHeadHtml(share, share.other);
        if (sharedBox('[data-bk-other-result]')) sharedBox('[data-bk-other-result]').innerHTML = otherResultHtml(share.other);
      },
      function (error) { showToast(sentenceOf(error), 'error'); }
    );
  }
  /** Opens one picture of the picture list of the whole server (the row index of the list). */
  function openListedPicture(index) {
    var share = _bk.session && _bk.session.share;
    if (!share) return Promise.resolve();
    return share.read('picture-list', picturesOfText).then(function (pictures) {
      var picture = pictures[index];
      if (picture) showPictures(share, [picture], picture.name + ': ' + (picture.page || 'Picture') + ' (WebCTRL backup, ' + share.dateText + ')');
    });
  }

  function step(pid, file) {
    if (!document.getElementById(DIALOG_ID)) return;
    var pack = file.pack || { state: 'none' };
    var where = filePickHtml(file.name) || '<p style="' + NOTE_STYLE + '">Backup file <b>' + _escHtml(file.name) + '</b>.</p>';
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

  /** The pack of a backup: { file, info, units, unitNames, pictures, trendCounts, share, programs ({ program: { modified, points } } or null), changes (unit-changes.jsonl or null) } (read once, kept while the page is open). share = the list of the files for the shared store { manifest: { sha256, size }, files: [{ sha256, size }] }, or null when the reader cannot give it (an older reader). */
  function loadPack(file) {
    var key = file.name + '|' + file.size + '|' + file.mtime;
    if (_bk.packs[key]) return Promise.resolve(_bk.packs[key]);
    var text = function (name) {
      return readerFetch('/backup/pack?name=' + encodeURIComponent(file.name) + '&file=' + encodeURIComponent(name)).then(function (response) { return response.text(); });
    };
    // An older pack may hold no trend-points.csv: the counts are then missing (null), never made up.
    var trendText = text('trend-points.csv').catch(function () { return null; });
    var shareList = readerFetch('/backup/share?name=' + encodeURIComponent(file.name))
      .then(function (response) { return response.json(); })
      .then(function (list) { return list && list.manifest && Array.isArray(list.files) ? list : null; }, function () { return null; });
    // A pack made before 2026-12-29 has no point lists and no log lines: the refresh then does the units only, and the review says so.
    var programText = text('program-points.jsonl').catch(function () { return null; });
    var changeText = text('unit-changes.jsonl').catch(function () { return null; });
    return Promise.all([text('pack-info.json'), text('units.jsonl'), text('picture-list.csv'), trendText, shareList, programText, changeText]).then(function (texts) {
      var units = parseJsonl(texts[1]).records;
      var unitNames = {};
      units.forEach(function (unit) { unitNames[unit.ref] = unit.name; });
      var programs = null;
      if (texts[5] !== null) {
        programs = {};
        parseJsonl(texts[5]).records.forEach(function (one) { programs[one.program] = one; });
      }
      var pack = { file: file, info: JSON.parse(texts[0]), units: units, unitNames: unitNames, pictures: picturesOfText(texts[2]), trendCounts: texts[3] === null ? null : trendCountsOf(parseTrendPoints(csvParseText(texts[3]))), share: texts[4], programs: programs, changes: texts[6] === null ? null : parseJsonl(texts[6]).records };
      if (pack.share) _bk.packs[key] = pack; // with no list the next open asks the reader again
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

  /** The names of the buildings of the project (the utility data, scope of the project: getUDBldgs, the one list). */
  function projectBuildingNames(pid) {
    var list = typeof getUDBldgs === 'function' ? getUDBldgs(pid) || [] : [];
    return list.map(function (building) { return building && building.name; }).filter(Boolean);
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
        var earlier = heldServerOf(record, header.server, file.name);
        var saved = (earlier && record.servers[earlier].buildingMap) || null;
        var projectNames = projectBuildingNames(pid);
        var proposal = proposeBuildingMap(pack.units, data.rows, { matchName: btMatchBuildingName, extraNames: projectNames });
        var matrixNames = matrixBuildingNames(data.rows);
        projectNames.forEach(function (name) { if (matrixNames.indexOf(name) < 0) matrixNames.push(name); });
        matrixNames.sort(function (a, b) { return a.localeCompare(b); });
        var declined = (earlier && record.servers[earlier].declined) || [];
        var map = {};
        // The default of a backup building: the building that was chosen before, else "Do not add" when the user chose that before, else the building whose name matches, else a NEW building (never dropped).
        Object.keys(proposal.map).forEach(function (name) {
          map[name] = saved && saved[name] !== undefined && matrixNames.indexOf(saved[name]) >= 0 ? saved[name] : declined.indexOf(name) >= 0 ? '' : proposal.map[name] || (name ? NEW_BUILDING : '');
        });
        _bk.session = { pid: pid, stage: 'review', pack: pack, map: map, proposal: proposal, ticked: {}, matrixNames: matrixNames, review: null, message: '' };
        renderReview();
      },
      function () {
        dialog('WebCTRL backup', '<p style="' + WARN_STYLE + '">The pack files could not be read from the reader.</p>', CLOSE_BUTTON);
      }
    );
  }

  /**
   * The refresh of the Equipment Matrix by this backup (app/matrix-refresh.js holds the rules). The name rule is plan() (the one owner); a new row is made by the point list import of the matrix,
   * so that its type comes from the type functions of the matrix. Nothing is written.
   */
  function refreshOf(session, data) {
    var header = session.pack.info._header;
    var record = sget(KEY_PREFIX + session.pid, null);
    var held = heldServerOf(record, header.server, session.pack.file.name);
    var priorUnits = (held && record.servers[held].units) || {};
    var priorRefs = {};
    Object.keys(priorUnits).forEach(function (rowId) { priorRefs[rowId] = priorUnits[rowId].ref; });
    var knownRowIds = {}; // the rows that any server of the record holds
    Object.keys((record && record.servers) || {}).forEach(function (name) { Object.keys(record.servers[name].units || {}).forEach(function (rowId) { knownRowIds[rowId] = true; }); });
    var map = resolveBuildingMap(session.map, session.matrixNames).map;
    var matrixFunctions = { detectColMap: emDetectColMap, extractGroups: emExtractEquipmentGroups, groupToRow: emGroupToMatrixRow };
    return MatrixRefresh.compute(
      { knownRowIds: knownRowIds, server: header.server, backupDate: header.backupDate, matrixImportedAt: data.importedAt || '', rows: data.rows, deletedRows: data.deletedRows || [], units: session.pack.units, buildingMap: map, priorRefs: priorRefs, programs: session.pack.programs || {}, changes: session.pack.changes || [] },
      {
        matchByName: function (units, rows) { return plan({ units: units, rows: rows, buildingMap: map, airStore: null, fromText: '' }); },
        buildRow: function (unit, names, building, id) { return MatrixRefresh.buildRowThroughImport(matrixFunctions, unit, names, building, id); },
        repeatedName: emRepeatedPointStoredName,
      }
    );
  }

  /** How many rows the refresh changes, adds, moves or brings back. */
  function refreshChangeCount(refresh) {
    return Object.keys(refresh.patches).length + refresh.newRows.length + refresh.deletedIds.length + refresh.revivedIds.length;
  }

  function currentReview() {
    var session = _bk.session;
    var data = emLoadMatrix(session.pid);
    var refresh = refreshOf(session, data);
    var after = MatrixRefresh.previewRows(data.rows, data.deletedRows, refresh); // the rows as they will be: the units are joined to these
    var review = plan({ units: session.pack.units, rows: after.rows, buildingMap: resolveBuildingMap(session.map, session.matrixNames).map, airStore: sget(EC_AIR_KEY + session.pid, null), fromText: fromTextOf(session.pack), server: session.pack.info._header.server });
    review.refresh = refresh;
    return review;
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
      refreshPaired: review.refresh ? Object.keys(review.refresh.patches).filter(function (id) { return review.refresh.patches[id].unitRef; }).length : 0,
      refreshRenamed: review.refresh ? review.refresh.lists.renamed.length : 0,
      refreshSplit: review.refresh ? review.refresh.lists.split.length : 0,
      refreshAdded: review.refresh ? review.refresh.lists.added.length : 0,
      refreshDeleted: review.refresh ? review.refresh.lists.deleted.length : 0,
      refreshPointsAdded: review.refresh ? review.refresh.lists.pointsAdded.length : 0,
      refreshPointsRenamed: review.refresh ? review.refresh.lists.pointsRenamed.length : 0,
      refreshPointsMarked: review.refresh ? review.refresh.lists.gone.length : 0,
      refreshPointsOpen: review.refresh ? review.refresh.lists.open.length : 0,
    };
  }

  /** The part of the review that tells what the refresh of the matrix changes (each list says who, from what, to what). */
  function refreshHtml(refresh, pack) {
    var lists = refresh.lists;
    var paired = Object.keys(refresh.patches).filter(function (id) { return refresh.patches[id].unitRef; }).length;
    var html = heading('Refresh of the matrix');
    if (!pack.programs) html += '<p data-bk-no-programs style="' + WARN_STYLE + '">This pack has no point lists of the programs. Only the units are refreshed. Open the backup again with the present reader to refresh the points too.</p>';
    html +=
      para('<b>Rows joined to their unit: ' + paired.toLocaleString() + ' new, the others were joined before.</b> The row keeps its id and gets the WebCTRL reference name of the unit.') +
      para('<b>Renamed: ' + lists.renamed.length.toLocaleString() + '.</b> The row gets the present WebCTRL name. The earlier name stays in the row, so pictures and search by the old name still work.') +
      listHtml('data-bk-renamed', lists.renamed.map(function (x) { return x.building + ': ' + x.from + ' -> ' + x.to + ' (' + x.why + ')'; })) +
      (lists.spelled.length ? para('<b>Joined by spelling: ' + lists.spelled.length.toLocaleString() + '.</b> WebCTRL spells the name a little different. The row keeps its name and stores the WebCTRL spelling.') + listHtml('data-bk-spelled', lists.spelled.map(function (x) { return [x.building, [x.name, x.webctrlName].join(' = WebCTRL ')].join(': '); })) : '') +
      para('<b>Split: ' + lists.split.length.toLocaleString() + ' new rows.</b> One row stood for several units. The first unit keeps the row, its id and its history. Each other unit gets its own row.') +
      listHtml('data-bk-split', lists.split.map(function (x) { return x.building + ': ' + x.name + ' keeps ' + x.kept + '; new row for ' + x.added; })) +
      para('<b>Rows added for units that have no row: ' + lists.added.length.toLocaleString() + '.</b> Each row has all the points of its program, with a dash where no value is known.') +
      listHtml('data-bk-added', lists.added.map(function (x) { return x.building + ': ' + x.name + ' (' + x.points + ' points)'; })) +
      para('<b>Deleted in WebCTRL: ' + lists.deleted.length.toLocaleString() + '.</b> The log of WebCTRL names the deletion. The row moves to "Deleted in WebCTRL" with the date. It is not counted as equipment. Nothing is erased.') +
      listHtml('data-bk-deleted-list', lists.deleted.map(function (x) { return x.building + ': ' + x.name + ' (deleted ' + x.date + ')'; })) +
      heading('Points') +
      para('<b>Points added: ' + lists.pointsAdded.length.toLocaleString() + '.</b> The present program of the unit has these points and the row lacks them. They show a dash until a value is known.') +
      para('<b>Points with a new name: ' + lists.pointsRenamed.length.toLocaleString() + '.</b> The row stored an earlier name of the point. It gets the name that WebCTRL shows now and keeps its value.') +
      listHtml('data-bk-points-renamed', lists.pointsRenamed.map(function (x) { return x.row + ': ' + x.from + ' -> ' + x.to; })) +
      para('<b>Marked "not in the present program": ' + lists.gone.length.toLocaleString() + '.</b> The program of the unit changed after the matrix was made and no longer has the point. The point leaves the default list and the counts, with its value. One click in the point list shows it.') +
      listHtml('data-bk-gone', lists.gone.map(function (x) { return x.row + ': ' + x.name + ' (' + x.why + ')'; })) +
      para('<b>Open: ' + lists.open.length.toLocaleString() + '.</b> The row has these points, the program of the unit has no point by this name, and nothing shows that the program changed. They stay as they are.') +
      listHtml('data-bk-open-points', lists.open.map(function (x) { return x.row + ': ' + x.name; }));
    if (lists.duplicateIds.length) html += para('<b>Deleted rows with the id of a live row: ' + lists.duplicateIds.length.toLocaleString() + '.</b> The live row wins. The deleted entry stays because it holds a value that the live row does not.') + listHtml('data-bk-duplicate-ids', lists.duplicateIds.map(function (x) { return x.building + ': ' + x.name; }));
    if (lists.programMissing.length) html += para('<b>No point list for the program: ' + lists.programMissing.length.toLocaleString() + ' units.</b> Their points are not changed.') + listHtml('data-bk-program-missing', lists.programMissing.map(function (x) { return x.row + ': ' + x.program + ' (' + x.why + ')'; }));
    if (lists.skipped.length) html += para('<b>Not changed: ' + lists.skipped.length.toLocaleString() + ' rows.</b> They follow a newer backup.') + listHtml('data-bk-skipped', lists.skipped.map(function (x) { return x.row + ': ' + x.why; }));
    if (lists.unmappedUnits.length) html += para('<b>Units with no building in this project: ' + lists.unmappedUnits.length.toLocaleString() + '.</b> They are listed, never skipped silently.') + listHtml('data-bk-unmapped', lists.unmappedUnits.map(function (x) { return [x.building || 'no building', x.name, x.reason].join(': '); }));
    if (lists.unmappedMatrixBuildings.length) html += para('<b>Matrix buildings with no backup building: ' + lists.unmappedMatrixBuildings.length + '.</b>') + listHtml('data-bk-unmapped-matrix', lists.unmappedMatrixBuildings.map(function (x) { return x.building + '. ' + x.reason; }));
    return html;
  }

  /** The backup buildings that are not matched to a building of the project: each with its name, its unit count, what Import does, and its units. */
  function newBuildingsHtml(session, review) {
    var resolved = resolveBuildingMap(session.map, session.matrixNames);
    var unitsOf = groupBy(session.pack.units, function (unit) { return unit.building || ''; });
    var html = '';
    review.buildings.forEach(function (building) {
      var choice = session.map[building.name];
      if (!building.name || (choice !== NEW_BUILDING && choice !== '')) return;
      var made = choice === NEW_BUILDING;
      var name = resolved.map[building.name];
      var action = made
        ? (resolved.newNames.indexOf(name) >= 0 ? 'Import adds the building "' + name + '" to this project, with no meters and no area, and one row for each of its units.' : 'Import adds one row for each unit to the building "' + name + '" of this project.')
        : 'Import adds nothing of this building. Choose "Add as new building" or a building of this project to add its units.';
      html += para('<b data-bk-new-building>' + _escHtml(building.name) + ': ' + plural(building.unitCount, 'unit', 'units') + '.</b> ' + _escHtml(action)) + listHtml('data-bk-new-building-units', (unitsOf[building.name] || []).map(unitLabel));
    });
    return html;
  }

  function renderReview() {
    var session = _bk.session;
    if (!session || session.stage !== 'review') return;
    var header = session.pack.info._header;
    var review = currentReview();
    session.review = review;
    var counts = reviewCounts(review);
    var stop = importStop(session);
    var pointer = session.pack.share ? storePointer(header.server, session.pack.share) : null;
    var option = function (value, label, selected) {
      return '<option value="' + _escHtml(value) + '"' + (selected ? ' selected' : '') + '>' + _escHtml(label) + '</option>';
    };
    var buildingRows = review.buildings
      .map(function (building) {
        var choose = building.name
          ? '<select data-bk-building="' + _escHtml(building.name) + '" aria-label="Building in this project for ' + _escHtml(building.name) + '" style="font-size:12px;padding:3px 6px;background:var(--s2);border:1px solid var(--border);color:var(--text);border-radius:4px;max-width:100%">' +
            option(NEW_BUILDING, 'Add as new building: ' + newBuildingName(building.name), session.map[building.name] === NEW_BUILDING) +
            option('', 'Do not add', session.map[building.name] === '') +
            session.matrixNames.map(function (name) { return option(name, name, session.map[building.name] === name); }).join('') +
            '</select>' + (session.map[building.name] && session.map[building.name] !== NEW_BUILDING && session.proposal.how[building.name] === 'name' && session.map[building.name] === session.proposal.map[building.name] ? '<div data-bk-name-like style="font-size:11px;color:var(--text2);margin-top:2px">The name looks like "' + _escHtml(session.map[building.name]) + '". Check that this is the same building, or choose another.</div>' : '')
          : 'Not added: the unit is directly under the site';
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
      filePickHtml(session.pack.file.name) +
      (session.message || stop ? '<p data-bk-message style="' + WARN_STYLE + '">' + _escHtml(session.message || stop) + '</p>' : '') +
      para('<b>Server ' + _escHtml(header.server) + '.</b> State of the server on ' + _escHtml(dateText(header.backupDate)) + ' (' + _escHtml(header.backupLocal) + '). Nothing is saved until you press Import. Import brings the Equipment Matrix up to this backup: each unit gets one row with its present name and the points of its present program. No row id changes, no value is replaced, and nothing is erased.') +
      heading('Buildings') +
      '<table style="border-collapse:collapse;color:var(--text);width:100%"><thead><tr><th style="text-align:left;padding:2px 6px 2px 0">Building in the backup</th><th style="padding:2px 6px">Units</th><th style="text-align:left;padding:2px 0">Building in this project</th></tr></thead><tbody>' + buildingRows + '</tbody></table>' +
      newBuildingsHtml(session, review) +
      heading('Units') +
      para('<b>Matched to one row: ' + counts.matched.toLocaleString() + '.</b>') +
      para('<b>Matched to several rows: ' + plural(counts.severalUnits, 'unit', 'units') + '.</b> A name that is on more than one unit, and nothing else that is equal settles it. These are listed, not set.') +
      listHtml('data-bk-several', severalText) +
      para('<b>In the backup, with no row after the refresh: ' + counts.notInMatrix.toLocaleString() + '.</b> These are listed, not set.') +
      listHtml('data-bk-notinmatrix', review.notInMatrix.map(unitLabel)) +
      para('<b>In the matrix, not in the backup: ' + counts.notInBackup.toLocaleString() + '.</b> There is no proof that WebCTRL deleted these. They stay as they are.') +
      listHtml('data-bk-notinbackup', review.notInBackup.map(function (row) { return row.building + ' / ' + rowLabel(row); })) +
      (counts.notInProject ? para('<b>Units not added: ' + counts.notInProject.toLocaleString() + '.</b> Each unit is listed with its reason. Nothing is skipped without a line here.') + listHtml('data-bk-not-added', review.notAdded.map(function (item) { return unitLabel(item.unit) + ' (' + (item.unit.building || NO_BUILDING) + '): ' + item.reason; })) : '') +
      refreshHtml(review.refresh, session.pack) +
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
      (review.air.oneWay ? para(review.air.oneWay.toLocaleString() + ' of the units with one air handler are linked in one direction only in the backup.') : '') +
      (pointer ? heading('Data for every user') + para('Import sends the data of the backup to the shared file store of the site: <b data-bk-share-size>' + plural(pointer.files, 'file', 'files') + ', ' + megabytes(pointer.bytes) + '</b>. A file that is there already is not sent again.') : '');
    var changeCount = review.areas.fill.length + Object.keys(airChangesToSave(review, session.ticked)).length + refreshChangeCount(review.refresh);
    var record = sget(KEY_PREFIX + session.pid, null);
    var nothing = !review.matched.length || (!changeCount && !!record && sameFacts(record, buildRecord(review)));
    dialog(
      'WebCTRL backup of ' + dateText(header.backupDate),
      body,
      '<button type="button" class="btn btn-ghost btn-sm" data-bk-cancel>Cancel</button><button type="button" class="btn btn-ghost btn-sm" data-bk-import' + (nothing || stop ? ' disabled' : '') + ' style="font-weight:700">' + (!review.matched.length ? 'Nothing matched' : nothing ? 'Nothing to import' : 'Import') + '</button>'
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

  /** The pointer of the record to the stored files of a backup (the head of this file names its fields). shareList = the list of the reader (pack.share). */
  function storePointer(server, shareList) {
    return {
      key: shareKey(server, shareList.manifest.sha256),
      sha256: shareList.manifest.sha256,
      size: shareList.manifest.size,
      files: shareList.files.length,
      bytes: shareList.files.reduce(function (sum, file) { return sum + file.size; }, 0),
    };
  }

  function buildRecord(review) {
    var session = _bk.session;
    var resolved = resolveBuildingMap(session.map, session.matrixNames);
    var header = session.pack.info._header;
    return withBackup(sget(KEY_PREFIX + session.pid, null), {
      header: header,
      file: session.pack.file.name,
      now: new Date().toISOString(),
      by: _faWho(),
      buildingMap: resolved.map,
      declined: resolved.declined,
      review: review,
      unitNames: session.pack.unitNames,
      pictureCounts: pictureCountsOf(session.pack),
      trendCounts: session.pack.trendCounts,
      share: session.pack.share ? storePointer(header.server, session.pack.share) : undefined,
    });
  }

  /** Why the import cannot share the data with every user now, or ''. An import that cannot share does not start: the data of a backup is for every user (rule 5). */
  function importStop(session) {
    var record = sget(KEY_PREFIX + session.pid, null);
    var header = session.pack.info._header;
    var held = heldServerOf(record, header.server, session.pack.file.name);
    if (held && record.servers[held].backupDate > header.backupDate) return 'This project follows the backup of ' + dateText(record.servers[held].backupDate) + ' of this server. A backup of an earlier day cannot replace it.';
    if (!shareStoreAvailable()) return 'Sign in first. Import sends the data of the backup to the shared file store of the site, so that every user can open it.';
    if (!session.pack.share) return 'The reader on this computer does not give the files for the shared file store. Start the reader again, then open this window again.';
    return '';
  }

  /* -- the files of a backup to the shared file store -- */

  /** The files that the store holds already: { <sha256>: true }. Those of the present pointer of the record (it was saved only after every upload worked). */
  function filesOfRecord(pid, server) {
    return openShare(pid, server).then(
      function (share) {
        var held = {};
        held[sget(KEY_PREFIX + pid, null).servers[share.server].share.sha256] = true; // the list itself is one stored file
        [share.manifest.files, share.manifest.pictures].forEach(function (files) {
          Object.keys(files).forEach(function (name) { held[files[name].sha256] = true; });
        });
        return held;
      },
      function () { return {}; } // no earlier share of this server can be read: every file is sent (the store keeps one copy of equal content)
    );
  }
  /** Sends one file: read from the reader, checked against its sha256 (a key of the store never changes its content), stored. Three tries. */
  function sendFile(fileName, server, entry, tryNumber) {
    return readerFetch('/backup/share-file?name=' + encodeURIComponent(fileName) + '&sha256=' + entry.sha256)
      .then(function (response) { return response.arrayBuffer(); })
      .then(function (buffer) {
        var bytes = new Uint8Array(buffer);
        return _pdfSha256HexFromBytes(bytes).then(function (sha256) {
          if (sha256 !== entry.sha256) throw new Error('the reader gave another content for a file');
          return _pdfWithAuthRetry(function () { return _pdfUploadCommit(shareKey(server, entry.sha256), _pdfBytesToBase64(bytes)); });
        });
      })
      .then(function (answer) {
        if (!answer || answer.status !== 'ok') throw new Error('the shared file store answered ' + ((answer && (answer.httpStatus || answer.status)) || 'nothing'));
      })
      .catch(function (error) {
        if (tryNumber >= UPLOAD_TRIES) throw error;
        return new Promise(function (resolve) { setTimeout(resolve, 1000 * tryNumber); }).then(function () { return sendFile(fileName, server, entry, tryNumber + 1); });
      });
  }
  /**
   * Sends the files of the backup that the store does not hold yet. A mark in this browser names the files that were sent, so that an import that stopped
   * goes on where it stopped. progress = { files, bytes, totalFiles, totalBytes } (draw() after each file). Rejects with the reason of the first failure.
   */
  function sendShare(session, progress, draw) {
    var pack = session.pack;
    var server = pack.info._header.server;
    var markKey = SENT_PREFIX + pack.share.manifest.sha256;
    return Promise.all([filesOfRecord(session.pid, server), btGraphGet(markKey)]).then(function (known) {
      var sent = known[1] || {};
      var unsaved = 0;
      var failure = null;
      var saveMarks = function () {
        unsaved = 0;
        return btGraphPut(markKey, sent).catch(function (error) { console.warn('[WebCTRL backup] no mark of the sent files:', error && error.message); });
      };
      var todo = pack.share.files.filter(function (file) { return !known[0][file.sha256] && !sent[file.sha256]; });
      progress.totalFiles = todo.length;
      progress.totalBytes = todo.reduce(function (sum, file) { return sum + file.size; }, 0);
      draw();
      return _pictureStoreRunPool(todo, UPLOAD_PARALLEL, function (file) {
        if (_bk.session !== session) failure = failure || new Error(UPLOAD_STOPPED);
        if (failure) return Promise.resolve();
        return sendFile(pack.file.name, server, file, 1).then(
          function () {
            sent[file.sha256] = true;
            progress.files++;
            progress.bytes += file.size;
            unsaved++;
            draw();
            return unsaved >= MARK_EVERY ? saveMarks() : undefined;
          },
          function (error) { failure = failure || error; }
        );
      })
        .then(saveMarks)
        .then(function () {
          if (_bk.session !== session) failure = failure || new Error(UPLOAD_STOPPED);
          if (failure) throw failure;
        });
    });
  }

  function renderSending(session, progress) {
    if (_bk.session !== session) return;
    var share = progress.totalBytes ? Math.round((100 * progress.bytes) / progress.totalBytes) : 100;
    var text = progress.totalFiles === null
      ? 'Looking for the files that the shared file store holds already...'
      : progress.files.toLocaleString() + ' of ' + progress.totalFiles.toLocaleString() + ' files sent, ' + megabytes(progress.bytes) + ' of ' + megabytes(progress.totalBytes) + '.';
    var line = sharedBox('[data-bk-send-text]');
    if (line) {
      line.textContent = text;
      sharedBox('[data-bk-send-bar]').style.width = share + '%';
      return;
    }
    dialog(
      'WebCTRL backup of ' + dateText(session.pack.info._header.backupDate),
      para('<b>The data of the backup goes to the shared file store, so that every user can open it.</b>') +
        '<p data-bk-send-text style="' + NOTE_STYLE + '">' + _escHtml(text) + '</p>' +
        '<div style="height:8px;background:var(--s3);border-radius:4px;overflow:hidden;margin:0 0 10px"><div data-bk-send-bar style="height:8px;width:' + share + '%;background:var(--accent)"></div></div>' +
        para('Keep this window open. The Equipment Matrix changes only after the last file is sent. When you stop, press Import again later: it sends only the files that are not sent yet.'),
      '<button type="button" class="btn btn-ghost btn-sm" data-bk-cancel>Stop</button>'
    );
  }

  /** Import: sends the data to the shared file store, then the review is made again from the saved data and saved: ONE save for the matrix paths, ONE for the air handler links, ONE for the record. */
  function importNow() {
    var session = _bk.session;
    if (!session || session.stage !== 'review' || importStop(session)) return Promise.resolve();
    var progress = { files: 0, bytes: 0, totalFiles: null, totalBytes: 0 };
    session.stage = 'sending';
    session.message = '';
    renderSending(session, progress);
    return sendShare(session, progress, function () { renderSending(session, progress); }).then(
      function () { return saveImport(session); },
      function (error) {
        if (_bk.session !== session) return showToast('The import of the WebCTRL backup stopped: ' + UPLOAD_STOPPED + '. Open it again and press Import to go on.', 'info');
        session.stage = 'review';
        session.message = 'The import stopped after ' + plural(progress.files, 'file', 'files') + ': ' + ((error && error.message) || 'no reason given') + '. Nothing is saved in the Equipment Matrix. Press Import again to go on with the other files.';
        renderReview();
      }
    );
  }
  function saveImport(session) {
    var pid = session.pid;
    var data = emLoadMatrix(pid);
    session.stage = 'review'; // a save that fails shows the review again, with its reason and the button "Import"
    // The files took minutes: another user can have imported a newer backup of this server meanwhile. The same stop as before the files, now on the current record. Nothing is written.
    var stop = importStop(session);
    if (stop) {
      session.message = stop;
      return renderReview();
    }
    if (!data) {
      session.message = 'The Equipment Matrix is not loaded. Press Import again in a moment.';
      return renderReview();
    }
    var review = currentReview();
    var refreshed = refreshChangeCount(review.refresh);
    // The buildings first: the one creator of project buildings (app/equipment-matrix.js). A name that the project holds is never created again, so a second press of Import (or a second import) adds nothing twice.
    var resolved = resolveBuildingMap(session.map, session.matrixNames);
    var buildingsAdded = 0;
    var buildingsSaved = Promise.resolve();
    if (resolved.newNames.length) {
      var made = emCreateProjectBuildings(pid, resolved.newNames);
      if (!made) {
        session.message = 'The project was not found. The buildings were not added.';
        return renderReview();
      }
      buildingsAdded = made.created.length;
      buildingsSaved = made.saved;
      resolved.newNames.forEach(function (name) { if (session.matrixNames.indexOf(name) < 0) session.matrixNames.push(name); }); // a retry after a failed save finds the building and adds no second one
      session.buildingsAdded = (session.buildingsAdded || 0) + buildingsAdded;
    }
    if (refreshed) {
      data.deletedRows = (data.deletedRows || []).map(function (row) { return Object.assign({}, row); }); // the stored rows are not changed before the save
      MatrixRefresh.applyInPlace(data, review.refresh);
      if (data.deletedRows) data.deletedRows = data.deletedRows.map(emStoredRowForSave);
      emAddBuildingNames(data, review.refresh.newRows.map(function (newRow) { return newRow.building; })); // the matrix list of buildings holds each building that now has rows
    }
    var filled = fillLocations(data.rows, review);
    var changes = airChangesToSave(review, session.ticked);
    var linkCount = Object.keys(changes).length;
    var oldRecord = sget(KEY_PREFIX + pid, null);
    var record = buildRecord(review);
    var recordChanged = !(oldRecord && sameFacts(oldRecord, record));
    var date = dateText(session.pack.info._header.backupDate);
    var chain = buildingsSaved;
    if (filled || refreshed) chain = chain.then(function () { return emSaveMatrix(pid, data); });
    if (linkCount) chain = chain.then(function () { return sset(EC_AIR_KEY + pid, AirSource.withLinks(sget(EC_AIR_KEY + pid, null), changes, _faWho(), new Date().toISOString())); });
    if (recordChanged) chain = chain.then(function () { return sset(KEY_PREFIX + pid, record); });
    return chain.then(
      function () {
        _bk.lastRecordBytes = JSON.stringify(record).length;
        btGraphDel(SENT_PREFIX + session.pack.share.manifest.sha256);
        closeDialog();
        var unitsAdded = review.refresh.lists.added.length;
        var notAdded = review.notInProject + review.notInMatrix.length;
        var addedText = plural(session.buildingsAdded || 0, 'building', 'buildings') + ' and ' + plural(unitsAdded, 'unit', 'units') + ' added' + (notAdded ? ', ' + plural(notAdded, 'unit', 'units') + ' not added (each is listed in the review)' : '');
        showToast('WebCTRL backup of ' + date + ': ' + addedText + '; ' + refreshed.toLocaleString() + ' rows refreshed, ' + filled.toLocaleString() + ' areas set, ' + linkCount.toLocaleString() + ' air handler links saved, ' + review.matched.length.toLocaleString() + ' units matched. Every user can open its data now.', 'success');
        var fresh = emLoadMatrix(pid);
        if (fresh && typeof emRenderTable === 'function') emRenderTable(fresh, _emFilters);
        mountButton(pid);
      },
      function (error) {
        session.message = 'The files are in the shared file store, but the import could not be saved: ' + ((error && error.message) || 'no reason given') + '. Press Import again.';
        if (_bk.session === session) renderReview();
        else showToast('The WebCTRL backup could not be saved', 'error');
      }
    );
  }

  /* ── the facts of a unit, and the pictures ──────────────────────────────────────────────────────────────── */

  /**
   * The views of one unit of the backup: { title, link, read(share, ref) -> Promise of the HTML }. Each reads the small files of the group of the unit from
   * the shared file store. The Equipment Matrix (detailHtml) and the window "WebCTRL backup" (pickedUnitHtml) show the same lines.
   */
  var UNIT_VIEWS = {
    trends: {
      title: 'Trend points in WebCTRL',
      link: 'Show the list',
      read: function (share, ref) {
        return groupFile(share, 'trend-points', ref, function (text) { return parseTrendPoints(csvParseText(text)); }).then(function (points) {
          var list = trendListOf(points, ref, share.backupDate);
          return list.length ? trendListHtml(list) : noteHtml('The backup holds no trend point of this unit.');
        });
      },
    },
    settings: {
      title: 'Settings in WebCTRL',
      link: 'Show the settings',
      read: function (share, ref) {
        return groupFile(share, 'settings', ref, JSON.parse).then(function (units) {
          return units[ref] ? settingsHtml(settingsTable(units[ref]), units[ref].program) : noteHtml('The backup holds no settings record of this unit.');
        });
      },
    },
    values: {
      title: 'All values saved on the unit',
      link: 'Show the values',
      read: function (share, ref) {
        return groupFile(share, 'settings-full', ref, jsonlRecords).then(function (records) {
          var record = records.filter(function (one) { return one.ref === ref; })[0];
          if (!record) return noteHtml('The backup holds no settings record of this unit.');
          var programFile = share.manifest.programs[record.program];
          return (programFile ? share.read(programFile, JSON.parse) : Promise.resolve(null)).then(function (program) {
            return allValuesHtml(allValuesTable(record.saved, program && program.default), record.program, !!program);
          });
        });
      },
    },
    changes: {
      title: 'Changes by operators',
      link: 'Show the changes',
      read: function (share, ref) {
        return groupFile(share, 'changes', ref, JSON.parse).then(function (units) { return changeListHtml(changeListOf(units[ref])); });
      },
    },
    links: {
      title: 'Network links to other units',
      link: 'Show the links',
      read: function (share, ref) {
        return Promise.all([groupFile(share, 'links', ref, jsonlRecords), unitOf(share, ref), unitNamesOf(share)]).then(function (parts) {
          return linkListHtml(linkListOf(parts[0], ref), parts[2].labels, parts[1]);
        });
      },
    },
    schedules: {
      title: 'Schedules',
      link: 'Show the schedules',
      read: function (share, ref) {
        return Promise.all([share.read('schedules', jsonlRecords), unitOf(share, ref)]).then(function (parts) {
          var list = unitSchedulesOf(parts[0], parts[1]);
          return list.length ? scrollBox(scheduleListHtml(list)) : noteHtml('The backup holds no schedule at this unit, at a place above it, or for a schedule group with this unit.');
        });
      },
    },
    alarms: {
      title: 'Alarms',
      link: 'Show the alarms',
      read: function (share, ref) {
        return Promise.all([share.read('alarms', jsonlRecords), unitOf(share, ref)]).then(function (parts) { return alarmListHtml(alarmListOf(parts[0], parts[1].id)); });
      },
    },
  };

  /** One line of a unit with the link that opens its list under it. countText = the number before the link, '' = none; hasList false = no link. */
  function viewLine(kind, server, ref, date, countText, hasList) {
    var view = UNIT_VIEWS[kind];
    return (
      '<div style="font-size:12px;padding:2px 0"><span style="color:var(--text3)">' + _escHtml(view.title) + ' (backup of ' + _escHtml(date) + '):</span> ' + countText + (countText && hasList ? ' ' : '') +
      (hasList ? '<a href="#" data-bk-view="' + kind + '" data-bk-server="' + _escHtml(server) + '" data-bk-ref="' + _escHtml(ref) + '" style="color:var(--accent);font-weight:600">' + view.link + '</a>' : '') +
      '<div data-bk-view-box="' + kind + '"></div></div>'
    );
  }
  /** The lines of every view of one unit. trendPoints = the number of its trend points, null when the record does not hold it. */
  function viewLines(server, ref, date, trendPoints) {
    return Object.keys(UNIT_VIEWS)
      .map(function (kind) {
        var counted = kind === 'trends' && trendPoints !== null;
        return viewLine(kind, server, ref, date, counted ? trendPoints.toLocaleString() : '', !counted || trendPoints > 0);
      })
      .join('');
  }

  /** Opens the box under a line, or closes it when it is open. read() -> Promise of the HTML. A read that fails shows the one sentence that says why, in the box. */
  function fillBox(box, read) {
    if (!box) return Promise.resolve();
    if (box.firstChild) {
      box.innerHTML = '';
      return Promise.resolve();
    }
    box.innerHTML = noteHtml('Reading...');
    var waiting = box.firstChild;
    var show = function (html) { if (box.firstChild === waiting) box.innerHTML = html; }; // the user may close the box while it reads
    return read().then(show, function (error) { show(warnHtml(sentenceOf(error))); });
  }
  /** The project of a link: the one of the window "WebCTRL backup", else the one of the Equipment Matrix. */
  function pidOf(link) {
    return link.closest('#' + DIALOG_ID) && _bk.session ? _bk.session.pid : window._emActivePid;
  }
  function openUnitView(link) {
    var view = UNIT_VIEWS[link.getAttribute('data-bk-view')];
    var ref = link.getAttribute('data-bk-ref');
    return fillBox(link.parentNode.querySelector('[data-bk-view-box]'), function () {
      return openShare(pidOf(link), link.getAttribute('data-bk-server')).then(function (share) { return view.read(share, ref); });
    });
  }

  /* ── the compare window (the window of the WebCTRL backup) ──────────────────────────────────────────────── */
  var COMPARE_ID = 'bk-compare';

  function comparedLines(compare) {
    return compare.result.lines.filter(function (line) { return !compare.filter || line.building === compare.filter; });
  }

  function compareHtml(compare) {
    var buildings = compare.result.groups.map(function (group) { return group.building; }).filter(function (name, i, all) { return all.indexOf(name) === i; });
    var shown = comparedLines(compare);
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
    var compare = _bk.compare;
    if (!compare) return;
    _ecAirShow(COMPARE_ID, _ecAirDialogHtml(COMPARE_ID, 'Compare the settings, backup of ' + compare.dateText,
      compareHtml(compare),
      '<button type="button" class="btn btn-ghost btn-sm" data-bk-compare-close>Close</button><button type="button" class="btn btn-ghost btn-sm" data-bk-compare-xlsx' + (comparedLines(compare).length ? '' : ' disabled') + ' style="font-weight:700">Download Excel</button>', 1100));
  }

  /** The files of one role of every group, one after the other in a pool: the parsed contents. */
  function readGroups(share, role, parse) {
    var contents = [];
    return _pictureStoreRunPool(share.manifest.groups, GROUPS_PARALLEL, function (group) {
      return share.read(role + '/' + group.id, parse).then(function (content) { contents.push(content); });
    }).then(function () { return contents; });
  }
  /** Compares the settings of all units of the backup that the window shows. Nothing is stored. */
  function openCompare() {
    var session = _bk.session;
    var share = session && session.stage === 'shared' ? session.share : null;
    if (!share) return Promise.resolve();
    showToast('Reading the settings of the units...', 'info');
    return Promise.all([readGroups(share, 'units', jsonlRecords), readGroups(share, 'settings', JSON.parse), share.read('program-values', JSON.parse)]).then(
      function (parts) {
        if (_bk.session !== session) return;
        var units = [].concat.apply([], parts[0]);
        var records = {};
        parts[1].forEach(function (group) {
          Object.keys(group).forEach(function (ref) { records[ref] = { program: group[ref].program, saved: group[ref].saved || {} }; });
        });
        _bk.compare = { pid: session.pid, filter: '', dateText: share.dateText, result: compareSettings(units, records, parts[2].programs) };
        renderCompare();
      },
      function (error) { showToast(sentenceOf(error), 'error'); }
    );
  }

  function exportCompare() {
    var compare = _bk.compare;
    if (!compare) return Promise.resolve();
    var shown = comparedLines(compare);
    return chLoadLib('exceljs').then(
      function () {
        return compareWorkbook(ExcelJS, shown).xlsx.writeBuffer().then(function (buffer) {
          var url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
          var link = document.createElement('a');
          link.href = url;
          link.download = 'webctrl-backup-compare-settings-' + compare.pid + '.xlsx';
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

  /** The links to the pictures of one unit, one per kind that has pictures. counts = { graphic, program }; attributesOf(kind) = the attributes of the link. */
  function pictureLinksHtml(counts, attributesOf) {
    return (
      ['graphic', 'program']
        .filter(function (kind) { return counts[kind] > 0; })
        .map(function (kind) { return '<a href="#" ' + attributesOf(kind) + ' style="color:var(--accent);font-weight:600;margin-right:10px">' + (kind === 'graphic' ? 'Graphic' : 'Program') + ' (' + counts[kind] + ')</a>'; })
        .join('') || 'None'
    );
  }
  function pictureLine(date, linksHtml) {
    return '<div style="font-size:12px;padding:2px 0"><span style="color:var(--text3)">Pictures (backup of ' + _escHtml(date) + '):</span> ' + linksHtml + '</div>';
  }

  /** The block of the unit details (Equipment Matrix) with the backup facts of one row, with the backup date. '' when no backup holds the row. */
  function detailHtml(pid, row) {
    var facts = factsOf(sget(KEY_PREFIX + pid, null), row.id);
    if (!facts) return '';
    var air = AirSource.airHandlerOf(row, sget(EC_AIR_KEY + pid, null));
    return (
      '<div data-bk-facts style="margin-bottom:16px"><div style="font-weight:600;font-size:12px;color:var(--text2);text-transform:uppercase;letter-spacing:0.05em;margin-bottom:8px">WebCTRL backup, ' + _escHtml(facts.dateText) + '</div>' +
      factLine('Server', facts.server) +
      factLine('Area', row.bacnetLocation ? BasDiff.areaParts(row.bacnetLocation).join(' / ') || 'Building level' : 'Not set') +
      factLine('Control program', facts.program || 'Not in the backup') +
      factLine('Air handler', air ? air.source : 'Not known') +
      factLine('Occupancy sensor units', facts.occupancy.length ? facts.occupancy.join(', ') : 'None') +
      factLine('Notes', facts.notes || 'None') +
      pictureLine(facts.dateText, pictureLinksHtml({ graphic: facts.graphics, program: facts.logic }, function (kind) {
        return 'data-bk-pictures="' + _escHtml(row.id) + '" data-bk-kind="' + kind + '" data-bk-unit="' + _escHtml(row.equipName) + '"';
      })) +
      viewLines(facts.server, facts.ref, facts.dateText, facts.trendPoints) +
      '</div>'
    );
  }

  /** The line of the Checklist "What we have" block for the backup of this project. { loaded, text }. */
  function summaryLine(pid, rows) {
    var record = sget(KEY_PREFIX + pid, null);
    var names = Object.keys((record && record.servers) || {}).sort();
    if (!names.length) return { loaded: false, text: '' };
    var held = rows.filter(function (row) { return factsOf(record, row.id); }).length;
    return {
      loaded: true,
      text: held.toLocaleString() + ' of ' + rows.length.toLocaleString() + ' units. ' + names.map(function (name) { return 'Backup of ' + dateText(record.servers[name].backupDate) + ', server ' + name; }).join('. ') + (names.every(function (name) { return record.servers[name].share; }) ? '' : '. ' + TEXT_NOT_SHARED),
    };
  }

  /** Opens pictures of the backup in the picture viewer of the Checklist. pictures = lines of the picture list. */
  function showPictures(share, pictures, title) {
    ecOpenBackupPictures({ title: title, pictures: pictures, backup: { share: share } });
  }
  function openPicturesOf(pid, server, ref, kind, unitName) {
    return openShare(pid, server)
      .then(function (share) {
        return share.read('picture-list', picturesOfText).then(function (all) {
          var pictures = all.filter(function (picture) { return picture.ref === ref && picture.kind === kind; });
          if (!pictures.length) return showToast('The backup holds no picture of this kind for this unit.', 'info');
          showPictures(share, pictures, viewerTitle(unitName, kind, share.dateText));
        });
      })
      .catch(function (error) { showToast(sentenceOf(error), 'info'); });
  }
  /** Opens the pictures of one row of the Equipment Matrix. kind: 'graphic' | 'program'. */
  function openPictures(pid, rowId, kind, unitName) {
    var facts = factsOf(sget(KEY_PREFIX + pid, null), rowId);
    return facts ? openPicturesOf(pid, facts.server, facts.ref, kind, unitName) : Promise.resolve();
  }

  /** The title of the viewer for backup pictures. A graphic has no live values. */
  function viewerTitle(unitName, kind, date) {
    return unitName + ': ' + (kind === 'graphic' ? 'Graphic' : 'Program') + ' (WebCTRL backup, ' + date + (kind === 'graphic' ? ': no live values' : '') + ')';
  }

  /** The figures of the viewer. Each picture is loaded from the shared file store into a blob (the page policy allows blob images only). */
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
    var share = item.backup.share;
    item.pictures.forEach(function (picture, i) {
      var box = document.getElementById('bk-pic-' + i);
      if (!box) return;
      var entry = share.manifest.pictures[picture.file];
      (entry ? storedFile(share.server, picture.file, entry) : Promise.reject(new Error('not in the list of the stored files')))
        .then(function (file) {
          box.innerHTML = '<img alt="' + _escHtml(picture.file) + '" style="max-width:100%">';
          box.firstChild.src = URL.createObjectURL(file);
        })
        .catch(function () {
          box.textContent = 'This picture could not be read from the shared file store: ' + picture.file;
        });
    });
  }

  if (typeof document !== 'undefined' && document.addEventListener) {
    // [the attribute of the link or button, what a click does]. The first one that holds the clicked place runs.
    var CLICKS = [
      ['data-bk-open', function (button) { return open(button.getAttribute('data-bk-open')); }],
      ['data-bk-deleted', function (button) { return openDeleted(button.getAttribute('data-bk-deleted')); }],
      ['data-bk-review', function () { return openReview(_bk.session.pid); }],
      ['data-bk-cancel', closeDialog],
      ['data-bk-build', function (button) { return _bk.session && step(_bk.session.pid, { name: button.getAttribute('data-bk-build'), pack: { state: 'none' } }); }],
      ['data-bk-import', function () { return DB.userWork(IMPORT_CAUSE, importNow)(); }],
      ['data-bk-view', openUnitView],
      ['data-bk-list', openServerList],
      ['data-bk-other-more', readMoreOtherChanges],
      ['data-bk-picture', function (link) { return openListedPicture(Number(link.getAttribute('data-bk-picture'))); }],
      ['data-bk-unit-pictures', function (link) { return openPicturesOf(pidOf(link), link.getAttribute('data-bk-server'), link.getAttribute('data-bk-ref'), link.getAttribute('data-bk-unit-pictures'), link.getAttribute('data-bk-unit')); }],
      ['data-bk-pictures', function (link) { return openPictures(window._emActivePid, link.getAttribute('data-bk-pictures'), link.getAttribute('data-bk-kind'), link.getAttribute('data-bk-unit')); }],
      ['data-bk-compare', openCompare],
      ['data-bk-compare-close', function () {
        var box = document.getElementById(COMPARE_ID);
        if (box) box.remove();
        _bk.compare = null;
      }],
      ['data-bk-compare-xlsx', exportCompare],
    ];
    document.addEventListener('click', function (event) {
      var target = event.target && event.target.closest ? event.target : null;
      if (!target) return;
      CLICKS.some(function (click) {
        var held = target.closest('[' + click[0] + ']');
        if (!held) return false;
        if (held.tagName === 'A') event.preventDefault();
        click[1](held);
        return true;
      });
    });
    document.addEventListener('change', function (event) {
      var target = event.target;
      if (!target || !target.getAttribute) return;
      if (target.hasAttribute('data-bk-compare-building')) {
        if (_bk.compare) _bk.compare.filter = target.value;
        return renderCompare();
      }
      if (!_bk.session) return;
      if (target.hasAttribute('data-bk-file-pick')) return openReview(_bk.session.pid, null, target.value);
      if (target.hasAttribute('data-bk-server-pick')) return openShared(_bk.session.pid, target.value);
      if (target.hasAttribute('data-bk-pick-building')) return pickBuilding(target.value);
      if (target.hasAttribute('data-bk-pick-unit')) return pickUnit(target.value);
      if (_bk.session.stage !== 'review') return;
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
    document.addEventListener('input', function (event) {
      if (!event.target || !event.target.hasAttribute || !event.target.hasAttribute('data-bk-other-find')) return;
      var other = _bk.session && _bk.session.share && _bk.session.share.other;
      if (!other) return;
      other.filter = event.target.value;
      if (sharedBox('[data-bk-other-result]')) sharedBox('[data-bk-other-result]').innerHTML = otherResultHtml(other);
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
    logEventsOf: logEventsOf,
    otherChangesShown: otherChangesShown,
    allValuesTable: allValuesTable,
    allValuesHtml: allValuesHtml,
    linkListOf: linkListOf,
    airHandlerText: airHandlerText,
    linkListHtml: linkListHtml,
    scheduleDaysText: scheduleDaysText,
    unitSchedulesOf: unitSchedulesOf,
    allSchedulesOf: allSchedulesOf,
    scheduleListHtml: scheduleListHtml,
    alarmListOf: alarmListOf,
    alarmListHtml: alarmListHtml,
    otherTrendsHtml: otherTrendsHtml,
    parseAirHandlers: parseAirHandlers,
    airHandlerListHtml: airHandlerListHtml,
    shareIndex: shareIndex,
    newestServerOf: newestServerOf,
    serverOfFileName: serverOfFileName,
    waitingFile: waitingFile,
    compareSettings: compareSettings,
    airflowRelationCounts: airflowRelationCounts,
    compareWorkbook: compareWorkbook,
    unitArea: unitArea,
    unitLabel: unitLabel,
    proposeBuildingMap: proposeBuildingMap,
    resolveBuildingMap: resolveBuildingMap,
    newBuildingName: newBuildingName,
    NEW_BUILDING: NEW_BUILDING,
    plan: plan,
    refreshChangeCount: refreshChangeCount,
    refreshHtml: refreshHtml,
    airChangesToSave: airChangesToSave,
    fillLocations: fillLocations,
    withBackup: withBackup,
    sameFacts: sameFacts,
    factsOf: factsOf,
    isImported: isImported,
    mountButton: mountButton,
    menuState: menuState,
    open: open,
    openDeleted: openDeleted,
    detailHtml: detailHtml,
    viewLines: viewLines,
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
