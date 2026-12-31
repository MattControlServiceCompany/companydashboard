// app/equipment-check.js
//
// The rules of the "Equipment Check" page that are not a check: which unit of the Equipment Matrix a result belongs to, how a result becomes one
// problem (what, measured, what it should be, since when and how long, what to do), how the problems are grouped, filtered and counted, and which
// units were not tested and why. Pure: no DOM, no storage, no network. Browser script and CommonJS module.
//
// It decides NO check. Every state, value, limit and period comes from the owners and is only worded here:
//   - a VAV or fan powered box:  VavCheck.evaluate (app/vav-check.js): the point list checks and the saved trend proofs of the box;
//   - every other unit with samples:  TrendChecks.runUnit through the engine of app/trend-checks-page.js (TrendChecks.classify says what the results mean).
// A VAV box is judged only while its air handler runs: that rule is inside VavCheck and TrendChecks; nothing here overrides it.
//
// unit  = { id, building, area, name, category, type (the label), path, rowId, extra }  one unit of the tree (one Equipment Matrix row, or a unit that has a
//         result and no matrix row: extra 'box' or 'trend', so that nothing is dropped).
// row   = one problem: { unitId, building, area, unit, type, level: 'fault'|'lookat'|'energy', kind: 'Fault'|'Energy'|'Setup', source, id, problem, measured,
//         should, since, durationMs, todo, full, rank, from, to }
(function (root) {
  'use strict';

  var isNode = typeof module !== 'undefined' && module.exports;
  var Diff = isNode ? require('./bas-diff.js') : root.BasDiff;
  var Vav = isNode ? require('./vav-check.js') : root.VavCheck;
  var Trend = isNode ? require('./trend-checks.js') : root.TrendChecks;

  var HOUR = 3600000;
  var MINUTE = 60000;
  var DEG = '\u00B0F';
  var BUILDING_LEVEL = '(building level)';
  var NO_BUILDING = 'No building';
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var LEVEL_ORDER = { fault: 0, lookat: 1, energy: 2 };
  var LEVEL_TEXT = { fault: 'FAULT', lookat: 'LOOK AT', energy: 'ENERGY' };

  // ---- words of a text ---------------------------------------------------------------------------------------------------------------------------
  /** The text of an owner as the page shows it: no mark of the program update (the page has no such date) and "set point" in two words. */
  function cleanText(text) {
    return String(text == null ? '' : text)
      .replace(/\s*(Also before|New since|Not tested before) the (program )?update\.?/gi, '')
      .replace(/\bset-?point/gi, function (match) {
        return match.charAt(0) + 'et point';
      })
      .replace(/\s{2,}/g, ' ')
      .trim();
  }
  function plural(count, one, many) {
    return count + ' ' + (count === 1 ? one : many);
  }

  // ---- time: the local clock of this computer, as VavCheck.trendClock ---------------------------------------------------------------------------------
  function clockParts(ms) {
    var date = new Date(ms);
    var hour = date.getHours();
    return {
      year: date.getFullYear(),
      day: MONTHS[date.getMonth()] + ' ' + date.getDate(),
      dayKey: date.getFullYear() + '-' + date.getMonth() + '-' + date.getDate(),
      time: (hour % 12 || 12) + ':' + ('0' + date.getMinutes()).slice(-2) + ' ' + (hour >= 12 ? 'PM' : 'AM'),
    };
  }
  /** "Dec 22, 6:35 AM". The year is printed when withYear is true. */
  function clockText(ms, withYear) {
    var parts = clockParts(ms);
    return parts.day + (withYear ? ', ' + parts.year : '') + ', ' + parts.time;
  }
  function unitWord(count, one, many) {
    return count + ' ' + (count === 1 ? one : many);
  }
  /** Full words, never a short form: "4 hours 56 minutes", "3 days 4 hours", "40 minutes", "1 minute". */
  function durationText(ms) {
    var minutes = Math.max(0, Math.round(ms / MINUTE));
    if (minutes < 60) return unitWord(minutes, 'minute', 'minutes');
    var hours = Math.floor(minutes / 60);
    if (hours < 48) return unitWord(hours, 'hour', 'hours') + (minutes % 60 ? ' ' + unitWord(minutes % 60, 'minute', 'minutes') : '');
    var days = Math.floor(hours / 24);
    return unitWord(days, 'day', 'days') + (hours % 24 ? ' ' + unitWord(hours % 24, 'hour', 'hours') : '');
  }
  /**
   * A period as text, always from the earlier to the later end. The year is printed on BOTH ends when the two ends are in different years, and on both
   * when the year is not the year of `now`. Same day: the second end is the time only. -> { text, durationMs }
   */
  function periodText(from, to, now) {
    var a = Math.min(from, to);
    var b = Math.max(from, to);
    var first = clockParts(a);
    var last = clockParts(b);
    var currentYear = new Date(now || Date.now()).getFullYear();
    var withYear = first.year !== last.year || first.year !== currentYear;
    if (a === b) return { text: clockText(a, withYear), range: clockText(a, withYear), durationMs: 0 };
    var text =
      first.dayKey === last.dayKey ? clockText(a, withYear) + ' to ' + last.time : clockText(a, withYear) + ' to ' + clockText(b, withYear);
    return { text: text + ' (' + durationText(b - a) + ')', range: text, durationMs: b - a };
  }

  // ---- the words of a problem (presentation only; every number is read from the owner's RULES, so no limit is copied) -----------------------------
  // what = the problem in words; should = what it should be (limits from VavCheck.RULES); todo = what to do. A cause is never stated.
  function rules() {
    return Vav.RULES;
  }
  var CHECK_WORDS = {
    room: {
      what: 'Room temperature outside its set points',
      should: function (r) { return 'From the effective heating set point - ' + r.ROOM_MARGIN_F + DEG + ' to the effective cooling set point + ' + r.ROOM_MARGIN_F + DEG + ', while the air handler runs'; },
      todo: 'Look at the room temperature and the set points of this box in WebCTRL',
    },
    points: {
      what: 'Some points are missing that most similar boxes have',
      should: function () { return 'The points that more than half of the boxes with the same tag letters have'; },
      todo: 'Compare the points of this box with a similar box in WebCTRL',
      setup: true,
    },
    network: {
      what: 'The box reports a network read error, or a network input reads 0 or blank',
      should: function () { return 'No read error; every network input reads a value (0 only where most other boxes also read 0)'; },
      todo: 'Look at the network inputs in WebCTRL',
    },
    airflow: {
      what: 'The airflow is away from its set point, or it reads high with the air handler off',
      should: function (r) { return 'Airflow within the larger of ' + r.AIRFLOW_PERCENT + '% of the set point or ' + r.AIRFLOW_MIN_CFM + ' cfm, while the air handler runs'; },
      todo: 'Look at the airflow sensor, the damper and the airflow set point',
    },
    discharge: {
      what: 'Heating discharge set point outside its range',
      should: function (r) { return 'From the occupied heating set point (heating loop at 0) to that set point + ' + r.DISCHARGE_SETPOINT_SPAN_F + DEG + ' (loop at 100%)'; },
      todo: 'Look at the heating discharge set point and the occupied heating set point',
    },
    valve: {
      what: 'Supply air does not match the heating valve',
      should: function (r) { return 'Valve closed: supply air no more than ' + r.HOT_AIR_MARGIN_F + DEG + ' above the air handler supply. Valve open: more than ' + r.HOT_AIR_MARGIN_F + DEG + ' above it'; },
      todo: 'Look at the heating valve and the supply air sensor',
    },
    range: {
      what: 'The heating valve Min and Max differ from most similar boxes',
      should: function () { return 'The Min/Max that most boxes with the same tag letters have'; },
      todo: 'Compare the heating valve Min and Max with a similar box',
      setup: true,
    },
    loops: {
      what: 'Heating and cooling loops both above 0',
      should: function () { return 'The heating loop and the cooling loop are not both above 0'; },
      todo: 'Look at the heating and cooling loops of this box',
    },
    alarms: {
      what: 'An alarm is not normal, or a locked point is not confirmed',
      should: function () { return 'Every alarm point Normal; a locked point confirmed by the Point(s) Locked alarm'; },
      todo: 'Look at the alarm points and the locked points of this box',
    },
    co2: {
      what: 'CO2 sensor reads 0 or blank',
      should: function () { return 'Zone CO2 above 0 ppm'; },
      todo: 'Look at the CO2 sensor of this box',
    },
  };
  var PROOF_WORDS = {
    airflow: {
      what: 'The airflow is away from its set point too often',
      should: function (r) { return 'At least ' + Math.round(r.AIRFLOW_SHARE * 100) + '% of the samples within the larger of ' + r.AIRFLOW_PERCENT + '% of the set point or ' + r.AIRFLOW_MIN_CFM + ' cfm'; },
      todo: 'Look at the airflow sensor, the damper and the airflow set point',
    },
    heating: {
      what: 'Supply air stays below its limit at full heating',
      should: function (r) { return 'At 100% heating loop the supply air reaches the heating discharge set point less ' + r.HEAT_DISCHARGE_MARGIN_F + DEG + ' (' + r.HEAT_WARM_F + DEG + ' where the box has no occupied heating set point)'; },
      todo: 'Look at the heating valve, the hot water and the supply air',
    },
    noHotAir: {
      what: 'Hot supply air with no call for heat',
      should: function (r) { return r.NO_CALL_HOT_F + DEG + ' or lower with the heating loop at 0'; },
      todo: 'Look at the heating valve and the supply air sensor',
    },
    room: {
      what: 'Room outside its set points while occupied',
      should: function (r) { return 'At least ' + Math.round(r.ROOM_SHARE * 100) + '% of the occupied samples from the heating set point - ' + r.ROOM_MARGIN_F + DEG + ' to the cooling set point + ' + r.ROOM_MARGIN_F + DEG; },
      todo: 'Look at the room temperature and the set points of this box in WebCTRL',
    },
    damper: {
      what: 'Damper at 0% while the airflow is off its limits',
      should: function () { return 'Damper open while the airflow set point is above 0'; },
      todo: 'Look at the damper and its actuator',
    },
    sensorZero: {
      what: 'Airflow reads high with the damper closed and no airflow called for',
      should: function (r) { return 'Median airflow no more than ' + r.FAN_OFF_AIRFLOW_CFM + ' cfm with the damper at 0% and the airflow set point at 0'; },
      todo: 'Look at the airflow sensor zero and at the damper',
    },
    co2: {
      what: 'The CO2 sensor never reads above 0 ppm',
      should: function () { return 'CO2 above 0 ppm'; },
      todo: 'Look at the CO2 sensor of this box',
    },
  };
  var DEFAULT_TODO = 'Click Show the graph and look at the points of this result';

  function levelOfState(state) {
    return state === 'FAIL' ? 'fault' : 'lookat';
  }
  function finishRow(unit, row, now) {
    row.unitId = unit.id;
    row.building = unit.building;
    row.area = unit.area;
    row.unit = unit.name;
    row.type = unit.type;
    row.measured = cleanText(row.measured);
    row.should = cleanText(row.should);
    row.problem = cleanText(row.problem);
    row.todo = cleanText(row.todo);
    row.full = cleanText(row.full || '');
    var period = row.from && row.to ? periodText(row.from, row.to, now) : null;
    row.pointNames = row.pointNames || [];
    row.since = row.sinceText || (period ? period.text : '');
    row.durationMs = period ? period.durationMs : 0;
    delete row.sinceText;
    return row;
  }

  // ---- the problems of one VAV or fan powered box (VavCheck.evaluate -> box) ----------------------------------------------------------------------------
  function boxRows(unit, box, now) {
    var r = rules();
    var out = [];
    var readingAt = box.latest && box.latest.at;
    box.flagged.forEach(function (name) {
      var check = box.checks[name];
      var words = CHECK_WORDS[name];
      out.push(
        finishRow(unit, {
          level: levelOfState(check.state),
          kind: words.setup ? 'Setup' : 'Fault',
          source: 'report',
          id: 'check:' + name,
          problem: words.what,
          measured: check.value,
          should: words.should(r),
          todo: words.todo,
          full: check.label + ': ' + check.value + ' ' + check.rule,
          rank: Vav.CHECK_ORDER.indexOf(name),
          from: readingAt || 0,
          to: readingAt || 0,
          sinceText: readingAt ? 'One reading in the point list report of ' + clockText(readingAt, new Date(readingAt).getFullYear() !== new Date(now || Date.now()).getFullYear()) : 'One reading in the point list report',
        }, now),
      );
    });
    if (box.trend && box.trend.valid) {
      box.trendFlagged.forEach(function (proof) {
        var one = box.trend.record.proofs[proof];
        var words = PROOF_WORDS[proof];
        out.push(
          finishRow(unit, {
            level: levelOfState(one.state),
            kind: 'Fault',
            source: 'trend',
            id: 'trend:' + proof,
            problem: words.what,
            measured: one.value,
            should: words.should(r),
            todo: words.todo,
            full: Vav.TREND_LABEL[proof] + ': ' + one.value + ' ' + Vav.TREND_RULE_TEXT[proof],
            rank: 100 + Vav.TREND_ORDER.indexOf(proof),
            pointNames: Vav.proofPointNames(proof),
            from: one.from || 0,
            to: one.to || 0,
          }, now),
        );
      });
    }
    return out;
  }

  // ---- the problems of one unit that TrendChecks judged (a result of the engine) -----------------------------------------------------------------------
  function trendRows(unit, listed, now) {
    return listed.map(function (result, index) {
      var from = result.showFrom || result.periodStart || 0;
      var to = result.showTo || result.periodEnd || 0;
      var row = {
        level: result.state === 'opportunity' ? 'energy' : 'lookat',
        kind: result.group === 'energy' ? 'Energy' : 'Fault',
        source: 'checks',
        id: 'checks:' + result.id,
        problem: result.title,
        measured: result.sentence,
        should: result.limitText || '',
        todo: DEFAULT_TODO,
        full: result.sentence + (result.formula ? ' How it is worked out: ' + result.formula : ''),
        rank: 200 + index,
        pointNames: (result.pointNames || []).slice(),
        from: from,
        to: to,
      };
      finishRow(unit, row, now);
      if (result.hours > 0 && (!row.durationMs || result.hours * HOUR < row.durationMs * 0.95)) {
        row.since = (row.from && row.to ? periodText(row.from, row.to, now).range : row.since) + ', ' + durationText(result.hours * HOUR) + ' in total'; // the time of the problem inside the period
      }
      return row;
    });
  }

  // ---- the units ---------------------------------------------------------------------------------------------------------------------------------------
  /** The path of a WebCTRL location as one comparable text (BasDiff.pathParts is the one reader of a path). */
  function pathText(location) {
    return Diff.pathParts(location).join('/').toLowerCase();
  }
  function typeLabel(category, labels) {
    var text = (labels && labels[category]) || category || 'Other';
    return text;
  }
  /**
   * One unit for each Equipment Matrix row, in the order of the rows. The area is every node of the WebCTRL path after the building, joined with " / ";
   * a unit at the building level has the area "(building level)". labels: { category: label } (EM_CATEGORY_LABELS).
   */
  function unitsFromMatrix(rows, labels) {
    var seen = {};
    return (rows || []).filter(Boolean).map(function (row, index) {
      var building = String(row.building || '').trim() || NO_BUILDING;
      var name = String(row.equipName || row.equipType || row.id || 'Unit ' + (index + 1));
      var id = String(row.id || building + '||' + name);
      if (seen[id]) id += ' #' + index; // two rows with one id: both stay
      seen[id] = true;
      return {
        id: id,
        rowId: row.id || '',
        building: building,
        area: Diff.areaOf(row.bacnetLocation) || BUILDING_LEVEL,
        name: name,
        category: row.category || 'other',
        type: typeLabel(row.category || 'other', labels),
        path: row.bacnetLocation || '',
        extra: '',
      };
    });
  }
  /**
   * Which unit each evaluated box is. evaluated: [{ building (the WebCTRL building of the report), evaluated (VavCheck.evaluate), holds (optional:
   * btTzBuildingOfUnits result) }]. A box belongs to the ONE unit with its name whose path is the path of the box (BasDiff.rowInBuilding). A box that fits no unit,
   * or several, becomes a unit of its own (extra 'box') so that it is listed and counted. -> { byUnit: { unit id: { box, building } }, extra: [unit] }
   */
  function linkBoxes(units, evaluated, labels) {
    var byName = {};
    units.forEach(function (unit) {
      (byName[unit.name] = byName[unit.name] || []).push(unit);
    });
    var byUnit = {};
    var extra = [];
    (evaluated || []).forEach(function (one) {
      if (!one.evaluated) return;
      one.evaluated.boxes.forEach(function (box) {
        var candidates = (byName[box.program] || []).filter(function (unit) {
          var row = { bacnetLocation: unit.path, building: unit.building };
          if (!Diff.rowInBuilding(row, one.building, one.holds)) return false;
          return !unit.path || !box.location || pathText(unit.path) === pathText(box.location);
        });
        if (candidates.length === 1 && !byUnit[candidates[0].id]) {
          byUnit[candidates[0].id] = { box: box, building: one.building };
          return;
        }
        var unit = {
          id: 'box:' + one.building + '|' + box.key,
          rowId: '',
          building: one.building,
          area: box.area || BUILDING_LEVEL,
          name: box.program,
          category: box.kind === 'FPB' ? 'fpb' : 'vav',
          type: typeLabel(box.kind === 'FPB' ? 'fpb' : 'vav', labels),
          path: box.location,
          extra: 'box',
        };
        extra.push(unit);
        byUnit[unit.id] = { box: box, building: one.building };
      });
    });
    return { byUnit: byUnit, extra: extra };
  }
  /**
   * Which unit each trend unit is. trendUnits: [{ key, bldgName, tag, label, path }] (btGraphScopeUnits). The unit with the building name and the unit name
   * of the trend; a trend with no such unit becomes a unit of its own (extra 'trend'). -> { keyOf: { unit id: trend key }, extra: [unit] }
   */
  function linkTrends(units, trendUnits, labels) {
    var byId = {};
    units.forEach(function (unit) {
      byId[unit.building.toLowerCase() + '||' + unit.name.toLowerCase()] = unit;
    });
    var keyOf = {};
    var extra = [];
    (trendUnits || []).forEach(function (trend) {
      var found = byId[String(trend.bldgName || '').toLowerCase() + '||' + String(trend.tag || '').toLowerCase()];
      if (found && !keyOf[found.id]) {
        keyOf[found.id] = trend.key;
        return;
      }
      var parts = Diff.pathParts(trend.path);
      var area = parts.length >= 4 ? parts.slice(2, -1).join(' / ') : BUILDING_LEVEL;
      var unit = {
        id: 'trend:' + trend.key,
        rowId: '',
        building: trend.bldgName || NO_BUILDING,
        area: area || BUILDING_LEVEL,
        name: trend.label || trend.tag,
        category: 'other',
        type: typeLabel('other', labels),
        path: trend.path || '',
        extra: 'trend',
      };
      extra.push(unit);
      keyOf[unit.id] = trend.key;
    });
    return { keyOf: keyOf, extra: extra };
  }

  // ---- all units -> problems, working units and units not tested -------------------------------------------------------------------------------------------------
  var REASON = {
    'box-no-trend': {
      what: 'VAV and fan powered boxes with a point list report and no trend file',
      needs: 'WebCTRL trend zip of the box',
    },
    'box-trend-lacking': {
      what: 'Boxes with a trend file that does not hold what the tests need',
      needs: 'A trend of the same box with the points that the tests named need',
    },
    'trend-not-judged': {
      what: 'Units with a trend file that the checks could not judge',
      needs: 'WebCTRL trend zip of the unit with the points that the checks named need',
    },
    remote: {
      what: 'Units whose trend samples are shared and not in this browser',
      needs: 'None: the button "Load these units" downloads them',
    },
    'no-samples': {
      what: 'Units with a trend whose samples are not here and not shared',
      needs: 'WebCTRL trend zip of the unit',
    },
    none: {
      what: 'Units with no point list report and no trend file',
      needs: 'WebCTRL trend zip of the unit (and a point list report for a box)',
    },
  };

  /**
   * Evaluates every unit. input: { units, boxes: { unit id: { box, building } }, trendKeyOf: { unit id: trend key },
   * trend: { stateOf(key) -> 'loaded' | 'remote' | 'missing', resultsOf(key) -> results | null (not analyzed yet) }, now }.
   * Each unit gets exactly one status: 'problems' (one problem or more), 'working' (judged, nothing found), 'not-tested' (with reasonId and reason) or
   * 'checking' (the checks run now). -> { rows, status: { unit id: {...} }, counts, buildings: { name: { units, problems, tested } }, gaps }
   */
  function evaluate(input) {
    var now = input.now || Date.now();
    var rows = [];
    var status = {};
    var gaps = [];
    var counts = { units: input.units.length, problems: 0, withProblems: 0, working: 0, notTested: 0, checking: 0 };
    input.units.forEach(function (unit) {
      var info = { unit: unit, status: 'not-tested', reasonId: 'none', reason: '', rows: [], how: '' };
      var linked = input.boxes && input.boxes[unit.id];
      var trendKey = input.trendKeyOf && input.trendKeyOf[unit.id];
      if (linked) {
        var box = linked.box;
        info.rows = boxRows(unit, box, now);
        if (info.rows.length) info.status = 'problems';
        else if (box.result === 'pass') {
          info.status = 'working';
          info.how = 'Every point list check and every trend proof passed.';
        } else if (!box.trend) {
          info.reasonId = 'box-no-trend';
          info.reason = 'The point list report of ' + clockText(box.latest.at, true) + ' was read. There is no trend file for this box.';
        } else if (!box.trend.valid) {
          info.reasonId = 'box-trend-lacking';
          info.reason = 'The saved trend result waits for a new read of the zip.';
        } else {
          info.reasonId = 'box-trend-lacking';
          var lacking = Vav.TREND_REQUIRED.filter(function (proof) {
            return box.trend.record.proofs[proof] && box.trend.record.proofs[proof].state !== 'PASS';
          }).map(function (proof) {
            return Vav.TREND_LABEL[proof] + ': ' + box.trend.record.proofs[proof].state;
          });
          info.reason = lacking.length ? lacking.join(', ') : 'A test of the point list report could not be judged.';
        }
      } else if (trendKey) {
        var state = input.trend.stateOf(trendKey);
        var found = state === 'loaded' ? input.trend.resultsOf(trendKey) : null;
        if (state === 'remote') {
          info.reasonId = 'remote';
          info.reason = 'The samples are shared and not in this browser.';
        } else if (state === 'missing') {
          info.reasonId = 'no-samples';
          info.reason = 'The samples are not in this browser and not shared.';
        } else if (!found) {
          info.status = 'checking';
        } else {
          var judging = Trend.classify(found);
          judging.gaps.forEach(function (sentence) {
            gaps.push({ unit: unit, sentence: cleanText(sentence) });
          });
          if (judging.listed.length) {
            info.rows = trendRows(unit, judging.listed, now);
            info.status = 'problems';
          } else if (judging.judged) {
            info.status = 'working';
            info.how = 'The checks ran. Nothing found.';
          } else {
            info.reasonId = 'trend-not-judged';
            info.reason = cleanText(judging.why);
          }
        }
      } else {
        info.reason = 'No point list report and no trend file.';
      }
      if (info.status === 'problems') {
        counts.withProblems++;
        counts.problems += info.rows.length;
        rows = rows.concat(info.rows);
      } else if (info.status === 'working') counts.working++;
      else if (info.status === 'checking') counts.checking++;
      else counts.notTested++;
      status[unit.id] = info;
    });
    var buildings = {};
    input.units.forEach(function (unit) {
      var one = (buildings[unit.building] = buildings[unit.building] || { units: 0, problems: 0, tested: 0 });
      var info = status[unit.id];
      one.units++;
      one.problems += info.rows.length;
      if (info.status === 'problems' || info.status === 'working') one.tested++;
    });
    return { rows: rows, status: status, counts: counts, buildings: buildings, gaps: gaps };
  }

  /** "Checked so far: 2 of 29 buildings": the buildings with at least one unit that was judged. */
  function buildingsChecked(result) {
    var names = Object.keys(result.buildings);
    return { checked: names.filter(function (name) { return result.buildings[name].tested > 0; }).length, total: names.length };
  }

  // ---- the units not tested, grouped by reason (nothing is dropped: every unit of status 'not-tested' is in exactly one group) ---------------------------------
  function notTestedGroups(result) {
    var groups = {};
    Object.keys(result.status).forEach(function (id) {
      var info = result.status[id];
      if (info.status !== 'not-tested') return;
      var group = (groups[info.reasonId] = groups[info.reasonId] || { id: info.reasonId, what: REASON[info.reasonId].what, needs: REASON[info.reasonId].needs, units: [] });
      group.units.push(info);
    });
    var order = ['box-no-trend', 'box-trend-lacking', 'trend-not-judged', 'remote', 'no-samples', 'none'];
    return order
      .filter(function (id) { return groups[id]; })
      .map(function (id) {
        groups[id].count = groups[id].units.length;
        return groups[id];
      });
  }
  /** The units that were judged and had nothing to list. */
  function workingUnits(result) {
    return Object.keys(result.status)
      .map(function (id) { return result.status[id]; })
      .filter(function (info) { return info.status === 'working'; });
  }

  // ---- filter, group and sort the problems ------------------------------------------------------------------------------------------------------------------------
  /** sel: { building, area, unitId } (empty = all); filters: { type, kind } ('All' or '' = all). */
  function filterRows(rows, sel, filters) {
    var s = sel || {};
    var f = filters || {};
    return rows.filter(function (row) {
      return (
        (!s.building || row.building === s.building) &&
        (!s.area || row.area === s.area) &&
        (!s.unitId || row.unitId === s.unitId) &&
        (!f.type || f.type === 'All' || row.type === f.type) &&
        (!f.kind || f.kind === 'All' || row.kind === f.kind) &&
        airMatches(row, f)
      );
    });
  }
  var AIR_NOT_KNOWN = '__none'; // the value of the "Not known" choice of the air handler filter
  /**
   * The air handler filter. f.air: 'All' (or empty), AIR_NOT_KNOWN, or an air handler name. f.airOf(unitId): the air handler text of a box ('' = not known),
   * null/undefined = the unit is not a box (it has no air handler to filter by, so a chosen air handler does not list it).
   */
  function airMatches(row, f) {
    if (!f.air || f.air === 'All') return true;
    var air = f.airOf ? f.airOf(row.unitId) : null;
    if (air === null || air === undefined) return false;
    return f.air === AIR_NOT_KNOWN ? air === '' : air === f.air;
  }
  /** The air handler names that the boxes of these rows have, sorted; [] when no box has one (the filter is not shown then). */
  function airChoices(rows, airOf) {
    var names = {};
    rows.forEach(function (row) {
      var air = airOf ? airOf(row.unitId) : null;
      if (air) names[air] = true;
    });
    return Object.keys(names).sort(compareNames);
  }
  var NAME_ORDER = typeof Intl !== 'undefined' ? new Intl.Collator('en', { numeric: true, sensitivity: 'base' }) : null;
  function compareNames(a, b) {
    return NAME_ORDER ? NAME_ORDER.compare(a, b) : String(a).localeCompare(String(b));
  }
  /** One block for each unit with its problems, the worst first inside the block; the blocks with the worst problem and the most problems first. */
  function groupRows(rows) {
    var byUnit = {};
    var order = [];
    rows.forEach(function (row) {
      if (!byUnit[row.unitId]) {
        byUnit[row.unitId] = { unitId: row.unitId, unit: row.unit, building: row.building, area: row.area, type: row.type, rows: [] };
        order.push(row.unitId);
      }
      byUnit[row.unitId].rows.push(row);
    });
    var groups = order.map(function (id) {
      var group = byUnit[id];
      group.rows.sort(function (a, b) {
        return LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || a.rank - b.rank || b.durationMs - a.durationMs;
      });
      group.worst = LEVEL_ORDER[group.rows[0].level];
      return group;
    });
    groups.sort(function (a, b) {
      return a.worst - b.worst || b.rows.length - a.rows.length || compareNames(a.building, b.building) || compareNames(a.unit, b.unit);
    });
    return groups;
  }
  /** The kinds of equipment (and of problem) that have a problem, for the two filter lists. */
  function filterChoices(rows) {
    var types = {};
    var kinds = {};
    rows.forEach(function (row) {
      types[row.type] = true;
      kinds[row.kind] = true;
    });
    return {
      types: Object.keys(types).sort(compareNames),
      kinds: ['Fault', 'Energy', 'Setup'].filter(function (kind) { return kinds[kind]; }),
    };
  }
  /**
   * The units for the tree in the order that the tree shows them: buildings with problems first, then by name; areas by name; units with the most problems first.
   * -> [{ key, parts: [building, area], program, status: 'attention' | 'pass' | '', note }] (the shape of BasTree.build).
   */
  function treeUnits(result) {
    var list = Object.keys(result.status).map(function (id) { return result.status[id]; });
    list.sort(function (a, b) {
      var ba = result.buildings[a.unit.building].problems ? 0 : 1;
      var bb = result.buildings[b.unit.building].problems ? 0 : 1;
      return (
        ba - bb ||
        compareNames(a.unit.building, b.unit.building) ||
        compareNames(a.unit.area, b.unit.area) ||
        b.rows.length - a.rows.length ||
        compareNames(a.unit.name, b.unit.name)
      );
    });
    return list.map(function (info) {
      return {
        key: info.unit.id,
        parts: [info.unit.building, info.unit.area],
        program: info.unit.name,
        status: info.status === 'problems' ? 'attention' : info.status === 'working' ? 'pass' : '',
        note: info.rows.length ? String(info.rows.length) : '',
        hint: info.status === 'not-tested' ? 'Not tested yet: ' + info.reason : info.status === 'working' ? 'Working correctly: ' + info.how : '',
      };
    });
  }

  var api = {
    LEVEL_TEXT: LEVEL_TEXT,
    BUILDING_LEVEL: BUILDING_LEVEL,
    cleanText: cleanText,
    plural: plural,
    clockText: clockText,
    durationText: durationText,
    periodText: periodText,
    pathText: pathText,
    unitsFromMatrix: unitsFromMatrix,
    linkBoxes: linkBoxes,
    linkTrends: linkTrends,
    boxRows: boxRows,
    trendRows: trendRows,
    evaluate: evaluate,
    buildingsChecked: buildingsChecked,
    notTestedGroups: notTestedGroups,
    workingUnits: workingUnits,
    filterRows: filterRows,
    airChoices: airChoices,
    AIR_NOT_KNOWN: AIR_NOT_KNOWN,
    groupRows: groupRows,
    filterChoices: filterChoices,
    treeUnits: treeUnits,
  };
  if (isNode) module.exports = api;
  else root.EquipmentCheck = api;
})(typeof window !== 'undefined' ? window : this);
