// app/equipment-checklist.js - the Checklist view of the Equipment Matrix (backlog 1637eac4, part 1: the view; nothing is written).
// One row per unit in WebCTRL tree order: what we have (pictures, set points, trends, sequence) and what is still to get.
// Matt, 2026-12-22: "Start with points list and high level screenshots. That gives us every piece of equipment to make a list.
// Then as we take screenshots of each piece of equipment ... Make sure it has what trend data we have and other data we collect."
//
// ecBuild is the one calculation (rows in, checklist rows out, no DOM). Everything it needs is read from the owner:
//   tree order            emTreeOrderCompare (app/equipment-matrix.js; the path is cut by BasDiff.pathParts)
//   units of the list     emIsPhantomRow (sub programs are not units, as in Audit View)
//   group, schedule need  auditCoverageGroupKey, auditCoverageScheduleNeeded, auditCoverageSetpointCount (computations/audit-coverage.js)
//   picture to unit       _a36DetPickPictures and _a36DetNorm (app/report-engine.js), pictures from en_audit_<pid>.pictureMap (faLoad)
//   trend to unit         btMatchBuildingName and btNormalize (app/bas-trends.js), trend units from en_bas_<pid> (btGetData);
//                         the points a VAV box needs: VavCheck.missingTrendRoles (app/vav-check.js)
//   sequence              _a36DetSequenceIds (app/report-engine.js), sequences from en_auditseq_<pid>
//   filters               emFilterRows (the one toolbar and tree filter), applied to the rows of the list
// The draw function ecRenderChecklist and the Excel file read the same result (ecView), so the table, the "What we have" block and the
// file count the same rows. Part 2 (choose pictures by hand, import from Claude Code, "Not needed" with a reason) comes later: the
// picture cell is built by ecPicCell so a part 2 button can sit beside the link.

var EC_COLUMNS = ['Area', 'Unit', 'Type', 'Points', 'Graphic', 'Program', 'Schedule', 'Other pictures', 'Set points', 'Trends', 'Sequence', 'Still to get'];
var EC_COLUMN_WIDTHS = [10, 10, 7, 6, 7, 11, 7, 7, 7, 10, 8, 10]; // percent of the table width (fixed layout: the table never scrolls sideways)
var EC_GROUP_STRAY = 'On a picture, not in the points list';
var EC_GROUP_BUILDING = 'Building pictures';
// A graphic of a building or a floor (it names no unit): overview, floor plan, zone map, site plan, roof or penthouse plan, lighting map.
var EC_BUILDING_PAGE_RE = /overview|floor|\bplan\b|zone map|site|roof|penthouse|lighting map|\bmap\b|zone table|tables\)/i;
// A point name that holds an airflow setting of a box or fan: a minimum or maximum airflow, or an airflow set point.
var EC_AIRFLOW_SETTING_RE = /(min|max)(imum)?\W*(air\W*flow|cfm)|(air\W*flow|cfm)\W*(min|max)|air\W*flow\W*set\W*point|\bcfm\b.*set\W*point|set\W*point.*\bcfm\b/i;
var EC_BOX_CATEGORIES = { vav: 1, fpb: 1 }; // the units VAV Check judges (a terminal box)

var _ecShow = 'all'; // 'all' | 'left' | 'done' (the Show filter of the view; not stored)
var _ecCache = null; // { key, built }
var _ecPicLists = []; // the picture lists of the table being drawn: a link carries the index
var _ecLastView = null; // the view drawn last (the picture viewer and the Excel file read it)

/** Which kind of screen a picture list page text shows: graphic, schedule, program (properties and logic of the control program) or other. */
function ecPictureKind(page) {
  var text = String(page || '');
  if (/graphic/i.test(text)) return 'graphic';
  if (/schedule/i.test(text)) return 'schedule';
  if (/control program|logic/i.test(text)) return 'program';
  return 'other';
}

function _ecPoints(row) {
  return row.pointsRaw && typeof row.pointsRaw === 'object' && !Array.isArray(row.pointsRaw) ? row.pointsRaw : {};
}

/** Points that read "?" or offline (WebCTRL "no reading"). */
function ecNoReadingCount(row) {
  var points = _ecPoints(row);
  return Object.keys(points).filter(function (name) {
    var text = String(points[name] == null ? '' : points[name]).trim().toLowerCase();
    return text === '?' || text === 'offline';
  }).length;
}

