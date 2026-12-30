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
// file count the same rows.
// Part 2 (backlog 1637eac4): pictures go on units by hand (a dialog that lists the pictures of the site store that are on no unit) and by Claude Code
// (a picture list CSV, merged by faImportPictureList in app/facility-audit.js; each new entry waits for a look: check true). "Not needed" with a short
// reason is stored in en_audit_<pid>.checklist.notNeeded and read by ecBuild. Every change goes through faUpdate (the record is read again right
// before the save, one save for each user action). The picture files are in the one site store (app/picture-folder.js).

var EC_COLUMNS = ['Area', 'Unit', 'Type', 'Points', 'Graphic', 'Program', 'Schedule', 'Other pictures', 'Set points', 'Trends', 'Sequence', 'Still to get', 'Air handler'];
var EC_COLUMN_WIDTHS = [9, 9, 7, 6, 7, 9, 7, 6, 6, 9, 7, 9, 9]; // percent of the table width (fixed layout: the table never scrolls sideways)
var EC_GROUP_STRAY = 'On a picture, not in the points list';
var EC_GROUP_BUILDING = 'Building pictures';
// A graphic of a building or a floor (it names no unit): overview, floor plan, zone map, site plan, roof or penthouse plan, lighting map.
var EC_BUILDING_PAGE_RE = /overview|floor|\bplan\b|zone map|site|roof|penthouse|lighting map|\bmap\b|zone table|tables\)/i;
// A point name that holds an airflow setting of a box or fan: a minimum or maximum airflow, or an airflow set point.
var EC_AIRFLOW_SETTING_RE = /(min|max)(imum)?\W*(air\W*flow|cfm)|(air\W*flow|cfm)\W*(min|max)|air\W*flow\W*set\W*point|\bcfm\b.*set\W*point|set\W*point.*\bcfm\b/i;
var EC_AIR_KEY = 'en_bas_airsource_'; // + project id: the confirmed air handler of each terminal unit (app/air-source.js)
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

