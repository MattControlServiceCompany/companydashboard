// computations/integrity-check.js: the Integrity Check of a project (backlog 2ddfebd0, Matt 2026-12-01: "I trust none of the values in the site").
// It computes NO number of its own. For each key value it reads two things and compares them:
//   SHOWN = the value the display path produces (the Meter Performance table rows, the Baseline table map, the quarterly report data, the project roll-up).
//   OWNER = the value of the owner function in the calculation registry (getMeterSavings, getMonthBillRate, getMonthKwRate, getMeterBaselineMonths,
//           totalSavingsWithPresented, getPresentedRecords, ...).
// It only adds owner values together (a quarter is its months added), formats the formula text and sets the status of each row.
// It NEVER writes: a contracted meter whose stored baseline a page would still complete is named and the run stops (integrityCheckPending); nothing is
// saved, no function that saves is called, and no cost, rate or baseline is changed.
//
// integrityCheckRun(projId) -> {
//   projId, ranAt, blocked: [text] (non-empty = the run did not start; see integrityCheckPending), notes: [text],
//   rows: [{ group, label, where, shown, owner, unit ('$' | 'use' | 'rate'), status, formula, ownerFn, nav, note }],
//   summary: { total, match, mismatch, frozen, text }
// }
// status: 'match' | 'mismatch' | 'frozen'. 'frozen' = a presented (frozen) figure that differs from a live recompute: expected, never an error.
// Source links (nav) are the ones lib/calc-trace.js opens: { kind: 'perf' | 'baseline', projId, bldgId, meterId } or { kind: 'page', projId, tab }.
// Depends on: computations/savings.js, rates.js, normalization.js, lib/perf-table.js; collectReportData (app/report-engine.js) when present.

var IC_TOLERANCE = { '$': 0.005, use: 0.005, rate: 0.000001 };
var IC_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// The groups in the order the panel shows them: id, title, one sentence on what is compared.
var IC_GROUPS = [
  { id: 'meterSavings', title: 'Savings per meter and quarter', about: 'Meter Performance table (Utility Data and reports) against getMeterSavings.' },
  { id: 'meterUnits', title: 'Units saved per meter and quarter', about: 'Meter Performance table against the units getMeterSavings books (contract projects).' },
  { id: 'rateUsed', title: 'Rates used per meter-month', about: 'The rate in the Meter Performance table against getMonthBillRate and getMonthKwRate of the same month.' },
  { id: 'baseline', title: 'Baseline per meter-month and per meter', about: 'The baseline table and totals against getMeterBaselineMonths (baselineMonthValues).' },
  { id: 'rollup', title: 'Project savings per quarter: roll-up against its meters', about: 'getProjectSavingsByYM (Home, Dashboard) against the meters above added up.' },
  { id: 'report', title: 'Quarterly report against the Dashboard figures', about: 'collectReportData totals (the report pages) against getProjectSavingsTotal (Dashboard, Home).' },
  { id: 'presented', title: 'Presented quarters against the frozen record', about: 'What the site shows for a presented period against the stored presented record.' },
];

function _icMoney(v) {
  if (typeof v !== 'number' || !isFinite(v)) return String(v);
  return (v < 0 ? '-' : '') + '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function _icNum(v, unit) {
  if (typeof v !== 'number' || !isFinite(v)) return String(v);
  if (unit === '$') return _icMoney(v);
  if (unit === 'rate') return v.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 6 });
  return v.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}
function _icMonthLabel(ym) {
  return IC_MONTHS[Number(ym.slice(5, 7)) - 1] + ' ' + ym.slice(0, 4);
}
function _icQuarterLabel(key) {
  return key.replace('-Q', ' Q');
}
// The three months of a quarter key 'YYYY-Qn' (presentedMonthRange is the owner of "every month from a to z").
function _icQuarterMonths(key) {
  var y = key.slice(0, 4);
  var q = Number(key.slice(6));
  var pad = function (n) {
    return String(n).padStart(2, '0');
  };
  return presentedMonthRange(y + '-' + pad(q * 3 - 2), y + '-' + pad(q * 3));
}
function _icProject(projId) {
  var list = typeof projects !== 'undefined' ? projects : [];
  return (list || []).find(function (p) {
    return String(p.id) === String(projId);
  }) || null;
}
function _icMeterName(b, m) {
  return (b.name || 'Building') + ', ' + (m.commodity || 'Meter') + (m.name || m.account ? ' ' + (m.name || m.account) : '');
}
function _icSum(list, field) {
  return list.reduce(function (s, r) {
    var v = r[field];
    return s + (typeof v === 'number' && isFinite(v) ? v : 0);
  }, 0);
}
function _icBillsOfMonth(bills, ym) {
  return bills.filter(function (b) {
    return billMonth(b, bills) === ym;
  });
}