/** Trend units of the project: the building list of en_bas_<pid> as [{ id, name, tags: { normalized tag: unit } }]. */
function _ecTrendIndex(trendBuildings) {
  return Object.keys(trendBuildings || {}).map(function (id) {
    var building = trendBuildings[id] || {};
    var tags = {};
    Object.keys(building.equipment || {}).forEach(function (tag) {
      var unit = building.equipment[tag];
      if (unit && unit.graph && unit.graph.points && unit.graph.points.length) tags[btNormalize(tag)] = unit.graph.points;
    });
    return { id: id, name: building.name || id, tags: tags };
  });
}

function _ecTrendOf(row, index, buildingCache) {
  var name = row.building || '';
  if (!Object.prototype.hasOwnProperty.call(buildingCache, name)) {
    var id = btMatchBuildingName(name, index);
    buildingCache[name] = index.filter(function (b) {
      return b.id === id;
    })[0] || null;
  }
  var building = buildingCache[name];
  var points = building ? building.tags[btNormalize(row.equipName || '')] : null;
  if (!points) return null;
  var first = null;
  var last = null;
  points.forEach(function (point) {
    if (typeof point.first === 'number' && (first === null || point.first < first)) first = point.first;
    if (typeof point.last === 'number' && (last === null || point.last > last)) last = point.last;
  });
  var names = points.map(function (point) {
    return point.name;
  });
  return { points: points.length, first: first, last: last, missing: EC_BOX_CATEGORIES[row.category] ? VavCheck.missingTrendRoles(names) : [] };
}

/** The pictures of each row, by the one picture to unit matcher. { byRow: Map row -> [picture], strays: [picture not matched to any row] }. */
function _ecMatchPictures(rows, pictureMap) {
  var byBuilding = {};
  pictureMap.forEach(function (picture) {
    var key = _a36DetNorm(picture.building);
    (byBuilding[key] = byBuilding[key] || []).push(picture);
  });
  var matched = new Set();
  var byRow = new Map();
  rows.forEach(function (row) {
    var list = byBuilding[_a36DetNorm(row.building)];
    if (!list || !row.equipName) return;
    var found = _a36DetPickPictures(list, [row.building], [row.equipName], null, { limit: list.length });
    if (!found.length) return;
    byRow.set(row, found);
    found.forEach(function (picture) {
      matched.add(picture);
    });
  });
  // The matcher keeps one picture of a file in one call, so a file that two entries list is matched once; a picture of the list is a stray
  // only when no row matched its building and unit name.
  var matchedFiles = {};
  matched.forEach(function (picture) {
    matchedFiles[_a36DetNorm(picture.building) + '|' + _a36DetNorm(picture.equipName) + '|' + picture.file] = true;
  });
  var strays = pictureMap.filter(function (picture) {
    return !matched.has(picture) && !matchedFiles[_a36DetNorm(picture.building) + '|' + _a36DetNorm(picture.equipName) + '|' + picture.file];
  });
  return { byRow: byRow, strays: strays };
}

function _ecSplitKinds(pictures) {
  var out = { graphic: [], program: [], schedule: [], other: [] };
  pictures.forEach(function (picture) {
    out[ecPictureKind(picture.page)].push(picture);
  });
  return out;
}

/** Pictures that match no row, grouped by building and name: { building, name, pictures, isBuildingPicture }. */
function _ecGroupStrays(strays) {
  var groups = [];
  var byKey = {};
  strays.forEach(function (picture) {
    var key = _a36DetNorm(picture.building) + '|' + _a36DetNorm(picture.equipName);
    if (!byKey[key]) {
      byKey[key] = { building: picture.building || '', name: picture.equipName || '', pictures: [], isBuildingPicture: true };
      groups.push(byKey[key]);
    }
    byKey[key].pictures.push(picture);
    if (!(ecPictureKind(picture.page) === 'graphic' && EC_BUILDING_PAGE_RE.test(picture.page || ''))) byKey[key].isBuildingPicture = false;
  });
  return groups;
}

/**
 * The checklist of a project. input = { pid, rows, pictureMap, trendBuildings }.
 * Returns { entries (one per unit, tree order), phantomRows (sub programs, not rows), strayUnits, buildingPictures, groups }.
 * Entry: { row, building, area, hasLocation, unit, type, pointCount, noReading, graphic, program, schedule, other (each { pictures }, program also
 * { state, sameAs, groupSize }, schedule also { needed }), setpoints, airflowSetting, hasSchedule, trend, sequence, left }.
 */
