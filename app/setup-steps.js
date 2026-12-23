// app/setup-steps.js - the "Setup steps" list at the top of the Tasks card of a project (backlog d2864eea).
// Matt, 2026-11-02: "why in the tasks are there not built in ones based on what the user does ... adding buildings, adding utility data,
// adding BAS Points data, adding Set Point data".
// Four fixed steps. Each one completes itself from the data of the project, at draw time. Nothing is stored for a step: a step is never a task
// (it is not in en_tasks, not in Open Tasks, not in the calendar). The only stored value is the project field setupNotNeeded ({points, setpoints}),
// written only on the click of "Not needed" or "Undo", through the project save path sset('en_projects', projects).
//   ssComputeSteps  the rules (pure: counts in, steps out, no DOM, no storage)
//   ssGather        reads the counts from the owners: getUDBldgs without the Unmatched Bills bucket (app/utility-data.js), the stored matrix rows with emIsPhantomRow, emRowPointCount
//                   and auditCoverageSetpointCount (app/equipment-matrix.js, computations/audit-coverage.js), and the saved set points of the Set
//                   Points tab (project.setpoints, the first source of emCurrentSetpointZones)
//   ssHTML          the list for one project (core.js prints it above the tasks, at both places)
// The counts of the matrix are kept per stored matrix object (a save makes a new object), so a redraw does not read every unit again.

// Where the button of each step goes: the ids sPTab(tab, null, sub) opens (PROJ_SUBTABS and the tab list in app/core.js).
var SS_STEP_DEFS = [
  { key: 'buildings', name: 'Add buildings', tab: 'utility', sub: null, canSkip: false },
  { key: 'utility', name: 'Add utility data', tab: 'utility', sub: null, canSkip: false },
  { key: 'points', name: 'Add BAS points', tab: 'eq-matrix', sub: 'matrix', canSkip: true },
  { key: 'setpoints', name: 'Add set points', tab: 'eq-matrix', sub: 'setpoints', canSkip: true },
];

function _ssCount(n) {
  return n.toLocaleString();
}
function _ssNoun(n, one, many) {
  return _ssCount(n) + ' ' + (n === 1 ? one : many);
}

/**
 * The rules. input = { loading, buildingCount, buildingsWithBills, namesWithoutBills, billCount, unitCount, unitsWithPoints, unitsWithSetpoints, buildingsWithSavedSetpoints, notNeeded }.
 * Returns { steps:[{key, name, tab, sub, canSkip, state, fact}], complete, summary }.
 * state: 'loading' | 'open' | 'done' | 'notneeded'.
 */
function ssComputeSteps(input) {
  var notNeeded = input.notNeeded || {};
  var buildingCount = input.buildingCount;
  var unitCount = input.unitCount;
  var steps = SS_STEP_DEFS.map(function (def) {
    var step = { key: def.key, name: def.name, tab: def.tab, sub: def.sub, canSkip: def.canSkip, state: 'open', fact: '' };
    if (input.loading) {
      step.state = 'loading';
      step.fact = 'Loading';
      return step;
    }
    if (def.canSkip && notNeeded[def.key]) {
      step.state = 'notneeded';
      step.fact = 'Not needed for this project';
      return step;
    }
    if (def.key === 'buildings') {
      step.state = buildingCount > 0 ? 'done' : 'open';
      step.fact = buildingCount > 0 ? _ssNoun(buildingCount, 'building', 'buildings') : 'No buildings yet';
    } else if (def.key === 'utility') {
      var withBills = input.buildingsWithBills;
      if (buildingCount === 0) {
        step.fact = 'Add buildings first';
      } else if (withBills === buildingCount) {
        step.state = 'done';
        step.fact = (buildingCount === 1 ? 'The building has' : 'All ' + _ssCount(buildingCount) + ' buildings have') + ' utility data';
      } else if (withBills === 0) {
        step.fact = 'No utility data yet';
      } else {
        var missing = input.namesWithoutBills;
        step.fact =
          _ssCount(withBills) + ' of ' + _ssNoun(buildingCount, 'building', 'buildings') + (withBills === 1 ? ' has' : ' have') + ' utility data. None yet: ' +
          missing.slice(0, 3).join(', ') + (missing.length > 3 ? ' and ' + _ssCount(missing.length - 3) + ' more' : '');
      }
    } else if (def.key === 'points') {
      var withPoints = input.unitsWithPoints;
      step.state = withPoints > 0 ? 'done' : 'open';
      step.fact = withPoints > 0 ? _ssNoun(withPoints, 'unit', 'units') + (withPoints === 1 ? ' has' : ' have') + ' points' : 'No points yet';
    } else {
      var withSetpoints = input.unitsWithSetpoints; // set points read from the BAS points
      var savedBuildings = input.buildingsWithSavedSetpoints; // set points typed or imported on the Set Points tab
      step.state = withSetpoints > 0 || savedBuildings > 0 ? 'done' : 'open';
      if (withSetpoints > 0) step.fact = _ssCount(withSetpoints) + ' of ' + _ssNoun(unitCount, 'unit', 'units') + (withSetpoints === 1 ? ' has' : ' have') + ' set points';
      else if (savedBuildings > 0) step.fact = _ssCount(savedBuildings) + ' of ' + _ssNoun(buildingCount, 'building', 'buildings') + (savedBuildings === 1 ? ' has' : ' have') + ' saved set points';
      else step.fact = 'No set points yet';
    }
    return step;
  });
  var complete = steps.every(function (s) {
    return s.state === 'done' || s.state === 'notneeded';
  });
  var parts = [_ssNoun(buildingCount, 'building', 'buildings'), _ssNoun(input.billCount, 'bill', 'bills')];
  if (unitCount > 0) parts.push(_ssNoun(unitCount, 'unit', 'units'));
  return { steps: steps, complete: complete, summary: 'Setup complete: ' + parts.join(', ') };
}