/** True when a picture of the list waits for a person's look (an import from a picture list marks it check: true). */
function _ecWaits(picture) {
  return picture.check === true;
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

/**
 * The pictures of each row, by the one picture to unit matcher. Units of one building can share a name (they are in other areas). An entry with a
 * location belongs only to the row with that location. An entry with no location whose unit name is on more than one row is no proof for any of
 * them: it is "unsure" on each of these rows until the user chooses the unit.
 * { byRow: Map row -> [picture], unsureByRow: Map row -> [picture], unsure: Set of pictures, sameNameCount: {building|name -> rows}, strays: [picture matched to no row] }.
 */
function _ecMatchPictures(rows, pictureMap) {
  var byBuilding = {};
  pictureMap.forEach(function (picture) {
    var key = _a36DetNorm(picture.building);
    (byBuilding[key] = byBuilding[key] || []).push(picture);
  });
  var sameNameCount = {};
  rows.forEach(function (row) {
    var unitKey = _a36DetNorm(row.building) + '|' + _a36DetNorm(row.equipName);
    sameNameCount[unitKey] = (sameNameCount[unitKey] || 0) + 1;
  });
  var matched = new Set();
  var unsure = new Set();
  var byRow = new Map();
  var unsureByRow = new Map();
  rows.forEach(function (row) {
    var list = byBuilding[_a36DetNorm(row.building)];
    if (!list || !row.equipName) return;
    var shared = sameNameCount[_a36DetNorm(row.building) + '|' + _a36DetNorm(row.equipName)] > 1;
    var ofRow = list.filter(function (picture) {
      return !picture.location || _a36DetNorm(picture.location) === _a36DetNorm(row.bacnetLocation);
    });
    var proof = shared
      ? ofRow.filter(function (picture) {
          return !!picture.location;
        })
      : ofRow;
    var notProof = shared
      ? ofRow.filter(function (picture) {
          return !picture.location;
        })
      : [];
    // A unit that WebCTRL renamed keeps its earlier names (row.formerNames, set by the backup import): a picture saved under the old name still finds the row.
    var unitNames = [row.equipName].concat(row.formerNames || [], row.webctrlName ? [row.webctrlName] : []);
    var found = proof.length ? _a36DetPickPictures(proof, [row.building], unitNames, null, { limit: proof.length }) : [];
    var foundUnsure = notProof.length ? _a36DetPickPictures(notProof, [row.building], unitNames, null, { limit: notProof.length }) : [];
    if (found.length) byRow.set(row, found);
    if (foundUnsure.length) unsureByRow.set(row, foundUnsure);
    found.concat(foundUnsure).forEach(function (picture) {
      matched.add(picture);
    });
    foundUnsure.forEach(function (picture) {
      unsure.add(picture);
    });
  });
  // The matcher keeps one picture of a file in one call, so a file that two entries list is matched once; a picture of the list is a stray
  // only when no row matched its building, unit name and location.
  var pictureFileKey = function (picture) {
    return _a36DetNorm(picture.building) + '|' + _a36DetNorm(picture.equipName) + '|' + _a36DetNorm(picture.location) + '|' + picture.file;
  };
  var matchedFiles = {};
  matched.forEach(function (picture) {
    matchedFiles[pictureFileKey(picture)] = true;
  });
  var strays = pictureMap.filter(function (picture) {
    return !matched.has(picture) && !matchedFiles[pictureFileKey(picture)];
  });
  return { byRow: byRow, unsureByRow: unsureByRow, unsure: unsure, sameNameCount: sameNameCount, strays: strays };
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
 * Entry: { row, building, area, hasLocation, locationMissing (this unit has no WebCTRL path and others of the project have one), unit, type, pointCount, noReading, graphic, program, schedule, other (each { pictures }, program also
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
  var notNeededOf = input.notNeeded || {}; // { "<row id>|<kind>": { reason, by, at } }, stored by the user in the Take dialog
  var trendIndex = _ecTrendIndex(input.trendBuildings);
  var trendBuildingCache = {};
  var groups = {};
  var projectHasLocations = rows.some(function (row) {
    return !!row.bacnetLocation;
  });
  var entries = rows.map(function (row) {
    var kinds = _ecSplitKinds(matched.byRow.get(row) || []);
    var unsureKinds = _ecSplitKinds(matched.unsureByRow.get(row) || []);
    var sameNameCount = matched.sameNameCount[_a36DetNorm(row.building) + '|' + _a36DetNorm(row.equipName)] || 1;
    var location = row.bacnetLocation || '';
    var area = location ? BasDiff.areaParts(location).join(' / ') : '';
    var key = auditCoverageGroupKey(row, rows);
    var entry = {
      row: row,
      building: row.building || '',
      area: area,
      hasLocation: !!location,
      locationMissing: !location && projectHasLocations,
      unit: row.equipName || row.id || '',
      type: emFormatEquipTypeLabel(row) || '',
      pointCount: emRowPointCount(row),
      noReading: ecNoReadingCount(row),
      sameNameCount: sameNameCount, // rows of this building with this unit name (more than 1: a picture of this unit holds the location)
      // unsure = entries with no location whose unit name is on more than one row: shown as pictures to check, no proof for this unit
      graphic: { pictures: kinds.graphic, unsure: unsureKinds.graphic },
      program: { pictures: kinds.program, unsure: unsureKinds.program, state: 'take', sameAs: '', groupSize: 1 },
      schedule: { pictures: kinds.schedule, unsure: unsureKinds.schedule, needed: auditCoverageScheduleNeeded(row, rows) },
      other: { pictures: kinds.other, unsure: unsureKinds.other },
      notNeeded: { graphic: notNeededOf[row.id + '|graphic'] || null, program: notNeededOf[row.id + '|program'] || null, schedule: notNeededOf[row.id + '|schedule'] || null },
      waiting: kinds.graphic.concat(kinds.program, kinds.schedule, kinds.other).filter(_ecWaits).length + (matched.unsureByRow.get(row) || []).length, // pictures that wait for a look (counted as taken) and pictures to check
      setpoints: auditCoverageSetpointCount(row),
      airflowSetting: Object.keys(_ecPoints(row)).some(function (name) {
        return EC_AIRFLOW_SETTING_RE.test(name);
      }),
      hasSchedule: !!(row.existingSchedule && row.existingSchedule.rawText),
      trend: _ecTrendOf(row, trendIndex, trendBuildingCache),
      // The air handler is a confirmed link (AirSource.airHandlerOf, the one owner). airRelevant: a terminal unit (a box, or any unit with Air Source points, or any unit with a link).
      air: AirSource.airHandlerOf(row, input.airLinks),
      backup: BasBackup.factsOf(input.backup, row.id), // the WebCTRL backup facts of this row (app/bas-backup.js): null when no backup holds it
      airRelevant: !!EC_BOX_CATEGORIES[row.category] || AirSource.hasAirSourcePoints(row) || !!AirSource.airHandlerOf(row, input.airLinks),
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
      return entry.program.pictures.length > 0 || (entry.backup && entry.backup.logic > 0);
    })[0];
    var cover =
      withPictures ||
      members.filter(function (entry) {
        return !entry.notNeeded.program;
      })[0] ||
      members[0];
    members.forEach(function (entry) {
      entry.program.groupSize = members.length;
      if (entry.program.pictures.length) entry.program.state = 'taken';
      else if (entry.backup && entry.backup.logic > 0) entry.program.state = 'backup'; // a logic picture of the WebCTRL backup: the program picture is not still to get
      else if (entry.notNeeded.program) entry.program.state = 'notNeeded';
      else if (entry === cover) entry.program.state = 'take';
      else {
        entry.program.state = 'same';
        entry.program.sameAs = ecUnitWithPlace(cover, entry);
      }
    });
  });
  entries.forEach(function (entry) {
    if (!entry.graphic.pictures.length && !entry.notNeeded.graphic) entry.left.push('Graphic picture');
    if (entry.program.state === 'take') entry.left.push(entry.program.groupSize > 1 ? 'Program picture (covers ' + entry.program.groupSize + ' units)' : 'Program picture');
    if (entry.schedule.needed && !entry.schedule.pictures.length && !entry.notNeeded.schedule) entry.left.push('Schedule picture');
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
    unsure: matched.unsure,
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
  if (entry.notNeeded.schedule) return 'notNeeded';
  return entry.schedule.needed ? 'take' : 'notNeeded';
}

function ecDateText(milliseconds) {
  return milliseconds === null || milliseconds === undefined
    ? ''
    : new Date(milliseconds).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

/** The area of a unit, with its building when showBuilding. A project with no WebCTRL path at all shows the building only: the "What we have" block says it once. */
function ecAreaText(entry, showBuilding) {
  if (!entry.hasLocation && !entry.locationMissing) return entry.building;
  var area = entry.hasLocation ? entry.area || 'Building level' : 'No WebCTRL location';
  return showBuilding && entry.building ? entry.building + ' / ' + area : area;
}

/** The text of a picture cell: "Taken (2)", and "Check (1)" for the pictures that wait for a look ("Taken (2), Check (1)" when both). */
function _ecTakenText(pictures) {
  var waiting = pictures.filter(_ecWaits).length;
  var parts = [];
  if (pictures.length - waiting) parts.push('Taken (' + (pictures.length - waiting) + ')');
  if (waiting) parts.push('Check (' + waiting + ')');
  return parts.join(', ');
}

/** The text of the pictures to check of a cell: no proof for this unit, its name is on more than one unit. */
function _ecUnsureText(count, sameNameCount) {
  return 'Check (' + count + '): ' + sameNameCount + ' units have this name';
}

/** One picture cell of a unit: the proof pictures text, then the pictures to check; the other text (proofText undefined) only when the cell has no picture at all. */
function _ecPicturesCell(entry, kind, proofText, otherText) {
  var unsure = entry[kind].unsure;
  var unsureText = unsure.length ? _ecUnsureText(unsure.length, entry.sameNameCount) : '';
  if (entry[kind].pictures.length) return [proofText, unsureText].filter(Boolean).join(', ');
  return unsureText || otherText;
}

/** The text of the backup pictures of a cell: "Backup (3)". '' when the backup holds none. A graphic of the backup has no live values, so it never removes "Graphic picture" from "Still to get". */
function _ecBackupText(entry, kind) {
  var count = entry.backup ? (kind === 'graphic' ? entry.backup.graphics : entry.backup.logic) : 0;
  return count ? 'Backup (' + count + ')' : '';
}

/** The text of the Graphic or Program cell without the backup pictures. */
function _ecMainCellText(entry, kind) {
  if (kind === 'graphic') return _ecPicturesCell(entry, 'graphic', _ecTakenText(entry.graphic.pictures), entry.notNeeded.graphic ? 'Not needed' : 'Take');
  if (entry.program.state === 'backup' && !entry.program.pictures.length) return _ecPicturesCell(entry, 'program', '', '');
  return _ecPicturesCell(entry, 'program', _ecTakenText(entry.program.pictures), entry.program.state === 'same' ? 'Same as ' + entry.program.sameAs : entry.program.state === 'notNeeded' ? 'Not needed' : 'Take');
}

/** The main text and the backup text of a cell as one text (the table links the two parts apart; the Excel file holds this text). */
function _ecJoinBackup(entry, kind) {
  return [_ecMainCellText(entry, kind), _ecBackupText(entry, kind)].filter(Boolean).join(', ');
}

/** The text of the 13 cells of a unit row (the table shows it, the Excel file holds it). */
function ecCellTexts(entry, showBuilding) {
  var trend = entry.trend
    ? entry.trend.points + (entry.trend.points === 1 ? ' point, ' : ' points, ') + ecDateText(entry.trend.first) + ' to ' + ecDateText(entry.trend.last) + (entry.trend.missing.length ? '. VAV Check needs: ' + entry.trend.missing.join(', ') : '')
    : 'None';
  if (entry.backup && entry.backup.trendPoints !== null) trend += '. ' + entry.backup.trendPoints.toLocaleString() + ' in WebCTRL'; // the count of the WebCTRL backup (app/bas-backup.js); the date is in the summary line
  return [
    ecAreaText(entry, showBuilding),
    entry.unit,
    entry.type,
    String(entry.pointCount) + (entry.noReading ? ' (' + entry.noReading + ' with no reading)' : ''),
    _ecJoinBackup(entry, 'graphic'),
    _ecJoinBackup(entry, 'program'),
    _ecPicturesCell(entry, 'schedule', _ecTakenText(entry.schedule.pictures), { take: 'Take', notNeeded: 'Not needed' }[ecScheduleState(entry)] || 'Not needed'),
    _ecPicturesCell(entry, 'other', _ecTakenText(entry.other.pictures), 'None'),
    entry.setpoints ? String(entry.setpoints) : 'None in the points list',
    trend,
    entry.sequence ? 'Read' : 'Not read',
    entry.left.length ? entry.left.join(', ') : entry.waiting ? 'Check the picture' : 'Done',
    entry.airRelevant ? (entry.air ? 'Fed by ' + entry.air.source : AirSource.NOT_KNOWN) : '-',
  ];
}

/** The text of the 13 cells of a picture row (a unit named on a picture only, or a building picture). */
function ecStrayCellTexts(group, label) {
  var kinds = _ecSplitKinds(group.pictures);
  var cell = function (list) {
    return list.length ? _ecTakenText(list) : '-';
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
    '-',
  ];
}

/**
 * What the view shows now: the built list, the toolbar and tree filters (emFilterRows, the one filter), then the Show filter.
 * Returns { built, scope (entries after the toolbar filters: the "What we have" block counts these), units (entries after Show), strays, buildingPictures, showBuilding }.
 */
function ecView(data, filters, show) {
  var pid = window._emActivePid;
  var auditRecord = faLoad(pid);
  var pictureMap = auditRecord.pictureMap;
  var notNeeded = (auditRecord.checklist && auditRecord.checklist.notNeeded) || null; // the same object until a "Not needed" change (the cache key)
  var trendBuildings = btGetData(pid).buildings;
  var airLinks = sget(EC_AIR_KEY + pid, null);
  var backup = sget(BasBackup.KEY_PREFIX + pid, null);
  var cacheKey = [pid, data.rows, pictureMap, trendBuildings, sget('en_auditseq_' + pid, null), notNeeded, airLinks, backup];
  var built = _ecCache && _ecCache.key.length === cacheKey.length && _ecCache.key.every(function (part, i) { return part === cacheKey[i]; }) ? _ecCache.built : null;
  if (!built) {
    built = ecBuild({ pid: pid, rows: data.rows || [], pictureMap: pictureMap, trendBuildings: trendBuildings, notNeeded: notNeeded, airLinks: airLinks, backup: backup });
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
    waiting: pictureMap.filter(_ecWaits).length, // pictures of the whole list that wait for a look
    unitChoice: pictureMap.filter(function (picture) {
      return built.unsure.has(picture) && !_ecWaits(picture);
    }).length, // pictures of the list with no location whose unit name is on more than one unit: the user chooses the unit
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
  var areaUnits = count(function (entry) {
    return entry.hasLocation;
  });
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
  var backupTrendUnits = entries.filter(function (entry) {
    return entry.backup && entry.backup.trendPoints !== null;
  });
  var sequenceUnits = count(function (entry) {
    return entry.sequence;
  });
  var airUnits = entries.filter(function (entry) {
    return entry.airRelevant;
  });
  var airKnown = airUnits.filter(function (entry) {
    return entry.air;
  }).length;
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
    { label: 'WebCTRL areas', loaded: areaUnits > 0, text: ofUnits(areaUnits) },
    { label: 'Pictures', loaded: pictureCount > 0, text: 'Graphic for ' + ofUnits(graphicUnits) + '. Program for ' + groupCovered + ' of ' + groupCount + ' program groups' },
    { label: 'Set points', loaded: setpointUnits > 0, text: ofUnits(setpointUnits) },
    { label: 'Airflow settings', loaded: airflowUnits > 0, text: ofUnits(airflowUnits) },
    { label: 'Schedules', loaded: scheduleUnits > 0, text: ofUnits(scheduleUnits) },
    { label: 'Trends', loaded: trendEntries.length > 0 || backupTrendUnits.length > 0, text: ofUnits(trendEntries.length) + (newestTrend !== null ? ', newest ' + ecDateText(newestTrend) : '') + (backupTrendUnits.length ? '. WebCTRL has trend points on ' + ofUnits(backupTrendUnits.filter(function (entry) { return entry.backup.trendPoints > 0; }).length) + ' (backup of ' + backupTrendUnits.reduce(function (newest, entry) { return newest === null || entry.backup.backupDate > newest.backupDate ? entry.backup : newest; }, null).dateText + ')' : '') },
    { label: 'Air handlers', loaded: airUnits.length > 0, text: 'Known for ' + airKnown + ' of ' + airUnits.length + ' terminal units. Not known for ' + (airUnits.length - airKnown) },
    { label: 'Sequences', loaded: sequenceUnits > 0, text: ofUnits(sequenceUnits) },
    { label: 'Alarms', loaded: alarmRows.length > 0, text: alarmRows.length.toLocaleString() + ' alarm records' + (newestAlarm !== null ? ', newest ' + ecDateText(newestAlarm) : '') },
  ];
}

/* ── draw ─────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

var EC_KIND_LABEL = { graphic: 'Graphic', program: 'Program', schedule: 'Schedule', other: 'Other picture' };
var EC_LINK_STYLE = 'font-weight:600;text-decoration:underline';

/** A picture cell: the text, as a link that opens the pictures (the viewer). context = { rowId, kind } for the cell of a unit (the viewer then offers Remove and Add more). Amber when a picture waits for a look. */
function ecPicCell(text, pictures, title, context) {
  if (!pictures.length) return _escHtml(text);
  _ecPicLists.push({ title: title, pictures: pictures, rowId: context ? context.rowId : null, kind: context ? context.kind : null });
  var color = pictures.some(_ecWaits) ? 'var(--amber)' : 'var(--green)';
  return '<a href="#" data-ec-pics="' + (_ecPicLists.length - 1) + '" title="Open the pictures" style="color:' + color + ';font-weight:600">' + _escHtml(text) + '</a>';
}

/** The link that opens the Take dialog of one cell of a unit. */
function _ecTakeLink(entry, kind, text, color, title) {
  return '<a href="#" data-ec-take="' + _escHtml(entry.row.id) + '" data-ec-kind="' + kind + '" title="' + _escHtml(title) + '" style="color:' + color + ';' + EC_LINK_STYLE + '">' + _escHtml(text) + '</a>';
}

/** The cell Graphic, Program, Schedule or Other pictures of a unit row. */
function _ecKindCellHtml(entry, kind, text, name) {
  var pictures = entry[kind].pictures.concat(entry[kind].unsure);
  var label = EC_KIND_LABEL[kind];
  if (kind === 'program' && entry.program.state === 'same' && !pictures.length) return _escHtml(text);
  if (pictures.length) {
    var link = ecPicCell(text, pictures, name + ': ' + label, { rowId: entry.row.id, kind: kind });
    return kind === 'other' ? link + ' ' + _ecTakeLink(entry, kind, 'Add', 'var(--accent)', 'Add pictures to ' + name) : link;
  }
  if (kind === 'other') return _escHtml(text) + ' ' + _ecTakeLink(entry, kind, 'Add', 'var(--accent)', 'Add pictures to ' + name);
  var notNeeded = entry.notNeeded[kind];
  if (notNeeded) return _ecTakeLink(entry, kind, 'Not needed', 'var(--text)', 'Not needed: ' + notNeeded.reason + '. Click to change.');
  if (text === 'Take') return _ecTakeLink(entry, kind, 'Take', 'var(--amber)', 'Choose the ' + label.toLowerCase() + ' picture for ' + name);
  return _escHtml(text); // "Not needed" by the type of the unit (no schedule)
}

/** The link of the backup pictures of a cell: "Backup (3)". It opens the pictures from the reader of this PC; on another computer it says where they open. */
function _ecBackupLinkHtml(entry, kind, name) {
  var text = _ecBackupText(entry, kind);
  if (!text) return '';
  var title = 'WebCTRL backup of ' + entry.backup.dateText + (kind === 'graphic' ? ': a picture of the page, no live values' : ': the control program of the unit');
  return (
    (_ecMainCellText(entry, kind) ? ', ' : '') +
    '<a href="#" data-bk-pictures="' + _escHtml(entry.row.id) + '" data-bk-kind="' + kind + '" data-bk-unit="' + _escHtml(name) + '" title="' + _escHtml(title) + '" style="color:var(--accent);font-weight:600;text-decoration:underline">' + _escHtml(text) + '</a>'
  );
}

/** Under the unit name: the control program and the occupancy sensor units of the WebCTRL backup, with its date in the title. */
function _ecBackupFactsHtml(entry) {
  if (!entry.backup) return '';
  var lines = [];
  if (entry.backup.program) lines.push('Program ' + entry.backup.program);
  if (entry.backup.occupancy.length) lines.push('Occupancy sensor units: ' + entry.backup.occupancy.length);
  if (!lines.length) return '';
  return '<div title="WebCTRL backup, ' + _escHtml(entry.backup.dateText) + '" style="font-size:10px;color:var(--text3);font-weight:400">' + lines.map(_escHtml).join('<br>') + '</div>';
}

function _ecUnitRowHtml(row) {
  var entry = row.entry;
  var cells = row.cells;
  var name = entry.unit || entry.row.id;
  var td = function (html) {
    return '<td>' + html + '</td>';
  };
  var leftColor = entry.left.length || entry.waiting ? 'var(--amber)' : 'var(--green)';
  return (
    '<tr style="content-visibility:auto;contain-intrinsic-size:auto 34px">' +
    td(_escHtml(cells[0])) +
    td('<a href="#" data-em-detail-row="' + _escHtml(entry.row.id) + '" title="Open the equipment details" style="color:var(--accent);text-decoration:none;font-weight:600">' + _escHtml(name) + '</a>' + _ecBackupFactsHtml(entry)) +
    td(_escHtml(cells[2])) +
    td(_escHtml(cells[3])) +
    td(_ecKindCellHtml(entry, 'graphic', _ecMainCellText(entry, 'graphic'), name) + _ecBackupLinkHtml(entry, 'graphic', name)) +
    td(_ecKindCellHtml(entry, 'program', _ecMainCellText(entry, 'program'), name) + _ecBackupLinkHtml(entry, 'program', name)) +
    td(_ecKindCellHtml(entry, 'schedule', cells[6], name)) +
    td(_ecKindCellHtml(entry, 'other', cells[7], name)) +
    td(_escHtml(cells[8])) +
    td(_escHtml(cells[9])) +
    td(_escHtml(cells[10])) +
    td('<span style="color:' + leftColor + ';font-weight:600">' + _escHtml(cells[11]) + '</span>') +
    td(_ecAirCellHtml(entry, cells[12])) +
    '</tr>'
  );
}

/** The Air handler cell of a unit: for a terminal unit the text is a link that opens the choice of the air handlers of the same building. */
function _ecAirCellHtml(entry, text) {
  if (!entry.airRelevant) return _escHtml(text);
  var color = entry.air ? 'var(--accent)' : 'var(--amber)';
  var title = (entry.air ? 'Confirmed' + (entry.air.by ? ' by ' + entry.air.by : '') + (entry.air.at ? ' on ' + ecDateText(new Date(entry.air.at).getTime()) : '') + (entry.air.from ? ' (' + entry.air.from + ')' : '') : 'The air handler of this unit is not known') + '. Click to choose or correct it.';
  return '<a href="#" data-ec-air="' + _escHtml(entry.row.id) + '" title="' + _escHtml(title) + '" style="color:' + color + ';font-weight:600;text-decoration:underline">' + _escHtml(text) + '</a>';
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
    td(_escHtml(cells[12])) +
    '</tr>'
  );
}

function _ecSummaryHtml(lines) {
  return (
    '<div id="ec-summary" style="padding:8px 12px;border-bottom:1px solid var(--border);color:var(--text)">' +
    '<div style="font-weight:700;margin-bottom:4px">What we have</div><div class="ec-lines">' +
    lines
      .map(function (line) {
        return (
          '<div data-ec-line="' + _escHtml(line.label) + '"><span style="font-weight:600">' + _escHtml(line.label) + ':</span> ' +
          (line.loaded ? _escHtml(line.text) : '<span style="color:var(--amber);font-weight:700">Not loaded</span>') +
          '</div>'
        );
      })
      .join('') +
    '</div></div>'
  );
}

/** The line above the table when pictures from a picture list wait for a look. */
function _ecWaitingHtml(count, unitChoiceCount) {
  if (!count && !unitChoiceCount) return '';
  var choice = unitChoiceCount ? unitChoiceCount + (unitChoiceCount === 1 ? ' picture is on a unit name that other units have too' : ' pictures are on a unit name that other units have too') + ': choose the unit' : '';
  return (
    '<div id="ec-waiting" style="display:flex;align-items:center;gap:10px;padding:8px 12px;border-bottom:1px solid var(--border);color:var(--text)">' +
    '<span style="color:var(--amber);font-weight:700">' +
    [count ? count + (count === 1 ? ' picture from Claude Code waits' : ' pictures from Claude Code wait') + ' for your look' : '', choice].filter(Boolean).join('. ') +
    '</span>' +
    '<button id="ec-review-btn" class="btn btn-ghost btn-sm" type="button" style="height:28px;font-size:11px">Look at them</button>' +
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
    '<label class="btn btn-ghost btn-sm" style="height:28px;font-size:11px;display:inline-flex;align-items:center;cursor:pointer" title="Add the pictures that Claude Code put on units. Nothing you made is changed.">Import picture list (CSV)<input type="file" id="ec-csv" accept=".csv" style="display:none"></label>' +
    '<label class="btn btn-ghost btn-sm" style="height:28px;font-size:11px;display:inline-flex;align-items:center;cursor:pointer" title="Read the air handler of each unit from a CSV or Excel file. You see what changes first. Nothing is saved until you confirm.">Import air handlers<input type="file" id="ec-air-file" accept=".csv,.xlsx,.xls" style="display:none"></label>' +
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
    '#ec-summary{font-size:12px;line-height:1.45}' +
    '#ec-summary .ec-lines{columns:3 330px;column-gap:24px}' +
    '#ec-summary .ec-lines>div{break-inside:avoid}';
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
  var backupLine = BasBackup.summaryLine(pid, view.scope.map(function (entry) { return entry.row; }));
  if (backupLine.loaded) lines.push({ label: 'WebCTRL backup', loaded: true, text: backupLine.text });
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
  wrap.innerHTML = _ecSummaryHtml(lines) + _ecWaitingHtml(view.waiting, view.unitChoice) + _ecControlsHtml() + '<table id="ec-table">' + colgroup + head + '<tbody>' + body + '</tbody></table>';
  var left = view.scope.filter(function (entry) { return entry.left.length > 0; }).length;
  var countEl = document.getElementById('em-row-count');
  if (countEl) countEl.textContent = view.scope.length.toLocaleString() + ' units. ' + left.toLocaleString() + ' with pictures still to get.';
  emUpdateStatsPillsForRaw(
    view.scope.map(function (entry) {
      return entry.row;
    }),
    emPointTotal(emFilterRows(data.rows || [], filters || {}).filter(emIsPhantomRow)).total // the points of the sub programs: the facts line says they are left out
  );
}

/* ── Excel file ───────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** The sheet of the checklist: the same rows, columns and order as the table. header row frozen, filter arrows on. ExcelJS is passed in. */
function ecBuildWorkbook(ExcelJSLib, view) {
  var workbook = new ExcelJSLib.Workbook();
  var sheet = workbook.addWorksheet('Checklist', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.addRow(EC_COLUMNS);
  ecRowsOf(view).forEach(function (row) {
    // A "Not needed" that the user chose says its reason in the file (the table shows it as hover text).
    var cells = row.cells.slice();
    if (row.kind === 'unit') {
      [['graphic', 4], ['program', 5], ['schedule', 6]].forEach(function (pair) {
        var info = row.entry.notNeeded[pair[0]];
        if (info && cells[pair[1]] === 'Not needed') cells[pair[1]] = 'Not needed: ' + info.reason;
      });
    }
    sheet.addRow(cells);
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

/* ── air handlers: choose or correct one, import a list ──────────────────────────────────────────────────────────────── */
// The link of a unit is saved in en_bas_airsource_<pid> (AirSource.withLinks, one sset for each action, the store is read again right before the save).
// Opening the page or a dialog saves nothing.

var _ecAirImport = null; // { pid, fileName, lines }: the file read, waiting for the confirm
var _ecAirChoice = null; // { pid, rowId }

/** "Building / Area / Unit": a unit with its building, area and room (the unit name holds the room). */
function _ecAirRowLabel(row) {
  var area = row.bacnetLocation ? BasDiff.areaParts(row.bacnetLocation).join(' / ') : '';
  return [row.building, area, row.equipName].filter(Boolean).join(' / ');
}

function _ecAirDialogHtml(id, title, body, foot, width) {
  return (
    '<div id="' + id + '" class="modal-bg open" style="z-index:1200"><div class="modal" style="width:' + (width || 760) + 'px;max-width:95vw;max-height:90vh;overflow:hidden">' +
    '<div class="modal-hdr"><div class="modal-title">' + _escHtml(title) + '</div></div>' +
    '<div class="modal-body" style="padding:14px 20px;flex:1 1 auto;min-height:0;overflow:auto">' + body + '</div>' +
    '<div style="display:flex;gap:8px;justify-content:flex-end;padding:12px 20px;border-top:1px solid var(--border)">' + foot + '</div></div></div>'
  );
}

function _ecAirShow(id, html) {
  var old = document.getElementById(id);
  if (old) old.remove();
  document.body.insertAdjacentHTML('beforeend', html);
}

function ecAirCancel() {
  _ecAirChoice = null;
  _ecAirImport = null;
  ['ec-air-dialog', 'ec-air-import'].forEach(function (id) {
    var box = document.getElementById(id);
    if (box) box.remove();
  });
}

/** The choice of the air handler of one unit: the air handlers of the SAME building, and "Not known" (clears the link). */
function ecAirChoiceOpen(rowId) {
  var pid = window._emActivePid;
  var matrix = emLoadMatrix(pid);
  var rows = (matrix && matrix.rows) || [];
  var row = rows.filter(function (candidate) {
    return candidate.id === rowId;
  })[0];
  if (!row) return;
  var link = AirSource.airHandlerOf(row, sget(EC_AIR_KEY + pid, null));
  var building = AirSource.buildingOfRow(row);
  var names = AirSource.airHandlerNames(rows, function (other) {
    return AirSource.buildingOfRow(other) === building;
  });
  var outside = !!link && names.indexOf(link.source) < 0; // a saved air handler that is not an air handler of the points list of this building
  if (outside) names.push(link.source);
  _ecAirChoice = { pid: pid, rowId: rowId };
  var option = function (value, label, selected) {
    return '<option value="' + _escHtml(value) + '"' + (selected ? ' selected' : '') + '>' + _escHtml(label) + '</option>';
  };
  var now = link
    ? 'Now: fed by ' + link.source + (link.by || link.at ? ', confirmed' + (link.by ? ' by ' + link.by : '') + (link.at ? ' on ' + ecDateText(new Date(link.at).getTime()) : '') : '') + (link.from ? ' (' + link.from + ')' : '') + '.'
    : 'Now: the air handler is not known.';
  var body =
    '<p style="margin:0 0 8px;color:var(--text)"><b>' + _escHtml(_ecAirRowLabel(row)) + '</b></p>' +
    '<p style="margin:0 0 8px;color:var(--text)">' + _escHtml(now) + '</p>' +
    '<p style="margin:0 0 8px;color:var(--text)">Choose the air handler that the WebCTRL graphic of this unit shows. Only the air handlers of ' + _escHtml(building || 'this building') + ' are listed. "Not known" removes the link.</p>' +
    '<select id="ec-air-select" aria-label="Air handler" style="font-size:12px;padding:4px 8px;background:var(--s2);border:1px solid var(--border);color:var(--text);border-radius:4px;max-width:100%">' +
    option('', 'Not known', !link) +
    names.map(function (name) { return option(name, name + (outside && name === link.source ? ' (not an air handler of this building in the points list)' : ''), !!link && link.source === name); }).join('') +
    '</select>' +
    (names.length ? '' : '<p style="margin:8px 0 0;color:var(--amber)">The points list has no air handler for this building.</p>');
  _ecAirShow(
    'ec-air-dialog',
    _ecAirDialogHtml('ec-air-dialog', 'Air handler of the unit', body, '<button type="button" class="btn btn-ghost btn-sm" data-ec-air-cancel>Cancel</button><button type="button" class="btn btn-ghost btn-sm" data-ec-air-save style="font-weight:700">Save</button>')
  );
}

function ecAirChoiceSave() {
  var choice = _ecAirChoice;
  var select = document.getElementById('ec-air-select');
  if (!choice || !select) return;
  var source = select.value;
  var store = sget(EC_AIR_KEY + choice.pid, null); // read now: a change of the other user since the dialog opened is kept
  var change = {};
  change[choice.rowId] = source ? { source: source, from: 'Chosen in the Checklist' } : null;
  var matrix = emLoadMatrix(choice.pid);
  var row = ((matrix && matrix.rows) || []).filter(function (candidate) { return candidate.id === choice.rowId; })[0];
  var before = row ? AirSource.airHandlerOf(row, store) : null;
  if ((before ? before.source : '') === source) return ecAirCancel();
  Promise.resolve(sset(EC_AIR_KEY + choice.pid, AirSource.withLinks(store, change, _faWho(), new Date().toISOString()))).then(
    function () {
      ecAirCancel();
      _ecRefresh();
      showToast(source ? 'Air handler saved: ' + source : 'Air handler cleared', 'success');
    },
    function () {
      showToast('The air handler could not be saved', 'error');
    }
  );
}

/** Read the chosen CSV or Excel file and show what it would change. Nothing is saved here. */
function ecAirImportChoose(input) {
  var file = input && input.files && input.files[0];
  if (!file) return;
  input.value = '';
  var pid = window._emActivePid;
  var fileName = file.name || 'air handler list';
  var isCsv = /\.csv$/i.test(fileName);
  var reader = new FileReader();
  reader.onload = async function () {
    var table;
    try {
      if (isCsv) table = csvParseText(reader.result);
      else {
        await chLoadLib('xlsx');
        var workbook = XLSX.read(reader.result, { type: 'array' });
        table = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1, defval: '' });
      }
    } catch (e) {
      return showToast('The file could not be read', 'error');
    }
    var read = AirSource.readImportRows(table);
    if (read.error) return showToast(read.error, 'error');
    _ecAirImport = { pid: pid, fileName: fileName, lines: read.lines };
    ecAirImportShow();
  };
  if (isCsv) reader.readAsText(file);
  else reader.readAsArrayBuffer(file);
}

function _ecAirImportPlan(pending) {
  var matrix = emLoadMatrix(pending.pid);
  var project = (sget('en_projects', []) || []).filter(function (candidate) {
    return String(candidate.id) === String(pending.pid);
  })[0];
  return AirSource.planImport((matrix && matrix.rows) || [], sget(EC_AIR_KEY + pending.pid, null), pending.lines, 'Import air handlers: ' + pending.fileName, project ? project.name : '');
}

function ecAirImportShow() {
  var pending = _ecAirImport;
  if (!pending) return;
  var plan = _ecAirImportPlan(pending);
  var block = function (text) {
    return '<p style="margin:0 0 8px;color:var(--text)">' + text + '</p>';
  };
  var list = function (attribute, items) {
    return items.length ? '<ul ' + attribute + ' style="margin:0 0 8px 18px;max-height:180px;overflow:auto;color:var(--text)">' + items.map(function (text) { return '<li>' + _escHtml(text) + '</li>'; }).join('') + '</ul>' : '';
  };
  var changeCount = plan.added.length + plan.changed.length;
  var body =
    block('The file <b>' + _escHtml(pending.fileName) + '</b> has ' + pending.lines.length + (pending.lines.length === 1 ? ' line.' : ' lines.')) +
    block('<b>New: ' + plan.added.length + '.</b> A unit with no air handler saved yet gets one.') +
    block('<b>Changed: ' + plan.changed.length + '.</b> ' + (plan.changed.length ? 'The air handler that is saved now is replaced. Old value, then new value:' : 'No saved air handler is replaced.')) +
    list('data-ec-air-changed', plan.changed.map(function (item) { return _ecAirRowLabel(item.row) + ': ' + item.was + ' -> ' + item.source; })) +
    block('<b>Equal: ' + plan.same.length + '.</b> These stay as they are.') +
    block('<b>Matches no unit: ' + plan.unmatched.length + '.</b> ' + (plan.unmatched.length ? 'These lines are not saved:' : '')) +
    list('data-ec-air-unmatched', plan.unmatched.map(function (item) { return [item.line.building, item.line.unit || item.line.rowId, item.line.source ? 'air handler ' + item.line.source : ''].filter(Boolean).join(' / ') + ': ' + item.reason; })) +
    (plan.notInBuilding.length
      ? block('<b>Air handler not in the points list of the building: ' + plan.notInBuilding.length + '.</b> These are saved as read. Check the name:') +
        list('data-ec-air-notin', plan.notInBuilding.map(function (item) { return _ecAirRowLabel(item.row) + ': ' + item.source; }))
      : '');
  _ecAirShow(
    'ec-air-import',
    _ecAirDialogHtml(
      'ec-air-import',
      'Import air handlers',
      body,
      '<button type="button" class="btn btn-ghost btn-sm" data-ec-air-cancel>Cancel</button><button type="button" class="btn btn-ghost btn-sm" data-ec-air-import-save' + (changeCount ? '' : ' disabled') + ' style="font-weight:700">' + (changeCount ? 'Save ' + changeCount + (changeCount === 1 ? ' air handler' : ' air handlers') : 'Nothing to save') + '</button>'
    )
  );
}

function ecAirImportSave() {
  var pending = _ecAirImport;
  if (!pending) return;
  var plan = _ecAirImportPlan(pending); // the saved links are read again: a change of the other user since the preview is part of the plan
  var changeCount = plan.added.length + plan.changed.length;
  if (!changeCount) return ecAirCancel();
  Promise.resolve(sset(EC_AIR_KEY + pending.pid, AirSource.withLinks(sget(EC_AIR_KEY + pending.pid, null), plan.changes, _faWho(), new Date().toISOString()))).then(
    function () {
      ecAirCancel();
      _ecRefresh();
      showToast('Air handlers saved: ' + plan.added.length + ' new, ' + plan.changed.length + ' changed', 'success');
    },
    function () {
      showToast('The air handlers could not be saved', 'error');
    }
  );
}

/* ── pictures: viewer, Take dialog, look-at-them review (part 2) ──────────────────────────────────────────────────────── */

var _ecPick = null; // the Take dialog: { pid, rowId, kind, order (row ids in the table order), ticked, chosen (names chosen from the computer), shown, names (the list drawn), saved, uploadText, notes }
var _ecReview = null; // the review of the pictures that wait: { keys, index }
var _ecViewerCell = null; // { rowId, kind } of the viewer that is open (it opens again after a change)
var _ecDirty = false; // a change was saved while the review was open: the table is drawn again when it closes
// Both are keyed by the content hash of the store index, never by the name: two projects can have a picture with the same name.
var _ecThumbUrls = {}; // sha256 -> object URL of the picture shown small or large
var _ecSessionFiles = {}; // sha256 -> File chosen on this page (shown with no download)
var EC_PICK_PAGE = 60; // pictures drawn in the dialog at one time

function _ecEntryOf(rowId) {
  var entries = _ecLastView ? _ecLastView.built.entries : [];
  return (
    entries.filter(function (entry) {
      return entry.row.id === rowId;
    })[0] || null
  );
}

/** "Area C / Activity North": the unit with its area, as the user tells units of one name apart. */
function ecAreaUnitName(entry) {
  return ecAreaText(entry, false) + ' / ' + entry.unit;
}

/** The units (entries of the view drawn last) that carry the unit name of a picture in its building. */
function ecSameNameUnits(picture) {
  return (_ecLastView ? _ecLastView.built.entries : []).filter(function (entry) {
    return _a36DetNorm(entry.building) === _a36DetNorm(picture.building) && _a36DetNorm(entry.row.equipName) === _a36DetNorm(picture.equipName);
  });
}

/** True when a picture has no location and its unit name is on more than one unit: it is no proof for any of them until the user chooses. */
function ecNeedsUnitChoice(picture) {
  return !picture.location && ecSameNameUnits(picture).length > 1;
}

/** The part of a new entry that holds the location: only for a unit whose name is on more than one row of its building. */
function ecLocationPart(entry) {
  return entry.sameNameCount > 1 && entry.row.bacnetLocation ? { location: entry.row.bacnetLocation } : {};
}

/** "VAV-1-2, Area 2, Synth Hall": the unit with its area and building (the area says "No WebCTRL location" when the row has none). */
function ecUnitLabel(entry) {
  var area = ecAreaText(entry, false);
  return [entry.unit, area, area === entry.building ? '' : entry.building].filter(Boolean).join(', ');
}

function _ecRefresh() {
  if (typeof _emViewMode === 'undefined' || _emViewMode !== 'checklist' || !document.getElementById('em-table-wrap')) return;
  var data = emLoadMatrix(window._emActivePid);
  if (data) emRenderTable(data, _emFilters);
}

/** The pictures of the site store that are on no unit (no entry of the picture list names them), newest first. keep = names that stay in the list although a unit has them (the user chose them from the computer in the dialog). */
function ecFreePictures(pid, keep) {
  var used = {};
  faLoad(pid).pictureMap.forEach(function (entry) {
    used[entry.file] = true;
  });
  var files = pictureStoreIndex(pid).files;
  return Object.keys(files)
    .filter(function (name) {
      return !used[name] || (keep && keep[name]);
    })
    .map(function (name) {
      return { name: name, mtime: files[name].mtime || 0, size: files[name].size || 0 };
    })
    .sort(function (a, b) {
      return b.mtime - a.mtime || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    });
}

function _ecDateTime(milliseconds) {
  return milliseconds ? new Date(milliseconds).toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'No date';
}

/** Shows a picture of the store (or of this page) in a box. A picture that the store does not hold is named, never hidden. */
function _ecFillPicture(box, name, held, imageStyle, onShown) {
  if (!box) return;
  var picture = held[name];
  if (!picture) {
    box.textContent = 'This picture is not in the site picture store: ' + name;
    return;
  }
  var content = picture.sha256;
  var show = function (file) {
    if (!_ecThumbUrls[content]) _ecThumbUrls[content] = URL.createObjectURL(file);
    box.innerHTML = '<img alt="' + _escHtml(name) + '" style="' + imageStyle + '">';
    var image = box.firstChild;
    if (onShown) image.addEventListener('load', onShown, { once: true });
    image.src = _ecThumbUrls[content];
  };
  if (_ecThumbUrls[content]) return show(null);
  if (_ecSessionFiles[content]) return show(_ecSessionFiles[content]);
  pictureFileOpen(picture).then(function (file) {
    if (!file) box.textContent = 'This picture could not be read from the site picture store: ' + name;
    else show(file);
  });
}

/** Right is a confirmation of what is on the screen: the button works only when its picture shows. */
function _ecRightReady(root) {
  var right = root && root.querySelector('[data-ec-act="right"]');
  if (right) right.disabled = false;
  if (root) {
    Array.prototype.forEach.call(root.querySelectorAll('[data-ec-act="place"]'), function (choice) {
      choice.disabled = false;
    });
  }
  return right;
}

function _ecHeldPictures(pid) {
  var held = {};
  (typeof pictureStoreMerge === 'function' ? pictureStoreMerge(pid, []) : []).forEach(function (picture) {
    held[picture.name] = picture;
  });
  return held;
}

/** One change of one picture of the list: 'right' (confirm), 'remove' or 'unassign' (the entry goes, the file stays), 'move' (to the unit toRowId), 'place' (the unit toRowId of the units that share the name: the entry holds its location). */
function ecPictureAction(act, key, toRowId) {
  var pid = window._emActivePid;
  var now = new Date().toISOString();
  var target = toRowId ? _ecEntryOf(toRowId) : null;
  var missing = false;
  var needsPicture = act === 'right' || act === 'move' || act === 'place';
  var notHeld = false;
  return faUpdate(pid, function (record) {
    var index = record.pictureMap.findIndex(function (entry) {
      return faPictureKey(entry) === key;
    });
    if (index < 0) {
      missing = true;
      return false;
    }
    if ((act === 'move' || act === 'place') && !target) return false;
    if (act === 'place' && !target.row.bacnetLocation) return false;
    if (needsPicture && !pictureStoreIndex(pid).files[record.pictureMap[index].file]) {
      notHeld = true;
      return false;
    }
    var list = record.pictureMap.slice();
    var removed = Object.assign({}, (record.checklist || {}).removed);
    var entry = list[index];
    if (act === 'right') {
      var confirmed = Object.assign({}, entry);
      delete confirmed.check;
      list[index] = confirmed;
    } else {
      list.splice(index, 1);
      removed[key] = { by: _faWho(), at: now }; // a later import does not put it back on this unit
      if (act === 'move' || act === 'place') {
        var moved = Object.assign({}, entry, { building: target.building, equipName: target.row.equipName, source: 'user', at: now });
        delete moved.location;
        Object.assign(moved, ecLocationPart(target)); // 'place': the user chose one of the units that share the name, so the entry holds its location
        delete moved.check;
        var movedKey = faPictureKey(moved);
        delete removed[movedKey];
        var already = list.some(function (other) {
          return faPictureKey(other) === movedKey;
        });
        if (!already) list.splice(index, 0, moved);
      }
    }
    record.pictureMap = list;
    record.checklist = Object.assign({}, record.checklist, { removed: removed });
  }).then(
    function (saved) {
      if (missing) showToast('This picture is not in the list any more. Someone else changed it.', 'info');
      if (notHeld) showToast('This picture is not in the site picture store, so it cannot be confirmed.', 'info');
      return saved;
    },
    function () {
      showToast('The change could not be saved.', 'error');
      return false;
    }
  );
}

/** Units that match a search text (name, area or building), for the "Wrong unit" field. */
function ecSearchUnits(query) {
  var words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length || !_ecLastView) return [];
  return _ecLastView.built.entries
    .filter(function (entry) {
      var text = ecUnitLabel(entry).toLowerCase();
      return words.every(function (word) {
        return text.indexOf(word) !== -1;
      });
    })
    .slice(0, 8);
}

/** The buttons under a picture: Right and Wrong unit for a picture that waits, Remove for a picture on a unit (cell = true). */
function _ecActionsHtml(picture, cell) {
  var key = _escHtml(faPictureKey(picture));
  var button = function (act, text, bold, toRowId) {
    return '<button type="button" class="btn btn-ghost btn-sm" data-ec-act="' + act + '" data-ec-key="' + key + '"' + (toRowId ? ' data-ec-to="' + _escHtml(toRowId) + '"' : '') + (act === 'right' || act === 'place' ? ' disabled' : '') + ' style="height:28px;font-size:11px;' + (bold ? 'font-weight:700' : '') + '">' + text + '</button> ';
  };
  var html = '';
  if (ecNeedsUnitChoice(picture)) html += _ecChoiceHtml(picture, button) + button('wrong', 'Wrong unit');
  else if (_ecWaits(picture)) html += '<div style="color:var(--amber);font-weight:700;margin:4px 0">Waits for your look</div>' + button('right', 'Right', true) + button('wrong', 'Wrong unit');
  if (cell) html += button('remove', 'Remove from this unit');
  return html ? '<div style="margin-top:6px">' + html + '</div><div data-ec-wrong-box="' + key + '"></div>' : '';
}

/** The units that share the name of a picture, as buttons by area ("Area C / Activity North"). button = the button maker of _ecActionsHtml or the review. */
function _ecChoiceHtml(picture, button) {
  var units = ecSameNameUnits(picture);
  return (
    '<div data-ec-unit-choice style="color:var(--amber);font-weight:700;margin:4px 0">' + units.length + ' units have this name. Choose the unit this picture shows.</div>' +
    units
      .map(function (unit) {
        return unit.row.bacnetLocation ? button('place', _escHtml(ecAreaUnitName(unit)), true, unit.row.id) : _escHtml(ecAreaUnitName(unit)) + ' (no WebCTRL location: it cannot be chosen) ';
      })
      .join('')
  );
}

/** The search field of "Wrong unit": a text field with the matching units, and the way to put the picture back with no unit. key is already escaped. */
function _ecWrongHtml(key) {
  return (
    '<div style="margin-top:6px;padding:8px;border:1px solid var(--border);border-radius:6px;color:var(--text)">' +
    '<label style="font-weight:600">Right unit <input type="search" data-ec-wrong-input="' + key + '" placeholder="Type a unit name, an area or a building" style="width:70%;margin-left:6px;background:var(--s1);border:1px solid var(--border);color:var(--text);border-radius:4px;padding:3px 6px"></label>' +
    '<div data-ec-wrong-results="' + key + '" style="margin-top:6px"></div>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-ec-act="unassign" data-ec-key="' + key + '" style="height:28px;font-size:11px;margin-top:6px">Put back with the pictures that have no unit</button>' +
    '</div>'
  );
}

/** Shows the pictures of one cell. The files come from the site picture store (app/picture-folder.js); a picture it does not hold is named, never hidden. */
function ecOpenPictures(index) {
  var item = _ecPicLists[index];
  if (!item) return;
  var pid = window._emActivePid;
  var held = item.backup ? {} : _ecHeldPictures(pid); // a picture of the WebCTRL backup has its own list in the shared file store (app/bas-backup.js)
  var old = document.getElementById('ec-viewer');
  if (old) old.remove();
  _ecViewerCell = item.rowId ? { rowId: item.rowId, kind: item.kind } : null;
  var figures = item.backup
    ? BasBackup.figuresHtml(item)
    : item.pictures
    .map(function (picture, i) {
      return (
        '<figure style="margin:0 0 14px"><div id="ec-pic-' + i + '" style="color:var(--text)">' +
        (held[picture.file] ? 'Loading the picture...' : 'This picture is not in the site picture store: ' + _escHtml(picture.file)) +
        '</div><figcaption style="color:var(--text);margin-top:4px">' + _escHtml(picture.file) + (picture.page ? ' (' + _escHtml(picture.page) + ')' : '') + '</figcaption>' +
        _ecActionsHtml(picture, !!item.rowId) + '</figure>'
      );
    })
    .join('');
  var addMore = item.rowId ? '<div style="margin-bottom:10px"><button type="button" class="btn btn-ghost btn-sm" data-ec-addmore style="height:28px;font-size:11px;font-weight:700">Add more</button></div>' : '';
  document.body.insertAdjacentHTML(
    'beforeend',
    '<div id="ec-viewer" class="modal-bg open"' + (item.backup ? ' style="z-index:1250"' : '') + '><div class="modal" style="width:900px;max-width:95vw;max-height:92vh;overflow:hidden"><div class="modal-hdr"><div class="modal-title">' + _escHtml(item.title) +
      '</div><button class="modal-x" type="button" data-ec-close aria-label="Close">&#10005;</button></div><div class="modal-body" style="flex:1 1 auto;min-height:0;overflow:auto;padding:14px 20px">' + addMore + figures + '</div></div></div>'
  );
  if (item.backup) return BasBackup.fillFigures(item);
  item.pictures.forEach(function (picture, i) {
    var box = document.getElementById('ec-pic-' + i);
    if (box && held[picture.file]) {
      _ecFillPicture(box, picture.file, held, 'max-width:100%', function () {
        _ecRightReady(box.closest('figure'));
      });
    }
  });
}

/** Opens the viewer for pictures of the WebCTRL backup. item = { title, pictures: [{ file, page }], backup: { share } }, on top of the window "WebCTRL backup". Nothing is stored; no Remove, no Add more. */
function ecOpenBackupPictures(item) {
  _ecPicLists.push(Object.assign({ rowId: null, kind: null }, item));
  ecOpenPictures(_ecPicLists.length - 1);
}

/** Opens the viewer of one cell of a unit, from the list drawn last. */
function ecOpenCell(rowId, kind) {
  var entry = _ecEntryOf(rowId);
  var pictures = entry ? entry[kind].pictures.concat(entry[kind].unsure) : [];
  if (!pictures.length) return;
  _ecPicLists.push({ title: entry.unit + ': ' + EC_KIND_LABEL[kind], pictures: pictures, rowId: rowId, kind: kind });
  ecOpenPictures(_ecPicLists.length - 1);
}

function _ecCloseViewer() {
  var viewer = document.getElementById('ec-viewer');
  if (viewer) viewer.remove();
  _ecViewerCell = null;
}

/** After a change in the viewer: the table is drawn again and the viewer shows the cell again (it stays closed when the cell has no picture left). */
function _ecViewerChanged() {
  var cell = _ecViewerCell;
  _ecCloseViewer();
  _ecRefresh();
  if (cell) ecOpenCell(cell.rowId, cell.kind);
}

/* ── the Take dialog ───────────────────────────────────────────────────────────────────────────────────────────────────── */

/** Does this unit still need a picture of this kind? (The Next unit button uses the same rule as the Still to get column.) */
function ecNeedsKind(entry, kind) {
  if (kind === 'graphic') return !entry.graphic.pictures.length && !entry.notNeeded.graphic;
  if (kind === 'program') return entry.program.state === 'take';
  if (kind === 'schedule') return ecScheduleState(entry) === 'take';
  return false;
}

/** The unit after rowId, in the table order that was shown when the dialog opened, that still needs this kind. */
function ecNextUnit(rowId, kind, order) {
  for (var i = order.indexOf(rowId) + 1; i < order.length; i++) {
    var entry = _ecEntryOf(order[i]);
    if (entry && ecNeedsKind(entry, kind)) return entry;
  }
  return null;
}

function ecPickOpen(rowId, kind, order) {
  var entry = _ecEntryOf(rowId);
  if (!entry) return;
  _ecCloseViewer();
  var tableOrder =
    order ||
    (_ecLastView ? _ecLastView.units : []).map(function (unit) {
      return unit.row.id;
    });
  _ecPick = { pid: window._emActivePid, rowId: rowId, kind: kind, order: tableOrder, ticked: {}, chosen: {}, shown: EC_PICK_PAGE, names: [], saved: null, uploadText: '', notes: [] };
  var old = document.getElementById('ec-pick');
  if (old) old.remove();
  document.body.insertAdjacentHTML(
    'beforeend',
    '<div id="ec-pick" class="modal-bg open"><div class="modal" style="width:980px;max-width:96vw;max-height:92vh;overflow:hidden"><div class="modal-hdr"><div class="modal-title" id="ec-pick-title"></div>' +
      '<button class="modal-x" type="button" data-ec-pick-close aria-label="Close">&#10005;</button></div>' +
      '<div class="modal-body" id="ec-pick-body" style="flex:1 1 auto;min-height:0;overflow:auto;padding:14px 20px;color:var(--text)"></div>' +
      '<div id="ec-pick-foot" style="padding:10px 20px;border-top:1px solid var(--border);color:var(--text)"></div></div></div>'
  );
  _ecPickRender();
}

function ecPickClose() {
  var dialog = document.getElementById('ec-pick');
  if (dialog) dialog.remove();
  var large = document.getElementById('ec-large');
  if (large) large.remove();
  Object.keys(_ecThumbUrls).forEach(function (name) {
    URL.revokeObjectURL(_ecThumbUrls[name]);
  });
  _ecThumbUrls = {};
  _ecPick = null;
}

function _ecPickRender() {
  var pick = _ecPick;
  var entry = pick && _ecEntryOf(pick.rowId);
  if (!pick || !entry) return;
  var pid = pick.pid;
  var kindName = EC_KIND_LABEL[pick.kind];
  document.getElementById('ec-pick-title').textContent = kindName + ' for ' + ecUnitLabel(entry);
  var body = document.getElementById('ec-pick-body');
  var foot = document.getElementById('ec-pick-foot');
  var line = function (text) {
    return '<p style="margin:0 0 8px;color:var(--text)">' + text + '</p>';
  };
  if (pick.saved) {
    var next = pick.saved.next;
    body.innerHTML =
      '<p data-ec-saved style="margin:0 0 10px;color:var(--green);font-weight:700">' + _escHtml(pick.saved.text) + '</p>' +
      (pick.kind === 'other'
        ? ''
        : next
          ? line('Next unit that needs a ' + kindName.toLowerCase() + ' picture: <b>' + _escHtml(ecUnitLabel(next)) + '</b>')
          : line('No other unit in this table needs a ' + kindName.toLowerCase() + ' picture.'));
    foot.innerHTML =
      '<div style="display:flex;gap:8px;justify-content:flex-end">' +
      (next ? '<button type="button" class="btn btn-ghost btn-sm" data-ec-next style="font-weight:700">Next unit</button>' : '') +
      '<button type="button" class="btn btn-ghost btn-sm" data-ec-pick-close>Close</button></div>';
    return;
  }
  var storeOn = pictureStoreAvailable();
  var free = ecFreePictures(pid, pick.chosen);
  pick.names = free.map(function (picture) {
    return picture.name;
  });
  var shownList = free.slice(0, pick.shown);
  var tiles = shownList
    .map(function (picture) {
      return (
        '<div style="width:170px;border:1px solid var(--border);border-radius:6px;padding:6px;background:var(--s1)">' +
        '<label style="display:flex;align-items:center;gap:6px;font-weight:600;cursor:pointer"><input type="checkbox" data-ec-tick="' + _escHtml(picture.name) + '"' + (pick.ticked[picture.name] ? ' checked' : '') + '> Choose</label>' +
        '<button type="button" data-ec-large="' + _escHtml(picture.name) + '" title="Show large" style="display:flex;align-items:center;justify-content:center;width:100%;height:110px;margin:4px 0;padding:0;border:1px solid var(--border);background:var(--s2);cursor:zoom-in;color:var(--text)"><span data-ec-thumb="' + _escHtml(picture.name) + '">Loading...</span></button>' +
        '<div style="word-break:break-all;font-size:11px">' + _escHtml(picture.name) + '</div><div style="font-size:11px">' + _escHtml(_ecDateTime(picture.mtime)) + '</div></div>'
      );
    })
    .join('');
  var notNeeded = pick.kind === 'other' ? null : entry.notNeeded[pick.kind];
  body.innerHTML =
    (storeOn ? '' : line('<span style="color:var(--amber);font-weight:700">The site picture store is off.</span> You are not signed in, so picture files cannot be added or opened now. Sign in to choose pictures. Nothing is lost.')) +
    (notNeeded ? line('<b>Not needed.</b> Reason: ' + _escHtml(notNeeded.reason) + (notNeeded.by ? ' (' + _escHtml(notNeeded.by) + ')' : '')) : '') +
    '<div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;flex-wrap:wrap"><label class="btn btn-ghost btn-sm" style="' + (storeOn ? 'cursor:pointer' : 'opacity:.5') + '">Choose from this computer<input type="file" id="ec-pick-files" multiple accept=".png,.jpg,.jpeg,image/png,image/jpeg" style="display:none"' + (storeOn ? '' : ' disabled') + '></label>' +
    '<span id="ec-pick-upload">' + _escHtml(pick.uploadText) + '</span></div>' +
    pick.notes.map(function (note) {
      return line(_escHtml(note));
    }).join('') +
    (free.length
      ? line('These pictures are on no unit yet. Newest first: ' + free.length + (free.length === 1 ? ' picture.' : ' pictures.') + ' Tick one or more, then Save. A click on a picture shows it large.') +
        '<div style="display:flex;flex-wrap:wrap;gap:8px">' + tiles + '</div>' +
        (free.length > shownList.length ? '<div style="margin-top:8px"><button type="button" class="btn btn-ghost btn-sm" data-ec-more>Show ' + Math.min(EC_PICK_PAGE, free.length - shownList.length) + ' more</button></div>' : '')
      : line('No picture is waiting without a unit. Use "Choose from this computer" to add pictures.'));
  _ecPickFoot();
  var fill = function (box, held) {
    _ecFillPicture(box, box.getAttribute('data-ec-thumb'), held, 'max-width:100%;max-height:108px');
  };
  var observer =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(function (changes) {
          changes.forEach(function (change) {
            if (!change.isIntersecting) return;
            observer.unobserve(change.target);
            fill(change.target, _ecHeldPictures(pid));
          });
        })
      : null;
  var heldNow = observer ? null : _ecHeldPictures(pid);
  body.querySelectorAll('[data-ec-thumb]').forEach(function (box) {
    if (observer) observer.observe(box);
    else fill(box, heldNow);
  });
}

/** The buttons at the bottom of the dialog: the count, Not needed (or Needed again), Close, Save. */
function _ecPickFoot() {
  var pick = _ecPick;
  var entry = pick && _ecEntryOf(pick.rowId);
  if (!pick || !entry || pick.saved) return;
  var ticked = Object.keys(pick.ticked).length;
  var notNeeded = pick.kind === 'other' ? null : entry.notNeeded[pick.kind];
  var needRow = '';
  if (pick.kind !== 'other') {
    needRow = notNeeded
      ? '<button type="button" class="btn btn-ghost btn-sm" data-ec-needed-again>Needed again</button>'
      : '<input type="text" id="ec-pick-reason" maxlength="200" placeholder="Short reason, for example: no screen for this unit" style="width:320px;background:var(--s1);border:1px solid var(--border);color:var(--text);border-radius:4px;padding:3px 6px"> ' +
        '<button type="button" class="btn btn-ghost btn-sm" data-ec-not-needed>Not needed</button>';
  }
  document.getElementById('ec-pick-foot').innerHTML =
    '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span id="ec-pick-count" style="font-weight:600">' + ticked + (ticked === 1 ? ' picture ticked' : ' pictures ticked') + '</span>' + needRow +
    '<span style="flex:1"></span><button type="button" class="btn btn-ghost btn-sm" data-ec-pick-close>Close</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-ec-save' + (ticked ? '' : ' disabled') + ' style="font-weight:700">Save</button></div>';
}

/** After a saved change: the table is drawn again, and the dialog says what was saved and offers the next unit. */
function _ecPickDone(text) {
  var pick = _ecPick;
  if (!pick) return;
  _ecRefresh();
  pick.saved = { text: text, next: pick.kind === 'other' ? null : ecNextUnit(pick.rowId, pick.kind, pick.order) };
  _ecPickRender();
}

/** Save: the ticked pictures go on this unit as this kind of picture. One read of the record, one save. */
function ecPickSave() {
  var pick = _ecPick;
  var entry = pick && _ecEntryOf(pick.rowId);
  if (!pick || !entry) return;
  var names = pick.names.filter(function (name) {
    return pick.ticked[name];
  });
  if (!names.length) return;
  var now = new Date().toISOString();
  var made = names.map(function (name) {
    return Object.assign({ file: name, building: entry.building, equipName: entry.row.equipName, page: FA_PICTURE_PAGE[pick.kind], cited: false, source: 'user', at: now }, ecLocationPart(entry));
  });
  var storeKey = pick.rowId + '|' + pick.kind;
  faUpdate(pick.pid, function (record) {
    var have = {};
    record.pictureMap.forEach(function (existing) {
      have[faPictureKey(existing)] = true;
    });
    var checklist = Object.assign({}, record.checklist);
    var removed = Object.assign({}, checklist.removed);
    made.forEach(function (picture) {
      delete removed[faPictureKey(picture)];
    });
    checklist.removed = removed;
    if (checklist.notNeeded && checklist.notNeeded[storeKey]) {
      checklist.notNeeded = Object.assign({}, checklist.notNeeded);
      delete checklist.notNeeded[storeKey]; // it has a picture now
    }
    record.pictureMap = record.pictureMap.concat(
      made.filter(function (picture) {
        return !have[faPictureKey(picture)];
      })
    );
    record.checklist = checklist;
  }).then(
    function () {
      _ecPickDone('Saved. ' + names.length + (names.length === 1 ? ' picture is' : ' pictures are') + ' on ' + entry.unit + '.');
    },
    function () {
      showToast('The pictures could not be saved.', 'error');
    }
  );
}

/** Not needed: a short reason is needed. It counts as done. */
function ecPickNotNeeded() {
  var pick = _ecPick;
  var entry = pick && _ecEntryOf(pick.rowId);
  if (!pick || !entry) return;
  var field = document.getElementById('ec-pick-reason');
  var reason = field ? field.value.trim() : '';
  if (!reason) {
    showToast('Write a short reason first.', 'info');
    if (field) field.focus();
    return;
  }
  var storeKey = pick.rowId + '|' + pick.kind;
  faUpdate(pick.pid, function (record) {
    var notNeeded = Object.assign({}, (record.checklist || {}).notNeeded);
    notNeeded[storeKey] = { reason: reason, by: _faWho(), at: new Date().toISOString() };
    record.checklist = Object.assign({}, record.checklist, { notNeeded: notNeeded });
  }).then(
    function () {
      _ecPickDone('Saved. ' + EC_KIND_LABEL[pick.kind] + ' is not needed for ' + entry.unit + '.');
    },
    function () {
      showToast('The change could not be saved.', 'error');
    }
  );
}

function ecPickNeededAgain() {
  var pick = _ecPick;
  var entry = pick && _ecEntryOf(pick.rowId);
  if (!pick || !entry) return;
  var storeKey = pick.rowId + '|' + pick.kind;
  faUpdate(pick.pid, function (record) {
    var notNeeded = Object.assign({}, (record.checklist || {}).notNeeded);
    delete notNeeded[storeKey];
    record.checklist = Object.assign({}, record.checklist, { notNeeded: notNeeded });
  }).then(
    function () {
      _ecRefresh();
      _ecPickRender();
    },
    function () {
      showToast('The change could not be saved.', 'error');
    }
  );
}

/** "Choose from this computer": plans each file against the store (no picture replaces another one), sends the new ones, ticks them. */
async function ecPickChooseFiles(fileList) {
  var pick = _ecPick;
  if (!pick || !pictureStoreAvailable()) return;
  var pid = pick.pid;
  var notes = [];
  var toSend = [];
  var chosen = [];
  var planned = {};
  var held = pictureStoreIndex(pid).files;
  Object.keys(held).forEach(function (name) {
    planned[name] = { sha256: held[name].sha256 };
  });
  var files = Array.prototype.slice.call(fileList || []);
  for (var i = 0; i < files.length; i++) {
    var file = files[i];
    if (!PICTURE_STORE_IMAGE_RE.test(file.name)) {
      notes.push(file.name + ' is not a png or jpg picture. It was not added.');
      continue;
    }
    var bytes = new Uint8Array(await file.arrayBuffer());
    var contentHash = await _pdfSha256HexFromBytes(bytes);
    var plan = pictureStorePlanName(planned, file.name, contentHash);
    chosen.push(plan.name);
    if (plan.action === 'new' || plan.action === 'renamed') {
      var sendFile = plan.action === 'renamed' ? new File([bytes], plan.name, { type: file.type, lastModified: file.lastModified }) : file;
      _ecSessionFiles[contentHash] = sendFile;
      toSend.push(sendFile);
    }
    if (plan.action === 'renamed') notes.push(file.name + ' is another picture than the one with the same name in the store. It was added as ' + plan.name + '. The first picture is not changed.');
    if (plan.action === 'same') notes.push(file.name + ' is the same picture as ' + plan.name + ', which the store has. No second copy was made.');
  }
  if (_ecPick !== pick) return;
  pick.notes = notes;
  var finish = function (failedNames) {
    if (_ecPick !== pick) return;
    chosen.forEach(function (name) {
      if (failedNames.indexOf(name) === -1) {
        pick.ticked[name] = true;
        pick.chosen[name] = true;
      }
    });
    if (failedNames.length) pick.notes.push('These pictures did not upload and are not in the list: ' + failedNames.join(', ') + '. Choose them again.');
    pick.uploadText = '';
    _ecPickRender();
  };
  if (!toSend.length) return finish([]);
  pick.uploadText = 'Uploading ' + toSend.length + (toSend.length === 1 ? ' picture...' : ' pictures...');
  _ecPickRender();
  try {
    await pictureStoreUploadWhenFree(pid, toSend, function () {
      var status = document.getElementById('ec-pick-upload');
      if (status && _ecPick === pick) status.textContent = (pictureStoreProgress(pid) || pick.uploadText).trim();
    });
  } catch (error) {
    notes.push('The upload stopped: ' + (error && error.message ? error.message : error));
  }
  var stored = pictureStoreIndex(pid).files;
  finish(
    chosen.filter(function (name) {
      return !stored[name];
    })
  );
}

function _ecLargeOpen(name) {
  var old = document.getElementById('ec-large');
  if (old) old.remove();
  document.body.insertAdjacentHTML(
    'beforeend',
    '<div id="ec-large" class="modal-bg open" style="z-index:1150;cursor:zoom-out"><div style="max-width:94vw;max-height:92vh;overflow:hidden;color:var(--text);background:var(--s2);padding:10px;border-radius:8px"><div style="font-weight:600;margin-bottom:6px">' +
      _escHtml(name) + '</div><div id="ec-large-pic">Loading the picture...</div></div></div>'
  );
  _ecFillPicture(document.getElementById('ec-large-pic'), name, _ecHeldPictures(window._emActivePid), 'max-width:90vw;max-height:80vh');
}

/* ── Look at them: the pictures from Claude Code, one after the other ────────────────────────────────────────────────── */

/** A picture the review step shows: it waits for a look, or the user has to choose its unit. */
function _ecReviewNeeds(picture) {
  return _ecWaits(picture) || ecNeedsUnitChoice(picture);
}

function ecReviewOpen() {
  var keys = faLoad(window._emActivePid).pictureMap.filter(_ecReviewNeeds).map(faPictureKey);
  if (!keys.length) return;
  _ecReview = { keys: keys, index: 0, skipped: 0 };
  var old = document.getElementById('ec-review');
  if (old) old.remove();
  document.body.insertAdjacentHTML(
    'beforeend',
    '<div id="ec-review" class="modal-bg open"><div class="modal" style="width:1100px;max-width:96vw;max-height:94vh;overflow:hidden"><div class="modal-hdr"><div class="modal-title">Look at the pictures from Claude Code</div>' +
      '<button class="modal-x" type="button" data-ec-review-close aria-label="Close">&#10005;</button></div>' +
      '<div class="modal-body" id="ec-review-body" style="flex:1 1 auto;min-height:0;overflow:auto;padding:14px 20px;color:var(--text)"></div></div></div>'
  );
  _ecReviewShow();
}

function _ecReviewShow() {
  var review = _ecReview;
  var body = document.getElementById('ec-review-body');
  if (!review || !body) return;
  var pid = window._emActivePid;
  var waitingNow = {};
  faLoad(pid).pictureMap.forEach(function (picture) {
    if (_ecReviewNeeds(picture)) waitingNow[faPictureKey(picture)] = picture;
  });
  while (review.index < review.keys.length && !waitingNow[review.keys[review.index]]) review.index++;
  if (review.index >= review.keys.length) {
    body.innerHTML = (review.skipped
        ? '<p data-ec-review-end style="font-weight:700;color:var(--amber)">' + review.skipped + (review.skipped === 1 ? ' picture still waits' : ' pictures still wait') + ' for your look.</p>'
        : '<p data-ec-review-end style="font-weight:700;color:var(--green)">All pictures are looked at.</p>') +
      '<button type="button" class="btn btn-ghost btn-sm" data-ec-review-close>Close</button>';
    return;
  }
  var picture = waitingNow[review.keys[review.index]];
  var key = _escHtml(faPictureKey(picture));
  var choice = ecNeedsUnitChoice(picture);
  var unit = ecSameNameUnits(picture).filter(function (entry) {
    return !picture.location || _a36DetNorm(entry.row.bacnetLocation) === _a36DetNorm(picture.location);
  })[0];
  body.innerHTML =
    '<p style="margin:0 0 6px;font-weight:700">Picture ' + (review.index + 1) + ' of ' + review.keys.length + '</p>' +
    '<p data-ec-review-unit style="margin:0 0 4px">' + (choice ? 'The picture list names the unit: ' : 'Claude Code put it on: ') + '<b>' + _escHtml(choice ? picture.equipName + ', ' + picture.building : unit ? ecUnitLabel(unit) : picture.equipName + ', ' + picture.building) + '</b>' +
    (unit || choice ? '' : ' <span style="color:var(--amber);font-weight:700">(this unit is not in the points list)</span>') + '</p>' +
    '<p style="margin:0 0 8px">Picture ' + _escHtml(picture.file) + (picture.page ? ', page shown: ' + _escHtml(picture.page) : '') + '</p>' +
    '<div id="ec-review-pic" style="margin-bottom:10px">Loading the picture...</div>' +
    (choice
      ? _ecChoiceHtml(picture, function (act, text, bold, toRowId) {
          return '<button type="button" class="btn btn-ghost btn-sm" data-ec-act="' + act + '" data-ec-key="' + key + '" data-ec-to="' + _escHtml(toRowId) + '" disabled style="font-weight:700;margin:2px 4px 2px 0">' + text + '</button> ';
        })
      : '') +
    '<div>' + (choice ? '' : '<button type="button" class="btn btn-ghost btn-sm" data-ec-act="right" data-ec-key="' + key + '" disabled style="font-weight:700">Right (Enter)</button> ') +
    '<button type="button" class="btn btn-ghost btn-sm" data-ec-act="wrong" data-ec-key="' + key + '">Wrong unit</button> ' +
    '<button type="button" class="btn btn-ghost btn-sm" data-ec-review-skip>Skip</button> ' +
    '<button type="button" class="btn btn-ghost btn-sm" data-ec-review-close>Close</button></div><div data-ec-wrong-box="' + key + '"></div>';
  _ecFillPicture(document.getElementById('ec-review-pic'), picture.file, _ecHeldPictures(pid), 'max-width:100%;max-height:58vh', function () {
    if (_ecReview !== review || review.keys[review.index] !== faPictureKey(picture)) return;
    var rightButton = _ecRightReady(body);
    if (rightButton && !body.querySelector('[data-ec-wrong-input]')) rightButton.focus(); // Enter then presses Right
  });
}

function _ecReviewClose() {
  var review = document.getElementById('ec-review');
  if (review) review.remove();
  _ecReview = null;
  if (_ecDirty) {
    _ecDirty = false;
    _ecRefresh();
  }
}

/** A click on Right, Wrong unit, Remove, Put back, or a unit of the search list (the viewer and the review share them). */
function _ecHandleAction(button) {
  var act = button.getAttribute('data-ec-act');
  var key = button.getAttribute('data-ec-key');
  var inReview = !!button.closest('#ec-review');
  if (act === 'wrong') {
    var box = Array.prototype.filter.call(document.querySelectorAll('[data-ec-wrong-box]'), function (candidate) {
      return candidate.getAttribute('data-ec-wrong-box') === key;
    })[0];
    if (box && !box.innerHTML) {
      box.innerHTML = _ecWrongHtml(_escHtml(key));
      var field = box.querySelector('input');
      if (field) field.focus();
    }
    return;
  }
  ecPictureAction(act, key, button.getAttribute('data-ec-to')).then(function (saved) {
    if (inReview) {
      _ecDirty = _ecDirty || !!saved;
      if (_ecReview && saved) _ecReview.index++; // a change that was not saved stays on the screen
      _ecReviewShow();
    } else if (saved) _ecViewerChanged();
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
    var take = target.closest('[data-ec-take]');
    if (take) {
      event.preventDefault();
      ecPickOpen(take.getAttribute('data-ec-take'), take.getAttribute('data-ec-kind'));
      return;
    }
    var action = target.closest('[data-ec-act]');
    if (action) return _ecHandleAction(action);
    if (target.closest('[data-ec-addmore]')) {
      if (_ecViewerCell) ecPickOpen(_ecViewerCell.rowId, _ecViewerCell.kind);
      return;
    }
    if (target.closest('[data-ec-pick-close]')) return ecPickClose();
    if (target.closest('[data-ec-save]')) return ecPickSave();
    if (target.closest('[data-ec-not-needed]')) return ecPickNotNeeded();
    if (target.closest('[data-ec-needed-again]')) return ecPickNeededAgain();
    if (target.closest('[data-ec-next]')) {
      var pick = _ecPick;
      var next = pick && pick.saved && pick.saved.next;
      if (next) {
        var order = pick.order;
        var kind = pick.kind;
        ecPickClose();
        ecPickOpen(next.row.id, kind, order);
      }
      return;
    }
    if (target.closest('[data-ec-more]')) {
      if (_ecPick) {
        _ecPick.shown += EC_PICK_PAGE;
        _ecPickRender();
      }
      return;
    }
    var large = target.closest('[data-ec-large]');
    if (large) return _ecLargeOpen(large.getAttribute('data-ec-large'));
    if (target.closest('#ec-large')) {
      var largeBox = document.getElementById('ec-large');
      if (largeBox) largeBox.remove();
      return;
    }
    if (target.closest('#ec-review-btn')) return ecReviewOpen();
    if (target.closest('[data-ec-review-skip]')) {
      _ecReview.skipped++;
      _ecReview.index++;
      return _ecReviewShow();
    }
    if (target.closest('[data-ec-review-close]') || target.id === 'ec-review') return _ecReviewClose();
    var close = target.closest('[data-ec-close]') || (target.id === 'ec-viewer' ? target : null);
    if (close) return _ecCloseViewer();
    var airLink = target.closest('[data-ec-air]');
    if (airLink) {
      event.preventDefault();
      return ecAirChoiceOpen(airLink.getAttribute('data-ec-air'));
    }
    if (target.closest('[data-ec-air-save]')) return ecAirChoiceSave();
    if (target.closest('[data-ec-air-import-save]')) return ecAirImportSave();
    if (target.closest('[data-ec-air-cancel]')) return ecAirCancel();
    if (target.closest('#ec-export')) ecExportExcel();
  });
  document.addEventListener('change', function (event) {
    var target = event.target;
    if (!target) return;
    if (target.id === 'ec-show') {
      _ecShow = target.value;
      var data = emLoadMatrix(window._emActivePid);
      if (data) emRenderTable(data, _emFilters);
    } else if (target.id === 'ec-csv') faImportPictureList(window._emActivePid, target, _ecRefresh);
    else if (target.id === 'ec-air-file') ecAirImportChoose(target);
    else if (target.id === 'ec-pick-files') {
      var chosenFiles = Array.prototype.slice.call(target.files);
      target.value = '';
      ecPickChooseFiles(chosenFiles);
    } else if (target.getAttribute && target.getAttribute('data-ec-tick') !== null) {
      if (!_ecPick) return;
      var name = target.getAttribute('data-ec-tick');
      if (target.checked) _ecPick.ticked[name] = true;
      else delete _ecPick.ticked[name];
      _ecPickFoot();
    }
  });
  document.addEventListener('input', function (event) {
    var target = event.target;
    var key = target && target.getAttribute ? target.getAttribute('data-ec-wrong-input') : null;
    if (key === null || key === undefined) return;
    var results = Array.prototype.filter.call(document.querySelectorAll('[data-ec-wrong-results]'), function (candidate) {
      return candidate.getAttribute('data-ec-wrong-results') === key;
    })[0];
    if (!results) return;
    results.innerHTML = ecSearchUnits(target.value)
      .map(function (entry) {
        return '<div><button type="button" class="btn btn-ghost btn-sm" data-ec-act="move" data-ec-key="' + _escHtml(key) + '" data-ec-to="' + _escHtml(entry.row.id) + '" style="height:28px;font-size:11px;margin:2px 0">' + _escHtml(ecUnitLabel(entry)) + '</button></div>';
      })
      .join('');
  });
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Enter' || !_ecReview) return;
    if (event.repeat) return event.preventDefault(); // a held Enter key confirms one picture, not the whole list
    var tag = event.target && event.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
    var right = document.querySelector('#ec-review [data-ec-act="right"]');
    if (right && !right.disabled) {
      event.preventDefault();
      _ecHandleAction(right);
    }
  });
})();