function ecBuild(input) {
  var allRows = (input.rows || []).filter(Boolean);
  // A sub program (VFD integration, supply or return duct) is a part of the unit it belongs to, as in Audit View: it is not a row, and the
  // "What we have" block says how many there are.
  var phantomRows = allRows.filter(emIsPhantomRow);
  var rows = allRows
    .filter(function (row) {
      return !emIsPhantomRow(row);
    })
    .sort(emTreeOrderCompare);
  var matched = _ecMatchPictures(rows, input.pictureMap || []);
  var trendIndex = _ecTrendIndex(input.trendBuildings);
  var trendBuildingCache = {};
  var groups = {};
  var entries = rows.map(function (row) {
    var kinds = _ecSplitKinds(matched.byRow.get(row) || []);
    var location = row.bacnetLocation || '';
    var area = location ? BasDiff.areaParts(location).join(' / ') : '';
    var key = auditCoverageGroupKey(row, rows);
    var entry = {
      row: row,
      building: row.building || '',
      area: area,
      hasLocation: !!location,
      unit: row.equipName || row.id || '',
      type: emFormatEquipTypeLabel(row) || '',
      pointCount: emRowPointCount(row),
      noReading: ecNoReadingCount(row),
      graphic: { pictures: kinds.graphic },
      program: { pictures: kinds.program, state: 'take', sameAs: '', groupSize: 1 },
      schedule: { pictures: kinds.schedule, needed: auditCoverageScheduleNeeded(row, rows) },
      other: { pictures: kinds.other },
      setpoints: auditCoverageSetpointCount(row),
      airflowSetting: Object.keys(_ecPoints(row)).some(function (name) {
        return EC_AIRFLOW_SETTING_RE.test(name);
      }),
      hasSchedule: !!(row.existingSchedule && row.existingSchedule.rawText),
      trend: _ecTrendOf(row, trendIndex, trendBuildingCache),
      sequence: typeof _a36DetSequenceIds === 'function' && _a36DetSequenceIds(row.equipName, row.building, input.pid).length > 0,
      left: [],
      groupKey: key,
    };
    (groups[key] = groups[key] || []).push(entry);
    return entry;
  });
  // The program: one full set of pictures covers a group (same type, same needs, same point names). A unit with its own program pictures
  // is "Taken"; the others are "Same as" the first unit of the group (in tree order) that has them, or the first unit when none has.
  Object.keys(groups).forEach(function (key) {
    var members = groups[key];
    var withPictures = members.filter(function (entry) {
      return entry.program.pictures.length > 0;
    })[0];
    var cover = withPictures || members[0];
    members.forEach(function (entry) {
      entry.program.groupSize = members.length;
      if (entry.program.pictures.length) entry.program.state = 'taken';
      else if (entry === cover) entry.program.state = 'take';
      else {
        entry.program.state = 'same';
        entry.program.sameAs = ecUnitWithPlace(cover, entry);
      }
    });
  });
  entries.forEach(function (entry) {
    if (!entry.graphic.pictures.length) entry.left.push('Graphic picture');
    if (entry.program.state === 'take') entry.left.push(entry.program.groupSize > 1 ? 'Program picture (covers ' + entry.program.groupSize + ' units)' : 'Program picture');
    if (entry.schedule.needed && !entry.schedule.pictures.length) entry.left.push('Schedule picture');
  });
  var strayGroups = _ecGroupStrays(matched.strays);
  return {
    entries: entries,
    phantomRows: phantomRows,
    strayUnits: strayGroups.filter(function (group) {
      return !group.isBuildingPicture;
    }),
    buildingPictures: strayGroups.filter(function (group) {
      return group.isBuildingPicture;
    }),
    groups: groups,
  };
}

/** The name of a unit with the place that the reader needs to find it: its building when it is another building than the row shows, and its area when it is another area. */
function ecUnitWithPlace(unitEntry, shownEntry) {
  var otherBuilding = unitEntry.building !== shownEntry.building;
  if (!otherBuilding && unitEntry.area === shownEntry.area) return unitEntry.unit;
  return unitEntry.unit + ' (' + ecAreaText(unitEntry, otherBuilding) + ')';
}

/** The Schedule cell state of an entry: 'taken', 'take' or 'notNeeded'. */
function ecScheduleState(entry) {
  if (entry.schedule.pictures.length) return 'taken';
  return entry.schedule.needed ? 'take' : 'notNeeded';
}