// The meters a check reads: in the baseline, with a baseline of three months or more, bills sorted as getBuildingSavingsByYM sorts them.
function _icMeters(projId) {
  var proj = _icProject(projId);
  var incl = (proj && proj.inclMonths) || {};
  var out = [];
  (getUDBldgs(projId) || []).forEach(function (b) {
    (b.meters || []).forEach(function (m) {
      if (isBaselineExcluded(projId, m.id)) return;
      if (!m.baseline || !m.baseline.months || m.baseline.months.length < 3) return;
      var bills = (m.bills || []).slice().sort(function (a, c) {
        return (a.start || '').localeCompare(c.start || '');
      });
      out.push({ b: b, m: m, bills: bills, incl: incl });
    });
  });
  return out;
}

// integrityCheckPending(projId) - the meters of a contracted project whose stored baseline a page would still write when it opens (a
// first freeze, or a completed kW part, history or rate field). The check never writes, so it names them and does not run.
// The test is the owner function freezeContractBaseline run on a COPY of the meter: true = it would write. [] = nothing would be written.
function integrityCheckPending(projId) {
  var pending = [];
  if (!projHasContract(projId)) return pending;
  _icMeters(projId).forEach(function (e) {
    if (!e.bills.length) return;
    var copy = JSON.parse(JSON.stringify(e.m));
    var wx = getWeatherForBuilding(projId, e.b.id).byYm;
    if (freezeContractBaseline(copy, e.bills, e.incl, wx, projId)) pending.push(_icMeterName(e.b, e.m));
  });
  return pending;
}

function _icAdd(out, group, spec) {
  var tol = spec.tol != null ? spec.tol : IC_TOLERANCE[spec.unit] != null ? IC_TOLERANCE[spec.unit] : 0.005;
  var status = spec.status || (Math.abs(spec.shown - spec.owner) <= tol ? 'match' : 'mismatch');
  out.push({
    group: group,
    label: spec.label,
    where: spec.where,
    shown: spec.shown,
    owner: spec.owner,
    unit: spec.unit,
    status: status,
    formula: spec.formula || '',
    ownerFn: spec.ownerFn || '',
    nav: spec.nav || null,
    note: spec.note || '',
  });
}

// Group the months of a list by calendar quarter key: { 'YYYY-Qn': [ym] } in order.
function _icByQuarter(yms) {
  var q = {};
  yms.forEach(function (ym) {
    var k = quarterKeyOfYM(ym);
    (q[k] = q[k] || []).push(ym);
  });
  return q;
}