var _ssMatrixCounts = {}; // project id -> { matrix, unitCount, unitsWithPoints, unitsWithSetpoints } (matrix = the stored object it was counted from)

/** The unit counts of the stored matrix, counted with the owner functions; the same stored object is counted once. */
function _ssMatrixCount(projectId) {
  var matrix = sget('en_eqmatrix_' + projectId, null);
  var kept = _ssMatrixCounts[projectId];
  if (kept && kept.matrix === matrix) return kept;
  var counts = { matrix: matrix, unitCount: 0, unitsWithPoints: 0, unitsWithSetpoints: 0 };
  ((matrix && matrix.rows) || []).forEach(function (row) {
    if (!row || emIsPhantomRow(row)) return; // skip-ok: a row that is no unit (a duct or a drive of another unit) is not counted as a unit
    counts.unitCount++;
    if (emRowPointCount(row) > 0) counts.unitsWithPoints++;
    if (auditCoverageSetpointCount(row) > 0) counts.unitsWithSetpoints++;
  });
  _ssMatrixCounts[projectId] = counts;
  return counts;
}

/** The counts of one project, read from the owners. Reads only; the matrix is the stored one (no view is built). */
function ssGather(project) {
  var counts = {
    loading: !!(window.DB && !window.DB.isReady()),
    buildingCount: 0,
    buildingsWithBills: 0,
    namesWithoutBills: [],
    billCount: 0,
    unitCount: 0,
    unitsWithPoints: 0,
    unitsWithSetpoints: 0,
    buildingsWithSavedSetpoints: 0,
    notNeeded: project.setupNotNeeded || {},
  };
  if (counts.loading) return counts;
  var buildings = getUDBldgs(project.id).filter(function (building) {
    return !isUnmatchedSentinelBldg(building); // the Unmatched Bills bucket is not a building
  });
  counts.buildingCount = buildings.length;
  buildings.forEach(function (building) {
    var bills = 0;
    (building.meters || []).forEach(function (meter) {
      bills += (meter.bills || []).length;
    });
    counts.billCount += bills;
    if (bills > 0) counts.buildingsWithBills++;
    else counts.namesWithoutBills.push(building.name || building.addr || 'Building with no name');
  });
  counts.buildingsWithSavedSetpoints = buildings.filter(function (building) {
    return (project.setpoints || []).some(function (record) {
      return record.buildingId === building.id && (record.zones || []).length > 0;
    });
  }).length;
  var matrixCount = _ssMatrixCount(project.id);
  counts.unitCount = matrixCount.unitCount;
  counts.unitsWithPoints = matrixCount.unitsWithPoints;
  counts.unitsWithSetpoints = matrixCount.unitsWithSetpoints;
  return counts;
}

function _ssRow(project, step) {
  var done = step.state === 'done' || step.state === 'notneeded';
  var buttons = '';
  if (step.state === 'notneeded') {
    buttons = '<button class="btn btn-ghost btn-sm" style="flex-shrink:0" onclick="ssSetNotNeeded(' + project.id + ",'" + step.key + "',false)\">Undo</button>";
  } else {
    if (step.state === 'open' && step.canSkip) {
      buttons += '<button class="btn btn-ghost btn-sm" style="flex-shrink:0" onclick="ssSetNotNeeded(' + project.id + ",'" + step.key + "',true)\">Not needed</button>";
    }
    var subArg = step.sub ? ",'" + step.sub + "'" : '';
    buttons += '<button class="btn btn-em btn-sm" style="flex-shrink:0" onclick="sPTab(\'' + step.tab + "',null" + subArg + ')">Open</button>';
  }
  return (
    '<div class="task-item" data-setup-step="' + _escHtml(step.key) + '">' +
    '<div class="tcb' + (done ? ' done' : '') + '" style="cursor:default">' + (done ? '<span style="color: #000000;font-size:9px">✓</span>' : '') + '</div>' +
    '<div class="t-body"><div class="t-text">' + _escHtml(step.name) + '</div><div class="t-text">' + _escHtml(step.fact) + '</div></div>' +
    buttons +
    '</div>'
  );
}

/** The "Setup steps" block of one project: the list, or one folded line when every step is done or not needed. */
function ssHTML(project) {
  var result = ssComputeSteps(ssGather(project));
  var rows = result.steps
    .map(function (step) {
      return _ssRow(project, step);
    })
    .join('');
  if (result.complete) {
    return '<details class="setup-steps" style="margin-bottom:10px"><summary style="cursor:pointer;font-size:13px;font-weight:600">' + _escHtml(result.summary) + '</summary><div style="margin-top:8px">' + rows + '</div></details>';
  }
  return '<div class="setup-steps" style="margin-bottom:10px"><div style="font-size:13px;font-weight:600;margin-bottom:6px">Setup steps</div>' + rows + '</div>';
}

/** The click of "Not needed" or "Undo": the only write of this file. Saves the project list and draws the page again. */
function ssSetNotNeeded(projectId, key, on) {
  var project = projects.find(function (x) {
    return x.id === projectId;
  });
  if (!project) return;
  var flags = Object.assign({}, project.setupNotNeeded || {});
  if (on) flags[key] = true;
  else delete flags[key];
  if (Object.keys(flags).length) project.setupNotNeeded = flags;
  else delete project.setupNotNeeded;
  sset('en_projects', projects);
  renderDetail(project);
}
