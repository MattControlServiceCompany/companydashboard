// app/air-source.js
//
// Source units and terminal units. A "source" unit is an air handler or rooftop unit that feeds terminal units (variable
// air volume boxes, fan powered boxes). It has no schedule and no set points of its own. A "terminal" unit reads its air
// from a source through the points "Air Source ..." / "Primary Air Source ...". The BAS data does not name the source of a
// terminal, so the link comes from (1) a stored, confirmed override or (2) the number rule below. Nothing else is guessed.
// Reads saved data only (the caller passes it in); it writes nothing. Browser script and CommonJS module (pure functions,
// tested by tools/test-air-source.js).
//
// Data the caller reads with DB.get:
//   en_eqmatrix_<pid>        { rows:[{ id, equipName, building, category, bacnetLocation, pointsRaw|points, pointPaths }] }
//   en_bas_snap_<pid>        { "YYYY-MM-DD": { rows:{ "location|program": [...] } } }   the newest date is used
//   en_bas_auditevents_<pid> { locs:[location,...] }   a location is in the list only when it has schedule or set point events
//   en_bas_airsource_<pid>   { v:1, links:{ "<row id>": { source:"<unit name>", basis:"confirmed", from:"<where it was read>", by, at } } }
//                            Written by the Checklist (choose, clear, Import air handlers) through withLinks / planImport below; read everywhere else.
//                            The key is the ROW ID: rows with no bacnetLocation (a points list with no WebCTRL path) share one location|program key for the same tag in two buildings.
//                            A "location|program" key is read for a row that has a bacnetLocation (older saved links).
// Key rules: snapshot key = bacnetLocation + '|' + equipName. Audit location = bacnetLocation + '/' + equipName.
// Building = BasDiff.buildingOf, date check = BasDiff.isDate (app/bas-diff.js). Not copied here.
(function (root) {
  'use strict';

  var BasDiff = typeof require === 'function' && typeof module !== 'undefined' && module.exports ? require('./bas-diff.js') : root.BasDiff;

  function isAirHandler(category, name) {
    return category === 'ahu' || category === 'rtu' || /\b(ahu|rtu|energy recovery unit)\b/i.test(String(name || ''));
  }
  function pointNames(row) {
    var p = row && (row.pointsRaw && typeof row.pointsRaw === 'object' ? row.pointsRaw : row.points);
    return p && typeof p === 'object' ? Object.keys(p) : [];
  }
  function hasAirSourcePoints(row) {
    return pointNames(row).some(function (n) {
      return /^(primary )?air source\b/i.test(n);
    });
  }
  function snapKey(row) {
    return (row.bacnetLocation || '') + '|' + (row.equipName || '');
  }
  function auditLoc(row) {
    return (row.bacnetLocation || '') + '/' + (row.equipName || '');
  }
  // The schedule keys of the newest saved day: a set of "location|program".
  function scheduledKeysOf(snaps) {
    var days = Object.keys(snaps || {})
      .filter(BasDiff.isDate)
      .sort();
    var set = {};
    if (!days.length) return set;
    var rows = (snaps[days[days.length - 1]] || {}).rows || {};
    Object.keys(rows).forEach(function (k) {
      set[k] = true;
    });
    return set;
  }
  // The locations with schedule or set point events: a set of "location/program".
  function auditLocsOf(store) {
    var set = {};
    ((store && store.locs) || []).forEach(function (l) {
      set[l] = true;
    });
    return set;
  }

  // -> 'direct'   air handler with a schedule row or events: it serves its space itself
  //    'source'   air handler with neither, and with air source points: it feeds terminal units
  //    'terminal' not an air handler, with air source points
  //    'unknown'  air handler with neither and no air source points, or no schedule data saved at all
  //    'none'     anything else (no air source relation)
  function classify(row, scheduledKeys, auditLocs) {
    var sk = scheduledKeys || {};
    var al = auditLocs || {};
    if (!isAirHandler(row.category, row.equipName)) return hasAirSourcePoints(row) ? 'terminal' : 'none';
    if (sk[snapKey(row)] || al[auditLoc(row)]) return 'direct';
    if (!Object.keys(sk).length && !Object.keys(al).length) return 'unknown';
    return hasAirSourcePoints(row) ? 'source' : 'unknown';
  }

  // The unit number in a program code "#vav-02-03_bes" -> 2. null when the code has no <type>-NN-MM form.
  function groupNumber(row) {
    var paths = row.pointPaths;
    var first = Array.isArray(paths) && paths.length ? String(paths[0]) : '';
    var m = first.match(/^#?[a-z]+-(\d+)-\d+(?:_|\/|$)/i);
    return m ? parseInt(m[1], 10) : null;
  }
  function unitNumber(name) {
    var m = String(name || '').match(/\b(?:ahu|rtu)-0*(\d+)(?!\d)/i);
    return m ? parseInt(m[1], 10) : null;
  }
  // The Area letters an air handler name lists: "AHU-7 Area A" -> ['A'], "AHU-5 Areas B, C, D, E, F" -> ['B','C','D','E','F'].
  function namedAreas(name) {
    var m = String(name || '').match(/\bareas?\s+([a-z](?:\s*(?:,|&|and)\s*[a-z])*)\s*$/i);
    return m ? m[1].toUpperCase().match(/[A-Z]/g) : [];
  }
  // The Area letter of a tree path: ".../AREA 'F' SUMMARY" or ".../Area A" -> 'F' / 'A'. '' when none.
  function areaLetter(location) {
    var m = BasDiff.areaOf(location).match(/\barea\s*'?([a-z])'?(?:\s|$)/i);
    return m ? m[1].toUpperCase() : '';
  }
  // Words that name the same kind of space. A word in a group also stands for the other words of its group.
  // Used by the space rule below and by the "Where is it?" search (app/room-locator.js).
  var SAME_SPACE = [['library', 'media']];
  function alternatives(w) {
    for (var i = 0; i < SAME_SPACE.length; i++) {
      if (SAME_SPACE[i].some(function (x) { return w.indexOf(x) === 0; })) return SAME_SPACE[i].concat([w]);
    }
    return [w];
  }
  // The space words of an air handler named for a space: "AHU-8 Media Center" -> ['media', 'center']. [] when the
  // name lists Areas or has no space words. Direction words (lower, north ...) do not name a space by themselves.
  var NOT_SPACE = { lower: 1, upper: 1, north: 1, south: 1, east: 1, west: 1, main: 1, room: 1, area: 1, areas: 1 };
  function spaceWords(name) {
    if (namedAreas(name).length) return [];
    return String(name || '')
      .toLowerCase()
      .replace(/\b(?:ahu|rtu)-\w+/g, ' ')
      .split(/[^a-z]+/)
      .filter(function (w) {
        return w.length >= 3 && !NOT_SPACE[w];
      });
  }
  // A room number in a unit name: "Room A111 Center W" -> 'A111', "Media Center 101 v206" -> '101'. '' when none.
  function roomNumber(name) {
    var m = String(name || '').match(/\b([a-z]?\d{3})\b/i);
    return m ? m[1].toUpperCase() : '';
  }
  function buildingOfRow(row) {
    return BasDiff.buildingOf(row.bacnetLocation || row.building || '');
  }

  // --- the confirmed air handler of a unit: the ONE owner of "which air handler feeds this unit" as a fact ---------------------------
  // A confirmed link counts for any row (it needs no Air Source points). The number, space and name rules of analyze() are guesses: they
  // are never returned here. store: the saved en_bas_airsource_<pid> value or null.
  var CONFIRMED = 'confirmed';
  function storedLinkOf(row, store) {
    var links = (store && store.links) || {};
    var link = links[row.id] || (row.bacnetLocation ? links[snapKey(row)] : null);
    return link && link.source ? link : null;
  }
  // -> { source, basis:'confirmed', from, by, at } or null (not known)
  function airHandlerOf(row, store) {
    var link = row ? storedLinkOf(row, store) : null;
    return link ? { source: link.source, basis: CONFIRMED, from: link.from || '', by: link.by || '', at: link.at || '' } : null;
  }
  // The air handler of the one row with this unit name that passes test(row) (the caller says which building). null when no row or more than one row fits.
  function airHandlerOfUnit(rows, store, name, test) {
    var own = (rows || []).filter(function (row) {
      return row && row.equipName === name && test(row);
    });
    return own.length === 1 ? airHandlerOf(own[0], store) : null;
  }
  // The air handler names of the rows that pass test(row), sorted, each once.
  function airHandlerNames(rows, test) {
    var seen = {};
    (rows || []).forEach(function (row) {
      if (row && row.equipName && isAirHandler(row.category, row.equipName) && test(row)) seen[row.equipName] = true;
    });
    return Object.keys(seen).sort(function (a, b) {
      return a.localeCompare(b, undefined, { numeric: true });
    });
  }
  var NOT_KNOWN = 'Not known';
  function airHandlerText(link) {
    return link ? link.source : NOT_KNOWN;
  }
  // The store value with changes applied. changes: { "<row id>": { source, from } sets the link, null clears it }. who: the user name. nowIso: the time.
  // -> a new store value; the old one is not changed.
  function withLinks(store, changes, who, nowIso) {
    var links = {};
    Object.keys((store && store.links) || {}).forEach(function (key) {
      links[key] = store.links[key];
    });
    Object.keys(changes).forEach(function (rowId) {
      var change = changes[rowId];
      if (change && change.source) links[rowId] = { source: change.source, basis: CONFIRMED, from: change.from || '', by: who || '', at: nowIso };
      else delete links[rowId];
    });
    return { v: 1, links: links };
  }
  function normalName(text) {
    return String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  }
  // The rows of a table read from a CSV or Excel file (an array of arrays, the header row first) -> { lines:[{ project, rowId, building, unit, source }] } or { error }.
  // Columns are found by name: row_id, building, unit, air_handler_site_name (the name the site holds) else air_handler.
  function readImportRows(table) {
    if (!table || !table.length) return { error: 'The file is empty.' };
    var head = table[0].map(function (cell) {
      return String(cell == null ? '' : cell).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    });
    var at = function (name) {
      return head.indexOf(name);
    };
    var rowIdAt = at('row_id');
    var projectAt = at('project');
    var buildingAt = at('building');
    var unitAt = at('unit');
    var siteAt = at('air_handler_site_name');
    var airAt = at('air_handler');
    if (siteAt < 0 && airAt < 0) return { error: 'The file needs a column "air_handler" (or "air_handler_site_name").' };
    if (rowIdAt < 0 && (unitAt < 0 || buildingAt < 0)) return { error: 'The file needs a column "row_id", or the columns "building" and "unit".' };
    var cellText = function (row, index) {
      return index < 0 || row[index] == null ? '' : String(row[index]).trim();
    };
    var lines = [];
    table.slice(1).forEach(function (row) {
      if (!row || !row.some(function (cell) { return String(cell == null ? '' : cell).trim() !== ''; })) return;
      lines.push({
        project: cellText(row, projectAt),
        rowId: cellText(row, rowIdAt),
        building: cellText(row, buildingAt),
        unit: cellText(row, unitAt),
        source: cellText(row, siteAt) || cellText(row, airAt),
      });
    });
    return { lines: lines };
  }
  // What an import of a list would do. rows: the Equipment Matrix rows. incoming: [{ rowId, building, unit, source }] (rowId may be '').
  // A line with a project name that is another project than projectName is not applied (the file may hold the units of several projects).
  // A line finds its unit by row id, else by building and unit name when that names exactly one row. -> { added, changed, same, unmatched, notInBuilding, changes }
  //   added / changed / same: [{ row, source, was }]   unmatched: [{ line, reason }]   notInBuilding: lines whose air handler is not an air handler of that building
  //   changes: { rowId: { source, from } } for added and changed lines, ready for withLinks.
  function planImport(rows, store, incoming, fromText, projectName) {
    var byId = {};
    var byName = {};
    (rows || []).forEach(function (row) {
      if (!row) return;
      byId[row.id] = row;
      var key = normalName(row.building) + '|' + normalName(row.equipName);
      (byName[key] = byName[key] || []).push(row);
    });
    var plan = { added: [], changed: [], same: [], unmatched: [], notInBuilding: [], changes: {} };
    var firstOf = {};
    (incoming || []).forEach(function (line) {
      if (!line.source) return plan.unmatched.push({ line: line, reason: 'No air handler named in this line' });
      if (line.project && projectName && normalName(line.project) !== normalName(projectName)) return plan.unmatched.push({ line: line, reason: 'This line is for the project ' + line.project });
      var row = line.rowId ? byId[line.rowId] : null;
      if (!row) {
        var fit = byName[normalName(line.building) + '|' + normalName(line.unit)] || [];
        if (fit.length === 1) row = fit[0];
        else return plan.unmatched.push({ line: line, reason: fit.length ? 'More than one unit has this building and name' : 'No unit of the points list matches' });
      }
      if (row.equipName === line.source) return plan.unmatched.push({ line: line, reason: 'A unit is not its own air handler' });
      if (firstOf[row.id] !== undefined) {
        if (firstOf[row.id] !== line.source) plan.unmatched.push({ line: line, reason: 'The file names this unit twice with different air handlers' });
        return;
      }
      firstOf[row.id] = line.source;
      var old = storedLinkOf(row, store);
      var item = { row: row, source: line.source, was: old ? old.source : '' };
      if (!old) plan.added.push(item);
      else if (old.source !== line.source) plan.changed.push(item);
      else plan.same.push(item);
      if (!old || old.source !== line.source) plan.changes[row.id] = { source: line.source, from: fromText || '' };
      var names = airHandlerNames(rows, function (other) {
        return buildingOfRow(other) === buildingOfRow(row);
      });
      if (names.indexOf(line.source) === -1) plan.notInBuilding.push(item);
    });
    return plan;
  }

  // rows: Equipment Matrix rows. ctx: { snaps, audit, links } as read from DB (each may be null).
  // -> { byKey:{ "location|program": { kind, source, feeds, basis } }, counts:{ source, terminal, direct, linked, notLinked } }
  //   kind: classify() result. For a terminal: source = the unit name or '', basis = 'confirmed' | 'number' | ''.
  //   For a source: feeds = number of terminal units linked to it.
  function analyze(rows, ctx) {
    ctx = ctx || {};
    var sk = scheduledKeysOf(ctx.snaps);
    var al = auditLocsOf(ctx.audit);
    var info = {};
    var sources = [];
    var counts = { source: 0, terminal: 0, direct: 0, linked: 0, notLinked: 0 };
    (rows || []).forEach(function (r) {
      var k = classify(r, sk, al);
      info[snapKey(r)] = { kind: k, source: '', feeds: 0, basis: '' };
      if (k === 'source') {
        sources.push(r);
        counts.source++;
      } else if (k === 'direct') counts.direct++;
    });
    // A source named for a space ("AHU-8 Media Center") feeds the terminals in its building whose name holds one of its
    // space words, and the terminals that share a room number with those.
    var allNamed = {};
    sources.forEach(function (s) {
      var b = buildingOfRow(s);
      var ok = namedAreas(s.equipName).length > 0 || spaceWords(s.equipName).length > 0;
      allNamed[b] = (allNamed[b] === undefined ? true : allNamed[b]) && ok;
    });
    var bySpace = {};
    sources.forEach(function (s) {
      var ws = [];
      spaceWords(s.equipName).forEach(function (w) {
        ws = ws.concat(alternatives(w));
      });
      if (!ws.length) return;
      var b = buildingOfRow(s);
      var hit = (rows || []).filter(function (r) {
        var n = String(r.equipName || '').toLowerCase();
        return info[snapKey(r)].kind === 'terminal' && buildingOfRow(r) === b && ws.some(function (w) { return n.indexOf(w) !== -1; });
      });
      var rooms = {};
      hit.forEach(function (r) {
        var rn = roomNumber(r.equipName);
        if (rn) rooms[rn] = true;
      });
      (rows || []).forEach(function (r) {
        if (info[snapKey(r)].kind !== 'terminal' || buildingOfRow(r) !== b) return;
        if (hit.indexOf(r) !== -1 || rooms[roomNumber(r.equipName)]) (bySpace[snapKey(r)] = bySpace[snapKey(r)] || []).push(s);
      });
    });
    (rows || []).forEach(function (r) {
      var key = snapKey(r);
      if (info[key].kind !== 'terminal') return;
      counts.terminal++;
      var building = buildingOfRow(r);
      var link = storedLinkOf(r, ctx.links);
      var src = null;
      var basis = '';
      if (link) {
        // A stored link wins over the number rule. It names the unit.
        src = { equipName: link.source };
        sources.forEach(function (s) {
          if (buildingOfRow(s) === building && s.equipName === link.source) src = s;
        });
        basis = CONFIRMED;
      } else {
        var n = groupNumber(r);
        if (n !== null) {
          var same = sources.filter(function (s) {
            return buildingOfRow(s) === building && unitNumber(s.equipName) === n;
          });
          if (same.length === 1) {
            src = same[0];
            basis = 'number';
          }
        }
      }
      if (!src && bySpace[key] && bySpace[key].length === 1) {
        src = bySpace[key][0];
        basis = 'space';
      }
      if (!src) {
        // The Area named in the air handler name ("AHU-7 Area A") feeds the terminals in that tree Area.
        // Only where every source of the building names its Areas or its space: an unnamed source may share the Area.
        var letter = allNamed[building] ? areaLetter(r.bacnetLocation) : '';
        var named = letter
          ? sources.filter(function (s) {
              return buildingOfRow(s) === building && namedAreas(s.equipName).indexOf(letter) !== -1;
            })
          : [];
        if (named.length === 1) {
          src = named[0];
          basis = 'name';
        } else if (named.length > 1) {
          info[key].source = named
            .map(function (s) {
              return s.equipName;
            })
            .join(' or ');
          info[key].basis = 'name-shared';
          counts.linked++;
          return;
        }
      }
      if (!src) {
        counts.notLinked++;
        return;
      }
      info[key].source = src.equipName;
      info[key].basis = basis;
      counts.linked++;
      if (src.bacnetLocation !== undefined) info[snapKey(src)].feeds++;
    });
    // Leftover rule: in a building where every source is named, ONE source that feeds no terminal and is not named in
    // a shared link takes the terminals still not linked, when they all sit in one tree Area.
    Object.keys(allNamed).forEach(function (b) {
      if (!allNamed[b]) return;
      var shared = {};
      Object.keys(info).forEach(function (k) {
        if (info[k].basis === 'name-shared') info[k].source.split(' or ').forEach(function (n) { shared[n] = true; });
      });
      var idle = sources.filter(function (s) {
        return buildingOfRow(s) === b && info[snapKey(s)].feeds === 0 && !shared[s.equipName];
      });
      var open = (rows || []).filter(function (r) {
        var i = info[snapKey(r)];
        return i.kind === 'terminal' && !i.source && buildingOfRow(r) === b;
      });
      var areas = {};
      open.forEach(function (r) { areas[areaLetter(r.bacnetLocation)] = true; });
      if (idle.length !== 1 || !open.length || Object.keys(areas).length !== 1 || areas['']) return;
      open.forEach(function (r) {
        info[snapKey(r)].source = idle[0].equipName;
        info[snapKey(r)].basis = 'leftover';
        info[snapKey(idle[0])].feeds++;
        counts.linked++;
        counts.notLinked--;
      });
    });
    return { byKey: info, counts: counts };
  }

  // The words shown in the "Where is it?" table. Empty text for a unit with no air source relation.
  var BASIS_HINT = {
    confirmed: 'Confirmed link',
    number: 'Matched by the unit number in the program name',
    name: 'Matched by the Area in the air handler name',
    space: 'Matched by the space in the air handler name, or the same room number',
    leftover: 'The only air handler of the building with no other terminal units; these are the only terminal units left, all in one Area',
    'name-shared': 'More than one air handler name lists this Area',
  };
  var NOT_KNOWN_HINT = 'The BAS data does not name its air handler';
  function text(inf) {
    if (!inf) return { text: '', hint: '' };
    if (inf.kind === 'direct') return { text: 'Serves its space directly', hint: '' };
    if (inf.kind === 'source') {
      if (inf.feeds > 0) return { text: 'Feeds ' + inf.feeds + (inf.feeds === 1 ? ' terminal unit' : ' terminal units'), hint: '' };
      return { text: 'Feeds terminal units (list not known)', hint: '' };
    }
    if (inf.kind === 'terminal') {
      // A confirmed link is a fact ("Fed by"); every other basis is a rule that guessed ("Probably fed by").
      if (inf.source) return { text: (inf.basis === CONFIRMED ? 'Fed by ' : 'Probably fed by ') + inf.source, hint: BASIS_HINT[inf.basis] || '' };
      return { text: NOT_KNOWN, hint: NOT_KNOWN_HINT };
    }
    return { text: '', hint: '' };
  }

  var api = {
    isAirHandler: isAirHandler,
    hasAirSourcePoints: hasAirSourcePoints,
    snapKey: snapKey,
    scheduledKeysOf: scheduledKeysOf,
    auditLocsOf: auditLocsOf,
    classify: classify,
    groupNumber: groupNumber,
    namedAreas: namedAreas,
    areaLetter: areaLetter,
    spaceWords: spaceWords,
    alternatives: alternatives,
    roomNumber: roomNumber,
    analyze: analyze,
    sourceOf: function (terminal, rows, ctx) {
      var i = analyze(rows, ctx).byKey[snapKey(terminal)];
      return i ? i.source : '';
    },
    text: text,
    CONFIRMED: CONFIRMED,
    NOT_KNOWN: NOT_KNOWN,
    buildingOfRow: buildingOfRow,
    storedLinkOf: storedLinkOf,
    airHandlerOf: airHandlerOf,
    airHandlerOfUnit: airHandlerOfUnit,
    airHandlerNames: airHandlerNames,
    airHandlerText: airHandlerText,
    withLinks: withLinks,
    planImport: planImport,
    readImportRows: readImportRows,
    normalName: normalName,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AirSource = api;
})(typeof window !== 'undefined' ? window : this);
