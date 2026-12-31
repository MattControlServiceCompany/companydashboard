// app/vav-check.js
//
// The ONE place that decides, from WebCTRL point list reports and trend zips, what works, what looks wrong and what the samples
// have not shown in each VAV box (the box with an Air Flow point and an Air Flow Set Point point). Used by the VAV Check page
// (app/vav-check-data.js) and by tools/test-vav-check.js. No other file decides a VAV box check.
// Pure: no DOM, no storage, no network. Works as a browser script and as a CommonJS module.
//
// Input: the rows of ONE WebCTRL "point list" report (CSV: Location, Control Program, Name, Value, Type, ..., Locked, Path)
// split by csvParseText (lib/csv-parser.js, the one CSV reader), and the column map from emDetectColMap
// (app/equipment-matrix.js, the one header reader). The building of a row comes from BasDiff.buildingOf (app/bas-diff.js).
//
// A report is kept in this compact form (the only form the checks read, so a fresh file and a saved file give the same result):
//   { id, at, atSource, fileName, importedAt, importedBy,
//     names:[ [pointName, pointType], ... ],                       one entry per different point name and type in the file
//     boxes:{ "<location>|<program>": { s:[nameIndex...],          every point of the box (the point set)
//                                       v:{ nameIndex: "value" },  the value text of the points the checks read
//                                       r:"100/0",                 Min/Max of the Heating Valve as numbers ("" when none)
//                                       k:[nameIndex...] } } }     the points marked Locked
// One file with several buildings gives one report per building (each with its own names list).
// A program name can hold the same name twice with different types, so a point is always (name, type), never the name alone.
// Stored (key en_bas_vavcheck_<projectId>):  { version:1, buildings:{ "<building>": { reports:[ report, ... ],
//   programUpdatedAt: epoch ms (the proofs of a trend use the samples from then on),
//   trends:{ "<box key>": { fileName, importedAt, first, last, since, hasBefore, proofs:{ airflow, heating, noHotAir, room, damper, sensorZero, co2 } } } } } }
// A trend result keeps states, values, times and sample counts, never the samples (see trendEvidence below).
//
// Check states: PASS, FAIL (the report proves a fault), CHECK (the report shows something a person must look at; it is not proven
// wrong), NO DATA (a point the check needs is not in the report: the message starts "No data: <point>"), NOT TESTED (the report
// cannot judge it), "-" (the check does not apply to this box). One snapshot never proves that a box works: a pass needs a trend.
(function (root) {
  'use strict';

  // --- the named thresholds (the only place) ---------------------------------------------------------------------------
  var RULES = {
    AIRFLOW_PERCENT: 10, // airflow may differ from its setpoint by this percent of the setpoint ...
    AIRFLOW_MIN_CFM: 25, // ... or by this many cfm, whichever is larger
    DISCHARGE_SETPOINT_SPAN_F: 20, // the heating loop moves the heating discharge setpoint from the occupied heating setpoint (loop 0) to this far above it (loop 100%)
    HOT_AIR_MARGIN_F: 10, // supply air more than this above the air source supply, with the valve closed, is hot air
    MIN_TESTED_CFM: 25, // under this airflow the valve and supply air test is not tested
    FAN_OFF_AIRFLOW_CFM: 100, // with the air handler off, an airflow reading above this is a sensor to look at
    SIBLING_MAJORITY: 0.5, // "most boxes": more than this share of the boxes with the same tag letters
    ROOM_MARGIN_F: 1, // the room may be this far below the heating setpoint or above the cooling setpoint
    // --- the trend proofs (trendEvidence) ---
    PERIOD_MIN: 30, // a period of a condition counts when it lasts at least this many minutes
    AIRFLOW_STABLE_MIN: 15, // airflow control is judged when the airflow setpoint has not changed for this many minutes ...
    AIRFLOW_SETTLE_MIN: 30, // ... and this many minutes after it went from 0 to above 0
    AIRFLOW_SHARE: 0.9, // airflow control passes when at least this share of the samples is inside the airflow limits
    HEAT_WARM_F: 85, // heating: supply air above this in a call for heat proves reheat (absolute: a Cx trend has no air handler supply temperature); also the limit of a box with no occupied heating setpoint in the point list
    HEAT_SETTLE_MIN: 60, // heating at 100%: supply air is judged from this many minutes after the start of each period with the heating loop at 100% (on a cold start the supply air still rose after 47 minutes)
    HEAT_DISCHARGE_MARGIN_F: 2, // heating at 100%: the median supply air must reach the heating discharge air setpoint of 100% less this many degrees
    NO_CALL_HOT_F: 90, // no call for heat: supply air above this is hot air (absolute: a Cx trend has no air handler supply temperature)
    NO_CALL_SETTLE_MIN: 30, // no call for heat: heat that is left after a call is normal; supply air is judged from this many minutes after the start of the period
    OCCUPIED_SETTLE_H: 2, // the room is judged after this many hours of occupancy
    ROOM_SHARE: 0.9, // the room check passes when at least this share of the occupied samples is inside the setpoints (with ROOM_MARGIN_F)
    CO2_RESET_PPM: 600, // CO2 that stays under this at all times shows no reset
  };
  var STATE = { PASS: 'PASS', FAIL: 'FAIL', CHECK: 'CHECK', NO_DATA: 'NO DATA', NOT_TESTED: 'NOT TESTED', NOT_SEEN: 'NOT SEEN', NONE: '-' };
  var AIR_SOURCE_PREFIX = 'Air Source'; // inputs that come from the air handler: 0 on the boxes of an air handler that is off is normal
  var NETWORK_INPUT_TYPES = ['ANI', 'ASVI']; // BNI2 is left out: Off is a normal binary value
  var ALARM_TYPE = 'BALM';
  var SEP = '\t';

  // The points the checks read, by (name, type) as WebCTRL writes them (the spelling "Effecitve" is the program's own).
  var POINT = {
    airflow: { name: 'Air Flow', type: 'BAV' },
    airflowSetpoint: { name: 'Air Flow Set Point', type: 'BAV' },
    supplyAir: { name: 'Supply Temperature', type: 'BAI' },
    sourceSupply: { name: 'Air Source Supply Temp', type: 'ANI' },
    hotWater: { name: 'Heat Source Supply', type: 'ANI' },
    occupiedHeat: { name: 'Setpoint / Heating Occupied Setpoint', type: 'BAV' }, // the box's own occupied heating setpoint
    occupiedHeatInput: { name: 'Occupied Heat Setpoint', type: 'ANI' }, // the same value as the discharge setpoint reads it over the network (0 is a value that the input reads, not "not read")
    airStatus: { name: 'Air Source Status', type: 'BMSV' },
    valve: { name: 'Heating Valve', type: 'BAO' },
    dischargeSetpoint: { name: 'Heating Discharge Air Setpoint', type: 'BAV' },
    effectiveHeat: [
      { name: 'Setpoint / Effective Heating Setpoint', type: 'BAV' },
      { name: 'Virtual Effecitve Heating Setpoint', type: 'BAV' },
    ],
    effectiveCool: [
      { name: 'Setpoint / Effective Cooling Setpoint', type: 'BAV' },
      { name: 'Virtual Effecitve Cooling Setpoint', type: 'BAV' },
    ],
    zoneTemp: [
      { name: 'Zone Temp / Zone Temp', type: 'BAI' },
      { name: 'Virtual Zone Temperature', type: 'BAV' },
    ],
    heatLoop: { name: 'Zone Htg PID', type: 'BPID' },
    coolLoop: { name: 'Zone Clg PID', type: 'BPID' },
    networkError: { name: 'Network Point Read Error', type: 'BALM' },
    co2: { name: 'Zone CO2', type: 'BAI' },
    lockAlarm: { name: 'Point(s) Locked', type: 'BALM' },
  };
  var CHECK_ORDER = ['room', 'points', 'network', 'airflow', 'discharge', 'valve', 'range', 'loops', 'alarms', 'co2'];
  var CHECK_LABEL = {
    room: 'Room temperature',
    points: 'Points',
    network: 'Network inputs',
    airflow: 'Airflow',
    discharge: 'Heating discharge setpoint',
    valve: 'Valve and supply air',
    range: 'Output range',
    loops: 'Heating and cooling loops',
    alarms: 'Alarms and locks',
    co2: 'CO2',
  };
  var RULE_TEXT = {
    room:
      'Judged only while the air handler runs. PASS when the room temperature is from the effective heating setpoint - ' +
      RULES.ROOM_MARGIN_F +
      '\u00B0F to the effective cooling setpoint + ' +
      RULES.ROOM_MARGIN_F +
      '\u00B0F; CHECK when it is outside. A room that is warm but inside its setpoints is not a comfort problem. NO DATA when the room temperature (Zone Temp / Zone Temp, else Virtual Zone Temperature) or a setpoint is missing or blank. NOT TESTED when the air handler is not running.',
    points:
      'CHECK when the box lacks points that more than half of the boxes with the same tag letters have. The text says how many boxes share this exact point set. A different point set is not proven wrong: look at the box in WebCTRL.',
    network:
      'FAIL when "Network Point Read Error" is Active, or when a network input (ANI, ASVI) is 0 or blank where more than half of the other boxes with the same tag letters are not 0. Binary inputs (BNI2) are not compared: Off is a normal value. While the air handler of the box is not running, the inputs whose name starts with "Air Source" are left out.',
    airflow:
      'A box is judged only while its air handler runs (Air Source Status starts with "Running"): every VAV air handler has a minimum number of zone requests to run in unoccupied time, so no airflow at night can be by design. While it runs: CHECK when Air Flow is off its setpoint by more than the larger of ' +
      RULES.AIRFLOW_PERCENT +
      '% of the setpoint or ' +
      RULES.AIRFLOW_MIN_CFM +
      ' cfm (one reading does not prove a fault). NOT TESTED when the setpoint is 0 (no airflow is called for) or when the air handler is not running. NO DATA when Air Source Status is missing or blank. Also CHECK when the air handler is not running and the airflow reads more than ' +
      RULES.FAN_OFF_AIRFLOW_CFM +
      ' cfm (look at the zero of the airflow sensor).',
    discharge:
      'The Heating Discharge Air Setpoint must be from the occupied heating setpoint (heating loop at 0) to that setpoint + ' +
      RULES.DISCHARGE_SETPOINT_SPAN_F +
      '\u00B0F (heating loop at 100%).',
    valve:
      'CHECK (hot air with the valve closed) when the Heating Valve is at 0 and the supply air is more than ' +
      RULES.HOT_AIR_MARGIN_F +
      '\u00B0F above the air source supply. CHECK when the valve is open and the supply air is ' +
      RULES.HOT_AIR_MARGIN_F +
      '\u00B0F or less above the air source supply. NOT TESTED when the airflow is under ' +
      RULES.MIN_TESTED_CFM +
      ' cfm. NOT TESTED when the air handler is not running; NO DATA when Air Source Status is missing or blank. NOT TESTED when the Heating Valve value is in volts (V): the report does not say which voltage is open.',
    range:
      'CHECK when the Min/Max of the Heating Valve output (compared as numbers) is different from the Min/Max of more than half of the other boxes with the same tag letters.',
    loops: 'FAIL when the heating loop and the cooling loop are both above 0.',
    alarms:
      'FAIL when an alarm point (other than the network read error, which has its own check) is not Normal. CHECK when the Locked column marks a point but the "Point(s) Locked" alarm is Normal or missing: the mark is not confirmed.',
    co2: 'Only for a box with a Zone CO2 point: PASS when it is a number above 0, FAIL when it is 0 or blank. A box without the point shows "-".',
  };
  // --- small readers ---------------------------------------------------------------------------------------------------
  function pointKey(name, type) {
    return name + SEP + type;
  }
  function keyOf(point) {
    return pointKey(point.name, point.type);
  }
  // The number at the start of a value text ("70.0 F" -> 70, "" -> null).
  function numberOf(text) {
    var found = /^\s*(-?\d+(?:\.\d+)?)/.exec(String(text == null ? '' : text));
    return found ? parseFloat(found[1]) : null;
  }
  function round2(value) {
    return String(Math.round(value * 100) / 100);
  }
  // The value text as the report shows it; the unit is added only when the report wrote none.
  // Units are written "70\u00B0F" and "100%" (no space); cfm and ppm keep the space. The ONE function that writes a value of a report.
  function shown(text, defaultUnit) {
    var clean = String(text == null ? '' : text).trim();
    if (clean === '') return 'blank';
    clean = clean.replace(/(\d)\s+F\b/g, '$1\u00B0F').replace(/(\d)\s+%/g, '$1%');
    if (/[A-Za-z%\u00B0]/.test(clean) || !defaultUnit) return clean;
    if (defaultUnit === 'F') return clean + '\u00B0F';
    if (defaultUnit === '%') return clean + '%';
    return clean + ' ' + defaultUnit;
  }
  function isZeroOrBlank(text) {
    var clean = String(text == null ? '' : text).trim();
    if (clean === '') return true;
    var value = numberOf(clean);
    if (value !== null) return value === 0;
    return /^(false|no|none|inactive)$/i.test(clean);
  }
  // "Room A | ZBX2-N01" and "Entry B - ZBX-1": the box tag is the last part after " - " or " | ".
  function tagOf(program) {
    var parts = String(program || '').split(/\s[-|]\s/);
    return parts[parts.length - 1].trim();
  }
  // The tag letters of a box (its family): "ZBX-40" and "ZBX-10b" -> "ZBX", "ZBX2-N03" -> "ZBX2", "FQP-2-1" -> "FQP".
  // Boxes with the same tag letters are NOT proven to run the same program: the report does not say which program a box runs.
  function familyOf(program) {
    var tag = tagOf(program);
    var found = /^([A-Za-z]+\d*)(?=-|$)/.exec(tag);
    return found ? found[1] : tag;
  }
  // The kind of box for the summary line: the letters of the family ("VAV2" -> "VAV").
  function kindOf(program) {
    var found = /^[A-Za-z]+/.exec(familyOf(program));
    return found ? found[0].toUpperCase() : 'Other';
  }
  function splitKey(key) {
    var cut = key.indexOf('|');
    return { location: key.slice(0, cut), program: key.slice(cut + 1) };
  }
  function hashText(text) {
    var hash = 2166136261;
    for (var i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    return hash.toString(36);
  }
  function usedPoint(name, type) {
    if (type === ALARM_TYPE || NETWORK_INPUT_TYPES.indexOf(type) >= 0) return true;
    var every = [POINT.airflow, POINT.airflowSetpoint, POINT.supplyAir, POINT.sourceSupply, POINT.airStatus, POINT.valve, POINT.dischargeSetpoint,
      POINT.heatLoop, POINT.coolLoop, POINT.co2, POINT.occupiedHeat].concat(POINT.effectiveHeat, POINT.effectiveCool, POINT.zoneTemp);
    for (var i = 0; i < every.length; i++) if (every[i].name === name && every[i].type === type) return true;
    return false;
  }

  // --- time of a report ------------------------------------------------------------------------------------------------
  // WebCTRL names a report "report<epoch milliseconds>.csv". The number is the time of the report; without it the
  // file modified time is used and labelled as such.
  function reportTime(fileName, lastModifiedMs) {
    var found = /(?:^|\D)(\d{13})(?:\D|$)/.exec(String(fileName || ''));
    if (found) {
      var epoch = parseInt(found[1], 10);
      if (epoch > 946684800000 && epoch < 4102444800000) return { at: epoch, atSource: 'file name' };
    }
    return { at: Number(lastModifiedMs) || 0, atSource: 'file modified time' };
  }

  // --- the time text (the page and the Excel file use this one function; local time of the computer) ------------------------
  function timeText(at, source) {
    if (!at) return 'unknown time (' + source + ')';
    var text = new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
    return text + ' (from ' + source + ')';
  }
  // "(100.00/0.00)" and "(100/0)" are the same range: "100/0". "" when the cell holds no two numbers.
  function rangeOf(text) {
    var found = /(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)/.exec(String(text == null ? '' : text));
    return found ? parseFloat(found[1]) + '/' + parseFloat(found[2]) : '';
  }

  // --- reading one file ----------------------------------------------------------------------------------------------
  // rows2d: csvParseText rows (header first). colMap: emDetectColMap(rows2d[0]).
  // Returns { error } or { buildings:[ { building, report, counts:{ boxes } } ], counts:{ rows, programs, boxes } }.
  // One report per building: a file with several buildings is split by the building of the box (report has no id, time or file name yet).
  function readReport(rows2d, colMap) {
    if (!rows2d || rows2d.length < 2) return { error: 'The file has no rows.' };
    if (!colMap || colMap.format !== 'webctrl') {
      return { error: 'This file is not a WebCTRL point list report (the header must start with Location, Control Program, Name, Value, Type).' };
    }
    var header = rows2d[0].map(function (cell) {
      return String(cell || '').trim().toLowerCase();
    });
    var lockedColumn = header.indexOf('locked');
    var rangeColumn = header.indexOf('min/max');
    var programs = {};
    var order = [];
    var rowCount = 0;
    function cellOf(row, index) {
      return String(index >= 0 && row[index] != null ? row[index] : '').trim();
    }
    rows2d.slice(1).forEach(function (row) {
      var program = cellOf(row, colMap.location);
      var name = cellOf(row, colMap.pointName);
      if (!program || !name) return;
      var key = cellOf(row, colMap.building) + '|' + program;
      if (!programs[key]) {
        programs[key] = [];
        order.push(key);
      }
      rowCount++;
      programs[key].push({
        name: name,
        type: cellOf(row, colMap.pointType),
        value: cellOf(row, colMap.pointValue),
        locked: cellOf(row, lockedColumn) !== '',
        range: rangeOf(cellOf(row, rangeColumn)),
      });
    });
    var perBuilding = {};
    var buildingOrder = [];
    var boxCount = 0;
    order.forEach(function (key) {
      var points = programs[key];
      var seen = {};
      points.forEach(function (point) {
        seen[pointKey(point.name, point.type)] = true;
      });
      if (!seen[keyOf(POINT.airflow)] || !seen[keyOf(POINT.airflowSetpoint)]) return; // not a box
      var building = rootBuilding(splitKey(key).location);
      if (!perBuilding[building]) {
        perBuilding[building] = { building: building, names: [], nameIndex: {}, boxes: {}, count: 0 };
        buildingOrder.push(building);
      }
      var target = perBuilding[building];
      var box = { s: [], v: {}, r: '', k: [] };
      points.forEach(function (point) {
        var pk = pointKey(point.name, point.type);
        if (target.nameIndex[pk] === undefined) {
          target.nameIndex[pk] = target.names.length;
          target.names.push([point.name, point.type]);
        }
        var index = target.nameIndex[pk];
        if (box.s.indexOf(index) < 0) box.s.push(index);
        if (usedPoint(point.name, point.type) && box.v[index] === undefined) box.v[index] = point.value;
        if (point.locked && box.k.indexOf(index) < 0) box.k.push(index);
        if (point.name === POINT.valve.name && point.type === POINT.valve.type && point.range && !box.r) box.r = point.range;
      });
      target.boxes[key] = box;
      target.count++;
      boxCount++;
    });
    return {
      buildings: buildingOrder
        .sort(function (a, b) {
          return perBuilding[b].count - perBuilding[a].count;
        })
        .map(function (building) {
          var target = perBuilding[building];
          return { building: building, report: { names: target.names, boxes: target.boxes, lockedKnown: lockedColumn >= 0 }, counts: { boxes: target.count } };
        }),
      counts: { rows: rowCount, programs: order.length, boxes: boxCount },
    };
  }
  function rootBuilding(location) {
    var diff = root.BasDiff || (typeof require === 'function' ? require('./bas-diff.js') : null);
    return diff.buildingOf(location);
  }
  function areaOf(location) {
    var diff = root.BasDiff || (typeof require === 'function' ? require('./bas-diff.js') : null);
    return diff.areaOf(location);
  }

  // The report as stored: id from the content (the same report twice has the same id), time, file name, who.
  function finishReport(item, fileName, lastModifiedMs, importedBy, nowMs) {
    var when = reportTime(fileName, lastModifiedMs);
    var report = item.report;
    // n = the place of the box in the file (the order of the WebCTRL tree). The database does not keep the order of the keys. Not part of the id.
    var boxes = {};
    Object.keys(report.boxes).forEach(function (key, index) {
      boxes[key] = Object.assign({}, report.boxes[key], { n: index });
    });
    return {
      id: 'vc_' + hashText(JSON.stringify([report.names, report.boxes])), // per building: a file of two buildings gives two reports
      at: when.at,
      atSource: when.atSource,
      fileName: String(fileName || ''),
      importedAt: nowMs || 0,
      importedBy: importedBy || '',
      lockedKnown: report.lockedKnown,
      names: report.names,
      boxes: boxes,
    };
  }

  // --- the store: reports of one building ---------------------------------------------------------------------------------
  function emptyStore() {
    return { version: 1, buildings: {} };
  }
  function reportsOf(store, building) {
    var entry = store && store.buildings && store.buildings[building];
    return entry && Array.isArray(entry.reports) ? entry.reports : [];
  }
  // Adds a report. The same report twice (same content) is kept once. Returns { store, added, duplicateOf }.
  function addReport(store, building, report) {
    var next = JSON.parse(JSON.stringify(store && store.buildings ? store : emptyStore()));
    var list = reportsOf(next, building);
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === report.id) return { store: next, added: false, duplicateOf: list[i] };
    }
    list = list.concat([report]).sort(function (a, b) {
      return b.at - a.at;
    });
    var kept = next.buildings[building] || {};
    kept.reports = list;
    next.buildings[building] = kept;
    return { store: next, added: true, duplicateOf: null };
  }
  function removeReport(store, building, reportId) {
    var next = JSON.parse(JSON.stringify(store && store.buildings ? store : emptyStore()));
    var list = reportsOf(next, building).filter(function (report) {
      return report.id !== reportId;
    });
    // The last report of a building goes, but its trend results and its program update date stay (the page then asks for a point list report).
    var entry = next.buildings[building];
    if (!entry) return next;
    entry.reports = list;
    if (!list.length && !entry.programUpdatedAt && !Object.keys(entry.trends || {}).length) delete next.buildings[building];
    return next;
  }

  // --- expanding a stored report for the checks ----------------------------------------------------------------------------
  function expand(report) {
    var boxes = {};
    Object.keys(report.boxes).forEach(function (key) {
      var stored = report.boxes[key];
      var parts = splitKey(key);
      var has = {};
      stored.s.forEach(function (index) {
        has[pointKey(report.names[index][0], report.names[index][1])] = true;
      });
      var values = {};
      Object.keys(stored.v).forEach(function (index) {
        values[pointKey(report.names[index][0], report.names[index][1])] = stored.v[index];
      });
      var locked = (stored.k || []).map(function (index) {
        return report.names[index][0];
      });
      boxes[key] = {
        key: key,
        location: parts.location,
        program: parts.program,
        tag: tagOf(parts.program),
        family: familyOf(parts.program),
        kind: kindOf(parts.program),
        has: has,
        values: values,
        range: stored.r || '',
        locked: locked,
        fileOrder: stored.n || 0,
      };
    });
    return boxes;
  }
  function valueOf(box, point) {
    return box.values[keyOf(point)];
  }
  // The first of several candidate points the box has.
  function firstPoint(box, points) {
    for (var i = 0; i < points.length; i++) if (box.has[keyOf(points[i])]) return points[i];
    return null;
  }
  function hasPoint(box, point) {
    return !!box.has[keyOf(point)];
  }
  function result(state, value, extra) {
    var out = { state: state, value: value };
    if (extra) Object.keys(extra).forEach(function (name) { out[name] = extra[name]; });
    return out;
  }
  // "No data: Air Flow" for a missing point; "No data: Air Flow is blank" for a blank value.
  function noData(points) {
    return result(STATE.NO_DATA, 'No data: ' + points.join(', '));
  }
  // Reads the number of a point: { missing:true } | { blank:true } | { number, text }.
  function read(box, point) {
    if (!hasPoint(box, point)) return { missing: true, label: point.name };
    var text = valueOf(box, point);
    var value = numberOf(text);
    if (value === null) return { blank: true, label: point.name + ' is blank' };
    return { number: value, text: text };
  }
  function lacking(reads) {
    var out = [];
    reads.forEach(function (one) {
      if (one.missing || one.blank) out.push(one.label);
    });
    return out;
  }

  // The air handler of a box: 'running' when Air Source Status starts with "Running" (no case), 'not running' for any
  // other text, 'unknown' when the point is missing or blank. The one owner of this reading.
  function airHandler(box) {
    if (!hasPoint(box, POINT.airStatus)) return { state: 'unknown', text: '', why: 'the box has no ' + POINT.airStatus.name + ' point' };
    var text = String(valueOf(box, POINT.airStatus) == null ? '' : valueOf(box, POINT.airStatus)).trim();
    if (!text) return { state: 'unknown', text: '', why: POINT.airStatus.name + ' is blank' };
    return { state: /^running/i.test(text) ? 'running' : 'not running', text: text, why: '' };
  }
  function notRunningText(handler) {
    return 'air handler not running (' + POINT.airStatus.name + ': ' + handler.text + ')';
  }

  // --- the checks ---------------------------------------------------------------------------------------------------------------
  function pointSetOf(box) {
    return Object.keys(box.has).sort().join('\n');
  }
  function checkPoints(box, family) {
    var siblings = family.boxes;
    if (siblings.length < 2) return noData(['no other box with the same tag letters in this report to compare with']);
    var present = {};
    siblings.forEach(function (other) {
      Object.keys(other.has).forEach(function (key) {
        present[key] = (present[key] || 0) + 1;
      });
    });
    var missing = [];
    var extra = [];
    Object.keys(present).forEach(function (key) {
      var most = present[key] / siblings.length > RULES.SIBLING_MAJORITY;
      if (most && !box.has[key]) missing.push(label(key));
      if (!most && box.has[key]) extra.push(label(key));
    });
    var mine = pointSetOf(box);
    var same = siblings.filter(function (other) {
      return pointSetOf(other) === mine;
    }).length;
    var text =
      Object.keys(box.has).length + ' points; ' + same + ' of ' + siblings.length + ' boxes with the same tag letters (' + box.family + ') have exactly this point set';
    var extraText = extra.length ? '. Extra: ' + extra.join(', ') : '';
    if (missing.length) return result(STATE.CHECK, text + '. Missing: ' + missing.join(', ') + extraText);
    return result(STATE.PASS, text + '. None missing' + extraText);
  }
  function label(key) {
    var cut = key.indexOf(SEP);
    return key.slice(0, cut) + ' (' + key.slice(cut + 1) + ')';
  }

  function checkNetwork(box, family) {
    var suspects = [];
    var handlerOff = airHandler(box).state === 'not running';
    Object.keys(box.has).forEach(function (key) {
      var type = key.slice(key.indexOf(SEP) + 1);
      if (NETWORK_INPUT_TYPES.indexOf(type) < 0) return;
      if (handlerOff && key.indexOf(AIR_SOURCE_PREFIX) === 0) return;
      var siblings = family.boxes.filter(function (other) {
        return other !== box && other.has[key];
      });
      if (!siblings.length) return;
      var nonZero = siblings.filter(function (other) {
        return !isZeroOrBlank(other.values[key]);
      }).length;
      if (nonZero / siblings.length > RULES.SIBLING_MAJORITY && isZeroOrBlank(box.values[key])) {
        suspects.push(label(key) + ' is ' + shown(box.values[key]) + ' where ' + nonZero + ' of ' + siblings.length + ' other boxes are not 0');
      }
    });
    var alarmText = hasPoint(box, POINT.networkError) ? String(valueOf(box, POINT.networkError) || '').trim() : null;
    var active = alarmText !== null && alarmText !== '' && !/^normal$/i.test(alarmText);
    var alarmPart = alarmText === null ? 'Network Point Read Error: not in this box' : 'Network Point Read Error: ' + (alarmText || 'blank');
    var inputPart = suspects.length ? 'Inputs at 0 or blank: ' + suspects.join('; ') : 'No network input at 0 or blank where most other boxes are not';
    if (active || suspects.length) return result(STATE.FAIL, alarmPart + '. ' + inputPart);
    if (alarmText === null) return result(STATE.NO_DATA, 'No data: Network Point Read Error. ' + inputPart);
    return result(STATE.PASS, alarmPart + '. ' + inputPart);
  }

  // The airflow limit for a setpoint: the larger of AIRFLOW_PERCENT % of the setpoint or AIRFLOW_MIN_CFM. The ONE place (the point list
  // check and the trend proofs both call it).
  function airflowAllowed(setpointCfm) {
    return Math.max((RULES.AIRFLOW_PERCENT / 100) * Math.abs(setpointCfm), RULES.AIRFLOW_MIN_CFM);
  }
  function checkAirflow(box) {
    var flow = read(box, POINT.airflow);
    var setpoint = read(box, POINT.airflowSetpoint);
    var handler = airHandler(box);
    if (handler.state === 'not running') {
      if (flow.number !== undefined && flow.number > RULES.FAN_OFF_AIRFLOW_CFM) {
        return result(STATE.CHECK, 'Airflow reads ' + round2(flow.number) + ' cfm with the air handler off (' + POINT.airStatus.name + ': ' + handler.text + '); look at the zero of the airflow sensor (limit ' + RULES.FAN_OFF_AIRFLOW_CFM + ' cfm)');
      }
      return result(STATE.NOT_TESTED, notRunningText(handler));
    }
    var lack = lacking([flow, setpoint]);
    if (handler.state === 'unknown') lack.push(POINT.airStatus.name);
    if (lack.length) return noData(lack);
    if (setpoint.number === 0) return result(STATE.NOT_TESTED, 'no airflow is called for (setpoint 0); Air Flow ' + shown(flow.text, 'cfm'));
    var off = Math.abs(flow.number - setpoint.number);
    var allowed = airflowAllowed(setpoint.number);
    var text =
      'Air Flow ' + shown(flow.text, 'cfm') + ', setpoint ' + shown(setpoint.text, 'cfm') + ': off by ' + round2(off) +
      ' cfm; allowed ' + round2(allowed) + ' cfm (larger of ' + RULES.AIRFLOW_PERCENT + '% of ' + round2(setpoint.number) +
      ' and ' + RULES.AIRFLOW_MIN_CFM + ')';
    if (off > allowed) return result(STATE.CHECK, text + '. This is one reading: the airflow is also off its setpoint for some minutes after the setpoint changes', { settledBy: 'airflow' });
    return result(STATE.PASS, text);
  }

  // The setpoint that the heating discharge air setpoint starts from (heating loop at 0): the occupied heating setpoint of the box. A box or a saved
  // report with no such value uses the effective heating setpoint (the same number while the zone is occupied). `name` says which one it is.
  function dischargeBase(box) {
    var occupied = read(box, POINT.occupiedHeat);
    if (occupied.number !== undefined) return Object.assign(occupied, { name: 'occupied heating setpoint' });
    var effective = firstPoint(box, POINT.effectiveHeat);
    var got = effective ? read(box, effective) : { missing: true };
    return got.number !== undefined ? Object.assign(got, { name: 'effective heating setpoint' }) : { missing: true, label: POINT.occupiedHeat.name + ' (or ' + POINT.effectiveHeat[0].name + ')', name: '' };
  }
  function checkDischarge(box) {
    var base = dischargeBase(box);
    var discharge = read(box, POINT.dischargeSetpoint);
    var lack = lacking([base, discharge]);
    if (lack.length) return noData(lack);
    var low = base.number;
    var high = base.number + RULES.DISCHARGE_SETPOINT_SPAN_F;
    var inside = discharge.number >= low && discharge.number <= high;
    var text =
      'Heating Discharge Air Setpoint ' + shown(discharge.text, 'F') + '; allowed ' + round2(low) + '\u00B0F to ' + round2(high) +
      '\u00B0F (' + base.name + ' ' + shown(base.text, 'F') + ' + ' + RULES.DISCHARGE_SETPOINT_SPAN_F + '\u00B0F)';
    return result(inside ? STATE.PASS : STATE.FAIL, text);
  }

  // The valve position as a percent. The ONE reader of the Heating Valve unit: a value in volts (V) has no known direction on this site
  // (10 V closes the valve on the boxes checked, but that is not known for every valve), so it is "unknown" (null), never open or closed.
  function valvePercent(valveRead) {
    if (!valveRead || valveRead.number === undefined) return null;
    return /\d\s*V\s*$/i.test(String(valveRead.text).trim()) ? null : valveRead.number;
  }
  var VOLTS_TEXT = 'valve signal in volts: the direction is not in the report';

  // The room temperature and the effective setpoints of a box (each: { number, text } or { missing | blank, label }).
  function roomReading(box) {
    function pick(points) {
      var found = firstPoint(box, points);
      return found ? read(box, found) : { missing: true, label: points[0].name + ' (or ' + points[1].name + ')' };
    }
    return { temp: pick(POINT.zoneTemp), heat: pick(POINT.effectiveHeat), cool: pick(POINT.effectiveCool) };
  }
  // ", room 70.5 F, effective setpoints heating 70 F, cooling 74 F" (only what the report has), for the valve text.
  function roomText(box) {
    var room = roomReading(box);
    var out = '';
    if (room.temp.number !== undefined) out += ', room ' + shown(room.temp.text, 'F');
    var sets = [];
    if (room.heat.number !== undefined) sets.push('heating ' + shown(room.heat.text, 'F'));
    if (room.cool.number !== undefined) sets.push('cooling ' + shown(room.cool.text, 'F'));
    if (sets.length) out += ', effective setpoints ' + sets.join(', ');
    return out;
  }
  function checkRoom(box) {
    var handler = airHandler(box);
    if (handler.state === 'not running') return result(STATE.NOT_TESTED, notRunningText(handler));
    var room = roomReading(box);
    var lack = lacking([room.temp, room.heat, room.cool]);
    if (handler.state === 'unknown') lack.push(POINT.airStatus.name);
    if (lack.length) return noData(lack);
    var low = room.heat.number - RULES.ROOM_MARGIN_F;
    var high = room.cool.number + RULES.ROOM_MARGIN_F;
    var text =
      'Room ' + shown(room.temp.text, 'F') + '; allowed ' + round2(low) + '\u00B0F to ' + round2(high) + '\u00B0F (effective heating setpoint ' + shown(room.heat.text, 'F') +
      ' - ' + RULES.ROOM_MARGIN_F + '\u00B0F, effective cooling setpoint ' + shown(room.cool.text, 'F') + ' + ' + RULES.ROOM_MARGIN_F + '\u00B0F)';
    return room.temp.number >= low && room.temp.number <= high ? result(STATE.PASS, text) : result(STATE.CHECK, text, { settledBy: 'room' });
  }

  // The points the valve test reads.
  function readValve(box) {
    return {
      flow: read(box, POINT.airflow),
      valve: read(box, POINT.valve),
      supply: read(box, POINT.supplyAir),
      source: read(box, POINT.sourceSupply),
    };
  }
  // "0.6 F above" / "2 F below" the air source supply.
  function riseText(above) {
    return above < 0 ? round2(-above) + '\u00B0F below' : round2(above) + '\u00B0F above';
  }
  function checkValve(box) {
    var inputs = readValve(box);
    var handler = airHandler(box);
    if (handler.state === 'not running') return result(STATE.NOT_TESTED, notRunningText(handler));
    var lack = lacking([inputs.flow, inputs.valve, inputs.supply, inputs.source]);
    if (handler.state === 'unknown') lack.push(POINT.airStatus.name);
    if (lack.length) return noData(lack);
    var text =
      'Heating Valve ' + shown(inputs.valve.text) + ', supply air ' + shown(inputs.supply.text, 'F') + ', air source supply ' +
      shown(inputs.source.text, 'F') + ', Air Flow ' + shown(inputs.flow.text, 'cfm') + roomText(box);
    if (valvePercent(inputs.valve) === null) return result(STATE.NOT_TESTED, text + ': ' + VOLTS_TEXT);
    if (inputs.flow.number < RULES.MIN_TESTED_CFM) {
      return result(STATE.NOT_TESTED, text + ': under ' + RULES.MIN_TESTED_CFM + ' cfm, too little air to judge');
    }
    var above = inputs.supply.number - inputs.source.number;
    if (inputs.valve.number > 0) {
      if (above > RULES.HOT_AIR_MARGIN_F) return result(STATE.PASS, text + ': the valve is open and the supply air is ' + riseText(above) + ' the air source supply');
      return result(STATE.CHECK, text + ': valve open, supply air only ' + riseText(above) + ' the air source supply (more than ' + RULES.HOT_AIR_MARGIN_F + '\u00B0F is expected)', { settledBy: 'heating' });
    }
    if (above > RULES.HOT_AIR_MARGIN_F) {
      return result(STATE.CHECK, text + ': hot air with the valve closed (supply air ' + round2(above) + '\u00B0F above the air source supply, limit ' + RULES.HOT_AIR_MARGIN_F + '\u00B0F). This is one reading: air is also hot for some minutes after a call for heat', { settledBy: 'noHotAir' });
    }
    return result(STATE.PASS, text + ': supply air ' + round2(above) + '\u00B0F above the air source supply, limit ' + RULES.HOT_AIR_MARGIN_F + '\u00B0F');
  }

  function rangeLabel(range) {
    return '(' + range + ')';
  }
  function checkRange(box, family) {
    if (!hasPoint(box, POINT.valve)) return noData([POINT.valve.name]);
    if (!box.range) return noData(['Min/Max of ' + POINT.valve.name]);
    var others = family.boxes.filter(function (other) {
      return other !== box && other.range;
    });
    if (!others.length) return noData(['no other box with the same tag letters has a Min/Max to compare with']);
    var different = others.filter(function (other) {
      return other.range !== box.range;
    });
    var tally = {};
    others.forEach(function (other) {
      tally[other.range] = (tally[other.range] || 0) + 1;
    });
    var common = Object.keys(tally).sort(function (a, b) {
      return tally[b] - tally[a];
    })[0];
    var text =
      'Heating Valve Min/Max ' + rangeLabel(box.range) + '; ' + tally[common] + ' of ' + others.length + ' other boxes with the same tag letters have ' + rangeLabel(common);
    if (different.length / others.length > RULES.SIBLING_MAJORITY) {
      return result(STATE.CHECK, text + '; ' + different.length + ' of ' + others.length + ' differ from this box');
    }
    return result(STATE.PASS, text);
  }

  function checkCo2(box) {
    if (!hasPoint(box, POINT.co2)) return result(STATE.NONE, '- (no Zone CO2 point in this box)');
    var one = read(box, POINT.co2);
    if (one.blank || !(one.number > 0)) {
      return result(STATE.FAIL, 'Zone CO2 is ' + shown(valueOf(box, POINT.co2)) + ' (a working sensor reads above 0)');
    }
    return result(STATE.PASS, 'Zone CO2 ' + shown(one.text, 'ppm'));
  }

  function checkLoops(box) {
    var heating = read(box, POINT.heatLoop);
    var cooling = read(box, POINT.coolLoop);
    var lack = lacking([heating, cooling]);
    if (lack.length) return noData(lack);
    var text = 'Heating loop ' + shown(heating.text, '%') + ', cooling loop ' + shown(cooling.text, '%');
    return result(heating.number > 0 && cooling.number > 0 ? STATE.FAIL : STATE.PASS, text);
  }

  function checkAlarms(box, lockedKnown) {
    var active = [];
    var alarmCount = 0;
    Object.keys(box.has).forEach(function (key) {
      var type = key.slice(key.indexOf(SEP) + 1);
      var name = key.slice(0, key.indexOf(SEP));
      if (type !== ALARM_TYPE || name === POINT.networkError.name) return;
      alarmCount++;
      var text = String(box.values[key] == null ? '' : box.values[key]).trim();
      if (!/^normal$/i.test(text)) active.push(name + ' (' + (text || 'blank') + ')');
    });
    var lockText = hasPoint(box, POINT.lockAlarm) ? String(valueOf(box, POINT.lockAlarm) || '').trim() : null;
    var marked = box.locked.join(', ');
    if (active.length) {
      return result(STATE.FAIL, 'Active alarms: ' + active.join(', ') + (marked ? '. The report also marks as locked: ' + marked : ''));
    }
    if (box.locked.length) {
      var why = lockText === null ? 'the box has no Point(s) Locked alarm point' : 'the Point(s) Locked alarm is ' + (lockText || 'blank');
      return result(STATE.CHECK, 'The report marks ' + marked + ' as locked, but ' + why + '; not confirmed, look at the box in WebCTRL');
    }
    if (!alarmCount) return noData(['alarm points']);
    return result(STATE.PASS, 'No active alarm in ' + alarmCount + ' alarm points' + (lockedKnown ? ', no point marked locked' : '; the report has no Locked column'));
  }

  // --- one report -> per box checks ---------------------------------------------------------------------------
  function evaluateReport(report) {
    var boxes = expand(report);
    var families = {};
    Object.keys(boxes).forEach(function (key) {
      var family = boxes[key].family;
      families[family] = families[family] || { boxes: [] };
      families[family].boxes.push(boxes[key]);
    });
    var out = {};
    Object.keys(boxes).forEach(function (key) {
      var box = boxes[key];
      var checks = {
        room: checkRoom(box),
        points: checkPoints(box, families[box.family]),
        network: checkNetwork(box, families[box.family]),
        airflow: checkAirflow(box),
        discharge: checkDischarge(box),
        valve: checkValve(box),
        range: checkRange(box, families[box.family]),
        loops: checkLoops(box),
        alarms: checkAlarms(box, report.lockedKnown !== false),
        co2: checkCo2(box),
      };
      var room = roomReading(box);
      out[key] = { box: box, checks: checks, setpoints: room.heat.number !== undefined && room.cool.number !== undefined ? { heat: room.heat.number, cool: room.cool.number } : null, facts: heatingFacts(box) };
    });
    return out;
  }

  // The point list values that the heating proof uses (a number, or null when the point is missing or blank).
  function heatingFacts(box) {
    function number(point) {
      var got = read(box, point);
      return got.number === undefined ? null : got.number;
    }
    var base = dischargeBase(box);
    return { base: base.number === undefined ? null : base.number, baseName: base.name, occupiedHeatInput: number(POINT.occupiedHeatInput), airSource: number(POINT.sourceSupply), hotWater: number(POINT.hotWater) };
  }

  // --- all reports of a building -> one result per box ------------------------------------------------------------------------
  function newestFirst(reports) {
    return reports.slice().sort(function (a, b) {
      return b.at - a.at || (a.id < b.id ? -1 : 1);
    });
  }
  function timeLabel(report) {
    return { id: report.id, at: report.at, atSource: report.atSource, fileName: report.fileName };
  }
  // A CHECK that rests on one reading (it names the trend proof that covers it, settledBy) is a PASS when that proof is PASS and the
  // time of the report is inside the samples of the trend: many samples count more than one reading.
  function settledByTrend(check, trend, reportAt) {
    var proof = check.settledBy && trend && trend.valid && trend.record.proofs[check.settledBy];
    if (!proof || proof.state !== STATE.PASS) return check;
    if (!(reportAt >= (trend.record.since || trend.record.first) && reportAt <= trend.record.last)) return check;
    return result(STATE.PASS, check.value + '. The trend proof "' + TREND_LABEL[check.settledBy] + '" is PASS at this time, so this reading is not a fault.');
  }
  // options: { since: epoch ms of the program update, trends: { "<box key>": saved trend record } } (the saved building entry gives both).
  function evaluate(reports, options) {
    var opts = options || {};
    var since = Number(opts.since) || 0;
    var ordered = newestFirst(reports || []);
    var perReport = ordered.map(function (report) {
      return { report: report, byBox: evaluateReport(report) };
    });
    var keys = {};
    perReport.forEach(function (one) {
      Object.keys(one.byBox).forEach(function (key) {
        keys[key] = true;
      });
    });
    var boxes = Object.keys(keys).map(function (key) {
      var latest = null;
      var history = [];
      perReport.forEach(function (one) {
        if (one.byBox[key]) {
          history.push({ report: one.report, one: one.byBox[key] });
          if (!latest) latest = history[history.length - 1];
        }
      });
      var trend = trendOf(opts.trends && opts.trends[key], since);
      var checks = {};
      CHECK_ORDER.forEach(function (name) {
        var got = settledByTrend(latest.one.checks[name], trend, latest.report.at);
        checks[name] = { state: got.state, value: got.value, rule: RULE_TEXT[name], label: CHECK_LABEL[name] };
      });
      var box = latest.one.box;
      var flagged = CHECK_ORDER.filter(function (name) {
        return trendBad(checks[name].state);
      });
      var trendFlagged = trend && trend.valid
        ? TREND_ORDER.filter(function (proof) {
            return trend.record.proofs[proof] && trendBad(trend.record.proofs[proof].state);
          })
        : [];
      // A pass needs every point list check to pass AND the trend to prove airflow, heating, no hot air, room and damper: one snapshot proves none of them.
      var complete =
        CHECK_ORDER.every(function (name) {
          return checks[name].state === STATE.PASS || checks[name].state === STATE.NONE;
        }) &&
        !!trend &&
        trend.valid &&
        TREND_REQUIRED.every(function (proof) {
          return trend.record.proofs[proof] && trend.record.proofs[proof].state === STATE.PASS;
        });
      return {
        key: key,
        location: box.location,
        area: areaOf(box.location),
        program: box.program,
        tag: box.tag,
        family: box.family,
        kind: box.kind,
        fileOrder: box.fileOrder,
        checks: checks,
        flagged: flagged,
        trendFlagged: trendFlagged,
        flaggedLabels: flagged.map(function (name) { return CHECK_LABEL[name]; }).concat(trendFlagged.map(function (proof) { return 'Trend: ' + TREND_LABEL[proof]; })),
        trend: trend,
        setpoints: latest.one.setpoints,
        facts: latest.one.facts,
        result: flagged.length || trendFlagged.length ? 'attention' : complete ? 'pass' : 'partial',
        latest: timeLabel(latest.report),
        reportCount: history.length,
      };
    });
    // The ONE order of the list: areas in natural order; inside an area needs attention first, then not fully tested, then pass; then the tag in natural order.
    var rank = { attention: 0, partial: 1, pass: 2 };
    boxes.sort(function (a, b) {
      return naturalCompare(areaLabel(a), areaLabel(b)) || rank[a.result] - rank[b.result] || naturalCompare(a.tag, b.tag) || naturalCompare(a.program, b.program);
    });
    return { boxes: boxes, counts: counts(boxes), reports: ordered.map(timeLabel), since: since };
  }
  // The area a box is listed under.
  function areaLabel(box) {
    return box.area || 'Building level';
  }
  // "Wing A: 24 boxes, 4 need attention" (the boxes of ONE area as shown).
  function groupLine(area, boxes) {
    var attention = boxes.filter(function (box) {
      return box.result === 'attention';
    }).length;
    return area + ': ' + boxes.length + (boxes.length === 1 ? ' box' : ' boxes') + ', ' + attention + ' need attention';
  }
  // Every box of the saved reports with its building, to match a trend path (the boxes of every building of the project).
  function trendTargets(store) {
    var out = [];
    Object.keys((store && store.buildings) || {}).forEach(function (building) {
      var list = reportsOf(store, building);
      var seen = {};
      newestFirst(list).forEach(function (report) {
        Object.keys(report.boxes).forEach(function (key) {
          if (seen[key]) return;
          seen[key] = true;
          var parts = splitKey(key);
          out.push({ building: building, key: key, location: parts.location, program: parts.program });
        });
      });
    });
    return out;
  }
  function naturalCompare(a, b) {
    var left = String(a).match(/\d+|\D+/g) || [];
    var right = String(b).match(/\d+|\D+/g) || [];
    for (var i = 0; i < Math.min(left.length, right.length); i++) {
      if (left[i] === right[i]) continue;
      var both = /^\d+$/.test(left[i]) && /^\d+$/.test(right[i]);
      if (both) return parseInt(left[i], 10) - parseInt(right[i], 10);
      return left[i] < right[i] ? -1 : 1;
    }
    return left.length - right.length;
  }
  function counts(boxes) {
    var out = { total: boxes.length, pass: 0, attention: 0, partial: 0, kinds: {} };
    boxes.forEach(function (box) {
      out[box.result === 'pass' ? 'pass' : box.result === 'attention' ? 'attention' : 'partial']++;
      out.kinds[box.kind] = (out.kinds[box.kind] || 0) + 1;
    });
    return out;
  }
  // "5 boxes (4 ZBX, 1 FQP): 0 pass, 1 need attention, 4 not fully tested"
  function summaryLine(count) {
    var kinds = Object.keys(count.kinds)
      .sort(function (a, b) {
        return count.kinds[b] - count.kinds[a];
      })
      .map(function (kind) {
        return count.kinds[kind] + ' ' + kind;
      });
    return (
      count.total + (count.total === 1 ? ' box' : ' boxes') + (kinds.length > 1 ? ' (' + kinds.join(', ') + ')' : '') +
      ': ' + count.pass + ' pass, ' + count.attention + ' need attention, ' + count.partial + ' not fully tested'
    );
  }

  // --- trend evidence: what a trend export (a WebCTRL graph exported as a zip) proves about a box -----------------------------------
  // One snapshot never proves that a box works; a trend can. Pure: the page reads the zip (btReadTrendZip, the one zip reader) and gives the
  // series here. A series is { name, t:[epoch ms], y:[number] }. Every series is held until its next sample (a change-of-value file
  // writes a row only when the value changes). Times are the local clock time of the computer, as btParseTimestamp reads them.
  var TREND_ORDER = ['airflow', 'heating', 'noHotAir', 'room', 'damper', 'sensorZero', 'co2'];
  var TREND_LABEL = {
    airflow: 'Airflow control',
    heating: 'Heating',
    noHotAir: 'No hot air without a call',
    room: 'Room in setpoints',
    damper: 'Damper',
    sensorZero: 'Airflow sensor zero',
    co2: 'CO2',
  };
  var TREND_RULE_VERSION = 2; // a saved result of an older proof rule is not shown: the zip is imported again (2 = heating judged by the median at 100%)
  var TREND_REQUIRED = ['airflow', 'heating', 'noHotAir', 'room', 'damper']; // a box passes only when these proofs are PASS
  // The point name of each role in the graph (the last part of the path; the first name that exists is used).
  var TREND_ROLES = {
    occupied: ['Scheduled Occupied'],
    supply: ['Supply Temperature'],
    zoneTemp: ['Zone Temp'],
    heatLoop: ['Heating Control Loop'],
    dischargeSet: ['Discharge Air Heating Setpoint'], // not needed for a proof: names the cause when it is there
    damper: ['Damper Position'],
    flowSet: ['Zone Airflow Set Point', 'Flow Set Point'],
    flow: ['Flow Input', 'Airflow Input', 'Zone Airflow'],
    co2: ['Zone CO2'],
  };
  var TREND_NEEDS = {
    airflow: ['flow', 'flowSet'],
    heating: ['heatLoop', 'flowSet', 'flow', 'supply'],
    noHotAir: ['heatLoop', 'flowSet', 'flow', 'supply'],
    room: ['occupied', 'zoneTemp'],
    damper: ['flowSet', 'damper', 'flow'],
    sensorZero: ['flowSet', 'damper', 'flow'],
    co2: ['co2'],
  };
  // The names of the trend points that a proof reads (TREND_NEEDS, then the names of each role): the proof of a box knows its points, no name is guessed.
  function proofPointNames(proof) {
    var names = [];
    (TREND_NEEDS[proof] || []).forEach(function (role) {
      TREND_ROLES[role].forEach(function (name) {
        if (names.indexOf(name) < 0) names.push(name);
      });
    });
    return names;
  }
  // The point names of the roles that the required proofs need and that this list of graph point names does not hold, as the names the
  // check looks for ("Zone Airflow Set Point or Flow Set Point"). The checklist of the Equipment Matrix names them for a box.
  function missingTrendRoles(pointNames) {
    var have = {};
    (pointNames || []).forEach(function (name) {
      have[String(name || '').trim().toLowerCase()] = true;
    });
    var needed = {};
    TREND_REQUIRED.forEach(function (proof) {
      TREND_NEEDS[proof].forEach(function (role) {
        needed[role] = true;
      });
    });
    return Object.keys(TREND_ROLES)
      .filter(function (role) {
        return needed[role] && !TREND_ROLES[role].some(function (alias) {
          return have[alias.toLowerCase()];
        });
      })
      .map(function (role) {
        return TREND_ROLES[role].join(' or ');
      });
  }
  var TREND_RULE_TEXT = {
    airflow:
      'While the airflow setpoint is above 0 and has not changed for ' + RULES.AIRFLOW_STABLE_MIN + ' minutes (and not in the first ' + RULES.AIRFLOW_SETTLE_MIN +
      ' minutes after it went from 0 to above 0), PASS when at least ' + Math.round(RULES.AIRFLOW_SHARE * 100) + '% of the airflow samples are inside the airflow limits (the larger of ' +
      RULES.AIRFLOW_PERCENT + '% of the setpoint or ' + RULES.AIRFLOW_MIN_CFM + ' cfm); else FAIL. NOT SEEN when no sample qualifies.',
    heating:
      'A box is judged only while it moves air: the airflow setpoint is above 0 and the airflow is above ' + RULES.MIN_TESTED_CFM + ' cfm. (1) The heating loop stays at 100% for more than ' + RULES.HEAT_SETTLE_MIN +
      ' minutes: the median of the supply air samples from minute ' + RULES.HEAT_SETTLE_MIN + ' on must reach the heating discharge air setpoint of a loop at 100% (occupied heating setpoint of the point list, else its effective heating setpoint, + ' + RULES.DISCHARGE_SETPOINT_SPAN_F +
      '\u00B0F) less ' + RULES.HEAT_DISCHARGE_MARGIN_F + '\u00B0F: PASS at or above, else CHECK. One high sample does not pass the box. CHECK also when the program asked for less than that limit. A box with no such setpoint uses ' + RULES.HEAT_WARM_F +
      '\u00B0F. (2) No such period: a call for heat is a period of at least ' + RULES.PERIOD_MIN + ' minutes with the heating loop above 0. PASS when the supply air goes above ' + RULES.HEAT_WARM_F +
      '\u00B0F in the call (a fixed limit: a trend export has no air handler supply temperature). CHECK when it does not and the loop was at 100% for at least ' + RULES.PERIOD_MIN +
      ' minutes: look at the heating valve, the hot water and the supply air. NOT SEEN when there is no such call.',
    noHotAir:
      'A box is judged only while it moves air: the airflow setpoint is above 0 and the airflow is above ' + RULES.MIN_TESTED_CFM + ' cfm. A period of at least ' + RULES.PERIOD_MIN +
      ' minutes with the heating loop at 0 while the box moves air. Heat that is left after a call is normal, so the supply air is judged from ' + RULES.NO_CALL_SETTLE_MIN +
      ' minutes after the start of the period: FAIL when a supply air sample from then on is above ' + RULES.NO_CALL_HOT_F + '\u00B0F (a fixed limit: a trend export has no air handler supply temperature). NOT SEEN when no period has a supply air sample after that time.',
    room:
      'While the room is scheduled occupied (after the first ' + RULES.OCCUPIED_SETTLE_H + ' hours of occupancy), the room temperature is inside the effective heating setpoint - ' + RULES.ROOM_MARGIN_F +
      '\u00B0F to the effective cooling setpoint + ' + RULES.ROOM_MARGIN_F + '\u00B0F. PASS at ' + Math.round(RULES.ROOM_SHARE * 100) + '% of the samples or more, else CHECK. The setpoints come from the newest point list report of the box.',
    damper:
      'FAIL when the airflow setpoint is above 0 for at least ' + RULES.PERIOD_MIN + ' minutes with the damper at 0% and the airflow outside the airflow limits (too low: the damper is at 0% while airflow is called for; too high: airflow above setpoint with the damper at 0%). PASS when the setpoint was above 0 for at least ' +
      RULES.PERIOD_MIN + ' minutes and this did not happen.',
    sensorZero:
      'A period of at least ' + RULES.PERIOD_MIN + ' minutes with the damper at 0% and the airflow setpoint at 0: CHECK when the median airflow is above ' + RULES.FAN_OFF_AIRFLOW_CFM +
      ' cfm (look at the airflow sensor zero and at the damper: the trend cannot tell a sensor zero error from a damper that leaks). NOT SEEN when there is no such period.',
    co2:
      'PASS when Zone CO2 is above 0 ppm and went to ' + RULES.CO2_RESET_PPM + ' ppm or more; NOT SEEN (reset not seen) when it stayed under ' + RULES.CO2_RESET_PPM + ' ppm; FAIL when it never read above 0.',
  };

  function trendClock(at) {
    return new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
  function trendEntry(state, value, from, to, samples) {
    return { state: state, value: value, from: from == null ? null : from, to: to == null ? null : to, samples: samples || 0, when: '' };
  }
  function trendNotSeen(text) {
    return trendEntry(STATE.NOT_SEEN, 'Not seen: ' + text, null, null, 0);
  }
  function numText(value) {
    return String(Math.round(value * 10) / 10);
  }
  function median(values) {
    var sorted = values.slice().sort(function (a, b) {
      return a - b;
    });
    var mid = sorted.length >> 1;
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  // The series by role: the first alias of each role that has samples. Also, per series, the time of the last change of the value
  // (changeAt) and of the last rise from 0 to above 0 (riseAt), by sample index.
  function trendRoles(seriesList) {
    var byName = {};
    (seriesList || []).forEach(function (one) {
      if (one && one.t && one.t.length) byName[String(one.name || '').trim().toLowerCase()] = one;
    });
    var data = {};
    Object.keys(TREND_ROLES).forEach(function (role) {
      for (var i = 0; i < TREND_ROLES[role].length; i++) {
        var found = byName[TREND_ROLES[role][i].toLowerCase()];
        if (!found) continue;
        var made = { name: found.name, t: found.t, y: found.y, changeAt: [], riseAt: [] };
        for (var k = 0; k < found.t.length; k++) {
          var changed = k === 0 || found.y[k] !== found.y[k - 1];
          made.changeAt.push(changed ? found.t[k] : made.changeAt[k - 1]);
          var rose = k > 0 && !(found.y[k - 1] > 0) && found.y[k] > 0;
          made.riseAt.push(rose ? found.t[k] : k === 0 ? -Infinity : made.riseAt[k - 1]);
        }
        data[role] = made;
        break;
      }
    });
    return data;
  }

  // Rows at every time stamp of the roles inside [from, to): the held value (NaN before the first sample), the held index and whether
  // the time stamp belongs to that role's own samples.
  function trendRows(data, roles, from, to) {
    var times = [];
    roles.forEach(function (role) {
      data[role].t.forEach(function (time) {
        if (time >= from && time < to) times.push(time);
      });
    });
    // The window starts with a row at `from`, where a value from before it is held (the state at the moment of the update).
    if (isFinite(from)) {
      var heldBefore = roles.some(function (role) {
        return data[role].t[0] < from;
      });
      if (heldBefore) times.push(from);
    }
    times.sort(function (a, b) {
      return a - b;
    });
    var pointer = {};
    roles.forEach(function (role) {
      pointer[role] = 0;
    });
    var rows = [];
    times.forEach(function (time, n) {
      if (n && times[n - 1] === time) return;
      var row = { t: time, v: {}, i: {}, own: {} };
      roles.forEach(function (role) {
        var series = data[role];
        while (pointer[role] < series.t.length && series.t[pointer[role]] <= time) pointer[role]++;
        var held = pointer[role] - 1;
        row.i[role] = held;
        row.v[role] = held >= 0 ? series.y[held] : NaN;
        row.own[role] = held >= 0 && series.t[held] === time;
      });
      rows.push(row);
    });
    return rows;
  }

  // Periods in which test(row) gives the same truthy label all through (at least PERIOD_MIN minutes): { a, b, from, to, label }.
  // A period ends at the first row where the label is different; the last one ends at endTime.
  function trendPeriods(rows, test, endTime) {
    var out = [];
    var open = null;
    rows.forEach(function (row, n) {
      var label = test(row);
      if (open && label !== open.label) {
        open.to = row.t;
        open.b = n - 1;
        out.push(open);
        open = null;
      }
      if (label && !open) open = { a: n, b: n, from: row.t, to: endTime, label: label };
    });
    if (open) {
      open.b = rows.length - 1;
      out.push(open);
    }
    return out.filter(function (period) {
      return period.to - period.from >= RULES.PERIOD_MIN * 60000;
    });
  }
  function minutes(period) {
    return Math.round((period.to - period.from) / 60000);
  }
  function endOf(rows, to) {
    return isFinite(to) ? to : rows.length ? rows[rows.length - 1].t : 0;
  }
  function periodText(count, what) {
    return count + (count === 1 ? ' period' : ' periods') + ' of ' + RULES.PERIOD_MIN + ' minutes or more' + (what ? ' ' + what : '');
  }

  // The ONE reading of "the box moves air": the airflow setpoint is above 0 AND the airflow is above MIN_TESTED_CFM. With the fan off the
  // Flow Input can still read a sensor zero (84 and 238 cfm were seen), so an airflow above 25 cfm alone does not mean air.
  function movesAir(row) {
    return row.v.flowSet > 0 && row.v.flow > RULES.MIN_TESTED_CFM;
  }
  // The number of samples of ONE point (role) inside rows a..b (rows from n >= first). The count of the point that is judged.
  function ownCount(rows, role, a, b, first) {
    var count = 0;
    for (var n = Math.max(a, first || 0); n <= b; n++) if (rows[n].own[role]) count++;
    return count;
  }
  function degrees(value) {
    return value.toFixed(1) + '\u00B0F';
  }

  function proofAirflow(data, from, to) {
    var rows = trendRows(data, ['flow', 'flowSet'], from, to);
    var set = data.flowSet;
    var total = 0;
    var inside = 0;
    var worst = null;
    var first = null;
    var last = null;
    rows.forEach(function (row) {
      if (!row.own.flow || !isFinite(row.v.flow) || !(row.v.flowSet > 0)) return;
      var index = row.i.flowSet;
      if (row.t - set.changeAt[index] < RULES.AIRFLOW_STABLE_MIN * 60000) return;
      if (row.t - set.riseAt[index] < RULES.AIRFLOW_SETTLE_MIN * 60000) return;
      total++;
      if (first === null) first = row.t;
      last = row.t;
      var off = Math.abs(row.v.flow - row.v.flowSet);
      if (off <= airflowAllowed(row.v.flowSet)) inside++;
      else if (!worst || off > worst.off) worst = { off: off, flow: row.v.flow, set: row.v.flowSet, t: row.t };
    });
    if (!total) return trendNotSeen('no time with an airflow setpoint above 0 that held for ' + RULES.AIRFLOW_STABLE_MIN + ' minutes');
    var share = inside / total;
    var text = Math.round(share * 100) + '% of ' + total + ' samples inside the airflow limits (' + Math.round(RULES.AIRFLOW_SHARE * 100) + '% needed)';
    if (share >= RULES.AIRFLOW_SHARE) return trendEntry(STATE.PASS, text, first, last, total);
    return trendEntry(STATE.FAIL, text + '; worst ' + Math.round(worst.flow) + ' cfm against setpoint ' + Math.round(worst.set) + ' cfm at ' + trendClock(worst.t), first, last, total);
  }

  // The discharge air setpoint of a box with the heating loop at 100%: base (occupied heating setpoint) + DISCHARGE_SETPOINT_SPAN_F. The setpoint moves with
  // the loop, so its value at the time of a point list report is not the one of 100%. Returns { limit, limitText, lowText }: limit = the supply air
  // that must be reached; lowText = what the program asked for in the windows [{ from, to }] when that is under the limit (from the trend of the
  // setpoint, else from its network input), else ''.
  function heatingAim(data, windows, facts) {
    var known = facts || {};
    if (!(known.base > 0)) {
      return { limit: RULES.HEAT_WARM_F, fixed: true, lowText: '', limitText: 'The point list has no heating setpoint for this box: the fixed limit of ' + RULES.HEAT_WARM_F + '\u00B0F is used.' };
    }
    var aim = known.base + RULES.DISCHARGE_SETPOINT_SPAN_F;
    var limit = aim - RULES.HEAT_DISCHARGE_MARGIN_F;
    var trend = data.dischargeSet;
    var asks = [];
    windows.forEach(function (window) {
      if (trend) {
        trend.t.forEach(function (time, k) {
          if (time >= window.from && time < window.to && isFinite(trend.y[k])) asks.push(trend.y[k]);
        });
      }
    });
    var hasInput = typeof known.occupiedHeatInput === 'number';
    var asked = asks.length ? median(asks) : hasInput ? known.occupiedHeatInput + RULES.DISCHARGE_SETPOINT_SPAN_F : null;
    return {
      limit: limit,
      fixed: false,
      limitText: 'Limit ' + numText(limit) + '\u00B0F: the heating discharge air setpoint at 100% is ' + numText(aim) + '\u00B0F (' + known.baseName + ' ' + numText(known.base) + '\u00B0F + ' + RULES.DISCHARGE_SETPOINT_SPAN_F +
        '\u00B0F), less ' + RULES.HEAT_DISCHARGE_MARGIN_F + '\u00B0F.',
      // With no trend of the discharge setpoint the site does not know what the program asked for in the trend time: it knows the point list.
      lowText:
        asked === null || asked >= limit
          ? ''
          : asks.length
            ? 'The program asked for only ' + numText(asked) + '\u00B0F (trend of the discharge air heating setpoint)' +
              (hasInput ? ': the network input Occupied Heat Setpoint reads ' + numText(known.occupiedHeatInput) : '') + '.'
            : 'The point list shows the network input Occupied Heat Setpoint at ' + numText(known.occupiedHeatInput) + ': with it the program asks for only ' + numText(asked) + '\u00B0F at a heating loop of 100%.',
    };
  }

  // The heating loop at 100% (periods of at least PERIOD_MIN minutes while the box moves air): the MEDIAN of the supply air samples from HEAT_SETTLE_MIN
  // minutes after the start of each period must reach the limit of heatingAim. Below it is CHECK, not FAIL: the program calls for heat, the box does
  // not get enough. Returns null when no period has a supply air sample after that time (proofHeating then judges the call for heat).
  function heatingAtFull(data, rows, full, facts) {
    var known = facts || {};
    var supplies = [];
    var firstAt = null;
    var lastAt = null;
    var windows = full.map(function (period) {
      return { a: period.a, b: period.b, from: period.from + RULES.HEAT_SETTLE_MIN * 60000, to: period.to };
    });
    windows.forEach(function (window) {
      for (var n = window.a; n <= window.b; n++) {
        if (!rows[n].own.supply || !isFinite(rows[n].v.supply) || rows[n].t < window.from) continue;
        supplies.push(rows[n].v.supply);
        if (firstAt === null || rows[n].t < firstAt) firstAt = rows[n].t;
        if (lastAt === null || rows[n].t > lastAt) lastAt = rows[n].t;
      }
    });
    if (!supplies.length) return null;
    var aim = heatingAim(data, windows, known);
    var mid = median(supplies);
    var text =
      'Heating loop at 100% for more than ' + RULES.HEAT_SETTLE_MIN + ' minutes: supply air median ' + degrees(mid) + ', highest ' + degrees(Math.max.apply(null, supplies)) + ' (' + supplies.length + (supplies.length === 1 ? ' sample' : ' samples') + '). ' +
      aim.limitText + (aim.lowText ? ' ' + aim.lowText : '');
    var supply = [];
    if (typeof known.airSource === 'number') supply.push('air from the air handler ' + degrees(known.airSource));
    if (typeof known.hotWater === 'number') supply.push('hot water ' + numText(known.hotWater) + '\u00B0F');
    if (supply.length) text += ' Point list: ' + supply.join(', ') + '.';
    // the fixed limit is "above it", as in a call for heat; the limit from the setpoint is reached at or above it
    var reached = !aim.lowText && (aim.fixed ? mid > aim.limit : mid >= aim.limit);
    return trendEntry(reached ? STATE.PASS : STATE.CHECK, text, firstAt, lastAt, supplies.length);
  }

  // A call for heat = the heating loop above 0 while the box moves air. Only an absolute limit proves reheat: at the start of the day the air
  // of the air handler itself warms by more than 10 F, so a rise of the supply air alone does not prove that the reheat works.
  function proofHeating(data, from, to, options) {
    var rows = trendRows(data, ['heatLoop', 'flowSet', 'flow', 'supply'], from, to);
    var endTime = endOf(rows, to);
    function periodsAbove(limit) {
      return trendPeriods(
        rows,
        function (row) {
          return row.v.heatLoop >= limit && row.v.heatLoop > 0 && movesAir(row) ? 'on' : '';
        },
        endTime,
      );
    }
    var full = periodsAbove(100);
    var atFull = heatingAtFull(data, rows, full, options && options.facts);
    if (atFull && atFull.state !== STATE.PASS) return atFull;
    var warm = null;
    var cold = null;
    periodsAbove(0).forEach(function (call) {
      var highest = null;
      for (var n = call.a; n <= call.b; n++) {
        if (rows[n].own.supply && isFinite(rows[n].v.supply) && (!highest || rows[n].v.supply > highest.supply)) highest = { supply: rows[n].v.supply, t: rows[n].t };
      }
      if (!highest) return;
      var longest = full
        .filter(function (period) {
          return period.a >= call.a && period.b <= call.b;
        })
        .sort(function (x, y) {
          return y.to - y.from - (x.to - x.from);
        })[0];
      if (highest.supply > RULES.HEAT_WARM_F) warm = warm || { call: call, highest: highest };
      else if (longest) cold = cold || { call: call, highest: highest, longest: longest };
    });
    if (atFull && !cold) return atFull; // a good long period does not hide a cold call on another day
    var pick = cold || warm;
    if (!pick) return trendNotSeen('no call for heat with supply air above ' + RULES.HEAT_WARM_F + '\u00B0F, and none with the heating loop at 100% for ' + RULES.PERIOD_MIN + ' minutes, while the box moves air (airflow setpoint above 0, airflow above ' + RULES.MIN_TESTED_CFM + ' cfm)');
    var samples = ownCount(rows, 'supply', pick.call.a, pick.call.b);
    var text = cold
      ? 'Call for heat, heating loop 100% for ' + minutes(cold.longest) + ' minutes from ' + trendClock(cold.longest.from) + ': supply air did not go above ' + RULES.HEAT_WARM_F + '\u00B0F (highest ' + degrees(cold.highest.supply) + ' at ' + trendClock(cold.highest.t) + ')'
      : 'Supply air reached ' + degrees(warm.highest.supply) + ' at ' + trendClock(warm.highest.t) + ' in a call for heat';
    var lowText = cold ? heatingAim(data, [cold.longest], options && options.facts).lowText : '';
    return trendEntry(cold ? STATE.CHECK : STATE.PASS, text + (lowText ? '. ' + lowText : ''), pick.call.from, pick.call.to, samples);
  }

  function proofNoHotAir(data, from, to) {
    var rows = trendRows(data, ['heatLoop', 'flowSet', 'flow', 'supply'], from, to);
    var periods = trendPeriods(
      rows,
      function (row) {
        return row.v.heatLoop <= 0 && movesAir(row) ? 'on' : '';
      },
      endOf(rows, to),
    );
    // Supply air is judged only from NO_CALL_SETTLE_MIN minutes after the start of the period (heat left after a call is normal) and only
    // on its own samples. A period with no supply sample after that time is not judged.
    var judged = 0;
    var hot = null;
    var count = 0;
    var firstJudged = null;
    var lastJudged = null;
    periods.forEach(function (period) {
      var judgedFrom = period.from + RULES.NO_CALL_SETTLE_MIN * 60000;
      var inPeriod = 0;
      for (var n = period.a; n <= period.b; n++) {
        if (!rows[n].own.supply || rows[n].t < judgedFrom) continue;
        inPeriod++;
        if (firstJudged === null || rows[n].t < firstJudged) firstJudged = rows[n].t;
        if (lastJudged === null || rows[n].t > lastJudged) lastJudged = rows[n].t;
        var supply = rows[n].v.supply;
        if (!(supply > RULES.NO_CALL_HOT_F)) continue;
        if (!hot) hot = { first: rows[n].t, max: supply, last: rows[n].t };
        hot.max = Math.max(hot.max, supply);
        hot.last = rows[n].t;
      }
      if (inPeriod) judged++;
      count += inPeriod;
    });
    if (!judged) return trendNotSeen('no period of ' + RULES.PERIOD_MIN + ' minutes with the heating loop at 0 while the box moves air (airflow setpoint above 0, airflow above ' + RULES.MIN_TESTED_CFM + ' cfm) that has a supply air sample ' + RULES.NO_CALL_SETTLE_MIN + ' minutes after its start');
    if (hot) {
      return trendEntry(
        STATE.FAIL,
        'Hot air without a call for heat: supply air above ' + RULES.NO_CALL_HOT_F + '\u00B0F from ' + trendClock(hot.first) + ', highest ' + numText(hot.max) + '\u00B0F (heating loop at 0, airflow above ' + RULES.MIN_TESTED_CFM + ' cfm, judged from ' + RULES.NO_CALL_SETTLE_MIN + ' minutes after the start of the period)',
        hot.first,
        hot.last,
        count,
      );
    }
    return trendEntry(STATE.PASS, 'Supply air stayed at or under ' + RULES.NO_CALL_HOT_F + '\u00B0F in ' + periodText(judged, 'with the heating loop at 0 (judged from ' + RULES.NO_CALL_SETTLE_MIN + ' minutes after the start)'), firstJudged, lastJudged, count);
  }

  function proofRoom(data, from, to, options) {
    var sets = options && options.setpoints;
    if (!sets || !isFinite(sets.heat) || !isFinite(sets.cool)) {
      return trendEntry(STATE.NO_DATA, 'No data: effective heating and cooling setpoints (import a point list report of this box)', null, null, 0);
    }
    var rows = trendRows(data, ['occupied', 'zoneTemp'], from, to);
    var occupied = data.occupied;
    var low = sets.heat - RULES.ROOM_MARGIN_F;
    var high = sets.cool + RULES.ROOM_MARGIN_F;
    var total = 0;
    var inside = 0;
    var first = null;
    var last = null;
    rows.forEach(function (row) {
      if (!row.own.zoneTemp || !isFinite(row.v.zoneTemp) || !(row.v.occupied >= 1)) return;
      if (row.t - occupied.changeAt[row.i.occupied] < RULES.OCCUPIED_SETTLE_H * 3600000) return;
      total++;
      if (first === null) first = row.t;
      last = row.t;
      if (row.v.zoneTemp >= low && row.v.zoneTemp <= high) inside++;
    });
    if (!total) return trendNotSeen('no room sample later than ' + RULES.OCCUPIED_SETTLE_H + ' hours after the start of occupancy');
    var text = Math.round((inside / total) * 100) + '% of ' + total + ' occupied samples from ' + numText(low) + '\u00B0F to ' + numText(high) + '\u00B0F (setpoints ' + numText(sets.heat) + '\u00B0F and ' + numText(sets.cool) + '\u00B0F)';
    return trendEntry(inside / total >= RULES.ROOM_SHARE ? STATE.PASS : STATE.CHECK, text, first, last, total);
  }

  function proofDamper(data, from, to) {
    var rows = trendRows(data, ['flowSet', 'damper', 'flow'], from, to);
    var endTime = endOf(rows, to);
    var faults = trendPeriods(
      rows,
      function (row) {
        if (!(row.v.flowSet > 0) || !(row.v.damper <= 0) || !isFinite(row.v.flow)) return '';
        if (Math.abs(row.v.flow - row.v.flowSet) <= airflowAllowed(row.v.flowSet)) return '';
        return row.v.flow < row.v.flowSet ? 'low' : 'high';
      },
      endTime,
    );
    if (faults.length) {
      var one = faults[0];
      var flows = [];
      for (var n = one.a; n <= one.b; n++) flows.push(rows[n].v.flow);
      var text =
        (one.label === 'low' ? 'Damper at 0% while airflow is called for' : 'Airflow above setpoint with the damper at 0%') + ' from ' + trendClock(one.from) + ' to ' + trendClock(one.to) +
        ' (' + minutes(one) + ' minutes): airflow ' + Math.round(Math.min.apply(null, flows)) + ' to ' + Math.round(Math.max.apply(null, flows)) + ' cfm, setpoint ' + Math.round(rows[one.a].v.flowSet) + ' cfm';
      return trendEntry(STATE.FAIL, text, one.from, one.to, ownCount(rows, 'flow', one.a, one.b));
    }
    var called = trendPeriods(
      rows,
      function (row) {
        return row.v.flowSet > 0 ? 'on' : '';
      },
      endTime,
    );
    if (!called.length) return trendNotSeen('no period of ' + RULES.PERIOD_MIN + ' minutes with an airflow setpoint above 0');
    return trendEntry(
      STATE.PASS,
      'Airflow was called for in ' + periodText(called.length, '') + '; the damper was never at 0% with the airflow outside its limits',
      called[0].from,
      called[called.length - 1].to,
      called.reduce(function (sum, period) {
        return sum + ownCount(rows, 'flow', period.a, period.b);
      }, 0),
    );
  }

  function proofSensorZero(data, from, to) {
    var rows = trendRows(data, ['flowSet', 'damper', 'flow'], from, to);
    var periods = trendPeriods(
      rows,
      function (row) {
        return row.v.flowSet <= 0 && row.v.damper <= 0 && isFinite(row.v.flow) ? 'on' : '';
      },
      endOf(rows, to),
    );
    if (!periods.length) return trendNotSeen('no period of ' + RULES.PERIOD_MIN + ' minutes with the damper at 0% and the airflow setpoint at 0');
    var bad = null;
    var count = 0;
    periods.forEach(function (period) {
      var flows = [];
      for (var n = period.a; n <= period.b; n++) if (rows[n].own.flow) flows.push(rows[n].v.flow);
      count += flows.length; // the airflow samples of the period (the judged point)
      if (!flows.length) flows.push(rows[period.a].v.flow); // the held value, when the period has no airflow sample of its own
      var mid = median(flows);
      if (mid > RULES.FAN_OFF_AIRFLOW_CFM && (!bad || period.to - period.from > bad.period.to - bad.period.from)) {
        bad = { period: period, mid: mid, min: Math.min.apply(null, flows), max: Math.max.apply(null, flows) };
      }
    });
    if (bad) {
      return trendEntry(
        STATE.CHECK,
        'Look at the airflow sensor zero and at the damper: airflow ' + Math.round(bad.min) + ' to ' + Math.round(bad.max) + ' cfm (median ' + Math.round(bad.mid) + ' cfm) from ' + trendClock(bad.period.from) + ' to ' + trendClock(bad.period.to) +
          ' with the damper at 0% and the airflow setpoint at 0',
        bad.period.from,
        bad.period.to,
        count,
      );
    }
    return trendEntry(
      STATE.PASS,
      'Median airflow ' + RULES.FAN_OFF_AIRFLOW_CFM + ' cfm or less in ' + periodText(periods.length, 'with the damper at 0% and the airflow setpoint at 0'),
      periods[0].from,
      periods[periods.length - 1].to,
      count,
    );
  }

  function proofCo2(data, from, to) {
    var rows = trendRows(data, ['co2'], from, to).filter(function (row) {
      return row.own.co2 && isFinite(row.v.co2);
    });
    if (!rows.length) return trendNotSeen('no Zone CO2 sample');
    var max = Math.max.apply(
      null,
      rows.map(function (row) {
        return row.v.co2;
      }),
    );
    var first = rows[0].t;
    var last = rows[rows.length - 1].t;
    if (!(max > 0)) return trendEntry(STATE.FAIL, 'Zone CO2 never read above 0 ppm (a working sensor reads above 0)', first, last, rows.length);
    if (max < RULES.CO2_RESET_PPM) return trendEntry(STATE.NOT_SEEN, 'Reset not seen (highest ' + Math.round(max) + ' ppm, under ' + RULES.CO2_RESET_PPM + ' ppm)', first, last, rows.length);
    return trendEntry(STATE.PASS, 'Zone CO2 above 0 ppm, highest ' + Math.round(max) + ' ppm', first, last, rows.length);
  }

  var TREND_PROOF = { airflow: proofAirflow, heating: proofHeating, noHotAir: proofNoHotAir, room: proofRoom, damper: proofDamper, sensorZero: proofSensorZero, co2: proofCo2 };

  // All proofs inside [from, to). A proof whose points are missing is NO DATA that names them.
  function proofsIn(data, options, from, to) {
    var out = {};
    TREND_ORDER.forEach(function (proof) {
      var lack = TREND_NEEDS[proof].filter(function (role) {
        return !data[role];
      });
      out[proof] = lack.length
        ? trendEntry(
            STATE.NO_DATA,
            'No data: ' +
              lack
                .map(function (role) {
                  return TREND_ROLES[role].join(' or ');
                })
                .join(', '),
            null,
            null,
            0,
          )
        : TREND_PROOF[proof](data, from, to, options);
    });
    return out;
  }
  function trendBad(state) {
    return state === STATE.FAIL || state === STATE.CHECK;
  }
  // What the page says about a proof compared with the samples before the program update (only when the zip has samples before it).
  // Now FAIL or CHECK: before FAIL or CHECK = "also before the update"; before PASS = "new since the update"; before NOT SEEN or NO DATA =
  // "not tested before the update" (the proof could not be worked out, so "new" is not proved). Now PASS and before FAIL or CHECK: "was FAIL
  // before the update" / "was CHECK before the update". Every other case: no mark.
  function beforeMark(now, before) {
    if (trendBad(now)) {
      if (trendBad(before)) return 'also before the update';
      if (before === STATE.PASS) return 'new since the update';
      return 'not tested before the update';
    }
    if (now === STATE.PASS && trendBad(before)) return 'was ' + before + ' before the update';
    return '';
  }
  // series: [{ name, t, y }] of ONE box. options: { since: epoch ms of the program update (0 or missing = all samples), setpoints: { heat, cool } }.
  // Returns { first, last, since, hasBefore, proofs: { airflow: { state, value, from, to, samples, when } ... } }. The proofs use the samples from
  // `since` on. `when` is the mark of beforeMark (above); '' when the series has no sample before the update.
  function trendEvidence(series, options) {
    var opts = options || {};
    var since = Number(opts.since) || 0;
    var data = trendRoles(series);
    var first = Infinity;
    var last = -Infinity;
    Object.keys(data).forEach(function (role) {
      first = Math.min(first, data[role].t[0]);
      last = Math.max(last, data[role].t[data[role].t.length - 1]);
    });
    var proofs = proofsIn(data, opts, since || -Infinity, Infinity);
    var hasBefore = !!since && first < since;
    if (hasBefore) {
      var before = proofsIn(data, opts, -Infinity, since);
      TREND_ORDER.forEach(function (proof) {
        proofs[proof].when = beforeMark(proofs[proof].state, before[proof].state);
      });
    }
    return { first: isFinite(first) ? first : null, last: isFinite(last) ? last : null, since: since, hasBefore: hasBefore, proofs: proofs };
  }

  // --- which box a trend unit belongs to: building, area and program of the path (never the file name) --------------------------------
  function norm(text) {
    return String(text == null ? '' : text).replace(/\s+/g, ' ').trim().toLowerCase();
  }
  function pathParts(unitPath) {
    return String(unitPath || '')
      .split(/\s\/\s/)
      .map(function (part) {
        return part.replace(/\s+/g, ' ').trim();
      })
      .filter(Boolean);
  }
  // targets: [{ building, key, location, program }] (every box of the saved reports). unitPath: "Site / Building / Area / Program[ / Folder]".
  // Returns { target } or { reason }. The program is a path part (a folder of points can follow it); the building is the second part and the
  // area every part between the building and the program, as BasDiff.buildingOf and BasDiff.areaOf read a report location.
  function matchTrendUnit(unitPath, targets) {
    var parts = pathParts(unitPath);
    if (parts.length < 3) return { reason: 'The path "' + unitPath + '" has no building and program' };
    var named = targets.filter(function (target) {
      return parts.slice(2).some(function (part) {
        return norm(part) === norm(target.program);
      });
    });
    if (!named.length) return { reason: 'No VAV box of the saved point list reports is named like a part of the path "' + unitPath + '"' };
    var hits = named.filter(function (target) {
      var at = -1;
      for (var i = parts.length - 1; i >= 2; i--) if (norm(parts[i]) === norm(target.program)) at = i;
      return norm(parts[1]) === norm(target.building) && norm(parts.slice(2, at).join(' / ')) === norm(areaOf(target.location));
    });
    if (hits.length === 1) return { target: hits[0] };
    if (hits.length > 1) return { reason: 'More than one box of the saved reports matches the path "' + unitPath + '"' };
    var near = named[0];
    return { reason: 'A box named "' + near.program + '" is in "' + near.building + ' / ' + (areaOf(near.location) || 'building level') + '" in the saved reports, but the path says "' + parts[1] + ' / ' + parts.slice(2, -1).join(' / ') + '"' };
  }
  // The units of one zip (btReadTrendZip(...).units: [{ unitPath, series }]) -> { matched: [{ target, series }], unmatched: [{ unitPath, reason }] }.
  // Units of one box (a folder of points inside the program) are joined into one series list.
  function planTrendUnits(units, targets) {
    var matched = {};
    var order = [];
    var unmatched = [];
    (units || []).forEach(function (unit) {
      var hit = matchTrendUnit(unit.unitPath, targets);
      if (!hit.target) {
        unmatched.push({ unitPath: unit.unitPath, reason: hit.reason });
        return;
      }
      var id = hit.target.building + '\n' + hit.target.key;
      if (!matched[id]) {
        matched[id] = { target: hit.target, series: [] };
        order.push(id);
      }
      matched[id].series = matched[id].series.concat(unit.series || []);
    });
    return {
      matched: order.map(function (id) {
        return matched[id];
      }),
      unmatched: unmatched,
    };
  }

  // --- the saved trend result of a box (results only, never samples) -------------------------------------------------------------------
  function trendRecord(fileName, importedAt, evidence) {
    var proofs = {};
    TREND_ORDER.forEach(function (proof) {
      var one = evidence.proofs[proof];
      proofs[proof] = { state: one.state, value: one.value, from: one.from, to: one.to, samples: one.samples, when: one.when };
    });
    return { fileName: String(fileName || ''), importedAt: importedAt || 0, first: evidence.first, last: evidence.last, since: evidence.since || 0, hasBefore: !!evidence.hasBefore, rule: TREND_RULE_VERSION, proofs: proofs };
  }
  function entryOf(store, building) {
    return (store && store.buildings && store.buildings[building]) || { reports: [] };
  }
  function sinceOf(store, building) {
    return Number(entryOf(store, building).programUpdatedAt) || 0;
  }
  // Saves the record of a box. A newer zip of the same box replaces the older result only when its last sample is newer
  // (or when the older result was worked out with another program update date).
  // Returns { store, saved, why }.
  function addTrend(store, building, boxKey, record) {
    var next = JSON.parse(JSON.stringify(store && store.buildings ? store : emptyStore()));
    var entry = next.buildings[building] || { reports: [] };
    var old = entry.trends && entry.trends[boxKey];
    // The same zip again replaces a result worked out with another program update date (that result is old), never a result of the same date.
    var recomputed = old && ((Number(old.since) || 0) !== (Number(record.since) || 0) || (Number(old.rule) || 0) !== TREND_RULE_VERSION) && record.last >= old.last;
    if (old && !recomputed && !(record.last > old.last)) return { store: next, saved: false, why: 'the saved result of this box comes from ' + old.fileName + ', whose last sample is the same or newer' };
    entry.trends = entry.trends || {};
    entry.trends[boxKey] = record;
    next.buildings[building] = entry;
    return { store: next, saved: true, why: '' };
  }
  // Sets the date of the program update of a building (epoch ms; 0 = none).
  function setProgramUpdated(store, building, at) {
    var next = JSON.parse(JSON.stringify(store && store.buildings ? store : emptyStore()));
    var entry = next.buildings[building] || { reports: [] };
    if (at) entry.programUpdatedAt = Number(at);
    else delete entry.programUpdatedAt;
    next.buildings[building] = entry;
    return next;
  }
  // The saved result of a box as the list shows it: { record, valid, proven, total } or null. A result worked out with another
  // program update date is not valid: the zip must be imported again (the samples are not kept).
  function trendOf(record, since) {
    if (!record || !record.proofs) return null;
    var proven = TREND_ORDER.filter(function (proof) {
      return record.proofs[proof] && record.proofs[proof].state === STATE.PASS;
    }).length;
    return { record: record, valid: (Number(record.since) || 0) === (Number(since) || 0) && (Number(record.rule) || 0) === TREND_RULE_VERSION, proven: proven, total: TREND_ORDER.length };
  }

  // --- the Excel rows (the page writes them with the site's XLSX helper) -------------------------------------------------------------
  function exportRows(evaluated) {
    var headers = ['Area', 'Box', 'Result'];
    CHECK_ORDER.forEach(function (name) {
      headers.push(CHECK_LABEL[name], CHECK_LABEL[name] + ' (values)');
    });
    headers.push('Trends');
    var withAir = evaluated.boxes.some(function (box) {
      return typeof box.airHandler === 'string'; // the page sets it (AirSource): one more column, last
    });
    if (withAir) headers.push('Air handler');
    var resultText = { attention: 'Needs attention', partial: 'Not fully tested', pass: 'Pass' };
    var rows = evaluated.boxes.map(function (box) {
      var row = [areaLabel(box), box.program, resultText[box.result]];
      CHECK_ORDER.forEach(function (name) {
        row.push(box.checks[name].state, box.checks[name].value);
      });
      row.push(trendSummary(box));
      if (withAir) row.push(box.airHandler);
      return row;
    });
    var widths = [22, 40, 16];
    CHECK_ORDER.forEach(function () {
      widths.push(12, 70);
    });
    widths.push(30);
    if (withAir) widths.push(26);
    return { headers: headers, rows: rows, widths: widths };
  }
  // "4 of 7 proven", "none imported", "result is for another program update date: import the zip again".
  function trendSummary(box) {
    if (!box.trend) return 'none imported';
    if (!box.trend.valid) return 'import the zip again (the program update date changed)';
    return box.trend.proven + ' of ' + box.trend.total + ' proven';
  }
  // The sheet "Trends": one row per box and proof.
  function exportTrendRows(evaluated) {
    var headers = ['Area', 'Box', 'Proof', 'State', 'What the trend shows', 'From', 'To', 'Samples', 'Compared with the program update', 'Trend file', 'Last sample'];
    var rows = [];
    evaluated.boxes.forEach(function (box) {
      if (!box.trend) return;
      var record = box.trend.record;
      TREND_ORDER.forEach(function (proof) {
        var one = record.proofs[proof];
        if (!one) return;
        rows.push([
          areaLabel(box), box.program, TREND_LABEL[proof], box.trend.valid ? one.state : 'OLD DATE', box.trend.valid ? one.value : 'Worked out with another program update date: import the zip again',
          one.from ? trendClock(one.from) : '', one.to ? trendClock(one.to) : '', one.samples, one.when || '', record.fileName, record.last ? trendClock(record.last) : '',
        ]);
      });
    });
    return { headers: headers, rows: rows, widths: [22, 40, 26, 12, 90, 18, 18, 10, 26, 40, 18] };
  }

  var api = {
    RULES: RULES,
    STATE: STATE,
    POINT: POINT,
    CHECK_ORDER: CHECK_ORDER,
    CHECK_LABEL: CHECK_LABEL,
    RULE_TEXT: RULE_TEXT,
    reportTime: reportTime,
    timeText: timeText,
    readReport: readReport,
    finishReport: finishReport,
    emptyStore: emptyStore,
    reportsOf: reportsOf,
    addReport: addReport,
    removeReport: removeReport,
    evaluate: evaluate,
    summaryLine: summaryLine,
    exportRows: exportRows,
    exportTrendRows: exportTrendRows,
    trendSummary: trendSummary,
    areaLabel: areaLabel,
    groupLine: groupLine,
    trendTargets: trendTargets,
    airflowAllowed: airflowAllowed,
    valvePercent: valvePercent,
    TREND_ORDER: TREND_ORDER,
    TREND_RULE_VERSION: TREND_RULE_VERSION,
    TREND_LABEL: TREND_LABEL,
    TREND_REQUIRED: TREND_REQUIRED,
    TREND_RULE_TEXT: TREND_RULE_TEXT,
    TREND_ROLES: TREND_ROLES,
    proofPointNames: proofPointNames,
    missingTrendRoles: missingTrendRoles,
    trendEvidence: trendEvidence,
    matchTrendUnit: matchTrendUnit,
    planTrendUnits: planTrendUnits,
    trendRecord: trendRecord,
    addTrend: addTrend,
    setProgramUpdated: setProgramUpdated,
    sinceOf: sinceOf,
    trendClock: trendClock,
    entryOf: entryOf,
    airHandler: airHandler,
    familyOf: familyOf,
    tagOf: tagOf,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VavCheck = api;
})(typeof window !== 'undefined' ? window : this);