function _icMeterChecks(projId, rows, notes) {
  var contract = projHasContract(projId);
  var meterQuarterOwner = {}; // { 'YYYY-Qn': owner dollars of every meter added }, for the roll-up group
  _icMeters(projId).forEach(function (e) {
    var b = e.b,
      m = e.m;
    var name = _icMeterName(b, m);
    var perfNav = { kind: 'perf', projId: projId, bldgId: b.id, meterId: m.id };
    var sav = getMeterSavings(m, e.bills, e.incl, projId, b.id);
    var perf = buildMeterPerfTableHTML(m, e.bills, e.incl, { mode: 'report', projId: projId, bldgId: b.id });
    var perfRows = perf.rows || [];
    var byQ = _icByQuarter(Object.keys(sav.byYM).sort());
    Object.keys(byQ).forEach(function (qk) {
      var yms = byQ[qk];
      var ownerDollars = yms.reduce(function (s, ym) {
        return s + sav.byYM[ym];
      }, 0);
      meterQuarterOwner[qk] = (meterQuarterOwner[qk] || 0) + ownerDollars;
      var shownRows = perfRows.filter(function (r) {
        return yms.indexOf(r.ym) > -1;
      });
      _icAdd(rows, 'meterSavings', {
        label: name + ', ' + _icQuarterLabel(qk),
        where: 'Meter Performance table, Total column',
        shown: _icSum(shownRows, 'savings'),
        owner: ownerDollars,
        unit: '$',
        formula: yms.map(function (ym) { return _icMonthLabel(ym) + ' ' + _icMoney(sav.byYM[ym]); }).join(' + ') + ' = ' + _icMoney(ownerDollars) + ' (each month = (baseline use - actual use) x the month rate)',
        ownerFn: 'getMeterSavings (computations/savings.js)',
        nav: perfNav,
      });
      var unitField = m.commodity === 'Electric' ? 'kwh' : m.commodity === 'Gas' ? 'therms' : m.commodity === 'Propane' ? 'gallons' : null;
      if (contract && unitField) {
        var ownerUnits = yms.reduce(function (s, ym) {
          return s + ((sav.unitsByYM[ym] || {})[unitField] || 0);
        }, 0);
        _icAdd(rows, 'meterUnits', {
          label: name + ', ' + _icQuarterLabel(qk) + ' (' + unitField + ' saved)',
          where: 'Meter Performance table, Saved column',
          shown: _icSum(shownRows, 'sav'),
          owner: ownerUnits,
          unit: 'use',
          tol: yms.length + IC_TOLERANCE.use, // the table shows each month in whole units (baseline and actual each rounded, so up to 1 off), the owner keeps the decimals
          formula: yms.map(function (ym) { return _icMonthLabel(ym) + ' ' + _icNum((sav.unitsByYM[ym] || {})[unitField] || 0, 'use'); }).join(' + ') + ' = ' + _icNum(ownerUnits, 'use') + ' ' + unitField + ' (baseline use - actual use)',
          ownerFn: 'getMeterSavings unitsByYM (computations/savings.js)',
          nav: perfNav,
        });
      }
    });
    // Rates used: the month rate of the Meter Performance row against the rate owners, over the month's own bills.
    perfRows.forEach(function (r) {
      if (r.weatherMissing || r.pinned || r.rateIncomplete) return;
      var bfr = _icBillsOfMonth(e.bills, r.ym);
      if (!bfr.length) return;
      var label = name + ', ' + _icMonthLabel(r.ym);
      var addRate = function (what, shown, owner, ownerFn, formulaText) {
        if (!(owner > 0)) return; // no rate on the bills (a cascade or peer rate fills it): not a bill-rate check
        _icAdd(rows, 'rateUsed', {
          label: label + ' (' + what + ')',
          where: 'Meter Performance table, rate column',
          shown: shown || 0,
          owner: owner,
          unit: 'rate',
          formula: formulaText + ' = ' + _icNum(owner, 'rate') + ' over ' + bfr.length + ' bill' + (bfr.length === 1 ? '' : 's'),
          ownerFn: ownerFn,
          nav: { kind: 'bills', projId: projId, bldgId: b.id, meterId: m.id },
        });
      };
      if (m.commodity === 'Electric') {
        addRate('$/kWh', r.kwhRate, getMonthBillRate(bfr, 'kwh'), 'getMonthBillRate (computations/rates.js)', 'kWh charges / kWh of the month');
        addRate('$/kW', r.moKwRate, getMonthKwRate(bfr), 'getMonthKwRate (computations/rates.js)', 'each kW charge / its own kW of the month');
      } else if (m.commodity === 'Gas' && r.rawUsage > 0) {
        addRate('$/therm', r.thermRate, getMonthBillRate(bfr, 'gas'), 'getMonthBillRate (computations/rates.js)', 'gas charges / therms of the month');
      }
    });
    _icBaselineChecks(projId, e, rows);
  });
  return meterQuarterOwner;
}