function ecDateText(milliseconds) {
  return milliseconds === null || milliseconds === undefined
    ? ''
    : new Date(milliseconds).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

function ecAreaText(entry, showBuilding) {
  var area = entry.hasLocation ? entry.area || 'Building level' : 'No WebCTRL location';
  return showBuilding && entry.building ? entry.building + ' / ' + area : area;
}

function _ecTakenText(count) {
  return 'Taken (' + count + ')';
}

/** The text of the 12 cells of a unit row (the table shows it, the Excel file holds it). */
function ecCellTexts(entry, showBuilding) {
  var trend = entry.trend
    ? entry.trend.points + (entry.trend.points === 1 ? ' point, ' : ' points, ') + ecDateText(entry.trend.first) + ' to ' + ecDateText(entry.trend.last) + (entry.trend.missing.length ? '. VAV Check needs: ' + entry.trend.missing.join(', ') : '')
    : 'None';
  return [
    ecAreaText(entry, showBuilding),
    entry.unit,
    entry.type,
    String(entry.pointCount) + (entry.noReading ? ' (' + entry.noReading + ' with no reading)' : ''),
    entry.graphic.pictures.length ? _ecTakenText(entry.graphic.pictures.length) : 'Take',
    entry.program.state === 'taken' ? _ecTakenText(entry.program.pictures.length) : entry.program.state === 'same' ? 'Same as ' + entry.program.sameAs : 'Take',
    { taken: _ecTakenText(entry.schedule.pictures.length), take: 'Take', notNeeded: 'Not needed' }[ecScheduleState(entry)],
    entry.other.pictures.length ? _ecTakenText(entry.other.pictures.length) : 'None',
    entry.setpoints ? String(entry.setpoints) : 'None in the points list',
    trend,
    entry.sequence ? 'Read' : 'Not read',
    entry.left.length ? entry.left.join(', ') : 'Done',
  ];
}

/** The text of the 12 cells of a picture row (a unit named on a picture only, or a building picture). */
function ecStrayCellTexts(group, label) {
  var kinds = _ecSplitKinds(group.pictures);
  var cell = function (list) {
    return list.length ? _ecTakenText(list.length) : '-';
  };
  return [
    group.building,
    group.name,
    label,
    '-',
    cell(kinds.graphic),
    cell(kinds.program),
    cell(kinds.schedule),
    cell(kinds.other),
    '-',
    '-',
    '-',
    label === EC_GROUP_STRAY ? 'Add this unit to the points list, or correct its name on the picture list' : 'Done',
  ];
}

/**
 * What the view shows now: the built list, the toolbar and tree filters (emFilterRows, the one filter), then the Show filter.
 * Returns { built, scope (entries after the toolbar filters: the "What we have" block counts these), units (entries after Show), strays, buildingPictures, showBuilding }.
 */
function ecView(data, filters, show) {
  var pid = window._emActivePid;
  var pictureMap = faLoad(pid).pictureMap;
  var trendBuildings = btGetData(pid).buildings;
  var cacheKey = [pid, data.rows, pictureMap, trendBuildings, sget('en_auditseq_' + pid, null)];
  var built = _ecCache && _ecCache.key.length === cacheKey.length && _ecCache.key.every(function (part, i) { return part === cacheKey[i]; }) ? _ecCache.built : null;
  if (!built) {
    built = ecBuild({ pid: pid, rows: data.rows || [], pictureMap: pictureMap, trendBuildings: trendBuildings });
    _ecCache = { key: cacheKey, built: built };
  }
  var f = filters || {};
  var kept = new Set(
    emFilterRows(
      built.entries.map(function (entry) {
        return entry.row;
      }),
      f
    )
  );
  var scope = built.entries.filter(function (entry) {
    return kept.has(entry.row);
  });
  var wantLeft = show === 'left';
  var wantDone = show === 'done';
  var units = scope.filter(function (entry) {
    return wantLeft ? entry.left.length > 0 : wantDone ? entry.left.length === 0 : true;
  });
  // A picture row belongs to a building, not to an area or a unit: the building filter applies, an area or unit choice, a type choice and a search
  // that no picture text holds hide it.
  var search = String(f.search || '').toLowerCase();
  var pictureRowShown = function (group) {
    if (f.tree || f.type) return false;
    if (f.building && _a36DetNorm(group.building) !== _a36DetNorm(f.building)) return false;
    return !search || (group.building + ' ' + group.name).toLowerCase().indexOf(search) !== -1;
  };
  return {
    built: built,
    scope: scope,
    units: units,
    strays: built.strayUnits.filter(pictureRowShown).filter(function () {
      return !wantDone;
    }),
    buildingPictures: built.buildingPictures.filter(pictureRowShown).filter(function () {
      return !wantLeft;
    }),
    showBuilding: !f.building,
    phantomCount: emFilterRows(built.phantomRows, f).length,
  };
}

/** The rows of the table and of the Excel file, in the order shown: units, then strays, then building pictures. Each { cells, kind }. */
function ecRowsOf(view) {
  var rows = view.units.map(function (entry) {
    return { kind: 'unit', entry: entry, cells: ecCellTexts(entry, view.showBuilding) };
  });
  view.strays.forEach(function (group) {
    rows.push({ kind: 'stray', group: group, cells: ecStrayCellTexts(group, EC_GROUP_STRAY) });
  });
  view.buildingPictures.forEach(function (group) {
    rows.push({ kind: 'building', group: group, cells: ecStrayCellTexts(group, EC_GROUP_BUILDING) });
  });
  return rows;
}

/** "What we have": one line for each data type for the units of the scope. { label, text, loaded }. */
function ecSummary(view, importedAt, alarms) {
  var entries = view.scope;
  var count = function (test) {
    return entries.filter(test).length;
  };
  var unitCount = entries.length;
  var pointTotal = entries.reduce(function (sum, entry) {
    return sum + entry.pointCount;
  }, 0);
  var groupSeen = {};
  var groupCovered = 0;
  entries.forEach(function (entry) {
    if (groupSeen[entry.groupKey]) return;
    groupSeen[entry.groupKey] = true;
    if (
      view.built.groups[entry.groupKey].some(function (member) {
        return member.program.pictures.length > 0;
      })
    )
      groupCovered++;
  });
  var graphicUnits = count(function (entry) {
    return entry.graphic.pictures.length > 0;
  });
  var groupCount = Object.keys(groupSeen).length;
  var pictureCount = entries.reduce(function (sum, entry) {
    return sum + entry.graphic.pictures.length + entry.program.pictures.length + entry.schedule.pictures.length + entry.other.pictures.length;
  }, 0);
  var ofUnits = function (n) {
    return n + ' of ' + unitCount + ' units';
  };
  var setpointUnits = count(function (entry) {
    return entry.setpoints > 0;
  });
  var airflowUnits = count(function (entry) {
    return entry.airflowSetting;
  });
  var scheduleUnits = count(function (entry) {
    return entry.hasSchedule;
  });
  var trendEntries = entries.filter(function (entry) {
    return entry.trend;
  });
  var newestTrend = trendEntries.reduce(function (newest, entry) {
    return entry.trend.last !== null && (newest === null || entry.trend.last > newest) ? entry.trend.last : newest;
  }, null);
  var sequenceUnits = count(function (entry) {
    return entry.sequence;
  });
  var buildings = {};
  entries.forEach(function (entry) {
    buildings[_a36DetNorm(entry.building)] = true;
  });
  var alarmRows = (alarms || []).filter(function (alarm) {
    return buildings[_a36DetNorm(alarm.building)];
  });
  var newestAlarm = alarmRows.reduce(function (newest, alarm) {
    var at = alarm.ts ? new Date(alarm.ts).getTime() : NaN;
    return !isNaN(at) && (newest === null || at > newest) ? at : newest;
  }, null);
  return [
    { label: 'Points list', loaded: unitCount > 0, text: unitCount + ' units, ' + pointTotal.toLocaleString() + ' points' + (importedAt ? ', imported ' + ecDateText(new Date(importedAt).getTime()) : '') + (view.phantomCount ? '. ' + view.phantomCount + (view.phantomCount === 1 ? ' sub program (fan drive or duct) belongs' : ' sub programs (fan drive or duct) belong') + ' to another unit and ' + (view.phantomCount === 1 ? 'is' : 'are') + ' not listed' : '') },
    { label: 'Pictures', loaded: pictureCount > 0, text: 'Graphic for ' + ofUnits(graphicUnits) + '. Program for ' + groupCovered + ' of ' + groupCount + ' program groups' },
    { label: 'Set points', loaded: setpointUnits > 0, text: ofUnits(setpointUnits) },
    { label: 'Airflow settings', loaded: airflowUnits > 0, text: ofUnits(airflowUnits) },
    { label: 'Schedules', loaded: scheduleUnits > 0, text: ofUnits(scheduleUnits) },
    { label: 'Trends', loaded: trendEntries.length > 0, text: ofUnits(trendEntries.length) + (newestTrend !== null ? ', newest ' + ecDateText(newestTrend) : '') },
    { label: 'Sequences', loaded: sequenceUnits > 0, text: ofUnits(sequenceUnits) },
    { label: 'Alarms', loaded: alarmRows.length > 0, text: alarmRows.length.toLocaleString() + ' alarm records' + (newestAlarm !== null ? ', newest ' + ecDateText(newestAlarm) : '') },
  ];
}

/* ── draw ─────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** A picture cell: the text, as a link that opens the pictures when there are some. Part 2 puts its "Add" button beside this link. */
function ecPicCell(text, pictures, title) {
  if (!pictures.length) return _escHtml(text);
  _ecPicLists.push({ title: title, pictures: pictures });
  return '<a href="#" data-ec-pics="' + (_ecPicLists.length - 1) + '" title="Open the pictures" style="color:var(--green);font-weight:600">' + _escHtml(text) + '</a>';
}

function _ecStateHtml(text, pictures, title) {
  var take = text === 'Take';
  if (take) return '<span style="color:var(--amber);font-weight:600">Take</span>';
  return ecPicCell(text, pictures, title);
}

function _ecUnitRowHtml(row) {
  var entry = row.entry;
  var cells = row.cells;
  var name = entry.unit || entry.row.id;
  var td = function (html) {
    return '<td>' + html + '</td>';
  };
  var scheduleText = cells[6];
  return (
    '<tr style="content-visibility:auto;contain-intrinsic-size:auto 34px">' +
    td(_escHtml(cells[0])) +
    td('<a href="#" data-em-detail-row="' + _escHtml(entry.row.id) + '" title="Open the equipment details" style="color:var(--accent);text-decoration:none;font-weight:600">' + _escHtml(name) + '</a>') +
    td(_escHtml(cells[2])) +
    td(_escHtml(cells[3])) +
    td(_ecStateHtml(cells[4], entry.graphic.pictures, name + ': Graphic')) +
    td(entry.program.state === 'taken' ? ecPicCell(cells[5], entry.program.pictures, name + ': Program') : _ecStateHtml(cells[5], [], '')) +
    td(scheduleText === 'Take' ? _ecStateHtml('Take', [], '') : ecPicCell(scheduleText, entry.schedule.pictures, name + ': Schedule')) +
    td(ecPicCell(cells[7], entry.other.pictures, name + ': Other pictures')) +
    td(_escHtml(cells[8])) +
    td(_escHtml(cells[9])) +
    td(_escHtml(cells[10])) +
    td(entry.left.length ? '<span style="color:var(--amber);font-weight:600">' + _escHtml(cells[11]) + '</span>' : '<span style="color:var(--green);font-weight:600">Done</span>') +
    '</tr>'
  );
}

function _ecPictureRowHtml(row) {
  var cells = row.cells;
  var kinds = _ecSplitKinds(row.group.pictures);
  var td = function (html) {
    return '<td>' + html + '</td>';
  };
  var link = function (text, list, kind) {
    return list.length ? ecPicCell(text, list, row.group.name + ': ' + kind) : _escHtml(text);
  };
  return (
    '<tr>' +
    td(_escHtml(cells[0])) +
    td(_escHtml(cells[1])) +
    td(_escHtml(cells[2])) +
    td(_escHtml(cells[3])) +
    td(link(cells[4], kinds.graphic, 'Graphic')) +
    td(link(cells[5], kinds.program, 'Program')) +
    td(link(cells[6], kinds.schedule, 'Schedule')) +
    td(link(cells[7], kinds.other, 'Other pictures')) +
    td(_escHtml(cells[8])) +
    td(_escHtml(cells[9])) +
    td(_escHtml(cells[10])) +
    td(row.kind === 'stray' ? '<span style="color:var(--amber);font-weight:600">' + _escHtml(cells[11]) + '</span>' : '<span style="color:var(--green);font-weight:600">Done</span>') +
    '</tr>'
  );
}

function _ecSummaryHtml(lines) {
  return (
    '<div id="ec-summary" style="padding:8px 12px;border-bottom:1px solid var(--border);color:var(--text)">' +
    '<div style="font-weight:700;margin-bottom:4px">What we have</div>' +
    lines
      .map(function (line) {
        return (
          '<div data-ec-line="' + _escHtml(line.label) + '"><span style="font-weight:600">' + _escHtml(line.label) + ':</span> ' +
          (line.loaded ? _escHtml(line.text) : '<span style="color:var(--amber);font-weight:700">Not loaded</span>') +
          '</div>'
        );
      })
      .join('') +
    '</div>'
  );
}

function _ecControlsHtml() {
  var option = function (value, label) {
    return '<option value="' + value + '"' + (_ecShow === value ? ' selected' : '') + '>' + label + '</option>';
  };
  return (
    '<div style="display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--border);color:var(--text)">' +
    '<label for="ec-show" style="font-weight:600">Show</label>' +
    '<select id="ec-show" aria-label="Show" style="font-size:11px;padding:4px 8px;background:var(--s2);border:1px solid var(--border);color:var(--text);border-radius:4px;height:28px">' +
    option('all', 'All') + option('left', 'Still to get') + option('done', 'Done') +
    '</select>' +
    '<button id="ec-export" class="btn btn-ghost btn-sm" type="button" style="height:28px;font-size:11px">Export checklist (Excel)</button>' +
    '</div>'
  );
}

var _ecStyleAdded = false;
function _ecAddStyle() {
  if (_ecStyleAdded || !document.head) return;
  _ecStyleAdded = true;
  var style = document.createElement('style');
  style.textContent =
    '#ec-table{width:100%;table-layout:fixed;border-collapse:collapse;color:var(--text)}' +
    '#ec-table th,#ec-table td{padding:3px 5px;text-align:left;vertical-align:top;overflow-wrap:anywhere;word-break:break-word;white-space:normal}' +
    '#ec-table thead th{position:sticky;top:0;background:var(--s1);font-weight:600;z-index:11}' +
    '#ec-table tr.ec-band th{background:var(--s2);font-weight:700;position:static}' +
    '#ec-summary{font-size:12px;line-height:1.45}';
  document.head.appendChild(style);
}

function ecRenderChecklist(data, filters) {
  _emAttachNavDelegatedListeners();
  emSyncViewModeControls();
  _ecAddStyle();
  var wrap = document.getElementById('em-table-wrap');
  if (!wrap) return;
  var pid = window._emActivePid;
  var view = ecView(data, filters, _ecShow);
  _ecLastView = view;
  _ecPicLists = [];
  var alarmData = sget('en_alarms_' + pid, null);
  var lines = ecSummary(view, data.importedAt, alarmData && Array.isArray(alarmData.rows) ? alarmData.rows : []);
  var rows = ecRowsOf(view);
  var colgroup = '<colgroup>' + EC_COLUMN_WIDTHS.map(function (percent) { return '<col style="width:' + percent + '%">'; }).join('') + '</colgroup>';
  var head = '<thead><tr>' + EC_COLUMNS.map(function (label) { return '<th>' + _escHtml(label) + '</th>'; }).join('') + '</tr></thead>';
  var body = '';
  var band = '';
  rows.forEach(function (row) {
    var heading = row.kind === 'stray' ? EC_GROUP_STRAY : row.kind === 'building' ? EC_GROUP_BUILDING : '';
    if (heading && heading !== band) body += '<tr class="ec-band"><th colspan="' + EC_COLUMNS.length + '">' + _escHtml(heading) + '</th></tr>';
    band = heading;
    body += row.kind === 'unit' ? _ecUnitRowHtml(row) : _ecPictureRowHtml(row);
  });
  if (!rows.length) body = '<tr><td colspan="' + EC_COLUMNS.length + '">No units for these filters.</td></tr>';
  // Audit View and Raw View freeze their first three columns with one style element (emUpdateStickyOffsets); this table freezes none.
  var stickyStyle = document.getElementById('em-sticky-col-style');
  if (stickyStyle) stickyStyle.textContent = '';
  wrap.innerHTML = _ecSummaryHtml(lines) + _ecControlsHtml() + '<table id="ec-table">' + colgroup + head + '<tbody>' + body + '</tbody></table>';
  var left = view.scope.filter(function (entry) { return entry.left.length > 0; }).length;
  var countEl = document.getElementById('em-row-count');
  if (countEl) countEl.textContent = view.scope.length.toLocaleString() + ' units. ' + left.toLocaleString() + ' with pictures still to get.';
  emUpdateStatsPillsForRaw(
    view.scope.map(function (entry) {
      return entry.row;
    })
  );
}

/* ── Excel file ───────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** The sheet of the checklist: the same rows, columns and order as the table. header row frozen, filter arrows on. ExcelJS is passed in. */
function ecBuildWorkbook(ExcelJSLib, view) {
  var workbook = new ExcelJSLib.Workbook();
  var sheet = workbook.addWorksheet('Checklist', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.addRow(EC_COLUMNS);
  ecRowsOf(view).forEach(function (row) {
    sheet.addRow(row.cells);
  });
  sheet.getRow(1).font = { bold: true };
  EC_COLUMNS.forEach(function (label, index) {
    var column = sheet.getColumn(index + 1);
    column.width = Math.max(10, Math.round(EC_COLUMN_WIDTHS[index] * 2.2));
    column.alignment = { vertical: 'top', wrapText: true };
  });
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, sheet.rowCount), column: EC_COLUMNS.length } };
  return workbook;
}

