// app/matrix-refresh.js - the refresh of the Equipment Matrix from a WebCTRL backup (backlog b1ef7486).
// The backup is the source of truth for what is in WebCTRL now (Matt, 2026-12-29). The matrix was made from a point list of an earlier day.
// After an import the matrix shows each unit once, with its present name and the points of its present program, and loses no user data.
// This file holds the pure rules (CommonJS module, tested by tools/test-matrix-refresh-2026-12-29.js). app/bas-backup.js calls it in the review and in the save.
// Rules (Manager, 2026-12-29):
//   1. A row is joined to its unit by the WebCTRL reference name (row.unitRef, or the one the earlier import saved for the row), then by the one name rule of bas-backup.js
//      (plan), then by a proof of a rename (an audit log line, or a project number in front of the name, or one letter wrong). A row id is NEVER changed.
//   2. A unit with no row gets a row with all the points of its program (no value: a dash). One row for 2 or 3 units: the first unit keeps the row, each other unit gets a row.
//   3. A renamed unit: the row gets the present name; the earlier names stay in row.formerNames (pictures, the checklist and the search read them).
//   4. A unit that WebCTRL deleted (the audit log says so): the row moves to data.deletedRows with its mark and date. It is not counted as equipment. Nothing of it is erased.
//      A row that is only missing in the backup (no proof of a deletion) stays as it is and is listed.
//   5. Points: the points of the present program that the row lacks are added with no value. A point that the present program does not have moves from pointsRaw to
//      pointsGone (with its value), but only when the program of the unit changed after the matrix was made (proof: the file date of the program or an audit log line,
//      or another program than the one of the last refresh). Without that proof the backup of the refresh is the source of truth: the point is gone too (with its value and the reason),
//      unless two or more blocks of the program fit its name. Only that real choice stays open. Nothing is erased: pointsGone keeps the last value.
//   6. A backup that is older than the one a row already follows never changes that row. The same backup twice changes nothing.
// Row fields added here: unitRef, serverName, program, formerNames[], pointsAdded{name: date}, pointsGone{name: { value, since, program }}, pointRefs{name: [block refs]}, refresh{server, backupDate},
//   createdByRefresh{server, backupDate}, webctrlDeleted{date, seenInBackup, server} (rows in data.deletedRows only).
(function (root) {
  'use strict';

  function norm(text) {
    return String(text == null ? '' : text).toLowerCase().replace(/\s+/g, ' ').trim();
  }
  // The text of a point name for the match. The point list holds no character outside the printable ASCII range (the degree sign of "140° Supply Temperature" is not in it), so the match leaves such characters out.
  function pointNorm(text) {
    return norm(String(text == null ? '' : text).replace(/[^\x20-\x7e]/g, ''));
  }
  var REPEAT_SUFFIX = / \{[^{}]+\}$/; // the text that emRepeatedPointStoredName puts behind the second point of one name
  function baseName(storedName) {
    return String(storedName).replace(REPEAT_SUFFIX, '');
  }
  function dateOf(text) {
    var m = /^(\d{4}-\d\d-\d\d)/.exec(String(text || ''));
    return m ? m[1] : '';
  }

  /* ── the points of a program ──────────────────────────────────────────────────────────────────────────── */

  // Block kinds by role. A network input and a status block with the same display name pass on the same value: one point (Air Source Status, Heat Source Mode ...).
  var NETWORK_INPUT = { 'm$gaix1': true, 'm$gai2x1': true, 'm$gbix1': true, 'm$gbi2x1': true };
  var STATUS_BLOCK = { 'm$bavsx1': true, 'm$bbvsx1': true, 'm$bmsvsx1': true, 'm$bmsvsx2': true, 'm$bavpx1': true, 'm$bmsvpx1': true, 'm$bmsvpx2': true };

  // The heating and the cooling set point that a zone program works to. In the standard zone programs they are internal values (zonehtsp, zoneclsp) with a trend log (htsptrend, clsptrend) and no
  // point of their own, so a point list never shows them. The two blocks together prove that the zone has the set point: it is a point of the unit, with no value.
  var ZONE_SET_POINTS = [
    { name: 'Heating Set Point', value: 'zonehtsp', trend: 'htsptrend', side: /\bheat/ },
    { name: 'Cooling Set Point', value: 'zoneclsp', trend: 'clsptrend', side: /\bcool/ },
  ];
  /** The set points that the blocks prove and that no point of the program names (an adjustment, a lockout, a limit or an offset is not the set point): [{ name, ref }]. blockRefs = the reference names of all blocks. */
  function provenSetPoints(blockRefs, pointNames) {
    var refs = {};
    (blockRefs || []).forEach(function (ref) { refs[String(ref).toLowerCase()] = ref; });
    return ZONE_SET_POINTS.filter(function (one) {
      if (!refs[one.value] || !refs[one.trend]) return false;
      return !(pointNames || []).some(function (name) {
        var text = norm(name);
        return one.side.test(text) && /set ?point/.test(text) && !/adjust|lockout|limit|offset/.test(text);
      });
    }).map(function (one) { return { name: one.name, ref: refs[one.trend] }; });
  }

  /**
   * The points a program gives a unit: [{ name, refs, kinds, keys }]. A point is one block, or a network input and a status block of the same display name (one point, both refs kept).
   * repeatedName(stored, name, path) names the second block of one name like the point list import does ("Mode {modeani}").
   * unitNames = the display names that the unit sets for its blocks ({ "<reference name, lower case>": "<name>" }, the field "names" of the unit in units.jsonl): the point list shows that name, not the
   * name of the program. The name of the program stays a key, so a point that is stored under it is still found.
   * earlierNames = the names that the log of WebCTRL says a block of the unit had before ({ "<reference name, lower case>": ["<name>", ...] }): keys of the point, so a point that is stored under an
   * earlier name of the same block is found.
   */
  function expectedPoints(programPoints, repeatedName, others, unitNames, earlierNames) {
    var norm = pointNorm;
    var byName = {};
    var order = [];
    var named = function (block) {
      var own = unitNames && unitNames[String(block[0]).toLowerCase()];
      var earlier = earlierNames && earlierNames[String(block[0]).toLowerCase()];
      if ((!own || norm(own) === norm(block[2])) && !earlier) return block;
      var copy = block.slice();
      while (copy.length < 6) copy.push('');
      if (own && norm(own) !== norm(block[2])) {
        copy[2] = own;
        copy[6] = block[2]; // the name of the program: a key of the point
      }
      copy[7] = earlier || [];
      return copy;
    };
    var keysOf = function (block) { return [block[2], block[3], block[0], block[6]].concat(block[7] || []); };
    programPoints = (programPoints || []).map(named);
    others = (others || []).map(named);
    (programPoints || []).forEach(function (block) {
      var key = norm(block[2]);
      if (!byName[key]) {
        byName[key] = [];
        order.push(key);
      }
      byName[key].push(block);
    });
    var stored = {};
    var takenNorm = {};
    var out = [];
    order.forEach(function (key) {
      var group = byName[key];
      var inputs = group.filter(function (block) { return NETWORK_INPUT[block[1]]; });
      var statuses = group.filter(function (block) { return STATUS_BLOCK[block[1]]; });
      var points = [];
      var used = {};
      if (inputs.length && statuses.length) {
        points.push([inputs[0], statuses[0]]);
        used[inputs[0][0]] = true;
        used[statuses[0][0]] = true;
      }
      group.forEach(function (block) {
        if (!used[block[0]]) points.push([block]);
      });
      points.forEach(function (blocks) {
        var plain = blocks[0][2];
        // A name that differs only by spaces or letter case is the same name for the matrix (its names are compared that way), so it is a repeat too.
        var probe = Object.assign({}, stored); // repeatedName names the repeat of a name that is in the list: the plain name is put in
        probe[plain] = true;
        var name = takenNorm[norm(plain)] ? repeatedName(probe, plain, blocks[0][0]) : plain;
        stored[name] = true;
        takenNorm[norm(name)] = true;
        var keys = {};
        blocks.forEach(function (block) {
          keysOf(block).forEach(function (text) { if (norm(text)) keys[norm(text)] = true; });
        });
        // The names that this block of this unit had before (the name of the program that the unit replaced, an earlier name of the log): a stored point with one of them gets the present name.
        var formerNames = {};
        blocks.forEach(function (block) { [block[6]].concat(block[7] || []).forEach(function (text) { if (norm(text) && norm(text) !== norm(plain)) formerNames[norm(text)] = true; }); });
        out.push({ name: name, refs: blocks.map(function (block) { return block[0]; }), kinds: blocks.map(function (block) { return block[1]; }), keys: Object.keys(keys), shown: norm(plain), formerNames: formerNames });
      });
    });
    var setPointTrends = {};
    provenSetPoints((others || []).map(function (block) { return block[0]; }), out.map(function (entry) { return entry.name; })).forEach(function (one) {
      var trend = others.filter(function (block) { return block[0] === one.ref; })[0];
      setPointTrends[one.ref] = true;
      var keys = {};
      keysOf(trend).concat(one.name).forEach(function (text) { if (norm(text)) keys[norm(text)] = true; });
      out.push({ name: one.name, refs: [one.ref], kinds: [trend[1]], keys: Object.keys(keys), shown: norm(one.name) });
    });
    // Blocks that are not points (a trend log, a PID loop ...) can give a point its name ("<PID loop> / Input"): they cover a row point, and are never added.
    (others || []).forEach(function (block) {
      if (setPointTrends[block[0]]) return;
      var keys = {};
      keysOf(block).forEach(function (text) { if (norm(text)) keys[norm(text)] = true; });
      out.push({ name: block[2], refs: [block[0]], kinds: [block[1]], keys: Object.keys(keys), shown: norm(block[2]), matchOnly: true });
    });
    return out;
  }

  /** The same object with one key renamed; the order of the keys and every value stay. */
  function withRenamedKey(source, from, to) {
    var result = {};
    Object.keys(source).forEach(function (key) { result[key === from ? to : key] = source[key]; });
    return result;
  }

  function defaultRepeatedName(stored, name, path) {
    var candidate = name + ' {' + String(path).replace(/[{}]/g, '') + '}';
    for (var number = 2; Object.prototype.hasOwnProperty.call(stored, candidate); number++) candidate = name + ' {' + number + '}';
    return candidate;
  }

  /**
   * The match of the points of a row with the points of its present program.
   * rowNames = the point names of the row. Layers (each point of the row takes the first layer that fits): the stored name (a repeated name with its text), the plain name or label or block name,
   * a composite ("<block name> / <part>"), a name that ends with the block name ("Hot Deck Flow Control" for the block "Flow Control").
   * -> { matched: { rowName: entry }, missing: [entry the row lacks], unmatched: [rowName with no block] }
   */
  function matchPoints(rowNames, expected) {
    var norm = pointNorm;
    var covered = {};
    var matched = {};
    var byStored = {};
    var byKey = {};
    // A real point comes before a block that only covers (a trend log of the same name): it is found first.
    expected.forEach(function (entry, index) {
      var stored = norm(entry.name);
      if (byStored[stored] === undefined || (expected[byStored[stored]].matchOnly && !entry.matchOnly)) byStored[stored] = index;
      entry.keys.forEach(function (key) {
        var list = (byKey[key] = byKey[key] || []);
        if (entry.matchOnly) list.push(index);
        else {
          // a real point goes before every block that only covers, and after the real points that are earlier in the program (the first block of a name is the first point that takes it)
          var place = 0;
          while (place < list.length && !expected[list[place]].matchOnly) place++;
          list.splice(place, 0, index);
        }
      });
    });
    var pending = [];
    rowNames.forEach(function (name) {
      var index = byStored[norm(name)];
      if (index !== undefined && !covered[index]) {
        covered[index] = true;
        matched[name] = expected[index];
      } else pending.push(name);
    });
    var still = [];
    pending.forEach(function (name) {
      var list = byKey[norm(baseName(name))] || byKey[norm(name)] || [];
      var free = list.filter(function (index) { return !covered[index]; });
      var pick = free.length ? free[0] : list.length ? list[0] : -1;
      if (pick >= 0) {
        covered[pick] = true;
        matched[name] = expected[pick];
      } else still.push(name);
    });
    var unmatched = [];
    still.forEach(function (name) {
      var text = norm(baseName(name));
      var hit = -1;
      // A composite point: "<block name> / <part>" ("Cooling BACnet PID / Input"). The block name can have words in front ("Hot Deck Flow Control / Flow Input"). A part does not use up the block.
      var head = text.indexOf(' / ') > 0 ? text.slice(0, text.indexOf(' / ')) : '';
      var composite = false;
      if (head) {
        expected.forEach(function (entry, index) {
          if (hit >= 0) return;
          entry.keys.forEach(function (key) {
            if (hit >= 0 || key.length < 4) return;
            if (head === key || (head.length > key.length + 1 && head.slice(-(key.length + 1)) === ' ' + key)) {
              hit = index;
              composite = true;
            }
          });
        });
      }
      if (hit < 0) {
        expected.forEach(function (entry, index) {
          if (hit >= 0 || covered[index]) return;
          entry.keys.forEach(function (key) {
            if (hit >= 0 || key.length < 4 || key.indexOf(' ') < 0) return; // one word is too general: "OA Enable Setpoint" of an old program is not the "Setpoint" of the new one
            if (text.length > key.length + 1 && text.slice(-(key.length + 1)) === ' ' + key) hit = index; // "Hot Deck Flow Control" ends with "Flow Control"
          });
        });
      }
      if (hit >= 0) {
        if (!composite) covered[hit] = true;
        matched[name] = expected[hit];
      } else unmatched.push(name);
    });
    var missing = expected.filter(function (entry, index) { return !covered[index] && !entry.matchOnly; });
    return { matched: matched, missing: missing, unmatched: unmatched };
  }

  /** True when the program of a unit changed after the matrix was made: the program file is newer, an audit log line changed its definition, or the row followed another program at its last refresh. */
  function programChanged(row, unit, program, definitionChange, matrixDay) {
    if (row.program && row.program !== unit.program) return 'the unit uses another program than at the last refresh (' + row.program + ' -> ' + unit.program + ')';
    var since = (row.refresh && row.refresh.backupDate) || matrixDay;
    if (definitionChange && definitionChange.date && since && definitionChange.date > since) return 'WebCTRL log, ' + definitionChange.date + ': the program changed from ' + definitionChange.from + ' to ' + definitionChange.to;
    if (program && program.modified && since && program.modified > since) return 'the program file was changed on ' + program.modified;
    return '';
  }

  /* ── the join of rows and units ───────────────────────────────────────────────────────────────────────── */

  // A typing error of one letter inside a written word (5 letters or more). A digit or a short tag is never part of it: "VAV-12" and "VAV-13", "AHU-A" and "AHU-B" are two units.
  function editDistanceOne(a, b) {
    if (a === b) return false;
    if (Math.abs(a.length - b.length) > 1) return false;
    var isDigit = function (character) { return /[0-9]/.test(character || ''); };
    var i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    var wordAt = function (text) { return (/[a-z]*$/.exec(text.slice(0, i))[0] + /^[a-z]*/.exec(text.slice(i))[0]).length; };
    if (Math.min(wordAt(a), wordAt(b)) < 5) return false;
    if (a.length === b.length) {
      if (a.slice(i + 1) === b.slice(i + 1)) return !isDigit(a[i]) && !isDigit(b[i]); // one letter other
      return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2) && !isDigit(a[i]) && !isDigit(a[i + 1]); // two letters swapped
    }
    var longer = a.length > b.length ? a : b;
    var shorter = a.length > b.length ? b : a;
    return longer.slice(0, i) + longer.slice(i + 1) === shorter && !isDigit(longer[i]); // one letter more
  }
  // The nodes of a WebCTRL path after the site and the building (the form of BasDiff.areaParts).
  function areaParts(location) {
    return String(location || '').split('/').filter(Boolean).slice(2);
  }
  // A name with a leading project number of the form "P26067 - " cut off (the text is kept as it is spelled). The ONE rule of this cut: the match below and the name of a building
  // that the backup import adds ("P26067 - Developmental Service Building" -> "Developmental Service Building") both use it. A name that is only the number stays as it is.
  function plainBuildingName(name) {
    var text = String(name == null ? '' : name);
    var plain = text.replace(/^\s*p\d{5}\s*-\s*/i, '').trim();
    return plain || text.trim();
  }
  function withoutProjectNumber(name) {
    return norm(plainBuildingName(name));
  }

  /** The names a row or unit was known by, from the rename lines of the log: { "<name>": ["<later name>", ...] } (every name follows its lineage to the last name). */
  function renameLineage(nameChanges) {
    var next = {};
    nameChanges
      .slice()
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; })
      .forEach(function (change) {
        var from = norm(change.from);
        var to = norm(change.to);
        if (!from || !to || from === to) return;
        (next[from] = next[from] || []).push(to);
      });
    return next;
  }
  function lineageOf(name, next) {
    var seen = {};
    var out = [];
    var stack = [norm(name)];
    while (stack.length) {
      var one = stack.pop();
      (next[one] || []).forEach(function (later) {
        if (!seen[later]) {
          seen[later] = true;
          out.push(later);
          stack.push(later);
        }
      });
    }
    return out;
  }

  // The path of a unit as the matrix stores it in bacnetLocation: the nodes down to the area, with no unit name (the form of bas-backup.js unitLocation).
  function unitArea(unit) {
    return '/' + (unit.path || []).join('/');
  }
  function unitPlace(unit) {
    return '/' + (unit.path || []).join('/') + '/' + unit.name;
  }

  /**
   * The refresh of one import. input = { server, backupDate (YYYY-MM-DD), now (ISO), matrixImportedAt (ISO or ''), rows, deletedRows, units, buildingMap { backup building: matrix building | '' },
   *   priorRefs { rowId: unit ref } (the units of the earlier record of this server), programs { name: { modified, points } | { error } }, changes [lines of unit-changes.jsonl] }.
   * deps = { matchByName(units, rows) -> { matched [{unit,row}], several [{units,rows}], notInMatrix, notInBackup } (the one name rule of bas-backup.js), buildRow(unit, pointNames, matrixBuilding, id) -> a matrix row,
   *   repeatedName(stored, name, path) }.
   * Nothing is written. -> { patches { rowId: { field: value } }, newRows, deletedIds (rows to move to deletedRows), revivedIds, byBuilding, lists, errors }
   */
  function compute(input, deps) {
    var repeatedName = deps.repeatedName || defaultRepeatedName;
    var rows = (input.rows || []).filter(Boolean);
    var deletedRows = (input.deletedRows || []).filter(Boolean);
    // A point list import can bring back a row with the id of a deleted row. The row in rows wins. The deleted entry goes only when the live row holds all its user fields:
    // the fields that the live row lacks are copied first (mergeInto). An entry that holds something the live row does not (another value) stays in deletedRows and is listed.
    var liveById = {};
    rows.forEach(function (row) { liveById[row.id] = row; });
    var mergeInto = {};
    var absorbedIds = [];
    var duplicateKept = [];
    deletedRows = deletedRows.filter(function (entry) {
      var live = liveById[entry.id];
      if (!live) return true;
      var merge = {};
      var contained = true;
      Object.keys(entry).forEach(function (key) {
        if (DERIVED_KEYS[key]) return;
        var step = mergeValue(entry[key], merge[key] !== undefined ? merge[key] : live[key]);
        if (step.copy) merge[key] = step.value;
        if (!step.contained) contained = false;
      });
      if (Object.keys(merge).length) mergeInto[live.id] = Object.assign(mergeInto[live.id] || {}, merge);
      if (contained) absorbedIds.push(entry.id);
      else duplicateKept.push({ row: entry.id, building: entry.building, name: entry.equipName });
      return false;
    });
    var allRows = rows.concat(deletedRows);
    var units = input.units || [];
    var map = input.buildingMap || {};
    var matrixDay = dateOf(input.matrixImportedAt);
    var changes = input.changes || [];
    var definitionOf = {};
    var nameChanges = [];
    var blockRenames = {}; // unit ref -> { block: [earlier names] }
    var deletions = [];
    changes.forEach(function (line) {
      if (line.kind === 'definition') definitionOf[line.ref] = line;
      else if (line.kind === 'name') nameChanges.push(line);
      else if (line.kind === 'point' && line.ref && line.block && line.from) {
        var byBlock = (blockRenames[line.ref] = blockRenames[line.ref] || {});
        (byBlock[line.block] = byBlock[line.block] || []).push(line.from);
      }
      else if (line.kind === 'deleted') deletions.push(line);
    });
    var lineage = renameLineage(nameChanges);
    var earlierNamesOf = function (unit) { return blockRenames[unit.ref] || null; };
    var out = { absorbedIds: absorbedIds, patches: {}, newRows: [], deletedIds: [], revivedIds: [], byBuilding: {}, lists: { duplicateIds: duplicateKept, renamed: [], spelled: [], split: [], added: [], deleted: [], notInBackup: [], several: [], open: [], gone: [], pointsAdded: [], pointsRenamed: [], skipped: [], unmappedUnits: [], unmappedMatrixBuildings: [], programMissing: [] } };
    var patchOf = function (row) { return (out.patches[row.id] = out.patches[row.id] || {}); };
    var summaryOf = function (building) {
      return (out.byBuilding[building] = out.byBuilding[building] || { rowsBefore: 0, paired: 0, renamed: 0, spelled: 0, split: 0, added: 0, deleted: 0, revived: 0, pointsBefore: 0, pointsAdded: 0, pointsRenamed: 0, pointsMarked: 0, pointsOpen: 0, skippedNewerBackup: 0 });
    };

    // The rows of the buildings of this server, and the units that have a building of the project.
    var targets = {};
    Object.keys(map).forEach(function (backupBuilding) { if (map[backupBuilding]) targets[map[backupBuilding]] = true; });
    // A row that was marked deleted from a NEWER backup is not revived by this one (the age check of the revive step); it stays as it is, listed.
    var newerMark = function (row) { return !!(row.webctrlDeleted && row.webctrlDeleted.seenInBackup && row.webctrlDeleted.seenInBackup > input.backupDate); };
    var eligibleRows = allRows.filter(function (row) { return targets[row.building] && !newerMark(row); });
    allRows.filter(function (row) { return targets[row.building] && newerMark(row); }).forEach(function (row) { out.lists.skipped.push({ row: row.id, why: 'The row was marked deleted from the backup of ' + row.webctrlDeleted.seenInBackup + ', which is newer than this one.' }); });
    eligibleRows.forEach(function (row) {
      var summary = summaryOf(row.building);
      if (!row.webctrlDeleted) {
        summary.rowsBefore++;
        summary.pointsBefore += Object.keys(row.pointsRaw || {}).length;
      }
    });
    var unitByRef = {};
    units.forEach(function (unit) { unitByRef[unit.ref] = unit; });
    var targetOfUnit = function (unit) { return map[unit.building || ''] || ''; };
    var mappedUnits = units.filter(function (unit) { return targetOfUnit(unit); });
    units.forEach(function (unit) {
      if (targetOfUnit(unit)) return;
      out.lists.unmappedUnits.push({ building: unit.building || '', name: unit.name, ref: unit.ref, reason: unit.building ? 'The backup building "' + unit.building + '" is not added to this project. Choose "Add as new building" or a building of this project for it.' : 'The unit is directly under the site, with no building.' });
    });
    var mappedTargets = {};
    mappedUnits.forEach(function (unit) { mappedTargets[targetOfUnit(unit)] = true; });
    // A matrix building that no server of the project has, and that this backup does not map: listed (a building of another server is not).
    var knownRowIds = input.knownRowIds || {};
    var matrixBuildings = {};
    rows.forEach(function (row) {
      if (!row.building) return;
      var follows = !!row.serverName || !!knownRowIds[row.id];
      matrixBuildings[row.building] = matrixBuildings[row.building] || follows;
    });
    Object.keys(matrixBuildings).sort().forEach(function (building) {
      if (!mappedTargets[building] && !matrixBuildings[building]) out.lists.unmappedMatrixBuildings.push({ building: building, reason: 'No backup building of this server is chosen for this building, and no server of the project holds it.' });
    });

    var rowOfUnit = {}; // unit ref -> { row, how }
    var unitOfRow = {}; // row id -> unit
    var joinRow = function (row, unit, how) {
      if (rowOfUnit[unit.ref] || unitOfRow[row.id]) return false;
      rowOfUnit[unit.ref] = { row: row, how: how };
      unitOfRow[row.id] = unit;
      return true;
    };

    // 1. By the reference name of the unit.
    eligibleRows.forEach(function (row) {
      var ref = row.unitRef || input.priorRefs[row.id] || '';
      if (!ref || !unitByRef[ref]) return;
      if (row.serverName && row.serverName !== input.server) return;
      joinRow(row, unitByRef[ref], 'reference');
    });

    var splitClaimed = {}; // unit ref -> true: the unit gets its row as a split, not as an added unit
    // 2. By the name (the one name rule), then 3. by a proof of a rename, then the proof of a deletion, then the spelling.
    var leftover = function () {
      return {
        units: mappedUnits.filter(function (unit) { return !rowOfUnit[unit.ref] && !splitClaimed[unit.ref]; }),
        rows: eligibleRows.filter(function (row) { return !unitOfRow[row.id]; }), // a row marked deleted can still be joined: its unit came back
      };
    };
    var left = leftover();
    var named = deps.matchByName(left.units, left.rows);
    named.matched.forEach(function (pair) { joinRow(pair.row, pair.unit, 'name'); });
    // One row, several units of the same name: the first unit keeps the row, each other unit gets a row (split).
    var splitUnits = {}; // row id -> [other units]
    named.several.forEach(function (group) {
      if (group.rows.length === 1 && group.units.length >= 2) {
        var sorted = group.units.slice().sort(function (a, b) { return unitPlace(a) < unitPlace(b) ? -1 : unitPlace(a) > unitPlace(b) ? 1 : a.ref < b.ref ? -1 : 1; });
        if (joinRow(group.rows[0], sorted[0], 'name')) {
          splitUnits[group.rows[0].id] = sorted.slice(1);
          sorted.slice(1).forEach(function (unit) { splitClaimed[unit.ref] = true; });
        }
      } else out.lists.several.push({ name: group.name, units: group.units.map(unitPlace), rows: group.rows.map(function (row) { return row.id; }) });
    });

    var renamedBy = {}; // row id -> why
    left = leftover();
    var byBuildingUnits = {};
    left.units.forEach(function (unit) { (byBuildingUnits[targetOfUnit(unit)] = byBuildingUnits[targetOfUnit(unit)] || []).push(unit); });
    var pairBy = function (why, test, how) {
      leftover().rows.forEach(function (row) {
        if (unitOfRow[row.id]) return;
        var candidates = leftover().units.filter(function (unit) { return targetOfUnit(unit) === row.building && test(row, unit); });
        if (candidates.length !== 1) return;
        var rivals = leftover().rows.filter(function (other) { return other !== row && other.building === row.building && test(other, candidates[0]); });
        if (rivals.length) return;
        if (joinRow(row, candidates[0], how || 'rename')) renamedBy[row.id] = why(row, candidates[0]);
      });
    };
    pairBy(
      function (row, unit) { return 'the WebCTRL log renamed it (' + row.equipName + ' -> ' + unit.name + ')'; },
      function (row, unit) { return lineageOf(row.equipName, lineage).indexOf(norm(unit.name)) >= 0 || (row.formerNames || []).some(function (old) { return norm(old) === norm(unit.name); }); }
    );
    pairBy(
      function () { return 'the same name without the project number'; },
      function (row, unit) { return withoutProjectNumber(row.equipName) === withoutProjectNumber(unit.name); }
    );
    // Deleted in WebCTRL: the log line "Deleting control program - <area> / <name>" ends with the name of the row.
    // A line proves the deletion of a row only when ALL of these hold (a unit of the same name in another building or area is not this row):
    //   the area of the line is the end of the area of the row;
    //   or the row has no stored area and its name occurs once everywhere (one row of the project, no unit of the backup, one deletion line);
    //   the date is later than the day of the matrix import and than the last refresh of the row; the row follows this server or none; the row does not follow a newer backup.
    // Exactly one row may match the line. Everything else stays: "not in the backup", listed.
    var areaOfRow = function (row) { return norm(areaParts(row.bacnetLocation).join(' / ')); };
    var endsWithName = function (text, name) { return text === name || text.slice(-(name.length + 3)) === ' / ' + name; };
    var nameOccursOnce = function (name) {
      return allRows.filter(function (row) { return norm(row.equipName) === name; }).length === 1
        && !units.some(function (unit) { return norm(unit.name) === name; })
        && deletions.filter(function (line) { return endsWithName(norm(line.text), name); }).length === 1;
    };
    var lineMatchesRow = function (line, row) {
      var name = norm(row.equipName);
      var text = norm(line.text);
      if (!endsWithName(text, name)) return false;
      var lineArea = text === name ? '' : text.slice(0, text.length - name.length - 3);
      var rowArea = areaOfRow(row);
      var sameArea = !!lineArea && !!rowArea && (rowArea === lineArea || rowArea.slice(-(lineArea.length + 3)) === ' / ' + lineArea);
      if (!sameArea && !(name && !rowArea && nameOccursOnce(name))) return false;
      var floor = [matrixDay, row.refresh && row.refresh.backupDate].filter(Boolean).sort().pop() || '';
      if (floor && !(line.date > floor)) return false;
      if (row.serverName && row.serverName !== input.server) return false;
      if (row.refresh && row.refresh.backupDate > input.backupDate) return false;
      return true;
    };
    var provenDeleted = {};
    var candidateRows = leftover().rows.filter(function (row) { return !row.webctrlDeleted; });
    var lineOf = {}; // row id -> the newest line that proves it
    deletions.forEach(function (line) {
      var hits = candidateRows.filter(function (row) { return lineMatchesRow(line, row); });
      if (hits.length === 1 && (!lineOf[hits[0].id] || line.date >= lineOf[hits[0].id].date)) lineOf[hits[0].id] = line;
    });
    // a row that two lines of different units claim is not proven by either one: a line that matches two rows was dropped above
    Object.keys(lineOf).forEach(function (rowId) { provenDeleted[rowId] = lineOf[rowId]; });
    pairBy(
      function (row, unit) { return 'one letter differs (' + row.equipName + ' -> ' + unit.name + ')'; },
      function (row, unit) { return !provenDeleted[row.id] && editDistanceOne(norm(row.equipName), norm(unit.name)); },
      'spelling' // this rule only joins: the row keeps its name, the WebCTRL spelling goes to row.webctrlName
    );

    // Rows and units that are joined: rename, reference, patches.
    eligibleRows.forEach(function (row) {
      var unit = unitOfRow[row.id];
      if (!unit) return;
      var summary = summaryOf(row.building);
      var patch = patchOf(row);
      var how = rowOfUnit[unit.ref].how;
      if (row.webctrlDeleted) {
        out.revivedIds.push(row.id);
        summary.revived++;
      }
      if (row.refresh && row.refresh.backupDate > input.backupDate && (!row.refresh.server || row.refresh.server === input.server)) {
        summary.skippedNewerBackup++;
        out.lists.skipped.push({ row: row.id, why: 'The row follows the backup of ' + row.refresh.backupDate + ', which is newer than this one.' });
        delete out.patches[row.id];
        return;
      }
      if (row.unitRef !== unit.ref) {
        patch.unitRef = unit.ref;
        if (how === 'reference' || how === 'name') summary.paired++;
      }
      if (row.serverName !== input.server) patch.serverName = input.server;
      if (how === 'spelling' && norm(row.equipName) !== norm(unit.name)) {
        // The stored spelling is kept (WebCTRL has the typing error). The WebCTRL spelling is kept apart, so that later imports, pictures and the search find the row.
        if (row.webctrlName !== unit.name) patch.webctrlName = unit.name;
        out.lists.spelled.push({ row: row.id, building: row.building, name: row.equipName, webctrlName: unit.name, ref: unit.ref });
        summary.spelled++;
      } else if (norm(row.equipName) !== norm(unit.name) && norm(row.webctrlName) !== norm(unit.name)) {
        var former = (row.formerNames || []).slice();
        if (former.indexOf(row.equipName) < 0) former.push(row.equipName);
        patch.formerNames = former;
        patch.equipName = unit.name;
        if (norm(row.equipType) === norm(row.equipName)) patch.equipType = unit.name;
        summary.renamed++;
        out.lists.renamed.push({ row: row.id, building: row.building, from: row.equipName, to: unit.name, ref: unit.ref, why: renamedBy[row.id] || (how === 'reference' ? 'the reference name of the unit is the same' : 'the name') });
      }
      // An empty path is filled by the one existing step of bas-backup.js (rule 2), not here.
      refreshPoints(row, unit, patch, summary);
      if (Object.keys(patch).length) patch.refresh = { server: input.server, backupDate: input.backupDate };
      else delete out.patches[row.id];
    });

    // The points of a joined row.
    function refreshPoints(row, unit, patch, summary) {
      var program = input.programs && input.programs[unit.program];
      if (!program || program.error || !program.points) {
        out.lists.programMissing.push({ row: row.id, program: unit.program, why: program && program.error ? program.error : 'The backup holds no point list for this program.' });
        if (row.program !== unit.program && unit.program) patch.program = unit.program;
        // The logic page of the backup lists the blocks of a program file that cannot be read: the zone set points it proves are added, nothing else changes.
        var pageRaw = row.pointsRaw && typeof row.pointsRaw === 'object' ? row.pointsRaw : {};
        provenSetPoints(program && program.logicBlocks, Object.keys(pageRaw)).forEach(function (one) {
          if (!patch.pointsRaw) {
            patch.pointsRaw = Object.assign({}, pageRaw);
            patch.pointsAdded = Object.assign({}, row.pointsAdded || {});
            patch.pointRefs = Object.assign({}, row.pointRefs || {});
          }
          patch.pointsRaw[one.name] = '';
          patch.pointsAdded[one.name] = input.backupDate;
          patch.pointRefs[one.name] = [one.ref];
          summary.pointsAdded++;
          out.lists.pointsAdded.push({ row: row.id, building: row.building, name: one.name, kinds: ['m$batx1'], similarTo: [] });
        });
        return;
      }
      var expected = expectedPoints(program.points, repeatedName, program.others, unit.names, earlierNamesOf(unit));
      var raw = row.pointsRaw && typeof row.pointsRaw === 'object' ? row.pointsRaw : {};
      var rowNames = Object.keys(raw);
      var match = matchPoints(rowNames, expected);
      var proof = programChanged(row, unit, program, definitionOf[unit.ref], matrixDay);
      var raws = Object.assign({}, raw);
      var shown = row.points && typeof row.points === 'object' ? Object.assign({}, row.points) : null;
      var gone = Object.assign({}, row.pointsGone || {});
      var added = Object.assign({}, row.pointsAdded || {});
      var refs = Object.assign({}, row.pointRefs || {});
      var touched = false;
      // A point that the program has again comes back from pointsGone.
      // Only a point of the program that no point of the row covers can take it back: the other blocks are taken already.
      Object.keys(gone).forEach(function (name) {
        var again = matchPoints([name], match.missing);
        if (again.matched[name] && !(name in raws)) {
          raws[name] = gone[name].value;
          if (shown && gone[name].shown !== undefined) shown[name] = gone[name].shown;
          match.missing = match.missing.filter(function (entry) { return entry !== again.matched[name]; });
          delete gone[name];
          touched = true;
        }
      });
      // The blocks of the present program that no stored point covers and whose words fit the name: the candidates of a rename.
      function renameCandidates(storedName) {
        var storedWords = norm(baseName(storedName)).split(' ').filter(Boolean);
        var inside = function (small, big) { return small.length && small.every(function (word) { return big.indexOf(word) >= 0; }); };
        return match.missing.filter(function (entry) {
          var addedWords = norm(entry.name).split(' ').filter(Boolean);
          return inside(storedWords, addedWords) || inside(addedWords, storedWords);
        });
      }
      match.unmatched.forEach(function (name) {
        var candidates = proof ? [] : renameCandidates(name);
        var reason = proof || 'The present program (backup of ' + input.backupDate + ') has no block for this point' + (candidates.length ? ' (one possible rename: ' + candidates[0].name + ')' : ' and no block that fits its name') + '.';
        if (candidates.length < 2) {
          gone[name] = { value: raws[name], since: input.backupDate, program: unit.program, why: reason };
          if (shown && Object.prototype.hasOwnProperty.call(shown, name)) {
            gone[name].shown = shown[name];
            delete shown[name];
          }
          delete raws[name];
          delete added[name];
          delete refs[name];
          summary.pointsMarked++;
          out.lists.gone.push({ row: row.id, name: name, why: reason });
          touched = true;
        } else {
          summary.pointsOpen++;
          out.lists.open.push({ row: row.id, building: row.building, name: name });
        }
      });
      match.missing.forEach(function (entry) {
        if (Object.prototype.hasOwnProperty.call(raws, entry.name)) return; // a stored value is never overwritten
        raws[entry.name] = '';
        added[entry.name] = input.backupDate;
        refs[entry.name] = entry.refs;
        summary.pointsAdded++;
        // similarTo: stored names of this row that the program does not have, and that share all the words of this name or have all its words (the row may hold the point under the name of the old program).
        var addedWords = norm(entry.name).split(' ').filter(Boolean);
        var similarTo = match.unmatched.filter(function (storedName) {
          var storedWords = norm(baseName(storedName)).split(' ').filter(Boolean);
          var inside = function (small, big) { return small.length && small.every(function (word) { return big.indexOf(word) >= 0; }); };
          return inside(storedWords, addedWords) || inside(addedWords, storedWords);
        });
        out.lists.pointsAdded.push({ row: row.id, building: row.building, name: entry.name, kinds: entry.kinds || [], similarTo: similarTo });
        touched = true;
      });
      // A point that is stored under an earlier name of its block gets the name that WebCTRL shows now. It keeps its value and its place in the row.
      Object.keys(match.matched).forEach(function (name) {
        var entry = match.matched[name];
        var isFormerName = !entry.matchOnly && entry.formerNames && entry.formerNames[norm(baseName(name))] && norm(name) !== entry.shown;
        if (!isFormerName || Object.prototype.hasOwnProperty.call(raws, entry.name)) return; // skip-ok: the point has its present name, or the row holds the present name too; nothing is dropped
        raws = withRenamedKey(raws, name, entry.name);
        if (shown) shown = withRenamedKey(shown, name, entry.name);
        added = withRenamedKey(added, name, entry.name);
        refs = withRenamedKey(refs, name, entry.name);
        match.matched[entry.name] = entry;
        delete match.matched[name];
        summary.pointsRenamed++;
        out.lists.pointsRenamed.push({ row: row.id, building: row.building, from: name, to: entry.name, ref: entry.refs[0] });
        touched = true;
      });
      Object.keys(match.matched).forEach(function (name) {
        var entry = match.matched[name];
        if (entry.refs.length > 1 && JSON.stringify(refs[name]) !== JSON.stringify(entry.refs)) {
          refs[name] = entry.refs; // a network input and a status block of one name: one point, both references kept
          touched = true;
        }
      });
      if (touched) {
        patch.pointsRaw = raws;
        if (shown) patch.points = shown;
        patch.pointsGone = gone;
        patch.pointsAdded = added;
        patch.pointRefs = refs;
        if (!Object.keys(gone).length) patch.pointsGone = undefined;
      }
      if (row.program !== unit.program) patch.program = unit.program;
    }

    // Splits: each other unit of a shared name gets its own row.
    var existingIds = {};
    allRows.forEach(function (row) { existingIds[row.id] = true; });
    var pendingNewRows = [];
    Object.keys(splitUnits).forEach(function (rowId) {
      var row = allRows.filter(function (one) { return one.id === rowId; })[0];
      splitUnits[rowId].forEach(function (unit) {
        pendingNewRows.push({ unit: unit, from: row });
        out.lists.split.push({ row: rowId, building: row.building, name: row.equipName, kept: unitPlace(unitOfRow[rowId]), added: unitPlace(unit), ref: unit.ref });
        summaryOf(row.building).split++;
      });
    });
    // Units with no row: a new row.
    leftover().units.forEach(function (unit) { pendingNewRows.push({ unit: unit, from: null }); });
    pendingNewRows.forEach(function (item) {
      var unit = item.unit;
      var building = targetOfUnit(unit);
      var program = input.programs && input.programs[unit.program];
      var expected = program && program.points ? expectedPoints(program.points, repeatedName, program.others, unit.names, earlierNamesOf(unit)).filter(function (entry) { return !entry.matchOnly; }) : []; // a new row gets the points only, never a block that is not a point
      var id = building + '||' + unit.name;
      if (existingIds[id]) id = id + '||@' + unit.ref;
      for (var number = 2; existingIds[id]; number++) id = building + '||' + unit.name + '||@' + unit.ref + '|' + number;
      existingIds[id] = true;
      var row = deps.buildRow(unit, expected.map(function (entry) { return entry.name; }), building, id);
      row.unitRef = unit.ref;
      row.serverName = input.server;
      row.program = unit.program || '';
      if (!row.bacnetLocation) row.bacnetLocation = unitArea(unit);
      row.pointsAdded = {};
      row.pointRefs = {};
      expected.forEach(function (entry) {
        row.pointsAdded[entry.name] = input.backupDate;
        row.pointRefs[entry.name] = entry.refs;
      });
      row.createdByRefresh = { server: input.server, backupDate: input.backupDate, from: item.from ? item.from.id : '' };
      row.refresh = { server: input.server, backupDate: input.backupDate };
      out.newRows.push(row);
      var summary = summaryOf(building);
      if (!item.from) summary.added++;
      summary.pointsAdded += expected.length;
      if (!item.from) out.lists.added.push({ row: id, building: building, name: unit.name, ref: unit.ref, program: unit.program, points: expected.length });
      if (!program || !program.points) out.lists.programMissing.push({ row: id, program: unit.program, why: program && program.error ? program.error : 'The backup holds no point list for this program.' });
    });

    // Rows with no unit: a proof of a deletion moves the row; no proof leaves it where it is, listed.
    leftover().rows.forEach(function (row) {
      if (row.webctrlDeleted) return; // marked before: it stays marked
      var line = provenDeleted[row.id];
      var summary = summaryOf(row.building);
      if (line) {
        out.deletedIds.push(row.id);
        patchOf(row).webctrlDeleted = { date: line.date, seenInBackup: input.backupDate, server: input.server, text: line.text };
        summary.deleted++;
        out.lists.deleted.push({ row: row.id, building: row.building, name: row.equipName, date: line.date, proof: line.text });
      } else out.lists.notInBackup.push({ row: row.id, building: row.building, name: row.equipName });
    });
    Object.keys(mergeInto).forEach(function (id) { out.patches[id] = Object.assign(out.patches[id] || {}, mergeInto[id]); });
    return out;
  }

  // The fields that the refresh and the move to deletedRows set; they are not user fields and are never copied from a deleted entry to a live row.
  var DERIVED_KEYS = { webctrlDeleted: true, refresh: true, unitRef: true, serverName: true, program: true, pointsAdded: true, pointsGone: true, pointRefs: true, createdByRefresh: true };
  function isEmpty(value) {
    if (value === undefined || value === null || value === '') return true;
    if (Array.isArray(value)) return !value.length;
    return typeof value === 'object' && !Object.keys(value).length;
  }
  /** What a deleted entry's field means for the live row's field: { copy, value (the live field after the copy), contained (the live row holds all of it) }. The live value wins; nothing is overwritten. */
  function mergeValue(deleted, live) {
    if (isEmpty(deleted)) return { copy: false, contained: true };
    if (isEmpty(live)) return { copy: true, value: deleted, contained: true };
    if (JSON.stringify(deleted) === JSON.stringify(live)) return { copy: false, contained: true };
    if (Array.isArray(deleted) && Array.isArray(live)) {
      var missing = deleted.filter(function (item) { return !live.some(function (other) { return JSON.stringify(other) === JSON.stringify(item); }); });
      return missing.length ? { copy: true, value: live.concat(missing), contained: true } : { copy: false, contained: true };
    }
    if (typeof deleted === 'object' && typeof live === 'object' && !Array.isArray(deleted) && !Array.isArray(live)) {
      var merged = Object.assign({}, live);
      var contained = true;
      var changed = false;
      Object.keys(deleted).forEach(function (key) {
        var step = mergeValue(deleted[key], live[key]);
        if (step.copy) { merged[key] = step.value; changed = true; }
        if (!step.contained) contained = false;
      });
      return { copy: changed, value: merged, contained: contained };
    }
    return { copy: false, contained: false }; // two different values: the live one stays, the deleted entry stays too
  }

  /**
   * The rows after a refresh, for the review (copies: nothing of the stored rows is changed) -> { rows, deletedRows }.
   */
  function previewRows(rows, deletedRows, result) {
    var revived = {};
    result.revivedIds.forEach(function (id) { revived[id] = true; });
    var gone = {};
    result.deletedIds.forEach(function (id) { gone[id] = true; });
    var patched = function (row) {
      var patch = result.patches[row.id];
      if (!patch) return row;
      var copy = Object.assign({}, row, patch);
      Object.keys(patch).forEach(function (key) { if (patch[key] === undefined) delete copy[key]; });
      if (revived[row.id]) delete copy.webctrlDeleted;
      return copy;
    };
    var keep = (rows || []).filter(function (row) { return !gone[row.id]; }).map(patched);
    (deletedRows || []).filter(function (row) { return revived[row.id]; }).forEach(function (row) { keep.push(patched(row)); });
    var moved = (rows || []).filter(function (row) { return gone[row.id]; }).map(patched);
    var absorbed = {};
    (result.absorbedIds || []).forEach(function (id) { absorbed[id] = true; });
    var stay = (deletedRows || []).filter(function (row) { return !revived[row.id] && !absorbed[row.id]; });
    return { rows: keep.concat(result.newRows), deletedRows: stay.concat(moved) };
  }

  /**
   * The same changes in the rows of the loaded matrix (in place: the rows keep the memory of the fields that the load derived). data = { rows, deletedRows }.
   * -> the data object (rows and deletedRows replaced as lists).
   */
  function applyInPlace(data, result) {
    var gone = {};
    result.deletedIds.forEach(function (id) { gone[id] = true; });
    var revived = {};
    result.revivedIds.forEach(function (id) { revived[id] = true; });
    var assign = function (row) {
      var patch = result.patches[row.id];
      if (!patch) return;
      Object.keys(patch).forEach(function (key) {
        if (patch[key] === undefined) delete row[key];
        else row[key] = patch[key];
      });
      if (revived[row.id]) delete row.webctrlDeleted;
    };
    var rows = data.rows || [];
    var deletedRows = data.deletedRows || [];
    var absorbed = {};
    (result.absorbedIds || []).forEach(function (id) { absorbed[id] = true; });
    var shadowed = {}; // a deleted entry with the id of a live row: the patches of that id are for the live row only
    rows.forEach(function (row) { shadowed[row.id] = true; });
    rows.forEach(assign);
    deletedRows.filter(function (row) { return !shadowed[row.id]; }).forEach(assign);
    var moved = rows.filter(function (row) { return gone[row.id]; });
    var back = deletedRows.filter(function (row) { return revived[row.id]; });
    data.rows = rows.filter(function (row) { return !gone[row.id]; }).concat(back, result.newRows);
    data.deletedRows = deletedRows.filter(function (row) { return !revived[row.id] && !absorbed[row.id]; }).concat(moved);
    if (!data.deletedRows.length) delete data.deletedRows;
    return data;
  }

  /**
   * A new row through the one import path of the Equipment Matrix: the unit as the lines of a WebCTRL point list (no value), read by emExtractEquipmentGroups, so that the type comes
   * from the type functions of the matrix and no second type rule exists. em = { detectColMap, extractGroups, groupToRow } (the functions of app/equipment-matrix.js).
   */
  function buildRowThroughImport(em, unit, pointNames, matrixBuilding, id) {
    var place = unitArea(unit); // the Location column of a point list is the area path, as in the stored rows (the name is the control program)
    var header = ['Location', 'Control Program', 'Name', 'Value', 'Type', 'Path'];
    var lines = pointNames.map(function (name, index) { return [place, unit.name, name, '', '', unit.ref + '/p' + (index + 1)]; });
    if (!lines.length) lines.push([place, unit.name, '(no point)', '', '', unit.ref + '/p0']);
    var groups = em.extractGroups(lines, em.detectColMap(header), [], true);
    var group = null;
    groups.forEach(function (one) { if (!group) group = one; });
    group.building = matrixBuilding;
    var row = em.groupToRow(id, group);
    if (!pointNames.length) {
      row.pointsRaw = {};
      row.points = {};
    }
    return row;
  }

  var api = { plainBuildingName: plainBuildingName, compute: compute, previewRows: previewRows, applyInPlace: applyInPlace, buildRowThroughImport: buildRowThroughImport, expectedPoints: expectedPoints, matchPoints: matchPoints, programChanged: programChanged, defaultRepeatedName: defaultRepeatedName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MatrixRefresh = api;
})(typeof window !== 'undefined' ? window : globalThis);