// Baseline per meter-month and per meter: the baseline table map and totals against getMeterBaselineMonths.
function _icBaselineChecks(projId, e, rows) {
  var b = e.b,
    m = e.m;
  var wx = getWeatherForBuilding(projId, b.id).byYm;
  var basis = getProjectCostBasis(projId);
  var base = e.bills.length ? getMeterBaselineMonths(m, e.bills, e.incl, basis, wx) : null;
  if (!base) return;
  var name = _icMeterName(b, m);
  var nav = { kind: 'baseline', projId: projId, bldgId: b.id, meterId: m.id };
  var shownMap = getMeterBaselineMap(m, base.map, basis);
  var isElec = m.commodity === 'Electric';
  var useField = isElec ? 'kwh' : m.commodity === 'Gas' ? 'therms' : m.commodity === 'Propane' ? 'gallons' : 'kgal';
  var mapOf = isElec ? shownMap.elecByMo : m.commodity === 'Gas' ? shownMap.gasByMo : m.commodity === 'Propane' ? shownMap.propaneByMo : shownMap.waterByMo;
  var costField = isElec ? 'totalCost' : 'cost';
  var ownerUse = 0,
    ownerCost = 0;
  for (var mo = 0; mo < 12; mo++) {
    var v = base.byMo[mo];
    var s = mapOf[mo];
    if (!v || !s) continue;
    ownerUse += v.use;
    ownerCost += v.cost;
    var lbl = name + ', baseline ' + IC_MONTHS[mo];
    _icAdd(rows, 'baseline', {
      label: lbl + ' (use, ' + useField + ')',
      where: 'Baseline table (Utility Data, report Baseline Data)',
      shown: s[useField],
      owner: v.use,
      unit: 'use',
      formula: 'normalized baseline use of ' + IC_MONTHS[mo] + ' = ' + _icNum(v.use, 'use'),
      ownerFn: 'getMeterBaselineMonths, baselineMonthValues (computations/normalization.js)',
      nav: nav,
    });
    _icAdd(rows, 'baseline', {
      label: lbl + ' (cost)',
      where: 'Baseline table (Utility Data, report Baseline Data)',
      shown: s[costField],
      owner: v.cost,
      unit: '$',
      formula: _icNum(v.use, 'use') + ' x ' + _icNum(v.rateKwh, 'rate') + ' + kW dollars ' + _icMoney(v.kwCost) + ' + fixed charges ' + _icMoney(v.otherCost) + ' = ' + _icMoney(v.cost),
      ownerFn: 'getMeterBaselineMonths, baselineMonthValues (computations/normalization.js)',
      nav: nav,
    });
    if (isElec) {
      _icAdd(rows, 'baseline', {
        label: lbl + ' (kW)',
        where: 'Baseline table (Utility Data, report Baseline Data)',
        shown: s.demandKW,
        owner: v.kw,
        unit: 'use',
        formula: 'baseline Actual kW of ' + IC_MONTHS[mo] + ' = ' + _icNum(v.kw, 'use'),
        ownerFn: 'getMeterBaselineMonths, baselineMonthValues (computations/normalization.js)',
        nav: nav,
      });
    }
  }
  var totals = getMeterBaselineTotals(m, e.bills, e.incl, basis, wx);
  _icAdd(rows, 'baseline', {
    label: name + ', baseline year total (use, ' + useField + ')',
    where: 'Dashboard and project header baseline',
    shown: totals[isElec ? 'kwh' : m.commodity === 'Gas' ? 'therms' : m.commodity === 'Propane' ? 'gallons' : 'kgal'],
    owner: ownerUse,
    unit: 'use',
    formula: 'the 12 baseline months added = ' + _icNum(ownerUse, 'use'),
    ownerFn: 'getMeterBaselineMonths (computations/normalization.js)',
    nav: nav,
  });
  _icAdd(rows, 'baseline', {
    label: name + ', baseline year total (cost)',
    where: 'Dashboard and project header baseline',
    shown: totals.cost,
    owner: ownerCost,
    unit: '$',
    formula: 'the 12 baseline months added = ' + _icMoney(ownerCost),
    ownerFn: 'getMeterBaselineMonths (computations/normalization.js)',
    nav: nav,
  });
}