function ecExportExcel() {
  var pid = window._emActivePid;
  var data = emLoadMatrix(pid);
  if (!data) return Promise.resolve();
  return chLoadLib('exceljs').then(
    function () {
      var view = ecView(data, _emFilters, _ecShow);
      return ecBuildWorkbook(ExcelJS, view)
        .xlsx.writeBuffer()
        .then(function (buffer) {
          var url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
          var link = document.createElement('a');
          link.href = url;
          link.download = 'equipment-checklist-' + pid + '.xlsx';
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          URL.revokeObjectURL(url);
          showToast('Exported ' + ecRowsOf(view).length + ' rows');
        });
    },
    function () {
      showToast('Excel library not loaded', 'error');
    }
  );
}

/* ── picture viewer ───────────────────────────────────────────────────────────────────────────────────────────────────── */

/** Shows the pictures of one cell. The files come from the site picture store (app/picture-folder.js); a picture it does not hold is named, never hidden. */
function ecOpenPictures(index) {
  var item = _ecPicLists[index];
  if (!item) return;
  var pid = window._emActivePid;
  var held = {};
  (typeof pictureStoreMerge === 'function' ? pictureStoreMerge(pid, []) : []).forEach(function (picture) {
    held[picture.name] = picture;
  });
  var old = document.getElementById('ec-viewer');
  if (old) old.remove();
  var figures = item.pictures
    .map(function (picture, i) {
      return (
        '<figure style="margin:0 0 14px"><div id="ec-pic-' + i + '" style="color:var(--text)">' +
        (held[picture.file] ? 'Loading the picture...' : 'This picture is not in the site picture store: ' + _escHtml(picture.file)) +
        '</div><figcaption style="color:var(--text);margin-top:4px">' + _escHtml(picture.file) + (picture.page ? ' (' + _escHtml(picture.page) + ')' : '') + '</figcaption></figure>'
      );
    })
    .join('');
  document.body.insertAdjacentHTML(
    'beforeend',
    '<div id="ec-viewer" class="modal-bg open"><div class="modal" style="width:900px;max-width:95vw"><div class="modal-hdr"><div class="modal-title">' + _escHtml(item.title) +
      '</div><button class="modal-x" type="button" data-ec-close aria-label="Close">&#10005;</button></div><div class="modal-body" style="max-height:80vh;overflow:auto">' + figures + '</div></div></div>'
  );
  item.pictures.forEach(function (picture, i) {
    if (!held[picture.file]) return;
    pictureFileOpen(held[picture.file]).then(function (file) {
      var box = document.getElementById('ec-pic-' + i);
      if (!box) return;
      if (!file) {
        box.textContent = 'This picture could not be read from the site picture store: ' + picture.file;
        return;
      }
      var url = URL.createObjectURL(file);
      box.innerHTML = '<img alt="' + _escHtml(picture.file) + '" style="max-width:100%" src="' + url + '">';
    });
  });
}

(function () {
  if (typeof document === 'undefined' || !document.addEventListener) return;
  document.addEventListener('click', function (event) {
    var target = event.target && event.target.closest ? event.target : null;
    if (!target) return;
    var link = target.closest('[data-ec-pics]');
    if (link) {
      event.preventDefault();
      ecOpenPictures(Number(link.getAttribute('data-ec-pics')));
      return;
    }
    var close = target.closest('[data-ec-close]') || (target.id === 'ec-viewer' ? target : null);
    if (close) {
      var viewer = document.getElementById('ec-viewer');
      if (viewer) viewer.remove();
      return;
    }
    if (target.closest('#ec-export')) ecExportExcel();
  });
  document.addEventListener('change', function (event) {
    var target = event.target;
    if (!target || target.id !== 'ec-show') return;
    _ecShow = target.value;
    var data = emLoadMatrix(window._emActivePid);
    if (data) emRenderTable(data, _emFilters);
  });
})();