// Project quarter: the roll-up (getProjectSavingsByYM) against the meters added up, and the report data against the Dashboard owner.
function _icProjectChecks(projId, rows, notes, meterQuarterOwner) {
  var projNav = { kind: 'page', projId: projId, tab: 'dashboard' };
  var rollup = getProjectSavingsByYM(projId);
  var allYMs = Object.keys(rollup).sort();
  var byQ = _icByQuarter(allYMs);
  var perBldg = {};
  (getUDBldgs(projId) || []).forEach(function (b) {
    perBldg[b.id] = getBuildingSavingsByYM(b, projId);
  });
  var hasReport = typeof collectReportData === 'function';
  if (!hasReport) notes.push('The quarterly report data builder (collectReportData) is not loaded here, so the report group was not run.');
  Object.keys(byQ).forEach(function (qk) {
    var yms = _icQuarterMonths(qk);
    var label = _icQuarterLabel(qk);
    var rolled = yms.reduce(function (s, ym) { return s + (rollup[ym] || 0); }, 0);
    _icAdd(rows, 'rollup', {
      label: 'Project, ' + label + ' (before the $0 floor)',
      where: 'Home and Dashboard roll-up',
      shown: rolled,
      owner: meterQuarterOwner[qk] || 0,
      unit: '$',
      formula: yms.map(function (ym) { return _icMonthLabel(ym) + ' ' + _icMoney(rollup[ym] || 0); }).join(' + ') + ' = ' + _icMoney(rolled) + ' (the meter rows of group 1 added: ' + _icMoney(meterQuarterOwner[qk] || 0) + ')',
      ownerFn: 'getMeterSavings of each meter (computations/savings.js)',
      nav: projNav,
    });
    if (!hasReport) return;
    var ownerQ = getProjectSavingsTotal(projId, yms);
    if (ownerQ.weatherWaiting && ownerQ.weatherWaiting[qk]) return; // no figure for a quarter that waits for weather
    var rpt = collectReportData(projId, null, new Date().toISOString().slice(0, 10), 'quarterly', { quarter: Number(qk.slice(6)), year: Number(qk.slice(0, 4)) });
    if (!rpt || !rpt.totals) {
      notes.push('The report data of ' + label + ' could not be built, so its report rows were not run.');
      return;
    }
    _icAdd(rows, 'report', {
      label: 'Project billed savings, ' + label,
      where: 'Quarterly report, results page total',
      shown: rpt.totals.savings,
      owner: ownerQ.total,
      unit: '$',
      formula: 'the quarter net ' + _icMoney(ownerQ.measured) + ', not below $0 = ' + _icMoney(ownerQ.total),
      ownerFn: 'getProjectSavingsTotal, billableSavingsWithPresented (computations/savings.js)',
      nav: projNav,
    });
    (rpt.buildings || []).forEach(function (bd) {
      if (!(bd.id in ownerQ.byBldg)) return;
      _icAdd(rows, 'report', {
        label: bd.name + ', ' + label,
        where: 'Quarterly report, building savings',
        shown: bd.savings,
        owner: ownerQ.byBldg[bd.id],
        unit: '$',
        formula: 'the building months of the quarter added = ' + _icMoney(ownerQ.byBldg[bd.id]),
        ownerFn: 'getProjectSavingsTotal byBldg (computations/savings.js)',
        nav: projNav,
      });
    });
    var upTo = allYMs.filter(function (ym) { return ym <= yms[2]; });
    var cum = getProjectSavingsTotal(projId, upTo);
    _icAdd(rows, 'report', {
      label: 'Project billed to date through ' + label,
      where: 'Quarterly report, billed to date',
      shown: rpt.totals.cumulativeSavings,
      owner: cum.total,
      unit: '$',
      formula: 'each quarter up to ' + label + ', not below $0, added = ' + _icMoney(cum.total),
      ownerFn: 'getProjectSavingsTotal, billableSavingsWithPresented (computations/savings.js)',
      nav: projNav,
    });
  });
  _icPresentedChecks(projId, rows, notes, perBldg, rollup, hasReport);
}

// Presented records: what the site shows for the period against the stored record; the live recompute is information, never an error.
function _icPresentedChecks(projId, rows, notes, perBldg, rollup, hasReport) {
  var projNav = { kind: 'page', projId: projId, tab: 'dashboard' };
  getPresentedRecords(projId).forEach(function (rec) {
    var months = presentedMonthRange(rec.periodStart, rec.periodEnd);
    var qk = months.length === 3 && quarterKeyOfYM(months[0]) === quarterKeyOfYM(months[2]) && Number(months[0].slice(5, 7)) % 3 === 1 ? quarterKeyOfYM(months[0]) : null;
    var label = qk ? _icQuarterLabel(qk) : _icMonthLabel(rec.periodStart) + ' to ' + _icMonthLabel(rec.periodEnd);
    var shown = totalSavingsWithPresented(projId, months, perBldg);
    if (rec.totalDollars != null) {
      _icAdd(rows, 'presented', {
        label: 'Presented ' + label + ', project',
        where: 'Dashboard and Home (presented-aware total)',
        shown: shown.total,
        owner: rec.totalDollars,
        unit: '$',
        formula: 'the frozen record of ' + label + ' = ' + _icMoney(rec.totalDollars),
        ownerFn: 'getPresentedRecords (computations/savings.js)',
        nav: projNav,
      });
      var live = months.reduce(function (s, ym) { return s + (rollup[ym] || 0); }, 0);
      var differs = Math.abs(live - rec.totalDollars) > IC_TOLERANCE['$'];
      _icAdd(rows, 'presented', {
        label: 'Presented ' + label + ', recompute from the current bills',
        where: 'Frozen record (presented to the client)',
        shown: rec.totalDollars,
        owner: live,
        unit: '$',
        status: differs ? 'frozen' : 'match',
        formula: months.map(function (ym) { return _icMonthLabel(ym) + ' ' + _icMoney(rollup[ym] || 0); }).join(' + ') + ' = ' + _icMoney(live) + ' now, against ' + _icMoney(rec.totalDollars) + ' presented',
        ownerFn: 'getProjectSavingsByYM (computations/savings.js)',
        nav: projNav,
        note: differs ? 'Presented (frozen). The figure given to the client is kept; the bills now give another figure. This is not an error.' : '',
      });
      if (qk && hasReport) {
        var rpt = collectReportData(projId, null, new Date().toISOString().slice(0, 10), 'quarterly', { quarter: Number(qk.slice(6)), year: Number(qk.slice(0, 4)) });
        if (rpt && rpt.totals) {
          _icAdd(rows, 'presented', {
            label: 'Presented ' + label + ', report',
            where: 'Quarterly report, results page total',
            shown: rpt.totals.savings,
            owner: floorQuarterSavings(rec.totalDollars),
            unit: '$',
            formula: 'the frozen record ' + _icMoney(rec.totalDollars) + ', not below $0 = ' + _icMoney(floorQuarterSavings(rec.totalDollars)),
            ownerFn: 'getPresentedRecords, floorQuarterSavings (computations/savings.js)',
            nav: projNav,
          });
        }
      }
    }
    Object.keys(rec.buildings || {}).forEach(function (id) {
      var f = rec.buildings[id];
      if (!f || f.dollars == null || !(id in shown.byBldg)) return;
      var bldg = (getUDBldgs(projId) || []).find(function (x) { return String(x.id) === String(id); });
      _icAdd(rows, 'presented', {
        label: 'Presented ' + label + ', ' + (bldg ? bldg.name : 'building ' + id),
        where: 'Dashboard (presented-aware building figure)',
        shown: shown.byBldg[id],
        owner: f.dollars,
        unit: '$',
        formula: 'the frozen record of the building = ' + _icMoney(f.dollars),
        ownerFn: 'getPresentedRecords (computations/savings.js)',
        nav: projNav,
      });
    });
  });
}

function integrityCheckRun(projId) {
  var out = { projId: projId, ranAt: new Date().toISOString(), blocked: [], notes: [], rows: [], summary: null };
  if (!_icProject(projId)) {
    out.blocked.push('The project was not found.');
    return out;
  }
  var pending = integrityCheckPending(projId);
  if (pending.length) {
    out.blocked.push('The stored baseline of ' + pending.length + ' meter' + (pending.length === 1 ? '' : 's') + ' is not complete yet: ' + pending.slice(0, 5).join('; ') + (pending.length > 5 ? '; and ' + (pending.length - 5) + ' more' : '') + '. The Integrity Check never writes. Open the Utility Data tab of the project once (that stores the baseline), then run the check again.');
    return out;
  }
  var meterQuarterOwner = _icMeterChecks(projId, out.rows, out.notes);
  _icProjectChecks(projId, out.rows, out.notes, meterQuarterOwner);
  var order = { mismatch: 0, frozen: 1, match: 2 };
  var groupIdx = {};
  IC_GROUPS.forEach(function (g, i) { groupIdx[g.id] = i; });
  out.rows = out.rows
    .map(function (r, i) { return { r: r, i: i }; })
    .sort(function (a, b) { return groupIdx[a.r.group] - groupIdx[b.r.group] || order[a.r.status] - order[b.r.status] || a.i - b.i; })
    .map(function (x) { return x.r; });
  var count = function (s) { return out.rows.filter(function (r) { return r.status === s; }).length; };
  var total = out.rows.length;
  var mismatch = count('mismatch');
  var frozen = count('frozen');
  out.summary = {
    total: total,
    match: count('match'),
    mismatch: mismatch,
    frozen: frozen,
    text: (mismatch ? mismatch + ' of ' + total + ' differ' : total ? 'All ' + total + ' checks match' : 'No checks to run: the project has no meter with a baseline and bills') + (frozen ? '. ' + frozen + ' presented (frozen) figure' + (frozen === 1 ? '' : 's') + ' differ from a recompute from the current bills; the client figure is kept, this is not an error' : ''),
  };
  return out;
}
