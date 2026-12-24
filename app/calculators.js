/* ══════════════════════════════════════════════════════
         HVAC LOAD ESTIMATION — Per-Building with Reverse Utility Analysis
      ══════════════════════════════════════════════════════ */
let _hvlSelBldg = {}; // track selected building per project
let _hvlMethod = {}; // track selected method per project-building
let _hvlRevData = {}; // reverse utility analysis data per project-building
let _hvlDirty = {}; // unsaved-changes flag per project (autocalculate, 2026-09-22)

const EQUIP_TYPES = [
  'Interior Lighting',
  'Exterior Lighting',
  'Cooling',
  'Electric Heating',
  'Ventilation Fans',
  'Pumps',
  'Plug Loads',
  'Generic Elect. Equipment',
];
const GAS_EQUIP_TYPES = ['Gas Heating', 'Domestic Hot Water', 'Kitchen Equipment', 'Other Gas'];
const EQUIP_UNITS = ['Watts', 'kW', 'Hp'];
const GAS_EQUIP_UNITS = ['Btu/hr', 'BHp', 'lbs/hr', 'MMBtu/hr'];
const MO_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function _hvlKey(projId, bldgId) {
  return projId + '_' + bldgId;
}

function _getRevData(projId, bldgId) {
  const k = _hvlKey(projId, bldgId);
  if (!_hvlRevData[k])
    _hvlRevData[k] = {
      equipment: [],
      gasEquipment: [],
      heatingMonths: [0, 1, 2, 3, 10, 11],
      coolingMonths: [4, 5, 6, 7, 8, 9],
    };
  // Also persist in project data
  const p = projects.find((x) => x.id === projId);
  if (p) {
    if (!p.hvacRevData) p.hvacRevData = {};
    if (p.hvacRevData[bldgId]) {
      _hvlRevData[k] = p.hvacRevData[bldgId];
    }
  }
  return _hvlRevData[k];
}

function _saveRevData(projId, bldgId) {
  const k = _hvlKey(projId, bldgId);
  const p = projects.find((x) => x.id === projId);
  if (p) {
    if (!p.hvacRevData) p.hvacRevData = {};
    p.hvacRevData[bldgId] = _hvlRevData[k];
    sset('en_projects', projects);
  }
}

function initHvacLoadTab(projId) {
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  const wrap = document.getElementById('hvl-container-' + projId);
  if (!wrap) return;
  const bldgs = getUDBldgs(projId);
  if (!_hvlSelBldg[projId] && bldgs.length) _hvlSelBldg[projId] = bldgs[0].id;
  const selBid = _hvlSelBldg[projId];
  const selBldg = bldgs.find((b) => b.id === selBid);

  // Building selector bar
  const bldgPills = bldgs
    .map((b) => {
      const active = b.id === selBid;
      return `<button class="ptpill${active ? ' sel' : ''}" onclick="_hvlSelectBldg(${projId},'${b.id}')" style="${active ? 'background:var(--accent-dim);border-color:var(--accent);color:var(--accent)' : ''}">
            ${_escHtml(b.name || 'Building')} ${b.sqft ? '<span style=\"font-size:10px\">(' + Number(b.sqft).toLocaleString() + ' sf)</span>' : ''}
          </button>`;
    })
    .join('');

  if (!bldgs.length) {
    wrap.innerHTML = `<div style="padding:40px;text-align:center;color:var(--text3);font-size:13px">
            No buildings in Utility Data for this project yet.<br>Add buildings and meters in the <strong style="color:var(--accent)">Utility Data</strong> tab.
          </div>`;
    return;
  }

  const method = _hvlMethod[_hvlKey(projId, selBid)] || 'thumb';

  wrap.innerHTML = `
          <div style="padding:10px 16px;border-bottom:1px solid var(--border);font-size:13px;color:var(--text);line-height:1.45;flex-shrink:0">Estimates how much of each building's electricity, electric demand and gas goes to heating and cooling, starting from its baseline utility bills. <strong>Next step:</strong> pick a building, check the percentages under Method, then click Save so the building counts in the project total.</div>
          <div style="padding:12px 16px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:12px;flex-wrap:wrap;flex-shrink:0">
            <span style="font-size:13px;font-weight:700;color:var(--text)">🌡️ HVAC Load Estimation</span>
            <span style="font-size:11px;color:var(--text3)">Building:</span>
            ${bldgs.length > 8
              ? `<select aria-label="Building" onchange="_hvlSelectBldg(${projId},this.value)" style="font-size:12px;padding:4px 8px;background:var(--s2);border:1px solid var(--border);color:var(--text);border-radius:6px;min-width:260px;max-width:420px">${bldgs.map((b) => `<option value="${_escHtml(b.id)}"${b.id === selBid ? ' selected' : ''}>${_escHtml(b.name || 'Building')}${b.sqft ? ' (' + Number(b.sqft).toLocaleString() + ' sf)' : ''}</option>`).join('')}</select>`
              : `<div style="display:flex;gap:4px;flex-wrap:wrap">${bldgPills}</div>`}
            <div style="margin-left:auto;display:flex;align-items:center;gap:10px">
              <span id="hvl-savedts-${projId}" style="font-size:11px;color:var(--text3)">${_hvlSavedLabel(selBldg)}</span>
              <span id="hvl-unsaved-${projId}" style="font-size:11px;color:var(--warn);display:none">● Unsaved changes</span>
              <button class="btn btn-em btn-sm" onclick="hvacLoadSave(${projId})">💾 Save</button>
            </div>
          </div>
          <div style="padding:16px;overflow-y:auto;flex:1;min-height:0">
            <div id="hvl-rollup-${projId}"></div>
            <div id="hvl-source-${projId}" style="margin-bottom:16px"></div>
            <div id="hvl-baseline-summary-${projId}" style="margin-bottom:16px"></div>
            <div class="card" style="margin-bottom:16px">
              <div class="card-hdr"><span class="card-title">Method</span></div>
              <div style="padding:12px 16px;display:flex;gap:8px;flex-wrap:wrap">
                <button class="btn btn-sm hvl-method-btn${method === 'thumb' ? ' active' : ''}" onclick="hvacLoadMethod(${projId},'thumb',this)">📐 Rules of Thumb</button>
                <button class="btn btn-sm hvl-method-btn${method === 'benchmark' ? ' active' : ''}" onclick="hvacLoadMethod(${projId},'benchmark',this)">📊 Building Benchmark</button>
                <button class="btn btn-sm hvl-method-btn${method === 'nameplate' ? ' active' : ''}" onclick="hvacLoadMethod(${projId},'nameplate',this)">🔧 Nameplate Data</button>
                <button class="btn btn-sm hvl-method-btn${method === 'reverse' ? ' active' : ''}" onclick="hvacLoadMethod(${projId},'reverse',this)">📊 Reverse Utility Analysis</button>
              </div>
            </div>
            <div id="hvl-method-content-${projId}"></div>
            <div id="hvl-results-${projId}"></div>
          </div>`;

  // Project total of the buildings' saved estimates (computed, never stored)
  _hvlRenderRollup(projId);
  // Render the "Where these numbers come from" box (which data the estimate uses + the annual-totals entry)
  _hvlRenderSourceCard(projId, selBldg);
  // Render baseline summary for selected building
  _hvlRenderBaselineSummary(projId, selBldg);
  // Render method content (restores any previously saved raw inputs for this building/method)
  _hvlRenderMethod(projId, selBid, method);

  // Autocalculate (2026-09-22): outputs recompute from the stored/restored inputs whenever the
  // tab opens, with no Calculate click required. Wire a delegated input/change listener ONCE per
  // container so every future edit also recomputes live; only user edits (not the initial render)
  // mark the unsaved-changes indicator.
  if (!wrap._hvlWired) {
    const _hvlOnEdit = (e) => {
      if (e.target && e.target.classList && e.target.classList.contains('hvl-in')) _hvlMarkDirtyAndCalc(projId);
    };
    wrap.addEventListener('input', _hvlOnEdit);
    wrap.addEventListener('change', _hvlOnEdit);
    wrap._hvlWired = true;
  }
  if (method !== 'reverse') {
    requestAnimationFrame(() => hvacLoadCalc(projId));
  }
}

// Live recompute on every input edit (autocalculate, 2026-09-22) — marks the unsaved-changes
// indicator; the Save button is the only thing that writes to storage.
function _hvlMarkDirtyAndCalc(projId) {
  _hvlDirty[projId] = true;
  const dot = document.getElementById('hvl-unsaved-' + projId);
  if (dot) dot.style.display = '';
  const method = _hvlSelBldg[projId] ? _hvlMethod[_hvlKey(projId, _hvlSelBldg[projId])] || 'thumb' : 'thumb';
  if (method !== 'reverse') hvacLoadCalc(projId);
}

// The stored HVAC Load Estimate of ONE building: b.hvacLoad = { savedAt, est, inputs }. The building is the one
// place it lives (shared by every project of the customer); there is no project-level copy. Returns null when
// the building has none.
function hvacLoadStoredFor(projId, bldgId) {
  const b = typeof getUDBldg === 'function' ? getUDBldg(projId, bldgId) : null;
  return b && b.hvacLoad && b.hvacLoad.est ? b.hvacLoad : null;
}

// hvacEstimateForBuilding - the ONE estimate of a building that every end-use reader uses (getEndUse, the project
// roll-up). It is calculated now from the building's data (resolveHvacLoadData) and the building's saved method
// inputs (b.hvacLoad.inputs), never read back from a stored snapshot: b.hvacLoad.est is a copy of an old
// calculation (or a moved-over project estimate) and must not hold a split over the bills. With monthly bills the
// end-use split is the measured baseload split (computeHvacLoadEstimate, est.basis); a percentage replaces it only
// when a person typed it (inputs.<field>Override), and Rules of Thumb applies to annual-only data.
// Returns null when the building has no utility data, else { est, resolved, estimate, savedAt, method }.
//   estimate = 'saved' when a person saved inputs for this building, else 'default' (nobody saved anything yet).
function hvacEstimateForBuilding(projId, bldgId) {
  const b = typeof getUDBldg === 'function' ? getUDBldg(projId, bldgId) : null;
  if (!b) return null;
  const resolved = resolveHvacLoadData(projId, b);
  if (resolved.source === 'none') return null;
  const stored = b.hvacLoad || null;
  const byMethod = (stored && stored.inputs) || {};
  const storedMethod = stored && stored.est && stored.est.method;
  const method = storedMethod && byMethod[storedMethod] ? storedMethod : 'thumb';
  let inputs = byMethod[method];
  if (method === 'thumb') {
    // The three percentages that default from the bills are used only when a person overrode them.
    const d = _hvlThumbDefaults(projId, bldgId);
    const saved = byMethod.thumb || {};
    inputs = Object.assign({}, d);
    ['coolKwhPct', 'heatKwhPct'].forEach((f) => {
      if (saved[f] != null) inputs[f] = saved[f];
    });
    ['kwhPct', 'kwPct', 'gasPct'].forEach((f) => {
      if (saved[f + 'Override'] === true) {
        inputs[f] = saved[f];
        inputs[f + 'Override'] = true;
      }
    });
  }
  const est = computeHvacLoadEstimate(method, resolved, inputs, parseInt(b.sqft) || 0);
  const savedAt = (stored && stored.savedAt) || null;
  return { est, resolved, estimate: savedAt ? 'saved' : 'default', savedAt, method };
}

// Project roll-up of the buildings' estimates (hvacEstimateForBuilding), computed every time and never stored.
// Sums the annual totals of every building that has utility data; `saved` counts the ones a person
// actually saved (savedAt set).
const _HVL_ROLLUP_FIELDS = [
  'totalKwh',
  'totalKw',
  'totalGas',
  'hvacKwh',
  'nonHvacKwh',
  'hvacKw',
  'nonHvacKw',
  'hvacGasT',
  'nonHvacGas',
  'coolKwhTotal',
  'heatKwhTotal',
];
function hvacLoadProjectRollup(projId) {
  const out = { buildings: 0, saved: 0, of: 0 };
  _HVL_ROLLUP_FIELDS.forEach((f) => (out[f] = 0));
  // "of" is the one project building count (getProjectBuildingCounts, app/utility-data.js): the Unmatched Bills bucket is not a building.
  const bldgs = typeof getUDBldgs === 'function' ? getUDBldgs(projId).filter((b) => !isUnmatchedSentinelBldg(b)) : [];
  out.of = getProjectBuildingCounts(projId).listed;
  bldgs.forEach((b) => {
    const r = hvacEstimateForBuilding(projId, b.id);
    if (!r) return;
    out.buildings++;
    if (r.savedAt) out.saved++;
    _HVL_ROLLUP_FIELDS.forEach((f) => (out[f] += r.est[f] || 0));
  });
  return out;
}

function _hvlRenderRollup(projId) {
  const wrap = document.getElementById('hvl-rollup-' + projId);
  if (!wrap) return;
  const r = hvacLoadProjectRollup(projId);
  const n = (v) => Math.round(v).toLocaleString();
  wrap.innerHTML = r.buildings
    ? `<div id="hvl-rollup-line-${projId}" style="background:var(--s1);border:1px solid var(--border);border-radius:8px;padding:10px 14px;font-size:12px;color:var(--text2);margin-bottom:16px"><strong style="color:var(--text)">Project total: ${r.buildings} of ${r.of} buildings have an estimate.</strong> Heating and cooling: ${n(r.hvacKwh)} kWh per year, ${n(r.hvacGasT)} Therms per year. Added up from the buildings, never stored on its own.</div>`
    : '';
}

function _hvlSavedLabel(b) {
  const at = b && b.hvacLoad && b.hvacLoad.savedAt;
  return at ? 'Last saved: ' + new Date(at).toLocaleString() : '';
}

function _hvlUpdateSaveUI(projId) {
  const ts = document.getElementById('hvl-savedts-' + projId);
  if (ts) ts.textContent = _hvlSavedLabel(getUDBldg(projId, _hvlSelBldg[projId]));
  const dot = document.getElementById('hvl-unsaved-' + projId);
  if (dot) dot.style.display = 'none';
}

/* ── Persist / restore raw method inputs across Save + reload (2026-09-22) ── */
function _hvlPrefix(method) {
  return method === 'thumb' ? 'hvl-t-' : method === 'benchmark' ? 'hvl-b-' : method === 'nameplate' ? 'hvl-n-' : '';
}
function _hvlFieldsFor(method) {
  if (method === 'thumb') return ['kwhPct', 'coolKwhPct', 'heatKwhPct', 'kwPct', 'gasPct'];
  if (method === 'benchmark') return ['type', 'climate', 'kwhPct', 'kwPct', 'gasPct'];
  if (method === 'nameplate')
    return [
      'coolTons',
      'coolKwTon',
      'coolEFLH',
      'heatMBH',
      'heatEff',
      'heatEFLH',
      'heatFuel',
      'lightW',
      'lightHrs',
      'plugW',
      'plugHrs',
      'otherKwh',
      'otherGas',
    ];
  return [];
}
function _hvlCaptureInputs(projId, method) {
  const prefix = _hvlPrefix(method);
  const out = {};
  _hvlFieldsFor(method).forEach((f) => {
    const el = document.getElementById(`${prefix}${f}-${projId}`);
    if (el) {
      out[f] = el.value;
      // A percentage a person typed over the shown default is an explicit override; the shown default is not.
      if (el.dataset.default !== undefined) out[f + 'Override'] = el.value !== el.dataset.default;
    }
  });
  return out;
}
function _hvlRestoreInputs(projId, bldgId, method) {
  const stored = hvacLoadStoredFor(projId, bldgId);
  const saved = stored && stored.inputs && stored.inputs[method];
  if (!saved) return;
  const prefix = _hvlPrefix(method);
  if (method === 'benchmark') {
    if (saved.type != null) {
      const el = document.getElementById(`hvl-b-type-${projId}`);
      if (el) el.value = saved.type;
    }
    if (saved.climate != null) {
      const el = document.getElementById(`hvl-b-climate-${projId}`);
      if (el) el.value = saved.climate;
    }
    if (saved.type) hvacLoadBenchFill(projId);
  }
  _hvlFieldsFor(method).forEach((f) => {
    if (f === 'type' || f === 'climate') return;
    if (saved[f] == null) return;
    const el = document.getElementById(`${prefix}${f}-${projId}`);
    // A saved value that was only the shown default is not restored: the default follows the bills now.
    if (el && (el.dataset.default === undefined || saved[f + 'Override'] === true)) el.value = saved[f];
  });
}

function _hvlSelectBldg(projId, bldgId) {
  _hvlSelBldg[projId] = bldgId;
  initHvacLoadTab(projId);
}

// _hvlMeterMoMap — one meter's baseline-month data (getNormRows + buildMoMap). Returns
// { map, billMo, kwRecords }:
//  map      = the buildMoMap output (elecByMo / gasByMo / propaneByMo, keyed by calendar month 0-11);
//  billMo   = billMo[mo] is true when a bill that billMonth puts in a baseline month of that calendar month
//             exists. A month with no such bill reads 0 in the map and must stay "no data" (null), never a
//             real 0 (computeHvacEnduse rule);
//  kwRecords = every bill of an Electric meter (any year) with its billed kW and its month (billMonth, the
//             month buildMoMap uses for every field), so computeHvacDemand can name the bill that set Facilities kW.
function _hvlMeterMoMap(meter, wxByYm, projId) {
  const out = { map: {}, billMo: Array(12).fill(false), kwRecords: [] };
  if (!meter) return out;
  const bills = (meter.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
  const incl = meter.inclusive !== false;
  const allRows = typeof getNormRows === 'function' && bills.length ? getNormRows(meter, bills, incl, wxByYm, projId) : [];
  const bl = meter.baseline || {};
  const blMonths = bl.months || [];
  const blRows = blMonths.length >= 3 ? allRows.filter((r) => blMonths.includes(r.ym)) : allRows.slice(-12);
  if (!blRows.length || typeof buildMoMap !== 'function') return out;
  out.map = buildMoMap(meter, blRows, bills, incl);
  // billMo uses billMonth, the one month rule (buildMoMap puts a whole bill in this month).
  blRows.forEach((r) => {
    if (bills.some((x) => billMonth(x, bills) === r.ym)) out.billMo[parseInt(r.ym.split('-')[1], 10) - 1] = true;
  });
  if (meter.commodity === 'Electric') {
    out.kwRecords = bills.map((x) => ({
      ym: billMonth(x, bills),
      kw: parseBillNumberOrZero(x.billedKW || x.demandKW) || 0,
    }));
  }
  return out;
}

// Add the summable fields of several meters' month maps into one map (same commodity, one building).
// Non-additive fields (normDays, rate, degree days) keep the first meter's value.
function _hvlMergeMoMaps(perMeter, mapKey) {
  const sumFields = {
    elecByMo: [
      'kwh',
      'kwhPredicted',
      'demandKW',
      'billedKW',
      'facKW',
      'kwCost',
      'facKWCost',
      'energyCost',
      'totalCost',
      'totalCostPredicted',
      'commodityCost',
    ],
    gasByMo: ['therms', 'thermsPredicted', 'cost'],
    propaneByMo: ['gallons', 'cost'],
  }[mapKey];
  const out = {};
  perMeter.forEach((pm) => {
    const m = pm.map[mapKey] || {};
    Object.keys(m).forEach((mo) => {
      if (!out[mo]) {
        out[mo] = Object.assign({}, m[mo]);
        return;
      }
      sumFields.forEach((f) => {
        out[mo][f] = (out[mo][f] || 0) + (m[mo][f] || 0);
      });
    });
  });
  return out;
}

// _hvlMonthlyBaseline — the building's per-month baseline data, summed over EVERY meter of a commodity that
// the project's baseline includes (isBaselineExcluded, by m.id); an excluded meter adds nothing. Wraps
// getNormRows + buildMoMap, the same helpers getMeterBaselineTotals uses. Only resolveHvacLoadData and the
// Baseline Data table below call this; every other HVAC reader goes through resolveHvacLoadData, so a
// "TOTAL" row is always the sum of these monthly values and the estimate can never disagree with the table.
// Returns the merged month maps plus elecBillMo / gasBillMo (months that really have a bill) and kwRecords.
function _hvlMonthlyBaseline(projId, b) {
  const meters = ((b && b.meters) || []).filter(
    (m) => !(projId && typeof isBaselineExcluded === 'function' && isBaselineExcluded(projId, m.id)),
  );
  const wx = typeof getWeatherForBuilding === 'function' && projId ? getWeatherForBuilding(projId, b.id).byYm : {};
  const of = (commodity) => meters.filter((m) => m.commodity === commodity);
  const perOf = (commodity) => of(commodity).map((m) => _hvlMeterMoMap(m, wx, projId));
  const elecPer = perOf('Electric');
  const gasPer = perOf('Gas');
  const propPer = perOf('Propane');
  const anyMo = (per) => Array.from({ length: 12 }, (_, mo) => per.some((pm) => pm.billMo[mo]));
  return {
    elecM: of('Electric')[0],
    gasM: of('Gas')[0],
    propaneM: of('Propane')[0],
    eByMo: _hvlMergeMoMaps(elecPer, 'elecByMo'),
    gByMo: _hvlMergeMoMaps(gasPer, 'gasByMo'),
    pByMo: _hvlMergeMoMaps(propPer, 'propaneByMo'),
    elecBillMo: anyMo(elecPer),
    gasBillMo: anyMo(gasPer),
    kwRecords: elecPer.reduce((acc, pm) => acc.concat(pm.kwRecords), []),
  };
}

// Quick annual entry (Phase 3, 2026-10-13): ONE place stores it, on the building:
// b.quickAnnual = { year, kwh, therms, propaneGal, peakKw }. This reader returns the cleaned values
// (positive numbers only) or null when nothing usable was entered.
function getHvacQuickAnnual(b) {
  const q = b && b.quickAnnual;
  if (!q) return null;
  const n = (v) => {
    const x = parseFloat(v);
    return x > 0 ? x : 0;
  };
  const out = { year: q.year ? String(q.year) : '', kwh: n(q.kwh), therms: n(q.therms), propaneGal: n(q.propaneGal), peakKw: n(q.peakKw) };
  return out.kwh > 0 || out.therms > 0 || out.propaneGal > 0 ? out : null;
}

// resolveHvacLoadData — the ONE data-source resolver every HVAC end-use / baseline reader goes through
// (Phase 3 + 4 foundation, 2026-10-13): the HVAC Load Estimate, the BAS Calc autofill, the Energy Graphics
// HVAC End-Use card and the Baseline + BAS Savings report (_wdBaselineHvac). Order: (1) monthly Utility Data
// baseline bills (a full baseline = computeHvacEnduse says the electric or gas months are valid, 6+ populated
// calendar months; fewer bills are still used when the user entered no annual totals) -> (2) the building's
// quick annual entry -> (3) nothing. No other function in HVAC code may read bills or b.quickAnnual
// (tools/test-hvac-per-building.js gate).
// Returns { source: 'bills'|'annual'|'none', label, kwh, kw, therms, elecByMo, gasByMo, kwByMo, billMonths,
// quick, quickUsed, kwhArr, kwArr, facArr, gasArr, billRates, billTherms, enduse, demand }.
//  - kwhArr / kwArr / facArr / gasArr are the 12 calendar-month BILL values (null = no bill that month,
//    never a fake 0); gasArr is gas Therms plus propane gallons at THERMS_PER_GAL_PROPANE.
//  - billRates = { kwh, kw, gas }: the 12 monthly $/kWh, $/kW and $/Therm (0 = none), from buildMoMap.
//  - enduse = computeHvacEnduse over those arrays (3-lowest-month baseload) and demand = computeHvacDemand;
//    both are always the BILL view, whichever source was picked. billTherms is the bills' Therms total.
//  - For source 'annual' the by-month maps are empty on purpose: annual totals are never spread into fake
//    months. kw is the SUM of monthly billed kW for 'bills' and the entered peak kW for 'annual'.
function resolveHvacLoadData(projId, b) {
  const nulls = () => Array(12).fill(null);
  const out = {
    source: 'none',
    label: 'No utility data yet',
    kwh: 0,
    kw: 0,
    therms: 0,
    elecByMo: {},
    gasByMo: {},
    kwByMo: {},
    billMonths: 0,
    quick: getHvacQuickAnnual(b),
    quickUsed: false,
    kwhArr: nulls(),
    kwArr: nulls(),
    facArr: nulls(),
    hddArr: nulls(),
    cddArr: nulls(),
    gasArr: nulls(),
    billRates: { kwh: Array(12).fill(0), kw: Array(12).fill(0), gas: Array(12).fill(0) },
    billTherms: 0,
    enduse: computeHvacEnduse(nulls(), nulls(), nulls()),
    demand: computeHvacDemand(nulls(), nulls(), []),
  };
  if (!b) return out;
  const { elecM, gasM, propaneM, eByMo, gByMo, pByMo, elecBillMo, gasBillMo, kwRecords } = _hvlMonthlyBaseline(projId, b);
  if (
    !elecM &&
    !gasM &&
    !propaneM &&
    (b.meters || []).some((m) => m.commodity === 'Electric' || m.commodity === 'Gas' || m.commodity === 'Propane')
  )
    out.label = 'All electric and gas meters of this building are excluded from the baseline';
  const bills = { kwh: 0, kw: 0, therms: 0, elecByMo: {}, gasByMo: {}, kwByMo: {} };
  for (let mo = 0; mo < 12; mo++) {
    const eb = eByMo[mo];
    if (eb && elecBillMo[mo]) {
      bills.kwh += eb.kwh || 0;
      bills.elecByMo[mo] = eb.kwh || 0;
      out.kwhArr[mo] = eb.kwh || 0;
    }
    if (eb && eb.billedKW > 0) {
      bills.kw += eb.billedKW;
      bills.kwByMo[mo] = eb.billedKW;
      out.kwArr[mo] = eb.billedKW;
    }
    if (eb && eb.facKW > 0) out.facArr[mo] = eb.facKW;
    if (eb && eb.hdd != null) out.hddArr[mo] = eb.hdd;
    if (eb && eb.cdd != null) out.cddArr[mo] = eb.cdd;
    if (eb) {
      out.billRates.kwh[mo] = eb.kwhRate || 0;
      out.billRates.kw[mo] = eb.kwRate || 0;
    }
    const gb = gByMo[mo];
    if (gb) out.billRates.gas[mo] = gb.rate || 0;
    if (gb && gasBillMo[mo]) {
      bills.therms += gb.therms || 0;
      bills.gasByMo[mo] = (bills.gasByMo[mo] || 0) + (gb.therms || 0);
      out.gasArr[mo] = (out.gasArr[mo] || 0) + (gb.therms || 0);
    }
    const pb = pByMo[mo];
    // Propane gallons per month are the delivery-normalized use (buildMoMap spreads a delivery over the days it
    // covers), so a month with no use attributed to it (0 gallons) has no data: null, never a real 0 that would
    // enter the 3-lowest-month baseload (same rule as kWh and gas).
    if (pb && pb.gallons > 0) {
      // gallons -> therms (THERMS_PER_GAL_PROPANE) so propane rolls up into the same gas total
      const thermsEq = (pb.gallons || 0) * THERMS_PER_GAL_PROPANE;
      bills.therms += thermsEq;
      bills.gasByMo[mo] = (bills.gasByMo[mo] || 0) + thermsEq;
      out.gasArr[mo] = (out.gasArr[mo] || 0) + thermsEq;
    }
  }
  out.billTherms = bills.therms;
  out.enduse = computeHvacEnduse(out.kwhArr, out.kwArr, out.gasArr);
  out.demand = computeHvacDemand(out.kwArr, out.facArr, kwRecords);
  const billMonths = Math.max(
    out.kwhArr.filter((v) => v !== null).length,
    out.gasArr.filter((v) => v !== null).length,
  );
  const fullBaseline = out.enduse.elecValid || out.enduse.gasValid;
  if (billMonths > 0 && (fullBaseline || !out.quick)) {
    Object.assign(out, bills, {
      source: 'bills',
      billMonths,
      quickUsed: false,
      label: 'From ' + billMonths + ' months of baseline bills' + (fullBaseline ? '' : ' (less than 6 months)'),
    });
    return out;
  }
  if (out.quick) {
    out.source = 'annual';
    out.kwh = out.quick.kwh;
    out.kw = out.quick.peakKw;
    out.therms = out.quick.therms + out.quick.propaneGal * THERMS_PER_GAL_PROPANE;
    out.quickUsed = true;
    out.label = 'From annual totals you entered' + (out.quick.year ? ' (' + out.quick.year + ')' : '');
  }
  return out;
}
// One pass memo of resolveHvacLoadData (backlog 789041bb). The Service Proposal estimate of a project reads the HVAC load of each building about 15 times (every end use, the
// Rules of Thumb start values and the gas heat share each ask again) and every ask reads and normalizes all the bills of the building. hvlWithLoadMemo(fn) keeps each building's
// answer for the length of ONE such pass (fn runs synchronously; nothing is kept after it). An answer is reused only for the same project, the same building object, the same
// active project and the same DB.dataVersion (any stored change, so a bill, basis, weather or baseline edit, gives a new answer). Callers read it; none may change it. A nested
// pass uses the outer memo. The values are the ones the function above returns; only the repeat is skipped. The function above stays the one owner (the tests read it as it is).
let _hvlLoadMemo = null;
function hvlWithLoadMemo(fn) {
  if (_hvlLoadMemo) return fn();
  _hvlLoadMemo = new Map();
  try {
    return fn();
  } finally {
    _hvlLoadMemo = null;
  }
}
const _hvlResolveLoadData = resolveHvacLoadData;
// eslint-disable-next-line no-func-assign
resolveHvacLoadData = function (projId, b) {
  const dataVer = _hvlLoadMemo && window.DB && typeof window.DB.dataVersion === 'function' ? window.DB.dataVersion() : null;
  if (dataVer === null) return _hvlResolveLoadData(projId, b);
  const key = dataVer + '|' + String(window._emActivePid || '') + '|' + String(projId) + '|' + String(b && b.id);
  const hit = _hvlLoadMemo.get(key);
  if (hit && hit.b === b) return hit.out;
  const out = _hvlResolveLoadData(projId, b);
  if (window.DB.dataVersion() === dataVer) _hvlLoadMemo.set(key, { b, out }); // a build that wrote data is not kept
  return out;
};

// Company-standard "Space Heating % of Total Gas" default for the Rules-of-Thumb method's
// gasPct input (hvl-t-gasPct) — ONE place, shared by _hvlRenderTraditional's shown default/hint
// text and _hvlThumbDefaults (the start values getEndUse calculates with), so both always agree —
// no second copy of "15 vs 80" anywhere else.
// 2026-09-23 (heating-type classifier fix): gasHeat added as a second signal. A building with
// BOTH known gas/hydronic heat (e.g. a central gas boiler + VAV hot-water reheat) AND a small
// amount of known electric heat (e.g. a few standalone electric vestibule unit heaters) is still
// gas-dominant for its overall gas bill allocation — a handful of electric unit heaters does not
// mean the building's gas usage is mostly domestic hot water/kitchen. The 15% "electric building"
// preset only applies when electric heat is present and NO gas/hydronic heat evidence exists at
// all (a genuinely all-electric building).
function _hvlDefaultGasPct(elecHeat, gasHeat) {
  return elecHeat && !gasHeat ? 15 : 80;
}

// Scans a building's Equipment Matrix rows ONCE through the Equipment Matrix's own per-row
// heating-type classifier (_emDeriveHeatingType, app/equipment-matrix.js — read-only, never a
// second classifier, never mutates the matrix) and returns which heating-fuel signals are
// present: { hasElectric, hasGas }. Only rows with a real classification signal (known: true)
// count as evidence; the unclassified fallback bucket never counts. Both
// _hvlBuildingHasElectricHeat and _hvlDefaultGasPct's gas-dominance check read from this ONE scan
// — never two separate re-implementations of the same row loop (2026-09-23).
function _hvlBuildingHeatingSignals(projId, bldgId) {
  const out = { hasElectric: false, hasGas: false };
  if (
    !bldgId ||
    typeof emLoadMatrix !== 'function' ||
    typeof emGetNormalizedPoints !== 'function' ||
    typeof _emDeriveHeatingType !== 'function' ||
    typeof _emNormBldgNameForJoin !== 'function'
  )
    return out;
  const b = typeof getUDBldg === 'function' ? getUDBldg(projId, bldgId) : null;
  if (!b) return out;
  const data = emLoadMatrix(projId);
  const rows = (data && data.rows) || [];
  if (!rows.length) return out;
  const wantName = _emNormBldgNameForJoin(b.name);
  const hasGasMeter = b.meters && b.meters.length ? b.meters.some((m) => m.commodity === 'Gas') : undefined;
  rows.forEach((row) => {
    if (_emNormBldgNameForJoin(row.building || '') !== wantName) return;
    const pts = emGetNormalizedPoints(row) || {};
    const ht = _emDeriveHeatingType(row, pts, hasGasMeter);
    if (!ht.known) return;
    if (ht.key === 'electricReheat' || ht.key === 'heatpump' || ht.key === 'electric') out.hasElectric = true;
    if (ht.key === 'hydronic') out.hasGas = true;
  });
  return out;
}

// Whether this building has at least one Equipment Matrix row classified — with a real signal,
// not the unclassified fallback bucket — as electric heat (electric reheat, standalone electric
// unit heater, or heat pump/VRF). Replaces the old p.heatType signal (a free-text project-level
// field set only via a rarely-used modal, so it is essentially never populated) which is why a
// building with a real electric-heat unit, like Client C Schools / Client B Spring Middle, was
// showing "0% electric heating share" even though Equipment Matrix data for it exists (2026-09-23
// fix — see docs/dashboardlogic.md).
function _hvlBuildingHasElectricHeat(projId, bldgId) {
  return _hvlBuildingHeatingSignals(projId, bldgId).hasElectric;
}

// _hvlGasHeatShare — the ONE computation of a building's gas heating share, used by BOTH the
// HVAC Load Estimation "Rules of Thumb" tab's "Space Heating % of Total Gas" default
// (_hvlRenderTraditional) and the Rules of Thumb start values (_hvlThumbDefaults) that getEndUse
// calculates an unsaved building's end uses with. Prefers the real, data-driven 3-lowest-month baseload
// subtraction method (computeHvacEnduse, computations/hvac-enduse.js — the SAME canonical
// function the Energy Graphics tab's HVAC End-Use Estimate card already uses) computed from this
// building's own monthly gas (+ propane, gallon-equivalent) bills via _hvlMonthlyBaseline (the
// same reader every other HVAC Load Est number uses). Falls back to the Rules-of-Thumb
// industry-standard percentage default (_hvlDefaultGasPct) only when there is not enough real
// bill history (fewer than 6 populated calendar months) to compute a baseload split — never a
// second, independent re-implementation of either method (2026-09-23 single-source fix; replaces
// the fixed 80%/15% default that previously applied unconditionally even with a full year of
// bills on file).
function _hvlGasHeatShare(projId, bldgId) {
  const sig = _hvlBuildingHeatingSignals(projId, bldgId);
  const fallbackPct = _hvlDefaultGasPct(sig.hasElectric, sig.hasGas);
  const b = typeof getUDBldg === 'function' ? getUDBldg(projId, bldgId) : null;
  if (!b) return { pct: fallbackPct, source: 'default', totalGas: 0, heatingTherms: 0 };
  const { enduse, billTherms: totalGas } = resolveHvacLoadData(projId, b);
  if (enduse && enduse.gasValid && totalGas > 0) {
    return {
      pct: Math.round(enduse.heatingPct * 1000) / 10,
      source: 'baseload',
      totalGas,
      heatingTherms: enduse.heatingTherms,
    };
  }
  return { pct: fallbackPct, source: 'default', totalGas, heatingTherms: totalGas * (fallbackPct / 100) };
}

// _bdBaselineEnergyCost(projId, b) - the baseline cost of each calendar month (0-11) by fuel: the stored baseline cost of the meter-month
// (getMeterBaselineMonths, computations/normalization.js, the one owner; Matt 2026-12-01): normalized use x the baseline month's energy
// rate + the baseline Actual kW x its total kW rate + the charges that do not depend on use, as billed. Summed over the meters the
// baseline includes. The Baseline Data table here and in the report reads it.
function _bdBaselineEnergyCost(projId, b) {
  const out = { elec: {}, gas: {}, propane: {} };
  const meters = ((b && b.meters) || []).filter(
    (m) => !(projId && typeof isBaselineExcluded === 'function' && isBaselineExcluded(projId, m.id)),
  );
  meters.forEach((m) => {
    const months = (m.baseline && m.baseline.months) || [];
    if (months.length < 3) return;
    const dst = m.commodity === 'Electric' ? out.elec : m.commodity === 'Gas' ? out.gas : m.commodity === 'Propane' ? out.propane : null;
    if (!dst) return;
    const bills = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
    const base = getMeterBaselineMonths(m, bills, m.inclusive !== false, getProjectCostBasis(projId), getWeatherForBuilding(projId, b.id).byYm);
    if (!base) return;
    Object.keys(base.byMo).forEach((mo) => (dst[mo] = (dst[mo] || 0) + base.byMo[mo].cost));
  });
  return out;
}

// opts.report (the quarterly report): a usage cell shows its value (0 included) when its month has a cost, so no dash stands beside a
// number. Costs are the baseline cost of the meter-months (_bdBaselineEnergyCost) on the page and in the report.
function _buildBaselineDataHtml(b, projId, opts) {
  if (!b) return '';
  const sqft = parseInt(b.sqft) || 0;
  const { elecM, gasM, propaneM, eByMo, gByMo, pByMo } = _hvlMonthlyBaseline(projId, b);
  const rpt = !!(opts && opts.report);
  const ec = _bdBaselineEnergyCost(projId, b); // the baseline cost of the meter-months, report or page
  const elecCostOf = (i) => ec.elec[i] || 0;
  const gasCostOf = (i) => ec.gas[i] || 0;
  const propCostOf = (i) => ec.propane[i] || 0;
  const numOrZero = (v, cost, txt) => (v ? txt : rpt && cost > 0 ? '0' : '—');

  // Detect whether Billed kW / Facilities kW data exists
  const hasBilledKW = Object.values(eByMo).some((v) => (v.billedKW || 0) > 0);
  const hasFacKW = Object.values(eByMo).some((v) => (v.facKW || 0) > 0);
  // Average $ per unit divides cost by the BILLED quantity (kWh, kW, Therms), never by the weather-normalized one.
  let totBilledKwh = 0,
    totBilledTherms = 0;
  let totKwh = 0,
    totKw = 0,
    totBilledKW = 0,
    totFacKW = 0,
    totKwCost = 0,
    totKwhCost = 0,
    totElecCost = 0;
  let totTherms = 0,
    totGasCost = 0;
  let totPropGal = 0,
    totPropCost = 0;
  let kwMonths = 0;
  // The Total row adds the values as printed (Matt, 2026-11-08): each month value is rounded the way its cell prints it,
  // then added, so a total never differs from its rows by the last digit.
  const r1 = (v) => Math.round((v || 0) * 10) / 10;
  const r2 = (v) => Math.round((v || 0) * 100) / 100;
  let pKwh = 0,
    pBilledKwh = 0,
    pKw = 0,
    pBilledKW = 0,
    pFacKW = 0,
    pKwCost = 0,
    pFacKwCost = 0,
    pKwhCost = 0,
    pElecCost = 0,
    pTherms = 0,
    pBilledTherms = 0,
    pGasCost = 0,
    pPropGal = 0,
    pPropCost = 0;
  MO_SHORT.forEach((_, i) => {
    const eb = eByMo[i];
    if (eb) {
      pKwh += Math.round(eb.kwhPredicted || 0);
      pBilledKwh += Math.round(eb.kwh || 0);
      pKw += r1(eb.demandKW);
      pBilledKW += r1(eb.billedKW);
      pFacKW += r1(eb.facKW);
      pKwCost += r2(eb.kwCost);
      pFacKwCost += r2(eb.facKWCost);
      pKwhCost += r2(eb.energyCost);
      totKwh += eb.kwhPredicted || 0;
      totBilledKwh += eb.kwh || 0;
      const kwVal = eb.demandKW || 0;
      if (kwVal > 0) {
        totKw += kwVal;
        kwMonths++;
      }
      totBilledKW += eb.billedKW || 0;
      totFacKW += eb.facKW || 0;
      totKwCost += eb.kwCost || 0;
      totKwhCost += eb.energyCost || 0;
    }
    totElecCost += elecCostOf(i);
    pElecCost += r2(elecCostOf(i));
    const gb = gByMo[i];
    if (gb) {
      pTherms += Math.round(gb.thermsPredicted || 0);
      pBilledTherms += Math.round(gb.therms || 0);
      totTherms += gb.thermsPredicted || 0;
      totBilledTherms += gb.therms || 0;
    }
    totGasCost += gasCostOf(i);
    pGasCost += r2(gasCostOf(i));
    const pb = pByMo[i];
    if (pb) {
      pPropGal += Math.round(pb.gallons || 0);
      totPropGal += pb.gallons || 0;
    }
    totPropCost += propCostOf(i);
    pPropCost += r2(propCostOf(i));
  });
  // The whole numbers printed for the Normalized kWh, Normalized therms and Propane Gal columns. Report (v258): the months that the
  // quarter report prints on its building pages (opts.fixed: { kwh|therms|gal: { calMonth: { shown, exact } } }) keep that printed
  // value, and the other months are apportioned to the rest of the printed total, so the total row still adds and a month reads
  // the same on every page. Anywhere else: Math.round of each month, as before.
  const shownMonths = (exactOf, fixedMap) => {
    const ex = MO_SHORT.map((_, i) => exactOf(i));
    const base = ex.map((v) => Math.round(v || 0));
    const fx = Object.keys(fixedMap || {})
      .map(Number)
      .filter((i) => ex[i] != null && Math.abs((ex[i] || 0) - fixedMap[i].exact) < 0.5);
    if (!rpt || !fx.length) return base;
    const total = base.reduce((a, v) => a + v, 0);
    const fixedSum = fx.reduce((a, i) => a + fixedMap[i].shown, 0);
    const rest = ex.map((_, i) => i).filter((i) => !fx.includes(i) && (ex[i] || 0) !== 0);
    const ap = _rptApportion(
      rest.map((i) => ex[i]),
      total - fixedSum,
    );
    const out = base.slice();
    fx.forEach((i) => (out[i] = fixedMap[i].shown));
    rest.forEach((i, j) => (out[i] = ap[j]));
    return out;
  };
  const fixedOpt = (opts && opts.fixed) || {};
  const kwhShown = shownMonths((i) => (eByMo[i] || {}).kwhPredicted || 0, fixedOpt.kwh);
  const thermsShown = shownMonths((i) => (gByMo[i] || {}).thermsPredicted || 0, fixedOpt.therms);
  const galShown = shownMonths((i) => (pByMo[i] || {}).gallons || 0, fixedOpt.gal);
  const pTotalUtility = r2(pElecCost + pGasCost + pPropCost);
  // The report table has the billed quantity and the facilities cost beside the normalized one, so every average and
  // every Electric Cost can be checked from the columns printed; a building with only electricity has no Total Utility column.
  const showTotalUtility = !(rpt && !gasM && !propaneM);
  if (totKwh === 0 && totTherms === 0 && totPropGal === 0) return '';
  // kW with one decimal and thousands separators (the Baseline Data table: "5,737.7", never "5737.7").
  const $k = (v) => (v || 0).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const $c = (n) =>
    n > 0 ? '$' + n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';
  return `<div class="card">
          <div class="card-hdr"><span class="card-title">📊 Baseline Data — ${_escHtml(b.name || 'Building')}</span>
            <span style="font-size:11px;color:var(--text3);margin-left:auto">${sqft ? Number(sqft).toLocaleString() + ' sq ft' : 'No sq ft set'}</span>
          </div>
          <div style="overflow-x:auto">
            ${rpt ? '' : '<style>.bd-site-tbl th,.bd-site-tbl td{padding-left:9px;padding-right:9px}</style>'}
            <table class="dtbl${rpt ? '' : ' bd-site-tbl'}" style="min-width:900px;font-size:12px">
              <thead>
                <tr>
                  <th style="width:80px">Month</th>
                  ${elecM ? '<th style="text-align:right"' + (rpt ? '' : ' title="Baseline-year kWh adjusted for weather. The Load Breakdown Results below use the kWh on the bills, so their total is a little different."') + '>Normalized kWh</th>' + (rpt ? '<th style="text-align:right">Billed kWh</th>' : '') + '<th style="text-align:right">Actual kW</th>' + (hasBilledKW ? '<th style="text-align:right">Billed kW</th>' : '') + (hasFacKW ? '<th style="text-align:right"' + (rpt ? '' : ' title="Facilities kW: the highest billed kW of the past 12 months. The highest month is used for sizing equipment."') + '>Facilities kW</th>' : '') + '<th style="text-align:right">kW Cost</th>' + (rpt && hasFacKW ? '<th style="text-align:right">Facilities kW Cost</th>' : '') + '<th style="text-align:right">kWh Cost</th><th style="text-align:right">Electric Cost</th><th style="text-align:right">' + (rpt ? '$/kWh' : 'Average $/kWh') + '</th><th style="text-align:right">' + (rpt ? '$/billed kW' : 'Average $/kW') + '</th><th style="text-align:right">Load Factor</th>' : ''}
                  ${gasM ? '<th style="border-left:2px solid var(--border2);text-align:right"' + (rpt ? '' : ' title="Baseline-year therms adjusted for weather. The Load Breakdown Results below use the therms on the bills, so their total is a little different."') + '>Normalized therms</th>' + (rpt ? '<th style="text-align:right">Billed therms</th>' : '') + '<th style="text-align:right">Average $/Therm</th><th style="text-align:right">Gas Cost</th>' : ''}
                  ${propaneM ? '<th style="border-left:2px solid var(--border2);text-align:right">Propane Gal</th><th style="text-align:right">Average $/Gal</th><th style="text-align:right">Propane Cost</th>' : ''}
                  ${showTotalUtility ? '<th style="text-align:right;border-left:2px solid var(--border2)">Total Utility</th>' : ''}
                </tr>
              </thead>
              <tbody>
                ${MO_SHORT.map((mo, i) => {
                  const eb = eByMo[i] || {};
                  const gb = gByMo[i] || {};
                  const pb = pByMo[i] || {};
                  const kwh = eb.kwhPredicted || 0; // Norm kWh column — weather-normalized, not billed
                  const kw = eb.demandKW || 0;
                  const bilKW = eb.billedKW || 0;
                  const facKW = eb.facKW || 0;
                  const kwCost = eb.kwCost || 0;
                  const kwhCost = eb.energyCost || 0;
                  const eCost = elecCostOf(i);
                  const avgKwh = (eb.kwh || 0) > 0 && kwhCost > 0 ? kwhCost / eb.kwh : 0;
                  const avgKw = bilKW > 0 && kwCost > 0 ? kwCost / bilKW : 0;
                  const days = eb.normDays || 30;
                  const lf = kw > 0 && kwh > 0 ? eaLoadFactor(kwh, kw, 24 * days) || 0 : 0;
                  const therms = gb.thermsPredicted || 0;
                  const gCost = gasCostOf(i);
                  const avgTherm = (gb.therms || 0) > 0 && gCost > 0 ? gCost / gb.therms : 0;
                  const propGal = pb.gallons || 0;
                  const pCost = propCostOf(i);
                  const avgPropGal = propGal > 0 && pCost > 0 ? pCost / propGal : 0;
                  const moTotal = eCost + gCost + pCost;
                  return (
                    '<tr>' +
                    '<td style="font-weight:600">' +
                    mo +
                    '</td>' +
                    (elecM
                      ? '<td style="text-align:right;font-family:var(--mono)">' +
                        numOrZero(kwh, eCost, kwhShown[i].toLocaleString()) +
                        '</td>' +
                        (rpt
                          ? '<td style="text-align:right;font-family:var(--mono)">' +
                            numOrZero(eb.kwh, eCost, Math.round(eb.kwh || 0).toLocaleString()) +
                            '</td>'
                          : '') +
                        '<td style="text-align:right;font-family:var(--mono)">' +
                        (kw ? $k(kw) : '—') +
                        '</td>' +
                        (hasBilledKW
                          ? '<td style="text-align:right;font-family:var(--mono)">' +
                            (bilKW ? $k(bilKW) : '—') +
                            '</td>'
                          : '') +
                        (hasFacKW
                          ? '<td style="text-align:right;font-family:var(--mono)">' +
                            (facKW ? $k(facKW) : '—') +
                            '</td>'
                          : '') +
                        '<td style="text-align:right;font-family:var(--mono)">' +
                        (kwCost ? $c(kwCost) : '—') +
                        '</td>' +
                        (rpt && hasFacKW
                          ? '<td style="text-align:right;font-family:var(--mono)">' + (eb.facKWCost ? $c(eb.facKWCost) : '—') + '</td>'
                          : '') +
                        '<td style="text-align:right;font-family:var(--mono)">' +
                        (kwhCost ? $c(kwhCost) : '—') +
                        '</td>' +
                        '<td style="text-align:right;font-family:var(--mono);font-weight:600">' +
                        (eCost ? $c(eCost) : '—') +
                        '</td>' +
                        '<td style="text-align:right;font-family:var(--mono);font-size:11px">' +
                        (avgKwh ? '$' + avgKwh.toFixed(4) : '—') +
                        '</td>' +
                        '<td style="text-align:right;font-family:var(--mono);font-size:11px">' +
                        (avgKw ? '$' + avgKw.toFixed(2) : '—') +
                        '</td>' +
                        '<td style="text-align:right;font-family:var(--mono);font-size:11px">' +
                        (lf ? (lf * 100).toFixed(1) + '%' : '—') +
                        '</td>'
                      : '') +
                    (gasM
                      ? '<td style="border-left:2px solid var(--border2);text-align:right;font-family:var(--mono)">' +
                        (typeof gb.thermsPredicted === 'number' ? thermsShown[i].toLocaleString() : '—') +
                        '</td>' +
                        (rpt ? '<td style="text-align:right;font-family:var(--mono)">' + numOrZero(gb.therms, gCost, Math.round(gb.therms || 0).toLocaleString()) + '</td>' : '') +
                        '<td style="text-align:right;font-family:var(--mono);font-size:11px">' +
                        (avgTherm ? '$' + avgTherm.toFixed(3) : rpt && (gb.therms || 0) > 0 ? '$0.000' : '—') +
                        '</td>' +
                        '<td style="text-align:right;font-family:var(--mono);font-weight:600">' +
                        (gCost ? $c(gCost) : rpt && gb.therms > 0 ? '$0.00' : '—') +
                        '</td>'
                      : '') +
                    (propaneM
                      ? '<td style="border-left:2px solid var(--border2);text-align:right;font-family:var(--mono)">' +
                        numOrZero(propGal, pCost, galShown[i].toLocaleString()) +
                        '</td>' +
                        '<td style="text-align:right;font-family:var(--mono);font-size:11px">' +
                        (avgPropGal ? '$' + avgPropGal.toFixed(3) : rpt && propGal > 0 ? '$0.000' : '—') +
                        '</td>' +
                        '<td style="text-align:right;font-family:var(--mono);font-weight:600">' +
                        (pCost ? $c(pCost) : rpt && propGal > 0 ? '$0.00' : '—') +
                        '</td>'
                      : '') +
                    (showTotalUtility
                      ? '<td style="text-align:right;font-family:var(--mono);font-weight:700;border-left:2px solid var(--border2)">' +
                        (moTotal > 0 ? $c(moTotal) : '—') +
                        '</td>'
                      : '') +
                    '</tr>'
                  );
                }).join('')}
                <tr style="border-top:2px solid var(--border2);font-weight:800">
                  <td>TOTAL</td>
                  ${
                    elecM
                      ? `<td style="text-align:right;font-family:var(--mono)">${pKwh ? pKwh.toLocaleString() : '—'}</td>
                  ${rpt ? `<td style="text-align:right;font-family:var(--mono)">${pBilledKwh ? pBilledKwh.toLocaleString() : '—'}</td>` : ''}
                  <td style="text-align:right;font-family:var(--mono)">${pKw ? $k(pKw) : '—'}</td>
                  ${hasBilledKW ? `<td style="text-align:right;font-family:var(--mono)">${pBilledKW ? $k(pBilledKW) : '—'}</td>` : ''}
                  ${hasFacKW ? `<td style="text-align:right;font-family:var(--mono)">${pFacKW ? $k(pFacKW) : '—'}</td>` : ''}
                  <td style="text-align:right;font-family:var(--mono)">${pKwCost ? $c(pKwCost) : '—'}</td>
                  ${rpt && hasFacKW ? `<td style="text-align:right;font-family:var(--mono)">${pFacKwCost ? $c(pFacKwCost) : '—'}</td>` : ''}
                  <td style="text-align:right;font-family:var(--mono)">${pKwhCost ? $c(pKwhCost) : '—'}</td>
                  <td style="text-align:right;font-family:var(--mono);color:var(--em)">${pElecCost ? $c(pElecCost) : '—'}</td>
                  <td style="text-align:right;font-family:var(--mono);font-size:11px">${pBilledKwh > 0 && pKwhCost > 0 ? '$' + (pKwhCost / pBilledKwh).toFixed(4) : '—'}</td>
                  <td style="text-align:right;font-family:var(--mono);font-size:11px">${pBilledKW > 0 && pKwCost > 0 ? '$' + (pKwCost / pBilledKW).toFixed(2) : '—'}</td>
                  <td></td>`
                      : ''
                  }
                  ${
                    gasM
                      ? `<td style="border-left:2px solid var(--border2);text-align:right;font-family:var(--mono)">${pTherms ? pTherms.toLocaleString() : '—'}</td>
                  ${rpt ? `<td style="text-align:right;font-family:var(--mono)">${pBilledTherms ? pBilledTherms.toLocaleString() : '—'}</td>` : ''}
                  <td style="text-align:right;font-family:var(--mono);font-size:11px">${pBilledTherms > 0 && pGasCost > 0 ? '$' + (pGasCost / pBilledTherms).toFixed(3) : '—'}</td>
                  <td style="text-align:right;font-family:var(--mono);color:var(--em)">${pGasCost ? $c(pGasCost) : '—'}</td>`
                      : ''
                  }
                  ${propaneM ? '<td style="border-left:2px solid var(--border2);text-align:right;font-family:var(--mono)">' + (pPropGal ? pPropGal.toLocaleString() : '—') + '</td><td style="text-align:right;font-family:var(--mono);font-size:11px">' + (pPropGal > 0 && pPropCost > 0 ? '$' + (pPropCost / pPropGal).toFixed(3) : '—') + '</td><td style="text-align:right;font-family:var(--mono);color:var(--em)">' + (pPropCost ? $c(pPropCost) : '—') + '</td>' : ''}
                  ${showTotalUtility ? `<td style="text-align:right;font-family:var(--mono);font-weight:700;color:var(--em);border-left:2px solid var(--border2)">${pTotalUtility > 0 ? $c(pTotalUtility) : '—'}</td>` : ''}
                </tr>
              </tbody>
            </table>
          </div>
          ${
            sqft > 0 && (totKwh > 0 || totTherms > 0 || totPropGal > 0)
              ? '<div style="padding:8px 16px;display:flex;gap:16px;flex-wrap:wrap;font-size:11px;color:var(--text2)">' +
                (totKwh > 0
                  ? '<span>kWh/sf: <strong style="color:var(--accent)">' +
                    (totKwh / sqft).toFixed(1) +
                    '</strong></span>'
                  : '') +
                (rpt ? '<span>kBtu/sf: ' : '<span title="Weather-normalized baseline. The Site Energy Use Intensity on the Dashboard uses the kWh and therms on the bills, so it can differ.">kBtu/sf (normalized): ') + '<strong style="color:var(--em)">' +
                (computeKBtu(totKwh, totTherms, totPropGal) / sqft).toFixed(1) +
                '</strong></span>' +
                '<span>$/sf: <strong style="color:var(--green)">' +
                (totElecCost + totGasCost + totPropCost > 0
                  ? ((totElecCost + totGasCost + totPropCost) / sqft).toFixed(2)
                  : '—') +
                '</strong></span>' +
                (totTherms > 0
                  ? '<span>Therms/sf: <strong style="color:var(--teal)">' +
                    (totTherms / sqft).toFixed(2) +
                    '</strong></span>'
                  : '') +
                (totPropGal > 0
                  ? '<span>Gal/sf: <strong style="color:var(--teal)">' +
                    (totPropGal / sqft).toFixed(2) +
                    '</strong></span>'
                  : '') +
                '</div>'
              : ''
          }
        </div>`;
}

// "Where these numbers come from" box (Phase 3, 2026-10-13): shows which data the estimate uses (from the single resolver
// resolveHvacLoadData) and holds the annual-totals entry. The entry is stored on the building as
// b.quickAnnual and is shown as "not used" once the building has baseline bills.
// What the source box says about missing data and whether the annual-totals entry starts open.
// Pure: takes the result of resolveHvacLoadData. Returns { open, summary, missing }.
function hvlSourceHelp(r) {
  if (r.source === 'bills') return { open: false, summary: 'Optional: type annual totals instead of using bills', missing: '' };
  if (r.source === 'annual') return { open: true, summary: 'Annual totals (quick entry)', missing: '' };
  return {
    open: true,
    summary: 'Annual totals (quick entry)',
    missing:
      'Missing: no monthly bills are in the baseline for this building. Add bills or include a meter in the Utility Data tab, or type the annual totals below.',
  };
}

function _hvlRenderSourceCard(projId, b) {
  const wrap = document.getElementById('hvl-source-' + projId);
  if (!wrap || !b) return;
  const r = resolveHvacLoadData(projId, b);
  const q = getHvacQuickAnnual(b) || {};
  const help = hvlSourceHelp(r);
  const val = (v) => (v ? _escHtml(String(v)) : '');
  const note =
    r.source === 'bills' && r.quick
      ? `<div style="font-size:12px;color:var(--text3);margin-top:6px">The annual totals below are not used: this building has monthly bills, so the estimate uses the bills.</div>`
      : r.source === 'annual'
        ? `<div style="font-size:12px;color:var(--text3);margin-top:6px">Only annual totals are used. No monthly values are made up. Add monthly bills in Utility Data to refine the estimate.</div>`
        : '';
  const field = (id, label, v, hint) =>
    `<div class="fg"><label class="fl">${label}</label><input class="fi" id="hvl-q-${id}-${projId}" type="number" min="0" step="any" value="${val(v)}"><div class="fhint">${hint}</div></div>`;
  wrap.innerHTML = `<div class="card">
            <div class="card-hdr"><span class="card-title" id="hvl-source-title-${projId}">Where these numbers come from</span></div>
            <div style="padding:16px">
              <div style="font-size:13px;color:var(--text)">Using: <strong id="hvl-source-label-${projId}">${_escHtml(r.label)}</strong></div>
              ${note}
              ${help.missing ? `<div style="font-size:12px;color:var(--text);margin-top:6px">${_escHtml(help.missing)}</div>` : ''}
              <details${help.open ? ' open' : ''}>
              <summary style="cursor:pointer;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text3);margin:14px 0 8px">${_escHtml(help.summary)}</summary>
              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px">
                ${field('year', 'Year', q.year, 'For example 2025')}
                ${field('kwh', 'Electricity per year (kWh)', q.kwh, 'From a year of electric bills')}
                ${field('therms', 'Natural gas per year (Therms)', q.therms, 'From a year of gas bills')}
                ${field('propane', 'Propane per year (gallons)', q.propaneGal, 'Optional')}
                ${field('peakkw', 'Peak electric demand (kW)', q.peakKw, 'Optional')}
              </div>
              <div style="display:flex;gap:8px;margin-top:6px">
                <button class="btn btn-em btn-sm" id="hvl-q-save-${projId}" onclick="hvacQuickAnnualSave(${projId})">Save annual totals</button>
                <button class="btn btn-ghost btn-sm" onclick="hvacQuickAnnualClear(${projId})">Clear</button>
              </div>
              </details>
            </div>
          </div>`;
}

function hvacQuickAnnualSave(projId) {
  const b = getUDBldg(projId, _hvlSelBldg[projId]);
  if (!b) return;
  const num = (id) => parseFloat(document.getElementById(`hvl-q-${id}-${projId}`)?.value) || 0;
  const q = {
    year: (document.getElementById(`hvl-q-year-${projId}`)?.value || '').trim(),
    kwh: num('kwh'),
    therms: num('therms'),
    propaneGal: num('propane'),
    peakKw: num('peakkw'),
  };
  if (!(q.kwh > 0 || q.therms > 0 || q.propaneGal > 0)) {
    showToast('Enter the annual kWh or Therms first', 'error');
    return;
  }
  b.quickAnnual = q;
  saveUtilityData(projId);
  initHvacLoadTab(projId);
  showToast('Annual totals saved ✓');
}

function hvacQuickAnnualClear(projId) {
  const b = getUDBldg(projId, _hvlSelBldg[projId]);
  if (!b) return;
  delete b.quickAnnual;
  saveUtilityData(projId);
  initHvacLoadTab(projId);
}

// Plain words for est.basis (computeHvacLoadEstimate): which method produced a number.
function hvlBasisLabel(basis) {
  return (
    {
      measured: 'Measured from the bills (the 3 lowest months set the base load)',
      rule: 'Rule of thumb',
      override: 'A set percentage',
      method: 'From the chosen method',
    }[basis] || ''
  );
}

// One line under the results header: which data the numbers came from and, for the annual path, which
// method and percentages were applied to those annual totals.
function _hvlSourceStripHtml(resolved, method, pcts) {
  let detail = '';
  if (resolved.source === 'annual') {
    const m = _HVL_METHOD_LABEL[method] || method;
    detail =
      method === 'thumb'
        ? `Method: ${m} applied to the annual totals. HVAC is ${pcts.hvacKwhPct.toFixed(0)}% of kWh, ${pcts.hvacKwPct.toFixed(0)}% of peak kW and ${pcts.hvacGasPct.toFixed(0)}% of Therms. Change the percentages above.`
        : `Method: ${m} applied to the annual totals.`;
  }
  return `<div style="background:var(--s1);border:1px solid var(--border);border-radius:8px;padding:10px 14px;font-size:12px;color:var(--text2);margin-bottom:14px"><strong style="color:var(--text)">Where these numbers come from: <span id="hvl-result-source">${_escHtml(resolved.label)}</span></strong>${detail ? '<div style="margin-top:4px">' + _escHtml(detail) + '</div>' : ''}</div>`;
}

function _hvlRenderBaselineSummary(projId, b) {
  const wrap = document.getElementById('hvl-baseline-summary-' + projId);
  if (!wrap || !b) return;
  wrap.innerHTML = _buildBaselineDataHtml(b, projId);
}

function _hvlRenderMethod(projId, bldgId, method) {
  const wrap = document.getElementById('hvl-method-content-' + projId);
  if (!wrap) return;
  _hvlMethod[_hvlKey(projId, bldgId)] = method;
  if (method === 'reverse') {
    _hvlRenderReverse(projId, bldgId);
  } else {
    _hvlRenderTraditional(projId, bldgId, method);
  }
}

// The Rules of Thumb starting values of one building. The tab shows them in its input boxes and the one-time
// data move (migrateHvacLoadToBuildings) calculates with them, so both always agree.
// Electric heat is the exception, not the rule: the heating-of-HVAC-kWh share is 0 unless the Equipment Matrix
// classifies equipment of this building as electric heat (_hvlBuildingHeatingSignals). The gas share comes from
// _hvlGasHeatShare (the 3-lowest-month baseload method from the building's own gas bills, else the default).
const HVL_ELEC_HEAT_PCT = 35; // Heating % of HVAC kWh of a building with electric heat (Rules of Thumb start value; _hvlThumbDefaults and hvacRuleOfThumbEnduse)
function _hvlThumbDefaults(projId, bldgId) {
  const sig = _hvlBuildingHeatingSignals(projId, bldgId);
  const gasShare = _hvlGasHeatShare(projId, bldgId);
  const b = typeof getUDBldg === 'function' ? getUDBldg(projId, bldgId) : null;
  const eu = b ? resolveHvacLoadData(projId, b) : null;
  const elecMeasured = !!(eu && eu.source === 'bills' && eu.enduse.elecValid);
  return {
    kwhPct: elecMeasured ? Math.round(eu.enduse.coolingPct * 1000) / 10 : 45,
    kwhPctMeasured: elecMeasured,
    coolKwhPct: 65,
    heatKwhPct: sig.hasElectric ? HVL_ELEC_HEAT_PCT : 0,
    kwPct: 55,
    gasPct: gasShare.pct,
    elecHeat: sig.hasElectric,
    gasPctIsLow: sig.hasElectric && !sig.hasGas,
    gasShare,
  };
}

// hvacRuleOfThumbEnduse - the HVAC Load Estimate Rules of Thumb applied to ANNUAL totals the caller names (one stated year of bills),
// never to the baseline period (Matt 2026-11-23, 8c5bfd4a). The Service Proposal savings estimate reads it for the cooling and heating
// end uses of a building. It is the same calculation as the estimate of a building with annual totals only: computeHvacLoadEstimate with
// the start values of _hvlThumbDefaults. electricHeat = the caller knows the building heats with electricity (no gas heating): the Rules of Thumb
// electric heating share applies even when the Equipment Matrix classifies no electric heat. Returns { coolKwh, heatKwh (electric heating),
// heatGasTherms } or null for an unknown building.
function hvacRuleOfThumbEnduse(projId, bldgId, kwh, therms, electricHeat) {
  const b = typeof getUDBldg === 'function' ? getUDBldg(projId, bldgId) : null;
  if (!b) return null;
  const resolved = { source: 'annual', label: 'Annual totals', kwh: kwh, kw: 0, therms: therms, elecByMo: {}, gasByMo: {}, kwByMo: {} };
  const inputs = Object.assign({}, _hvlThumbDefaults(projId, bldgId));
  if (electricHeat && !(inputs.heatKwhPct > 0)) inputs.heatKwhPct = HVL_ELEC_HEAT_PCT;
  const est = computeHvacLoadEstimate('thumb', resolved, inputs, parseInt(b.sqft) || 0);
  return { coolKwh: est.coolKwhTotal, heatKwh: est.heatKwhTotal, heatGasTherms: est.hvacGasT };
}

function _hvlRenderTraditional(projId, bldgId, method) {
  const wrap = document.getElementById('hvl-method-content-' + projId);
  if (!wrap) return;
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  const b = getUDBldg(projId, bldgId);
  // Electric heat is the exception, not the rule — only treat the building as electric-heated
  // when the Equipment Matrix actually classifies a zone/equipment row that way; everything else
  // (including no Equipment Matrix data at all) defaults to gas heat, which is the typical case
  // for a school. This drives both the electric-heating-% default (0 unless electric heat) and
  // the gas-HVAC-% default/hint below. 2026-09-23: sourced from the Equipment Matrix's own
  // heating-type classification (_hvlBuildingHasElectricHeat) instead of p.heatType (a
  // project-level field that is essentially never set) — see docs/dashboardlogic.md.
  const _hvlDef = method === 'thumb' ? _hvlThumbDefaults(projId, bldgId) : null;
  const _hvlElecHeat = !!(_hvlDef && _hvlDef.elecHeat);
  // 2026-09-23: the "Space Heating % of Total Gas" preset only drops to 15% (DHW/kitchen-only)
  // when the building has NO gas/hydronic heat evidence at all — a school with a central gas
  // boiler plus a few electric vestibule unit heaters is still gas-dominant for this field.
  const _hvlGasPctIsLow = !!(_hvlDef && _hvlDef.gasPctIsLow);
  // 2026-09-23: the Space Heating % of Total Gas default now comes from _hvlGasHeatShare — the
  // SAME single computation the BAS Savings Calc's calHeatGas autofill uses — which prefers the
  // real 3-lowest-month baseload subtraction method computed from this building's own bills, and
  // only falls back to the Rules-of-Thumb industry default when there isn't enough bill history.
  const _hvlGasShare = _hvlDef ? _hvlDef.gasShare : null;

  if (method === 'thumb') {
    wrap.innerHTML = `<div class="card" style="margin-bottom:16px">
            <div class="card-hdr"><span class="card-title">📐 Rules of Thumb — Industry Standard Estimates</span></div>
            <div style="padding:16px">
              <div class="g2" style="gap:12px">
                <div class="card" style="background:var(--s1);padding:14px">
                  <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text3);margin-bottom:10px">⚡ Electric (kWh) Breakdown</div>
                  <div class="fg"><label class="fl">HVAC % of Total kWh</label><input class="fi hvl-in" id="hvl-t-kwhPct-${projId}" type="number" value="${_hvlDef.kwhPct}" data-default="${_hvlDef.kwhPct}" min="0" max="100" step="any"><div class="fhint">${_hvlDef.kwhPctMeasured ? 'Measured from the electric bills (the 3 lowest months set the base load; the rest is heating and cooling). Type a number only to replace it.' : 'Rule of thumb (no monthly electric bills to measure): 30-60% depending on climate & building type'}</div></div>
                  <div class="fg"><label class="fl">Cooling % of HVAC kWh</label><input class="fi hvl-in" id="hvl-t-coolKwhPct-${projId}" type="number" value="${_hvlDef.coolKwhPct}" min="0" max="100"><div class="fhint">Typical: 55-75%</div></div>
                  <div class="fg"><label class="fl">Heating % of HVAC kWh (electric heat only)</label><input class="fi hvl-in" id="hvl-t-heatKwhPct-${projId}" type="number" value="${_hvlDef.heatKwhPct}" min="0" max="100"><div class="fhint">${_hvlElecHeat ? 'Typical: 25-45% if electric/heat pump' : "0% — this building's heat is not electric, so electric heating kWh saved is 0"}</div></div>
                </div>
                <div class="card" style="background:var(--s1);padding:14px">
                  <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text3);margin-bottom:10px">⚡ Electric Demand (kW) Breakdown</div>
                  <div class="fg"><label class="fl">HVAC % of Electric Demand (kW)</label><input class="fi hvl-in" id="hvl-t-kwPct-${projId}" type="number" value="${_hvlDef.kwPct}" data-default="${_hvlDef.kwPct}" min="0" max="100"><div class="fhint">Typical: 40-65% — HVAC is usually the largest demand driver. Applied to each month's billed kW, so it holds for the sum and the highest month alike.</div></div>
                  <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text3);margin:14px 0 10px">🔥 Gas (Therms) Breakdown</div>
                  <div class="fg"><label class="fl">Space Heating % of Total Gas</label><input class="fi hvl-in" id="hvl-t-gasPct-${projId}" type="number" value="${_hvlDef.gasPct}" data-default="${_hvlDef.gasPct}" min="0" max="100" step="any"><div class="fhint">${_hvlGasShare.source === 'baseload' ? `✓ computed from gas bills (3-lowest-month baseload method, ${Math.round(_hvlGasShare.totalGas).toLocaleString()} total Therms/yr) — same method as the Energy Graphics HVAC End-Use Estimate` : _hvlGasPctIsLow ? "Rules-of-Thumb default (not enough bill history to compute) — 0-20% typical for DHW/kitchen only, this building's heat is electric" : 'Rules-of-Thumb default (not enough bill history to compute) — 70-95% typical for gas-heated buildings'}</div></div>
                </div>
              </div>
            </div>
          </div>`;
  } else if (method === 'benchmark') {
    wrap.innerHTML = `<div class="card" style="margin-bottom:16px">
            <div class="card-hdr"><span class="card-title">📊 Building Type Benchmark — Based on CBECS & Industry Data</span></div>
            <div style="padding:16px">
              <div class="fg"><label class="fl">Building Type</label>
                <select class="fs hvl-in" id="hvl-b-type-${projId}" onchange="hvacLoadBenchFill(${projId})">
                  <option value="">— Select —</option>
                  <option ${p.type === 'K-12 School' ? 'selected' : ''}>K-12 School</option>
                  <option>College / University</option><option>Hospital / Healthcare</option>
                  <option>Office Building</option><option>Warehouse / Industrial</option>
                  <option>Retail</option><option>Municipal / Government</option><option>Data Center</option>
                </select>
              </div>
              <div class="fg"><label class="fl">Climate Zone</label>
                <select class="fs hvl-in" id="hvl-b-climate-${projId}" onchange="hvacLoadBenchFill(${projId})">
                  <option value="4A" selected>4A — Mixed Humid (Kansas City)</option>
                  <option value="1A">1A — Very Hot Humid</option><option value="2A">2A — Hot Humid</option>
                  <option value="3A">3A — Warm Humid</option><option value="3B">3B — Warm Dry</option>
                  <option value="5A">5A — Cool Humid</option><option value="5B">5B — Cool Dry</option>
                  <option value="6A">6A — Cold Humid</option><option value="7">7 — Very Cold</option>
                </select>
              </div>
              <div id="hvl-b-results-${projId}" style="margin-top:12px">
                <div style="font-size:12px;color:var(--text3)">Select building type and climate to load benchmarks</div>
              </div>
            </div>
          </div>`;
    if (p.type) hvacLoadBenchFill(projId);
  } else if (method === 'nameplate') {
    wrap.innerHTML = `<div class="card" style="margin-bottom:16px">
            <div class="card-hdr"><span class="card-title">🔧 Nameplate Data — Enter Real Equipment Data</span></div>
            <div style="padding:16px">
              <div class="g2" style="gap:12px">
                <div class="card" style="background:var(--s1);padding:14px">
                  <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text3);margin-bottom:10px">Cooling Equipment</div>
                  <div class="fg"><label class="fl">Total Cooling Capacity (Tons)</label><input class="fi hvl-in" id="hvl-n-coolTons-${projId}" type="number" placeholder="e.g. 66"></div>
                  <div class="fg"><label class="fl">Efficiency (kW/Ton)</label><input class="fi hvl-in" id="hvl-n-coolKwTon-${projId}" type="number" step="0.01" value="${p.coolEff || '0.86'}"></div>
                  <div class="fg"><label class="fl">Estimated EFLH Cooling</label><input class="fi hvl-in" id="hvl-n-coolEFLH-${projId}" type="number" value="1200"><div class="fhint">KC typical: 1000-1400</div></div>
                </div>
                <div class="card" style="background:var(--s1);padding:14px">
                  <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text3);margin-bottom:10px">Heating Equipment</div>
                  <div class="fg"><label class="fl">Total Heating Capacity (MBH)</label><input class="fi hvl-in" id="hvl-n-heatMBH-${projId}" type="number" placeholder="e.g. 595"></div>
                  <div class="fg"><label class="fl">Efficiency (${p.heatType && p.heatType.includes('Gas') ? 'AFUE' : 'COP'})</label><input class="fi hvl-in" id="hvl-n-heatEff-${projId}" type="number" step="0.01" value="${p.heatEff || '0.80'}"></div>
                  <div class="fg"><label class="fl">Estimated EFLH Heating</label><input class="fi hvl-in" id="hvl-n-heatEFLH-${projId}" type="number" value="1600"><div class="fhint">KC typical: 1400-1800</div></div>
                  <div class="fg"><label class="fl">Fuel Type</label>
                    <select class="fs hvl-in" id="hvl-n-heatFuel-${projId}">
                      <option value="gas" ${!p.heatType || p.heatType.includes('Gas') ? 'selected' : ''}>Natural Gas</option>
                      <option value="electric" ${p.heatType && (p.heatType.includes('Electric') || p.heatType.includes('Heat Pump') || p.heatType.includes('VRF')) ? 'selected' : ''}>Electric</option>
                    </select>
                  </div>
                </div>
              </div>
              <div class="card" style="background:var(--s1);padding:14px;margin-top:12px">
                <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text3);margin-bottom:10px">Non-HVAC Loads</div>
                <div class="g2" style="gap:12px">
                  <div class="fg"><label class="fl">Lighting Watt per Square Foot</label><input class="fi hvl-in" id="hvl-n-lightW-${projId}" type="number" step="0.01" value="1.0"><div class="fhint">LED: 0.4-0.8, T8 Fluor: 1.0-1.4</div></div>
                  <div class="fg"><label class="fl">Lighting Hours/Year</label><input class="fi hvl-in" id="hvl-n-lightHrs-${projId}" type="number" value="3000"></div>
                  <div class="fg"><label class="fl">Plug Load Watt per Square Foot</label><input class="fi hvl-in" id="hvl-n-plugW-${projId}" type="number" step="0.01" value="1.5"><div class="fhint">Office: 1-3, School: 0.5-1.5</div></div>
                  <div class="fg"><label class="fl">Plug Load Hours/Year</label><input class="fi hvl-in" id="hvl-n-plugHrs-${projId}" type="number" value="2500"></div>
                </div>
                <div class="fg"><label class="fl">Other Base Electric kWh/Year (DHW, kitchen, etc.)</label><input class="fi hvl-in" id="hvl-n-otherKwh-${projId}" type="number" value="0"></div>
                <div class="fg"><label class="fl">Non-HVAC Gas Therms/Year (DHW, kitchen)</label><input class="fi hvl-in" id="hvl-n-otherGas-${projId}" type="number" value="0"></div>
              </div>
            </div>
          </div>`;
  }
  // Restore any previously saved raw inputs for this building/method (Save persists them)
  _hvlRestoreInputs(projId, bldgId, method);
}

/* ── Reverse Utility Analysis ── */
function _hvlRenderReverse(projId, bldgId) {
  const wrap = document.getElementById('hvl-method-content-' + projId);
  if (!wrap) return;
  const rd = _getRevData(projId, bldgId);
  const b = getUDBldg(projId, bldgId);
  const sqft = parseInt(b?.sqft) || 0;

  // Actual baseline monthly kW, kWh, therms and rates: ONLY from resolveHvacLoadData (the one data path).
  // A month with no bill reads 0 here, as the tables below expect.
  const rv = resolveHvacLoadData(projId, b);
  const orZero = (a) => a.map((v) => v || 0);
  const actualKw = orZero(rv.kwArr),
    actualKwh = orZero(rv.kwhArr),
    actualTherms = orZero(rv.gasArr);
  const avgKwhRate = rv.billRates.kwh,
    avgKwRate = rv.billRates.kw,
    avgThermRate = rv.billRates.gas;

  // Sub-tab state
  const revTab = rd._activeTab || 'kw';

  wrap.innerHTML = `<div class="card" style="margin-bottom:16px">
          <div class="card-hdr" style="flex-wrap:wrap;gap:8px">
            <span class="card-title">📊 Reverse Utility Analysis — ${b?.name || 'Building'}</span>
            <div style="display:flex;gap:4px;margin-left:auto">
              <button class="ptpill${revTab === 'kw' ? ' sel' : ''}" onclick="_hvlRevTab(${projId},'${bldgId}','kw')">⚡ kW Demand</button>
              <button class="ptpill${revTab === 'kwh' ? ' sel' : ''}" onclick="_hvlRevTab(${projId},'${bldgId}','kwh')">⚡ kWh Energy</button>
              <button class="ptpill${revTab === 'gas' ? ' sel' : ''}" onclick="_hvlRevTab(${projId},'${bldgId}','gas')">🔥 Gas</button>
            </div>
          </div>
          <div style="padding:12px 16px">
            <div style="display:flex;gap:12px;margin-bottom:12px;flex-wrap:wrap;align-items:center">
              <span style="font-size:11px;color:var(--text3)">Heating months:</span>
              ${MO_SHORT.map(
                (mo, i) => `<label style="font-size:11px;display:flex;align-items:center;gap:2px;cursor:pointer">
                <input type="checkbox" ${rd.heatingMonths.includes(i) ? 'checked' : ''} onchange="_hvlRevToggleSeason(${projId},'${bldgId}','heating',${i},this.checked)">
                ${mo}
              </label>`,
              ).join('')}
            </div>
            <div style="display:flex;gap:12px;margin-bottom:16px;flex-wrap:wrap;align-items:center">
              <span style="font-size:11px;color:var(--text3)">Cooling months:</span>
              ${MO_SHORT.map(
                (mo, i) => `<label style="font-size:11px;display:flex;align-items:center;gap:2px;cursor:pointer">
                <input type="checkbox" ${rd.coolingMonths.includes(i) ? 'checked' : ''} onchange="_hvlRevToggleSeason(${projId},'${bldgId}','cooling',${i},this.checked)">
                ${mo}
              </label>`,
              ).join('')}
            </div>
            <div id="hvl-rev-content-${projId}"></div>
          </div>
        </div>`;

  _hvlRevRenderTab(projId, bldgId, revTab, actualKw, actualKwh, actualTherms, avgKwRate, avgKwhRate, avgThermRate);
}

function _hvlRevTab(projId, bldgId, tab) {
  const rd = _getRevData(projId, bldgId);
  rd._activeTab = tab;
  _hvlRenderReverse(projId, bldgId);
}

function _hvlRevToggleSeason(projId, bldgId, season, moIdx, checked) {
  const rd = _getRevData(projId, bldgId);
  const arr = season === 'heating' ? rd.heatingMonths : rd.coolingMonths;
  if (checked && !arr.includes(moIdx)) arr.push(moIdx);
  if (!checked) {
    const idx = arr.indexOf(moIdx);
    if (idx >= 0) arr.splice(idx, 1);
  }
  _saveRevData(projId, bldgId);
}

function _hvlRevRenderTab(projId, bldgId, tab, actualKw, actualKwh, actualTherms, avgKwRate, avgKwhRate, avgThermRate) {
  const wrap = document.getElementById('hvl-rev-content-' + projId);
  if (!wrap) return;
  const rd = _getRevData(projId, bldgId);

  if (tab === 'kw') {
    _hvlRevRenderKw(wrap, projId, bldgId, rd, actualKw, avgKwRate);
  } else if (tab === 'kwh') {
    _hvlRevRenderKwh(wrap, projId, bldgId, rd, actualKwh, avgKwhRate, avgKwRate);
  } else {
    _hvlRevRenderGas(wrap, projId, bldgId, rd, actualTherms, avgThermRate);
  }
}

/* ── kW Demand Reverse Tab ── */
function _hvlRevRenderKw(wrap, projId, bldgId, rd, actualKw, avgKwRate) {
  const equip = rd.equipment || [];
  const moHdr = MO_SHORT.map(
    (m, i) => `<th style="text-align:center;width:52px;font-size:10px;border-left:1px solid var(--border)">${m}</th>`,
  ).join('');

  // Calculate totals
  const modeledKw = Array(12).fill(0);
  equip.forEach((eq) => {
    const maxKw = _eqMaxKw(eq);
    const demFactors = eq.demandFactors || Array(12).fill(0);
    for (let i = 0; i < 12; i++) {
      let contrib = maxKw * (demFactors[i] / 100);
      // Apply seasonal exclusions
      if (eq.type === 'Cooling' && !rd.coolingMonths.includes(i)) contrib = 0;
      if (eq.type === 'Electric Heating' && !rd.heatingMonths.includes(i)) contrib = 0;
      if (eq.demandProfile !== false) modeledKw[i] += contrib;
    }
  });
  const totalActual = actualKw.reduce((s, v) => s + v, 0);
  const totalModeled = modeledKw.reduce((s, v) => s + v, 0);
  const annualMatch = totalActual > 0 ? ((totalModeled / totalActual) * 100).toFixed(1) + '%' : '—';

  // Match % row
  const matchRow = MO_SHORT.map((_, i) => {
    const pct = actualKw[i] > 0 ? (modeledKw[i] / actualKw[i]) * 100 : 0;
    const color = pct >= 90 && pct <= 110 ? 'var(--green)' : pct >= 75 && pct <= 125 ? 'var(--amber)' : 'var(--danger)';
    return `<td style="text-align:center;font-family:var(--mono);font-size:10px;border-left:1px solid var(--border);color:${actualKw[i] > 0 ? color : 'var(--text3)'}">${actualKw[i] > 0 ? pct.toFixed(0) + '%' : '—'}</td>`;
  }).join('');

  wrap.innerHTML = `
          <div style="margin-bottom:12px;display:flex;gap:16px;align-items:center">
            <span style="font-size:12px;color:var(--text2)">Annual Match: <strong style="color:var(--em)">${annualMatch}</strong></span>
            <button class="btn btn-ghost btn-sm" onclick="_hvlRevAddEquip(${projId},'${bldgId}')">+ Add Equipment</button>
          </div>
          <div style="overflow-x:auto;margin-bottom:16px">
            <table class="dtbl" style="min-width:1400px;font-size:11px">
              <thead>
                <tr>
                  <th style="width:30px">#</th>
                  <th style="min-width:140px">Equipment Name</th>
                  <th style="min-width:110px">Type</th>
                  <th style="width:40px">Quantity</th>
                  <th style="width:60px">Size</th>
                  <th style="width:60px">Units</th>
                  <th style="width:50px">In kW?</th>
                  <th style="width:60px;text-align:right">Max kW</th>
                  ${moHdr}
                  <th style="width:28px"></th>
                </tr>
              </thead>
              <tbody>
                ${equip
                  .map((eq, idx) => {
                    const maxKw = _eqMaxKw(eq);
                    const df = eq.demandFactors || Array(12).fill(0);
                    const typeOpts = EQUIP_TYPES.map(
                      (t) => `<option${t === eq.type ? ' selected' : ''}>${t}</option>`,
                    ).join('');
                    const unitOpts = EQUIP_UNITS.map(
                      (u) => `<option${u === eq.units ? ' selected' : ''}>${u}</option>`,
                    ).join('');
                    return `<tr>
                    <td style="text-align:center;color:var(--text3)">${idx + 1}</td>
                    <td><input class="sv-msr-txt" style="width:100%" value="${eq.name || ''}" onchange="_hvlRevUpdEquip(${projId},'${bldgId}',${idx},'name',this.value)"></td>
                    <td><select class="sv-msr-sel" style="width:100%" onchange="_hvlRevUpdEquip(${projId},'${bldgId}',${idx},'type',this.value)">${typeOpts}</select></td>
                    <td><input class="sv-num-inp" type="number" style="width:38px" value="${eq.qty || 1}" onchange="_hvlRevUpdEquip(${projId},'${bldgId}',${idx},'qty',parseFloat(this.value)||1)"></td>
                    <td><input class="sv-num-inp" type="number" style="width:56px" step="any" value="${eq.size || ''}" placeholder="0" onchange="_hvlRevUpdEquip(${projId},'${bldgId}',${idx},'size',parseFloat(this.value)||0)"></td>
                    <td><select class="sv-msr-sel" style="width:58px" onchange="_hvlRevUpdEquip(${projId},'${bldgId}',${idx},'units',this.value)">${unitOpts}</select></td>
                    <td style="text-align:center"><input type="checkbox" ${eq.demandProfile !== false ? 'checked' : ''} onchange="_hvlRevUpdEquip(${projId},'${bldgId}',${idx},'demandProfile',this.checked)"></td>
                    <td style="text-align:right;font-family:var(--mono);font-weight:600">${maxKw.toFixed(1)}</td>
                    ${df.map((v, mi) => `<td style="border-left:1px solid var(--border);padding:1px"><input class="sv-num-inp" type="number" style="width:46px;text-align:center" min="0" max="100" value="${v || ''}" placeholder="0" onchange="_hvlRevUpdDf(${projId},'${bldgId}',${idx},${mi},parseFloat(this.value)||0)"></td>`).join('')}
                    <td><button class="btn-del" onclick="_hvlRevRemEquip(${projId},'${bldgId}',${idx})">✕</button></td>
                  </tr>`;
                  })
                  .join('')}
                ${!equip.length ? `<tr><td colspan="${20}" style="text-align:center;color:var(--text3);padding:16px">No equipment yet — click "+ Add Equipment"</td></tr>` : ''}
              </tbody>
              <tfoot>
                <tr style="font-weight:700;border-top:2px solid var(--border2)">
                  <td colspan="7">MODELED kW</td>
                  <td style="text-align:right;font-family:var(--mono)">${modeledKw.reduce((s, v) => s + v, 0) > 0 ? modeledKw.reduce((s, v) => Math.max(s, v), 0).toFixed(1) : '—'}</td>
                  ${modeledKw.map((v, i) => `<td style="text-align:center;font-family:var(--mono);font-size:10px;border-left:1px solid var(--border);color:var(--accent)">${v > 0 ? v.toFixed(1) : '—'}</td>`).join('')}
                  <td></td>
                </tr>
                <tr style="font-weight:700">
                  <td colspan="7">ACTUAL kW</td>
                  <td></td>
                  ${actualKw.map((v, i) => `<td style="text-align:center;font-family:var(--mono);font-size:10px;border-left:1px solid var(--border)">${v > 0 ? v.toFixed(1) : '—'}</td>`).join('')}
                  <td></td>
                </tr>
                <tr style="font-weight:700">
                  <td colspan="7">MATCH %</td>
                  <td style="text-align:right;font-family:var(--mono);color:var(--em)">${annualMatch}</td>
                  ${matchRow}
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>
          ${_hvlRevKwCostBreakdown(equip, rd, modeledKw, avgKwRate, projId)}`;
}

function _hvlRevKwCostBreakdown(equip, rd, modeledKw, avgKwRate, projId) {
  if (!equip.length) return '';
  // Group by type and calculate kW cost allocation
  const typeKw = {};
  EQUIP_TYPES.forEach((t) => (typeKw[t] = Array(12).fill(0)));
  equip.forEach((eq) => {
    const maxKw = _eqMaxKw(eq);
    const df = eq.demandFactors || Array(12).fill(0);
    for (let i = 0; i < 12; i++) {
      let contrib = maxKw * (df[i] / 100);
      if (eq.type === 'Cooling' && !rd.coolingMonths.includes(i)) contrib = 0;
      if (eq.type === 'Electric Heating' && !rd.heatingMonths.includes(i)) contrib = 0;
      if (eq.demandProfile !== false) typeKw[eq.type || 'Generic Elect. Equipment'][i] += contrib;
    }
  });
  const usedTypes = EQUIP_TYPES.filter((t) => typeKw[t].some((v) => v > 0));
  if (!usedTypes.length) return '';
  const colors = {
    'Interior Lighting': '#60a5fa',
    'Exterior Lighting': '#a78bfa',
    Cooling: '#34d399',
    'Electric Heating': '#f87171',
    'Ventilation Fans': '#fbbf24',
    Pumps: '#2dd4bf',
    'Plug Loads': '#fb923c',
    'Generic Elect. Equipment': '#94a3b8',
  };
  return `<div class="card" style="margin-bottom:16px">
          <div class="card-hdr"><span class="card-title">💰 kW Cost Allocation by End Use</span></div>
          <div style="overflow-x:auto">
            <table class="dtbl" style="min-width:900px;font-size:11px">
              <thead><tr><th>End Use</th>${MO_SHORT.map((m) => `<th style="text-align:right;font-size:10px">${m}</th>`).join('')}<th style="text-align:right">Annual</th></tr></thead>
              <tbody>
                ${usedTypes
                  .map((t) => {
                    const annualCost = typeKw[t].reduce((s, v, i) => s + v * avgKwRate[i], 0);
                    return `<tr>
                    <td style="font-weight:600"><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${colors[t] || '#94a3b8'};margin-right:4px"></span>${t}</td>
                    ${typeKw[t].map((v, i) => `<td style="text-align:right;font-family:var(--mono)">${v * avgKwRate[i] > 0 ? '$' + (v * avgKwRate[i]).toFixed(0) : '—'}</td>`).join('')}
                    <td style="text-align:right;font-family:var(--mono);font-weight:700">${annualCost > 0 ? '$' + Math.round(annualCost).toLocaleString() : '—'}</td>
                  </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>`;
}

/* ── kWh Energy Reverse Tab ── */
function _hvlRevRenderKwh(wrap, projId, bldgId, rd, actualKwh, avgKwhRate, avgKwRate) {
  const equip = rd.equipment || [];
  const moHdr = MO_SHORT.map(
    (m) => `<th style="text-align:center;width:52px;font-size:10px;border-left:1px solid var(--border)">${m}</th>`,
  ).join('');

  const modeledKwh = Array(12).fill(0);
  equip.forEach((eq) => {
    const maxKw = _eqMaxKw(eq);
    const lf = eq.loadFactors || Array(12).fill(0);
    const df = eq.demandFactors || Array(12).fill(0);
    for (let i = 0; i < 12; i++) {
      // kWh = kW (from demand profile) * (8760/12) * load factor %
      const kw = maxKw * (df[i] / 100);
      const kwh = kw * (8760 / 12) * (lf[i] / 100);
      modeledKwh[i] += kwh;
    }
  });
  const totalActual = actualKwh.reduce((s, v) => s + v, 0);
  const totalModeled = modeledKwh.reduce((s, v) => s + v, 0);
  const annualMatch = totalActual > 0 ? ((totalModeled / totalActual) * 100).toFixed(1) + '%' : '—';

  const matchRow = MO_SHORT.map((_, i) => {
    const pct = actualKwh[i] > 0 ? (modeledKwh[i] / actualKwh[i]) * 100 : 0;
    const color = pct >= 90 && pct <= 110 ? 'var(--green)' : pct >= 75 && pct <= 125 ? 'var(--amber)' : 'var(--danger)';
    return `<td style="text-align:center;font-family:var(--mono);font-size:10px;border-left:1px solid var(--border);color:${actualKwh[i] > 0 ? color : 'var(--text3)'}">${actualKwh[i] > 0 ? pct.toFixed(0) + '%' : '—'}</td>`;
  }).join('');

  wrap.innerHTML = `
          <div style="margin-bottom:12px;display:flex;gap:16px;align-items:center">
            <span style="font-size:12px;color:var(--text2)">Annual Match: <strong style="color:var(--em)">${annualMatch}</strong></span>
            <span style="font-size:11px;color:var(--text3)">Enter monthly load factor % — the fraction of max capacity each piece runs</span>
          </div>
          <div style="overflow-x:auto;margin-bottom:16px">
            <table class="dtbl" style="min-width:1300px;font-size:11px">
              <thead>
                <tr>
                  <th style="width:30px">#</th>
                  <th style="min-width:140px">Equipment Name</th>
                  <th style="min-width:100px">Type</th>
                  <th style="width:60px;text-align:right">Max kW</th>
                  <th style="width:60px;text-align:right">Hours</th>
                  <th style="width:50px;text-align:right">% kWh</th>
                  ${moHdr}
                </tr>
                <tr><th colspan="6" style="font-size:10px;color:var(--text3)">Monthly Load Factor %</th>${MO_SHORT.map(() => '<th></th>').join('')}</tr>
              </thead>
              <tbody>
                ${equip
                  .map((eq, idx) => {
                    const maxKw = _eqMaxKw(eq);
                    const lf = eq.loadFactors || Array(12).fill(0);
                    const df = eq.demandFactors || Array(12).fill(0);
                    const annKwh = lf.reduce((s, v, i) => s + maxKw * (df[i] / 100) * (8760 / 12) * (v / 100), 0);
                    const hours = maxKw > 0 ? annKwh / maxKw : 0;
                    const pctOfTotal = totalModeled > 0 ? ((annKwh / totalModeled) * 100).toFixed(1) : '0';
                    return `<tr>
                    <td style="text-align:center;color:var(--text3)">${idx + 1}</td>
                    <td style="font-weight:500">${eq.name || '—'}</td>
                    <td style="font-size:10px;color:var(--text2)">${eq.type || '—'}</td>
                    <td style="text-align:right;font-family:var(--mono)">${maxKw.toFixed(1)}</td>
                    <td style="text-align:right;font-family:var(--mono)">${hours > 0 ? Math.round(hours).toLocaleString() : '—'}</td>
                    <td style="text-align:right;font-family:var(--mono);font-size:10px">${pctOfTotal}%</td>
                    ${lf.map((v, mi) => `<td style="border-left:1px solid var(--border);padding:1px"><input class="sv-num-inp" type="number" style="width:46px;text-align:center" min="0" max="100" value="${v || ''}" placeholder="0" onchange="_hvlRevUpdLf(${projId},'${bldgId}',${idx},${mi},parseFloat(this.value)||0)"></td>`).join('')}
                  </tr>`;
                  })
                  .join('')}
                ${!equip.length ? `<tr><td colspan="${18}" style="text-align:center;color:var(--text3);padding:16px">Add equipment in the kW Demand tab first</td></tr>` : ''}
              </tbody>
              <tfoot>
                <tr style="font-weight:700;border-top:2px solid var(--border2)">
                  <td colspan="6">MODELED kWh</td>
                  ${modeledKwh.map((v, i) => `<td style="text-align:center;font-family:var(--mono);font-size:10px;border-left:1px solid var(--border);color:var(--accent)">${v > 0 ? Math.round(v).toLocaleString() : '—'}</td>`).join('')}
                </tr>
                <tr style="font-weight:700">
                  <td colspan="6">ACTUAL kWh</td>
                  ${actualKwh.map((v) => `<td style="text-align:center;font-family:var(--mono);font-size:10px;border-left:1px solid var(--border)">${v > 0 ? Math.round(v).toLocaleString() : '—'}</td>`).join('')}
                </tr>
                <tr style="font-weight:700">
                  <td colspan="6">MATCH %</td>
                  ${matchRow}
                </tr>
              </tfoot>
            </table>
          </div>
          ${_hvlRevKwhCostBreakdown(equip, rd, avgKwhRate, avgKwRate, projId)}`;
}

function _hvlRevKwhCostBreakdown(equip, rd, avgKwhRate, avgKwRate, projId) {
  if (!equip.length) return '';
  const typeKwh = {};
  EQUIP_TYPES.forEach((t) => (typeKwh[t] = Array(12).fill(0)));
  equip.forEach((eq) => {
    const maxKw = _eqMaxKw(eq);
    const lf = eq.loadFactors || Array(12).fill(0);
    const df = eq.demandFactors || Array(12).fill(0);
    for (let i = 0; i < 12; i++) {
      const kwh = maxKw * (df[i] / 100) * (8760 / 12) * (lf[i] / 100);
      typeKwh[eq.type || 'Generic Elect. Equipment'][i] += kwh;
    }
  });
  const usedTypes = EQUIP_TYPES.filter((t) => typeKwh[t].some((v) => v > 0));
  if (!usedTypes.length) return '';
  const colors = {
    'Interior Lighting': '#60a5fa',
    'Exterior Lighting': '#a78bfa',
    Cooling: '#34d399',
    'Electric Heating': '#f87171',
    'Ventilation Fans': '#fbbf24',
    Pumps: '#2dd4bf',
    'Plug Loads': '#fb923c',
    'Generic Elect. Equipment': '#94a3b8',
  };
  return `<div class="card" style="margin-bottom:16px">
          <div class="card-hdr"><span class="card-title">💰 Electric Cost Allocation (kWh + kW) by End Use</span></div>
          <div style="overflow-x:auto">
            <table class="dtbl" style="min-width:900px;font-size:11px">
              <thead><tr><th>End Use</th>${MO_SHORT.map((m) => `<th style="text-align:right;font-size:10px">${m}</th>`).join('')}<th style="text-align:right">Annual</th></tr></thead>
              <tbody>
                ${usedTypes
                  .map((t) => {
                    const annualCost = typeKwh[t].reduce((s, v, i) => s + v * avgKwhRate[i], 0);
                    return `<tr>
                    <td style="font-weight:600"><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${colors[t] || '#94a3b8'};margin-right:4px"></span>${t}</td>
                    ${typeKwh[t].map((v, i) => `<td style="text-align:right;font-family:var(--mono)">${v * avgKwhRate[i] > 0 ? '$' + (v * avgKwhRate[i]).toFixed(0) : '—'}</td>`).join('')}
                    <td style="text-align:right;font-family:var(--mono);font-weight:700">${annualCost > 0 ? '$' + Math.round(annualCost).toLocaleString() : '—'}</td>
                  </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>`;
}

/* ── Gas Reverse Tab ── */
function _hvlRevRenderGas(wrap, projId, bldgId, rd, actualTherms, avgThermRate) {
  const gasEq = rd.gasEquipment || [];
  const moHdr = MO_SHORT.map(
    (m) => `<th style="text-align:center;width:52px;font-size:10px;border-left:1px solid var(--border)">${m}</th>`,
  ).join('');

  const modeledTherms = Array(12).fill(0);
  gasEq.forEach((eq) => {
    const maxThermHr = _gasMaxThermHr(eq);
    const uf = eq.utilFactors || Array(12).fill(0);
    for (let i = 0; i < 12; i++) {
      modeledTherms[i] += maxThermHr * (8760 / 12) * (uf[i] / 100);
    }
  });
  const totalActual = actualTherms.reduce((s, v) => s + v, 0);
  const totalModeled = modeledTherms.reduce((s, v) => s + v, 0);
  const annualMatch = totalActual > 0 ? ((totalModeled / totalActual) * 100).toFixed(1) + '%' : '—';

  const matchRow = MO_SHORT.map((_, i) => {
    const pct = actualTherms[i] > 0 ? (modeledTherms[i] / actualTherms[i]) * 100 : 0;
    const color = pct >= 90 && pct <= 110 ? 'var(--green)' : pct >= 75 && pct <= 125 ? 'var(--amber)' : 'var(--danger)';
    return `<td style="text-align:center;font-family:var(--mono);font-size:10px;border-left:1px solid var(--border);color:${actualTherms[i] > 0 ? color : 'var(--text3)'}">${actualTherms[i] > 0 ? pct.toFixed(0) + '%' : '—'}</td>`;
  }).join('');

  wrap.innerHTML = `
          <div style="margin-bottom:12px;display:flex;gap:16px;align-items:center">
            <span style="font-size:12px;color:var(--text2)">Annual Match: <strong style="color:var(--em)">${annualMatch}</strong></span>
            <button class="btn btn-ghost btn-sm" onclick="_hvlRevAddGasEquip(${projId},'${bldgId}')">+ Add Gas Equipment</button>
          </div>
          <div style="overflow-x:auto;margin-bottom:16px">
            <table class="dtbl" style="min-width:1300px;font-size:11px">
              <thead>
                <tr>
                  <th style="width:30px">#</th>
                  <th style="min-width:140px">Equipment Name</th>
                  <th style="min-width:100px">Type</th>
                  <th style="width:40px">Quantity</th>
                  <th style="width:60px">Size</th>
                  <th style="width:70px">Units</th>
                  <th style="width:65px;text-align:right">Therms per Hour</th>
                  ${moHdr}
                  <th style="width:28px"></th>
                </tr>
                <tr><th colspan="7" style="font-size:10px;color:var(--text3)">Monthly Utilization %</th>${MO_SHORT.map(() => '<th></th>').join('')}<th></th></tr>
              </thead>
              <tbody>
                ${gasEq
                  .map((eq, idx) => {
                    const maxTh = _gasMaxThermHr(eq);
                    const uf = eq.utilFactors || Array(12).fill(0);
                    const typeOpts = GAS_EQUIP_TYPES.map(
                      (t) => `<option${t === eq.type ? ' selected' : ''}>${t}</option>`,
                    ).join('');
                    const unitOpts = GAS_EQUIP_UNITS.map(
                      (u) => `<option${u === eq.units ? ' selected' : ''}>${u}</option>`,
                    ).join('');
                    return `<tr>
                    <td style="text-align:center;color:var(--text3)">${idx + 1}</td>
                    <td><input class="sv-msr-txt" style="width:100%" value="${eq.name || ''}" onchange="_hvlRevUpdGasEquip(${projId},'${bldgId}',${idx},'name',this.value)"></td>
                    <td><select class="sv-msr-sel" style="width:100%" onchange="_hvlRevUpdGasEquip(${projId},'${bldgId}',${idx},'type',this.value)">${typeOpts}</select></td>
                    <td><input class="sv-num-inp" type="number" style="width:38px" value="${eq.qty || 1}" onchange="_hvlRevUpdGasEquip(${projId},'${bldgId}',${idx},'qty',parseFloat(this.value)||1)"></td>
                    <td><input class="sv-num-inp" type="number" style="width:56px" step="any" value="${eq.size || ''}" placeholder="0" onchange="_hvlRevUpdGasEquip(${projId},'${bldgId}',${idx},'size',parseFloat(this.value)||0)"></td>
                    <td><select class="sv-msr-sel" style="width:68px" onchange="_hvlRevUpdGasEquip(${projId},'${bldgId}',${idx},'units',this.value)">${unitOpts}</select></td>
                    <td style="text-align:right;font-family:var(--mono);font-weight:600">${maxTh.toFixed(2)}</td>
                    ${uf.map((v, mi) => `<td style="border-left:1px solid var(--border);padding:1px"><input class="sv-num-inp" type="number" style="width:46px;text-align:center" min="0" max="100" value="${v || ''}" placeholder="0" onchange="_hvlRevUpdGasUf(${projId},'${bldgId}',${idx},${mi},parseFloat(this.value)||0)"></td>`).join('')}
                    <td><button class="btn-del" onclick="_hvlRevRemGasEquip(${projId},'${bldgId}',${idx})">✕</button></td>
                  </tr>`;
                  })
                  .join('')}
                ${!gasEq.length ? `<tr><td colspan="${20}" style="text-align:center;color:var(--text3);padding:16px">No gas equipment yet — click "+ Add Gas Equipment"</td></tr>` : ''}
              </tbody>
              <tfoot>
                <tr style="font-weight:700;border-top:2px solid var(--border2)">
                  <td colspan="7">MODELED Therms</td>
                  ${modeledTherms.map((v) => `<td style="text-align:center;font-family:var(--mono);font-size:10px;border-left:1px solid var(--border);color:var(--accent)">${v > 0 ? Math.round(v).toLocaleString() : '—'}</td>`).join('')}
                  <td></td>
                </tr>
                <tr style="font-weight:700">
                  <td colspan="7">ACTUAL Therms</td>
                  ${actualTherms.map((v) => `<td style="text-align:center;font-family:var(--mono);font-size:10px;border-left:1px solid var(--border)">${v > 0 ? Math.round(v).toLocaleString() : '—'}</td>`).join('')}
                  <td></td>
                </tr>
                <tr style="font-weight:700">
                  <td colspan="7">MATCH %</td>
                  ${matchRow}
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>
          ${_hvlRevGasCostBreakdown(gasEq, avgThermRate)}`;
}

function _hvlRevGasCostBreakdown(gasEq, avgThermRate) {
  if (!gasEq.length) return '';
  const typeTherms = {};
  GAS_EQUIP_TYPES.forEach((t) => (typeTherms[t] = Array(12).fill(0)));
  gasEq.forEach((eq) => {
    const maxTh = _gasMaxThermHr(eq);
    const uf = eq.utilFactors || Array(12).fill(0);
    for (let i = 0; i < 12; i++) {
      typeTherms[eq.type || 'Other Gas'][i] += maxTh * (8760 / 12) * (uf[i] / 100);
    }
  });
  const usedTypes = GAS_EQUIP_TYPES.filter((t) => typeTherms[t].some((v) => v > 0));
  if (!usedTypes.length) return '';
  const colors = {
    'Gas Heating': '#f87171',
    'Domestic Hot Water': '#60a5fa',
    'Kitchen Equipment': '#fbbf24',
    'Other Gas': '#94a3b8',
  };
  return `<div class="card" style="margin-bottom:16px">
          <div class="card-hdr"><span class="card-title">💰 Gas Cost Allocation by End Use</span></div>
          <div style="overflow-x:auto">
            <table class="dtbl" style="min-width:900px;font-size:11px">
              <thead><tr><th>End Use</th>${MO_SHORT.map((m) => `<th style="text-align:right;font-size:10px">${m}</th>`).join('')}<th style="text-align:right">Annual</th></tr></thead>
              <tbody>
                ${usedTypes
                  .map((t) => {
                    const annualCost = typeTherms[t].reduce((s, v, i) => s + v * avgThermRate[i], 0);
                    return `<tr>
                    <td style="font-weight:600"><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${colors[t] || '#94a3b8'};margin-right:4px"></span>${t}</td>
                    ${typeTherms[t].map((v, i) => `<td style="text-align:right;font-family:var(--mono)">${v * avgThermRate[i] > 0 ? '$' + (v * avgThermRate[i]).toFixed(0) : '—'}</td>`).join('')}
                    <td style="text-align:right;font-family:var(--mono);font-weight:700">${annualCost > 0 ? '$' + Math.round(annualCost).toLocaleString() : '—'}</td>
                  </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>`;
}

/* ── Unit conversion helpers ── */
function _eqMaxKw(eq) {
  const qty = eq.qty || 1;
  const size = eq.size || 0;
  if (eq.units === 'Hp') return qty * size * KW_PER_HP;
  if (eq.units === 'Watts') return (qty * size) / 1000;
  return qty * size; // kW
}

function _gasMaxThermHr(eq) {
  const qty = eq.qty || 1;
  const size = eq.size || 0;
  if (eq.units === 'BHp') return qty * size * THERMS_PER_HR_PER_BHP;
  if (eq.units === 'lbs/hr') return qty * size * THERMS_PER_LB_STEAM; // steam output lb/h, from and at 212 F
  if (eq.units === 'MMBtu/hr') return qty * size * THERMS_PER_MMBTU;
  return (qty * size) / BTU_PER_THERM; // Btu/hr → Therm/hr
}

/* ── CRUD for reverse analysis equipment ── */
function _hvlRevAddEquip(projId, bldgId) {
  const rd = _getRevData(projId, bldgId);
  if (!rd.equipment) rd.equipment = [];
  rd.equipment.push({
    name: '',
    type: 'Cooling',
    qty: 1,
    size: 0,
    units: 'kW',
    demandProfile: true,
    demandFactors: Array(12).fill(0),
    loadFactors: Array(12).fill(0),
  });
  _saveRevData(projId, bldgId);
  _hvlRenderReverse(projId, bldgId);
}
function _hvlRevRemEquip(projId, bldgId, idx) {
  const rd = _getRevData(projId, bldgId);
  rd.equipment.splice(idx, 1);
  _saveRevData(projId, bldgId);
  _hvlRenderReverse(projId, bldgId);
}
function _hvlRevUpdEquip(projId, bldgId, idx, field, val) {
  const rd = _getRevData(projId, bldgId);
  if (!rd.equipment[idx]) return;
  rd.equipment[idx][field] = val;
  _saveRevData(projId, bldgId);
}
function _hvlRevUpdDf(projId, bldgId, idx, moIdx, val) {
  const rd = _getRevData(projId, bldgId);
  if (!rd.equipment[idx]) return;
  if (!rd.equipment[idx].demandFactors) rd.equipment[idx].demandFactors = Array(12).fill(0);
  rd.equipment[idx].demandFactors[moIdx] = val;
  _saveRevData(projId, bldgId);
}
function _hvlRevUpdLf(projId, bldgId, idx, moIdx, val) {
  const rd = _getRevData(projId, bldgId);
  if (!rd.equipment[idx]) return;
  if (!rd.equipment[idx].loadFactors) rd.equipment[idx].loadFactors = Array(12).fill(0);
  rd.equipment[idx].loadFactors[moIdx] = val;
  _saveRevData(projId, bldgId);
}
function _hvlRevAddGasEquip(projId, bldgId) {
  const rd = _getRevData(projId, bldgId);
  if (!rd.gasEquipment) rd.gasEquipment = [];
  rd.gasEquipment.push({
    name: '',
    type: 'Gas Heating',
    qty: 1,
    size: 0,
    units: 'Btu/hr',
    utilFactors: Array(12).fill(0),
  });
  _saveRevData(projId, bldgId);
  _hvlRenderReverse(projId, bldgId);
}
function _hvlRevRemGasEquip(projId, bldgId, idx) {
  const rd = _getRevData(projId, bldgId);
  rd.gasEquipment.splice(idx, 1);
  _saveRevData(projId, bldgId);
  _hvlRenderReverse(projId, bldgId);
}
function _hvlRevUpdGasEquip(projId, bldgId, idx, field, val) {
  const rd = _getRevData(projId, bldgId);
  if (!rd.gasEquipment[idx]) return;
  rd.gasEquipment[idx][field] = val;
  _saveRevData(projId, bldgId);
}
function _hvlRevUpdGasUf(projId, bldgId, idx, moIdx, val) {
  const rd = _getRevData(projId, bldgId);
  if (!rd.gasEquipment[idx]) return;
  if (!rd.gasEquipment[idx].utilFactors) rd.gasEquipment[idx].utilFactors = Array(12).fill(0);
  rd.gasEquipment[idx].utilFactors[moIdx] = val;
  _saveRevData(projId, bldgId);
}

function hvacLoadMethod(projId, method, btn) {
  document.querySelectorAll('.hvl-method-btn').forEach((b) => {
    b.classList.remove('active');
    b.style.background = '';
    b.style.borderColor = '';
    b.style.color = '';
  });
  btn.classList.add('active');
  btn.style.background = 'var(--accent-dim)';
  btn.style.borderColor = 'var(--accent)';
  btn.style.color = 'var(--accent)';
  const bldgId = _hvlSelBldg[projId];
  if (bldgId) _hvlRenderMethod(projId, bldgId, method);
  // Autocalculate (2026-09-22): switching method recomputes immediately instead of clearing
  // results and waiting for a Calculate click. Reverse Utility Analysis renders its own results
  // inline as part of _hvlRenderMethod, so nothing further to compute here for it.
  const resWrap = document.getElementById('hvl-results-' + projId);
  if (method === 'reverse') {
    if (resWrap) resWrap.innerHTML = '';
  } else {
    requestAnimationFrame(() => hvacLoadCalc(projId));
  }
}

// CBECS-derived benchmark data: {buildingType: {climateZone: {kwhHvacPct, kwHvacPct, gasHvacPct}}}
const HVAC_BENCHMARKS = {
  'K-12 School': {
    default: { kwhPct: 42, kwPct: 50, gasPct: 82 },
    '1A': { kwhPct: 55, kwPct: 60, gasPct: 30 },
    '2A': { kwhPct: 50, kwPct: 58, gasPct: 55 },
    '3A': { kwhPct: 47, kwPct: 55, gasPct: 70 },
    '4A': { kwhPct: 42, kwPct: 50, gasPct: 82 },
    '5A': { kwhPct: 38, kwPct: 48, gasPct: 88 },
    '6A': { kwhPct: 34, kwPct: 45, gasPct: 92 },
    7: { kwhPct: 30, kwPct: 42, gasPct: 95 },
  },
  'College / University': {
    default: { kwhPct: 45, kwPct: 52, gasPct: 78 },
    '4A': { kwhPct: 45, kwPct: 52, gasPct: 78 },
  },
  'Hospital / Healthcare': {
    default: { kwhPct: 40, kwPct: 48, gasPct: 60 },
    '4A': { kwhPct: 40, kwPct: 48, gasPct: 60 },
  },
  'Office Building': {
    default: { kwhPct: 38, kwPct: 50, gasPct: 75 },
    '4A': { kwhPct: 38, kwPct: 50, gasPct: 75 },
  },
  'Warehouse / Industrial': {
    default: { kwhPct: 25, kwPct: 30, gasPct: 85 },
    '4A': { kwhPct: 25, kwPct: 30, gasPct: 85 },
  },
  Retail: { default: { kwhPct: 40, kwPct: 52, gasPct: 70 }, '4A': { kwhPct: 40, kwPct: 52, gasPct: 70 } },
  'Municipal / Government': {
    default: { kwhPct: 42, kwPct: 50, gasPct: 78 },
    '4A': { kwhPct: 42, kwPct: 50, gasPct: 78 },
  },
  'Data Center': { default: { kwhPct: 38, kwPct: 40, gasPct: 15 }, '4A': { kwhPct: 38, kwPct: 40, gasPct: 15 } },
};

// CBECS National Median EUI by building type (kBtu/ft²/yr). Source: the calcs-folder workbook "EUI Benchmarking Data.xlsx",
// sheet "CBECS Data" (D column), and sheet "CSC Facility Data" for the school rows; tools/test-eui-matches-workbook.js
// checks every value against its sheet!cell. The first group keeps the site's own type names (saved buildings and projects
// use them); the second group is every other building type of the workbook (names as in the workbook, typos corrected).
const CBECS_EUI = {
  'K-12 School': 48.5, // CBECS Data!D8
  'College / University': 84.3, // CBECS Data!D7
  'Hospital / Healthcare': 148.1, // no workbook value; source not in the calcs folder
  'Office Building': 52.9, // CBECS Data!D44
  'Warehouse / Industrial': 26.5, // no workbook value; source not in the calcs folder
  Retail: 51.4, // CBECS Data!D55 (Retail Store)
  'Municipal / Government': 56.1, // CBECS Data!D47 (City/Town Hall)
  'Data Center': 350, // no workbook value (CBECS Data!D64 is blank); source not in the calcs folder
  Other: 52.4, // CBECS Data!D11 (Other - Education); the workbook has no plain Other row
  'Elementary School': 42.19, // CSC Facility Data!I6 (the first elementary row; I7 35.77 is a second building, not used)
  'Middle School': 52.6, // CSC Facility Data!I5
  'High School': 44.04, // CSC Facility Data!I4
  // Workbook building types the site did not have (sheet "CBECS Data")
  'Bank Branch': 88.3, // D4
  'Financial Office': 52.9, // D5
  'Adult Education': 52.4, // D6
  'Pre-School/Daycare': 64.8, // D9
  'Vocational School': 52.4, // D10
  'Other - Education': 52.4, // D11
  'Convention Center': 56.1, // D15
  'Movie Theater': 56.2, // D16
  Museum: 56.2, // D17
  'Performing Arts': 56.2, // D18
  'Bowling Alley': 50.8, // D19
  'Fitness Center/Gym': 50.8, // D20
  'Ice Rink': 50.8, // D21
  'Roller Rink': 50.8, // D22
  'Swimming Pool': 50.8, // D23
  'Social/Meeting Hall': 56.1, // D27
  Stadium: 56.2, // D28
  Aquarium: 56.2, // D29
  Casino: 56.2, // D30
  Zoo: 56.2, // D31
  'Bar/Pub/Nightclub': 130.7, // D32
  'Ambulatory Surgical Center': 62, // D33
  'Hospital (General Medical & Surgical)': 234.3, // D34 (workbook spells it "Hospitial")
  'Hospital (Other/Specialty)': 206.7, // D35
  'Medical Office': 97.7, // D36
  'Outpatient Rehab/Physical Therapy': 62, // D37 (workbook spells it "Outpaitent Rehab/Pysical Therapy")
  'Residential Care Facility': 99, // D38
  'Senior Living Community': 99, // D39
  'Urgent Care/Clinic/Outpatient': 64.5, // D40
  Hotel: 63, // D41
  'Multifamily Housing': 59.6, // D42
  'Prison/Incarceration': 69.9, // D43
  'Veterinary Office': 64.5, // D45
  Courthouse: 101.2, // D46
  'City/Town Hall': 56.1, // D47
  'Fire Station': 63.5, // D48
  'Police Station': 63.5, // D49
  Library: 71.6, // D50
  'Worship Facility': 30.5, // D51 (workbook spells it "Workship Facility")
  'Convenience Store': 350.9, // D52
  'Enclosed Mall': 65.7, // D53
  'Strip Mall': 103.5, // D54
  'Retail Store': 51.4, // D55
  'Supermarket/Grocery Store': 196, // D56
  'Vehicle Dealership': 71.9, // D57
  'Wholesale Club/Supermarket': 51.4, // D58
  Laboratory: 115.3, // D59
  'Other - Technology/Science': 40.1, // D60
  'Personal Services': 47.9, // D61
  'Repair Services': 47.9, // D62
  'Other - Services': 47.9, // D63
  'Energy/Power Station': 40.1, // D65
  'Other - Utility': 40.1, // D68
  'Self-Storage Facility': 20.2, // D69
  'Warehouse Distribution Center': 22.7, // D70
  'Non-Refrigerated Warehouse': 22.7, // D71
  'Refrigeration Warehouse': 84.1, // D72
};
// The ONE map from a building's free-text type to a key of CBECS_EUI / CBECS_PERCENTILES / ESTAR_EUI.
// Order: exact key, then case-insensitive key, then the alias list (the Building Type suggestions of the building form,
// energy-department.html #bm-type-options, that are not table keys), else "Other".
const CBECS_TYPE_ALIASES = {
  elementary: 'Elementary School', // suggestion "Elementary"
  office: 'Office Building', // suggestion "Office" (the workbook row "Office", CBECS Data!D44, is the same row as "Office Building")
  administration: 'Office Building', // suggestion "Administration"
  apartment: 'Multifamily Housing', // suggestion "Apartment"
  gymnasium: 'Other', // suggestion "Gymnasium": no clear workbook row
  'field house': 'Other', // suggestion "Field House": no clear workbook row
  maintenance: 'Other', // suggestion "Maintenance": no clear workbook row
};
function cbecsTypeKey(typeText) {
  const text = String(typeText == null ? '' : typeText).trim();
  if (!text) return 'Other';
  if (Object.prototype.hasOwnProperty.call(CBECS_EUI, text)) return text;
  const lower = text.toLowerCase();
  const exactKey = Object.keys(CBECS_EUI).find((key) => key.toLowerCase() === lower);
  if (exactKey) return exactKey;
  if (Object.prototype.hasOwnProperty.call(CBECS_TYPE_ALIASES, lower)) return CBECS_TYPE_ALIASES[lower];
  return 'Other';
}
// CBECS percentile ranges: [p25, median, p75] kBtu/ft²/yr
const CBECS_PERCENTILES = {
  'K-12 School': [28, 48.5, 72],
  'College / University': [52, 84.3, 125],
  'Hospital / Healthcare': [98, 148.1, 210],
  'Office Building': [30, 52.9, 82],
  'Warehouse / Industrial': [12, 26.5, 48],
  Retail: [24, 44.3, 68],
  'Municipal / Government': [32, 56.1, 85],
  'Data Center': [180, 350, 550],
  Other: [28, 52.4, 80],
  'Elementary School': [25, 42, 62],
  'Middle School': [32, 52.6, 76],
  'High School': [28, 44, 65],
};
// EnergyStar target EUI (score 75 threshold) by building type
const ESTAR_EUI = {
  'K-12 School': 38,
  'College / University': 65,
  'Hospital / Healthcare': 120,
  'Office Building': 46,
  'Warehouse / Industrial': 22,
  Retail: 36,
  'Municipal / Government': 44,
  Other: 40,
  'Elementary School': 34,
  'Middle School': 42,
  'High School': 36,
};

function hvacLoadBenchFill(projId) {
  const type = document.getElementById(`hvl-b-type-${projId}`)?.value;
  const clim = document.getElementById(`hvl-b-climate-${projId}`)?.value || '4A';
  const wrap = document.getElementById(`hvl-b-results-${projId}`);
  if (!type || !wrap) return;
  const data = HVAC_BENCHMARKS[type];
  if (!data) {
    wrap.innerHTML = '<div style="color:var(--text3)">No benchmark data for this type</div>';
    return;
  }
  const vals = data[clim] || data.default;
  wrap.innerHTML = `
          <div class="g2" style="gap:12px">
            <div class="card" style="background:var(--s1);padding:14px">
              <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text3);margin-bottom:10px">Benchmark Values (${type} / Zone ${clim})</div>
              <div class="fg"><label class="fl">HVAC % of Total kWh</label><input class="fi hvl-in" id="hvl-b-kwhPct-${projId}" type="number" value="${vals.kwhPct}"></div>
              <div class="fg"><label class="fl">HVAC % of Peak kW</label><input class="fi hvl-in" id="hvl-b-kwPct-${projId}" type="number" value="${vals.kwPct}"></div>
              <div class="fg"><label class="fl">HVAC % of Total Gas</label><input class="fi hvl-in" id="hvl-b-gasPct-${projId}" type="number" value="${vals.gasPct}"></div>
            </div>
            <div class="card" style="background:var(--s1);padding:14px">
              <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text3);margin-bottom:10px" title="Site Energy Use Intensity, kBtu per square foot per year">Site EUI Reference</div>
              <div style="font-size:13px;color:var(--text2);line-height:1.7">
                CBECS National Median: <strong style="color:var(--em)">${CBECS_EUI[cbecsTypeKey(type)] || 'N/A'} kBtu/ft²</strong><br>
                Climate zone ${clim} adjustments applied to HVAC split percentages.
              </div>
            </div>
          </div>`;
}

// computeHvacLoadEstimate — the ONE calculation of a building's HVAC Load Estimate. Pure: the data comes from
// resolveHvacLoadData (resolved), the method inputs from `inputs` (field name -> value, the same fields
// _hvlFieldsFor lists; the tab passes what is on screen, the one-time migration passes saved or default
// values), so the tab and the migration can never calculate differently.
function computeHvacLoadEstimate(method, resolved, inputs, sqft) {
  const isAnnual = resolved.source === 'annual';
  const totalKwh = resolved.kwh;
  const totalKw = resolved.kw;
  const totalGas = resolved.therms;
  const _hvlElecByMo = resolved.elecByMo;
  const _hvlGasByMo = resolved.gasByMo;
  const _hvlKwByMo = resolved.kwByMo;

  let hvacKwhPct, hvacKwPct, hvacGasPct;
  let coolKwh = 0,
    heatKwhElec = 0,
    heatGas = 0,
    lightKwh = 0,
    plugKwh = 0,
    otherKwh = 0,
    otherGas = 0;
  let estimatedTotalKwh = totalKwh,
    estimatedTotalKw = totalKw,
    estimatedTotalGas = totalGas;

  // Where each number comes from (est.basis): 'measured' = the 3-lowest-month baseload split of the building's
  // baseline bills (computeHvacEnduse, through resolveHvacLoadData); 'rule' = a Rules of Thumb percentage;
  // 'override' = a percentage a person typed over the default; 'method' = the Benchmark or Nameplate method the
  // person chose. Real bills always beat the rule: Rules of Thumb applies to annual-only data or an override.
  const eu = resolved.enduse;
  const measuredElec = method === 'thumb' && resolved.source === 'bills' && !!(eu && eu.elecValid) && !inputs.kwhPctOverride;
  const measuredGas = method === 'thumb' && resolved.source === 'bills' && !!(eu && eu.gasValid) && !inputs.gasPctOverride;
  const typed = (flag) => (flag ? 'override' : 'rule');
  const basis = {};
  if (method === 'thumb') {
    hvacKwhPct = measuredElec ? eu.coolingPct * 100 : parseFloat(inputs.kwhPct) || 0;
    hvacKwPct = parseFloat(inputs.kwPct) || 0;
    hvacGasPct = measuredGas ? eu.heatingPct * 100 : parseFloat(inputs.gasPct) || 0;
    basis.hvacKwh = measuredElec ? 'measured' : typed(inputs.kwhPctOverride);
    basis.hvacKw = typed(inputs.kwPctOverride);
    basis.hvacGas = measuredGas ? 'measured' : typed(inputs.gasPctOverride);
  } else if (method === 'benchmark') {
    hvacKwhPct = parseFloat(inputs.kwhPct) || 0;
    hvacKwPct = parseFloat(inputs.kwPct) || 0;
    hvacGasPct = parseFloat(inputs.gasPct) || 0;
    basis.hvacKwh = basis.hvacKw = basis.hvacGas = 'method';
  } else {
    // nameplate
    const coolTons = parseFloat(inputs.coolTons) || 0;
    const coolKwTon = parseFloat(inputs.coolKwTon) || 0.86;
    const coolEFLH = parseFloat(inputs.coolEFLH) || 1200;
    const heatMBH = parseFloat(inputs.heatMBH) || 0;
    const heatEff = parseFloat(inputs.heatEff) || 0.8;
    const heatEFLH = parseFloat(inputs.heatEFLH) || 1600;
    const heatFuel = inputs.heatFuel || 'gas';
    const lightW = parseFloat(inputs.lightW) || 0;
    const lightHrs = parseFloat(inputs.lightHrs) || 0;
    const plugW = parseFloat(inputs.plugW) || 0;
    const plugHrs = parseFloat(inputs.plugHrs) || 0;
    otherKwh = parseFloat(inputs.otherKwh) || 0;
    otherGas = parseFloat(inputs.otherGas) || 0;

    coolKwh = coolTons * coolKwTon * coolEFLH;
    if (heatFuel === 'electric') {
      heatKwhElec = ((heatMBH * 1000) / BTU_PER_KWH / (heatEff || 1)) * heatEFLH; // MBH→kW then * hours
    } else {
      heatGas = ((heatMBH * 1000) / BTU_PER_THERM / (heatEff || 1)) * heatEFLH; // MBH→therms then * hours
    }
    lightKwh = ((lightW * sqft) / 1000) * lightHrs;
    plugKwh = ((plugW * sqft) / 1000) * plugHrs;

    estimatedTotalKwh = coolKwh + heatKwhElec + lightKwh + plugKwh + otherKwh;
    estimatedTotalGas = heatGas + otherGas;
    if (estimatedTotalKwh > 0) {
      hvacKwhPct = ((coolKwh + heatKwhElec) / estimatedTotalKwh) * 100;
    } else hvacKwhPct = 0;
    hvacKwPct =
      coolTons > 0
        ? Math.min(70, ((coolTons * coolKwTon) / Math.max(estimatedTotalKw || 1, estimatedTotalKwh / 2000)) * 100)
        : 50;
    if (estimatedTotalGas > 0) {
      hvacGasPct = (heatGas / estimatedTotalGas) * 100;
    } else hvacGasPct = 0;
    basis.hvacKwh = basis.hvacKw = basis.hvacGas = 'method';
    // Use utility data if available
    if (totalKwh > 0) estimatedTotalKwh = totalKwh;
    if (totalKw > 0) estimatedTotalKw = totalKw;
    if (totalGas > 0) estimatedTotalGas = totalGas;
  }

  // Measured numbers are the baseload split itself, not a rounded percentage of the total.
  const hvacKwh = measuredElec ? eu.coolingKwh : estimatedTotalKwh * (hvacKwhPct / 100);
  const nonHvacKwh = estimatedTotalKwh - hvacKwh;
  const hvacKw = estimatedTotalKw * (hvacKwPct / 100);
  const nonHvacKw = estimatedTotalKw - hvacKw;
  const hvacGasT = measuredGas ? eu.heatingTherms : estimatedTotalGas * (hvacGasPct / 100);
  const nonHvacGas = estimatedTotalGas - hvacGasT;
  basis.nonHvacKwh = basis.hvacKwh;
  basis.nonHvacGas = basis.hvacGas;
  basis.nonHvacKw = basis.hvacKw;

  // Monthly distribution (simplified — cooling peaks summer, heating peaks winter)
  const coolDist = [0.02, 0.02, 0.04, 0.06, 0.12, 0.17, 0.2, 0.18, 0.12, 0.05, 0.01, 0.01]; // KC cooling shape
  const heatDist = [0.18, 0.15, 0.12, 0.06, 0.01, 0.0, 0.0, 0.0, 0.01, 0.06, 0.14, 0.27]; // KC heating shape
  const flatDist = [1 / 12, 1 / 12, 1 / 12, 1 / 12, 1 / 12, 1 / 12, 1 / 12, 1 / 12, 1 / 12, 1 / 12, 1 / 12, 1 / 12];
  const months = MO_SHORT;

  // Determine cooling vs heating kWh split. Rules of Thumb (2026-09-22 fix): heating kWh is
  // driven directly by the "Heating % of HVAC kWh (electric heat only)" input, not by
  // (1 − cooling %) — that field was previously never read, so heating kWh never actually
  // reached 0 when the building has no electric heat. Cooling absorbs the remainder of the
  // electric HVAC total (fans/pumps included), so heatKwhPct = 0 forces heatKwhTotal = 0 exactly.
  let coolKwhTotal, heatKwhTotal;
  if (method === 'thumb') {
    const heatKwhPct = (parseFloat(inputs.heatKwhPct) || 0) / 100;
    heatKwhTotal = hvacKwh * heatKwhPct;
    coolKwhTotal = hvacKwh - heatKwhTotal;
    // Electric heating is not separated by the baseload method: with no electric heat in the Equipment Matrix
    // the share is a true 0 and cooling is the whole measured number; otherwise the split is a rule.
    basis.coolKwh = basis.heatKwh = heatKwhPct > 0 ? 'rule' : basis.hvacKwh;
  } else {
    // WP-15: no fixed 0.65/0.35 guess. Nameplate: cooling vs electric-heating share of the entered
    // equipment kWh (coolKwh / heatKwhElec above). Benchmark has no heating input and electric
    // heating is not separated by the baseload method, so all electric HVAC kWh stays cooling.
    const nameplateHvacKwh = coolKwh + heatKwhElec;
    const coolShareOfHvac = method === 'nameplate' && nameplateHvacKwh > 0 ? coolKwh / nameplateHvacKwh : 1;
    coolKwhTotal = hvacKwh * coolShareOfHvac;
    heatKwhTotal = hvacKwh - coolKwhTotal;
    basis.coolKwh = basis.heatKwh = 'method';
  }

  // Save to project — include monthly breakdowns so savings calcs can use them
  // Scale KC shapes so each month's component total = actual baseline kWh
  // Annual-totals path (Phase 3): no monthly data exists, so NO monthly arrays are built (never a faked
  // month shape). Every monthly reader (results table, exports) checks est.monthly first.
  let monthlyCoolKwh = null,
    monthlyHeatKwh = null,
    monthlyNonHvacKwh = null,
    monthlyHvacKwh = null,
    monthlyHvacGas = null,
    monthlyNonHvacGas = null,
    monthlyTotalKw = null,
    monthlyHvacKw = null,
    monthlyNonHvacKw = null;
  if (!isAnnual) {
    let measuredHvacKwh = null;
    const _rawCool = coolDist.map((d) => coolKwhTotal * d);
    const _rawHeat = heatDist.map((d) => heatKwhTotal * d);
    const _rawNonH = flatDist.map((d) => nonHvacKwh * d);
    monthlyCoolKwh = _rawCool.slice();
    monthlyHeatKwh = _rawHeat.slice();
    monthlyNonHvacKwh = _rawNonH.slice();
    const hasBaselineKwh = Object.keys(_hvlElecByMo).length >= 3;
    if (hasBaselineKwh) {
      for (let i = 0; i < 12; i++) {
        const actual = _hvlElecByMo[i] || 0;
        const shaped = _rawCool[i] + _rawHeat[i] + _rawNonH[i];
        if (shaped > 0 && actual > 0) {
          const scale = actual / shaped;
          monthlyCoolKwh[i] = _rawCool[i] * scale;
          monthlyHeatKwh[i] = _rawHeat[i] * scale;
          monthlyNonHvacKwh[i] = _rawNonH[i] * scale;
        } else if (actual > 0) {
          monthlyNonHvacKwh[i] = actual;
        }
      }
    }
    if (measuredElec) {
      // Measured months: HVAC kWh of a month = the bill above the baseload, so the 12 months add up to the annual
      // number exactly. A month with no bill has no value (0), never a made-up one.
      // Cooling and electric heating each get their own measured profile (computeHvacMonthlyProfiles: the bill above
      // the baseload in the cooling months / in the heating months), scaled to that end use's annual total. A
      // total with no measured month in its season is spread over the bill months of that season.
      const prof = computeHvacMonthlyProfiles(resolved.kwhArr, eu.baseloadElec, resolved.hddArr, resolved.cddArr);
      const shaped = (measured, wantHeating, total) => {
        let w = measured;
        let sum = w.reduce((a, v) => a + v, 0);
        if (!(sum > 0)) {
          w = prof.heatingMonth.map((h, i) => (h === wantHeating && resolved.kwhArr[i] !== null ? 1 : 0));
          sum = w.reduce((a, v) => a + v, 0);
        }
        return w.map((v) => (sum > 0 ? (total * v) / sum : 0));
      };
      monthlyHeatKwh = shaped(prof.heating, true, heatKwhTotal);
      monthlyCoolKwh = shaped(prof.cooling, false, coolKwhTotal);
      // All electric HVAC of a month stays the measured bill above the baseload (cooling plus heating can differ
      // from it in a month when the electric-heating total is a rule, for example 0 for a gas-heated building).
      measuredHvacKwh = resolved.kwhArr.map((bill) => (bill === null ? 0 : Math.max(0, bill - eu.baseloadElec)));
      for (let i = 0; i < 12; i++) {
        const bill = resolved.kwhArr[i];
        monthlyNonHvacKwh[i] = bill === null ? 0 : bill - measuredHvacKwh[i];
      }
    }
    monthlyHvacKwh = measuredHvacKwh || months.map((_, i) => monthlyCoolKwh[i] + monthlyHeatKwh[i]);
    const _rawGasHvac = heatDist.map((d) => hvacGasT * d);
    const _rawGasNon = flatDist.map((d) => nonHvacGas * d);
    monthlyHvacGas = _rawGasHvac.slice();
    monthlyNonHvacGas = _rawGasNon.slice();
    const hasBaselineGas = Object.keys(_hvlGasByMo).length >= 3;
    if (hasBaselineGas) {
      for (let i = 0; i < 12; i++) {
        const actual = _hvlGasByMo[i] || 0;
        const shaped = _rawGasHvac[i] + _rawGasNon[i];
        if (shaped > 0 && actual > 0) {
          const scale = actual / shaped;
          monthlyHvacGas[i] = _rawGasHvac[i] * scale;
          monthlyNonHvacGas[i] = _rawGasNon[i] * scale;
        } else if (actual > 0) {
          monthlyNonHvacGas[i] = actual;
        }
      }
    }
    if (measuredGas) {
      for (let i = 0; i < 12; i++) {
        const bill = resolved.gasArr[i];
        const hv = bill === null ? 0 : Math.max(0, bill - eu.baseloadGas);
        monthlyHvacGas[i] = hv;
        monthlyNonHvacGas[i] = bill === null ? 0 : bill - hv;
      }
    }
    // Monthly kW (2026-09-22 fix): when billed-kW baseline data exists, split each month's ACTUAL
    // billed kW (_hvlKwByMo, the same single-source monthly values the Baseline Data table sums)
    // by the HVAC %, so the Annual column is always the SUM of the 12 months — never a repeated
    // peak. Falls back to a cooling-season-weighted share of the estimate only when there is no
    // billed-kW baseline to split (e.g. nameplate-only, no utility bills yet); that fallback still
    // preserves the sum-equals-total invariant.
    const hasBaselineKw = Object.keys(_hvlKwByMo).length >= 3;
    if (hasBaselineKw) {
      monthlyTotalKw = months.map((_, i) => _hvlKwByMo[i] || 0);
    } else {
      const shapeSum = coolDist.reduce((s, d) => s + d, 0) || 1;
      monthlyTotalKw = coolDist.map((d) => estimatedTotalKw * (d / shapeSum));
    }
    monthlyHvacKw = monthlyTotalKw.map((v) => v * (hvacKwPct / 100));
    monthlyNonHvacKw = monthlyTotalKw.map((v, i) => v - monthlyHvacKw[i]);
  }

  return {
    method,
    dataSource: resolved.source,
    dataSourceLabel: resolved.label,
    basis,
    monthly: !isAnnual,
    hvacKwhPct,
    hvacKwPct,
    hvacGasPct,
    totalKwh: estimatedTotalKwh,
    totalKw: estimatedTotalKw,
    totalGas: estimatedTotalGas,
    monthlyCoolKwh,
    monthlyHeatKwh,
    monthlyNonHvacKwh,
    monthlyHvacKwh,
    monthlyHvacGas,
    monthlyNonHvacGas,
    monthlyHvacKw,
    monthlyNonHvacKw,
    monthlyTotalKw,
    coolKwhTotal,
    heatKwhTotal,
    hvacKwh,
    nonHvacKwh,
    hvacGasT,
    nonHvacGas,
    hvacKw,
    nonHvacKw,
  };
}

// Electric demand section of the results: both bases from computeHvacDemand (through the resolver), so the sum
// and the peak can never be mixed up. Annual-only data has just the entered peak.
function _hvlDemandHtml(resolved) {
  const d = resolved.demand;
  const head = `<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text3);margin-bottom:8px">Electric Demand (kW)</div>`;
  const kw = (v) => v.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (resolved.source === 'annual') {
    return resolved.quick && resolved.quick.peakKw > 0
      ? `<div style="margin-bottom:20px">${head}<div style="font-size:12px;color:var(--text2)">Peak demand you entered: <strong style="font-family:var(--mono)">${kw(resolved.quick.peakKw)} kW</strong>. Monthly demand is not available from annual totals.</div></div>`
      : '';
  }
  if (!d.hasBilled) return '';
  const ymLabel = (ym) => MO_SHORT[parseInt(ym.slice(5, 7), 10) - 1] + ' ' + ym.slice(0, 4);
  const th = (t, right) => `<th${right ? ' style="text-align:right"' : ''}>${t}</th>`;
  const td = (t, right) => `<td style="${right ? 'text-align:right;font-family:var(--mono)' : ''}">${t}</td>`;
  const billedRow = `<tr>${td('Billed kW (what the demand charge is based on)')}${td(kw(d.billedSum), true)}${td(kw(d.billedPeak), true)}${td(MO_SHORT[d.billedPeakMonth])}</tr>`;
  const facRow = d.hasFac
    ? `<tr>${td('Facilities kW (highest billed kW of the past 12 months)')}${td(kw(d.facSum), true)}${td(kw(d.facPeak), true)}${td(d.facSetYm ? 'Set by the ' + ymLabel(d.facSetYm) + ' bill' : MO_SHORT[d.facPeakMonth])}</tr>`
    : '';
  return `<div style="margin-bottom:20px">${head}
                <div style="overflow-x:auto"><table class="dtbl" id="hvl-demand-tbl">
                  <thead><tr>${th('Measure')}${th('Sum of the monthly values (kW)', true)}${th('Highest month (kW)', true)}${th('Month')}</tr></thead>
                  <tbody>${billedRow}${facRow}</tbody>
                </table></div>
                <div style="font-size:11px;color:var(--text3);margin-top:6px">The sum is what the demand charge follows: every month is charged. The highest month is used for sizing. Facilities kW stays at an earlier peak for up to 12 months.</div>
              </div>`;
}

// Live estimate of the building on screen (memory only). Only hvacLoadSave writes an estimate to storage:
// b.hvacLoad = { savedAt, est } on the BUILDING, so the last building calculated can never overwrite another's.
const _hvlLive = {};

function hvacLoadCalc(projId) {
  const selBid = _hvlSelBldg[projId];
  const selBldg = selBid ? getUDBldg(projId, selBid) : null;
  if (!selBldg) return;
  const method = _hvlMethod[_hvlKey(projId, selBid)] || 'thumb';
  // If reverse analysis method, the calc is already done inline
  if (method === 'reverse') return;
  const resolved = resolveHvacLoadData(projId, selBldg);
  const est = computeHvacLoadEstimate(method, resolved, _hvlCaptureInputs(projId, method), parseInt(selBldg.sqft) || 0);
  _hvlLive[_hvlKey(projId, selBid)] = est;
  const isAnnual = !est.monthly;
  const totalKwh = resolved.kwh;
  const { hvacKwhPct, hvacKwPct, hvacGasPct, hvacKwh, nonHvacKwh, hvacKw, nonHvacKw } = est;
  const { monthlyCoolKwh, monthlyHeatKwh, monthlyNonHvacKwh, monthlyHvacGas, monthlyNonHvacGas } = est;
  const { monthlyHvacKw, monthlyNonHvacKw, monthlyTotalKw } = est;
  const estimatedTotalKwh = est.totalKwh;
  const estimatedTotalKw = est.totalKw;
  const estimatedTotalGas = est.totalGas;
  const months = MO_SHORT;
  const fmt = (n) =>
    n >= 10000 ? Math.round(n).toLocaleString() : n >= 100 ? Math.round(n).toLocaleString() : n.toFixed(1);
  const pct = (n) => n.toFixed(1) + '%';

  const wrap = document.getElementById(`hvl-results-${projId}`);
  if (!wrap) return;
  wrap.innerHTML = `
          <div class="card" style="margin-bottom:16px">
            <div class="card-hdr"><span class="card-title">📊 Load Breakdown Results</span>
              <div style="margin-left:auto;display:flex;gap:6px">
                <button class="btn btn-ghost btn-sm" onclick="hvacLoadExportXlsx(${projId})">⬇️ Excel</button>
                <button class="btn btn-ghost btn-sm" onclick="hvacLoadExportWord(${projId})">Download Word</button>
                <button class="btn btn-ghost btn-sm" onclick="hvacLoadExportPdf(${projId})">Download PDF</button>
              </div>
            </div>
            <div style="padding:16px">
              ${_hvlSourceStripHtml(resolved, method, { hvacKwhPct, hvacKwPct, hvacGasPct })}
              ${totalKwh === 0 && method !== 'nameplate' ? '<div style="background:var(--warn-dim);border:1px solid var(--warn);border-radius:8px;padding:10px 14px;font-size:12px;color:var(--warn);margin-bottom:14px">⚠️ No utility data found for this building. Add utility bills, or type the annual kWh and Therms in the box above. Showing percentage-based estimates only.</div>' : ''}
              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-bottom:20px">
                <div class="card" style="background:var(--s1);padding:14px;text-align:center">
                  <div style="font-size:11px;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">Total kWh/yr</div>
                  <div style="font-size:22px;font-weight:800;font-family:var(--mono);color:var(--text);margin:4px 0">${fmt(estimatedTotalKwh)}</div>
                  <div style="display:flex;justify-content:center;gap:12px;margin-top:6px">
                    <div><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:var(--accent);margin-right:4px"></span><span style="font-size:11px;color:var(--text2)">HVAC ${pct(hvacKwhPct)} (${fmt(hvacKwh)} kWh)</span></div>
                    <div><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:var(--teal);margin-right:4px"></span><span style="font-size:11px;color:var(--text2)">Other ${pct(100 - hvacKwhPct)} (${fmt(nonHvacKwh)} kWh)</span></div>
                  </div>
                  <div class="hvl-basis" data-basis="hvacKwh" style="font-size:11px;color:var(--text3);margin-top:6px">${_escHtml(hvlBasisLabel(est.basis.hvacKwh))}</div>
                </div>
                <div class="card" style="background:var(--s1);padding:14px;text-align:center">
                  <div style="font-size:11px;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">${isAnnual ? 'Peak kW (entered)' : 'Total kW (Billed, sum of months)'}</div>
                  <div style="font-size:22px;font-weight:800;font-family:var(--mono);color:var(--text);margin:4px 0">${fmt(estimatedTotalKw)}</div>
                  <div style="display:flex;justify-content:center;gap:12px;margin-top:6px">
                    <div><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:var(--accent);margin-right:4px"></span><span style="font-size:11px;color:var(--text2)">HVAC ${pct(hvacKwPct)} (${fmt(hvacKw)} kW)</span></div>
                    <div><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:var(--teal);margin-right:4px"></span><span style="font-size:11px;color:var(--text2)">Other ${pct(100 - hvacKwPct)} (${fmt(nonHvacKw)} kW)</span></div>
                  </div>
                  <div class="hvl-basis" data-basis="hvacKw" style="font-size:11px;color:var(--text3);margin-top:6px">${_escHtml(hvlBasisLabel(est.basis.hvacKw))}</div>
                </div>
                <div class="card" style="background:var(--s1);padding:14px;text-align:center">
                  <div style="font-size:11px;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">Gas Therms/yr</div>
                  <div style="font-size:22px;font-weight:800;font-family:var(--mono);color:var(--text);margin:4px 0">${fmt(estimatedTotalGas)}</div>
                  <div style="display:flex;justify-content:center;gap:12px;margin-top:6px">
                    <div><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:var(--accent);margin-right:4px"></span><span style="font-size:11px;color:var(--text2)">HVAC ${pct(hvacGasPct)}</span></div>
                    <div><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:var(--teal);margin-right:4px"></span><span style="font-size:11px;color:var(--text2)">Other ${pct(100 - hvacGasPct)}</span></div>
                  </div>
                  <div class="hvl-basis" data-basis="hvacGas" style="font-size:11px;color:var(--text3);margin-top:6px">${_escHtml(hvlBasisLabel(est.basis.hvacGas))}</div>
                </div>
              </div>
              ${_hvlDemandHtml(resolved)}
              <!-- Monthly breakdown table -->
              ${isAnnual ? '<div style="font-size:12px;color:var(--text3)">Monthly breakdown is not shown: you entered annual totals only. Add monthly bills in Utility Data to see it.</div>' : `<div style="overflow-x:auto">
                <table class="dtbl" style="min-width:800px">
                  <thead>
                    <tr><th>Category</th>${months.map((m) => `<th style="text-align:center;width:58px">${m}</th>`).join('')}<th style="text-align:right">Annual</th></tr>
                  </thead>
                  <tbody>
                    <tr style="background:rgba(59,130,246,0.05)"><td style="font-weight:600">Cooling kWh</td>${monthlyCoolKwh.map((v) => `<td style="text-align:right;font-family:var(--mono);font-size:11px">${fmt(v)}</td>`).join('')}<td style="text-align:right;font-weight:700;font-family:var(--mono)">${fmt(monthlyCoolKwh.reduce((s, v) => s + v, 0))}</td></tr>
                    <tr style="background:rgba(244,63,94,0.05)"><td style="font-weight:600">Heating kWh</td>${monthlyHeatKwh.map((v) => `<td style="text-align:right;font-family:var(--mono);font-size:11px">${fmt(v)}</td>`).join('')}<td style="text-align:right;font-weight:700;font-family:var(--mono)">${fmt(monthlyHeatKwh.reduce((s, v) => s + v, 0))}</td></tr>
                    <tr><td style="font-weight:600;color:var(--teal)">Non-HVAC kWh</td>${monthlyNonHvacKwh.map((v) => `<td style="text-align:right;font-family:var(--mono);font-size:11px">${fmt(v)}</td>`).join('')}<td style="text-align:right;font-weight:700;font-family:var(--mono)">${fmt(monthlyNonHvacKwh.reduce((s, v) => s + v, 0))}</td></tr>
                    <tr style="border-top:2px solid var(--border2)"><td style="font-weight:800">Total kWh</td>${months.map((_, i) => `<td style="text-align:right;font-family:var(--mono);font-size:11px;font-weight:700">${fmt(monthlyCoolKwh[i] + monthlyHeatKwh[i] + monthlyNonHvacKwh[i])}</td>`).join('')}<td style="text-align:right;font-weight:800;font-family:var(--mono);color:var(--em)">${fmt(estimatedTotalKwh)}</td></tr>
                    <tr><td colspan="${months.length + 2}" style="height:8px;border:none"></td></tr>
                    <tr style="background:rgba(59,130,246,0.05)"><td style="font-weight:600">HVAC kW</td>${monthlyHvacKw.map((v) => `<td style="text-align:right;font-family:var(--mono);font-size:11px">${fmt(v)}</td>`).join('')}<td style="text-align:right;font-weight:700;font-family:var(--mono)">${fmt(monthlyHvacKw.reduce((s, v) => s + v, 0))}</td></tr>
                    <tr><td style="font-weight:600;color:var(--teal)">Non-HVAC kW</td>${monthlyNonHvacKw.map((v) => `<td style="text-align:right;font-family:var(--mono);font-size:11px">${fmt(v)}</td>`).join('')}<td style="text-align:right;font-weight:700;font-family:var(--mono)">${fmt(monthlyNonHvacKw.reduce((s, v) => s + v, 0))}</td></tr>
                    <tr style="border-top:2px solid var(--border2)"><td style="font-weight:800">Total kW</td>${monthlyTotalKw.map((v) => `<td style="text-align:right;font-family:var(--mono);font-size:11px;font-weight:700">${fmt(v)}</td>`).join('')}<td style="text-align:right;font-weight:800;font-family:var(--mono);color:var(--em)">${fmt(monthlyTotalKw.reduce((s, v) => s + v, 0))}</td></tr>
                    <tr><td colspan="${months.length + 2}" style="height:8px;border:none"></td></tr>
                    <tr style="background:rgba(244,63,94,0.05)"><td style="font-weight:600">HVAC Gas Therms</td>${monthlyHvacGas.map((v) => `<td style="text-align:right;font-family:var(--mono);font-size:11px">${fmt(v)}</td>`).join('')}<td style="text-align:right;font-weight:700;font-family:var(--mono)">${fmt(monthlyHvacGas.reduce((s, v) => s + v, 0))}</td></tr>
                    <tr><td style="font-weight:600;color:var(--teal)">Non-HVAC Gas Therms</td>${monthlyNonHvacGas.map((v) => `<td style="text-align:right;font-family:var(--mono);font-size:11px">${fmt(v)}</td>`).join('')}<td style="text-align:right;font-weight:700;font-family:var(--mono)">${fmt(monthlyNonHvacGas.reduce((s, v) => s + v, 0))}</td></tr>
                    <tr style="border-top:2px solid var(--border2)"><td style="font-weight:800">Total Gas Therms</td>${months.map((_, i) => `<td style="text-align:right;font-family:var(--mono);font-size:11px;font-weight:700">${fmt(monthlyHvacGas[i] + monthlyNonHvacGas[i])}</td>`).join('')}<td style="text-align:right;font-weight:800;font-family:var(--mono);color:var(--em)">${fmt(estimatedTotalGas)}</td></tr>
                  </tbody>
                </table>
              </div>`}
            </div>
          </div>
          <!-- CREATE SAVINGS MEASURE FROM HVAC LOAD DATA -->
          <div id="hvl-msr-${projId}"></div>`;

  _hvlRenderMsr(projId);
}

// -----------------------------------------------------------------------
// Create Savings Measure from HVAC Load (2026-09-22 rewrite) — replaces the old typed
// %-reduction boxes. Savings are now COMPUTED from the occupied setpoint/schedule change saved
// in the Baseline + BAS Savings Report Inputs (project.savingsData.basSetpoint[bldgId], options
// A/B/C) by calling the SAME engine that report uses (app/report-engine-woodland.js —
// wdComputeSetpointOptions / wdApplySetpointOptions / calcMeasureDollars). No second formula.
// If those inputs are missing, this shows exactly what's missing and a button to the Inputs
// dialog — it never invents a savings percentage.
// -----------------------------------------------------------------------
// The Baseline + BAS Savings Report's Inputs dialog (#wd-inputs-modal, app/report-engine-woodland.js)
// is a shared modal with no "closed" callback. Poll for its removal so the Create Savings
// Measure card picks up newly-saved setpoint/rate inputs as soon as the user closes it, instead
// of staying stuck on the stale "missing inputs" state until some unrelated re-render happens.
function _hvlOpenReportInputsAndRefresh(projId, bldgId) {
  if (typeof wdOpenReportInputs !== 'function') return;
  wdOpenReportInputs(projId, bldgId);
  const check = () => {
    if (!document.getElementById('wd-inputs-modal')) {
      _hvlRenderMsr(projId);
    } else {
      setTimeout(check, 400);
    }
  };
  setTimeout(check, 400);
}

function _hvlRenderMsr(projId) {
  const p = projects.find((x) => x.id === projId);
  const container = document.getElementById(`hvl-msr-${projId}`);
  if (!p || !container) return;
  const udBldgs = typeof getUDBldgs === 'function' ? getUDBldgs(projId) : p.buildings || [];
  const selBid =
    document.getElementById(`hvl-msr-bldg-${projId}`)?.value ||
    _hvlSelBldg[projId] ||
    (udBldgs[0] && udBldgs[0].id) ||
    '';
  const bldgOpts = udBldgs
    .map(
      (b) =>
        `<option value="${_escHtml(b.id)}"${b.id === selBid ? ' selected' : ''}>${_escHtml(b.name || 'Building')}</option>`,
    )
    .join('');
  const bldgSelectorHtml = `<div class="fg"><label class="fl">Building</label>
      <select class="fs" id="hvl-msr-bldg-${projId}" onchange="_hvlRenderMsr(${projId})">${bldgOpts || '<option value="">No buildings — add via Utility Data tab</option>'}</select>
    </div>`;

  if (!selBid) {
    container.innerHTML = `<div class="card"><div class="card-hdr"><span class="card-title">💡 Create Savings Measure from HVAC Load</span></div>
      <div style="padding:16px">${bldgSelectorHtml}<div style="font-size:12px;color:var(--text3);margin-top:10px">Add buildings via Utility Data.</div></div></div>`;
    return;
  }

  const b = getUDBldg(projId, selBid);
  const bName = _escHtml(b?.name || 'Building');
  const check =
    typeof wdCheckReportInputs === 'function' ? wdCheckReportInputs(projId, selBid) : { ok: false, missing: [] };

  if (!check.ok) {
    container.innerHTML = `<div class="card"><div class="card-hdr"><span class="card-title">💡 Create Savings Measure from HVAC Load</span></div>
      <div style="padding:16px">
        ${bldgSelectorHtml}
        <div style="background:var(--warn-dim);border:1px solid var(--warn);border-radius:8px;padding:12px 14px;font-size:12px;color:var(--warn);margin-top:12px">
          Savings for ${bName} need setpoint and rate inputs before a measure can be created.
          <ul style="margin:8px 0 0 18px;padding:0">
            ${check.missing.map((m) => `<li>${_escHtml(m.label)}</li>`).join('')}
          </ul>
        </div>
        <div style="margin-top:12px"><button class="btn btn-em btn-sm" onclick="_hvlOpenReportInputsAndRefresh(${projId},'${_escHtml(selBid)}')">Enter the missing inputs</button></div>
      </div>
    </div>`;
    return;
  }

  const cfg = _wdGetCfg(p, selBid);
  const res = wdComputeSetpointOptions(cfg, projId, b);
  // calcMeasureDollars with {cents:true} — the report's OWN $
  // rounding convention (round every month to the cent, then sum) so this preview always equals
  // the printed Baseline + BAS Savings Report, not the separate sum-then-round total the Energy
  // Savings matrix's m.totalDollar uses.
  const rows = res.options.map((o) => {
    const annualKwh = o.kwh.reduce((s, v) => s + v, 0);
    const annualKw = o.kw.reduce((s, v) => s + v, 0);
    const annualGas = o.gas.reduce((s, v) => s + v, 0);
    const dollar = calcMeasureDollars(o, cfg.rates, { cents: true }).total;
    return Object.assign({}, o, { annualKwh, annualKw, annualGas, dollar });
  });

  container.innerHTML = `<div class="card"><div class="card-hdr"><span class="card-title">💡 Create Savings Measure from HVAC Load</span></div>
    <div style="padding:16px">
      <div style="font-size:12px;color:var(--text2);margin-bottom:14px">Savings below are computed from the occupied setpoint change saved in the Baseline + BAS Savings Report Inputs for ${bName} — the same calculation that report uses.</div>
      ${bldgSelectorHtml}
      <div style="overflow-x:auto;margin-top:12px">
        <table class="dtbl">
          <thead><tr><th>Option</th><th>Occupied Heat / Cool</th><th style="text-align:right">kWh/Year</th><th style="text-align:right">kW</th><th style="text-align:right">Therms/Year</th><th style="text-align:right">$/Year</th></tr></thead>
          <tbody>
            ${rows
              .map(
                (r) => `<tr>
              <td style="font-weight:700">Option ${_escHtml(r.letter)}</td>
              <td>${_escHtml(r.heatSP)}°F / ${_escHtml(r.coolSP)}°F</td>
              <td style="text-align:right;font-family:var(--mono)">${Math.round(r.annualKwh).toLocaleString()}</td>
              <td style="text-align:right;font-family:var(--mono)">${r.annualKw.toFixed(1)}</td>
              <td style="text-align:right;font-family:var(--mono)">${Math.round(r.annualGas).toLocaleString()}</td>
              <td style="text-align:right;font-family:var(--mono);color:var(--em);font-weight:700">${_hvlCents(r.dollar)}</td>
            </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>
      <div style="margin-top:14px;display:flex;gap:8px;justify-content:flex-end">
        <button class="btn btn-em" onclick="_hvlCreateMsrFromOptions(${projId},'${_escHtml(selBid)}')">+ Create Savings Measures (A/B/C)</button>
      </div>
    </div>
  </div>`;
}
function _hvlCents(n) {
  const v = parseFloat(n) || 0;
  return (
    (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  );
}

function _hvlCreateMsrFromOptions(projId, bldgId) {
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  const cfg = _wdGetCfg(p, bldgId);
  if (!cfg) {
    showToast('Open Report Inputs first');
    return;
  }
  // Single engine (2026-09-22): wdApplySetpointOptions is the SAME function the Baseline + BAS
  // Savings Report's own "Save & Compute" button calls — it upserts the A/B/C measures keyed by
  // option letter, so results here always match that report exactly.
  wdApplySetpointOptions(projId, bldgId, cfg);
  showToast('Savings measures (Options A/B/C) added from Report Inputs');
  _svRecalcFrom(projId);
  const btn = document.querySelector('.pdt[data-tab="savings"]');
  if (btn) sPTab('savings', btn);
}

// Save writes the estimate on the SELECTED building only: b.hvacLoad = { savedAt, est, inputs }. Another
// building's saved estimate is never touched, whatever order the buildings are calculated in.
function hvacLoadSave(projId) {
  const bldgId = _hvlSelBldg[projId];
  const b = bldgId ? getUDBldg(projId, bldgId) : null;
  if (!b) return;
  const method = _hvlMethod[_hvlKey(projId, bldgId)] || 'thumb';
  if (method === 'reverse') {
    _saveRevData(projId, bldgId);
    _hvlDirty[projId] = false;
    showToast('Reverse analysis saved ✓');
    return;
  }
  hvacLoadCalc(projId);
  const est = _hvlLive[_hvlKey(projId, bldgId)];
  if (!est) return;
  const prev = (b.hvacLoad && b.hvacLoad.inputs) || {};
  b.hvacLoad = {
    savedAt: Date.now(),
    est,
    inputs: Object.assign({}, prev, { [method]: _hvlCaptureInputs(projId, method) }),
  };
  saveUtilityData(projId);
  _hvlDirty[projId] = false;
  _hvlUpdateSaveUI(projId);
  _hvlRenderRollup(projId);
  showToast('HVAC load estimate saved ✓');
}

// _hvlKeepTypedPercents - a saved Rules of Thumb percentage (kwhPct, kwPct, gasPct) that differs from the value the
// tab shows by default now was typed by a person, so it is marked as an override (<field>Override) and kept.
// Inputs saved before the override flags existed carry no flag, and without one the value is dropped on the next
// Save. Only a field that has a saved value and no flag is looked at (so it never changes a flag that exists).
// Returns the names of the fields it marked.
function _hvlKeepTypedPercents(projId, bldgId, thumbInputs) {
  const kept = [];
  if (!thumbInputs) return kept;
  const d = _hvlThumbDefaults(projId, bldgId);
  ['kwhPct', 'kwPct', 'gasPct'].forEach((f) => {
    if (thumbInputs[f] == null || thumbInputs[f] === '' || thumbInputs[f + 'Override'] !== undefined) return;
    const typed = Math.abs((parseFloat(thumbInputs[f]) || 0) - d[f]) > 1e-9;
    thumbInputs[f + 'Override'] = typed;
    if (typed) kept.push(f);
  });
  return kept;
}

// One-time data move (2026-10-13): the HVAC Load Estimate used to live on the PROJECT (p.hvacLoadEst,
// p.hvacLoadSavedAt, p.hvacLoadInputs[bldgId]), so the last building calculated overwrote the others. It now
// lives on each building (b.hvacLoad). The old project estimate never recorded which building it was for, so for
// every building of the project that has utility data the estimate is calculated again from the resolver
// (computeHvacLoadEstimate) with that building's own saved inputs when it has some, else the Rules of Thumb
// starting values (_hvlThumbDefaults). Saved inputs move onto the building. The old project fields are removed.
// No reader of the old fields remains. Self-deactivating, no flag: it only acts on a project that still has an
// old field, and removes them, so a second run (or a project with no old data) does nothing.
// It also marks typed percentages (_hvlKeepTypedPercents) of buildings an earlier version already moved, which hold them
// without the override flag; a building with no unflagged value is not touched. Returns the report rows.
function migrateHvacLoadToBuildings() {
  const ps = sget('en_projects', []) || [];
  const report = [];
  let projectsChanged = false;
  let bldgsChanged = false;
  ps.forEach((p) => {
    getUDBldgs(p.id).forEach((b) => {
      const kept = _hvlKeepTypedPercents(p.id, b.id, b.hvacLoad && b.hvacLoad.inputs && b.hvacLoad.inputs.thumb);
      if (kept.length) {
        bldgsChanged = true;
        report.push({ project: p.name, building: b.name, result: 'typed percentage kept: ' + kept.join(', ') });
      }
    });
    if (!p.hvacLoadEst && p.hvacLoadSavedAt === undefined && !p.hvacLoadInputs) return;
    const oldEst = p.hvacLoadEst;
    const oldInputs = p.hvacLoadInputs || {};
    const oldSavedAt = p.hvacLoadSavedAt || null;
    getUDBldgs(p.id).forEach((b) => {
      const inputsByMethod = oldInputs[b.id] || {};
      const keptTyped = _hvlKeepTypedPercents(p.id, b.id, inputsByMethod.thumb);
      if (keptTyped.length) report.push({ project: p.name, building: b.name, result: 'typed percentage kept: ' + keptTyped.join(', ') });
      if (b.hvacLoad && b.hvacLoad.est) {
        report.push({ project: p.name, building: b.name, result: 'kept (building already has an estimate)' });
        return;
      }
      const resolved = resolveHvacLoadData(p.id, b);
      if (oldEst && resolved.source !== 'none') {
        const wanted = inputsByMethod[oldEst.method] ? oldEst.method : 'thumb';
        const method = wanted === 'thumb' || inputsByMethod[wanted] ? wanted : 'thumb';
        const inputs = inputsByMethod[method] || (method === 'thumb' ? _hvlThumbDefaults(p.id, b.id) : {});
        const est = computeHvacLoadEstimate(method, resolved, inputs, parseInt(b.sqft) || 0);
        b.hvacLoad = { savedAt: oldSavedAt, est, inputs: inputsByMethod };
        bldgsChanged = true;
        report.push({
          project: p.name,
          building: b.name,
          result: 'recalculated (' + method + ', ' + resolved.source + ')',
          totalKwh: Math.round(est.totalKwh),
          hvacKwh: Math.round(est.hvacKwh),
          totalGas: Math.round(est.totalGas),
          hvacGasT: Math.round(est.hvacGasT),
        });
      } else if (Object.keys(inputsByMethod).length) {
        b.hvacLoad = { savedAt: oldSavedAt, est: null, inputs: inputsByMethod };
        bldgsChanged = true;
        report.push({ project: p.name, building: b.name, result: 'inputs moved, no utility data to calculate' });
      } else {
        report.push({ project: p.name, building: b.name, result: 'no utility data, nothing to calculate' });
      }
    });
    delete p.hvacLoadEst;
    delete p.hvacLoadSavedAt;
    delete p.hvacLoadInputs;
    projectsChanged = true;
  });
  if (bldgsChanged) saveUtilityData(SAVE_ALL_PROJECTS);
  if (projectsChanged) sset('en_projects', ps);
  if (report.length) console.info('[HVAC load move] ' + report.length + ' building(s)', report);
  return report;
}

/* ══════════════════════════════════════════════════════
         HVAC LOAD ESTIMATION — EXPORT (Excel / Word / PDF)
         Content order: summary (building, method, option, annual kWh/kW/Therms/$ saved) →
         each input with its source → monthly per-component breakdown → reconciliation to the
         billed baseline. Client wording only — no abbreviations, no internal/uncertainty text.
      ══════════════════════════════════════════════════════ */
const _HVL_MONTHS_FULL = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const _HVL_FIELD_LABELS = {
  kwhPct: 'Heating and Cooling Share of Total Electricity',
  coolKwhPct: 'Cooling Share of Heating and Cooling Electricity',
  heatKwhPct: 'Electric Heating Share of Heating and Cooling Electricity',
  kwPct: 'Heating and Cooling Share of Electric Demand',
  gasPct: 'Space Heating Share of Total Natural Gas',
  type: 'Building Type',
  climate: 'Climate Zone',
  coolTons: 'Total Cooling Capacity (Tons)',
  coolKwTon: 'Cooling Efficiency (kW per Ton)',
  coolEFLH: 'Estimated Full-Load Cooling Hours per Year',
  heatMBH: 'Total Heating Capacity (thousand Btu per hour)',
  heatEff: 'Heating Efficiency',
  heatEFLH: 'Estimated Full-Load Heating Hours per Year',
  heatFuel: 'Heating Fuel Type',
  lightW: 'Lighting Power (Watts per square foot)',
  lightHrs: 'Lighting Operating Hours per Year',
  plugW: 'Plug Load Power (Watts per square foot)',
  plugHrs: 'Plug Load Operating Hours per Year',
  otherKwh: 'Other Base Electricity (kWh per Year)',
  otherGas: 'Other Natural Gas Use (Therms per Year)',
};
const _HVL_METHOD_LABEL = {
  thumb: 'Rules of Thumb',
  benchmark: 'Building Benchmark',
  nameplate: 'Nameplate Data',
  reverse: 'Reverse Utility Analysis',
};

// _hvlBuildExportData — assembles everything an export needs from the CURRENT saved/live
// calculation and inputs. Every number here is read from the on-screen estimate of the selected building
// (_hvlLive), the input fields themselves, or resolveHvacLoadData (the single-source billed baseline) —
// nothing invented.
function _hvlBuildExportData(projId) {
  const p = projects.find((x) => x.id === projId);
  const bldgId = _hvlSelBldg[projId];
  const est = bldgId ? _hvlLive[_hvlKey(projId, bldgId)] : null;
  if (!p || !est) return null;
  const b = getUDBldg(projId, bldgId);
  const methodLabel = _HVL_METHOD_LABEL[est.method] || est.method;

  // Inputs with source
  const prefix = _hvlPrefix(est.method);
  const stored = hvacLoadStoredFor(projId, bldgId);
  const savedInputs = (stored && stored.inputs && stored.inputs[est.method]) || {};
  const inputs = _hvlFieldsFor(est.method).map((f) => {
    const el = document.getElementById(`${prefix}${f}-${projId}`);
    const val = el ? el.value : (savedInputs[f] ?? '');
    return { label: _HVL_FIELD_LABELS[f] || f, value: val, source: 'HVAC Load Estimation — ' + methodLabel + ' tab' };
  });

  // Setpoint savings options (A/B/C), if Report Inputs are complete for this building
  let options = [],
    optionsMissing = [];
  if (bldgId && typeof wdCheckReportInputs === 'function') {
    const check = wdCheckReportInputs(projId, bldgId);
    if (check.ok) {
      const cfg = _wdGetCfg(p, bldgId);
      const res = wdComputeSetpointOptions(cfg, projId, b);
      options = res.options.map((o) => {
        return {
          letter: o.letter,
          heatSP: o.heatSP,
          coolSP: o.coolSP,
          annualKwh: o.kwh.reduce((s, v) => s + v, 0),
          annualKw: o.kw.reduce((s, v) => s + v, 0),
          annualGas: o.gas.reduce((s, v) => s + v, 0),
          dollar: calcMeasureDollars(o, cfg.rates, { cents: true }).total,
        };
      });
    } else {
      optionsMissing = check.missing || [];
    }
  }

  // Reconciliation to the billed baseline (single source: resolveHvacLoadData). Only when the estimate
  // came from baseline bills; the annual-totals path has nothing to reconcile.
  const resolved = b ? resolveHvacLoadData(projId, b) : null;
  const billed =
    resolved && resolved.source === 'bills' ? { kwh: resolved.kwh, kw: resolved.kw, gas: resolved.therms } : null;

  return {
    projectName: p.name || 'Project',
    buildingName: (b && b.name) || 'All Buildings',
    method: methodLabel,
    generatedAt: new Date(),
    savedAt: stored && stored.savedAt ? new Date(stored.savedAt) : null,
    est,
    inputs,
    options,
    optionsMissing,
    billed,
    sourceLabel: est.dataSourceLabel || '',
    basisLabel: {
      kwh: hvlBasisLabel(est.basis.hvacKwh),
      kw: hvlBasisLabel(est.basis.hvacKw),
      gas: hvlBasisLabel(est.basis.hvacGas),
    },
  };
}

function _hvlExportGuard(projId) {
  const data = _hvlBuildExportData(projId);
  if (!data) {
    showToast('Nothing to export yet — enter inputs so the outputs calculate, then try again');
    return null;
  }
  return data;
}

/* ── Excel export (SheetJS — the xlsx library already used for import elsewhere) ── */
async function hvacLoadExportXlsx(projId) {
  const data = _hvlExportGuard(projId);
  if (!data) return;
  try {
    await chLoadLib('xlsx'); // Matt 2026-11-19 d184cc83: load on first use
  } catch (e) {
    showToast('Excel export is unavailable — the xlsx library did not load', 'error');
    return;
  }
  const est = data.est;
  const wb = XLSX.utils.book_new();

  const summaryRows = [
    ['HVAC Load Estimation'],
    ['Building', data.buildingName],
    ['Method', data.method],
    ['Where the numbers come from', data.sourceLabel],
    ['How heating and cooling electricity was found', data.basisLabel.kwh],
    ['How heating and cooling demand was found', data.basisLabel.kw],
    ['How heating gas was found', data.basisLabel.gas],
    ['Generated', data.generatedAt.toLocaleString()],
    ['Last Saved', data.savedAt ? data.savedAt.toLocaleString() : 'Not saved yet'],
    [],
    ['Annual Totals', 'Heating and Cooling', 'Other', 'Total'],
    ['Electricity (kWh)', Math.round(est.hvacKwh), Math.round(est.nonHvacKwh), Math.round(est.totalKwh)],
    [
      'Electric Demand (kW)',
      Math.round(est.hvacKw * 10) / 10,
      Math.round(est.nonHvacKw * 10) / 10,
      Math.round(est.totalKw * 10) / 10,
    ],
    ['Natural Gas (Therms)', Math.round(est.hvacGasT), Math.round(est.nonHvacGas), Math.round(est.totalGas)],
  ];
  if (data.options.length) {
    summaryRows.push(
      [],
      [
        'Setpoint Savings Option',
        'Occupied Heating (°F)',
        'Occupied Cooling (°F)',
        'Electricity Saved (kWh/yr)',
        'Electric Demand Saved (kW)',
        'Natural Gas Saved (Therms/yr)',
        'Cost Saved ($/yr)',
      ],
    );
    data.options.forEach((o) => {
      summaryRows.push([
        'Option ' + o.letter,
        o.heatSP,
        o.coolSP,
        Math.round(o.annualKwh),
        Math.round(o.annualKw * 10) / 10,
        Math.round(o.annualGas),
        Math.round(o.dollar * 100) / 100,
      ]);
    });
  } else if (data.optionsMissing.length) {
    summaryRows.push([], ['Setpoint savings inputs needed before options can be shown:']);
    data.optionsMissing.forEach((m) => summaryRows.push([m.label]));
  }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summaryRows), 'Summary');

  const inputRows = [['Input', 'Value', 'Source']];
  data.inputs.forEach((i) => inputRows.push([i.label, i.value, i.source]));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(inputRows), 'Inputs');

  const monthlyRows = [['Category', ..._HVL_MONTHS_FULL, 'Annual']];
  const addRow = (label, arr) =>
    monthlyRows.push([
      label,
      ...arr.map((v) => Math.round(v * 10) / 10),
      Math.round(arr.reduce((s, v) => s + v, 0) * 10) / 10,
    ]);
  if (est.monthly) {
    addRow('Cooling Electricity (kWh)', est.monthlyCoolKwh);
    addRow('Heating Electricity (kWh)', est.monthlyHeatKwh);
    addRow('Other Electricity (kWh)', est.monthlyNonHvacKwh);
    addRow('Heating and Cooling Electric Demand (kW)', est.monthlyHvacKw);
    addRow('Other Electric Demand (kW)', est.monthlyNonHvacKw);
    addRow('Total Electric Demand (kW)', est.monthlyTotalKw);
    addRow('Heating and Cooling Natural Gas (Therms)', est.monthlyHvacGas);
    addRow('Other Natural Gas (Therms)', est.monthlyNonHvacGas);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(monthlyRows), 'Monthly Breakdown');
  }

  const reconRows = !data.billed ? [] : [
    ['Reconciliation to Billed Baseline', 'Estimate', 'Billed Baseline', 'Difference'],
    [
      'Electricity (kWh)',
      Math.round(est.totalKwh),
      Math.round(data.billed.kwh),
      Math.round(est.totalKwh - data.billed.kwh),
    ],
    [
      'Electric Demand (kW)',
      Math.round(est.totalKw * 10) / 10,
      Math.round(data.billed.kw * 10) / 10,
      Math.round((est.totalKw - data.billed.kw) * 10) / 10,
    ],
    [
      'Natural Gas (Therms)',
      Math.round(est.totalGas),
      Math.round(data.billed.gas),
      Math.round(est.totalGas - data.billed.gas),
    ],
  ];
  if (data.billed) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(reconRows), 'Reconciliation');

  const fname = 'HVAC Load Estimation - ' + data.buildingName.replace(/[\\/:*?"<>|]/g, '') + '.xlsx';
  XLSX.writeFile(wb, fname);
  showToast('Exported to Excel ✓');
}

/* ── Shared HTML content used by both the Word and PDF exports ── */
function _hvlExportBodyHtml(data) {
  const est = data.est;
  const fmt = (n) => Math.round(n).toLocaleString();
  const fmt1 = (n) => (Math.round(n * 10) / 10).toLocaleString();
  const money = (n) =>
    '$' + (Math.round(n * 100) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  let h = '';
  h += `<h1>HVAC Load Estimation</h1>`;
  h += `<table class="hvl-x-meta"><tr><td>Building</td><td>${_escHtml(data.buildingName)}</td></tr>`;
  h += `<tr><td>Method</td><td>${_escHtml(data.method)}</td></tr>`;
  h += `<tr><td>Where the numbers come from</td><td>${_escHtml(data.sourceLabel)}</td></tr>`;
  h += `<tr><td>How heating and cooling electricity was found</td><td>${_escHtml(data.basisLabel.kwh)}</td></tr>`;
  h += `<tr><td>How heating and cooling demand was found</td><td>${_escHtml(data.basisLabel.kw)}</td></tr>`;
  h += `<tr><td>How heating gas was found</td><td>${_escHtml(data.basisLabel.gas)}</td></tr>`;
  h += `<tr><td>Generated</td><td>${_escHtml(data.generatedAt.toLocaleString())}</td></tr>`;
  h += `<tr><td>Last Saved</td><td>${_escHtml(data.savedAt ? data.savedAt.toLocaleString() : 'Not saved yet')}</td></tr></table>`;

  h += `<h2>Summary</h2>`;
  h += `<table class="hvl-x-tbl"><tr><th>Annual Total</th><th>Heating and Cooling</th><th>Other</th><th>Total</th></tr>`;
  h += `<tr><td>Electricity (kWh)</td><td>${fmt(est.hvacKwh)}</td><td>${fmt(est.nonHvacKwh)}</td><td>${fmt(est.totalKwh)}</td></tr>`;
  h += `<tr><td>Electric Demand (kW)</td><td>${fmt1(est.hvacKw)}</td><td>${fmt1(est.nonHvacKw)}</td><td>${fmt1(est.totalKw)}</td></tr>`;
  h += `<tr><td>Natural Gas (Therms)</td><td>${fmt(est.hvacGasT)}</td><td>${fmt(est.nonHvacGas)}</td><td>${fmt(est.totalGas)}</td></tr></table>`;

  if (data.options.length) {
    h += `<h2>Setpoint Savings Options</h2>`;
    h += `<table class="hvl-x-tbl"><tr><th>Option</th><th>Occupied Heating</th><th>Occupied Cooling</th><th>Electricity Saved</th><th>Electric Demand Saved</th><th>Natural Gas Saved</th><th>Cost Saved</th></tr>`;
    data.options.forEach((o) => {
      h += `<tr><td>Option ${_escHtml(o.letter)}</td><td>${_escHtml(o.heatSP)}°F</td><td>${_escHtml(o.coolSP)}°F</td><td>${fmt(o.annualKwh)} kWh/yr</td><td>${fmt1(o.annualKw)} kW</td><td>${fmt(o.annualGas)} Therms/yr</td><td>${money(o.dollar)}/yr</td></tr>`;
    });
    h += `</table>`;
  } else if (data.optionsMissing.length) {
    h += `<h2>Setpoint Savings Options</h2><p>The following inputs are needed before savings options can be shown:</p><ul>`;
    data.optionsMissing.forEach((m) => (h += `<li>${_escHtml(m.label)}</li>`));
    h += `</ul>`;
  }

  h += `<h2>Inputs</h2><table class="hvl-x-tbl"><tr><th>Input</th><th>Value</th><th>Source</th></tr>`;
  data.inputs.forEach(
    (i) => (h += `<tr><td>${_escHtml(i.label)}</td><td>${_escHtml(i.value)}</td><td>${_escHtml(i.source)}</td></tr>`),
  );
  h += `</table>`;

  if (est.monthly) {
    // All text is at least 10 pt (Matt 2026-12-18, never shrunk to fit): 14 columns do not fit one row, so the months are two tables, January to June and July to December with the annual total.
    const monthlyRows = [
      ['Cooling Electricity (kWh)', est.monthlyCoolKwh],
      ['Heating Electricity (kWh)', est.monthlyHeatKwh],
      ['Other Electricity (kWh)', est.monthlyNonHvacKwh],
      ['Heating and Cooling Electric Demand (kW)', est.monthlyHvacKw],
      ['Other Electric Demand (kW)', est.monthlyNonHvacKw],
      ['Total Electric Demand (kW)', est.monthlyTotalKw],
      ['Heating and Cooling Natural Gas (Therms)', est.monthlyHvacGas],
      ['Other Natural Gas (Therms)', est.monthlyNonHvacGas],
    ];
    h += `<h2>Monthly Breakdown</h2>`;
    [0, 6].forEach((from) => {
      h += `<table class="hvl-x-tbl hvl-x-monthly"><tr><th>Category</th>${_HVL_MONTHS_FULL.slice(from, from + 6).map((m) => `<th>${m.slice(0, 3)}</th>`).join('')}${from ? '<th>Annual</th>' : ''}</tr>`;
      monthlyRows.forEach(([label, arr]) => {
        h += `<tr><td>${_escHtml(label)}</td>${arr.slice(from, from + 6).map((v) => `<td>${fmt1(v)}</td>`).join('')}${from ? `<td><strong>${fmt1(arr.reduce((s, v) => s + v, 0))}</strong></td>` : ''}</tr>`;
      });
      h += `</table>`;
    });
  }

  if (data.billed) {
      h += `<h2>Reconciliation to Billed Baseline</h2><table class="hvl-x-tbl"><tr><th></th><th>Estimate</th><th>Billed Baseline</th><th>Difference</th></tr>`;
      h += `<tr><td>Electricity (kWh)</td><td>${fmt(est.totalKwh)}</td><td>${fmt(data.billed.kwh)}</td><td>${fmt(est.totalKwh - data.billed.kwh)}</td></tr>`;
      h += `<tr><td>Electric Demand (kW)</td><td>${fmt1(est.totalKw)}</td><td>${fmt1(data.billed.kw)}</td><td>${fmt1(est.totalKw - data.billed.kw)}</td></tr>`;
      h += `<tr><td>Natural Gas (Therms)</td><td>${fmt(est.totalGas)}</td><td>${fmt(data.billed.gas)}</td><td>${fmt(est.totalGas - data.billed.gas)}</td></tr>`;
      h += `</table>`;
  }
  return h;
}
const _HVL_EXPORT_CSS = `
  body{font-family:Arial, sans-serif; color:#000000; margin:0; padding:24px;}
  h1{font-size:24px;margin:0 0 12px 0;}
  h2{font-size:17.34px;margin:20px 0 8px 0;}
  p,ul,li{font-size:13.34px;}
  table.hvl-x-meta td{padding:2px 8px 2px 0;font-size:13.34px;}
  table.hvl-x-meta td:first-child{font-weight:700;color:#000000;}
  table.hvl-x-tbl{border-collapse:collapse;width:100%;font-size:13.34px;margin-bottom:8px;}
  table.hvl-x-tbl th, table.hvl-x-tbl td{border:1px solid #999;padding:4px 6px;text-align:right;}
  table.hvl-x-tbl th:first-child, table.hvl-x-tbl td:first-child{text-align:left;}
  table.hvl-x-tbl th{background:#eee;}
  table.hvl-x-monthly th, table.hvl-x-monthly td{font-size:13.34px;padding:3px 4px;}
`;

/* ── Word export (.docx, the shared docx path: _docxTranslatePages + _docxAssemble in app/docx-writer.js) ── */
async function hvacLoadExportWord(projId) {
  const data = _hvlExportGuard(projId);
  if (!data) return;
  if (typeof _docxTranslatePages !== 'function' || typeof _docxAssemble !== 'function') {
    showToast('Word export is unavailable: docx-writer.js did not load', 'error');
    return;
  }
  const holder = document.createElement('div');
  holder.style.cssText = 'position:fixed;left:-10000px;top:0;width:816px;background:#fff;';
  holder.innerHTML = `<div class="rpt-page">${_hvlExportBodyHtml(data)}</div>`;
  document.body.appendChild(holder);
  try {
    showToast('Generating Word document...');
    const translated = _docxTranslatePages([holder.firstChild]);
    await _docxAssemble(translated.xml, {
      filename: hvacFileName(data.buildingName, '.docx'),
      images: translated.images,
      numIds: translated.numIds,
    });
    showToast('Exported to Word ✓');
  } catch (err) {
    console.error('HVAC Load Est Word export failed:', err);
    showToast('Word export failed: ' + (err && err.message ? err.message : err), 'error');
  } finally {
    document.body.removeChild(holder);
  }
}

/* ── PDF export (print-to-PDF, 8.5x11 — html2canvas + jsPDF, already loaded site-wide) ── */
async function hvacLoadExportPdf(projId) {
  const data = _hvlExportGuard(projId);
  if (!data) return;
  try {
    await chLoadLibs(['html2canvas', 'jspdf']); // Matt 2026-11-19 d184cc83: load on first use
  } catch (e) {
    showToast('PDF export is unavailable — the PDF library did not load', 'error');
    return;
  }
  const bodyHtml = _hvlExportBodyHtml(data);
  const holder = document.createElement('div');
  holder.style.cssText = 'position:fixed;left:-10000px;top:0;width:816px;background:#fff;';
  holder.innerHTML = `<style>${_HVL_EXPORT_CSS}</style><div style="width:816px">${bodyHtml}</div>`;
  document.body.appendChild(holder);
  showToast('Generating PDF...');
  html2canvas(holder, { scale: 2, backgroundColor: '#ffffff' })
    .then((canvas) => {
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({ unit: 'in', format: 'letter', orientation: 'portrait' });
      const pageW = 8.5,
        pageH = 11;
      const imgW = pageW;
      const imgH = (canvas.height * imgW) / canvas.width;
      let heightLeft = imgH;
      let position = 0;
      const imgData = canvas.toDataURL('image/png');
      doc.addImage(imgData, 'PNG', 0, position, imgW, imgH);
      heightLeft -= pageH;
      while (heightLeft > 0) {
        position = heightLeft - imgH;
        doc.addPage();
        doc.addImage(imgData, 'PNG', 0, position, imgW, imgH);
        heightLeft -= pageH;
      }
      doc.save(hvacFileName(data.buildingName, '.pdf'));
      showToast('Exported to PDF ✓');
    })
    .catch((err) => {
      console.error('HVAC Load Est PDF export failed:', err);
      showToast('PDF export failed: ' + (err.message || 'Unknown error'), 'error');
    })
    .finally(() => {
      document.body.removeChild(holder);
    });
}

/* ══════════════════════════════════════════════════════
         CALC TEMPLATES MODAL
         Unified catalog: ECM_TEMPLATES (ecm-calculators.js) is the single
         source of truth — 15 ECM calcs + solar + bas metadata entries.
      ══════════════════════════════════════════════════════ */

let _calcTemplateContext = null; // {projId, returnTo:'sv'|'ptab', targetMeasureId:null, bldgId:null}

/* Open calc templates targeted at a specific measure row */
function openCalcForMeasure(projId, msrId, returnTo) {
  openCalcTemplates(projId, returnTo || 'sv', msrId);
}

function openCalcTemplates(projId, returnTo, targetMeasureId) {
  // Resolve the target measure's building once, so both the ECM "Add as Measure"
  // flow and the BAS auto-populate can target the correct building instead of
  // silently defaulting to the first building in the project.
  let bldgId = null;
  if (targetMeasureId) {
    const sd = getProjSavingsData(projId);
    const m = sd.measures.find((x) => x.id === targetMeasureId);
    bldgId = m?.bldgId || null;
  }
  _calcTemplateContext = { projId, returnTo: returnTo || 'sv', targetMeasureId: targetMeasureId || null, bldgId };
  const wrap =
    _calcTemplateContext.returnTo === 'ptab'
      ? document.getElementById('ptab-savings')
      : document.getElementById('svDetailWrap');
  if (!wrap) return;
  const catalog = Object.values(ECM_TEMPLATES);
  wrap.innerHTML = `
          <div style="padding:20px;overflow-y:auto;flex:1">
            <div style="display:flex;align-items:center;gap:10px;margin-bottom:20px">
              <button class="btn btn-ghost btn-sm" onclick="closeCalcTemplate()">← Back to Savings</button>
              <h2 style="font-size:18px;font-weight:700;margin:0">📐 Energy Savings Calc Templates</h2>
            </div>
            <div style="font-size:13px;color:var(--text2);margin-bottom:20px">${
              _calcTemplateContext.targetMeasureId
                ? `<span style="display:inline-flex;align-items:center;gap:6px">Calc results will be applied to <strong style="color:var(--accent)">Measure #${(() => {
                    const sd = getProjSavingsData(projId);
                    const m = sd.measures.find((x) => x.id === _calcTemplateContext.targetMeasureId);
                    return m?.msrNum || '?';
                  })()}</strong> — <em>${(() => {
                    const sd = getProjSavingsData(projId);
                    const m = sd.measures.find((x) => x.id === _calcTemplateContext.targetMeasureId);
                    return m?.desc || '(no description)';
                  })()}</em></span>`
                : 'Select a calculator template to estimate energy savings. Results can be added as a new savings measure row.'
            }</div>
            <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px">
              ${catalog
                .map(
                  (t) => `
                <button class="card" style="background:var(--s1);padding:18px;border:1px solid var(--border);cursor:pointer;text-align:left;transition:all .15s" onclick="launchCalcTemplate('${t.id}',${projId})"
                  onmouseenter="this.style.borderColor='var(--accent)'"
                  onmouseleave="this.style.borderColor='var(--border)'">
                  <div style="font-size:28px;margin-bottom:8px">${t.icon}</div>
                  <div style="font-size:14px;font-weight:700;margin-bottom:5px;color:var(--text)">${t.name}</div>
                  <div style="font-size:12px;color:var(--text2);line-height:1.6">${t.description}</div>
                  <div style="font-size:10px;color:var(--em);margin-top:8px;font-weight:600">✓ Available</div>
                </button>`,
                )
                .join('')}
            </div>
          </div>`;
}

function closeCalcTemplate() {
  if (!_calcTemplateContext) return;
  const { projId, returnTo } = _calcTemplateContext;
  // Restore parent savings header buttons
  const hdrBtns = document.getElementById('svDetailHdrBtns');
  if (hdrBtns) hdrBtns.style.display = '';
  if (returnTo === 'ptab') {
    initSavingsTab(projId);
  } else {
    renderSvDetail();
  }
  _calcTemplateContext = null;
}

function launchCalcTemplate(templateId, projId) {
  if (templateId === 'solar') {
    openSolarCalc(projId);
  } else if (templateId === 'bas') {
    openBASCalc(projId);
  } else if (ECM_TEMPLATES[templateId]) {
    openEcmCalcInline(templateId, projId);
  } else {
    showToast(`${templateId.toUpperCase()} calculator not found`);
  }
}

/* Launch one of the 15 ECM_TEMPLATES calcs inline, in the same container
   openBASCalc/openSolarCalc use, so the unified catalog is one door for
   every calculator (full-page, not a modal). */
function openEcmCalcInline(templateId, projId) {
  if (!_calcTemplateContext) _calcTemplateContext = { projId, returnTo: 'sv' };
  const wrap =
    _calcTemplateContext.returnTo === 'ptab'
      ? document.getElementById('ptab-savings')
      : document.getElementById('svDetailWrap');
  if (!wrap) return;
  const hdrBtns = document.getElementById('svDetailHdrBtns');
  if (hdrBtns) hdrBtns.style.display = 'none';
  const bldgId = _calcTemplateContext.bldgId || null;
  const bldg = bldgId && typeof getUDBldg === 'function' ? getUDBldg(projId, bldgId) : null;

  wrap.innerHTML = `<div id="ecm-inline-wrap" style="display:flex;flex-direction:column;height:100%"></div>`;
  const container = document.getElementById('ecm-inline-wrap');

  renderEcmCalculator(
    templateId,
    container,
    null, // no saved values on first open
    function onBack() {
      openCalcTemplates(
        _calcTemplateContext.projId,
        _calcTemplateContext.returnTo,
        _calcTemplateContext.targetMeasureId,
      );
    },
    function onCalculate(tid, inputs, results) {
      // Results are rendered inline by renderEcmResults (Save to Project + Add as Measure buttons)
    },
    { projId, buildingId: bldgId, buildingName: bldg?.name || null, backLabel: '← Templates' },
  );
}

/* ══════════════════════════════════════════════════════
         SOLAR CALC — Full-page inline view
         PDR-Compliant: 8 Sections (A-H), live auto-calc
      ══════════════════════════════════════════════════════ */
function openSolarCalc(projId) {
  const p = projects.find((x) => x.id === projId);
  if (!_calcTemplateContext) _calcTemplateContext = { projId, returnTo: 'sv' };
  const wrap =
    _calcTemplateContext.returnTo === 'ptab'
      ? document.getElementById('ptab-savings')
      : document.getElementById('svDetailWrap');
  if (!wrap) return;
  // Hide parent savings buttons while solar calc is open
  const hdrBtns = document.getElementById('svDetailHdrBtns');
  if (hdrBtns) hdrBtns.style.display = 'none';
  const sv = p?.solarCalc || {};
  const arrays = p?.solarArrays || [];
  // Build building/meter options from project utility data
  const bldgs = typeof getUDBldgs === 'function' ? getUDBldgs(projId) : p.buildings || [];
  let bldgMeterOpts = '<option value="">All buildings / All electric meters</option>';
  bldgs.forEach((b) => {
    (b.meters || []).forEach((m) => {
      if (m.type !== 'electric' && m.commodity !== 'Electric') return;
      const label = (b.name || 'Building') + ' — ' + (m.name || m.commodity || 'Electric');
      const val = b.id + '|' + m.id;
      const sel = sv.selectedMeter === val ? 'selected' : '';
      bldgMeterOpts += `<option value="${val}" ${sel}>${label}</option>`;
    });
  });
  const blBills = _solarGetBaselineBills(p, sv.selectedMeter || '');
  const MO = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const DEFS = [8995, 9972, 12436, 13663, 17115, 17595, 17494, 16258, 14113, 12341, 9096, 7063];
  const DEFCF = [0.15, 0.17, 0.22, 0.27, 0.35, 0.4, 0.45, 0.42, 0.33, 0.25, 0.18, 0.2];
  const bl = sv.blOverrides || {};

  wrap.innerHTML = `
          <div style="padding:20px;overflow-y:auto;flex:1" id="sc-main-wrap">
            <div style="display:flex;align-items:center;gap:10px;margin-bottom:20px;flex-wrap:wrap">
              <button class="btn btn-ghost btn-sm" onclick="openCalcTemplates(${projId},'${_calcTemplateContext.returnTo}')">← Templates</button>
              <h2 style="font-size:18px;font-weight:700;margin:0">☀️ Solar Calc</h2>
              <div style="flex:1"></div>
              <button class="btn btn-ghost btn-sm" onclick="solarSaveInputs(${projId})">💾 Save</button>
            </div>

            <!-- SUMMARY KPIs — always visible, live-updating -->
            <div id="sc-summary" style="margin-bottom:16px"></div>

            <!-- ═══ A — BASELINE UTILITY DEMAND & CONSUMPTION ═══ -->
            <div class="card" style="margin-bottom:16px">
              <div class="card-hdr"><span class="card-title">A — Baseline Utility Demand &amp; Consumption</span>
                <select class="fs" id="sc-meterSelect" style="width:320px;font-size:11px" onchange="_scMeterChanged(${projId})">${bldgMeterOpts}</select>
              </div>
              <div style="padding:12px;overflow-x:auto">
                <div style="font-size:11px;color:var(--text2);margin-bottom:8px">Row-per-month bill data. ECA/EER/PTS/TDC columns are per-bill <b>rates</b>, not dollar amounts.</div>
                <table class="dtbl" style="min-width:1500px;font-size:10px;border-collapse:collapse" id="sc-baseline-tbl">
                  <thead><tr>
                    ${['Month', 'Start Date', 'End Date', 'Days', 'Bill Amt $'].map((h) => `<th style="text-align:center;padding:3px 4px;font-size:9px">${h}</th>`).join('')}
                    ${['kWh', 'Peak kW', 'Fac kW', 'Off-Peak kWh'].map((h) => `<th style="text-align:center;padding:3px 4px;font-size:9px;${h === 'kWh' ? 'border-left:2px solid var(--border)' : ''}">${h}</th>`).join('')}
                    ${['Start ECA', 'End ECA', 'Start EER', 'End EER', 'Start PTS', 'End PTS', 'Start TDC', 'End TDC'].map((h) => `<th style="text-align:center;padding:3px 4px;font-size:9px;${h === 'Start ECA' ? 'border-left:2px solid var(--border)' : ''}">${h}</th>`).join('')}
                  </tr></thead>
                  <tbody>
                    ${MO.map((m, i) => {
                      const is = 'width:64px;text-align:right;padding:3px 4px;font-size:10px';
                      const isd = 'width:90px;padding:3px 4px;font-size:10px';
                      const bg = i % 2 ? 'background:rgba(255,255,255,0.015)' : '';
                      // A saved number override, including 0, shows as saved; only a missing one falls back to the bill value.
                      // A date has no "0", so an empty saved date still shows the bill date.
                      const v = (key, fb) =>
                        key.includes('Date') ? bl[key]?.[i] || fb?.[i] || '' : (bl[key]?.[i] ?? (fb?.[i] || ''));
                      return `<tr style="${bg}">
                        <td style="font-weight:600;padding:3px 6px;font-size:11px">${m}</td>
                        <td><input class="fi sc-bl sc-bl-startDate" data-mi="${i}" type="date" style="${isd}" value="${v('startDate', blBills.startDate)}"></td>
                        <td><input class="fi sc-bl sc-bl-endDate" data-mi="${i}" type="date" style="${isd}" value="${v('endDate', blBills.endDate)}"></td>
                        <td class="sc-bl-days" data-mi="${i}" style="text-align:center;font-family:var(--mono);font-size:10px;color:var(--text2)">—</td>
                        <td><input class="fi sc-bl sc-bl-billAmt" data-mi="${i}" type="number" style="${is}" value="${v('billAmt', blBills.totalCost)}"></td>
                        <td style="border-left:2px solid var(--border)"><input class="fi sc-bl sc-bl-kwh" data-mi="${i}" type="number" style="${is}" value="${v('kwh', blBills.kwh)}"></td>
                        <td><input class="fi sc-bl sc-bl-kw" data-mi="${i}" type="number" style="${is}" value="${v('kw', blBills.billedKw)}"></td>
                        <td><input class="fi sc-bl sc-bl-fackw" data-mi="${i}" type="number" style="${is}" value="${v('fackw', blBills.facKw)}"></td>
                        <td><input class="fi sc-bl sc-bl-offpk" data-mi="${i}" type="number" style="${is}" value="${v('offpk', blBills.offPeakKwh)}"></td>
                        <td style="border-left:2px solid var(--border)"><input class="fi sc-bl sc-bl-ecaStart" data-mi="${i}" type="number" step="any" style="${is}" value="${v('ecaStart', [])}"></td>
                        <td><input class="fi sc-bl sc-bl-ecaEnd" data-mi="${i}" type="number" step="any" style="${is}" value="${v('ecaEnd', [])}"></td>
                        <td><input class="fi sc-bl sc-bl-eerStart" data-mi="${i}" type="number" step="any" style="${is}" value="${v('eerStart', [])}"></td>
                        <td><input class="fi sc-bl sc-bl-eerEnd" data-mi="${i}" type="number" step="any" style="${is}" value="${v('eerEnd', [])}"></td>
                        <td><input class="fi sc-bl sc-bl-ptsStart" data-mi="${i}" type="number" step="any" style="${is}" value="${v('ptsStart', [])}"></td>
                        <td><input class="fi sc-bl sc-bl-ptsEnd" data-mi="${i}" type="number" step="any" style="${is}" value="${v('ptsEnd', [])}"></td>
                        <td><input class="fi sc-bl sc-bl-tdcStart" data-mi="${i}" type="number" step="any" style="${is}" value="${v('tdcStart', [])}"></td>
                        <td><input class="fi sc-bl sc-bl-tdcEnd" data-mi="${i}" type="number" step="any" style="${is}" value="${v('tdcEnd', [])}"></td>
                      </tr>`;
                    }).join('')}
                    <tr style="background:rgba(59,130,246,0.06);font-weight:700;border-top:2px solid var(--border)">
                      <td style="font-weight:800;padding:4px 6px">TOTALS</td><td></td><td></td><td></td>
                      <td id="sc-bl-tot-billAmt" style="text-align:right;font-family:var(--mono);font-size:10px;padding:3px 4px">—</td>
                      <td id="sc-bl-tot-kwh" style="text-align:right;font-family:var(--mono);font-size:10px;padding:3px 4px;border-left:2px solid var(--border)">—</td>
                      <td id="sc-bl-tot-kw" style="text-align:right;font-family:var(--mono);font-size:10px;padding:3px 4px">—</td>
                      <td id="sc-bl-tot-fackw" style="text-align:right;font-family:var(--mono);font-size:10px;padding:3px 4px">—</td>
                      <td id="sc-bl-tot-offpk" style="text-align:right;font-family:var(--mono);font-size:10px;padding:3px 4px">—</td>
                      <td colspan="8"></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <!-- ═══ B — RATE CARD ═══ -->
            <div class="card" style="margin-bottom:16px">
              <div class="card-hdr"><span class="card-title">B — Rate Card</span>
                <select class="fs" id="sc-rateSchedule" style="width:280px;font-size:11px">
                  <option value="custom">Custom / Manual Entry</option>
                  <option value="2LGSF" ${(sv.rateScheduleName || '2LGSF') === '2LGSF' ? 'selected' : ''}>Evergy 2LGSF — Large General Service</option>
                  <option value="2LGSEW" ${sv.rateScheduleName === '2LGSEW' ? 'selected' : ''}>Evergy 2LGSEW — Large General Service Wind</option>
                  <option value="2MGAEW" ${sv.rateScheduleName === '2MGAEW' ? 'selected' : ''}>Evergy 2MGAEW — Medium General All-Electric Wind</option>
                  <option value="2SGSE" ${sv.rateScheduleName === '2SGSE' ? 'selected' : ''}>Evergy 2SGSE — Small General Service</option>
                </select>
              </div>
              <div style="padding:20px 24px;font-family:var(--mono);font-size:13px;line-height:2.2;white-space:pre;overflow-x:auto;color:var(--text)" id="sc-ratecard-body"></div>
            </div>

            <!-- ═══ C — SOLAR PRODUCTION ═══ -->
            <div class="card" style="margin-bottom:16px">
              <div class="card-hdr"><span class="card-title">C — Solar Production per Helioscope Analysis</span>
                <button class="btn btn-ghost btn-sm" onclick="solarAddArray(${projId})">+ Add Array</button>
              </div>
              <div style="padding:12px;overflow-x:auto" id="sc-arrays-wrap">
                ${
                  arrays.length === 0
                    ? `
                  <div style="font-size:12px;color:var(--text2);margin-bottom:8px">No arrays defined yet. Add an array or enter production manually below.</div>
                  <table class="dtbl" style="min-width:700px;font-size:10px" id="sc-prod-tbl">
                    <thead><tr><th></th>${MO.map((m) => '<th style="text-align:center">' + m + '</th>').join('')}<th style="font-weight:800;text-align:right">Annual</th></tr></thead>
                    <tbody><tr><td style="font-weight:600">kWh</td>
                      ${MO.map((m, i) => '<td><input class="fi sc-inp sc-prod" id="sc-prod-' + i + '" type="number" style="width:62px;text-align:right;padding:3px 5px;font-size:11px" value="' + (sv.production ? sv.production[i] : DEFS[i]) + '"></td>').join('')}
                      <td style="font-weight:800;font-family:var(--mono);text-align:right" id="sc-prod-total">—</td>
                    </tr></tbody>
                  </table>
                `
                    : ''
                }
                ${arrays
                  .map(
                    (arr, ai) => `
                  <div class="card" style="background:var(--s1);padding:12px;margin-bottom:10px;border:1px solid var(--border)" data-array-id="${arr.id}">
                    <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
                      <input class="fi sc-arr-name" data-ai="${ai}" value="${arr.name || 'Array ' + (ai + 1)}" style="flex:1;font-weight:700;font-size:13px">
                      <input class="fi sc-inp sc-arr-kw" data-ai="${ai}" type="number" value="${arr.kw || 0}" style="width:80px" placeholder="kW DC">
                      <span style="font-size:11px;color:var(--text2)">kW DC</span>
                      <input class="fi sc-inp sc-arr-simkw" data-ai="${ai}" type="number" value="${arr.simKw || ''}" style="width:80px" placeholder="kW run" title="The array size (kW) the production row below was simulated for. Production is scaled by array kW / this size.">
                      <span style="font-size:11px;color:var(--text2)">kW simulated</span>
                      <select class="fs sc-arr-src" data-ai="${ai}" style="width:110px;font-size:11px">
                        <option value="helioscope" ${arr.source === 'helioscope' ? 'selected' : ''}>Helioscope</option>
                        <option value="pvwatts" ${arr.source === 'pvwatts' ? 'selected' : ''}>PVWatts</option>
                        <option value="manual" ${arr.source === 'manual' ? 'selected' : ''}>Manual</option>
                      </select>
                      <button class="btn btn-ghost btn-sm" onclick="solarRemoveArray(${projId},${ai})" style="color:var(--red)">✕</button>
                    </div>
                    <table class="dtbl" style="min-width:860px;font-size:10px">
                      <thead><tr><th style="width:70px"></th>${MO.map((m) => '<th style="text-align:center;width:54px">' + m + '</th>').join('')}<th style="text-align:right;font-weight:800">Annual</th></tr></thead>
                      <tbody>
                        <tr><td style="font-size:9px;color:var(--text2);font-weight:600">kW %</td>
                          ${MO.map((m, mi) => '<td><input class="fi sc-inp sc-arr-capfactor" data-ai="' + ai + '" data-mi="' + mi + '" type="number" step="0.01" style="width:48px;text-align:right;padding:2px 3px;font-size:9px" value="' + (arr.capFactor ? arr.capFactor[mi] : DEFCF[mi]) + '"></td>').join('')}<td></td></tr>
                        <tr><td style="font-size:9px;color:var(--text2);font-weight:600">Array kW</td>
                          ${MO.map((m, mi) => '<td class="sc-arr-arraykw" data-ai="' + ai + '" data-mi="' + mi + '" style="text-align:right;font-family:var(--mono);font-size:9px;padding:2px 3px;color:var(--text2)">—</td>').join('')}<td></td></tr>
                        <tr><td style="font-weight:600">kWh</td>
                          ${MO.map((m, mi) => '<td><input class="fi sc-inp sc-arr-prod" data-ai="' + ai + '" data-mi="' + mi + '" type="number" style="width:54px;text-align:right;padding:3px 4px;font-size:10px" value="' + (arr.production ? arr.production[mi] : DEFS[mi]) + '"></td>').join('')}
                          <td style="text-align:right;font-weight:700;font-family:var(--mono)" class="sc-arr-total" data-ai="${ai}">—</td></tr>
                        <tr><td style="font-size:9px;color:var(--accent);font-weight:600">Scaled kW</td>
                          ${MO.map((m, mi) => '<td class="sc-arr-scaledkw" data-ai="' + ai + '" data-mi="' + mi + '" style="text-align:right;font-family:var(--mono);font-size:9px;padding:2px 3px;color:var(--accent)">—</td>').join('')}<td></td></tr>
                        <tr><td style="font-size:9px;color:var(--accent);font-weight:600">Scaled kWh</td>
                          ${MO.map((m, mi) => '<td class="sc-arr-scaledkwh" data-ai="' + ai + '" data-mi="' + mi + '" style="text-align:right;font-family:var(--mono);font-size:9px;padding:2px 3px;color:var(--accent)">—</td>').join('')}
                          <td class="sc-arr-scaledtotal" data-ai="${ai}" style="text-align:right;font-weight:700;font-family:var(--mono);font-size:9px;color:var(--accent)">—</td></tr>
                      </tbody>
                    </table>
                  </div>
                `,
                  )
                  .join('')}
              </div>
            </div>

            <!-- ═══ SYSTEM CONFIG ═══ -->
            <div class="card" style="margin-bottom:16px">
              <div class="card-hdr"><span class="card-title">System Configuration</span></div>
              <div style="padding:16px">
                <div class="f2"><div class="fg"><label class="fl">Total Array Size (kW DC)</label><input class="fi sc-inp" id="sc-arrayKw" type="number" value="${sv.arrayKw || arrays.reduce((a, ar) => a + (ar.kw || 0), 0) || 115}"></div>
                  <div class="fg"><label class="fl">Array Cost ($/Watt)</label><input class="fi sc-inp" id="sc-costPerWatt" type="number" value="${sv.costPerWatt ?? 2.5}"></div></div>
                <div class="f3"><div class="fg"><label class="fl">Tax Credit %</label><input class="fi sc-inp" id="sc-taxCredit" type="number" value="${sv.taxCredit ?? 30}"></div>
                  <div class="fg"><label class="fl">Interconnection (savings and cost used)</label><select class="fi sc-inp" id="sc-interconnect"><option value="nm" ${sv.interconnect !== 'btm' ? 'selected' : ''}>Net metering</option><option value="btm" ${sv.interconnect === 'btm' ? 'selected' : ''}>Behind the meter</option></select></div>
                  <div class="fg"><label class="fl">Net Metering Max kW</label><input class="fi sc-inp" id="sc-netMeterMax" type="number" value="${sv.netMeterMax ?? 150}"></div>
                  <div class="fg"><label class="fl">Savings % (pre-solar)</label><input class="fi sc-inp" id="sc-savingsPct" type="number" value="${sv.savingsPct || 0}" placeholder="0"><div class="fhint">BAS/other savings applied before solar (Section E)</div></div></div>
                <div class="f2"><div class="fg"><label class="fl">Billing kW Override</label><input class="fi sc-inp" id="sc-billingKw" type="number" value="${sv.billingKw || ''}" placeholder="Auto from baseline"></div>
                  <div class="fg"><label class="fl">Summer / Winter Change</label><div style="display:flex;gap:6px;align-items:center"><input class="fi sc-inp" id="sc-summerChange" type="text" value="${sv.summerChange || '5/31'}" style="width:65px;text-align:center"><span style="color:var(--text3)">/</span><input class="fi sc-inp" id="sc-winterChange" type="text" value="${sv.winterChange || '9/30'}" style="width:65px;text-align:center"></div></div></div>
                <div class="fg" style="max-width:200px"><label class="fl">Minimum billing demand (kW)</label><input class="fi sc-inp" id="sc-minDemandKw" type="number" value="${sv.minDemandKw ?? 25}"><div class="fhint">The lowest demand the utility bills each month (default 25 kW)</div></div>
                <div class="fg" style="max-width:200px"><label class="fl">ECA Min kWh Threshold</label><input class="fi sc-inp" id="sc-ecaThreshold" type="number" value="${sv.ecaThreshold || 18813.204}"></div>
              </div>
            </div>

            <!-- ═══ RESULTS D-H — always visible, live-updating ═══ -->
            <div id="sc-results"></div>

            <div style="margin-top:14px;display:flex;gap:8px;justify-content:flex-end">
              ${
                _calcTemplateContext?.targetMeasureId
                  ? `<button class="btn btn-em btn-sm" onclick="solarApplyToMeasure(${projId})">⚡ Apply to Measure #${(() => {
                      const sd = getProjSavingsData(projId);
                      const m = sd.measures.find((x) => x.id === _calcTemplateContext.targetMeasureId);
                      return m?.msrNum || '?';
                    })()}</button>`
                  : `<button class="btn btn-em btn-sm" onclick="solarAddAsMeasure(${projId})">+ Add as New Measure</button>`
              }
            </div>
          </div>`;

  // Build rate card
  _scBuildRateCard(sv);
  // Compute derived fields
  _scComputeDays();
  _scComputeTotals();
  _scUpdateProdTotal();
  _scUpdateArrayDerived();
  // Initial live calc
  _scLiveCalc(projId);
  // Attach live-calc listeners to ALL inputs
  document
    .querySelectorAll('#sc-main-wrap .sc-inp, #sc-main-wrap .sc-bl, #sc-main-wrap .sc-rate, #sc-main-wrap .sc-prod')
    .forEach((inp) => {
      inp.addEventListener('input', () => _scLiveCalc(projId));
      inp.addEventListener('change', () => _scLiveCalc(projId));
    });
  document.querySelectorAll('.sc-bl-startDate,.sc-bl-endDate').forEach((inp) =>
    inp.addEventListener('change', () => {
      _scComputeDays();
      _scLiveCalc(projId);
    }),
  );
  document.getElementById('sc-rateSchedule')?.addEventListener('change', () => {
    _scApplyPreset();
    _scBuildRateCard();
    _scLiveCalc(projId);
  });
  // What every field shows now, so Save can tell what the user changed (see _calcFieldChanged).
  _scInitial = _calcFormSnapshot('#sc-main-wrap input, #sc-main-wrap select');
}

/* ── Rate Card: exact Excel layout in monospaced pre-formatted text with inline inputs ── */
function _scBuildRateCard(sv) {
  const body = document.getElementById('sc-ratecard-body');
  if (!body) return;
  // A field on the page keeps its value. On first open the saved rate shows when one is saved (a saved 0 too);
  // the preset value shows only when nothing is saved.
  const pf = (id, def) => {
    const el = document.getElementById(id);
    if (el) return parseFloat(el.value) || def;
    const saved = sv ? sv[id.replace(/^sc-/, '')] : undefined;
    const savedNum = saved === undefined || saved === null || saved === '' ? NaN : parseFloat(saved);
    return Number.isFinite(savedNum) ? savedNum : def; // a number only: the value goes into an HTML attribute
  };
  const sched = document.getElementById('sc-rateSchedule')?.value || '2LGSF';
  const isW = sched.endsWith('W');
  const defaultPreset = _scPublishedPresetFields('2LGSF'); // first-open values of the default preset: one tariff table
  // Use a real table that mimics the exact Excel compact card layout
  const ri =
    'class="fi sc-rate sc-inp" style="width:82px;font-family:var(--mono);font-size:12px;padding:2px 6px;text-align:right;background:var(--s3);border:1px solid var(--border);border-radius:4px" type="number" step="any"';
  body.innerHTML = `<table style="border-collapse:collapse;font-family:var(--mono);font-size:12px;line-height:1;width:100%;max-width:680px">
      <tr><td colspan="4" style="padding:6px 0;font-weight:700;color:var(--text2);font-size:11px;letter-spacing:1px">CUSTOMER CHARGE:</td></tr>
      <tr><td colspan="2" style="padding:2px 0"><span style="color:var(--text3);margin-right:10px">$</span><input ${ri} id="sc-custCharge" value="${pf('sc-custCharge', 102.86)}"></td><td colspan="2" style="color:var(--text3);font-size:11px;padding:2px 8px">$/mo</td></tr>
      <tr><td colspan="4" style="padding:10px 0 2px 0"><span style="color:var(--text2);font-size:11px;margin-right:12px">Franchise Fee</span><input ${ri} id="sc-franchiseFeeDecimal" value="${pf('sc-franchiseFeeDecimal', 0)}" style="width:72px;font-family:var(--mono);font-size:11px;padding:2px 4px;text-align:right;background:var(--s3);border:1px solid var(--border);border-radius:4px"><span style="margin:0 8px;color:var(--text3)"></span><input ${ri} id="sc-franchisePct" value="${pf('sc-franchisePct', 5.263)}" style="width:72px;font-family:var(--mono);font-size:11px;padding:2px 4px;text-align:right;background:var(--s3);border:1px solid var(--border);border-radius:4px"><span style="color:var(--text3);font-size:10px;margin-left:8px">(0 = tax exempt)</span></td></tr>
      <tr><td colspan="4" style="padding:10px 0 0 0;font-weight:700;color:var(--text2);font-size:11px;letter-spacing:1px">FACILITIES CHARGE:</td></tr>
      <tr><td colspan="2" style="padding:2px 0"><span style="color:var(--text3);margin-right:10px">$</span><input ${ri} id="sc-facRate" value="${pf('sc-facRate', defaultPreset.facRate)}"></td><td colspan="2" style="color:var(--text3);font-size:11px;padding:2px 8px">$/kW</td></tr>
      <tr><td colspan="4" style="padding:14px 0 4px 0;border-top:1px solid var(--border)"></td></tr>
      <tr style="color:var(--text2);font-size:10px;font-weight:700;letter-spacing:1px"><td style="width:200px">DEMAND CHARGE:</td><td style="text-align:center;width:140px;color:var(--amber)">SUMMER</td><td style="text-align:center;width:140px;color:var(--accent)">WINTER</td><td></td></tr>
      <tr><td style="padding:6px 0">EXISTING / BEHIND THE METER:</td><td style="text-align:center;padding:4px"><span style="color:var(--text3)">$</span><input ${ri} id="sc-nmDemandSum" value="${pf('sc-nmDemandSum', 9.831)}"> <span style="color:var(--text3);font-size:10px">$/kW</span></td><td style="text-align:center;padding:4px"><span style="color:var(--text3)">$</span><input ${ri} id="sc-nmDemandWin" value="${pf('sc-nmDemandWin', 1.327)}"> <span style="color:var(--text3);font-size:10px">$/kW</span></td><td></td></tr>
      <tr><td style="padding:6px 0">NET METERED (after solar):</td><td style="text-align:center;padding:4px"><span style="color:var(--text3)">$</span><input ${ri} id="sc-demandSum" value="${pf('sc-demandSum', defaultPreset.demandSum)}"> <span style="color:var(--text3);font-size:10px">$/kW</span></td><td style="text-align:center;padding:4px"><span style="color:var(--text3)">$</span><input ${ri} id="sc-demandWin" value="${pf('sc-demandWin', defaultPreset.demandWin)}"> <span style="color:var(--text3);font-size:10px">$/kW</span></td><td></td></tr>
      <tr><td colspan="4" style="padding:14px 0 4px 0;border-top:1px solid var(--border)"></td></tr>
      <tr style="color:var(--text2);font-size:10px;font-weight:700;letter-spacing:1px"><td>ENERGY CHARGE:</td><td style="text-align:center;color:var(--amber)">SUMMER</td><td style="text-align:center;color:var(--accent)">WINTER</td><td></td></tr>
      <tr><td style="padding:6px 0">On-Peak kWh</td><td style="text-align:center;padding:4px"><span style="color:var(--text3)">$</span><input ${ri} id="sc-onPeakSum" value="${pf('sc-onPeakSum', defaultPreset.onPeakSum)}"> <span style="color:var(--text3);font-size:10px">$/kWh</span></td><td style="text-align:center;padding:4px"><span style="color:var(--text3)">$</span><input ${ri} id="sc-onPeakWin" value="${pf('sc-onPeakWin', defaultPreset.onPeakWin)}"> <span style="color:var(--text3);font-size:10px">$/kWh</span></td><td style="font-size:10px;color:var(--text3);padding-left:10px">Summer Change: <span id="sc-sumChangeDisp">${document.getElementById('sc-summerChange')?.value || '5/31'}</span></td></tr>
      <tr><td style="padding:6px 0">Off-Peak kWh</td><td style="text-align:center;padding:4px"><span style="color:var(--text3)">$</span><input ${ri} id="sc-offPeakSum" value="${pf('sc-offPeakSum', defaultPreset.offPeakSum)}"> <span style="color:var(--text3);font-size:10px">$/kWh</span></td><td style="text-align:center;padding:4px"><span style="color:var(--text3)">$</span><input ${ri} id="sc-offPeakWin" value="${pf('sc-offPeakWin', defaultPreset.offPeakWin)}"> <span style="color:var(--text3);font-size:10px">$/kWh</span></td><td style="font-size:10px;color:var(--text3);padding-left:10px">Winter Change: <span id="sc-winChangeDisp">${document.getElementById('sc-winterChange')?.value || '9/30'}</span></td></tr>
      <tr><td colspan="4" style="padding:14px 0 4px 0;border-top:1px solid var(--border)"></td></tr>
      <tr style="color:var(--text2);font-size:10px;font-weight:700;letter-spacing:1px"><td>SOLAR RATE CHARGE:</td><td style="text-align:center;color:var(--amber)">SUMMER</td><td style="text-align:center;color:var(--accent)">WINTER</td><td></td></tr>
      <tr><td style="padding:6px 0">First 180 Hours</td><td style="text-align:center;padding:4px"><span style="color:var(--text3)">$</span><input ${ri} id="sc-tier1Sum" value="${pf('sc-tier1Sum', 0.08551)}"> <span style="color:var(--text3);font-size:10px">$/kWh</span></td><td style="text-align:center;padding:4px"><span style="color:var(--text3)">$</span><input ${ri} id="sc-tier1Win" value="${pf('sc-tier1Win', 0.04515)}"> <span style="color:var(--text3);font-size:10px">$/kWh</span></td><td></td></tr>
      <tr><td style="padding:6px 0">Next 180 Hours</td><td style="text-align:center;padding:4px"><span style="color:var(--text3)">$</span><input ${ri} id="sc-tier2Sum" value="${pf('sc-tier2Sum', 0.05362)}"> <span style="color:var(--text3);font-size:10px">$/kWh</span></td><td style="text-align:center;padding:4px"><span style="color:var(--text3)">$</span><input ${ri} id="sc-tier2Win" value="${pf('sc-tier2Win', 0.02734)}"> <span style="color:var(--text3);font-size:10px">$/kWh</span></td><td></td></tr>
      <tr><td style="padding:6px 0">Over 360 Hours</td><td style="text-align:center;padding:4px"><span style="color:var(--text3)">$</span><input ${ri} id="sc-tier3Sum" value="${pf('sc-tier3Sum', 0.05425)}"> <span style="color:var(--text3);font-size:10px">$/kWh</span></td><td style="text-align:center;padding:4px"><span style="color:var(--text3)">$</span><input ${ri} id="sc-tier3Win" value="${pf('sc-tier3Win', 0.02377)}"> <span style="color:var(--text3);font-size:10px">$/kWh</span></td><td></td></tr>
      <tr><td style="padding:6px 0">Solar Over Production</td><td style="text-align:center;padding:4px"><span style="color:var(--text3)">$</span><input ${ri} id="sc-overProdSum" value="${pf('sc-overProdSum', 0.03)}"> <span style="color:var(--text3);font-size:10px">$/kWh</span></td><td style="text-align:center;padding:4px"><span style="color:var(--text3)">$</span><input ${ri} id="sc-overProdWin" value="${pf('sc-overProdWin', 0.03)}"> <span style="color:var(--text3);font-size:10px">$/kWh</span></td><td></td></tr>
      <tr><td colspan="4" style="padding:14px 0 4px 0;border-top:1px solid var(--border)"></td></tr>
      <tr style="color:var(--text2);font-size:10px;font-weight:700;letter-spacing:1px"><td>RIDERS:</td><td style="text-align:center">RATE</td><td></td><td></td></tr>
      <tr><td style="padding:6px 0">ECA Rate</td><td style="text-align:center;padding:4px"><input ${ri} id="sc-ecaRate" value="${pf('sc-ecaRate', 0.03066)}"> <span style="color:var(--text3);font-size:10px">$/kWh</span></td><td></td><td></td></tr>
      <tr><td style="padding:6px 0">EER Rate</td><td style="text-align:center;padding:4px"><input ${ri} id="sc-eerRate" value="${pf('sc-eerRate', 0)}"> <span style="color:var(--text3);font-size:10px">$/kWh</span></td><td></td><td></td></tr>
      <tr><td style="padding:6px 0">PTS Rate</td><td style="text-align:center;padding:4px"><input ${ri} id="sc-ptsRate" value="${pf('sc-ptsRate', 0)}"> <span style="color:var(--text3);font-size:10px">$/kWh</span></td><td></td><td></td></tr>
      <tr><td style="padding:6px 0">TDC Charge</td><td style="text-align:center;padding:4px"><input ${ri} id="sc-tdcRate" value="${pf('sc-tdcRate', 0)}"> <span style="color:var(--text3);font-size:10px">$/kW</span></td><td></td><td></td></tr>
      <tr id="sc-renewRow1" style="${isW ? '' : 'display:none'}"><td colspan="4" style="padding:12px 0 4px 0;border-top:1px solid var(--border)"></td></tr>
      <tr id="sc-renewRow2" style="${isW ? '' : 'display:none'}"><td style="padding:6px 0">Renewable Participation Charge:</td><td style="text-align:center;padding:4px"><span style="color:var(--text3)">$</span><input ${ri} id="sc-renewPart" value="${pf('sc-renewPart', 377.4)}"> <span style="color:var(--text3);font-size:10px">$/mo</span></td><td></td><td></td></tr>
      <tr id="sc-renewRow3" style="${isW ? '' : 'display:none'}"><td style="padding:6px 0">New Renewable Participation Charge:</td><td style="text-align:center;padding:4px"><span style="color:var(--text3)">$</span><input ${ri} id="sc-newRenewPart" value="${pf('sc-newRenewPart', 377.4)}"> <span style="color:var(--text3);font-size:10px">$/mo</span></td><td></td><td></td></tr>
      </table>`;
  // Re-attach listeners for rate card inputs
  body.querySelectorAll('.sc-rate').forEach((inp) => {
    inp.addEventListener('input', () => {
      const pid = _calcTemplateContext?.projId;
      if (pid) _scLiveCalc(pid);
    });
  });
}

/* ── Preset applicator ── */
// Energy, demand and facilities rates of a rate code, read from the one published tariff table
// (PUBLISHED_ELECTRIC_RATES in computations/rates.js). No rate number is copied here.
function _scPublishedPresetFields(code) {
  const published = PUBLISHED_ELECTRIC_RATES[code];
  return {
    facRate: published.facil,
    demandSum: published.demSu,
    demandWin: published.demWi,
    onPeakSum: published.onPkSu,
    onPeakWin: published.onPkWi,
    offPeakSum: published.offPkSu,
    offPeakWin: published.offPkWi,
  };
}
function _scApplyPreset() {
  const sched = document.getElementById('sc-rateSchedule')?.value;
  const P = {
    '2LGSF': {
      // energy, demand and facilities: published tariff table (above). The values below have no counterpart in
      // that table and are unverified against a tariff sheet: customer charge, net-metering demand, solar tiers,
      // over-production credit, renewable charges, ECA, EER, PTS, TDC, franchise fee.
      ..._scPublishedPresetFields('2LGSF'),
      // LGS customer charge $102.86/mo (<1000 kW), docket 23-EKCE-775-RTS, effective 2023-12-21; every 2LGSF bill since 2024-01 shows it.
      custCharge: 102.86,
      nmDemandSum: 9.831,
      nmDemandWin: 1.327,
      tier1Sum: 0.08551,
      tier1Win: 0.04515,
      tier2Sum: 0.05362,
      tier2Win: 0.02734,
      tier3Sum: 0.05425,
      tier3Win: 0.02377,
      overProdSum: 0.03,
      overProdWin: 0.03,
      renewPart: 0,
      newRenewPart: 0,
      ecaRate: 0.03066,
      eerRate: 0,
      ptsRate: 0,
      tdcRate: 0,
      franchisePct: 5.263,
      franchiseFeeDecimal: 0.05263,
    },
    '2MGAEW': {
      custCharge: 48.9,
      facRate: 2.854,
      demandSum: 3.995,
      demandWin: 2.776,
      nmDemandSum: 9.831,
      nmDemandWin: 1.327,
      // Solar Calc template 2026.03.27, tab 'LPW - 2MGAEW': T12, V12 (on-peak), T13, V13 (off-peak)
      onPeakSum: 0.10304,
      onPeakWin: 0.03723,
      offPeakSum: 0.05734,
      offPeakWin: 0.03266,
      tier1Sum: 0.08339,
      tier1Win: 0.03723,
      tier2Sum: 0.05362,
      tier2Win: 0.02734,
      tier3Sum: 0.05425,
      tier3Win: 0.02377,
      overProdSum: 0.03,
      overProdWin: 0.03,
      renewPart: 377.4,
      newRenewPart: 377.4,
      ecaRate: 0,
      eerRate: 0,
      ptsRate: 0,
      tdcRate: 0,
      franchisePct: 5.263,
      franchiseFeeDecimal: 0.05263,
    },
    '2LGSEW': {
      custCharge: 105.97,
      facRate: 3.069,
      demandSum: 6.62,
      demandWin: 3.361,
      nmDemandSum: 9.831,
      nmDemandWin: 1.327,
      onPeakSum: 0.06596,
      onPeakWin: 0.06612,
      offPeakSum: 0.04714,
      offPeakWin: 0.04017,
      tier1Sum: 0.06596,
      tier1Win: 0.06612,
      tier2Sum: 0.04714,
      tier2Win: 0.04017,
      tier3Sum: 0.02696,
      tier3Win: 0.03001,
      overProdSum: 0.03,
      overProdWin: 0.03,
      renewPart: 1528.84,
      newRenewPart: 1528.84,
      ecaRate: 0,
      eerRate: 0,
      ptsRate: 0,
      tdcRate: 0,
      franchisePct: 5.263,
      franchiseFeeDecimal: 0.05263,
    },
    '2SGSE': {
      custCharge: 17.7,
      facRate: 2.726,
      demandSum: 0,
      demandWin: 0,
      nmDemandSum: 0,
      nmDemandWin: 0,
      // Solar Calc template 2026.03.27, tab 'LPW Array 2 - 2SGSE': T12, V12 (on-peak), T13, V13 (off-peak)
      onPeakSum: 0.2879,
      onPeakWin: 0.08566,
      offPeakSum: 0.12139,
      offPeakWin: 0.05666,
      tier1Sum: 0.13675,
      tier1Win: 0.10884,
      tier2Sum: 0.06005,
      tier2Win: 0.05131,
      tier3Sum: 0.05366,
      tier3Win: 0.04046,
      overProdSum: 0.03,
      overProdWin: 0.03,
      renewPart: 0,
      newRenewPart: 0,
      ecaRate: 0,
      eerRate: 0,
      ptsRate: 0,
      tdcRate: 0,
      franchisePct: 5.263,
      franchiseFeeDecimal: 0.05263,
    },
  };
  if (!P[sched]) return;
  Object.entries(P[sched]).forEach(([k, v]) => {
    const el = document.getElementById('sc-' + k);
    if (el) el.value = v;
  });
}

/* ── Helpers ── */
function _scComputeDays() {
  for (let i = 0; i < 12; i++) {
    const s = document.querySelector(`.sc-bl-startDate[data-mi="${i}"]`)?.value,
      e = document.querySelector(`.sc-bl-endDate[data-mi="${i}"]`)?.value,
      c = document.querySelector(`.sc-bl-days[data-mi="${i}"]`);
    if (s && e && c) {
      const d = calcDays(s, e, false);
      c.textContent = d > 0 ? d : '—';
    } else if (c) c.textContent = '—';
  }
}
function _scComputeTotals() {
  ['billAmt', 'kwh', 'kw', 'fackw', 'offpk'].forEach((f) => {
    let s = 0;
    document.querySelectorAll(`.sc-bl-${f}`).forEach((inp) => {
      s += parseFloat(inp.value) || 0;
    });
    const el = document.getElementById(`sc-bl-tot-${f}`);
    if (el) el.textContent = f === 'billAmt' ? '$' + s.toFixed(2) : Math.round(s).toLocaleString();
  });
}
function _scUpdateProdTotal() {
  let t = 0;
  for (let i = 0; i < 12; i++) t += parseFloat(document.getElementById(`sc-prod-${i}`)?.value) || 0;
  const el = document.getElementById('sc-prod-total');
  if (el) el.textContent = Math.round(t).toLocaleString();
}
function _scUpdateArrayDerived() {
  document.querySelectorAll('.sc-arr-kw').forEach((kwI) => {
    const ai = kwI.dataset.ai,
      kw = parseFloat(kwI.value) || 0;
    let sT = 0;
    const onScreen = {
      kw,
      simKw: document.querySelector(`.sc-arr-simkw[data-ai="${ai}"]`)?.value,
      production: Array.from({ length: 12 }, (_, mi) => document.querySelector(`.sc-arr-prod[data-ai="${ai}"][data-mi="${mi}"]`)?.value),
    };
    const scaledProd = solarArrayScaledProduction(onScreen);
    for (let mi = 0; mi < 12; mi++) {
      const cf = parseFloat(document.querySelector(`.sc-arr-capfactor[data-ai="${ai}"][data-mi="${mi}"]`)?.value) || 0;
      const akC = document.querySelector(`.sc-arr-arraykw[data-ai="${ai}"][data-mi="${mi}"]`);
      if (akC) akC.textContent = (kw * cf).toFixed(1);
      const skC = document.querySelector(`.sc-arr-scaledkw[data-ai="${ai}"][data-mi="${mi}"]`);
      if (skC) skC.textContent = (kw * cf).toFixed(1);
      const scaled = Math.round(scaledProd[mi]);
      const skwhC = document.querySelector(`.sc-arr-scaledkwh[data-ai="${ai}"][data-mi="${mi}"]`);
      if (skwhC) skwhC.textContent = scaled.toLocaleString();
      sT += scaled;
    }
    const stC = document.querySelector(`.sc-arr-scaledtotal[data-ai="${ai}"]`);
    if (stC) stC.textContent = sT.toLocaleString();
    let pT = 0;
    document.querySelectorAll(`.sc-arr-prod[data-ai="${ai}"]`).forEach((inp) => {
      pT += parseFloat(inp.value) || 0;
    });
    const tC = document.querySelector(`.sc-arr-total[data-ai="${ai}"]`);
    if (tC) tC.textContent = Math.round(pT).toLocaleString();
  });
}

function solarAddArray(projId) {
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  p.solarArrays = p.solarArrays || [];
  const D = [8995, 9972, 12436, 13663, 17115, 17595, 17494, 16258, 14113, 12341, 9096, 7063];
  const CF = [0.15, 0.17, 0.22, 0.27, 0.35, 0.4, 0.45, 0.42, 0.33, 0.25, 0.18, 0.2];
  p.solarArrays.push({
    id: 'sa' + Date.now(),
    name: 'Array ' + (p.solarArrays.length + 1),
    kw: 115,
    simKw: 115,
    production: [...D],
    capFactor: [...CF],
    source: 'helioscope',
  });
  sset('en_projects', projects);
  openSolarCalc(projId);
  showToast('Array added ✓');
}
function solarRemoveArray(projId, ai) {
  const p = projects.find((x) => x.id === projId);
  if (!p || !p.solarArrays) return;
  p.solarArrays.splice(ai, 1);
  sset('en_projects', projects);
  openSolarCalc(projId);
  showToast('Array removed');
}
// The arrays as the page shows them (a copy: nothing stored changes). The live calculation reads this.
function _solarArraysFromDOM(p) {
  const arrays = JSON.parse(JSON.stringify(p?.solarArrays || []));
  arrays.forEach((arr, ai) => {
    const nE = document.querySelector(`.sc-arr-name[data-ai="${ai}"]`);
    if (nE) arr.name = nE.value;
    const kE = document.querySelector(`.sc-arr-kw[data-ai="${ai}"]`);
    if (kE) arr.kw = parseFloat(kE.value) || 0;
    const simE = document.querySelector(`.sc-arr-simkw[data-ai="${ai}"]`);
    if (simE) arr.simKw = parseFloat(simE.value) || 0;
    const sE = document.querySelector(`.sc-arr-src[data-ai="${ai}"]`);
    if (sE) arr.source = sE.value;
    arr.production = arr.production || Array(12).fill(0);
    arr.capFactor = arr.capFactor || Array(12).fill(0);
    for (let mi = 0; mi < 12; mi++) {
      const pI = document.querySelector(`.sc-arr-prod[data-ai="${ai}"][data-mi="${mi}"]`);
      if (pI) arr.production[mi] = parseFloat(pI.value) || 0;
      const cI = document.querySelector(`.sc-arr-capfactor[data-ai="${ai}"][data-mi="${mi}"]`);
      if (cI) arr.capFactor[mi] = parseFloat(cI.value) || 0;
    }
  });
  return arrays;
}
// Save: write into the stored arrays only the array fields the user changed (a cleared number is stored as 0).
function _solarWriteChangedArrays(p) {
  (p?.solarArrays || []).forEach((arr, ai) => {
    const changed = (el) => _calcFieldChanged(_scInitial, el);
    const nE = document.querySelector(`.sc-arr-name[data-ai="${ai}"]`);
    if (changed(nE)) arr.name = nE.value;
    const kE = document.querySelector(`.sc-arr-kw[data-ai="${ai}"]`);
    if (changed(kE)) arr.kw = parseFloat(kE.value) || 0;
    const simE = document.querySelector(`.sc-arr-simkw[data-ai="${ai}"]`);
    if (changed(simE)) arr.simKw = parseFloat(simE.value) || 0;
    const sE = document.querySelector(`.sc-arr-src[data-ai="${ai}"]`);
    if (changed(sE)) arr.source = sE.value;
    for (let mi = 0; mi < 12; mi++) {
      const pI = document.querySelector(`.sc-arr-prod[data-ai="${ai}"][data-mi="${mi}"]`);
      if (changed(pI)) {
        arr.production = arr.production || Array(12).fill(0);
        arr.production[mi] = parseFloat(pI.value) || 0;
      }
      const cI = document.querySelector(`.sc-arr-capfactor[data-ai="${ai}"][data-mi="${mi}"]`);
      if (changed(cI)) {
        arr.capFactor = arr.capFactor || Array(12).fill(0);
        arr.capFactor[mi] = parseFloat(cI.value) || 0;
      }
    }
  });
}
function _solarGetBaselineBills(p, meterFilter) {
  const R = {
    kwh: Array(12).fill(0),
    billedKw: Array(12).fill(0),
    facKw: Array(12).fill(0),
    onPeakKwh: Array(12).fill(0),
    offPeakKwh: Array(12).fill(0),
    totalCost: Array(12).fill(0),
    startDate: Array(12).fill(''),
    endDate: Array(12).fill(''),
    customerCharge: Array(12).fill(0),
    demandCharge: Array(12).fill(0),
    facilitiesCharge: Array(12).fill(0),
    ecaCharge: Array(12).fill(0),
    eerCharge: Array(12).fill(0),
    ptsCharge: Array(12).fill(0),
    tdcCharge: Array(12).fill(0),
    renewableCharge: Array(12).fill(0),
    franchiseFee: Array(12).fill(0),
    onPeakCost: Array(12).fill(0),
    offPeakCost: Array(12).fill(0),
  };
  const [filterBid, filterMid] = meterFilter ? meterFilter.split('|') : ['', ''];
  const bldgs = typeof getUDBldgs === 'function' ? getUDBldgs(p.id) : p?.buildings || [];
  bldgs.forEach((b) => {
    if (filterBid && b.id !== filterBid) return;
    (b.meters || []).forEach((m) => {
      if (m.type !== 'electric' && m.commodity !== 'Electric') return;
      if (filterMid && m.id !== filterMid) return;
      const blMonths = m.baseline?.months || []; // array of 'YYYY-MM' strings
      const bills = m.bills || [];
      // Filter to baseline-selected months only; if no baseline set, use all bills
      const use = blMonths.length
        ? bills.filter((bill) => blMonths.includes(billMonth(bill, bills)))
        : bills;
      // Accumulate raw bill data by calendar month (billMonth, the one month rule)
      const moCount = Array(12).fill(0); // track count for averaging if >12 baseline months
      use.forEach((bill) => {
        const billYm = billMonth(bill, bills);
        if (!billYm) return;
        const mi = parseInt(billYm.slice(5, 7), 10) - 1;
        moCount[mi]++;
        R.kwh[mi] += parseBillNumber(bill.kwh) || parseBillNumber(bill.usage);
        R.billedKw[mi] = Math.max(R.billedKw[mi], parseBillNumber(bill.billedKW) || parseBillNumber(bill.demandKW) || parseBillNumber(bill.kw));
        R.facKw[mi] = Math.max(R.facKw[mi], parseBillNumber(bill.facKW) || parseBillNumber(bill.facilitiesKW));
        R.onPeakKwh[mi] += parseBillNumber(bill.onPeakKwh);
        R.offPeakKwh[mi] += parseBillNumber(bill.offPeakKwh);
        R.totalCost[mi] += parseBillNumber(bill.totalCost);
        if (bill.start) R.startDate[mi] = bill.start;
        if (bill.end) R.endDate[mi] = bill.end;
        R.ecaCharge[mi] += parseBillNumber(bill.ecaCharge);
        R.eerCharge[mi] += parseBillNumber(bill.eerCharge);
        R.ptsCharge[mi] += parseBillNumber(bill.ptsCharge);
        R.tdcCharge[mi] += parseBillNumber(bill.tdcCharge);
        R.franchiseFee[mi] += parseBillNumber(bill.franchiseFee);
        R.onPeakCost[mi] += parseBillNumber(bill.onPeakCost);
        R.offPeakCost[mi] += parseBillNumber(bill.offPeakCost);
      });
      // Average if multiple baseline years have data for the same calendar month
      for (let i = 0; i < 12; i++) {
        if (moCount[i] > 1) {
          const n = moCount[i];
          R.kwh[i] /= n;
          R.onPeakKwh[i] /= n;
          R.offPeakKwh[i] /= n;
          R.totalCost[i] /= n;
          R.ecaCharge[i] /= n;
          R.eerCharge[i] /= n;
          R.ptsCharge[i] /= n;
          R.tdcCharge[i] /= n;
          R.franchiseFee[i] /= n;
          R.onPeakCost[i] /= n;
          R.offPeakCost[i] /= n;
        }
      }
    });
  });
  return R;
}

/* ── When user changes building/meter selector, re-populate baseline and re-render ── */
function _scMeterChanged(projId) {
  const sel = document.getElementById('sc-meterSelect')?.value || '';
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  p.solarCalc = p.solarCalc || {};
  p.solarCalc.selectedMeter = sel;
  // Clear baseline overrides so fresh data loads
  p.solarCalc.blOverrides = {};
  sset('en_projects', projects);
  openSolarCalc(projId);
  showToast('Baseline loaded from selected meter ✓');
}

/* ── Save only what the user changed (Matt 2026-12-06) ──
   When a calculator page opens, _calcFormSnapshot records what every field shows (saved value, bill value or
   default). A Save writes a field only when the user changed it from that. A field the user did not change keeps
   its stored value and type, including a stored 0. */
function _calcFieldKey(el) {
  return el.id || el.className + '|' + (el.dataset.ai ?? '') + '|' + (el.dataset.mi ?? '');
}
function _calcFieldValue(el) {
  return el.type === 'checkbox' ? String(el.checked) : el.value;
}
function _calcFormSnapshot(selector) {
  const snap = {};
  document.querySelectorAll(selector).forEach((el) => {
    snap[_calcFieldKey(el)] = _calcFieldValue(el);
  });
  return snap;
}
function _calcFieldChanged(snap, el) {
  return !!el && _calcFieldValue(el) !== (snap || {})[_calcFieldKey(el)];
}

let _scInitial = null; // snapshot of the open Solar calculator page
const _SC_BL_KEYS = [
  'kwh',
  'kw',
  'fackw',
  'offpk',
  'billAmt',
  'startDate',
  'endDate',
  'ecaStart',
  'ecaEnd',
  'eerStart',
  'eerEnd',
  'ptsStart',
  'ptsEnd',
  'tdcStart',
  'tdcEnd',
];
// Number inputs saved under the id 'sc-<name>'.
const _SC_NUMBER_FIELDS = [
  'arrayKw',
  'costPerWatt',
  'taxCredit',
  'netMeterMax',
  'minDemandKw',
  'billingKw',
  'savingsPct',
  'ecaThreshold',
  'franchisePct',
  'franchiseFeeDecimal',
  'custCharge',
  'facRate',
  'demandSum',
  'demandWin',
  'nmDemandSum',
  'nmDemandWin',
  'onPeakSum',
  'onPeakWin',
  'offPeakSum',
  'offPeakWin',
  'tier1Sum',
  'tier1Win',
  'tier2Sum',
  'tier2Win',
  'tier3Sum',
  'tier3Win',
  'overProdSum',
  'overProdWin',
  'renewPart',
  'newRenewPart',
  'ecaRate',
  'eerRate',
  'ptsRate',
  'tdcRate',
];

function solarSaveInputs(projId) {
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  _solarWriteChangedArrays(p);
  const stored = p.solarCalc || {};
  const next = { ...stored };
  // A field is written when the user changed it. A field with no stored value yet (first Save of this calculator)
  // also takes what the page shows: Add as Measure reads these stored values.
  const put = (key, el, parse) => {
    if (el && (_calcFieldChanged(_scInitial, el) || stored[key] == null)) next[key] = parse(el);
  };
  const num = (el) => parseFloat(el.value) || 0; // a cleared number field is stored as 0 (the calculation reads it as 0)
  _SC_NUMBER_FIELDS.forEach((key) => put(key, document.getElementById('sc-' + key), num));
  put('interconnect', document.getElementById('sc-interconnect'), (el) => (el.value === 'btm' ? 'btm' : 'nm'));
  put('summerChange', document.getElementById('sc-summerChange'), (el) => el.value || '5/31');
  put('winterChange', document.getElementById('sc-winterChange'), (el) => el.value || '9/30');
  put('rateScheduleName', document.getElementById('sc-rateSchedule'), (el) => el.value || '2LGSF');
  // Manual production row (only on the page when the project has no arrays).
  const prodEls = [];
  for (let i = 0; i < 12; i++) prodEls.push(document.getElementById(`sc-prod-${i}`));
  if (prodEls.some(Boolean)) {
    const prod = Array.isArray(stored.production) ? [...stored.production] : [];
    prodEls.forEach((el, i) => {
      if (el && (_calcFieldChanged(_scInitial, el) || prod[i] == null)) prod[i] = num(el);
    });
    next.production = prod;
  }
  // Baseline table: an override is stored only for a cell the user changed. Bill values the table only showed are not stored.
  const bl = {};
  Object.keys(stored.blOverrides || {}).forEach((key) => {
    const col = stored.blOverrides[key];
    bl[key] = Array.isArray(col) ? [...col] : col;
  });
  let blChanged = false;
  _SC_BL_KEYS.forEach((key) => {
    document.querySelectorAll(`.sc-bl-${key}`).forEach((inp) => {
      if (!_calcFieldChanged(_scInitial, inp)) return;
      const mi = parseInt(inp.dataset.mi);
      bl[key] = Array.isArray(bl[key]) ? bl[key] : [];
      bl[key][mi] = key.includes('Date') ? inp.value : parseFloat(inp.value) || 0;
      blChanged = true;
    });
  });
  if (blChanged || stored.blOverrides) next.blOverrides = bl;
  p.solarCalc = next;
  sset('en_projects', projects);
  showToast('Solar calc saved ✓');
}

/* ══════════════════════════════════════════════════════
         LIVE CALC ENGINE — runs on every input change
         Computes D, E, F, G, H and renders all tables + summary
      ══════════════════════════════════════════════════════ */
let _scCalcTimer = null;
function _scLiveCalc(projId) {
  // Debounce: wait 120ms after last input
  clearTimeout(_scCalcTimer);
  _scCalcTimer = setTimeout(() => _scDoCalc(projId), 120);
}

function _scDoCalc(projId) {
  _scComputeTotals();
  _scUpdateProdTotal();
  _scUpdateArrayDerived();
  _scComputeDays();
  const p = projects.find((x) => x.id === projId);
  const gv = (id) => {
    const el = document.getElementById(id);
    return el ? parseFloat(el.value) || 0 : 0;
  };
  const MO = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const arrayKw = gv('sc-arrayKw'),
    costPerWatt = gv('sc-costPerWatt'),
    taxCredit = gv('sc-taxCredit');
  const ffDec = gv('sc-franchiseFeeDecimal') || gv('sc-franchisePct') / 100;
  const savPct = gv('sc-savingsPct') / 100;
  const ecaThresh = gv('sc-ecaThreshold') || 18813.204;
  const minKw = gv('sc-minDemandKw'); // minimum billing demand, kW (same floor in all three tables)
  const interconnect = document.getElementById('sc-interconnect')?.value === 'btm' ? 'btm' : 'nm';
  const nmCap = gv('sc-netMeterMax');
  const sumChg = document.getElementById('sc-summerChange')?.value || '5/31';
  const winChg = document.getElementById('sc-winterChange')?.value || '9/30';
  const parseDS = (s, yr) => {
    const p = s.split('/').map(Number);
    return new Date(yr, p[0] - 1, p[1]);
  };
  const sched = document.getElementById('sc-rateSchedule')?.value || '2LGSF';
  const isW = sched.endsWith('W');
  // Rates
  const R = {
    cust: gv('sc-custCharge'),
    fac: gv('sc-facRate'),
    dS: gv('sc-demandSum'),
    dW: gv('sc-demandWin'),
    nmS: gv('sc-nmDemandSum'),
    nmW: gv('sc-nmDemandWin'),
    opS: gv('sc-onPeakSum'),
    opW: gv('sc-onPeakWin'),
    ofS: gv('sc-offPeakSum'),
    ofW: gv('sc-offPeakWin'),
    t1S: gv('sc-tier1Sum'),
    t1W: gv('sc-tier1Win'),
    t2S: gv('sc-tier2Sum'),
    t2W: gv('sc-tier2Win'),
    t3S: gv('sc-tier3Sum'),
    t3W: gv('sc-tier3Win'),
    opS2: gv('sc-overProdSum'),
    opW2: gv('sc-overProdWin'),
    rp: isW ? gv('sc-renewPart') : 0,
    eca: gv('sc-ecaRate'),
    eer: gv('sc-eerRate'),
    pts: gv('sc-ptsRate'),
    tdc: gv('sc-tdcRate'),
  };
  // Production
  const arrays = _solarArraysFromDOM(p);
  let solKw = Array(12).fill(0);
  const manualProd = [];
  for (let i = 0; i < 12; i++) manualProd.push(parseFloat(document.getElementById(`sc-prod-${i}`)?.value) || 0);
  const prod = solarMonthlyProduction({ ...p, solarArrays: arrays }, manualProd); // the arrays as shown, not stored
  arrays.forEach((a) => {
    const kw = a.kw || 0;
    (a.capFactor || []).forEach((cf, i) => {
      solKw[i] += kw * cf;
    });
  });
  const totProd = prod.reduce((a, b) => a + b, 0);
  // Baseline
  const bKwh = [],
    bKw = [],
    bFKw = [],
    bOff = [],
    bSD = [],
    bED = [];
  const bEcaS = [],
    bEcaE = [],
    bEerS = [],
    bEerE = [],
    bPtsS = [],
    bPtsE = [],
    bTdcS = [],
    bTdcE = [];
  for (let i = 0; i < 12; i++) {
    const q = (c) => parseFloat(document.querySelector(`.sc-bl-${c}[data-mi="${i}"]`)?.value) || 0;
    const qd = (c) => document.querySelector(`.sc-bl-${c}[data-mi="${i}"]`)?.value || '';
    bKwh.push(q('kwh'));
    bKw.push(q('kw'));
    bFKw.push(q('fackw'));
    bOff.push(q('offpk'));
    bSD.push(qd('startDate'));
    bED.push(qd('endDate'));
    bEcaS.push(q('ecaStart'));
    bEcaE.push(q('ecaEnd'));
    bEerS.push(q('eerStart'));
    bEerE.push(q('eerEnd'));
    bPtsS.push(q('ptsStart'));
    bPtsE.push(q('ptsEnd'));
    bTdcS.push(q('tdcStart'));
    bTdcE.push(q('tdcEnd'));
  }
  const bOn = bKwh.map((k, i) => Math.max(0, k - bOff[i]));
  const manKw = gv('sc-billingKw');

  // Proration helper
  function prorate(i) {
    const days = bSD[i] && bED[i] ? calcDays(bSD[i], bED[i], false) : 30;
    const d = days > 0 ? days : 30;
    // _parseISO = local calendar date (new Date('YYYY-MM-DD') is UTC midnight and shifts the month/year west of UTC)
    const _localMidnight = (iso) => {
      const t = _parseISO(iso);
      return new Date(t.getFullYear(), t.getMonth(), t.getDate());
    };
    const yr = bSD[i] ? _localMidnight(bSD[i]).getFullYear() : new Date().getFullYear();
    const sD = parseDS(sumChg, yr),
      wD = parseDS(winChg, yr);
    const st = bSD[i] ? _localMidnight(bSD[i]) : new Date(yr, i, 1),
      en = bED[i] ? _localMidnight(bED[i]) : new Date(yr, i + 1, 0);
    let sumD = 0,
      winD = 0;
    if (st < sD && en >= sD) {
      winD = calcDays(st, sD, false);
      sumD = d - winD;
    } else if (st < wD && en >= wD) {
      sumD = calcDays(st, wD, false);
      winD = d - sumD;
    } else if (st >= sD && st < wD) {
      sumD = d;
    } else {
      winD = d;
    }
    const sR = d > 0 ? sumD / d : 0,
      wR = d > 0 ? winD / d : 0;
    const smD = bSD[i] ? Math.min(d, calcDays(st, new Date(yr, st.getMonth() + 1, 0), false)) : d;
    const emD = d - smD;
    const sKwh = +(bKwh[i] * (smD / d)).toFixed(4),
      eKwh = +(bKwh[i] * (emD / d)).toFixed(4);
    const ecaEl = Math.max(bKwh[i] - ecaThresh, 0),
      sEca = d > 0 ? +(ecaEl * (smD / d)).toFixed(4) : 0,
      eEca = ecaEl - sEca;
    return { d, sumD, winD, sR, wR, smD, emD, sKwh, eKwh, ecaEl, sEca, eEca, fKw: bFKw[i] || bKw[i] };
  }

  // Bill calculators
  function calcStd(i, kwh, akw, offpk, bkw) {
    const pr = prorate(i),
      bilKw = bkw || akw || manKw || 0,
      fkw = pr.fKw || bilKw;
    const onpk = Math.max(0, kwh - offpk);
    const sR = pr.sR,
      wR = pr.wR;
    const eOnPk = +(onpk * sR * R.opS).toFixed(2) + +(onpk * wR * R.opW).toFixed(2);
    const eOffPk = +(offpk * sR * R.ofS).toFixed(2) + +(offpk * wR * R.ofW).toFixed(2);
    const sBKw = pr.sumD > 0 ? (akw > minKw ? bilKw * sR : minKw * sR) : 0;
    const wBKw = pr.winD > 0 ? (akw > minKw ? bilKw * wR : minKw * wR) : 0;
    const eDem = +(sBKw * R.nmS).toFixed(2) + +(wBKw * R.nmW).toFixed(2);
    const eFac = +(fkw * R.fac).toFixed(2);
    const ecS = bEcaS[i] || R.eca,
      ecE = bEcaE[i] || R.eca;
    const eEca = +(pr.sEca * ecS).toFixed(2) + +(pr.eEca * ecE).toFixed(2);
    const erS = bEerS[i] || R.eer,
      erE = bEerE[i] || R.eer;
    const eEer = +(pr.sKwh * erS).toFixed(2) + +(pr.eKwh * erE).toFixed(2);
    const ptS = bPtsS[i] || R.pts,
      ptE = bPtsE[i] || R.pts;
    const ePts = ptS === ptE ? +(kwh * ptS).toFixed(2) : +(pr.sKwh * ptS).toFixed(2) + +(pr.eKwh * ptE).toFixed(2);
    const tdS = bTdcS[i] || R.tdc,
      tdE = bTdcE[i] || R.tdc;
    const eTdc = +(bilKw * (pr.smD / pr.d) * tdS).toFixed(2) + +(bilKw * (pr.emD / pr.d) * tdE).toFixed(2);
    const sub = R.cust + eDem + eFac + eOnPk + eOffPk + R.rp + eEca + eEer + ePts + eTdc;
    const ff = +(sub * ffDec).toFixed(2);
    const isSummer = pr.sumD >= pr.winD;
    return {
      mo: MO[i],
      cust: R.cust,
      dem: eDem,
      fac: eFac,
      onKwh: onpk,
      onPk: eOnPk,
      offKwh: offpk,
      offPk: eOffPk,
      noneKwh: 0,
      cons: eOnPk + eOffPk,
      ren: R.rp,
      eca: eEca,
      eer: eEer,
      pts: ePts,
      tdc: eTdc,
      sc: 0,
      ff,
      tot: sub + ff,
      kwh,
      akw,
      bilKw,
      fkw,
      isS: isSummer,
      pr,
    };
  }

  function calcNM(i, ex, sKwh, sKw) {
    const nKwh = Math.max(0, ex.kwh - sKwh),
      nAkw = Math.max(0, ex.akw - sKw),
      nBkw = Math.max(0, ex.bilKw - sKw),
      nFkw = Math.max(0, ex.fkw - sKw);
    const pr = ex.pr,
      sR = pr.sR,
      wR = pr.wR;
    const pCust = R.cust;
    const sBKw = pr.sumD > 0 ? (nBkw > minKw ? nBkw * sR : minKw * sR) : 0;
    const wBKw = pr.winD > 0 ? (nBkw > minKw ? nBkw * wR : minKw * wR) : 0;
    const pDem = +(sBKw * R.dS).toFixed(2) + +(wBKw * R.dW).toFixed(2);
    const pFac = +(nFkw * R.fac).toFixed(2);
    const sKwhS = nKwh * sR,
      sKwhW = nKwh * wR,
      sKwS = nBkw * sR,
      sKwW = nBkw * wR;
    let st1 = 0,
      st2 = 0,
      st3 = 0;
    if (sKwS > 0) {
      const r = sKwhS / sKwS;
      st1 = r > 180 ? sKwS * 180 : sKwhS;
      st2 = r > 360 ? sKwS * 180 : Math.max(0, sKwhS - st1);
      st3 = Math.max(0, sKwhS - st1 - st2);
    } else st1 = sKwhS;
    let wt1 = 0,
      wt2 = 0,
      wt3 = 0;
    if (sKwW > 0) {
      const r = sKwhW / sKwW;
      wt1 = r > 180 ? sKwW * 180 : sKwhW;
      wt2 = r > 360 ? sKwW * 180 : Math.max(0, sKwhW - wt1);
      wt3 = Math.max(0, sKwhW - wt1 - wt2);
    } else wt1 = sKwhW;
    const pT1 = +(st1 * R.t1S).toFixed(2) + +(wt1 * R.t1W).toFixed(2);
    const pT2 = +(st2 * R.t2S).toFixed(2) + +(wt2 * R.t2W).toFixed(2);
    const pT3 = +(st3 * R.t3S).toFixed(2) + +(wt3 * R.t3W).toFixed(2);
    const pCon = pT1 + pT2 + pT3;
    const ecaEl = Math.max(nKwh - ecaThresh, 0);
    const ecS = bEcaS[i] || R.eca,
      ecE = bEcaE[i] || R.eca;
    const pEca = +(ecaEl * (pr.smD / pr.d) * ecS).toFixed(2) + +(ecaEl * (pr.emD / pr.d) * ecE).toFixed(2);
    const erS = bEerS[i] || R.eer,
      erE = bEerE[i] || R.eer;
    const pEer = +(nKwh * (pr.smD / pr.d) * erS).toFixed(2) + +(nKwh * (pr.emD / pr.d) * erE).toFixed(2);
    const ptS = bPtsS[i] || R.pts,
      ptE = bPtsE[i] || R.pts;
    const pPts =
      ptS === ptE
        ? +(nKwh * ptS).toFixed(2)
        : +(nKwh * (pr.smD / pr.d) * ptS).toFixed(2) + +(nKwh * (pr.emD / pr.d) * ptE).toFixed(2);
    const tdS = bTdcS[i] || R.tdc,
      tdE = bTdcE[i] || R.tdc;
    const pTdc = +(nBkw * (pr.smD / pr.d) * tdS).toFixed(2) + +(nBkw * (pr.emD / pr.d) * tdE).toFixed(2);
    let opKwh = 0,
      sc = 0;
    if (sKwh > ex.kwh) {
      opKwh = sKwh - ex.kwh;
      sc = +(opKwh * (ex.isS ? R.opS2 : R.opW2)).toFixed(2);
    }
    const sub = pCust + pDem + pFac + pCon + pEca + pEer + pPts + pTdc;
    const ff = +(sub * ffDec).toFixed(2);
    return {
      mo: MO[i],
      cust: pCust,
      dem: pDem,
      fac: pFac,
      onKwh: st1 + wt1,
      onPk: pT1,
      offKwh: st2 + wt2,
      offPk: pT2,
      noneKwh: st3 + wt3,
      noneCh: pT3,
      cons: pCon,
      ren: 0,
      eca: pEca,
      eer: pEer,
      pts: pPts,
      tdc: pTdc,
      sc,
      ff,
      tot: sub + ff - sc,
      kwh: nKwh,
      akw: nAkw,
      bilKw: nBkw,
      fkw: nFkw,
      isS: ex.isS,
      t1: st1 + wt1,
      t2: st2 + wt2,
      t3: st3 + wt3,
      opKwh,
    };
  }

  function calcBTM(i, ex, sKwh, sKw) {
    const nKwh = Math.max(0, ex.kwh - sKwh),
      nAkw = Math.max(0, ex.akw - sKw),
      nBkw = Math.max(0, ex.bilKw - sKw),
      nFkw = Math.max(0, ex.fkw - sKw);
    const pr = ex.pr,
      sR = pr.sR,
      wR = pr.wR;
    const offR = ex.kwh > 0 ? ex.offKwh / ex.kwh : 0.4;
    const nOff = nKwh * offR,
      nOn = nKwh - nOff;
    const pOnPk = +(nOn * sR * R.opS).toFixed(2) + +(nOn * wR * R.opW).toFixed(2);
    const pOffPk = +(nOff * sR * R.ofS).toFixed(2) + +(nOff * wR * R.ofW).toFixed(2);
    const sBKw = pr.sumD > 0 ? (nBkw > minKw ? nBkw * sR : minKw * sR) : 0,
      wBKw = pr.winD > 0 ? (nBkw > minKw ? nBkw * wR : minKw * wR) : 0;
    const pDem = +(sBKw * R.nmS).toFixed(2) + +(wBKw * R.nmW).toFixed(2);
    const pFac = +(nFkw * R.fac).toFixed(2);
    const ecaEl = Math.max(nKwh - ecaThresh, 0);
    const ecS = bEcaS[i] || R.eca,
      ecE = bEcaE[i] || R.eca;
    const pEca = +(ecaEl * (pr.smD / pr.d) * ecS).toFixed(2) + +(ecaEl * (pr.emD / pr.d) * ecE).toFixed(2);
    const erS = bEerS[i] || R.eer,
      erE = bEerE[i] || R.eer;
    const pEer = +(nKwh * (pr.smD / pr.d) * erS).toFixed(2) + +(nKwh * (pr.emD / pr.d) * erE).toFixed(2);
    const ptS = bPtsS[i] || R.pts,
      ptE = bPtsE[i] || R.pts;
    const pPts =
      ptS === ptE
        ? +(nKwh * ptS).toFixed(2)
        : +(nKwh * (pr.smD / pr.d) * ptS).toFixed(2) + +(nKwh * (pr.emD / pr.d) * ptE).toFixed(2);
    const tdS = bTdcS[i] || R.tdc,
      tdE = bTdcE[i] || R.tdc;
    const pTdc = +(nBkw * (pr.smD / pr.d) * tdS).toFixed(2) + +(nBkw * (pr.emD / pr.d) * tdE).toFixed(2);
    const sub = R.cust + pDem + pFac + pOnPk + pOffPk + R.rp + pEca + pEer + pPts + pTdc;
    const ff = +(sub * ffDec).toFixed(2);
    return {
      mo: MO[i],
      cust: R.cust,
      dem: pDem,
      fac: pFac,
      onKwh: nOn,
      onPk: pOnPk,
      offKwh: nOff,
      offPk: pOffPk,
      noneKwh: 0,
      cons: pOnPk + pOffPk,
      ren: R.rp,
      eca: pEca,
      eer: pEer,
      pts: pPts,
      tdc: pTdc,
      sc: 0,
      ff,
      tot: sub + ff,
      kwh: nKwh,
      akw: nAkw,
      bilKw: nBkw,
      fkw: nFkw,
      isS: ex.isS,
    };
  }

  // Run all profiles
  const dP = [],
    eP = [],
    fP = [],
    gP = [],
    nmSav = [],
    btmSav = [];
  let dA = 0,
    eA = 0,
    fA = 0,
    gA = 0;
  // Net metering takes only the first netMeterMax kW of the array (workbook LPW!AP62 = bill kWh - MIN(AG, AI), AQ62 = kW - MIN(AF, AH)).
  const nmScale = nmCap > 0 && arrayKw > nmCap ? nmCap / arrayKw : 1;
  for (let i = 0; i < 12; i++) {
    const bilKw = bKw[i] || manKw || 0;
    const d = calcStd(i, bKwh[i], bKw[i], bOff[i], bilKw);
    dP.push(d);
    dA += d.tot;
    const bsK = bKwh[i] * (1 - savPct),
      bsW = bKw[i] * (1 - savPct),
      bsO = bOff[i] * (1 - savPct),
      bsB = bilKw * (1 - savPct);
    const e = calcStd(i, bsK, bsW, bsO, bsB);
    eP.push(e);
    eA += e.tot;
    const sk = prod[i],
      skw = solKw[i];
    const f = calcNM(i, e, sk * nmScale, skw * nmScale);
    fP.push(f);
    fA += f.tot;
    const g = calcBTM(i, e, sk, skw);
    gP.push(g);
    gA += g.tot;
    nmSav.push({
      dS: e.dem - f.dem + (e.fac - f.fac) + (e.tdc - f.tdc),
      cS: e.onPk + e.offPk - f.cons,
      oP: f.sc,
      oS: e.cust - f.cust + (e.ren - f.ren) + (e.eca - f.eca) + (e.eer - f.eer) + (e.pts - f.pts) + (e.ff - f.ff),
      tS: e.tot - f.tot,
    });
    btmSav.push({
      dS: e.dem - g.dem + (e.fac - g.fac) + (e.tdc - g.tdc),
      cS: e.onPk + e.offPk - (g.onPk + g.offPk),
      oP: 0,
      oS: e.cust - g.cust + (e.ren - g.ren) + (e.eca - g.eca) + (e.eer - g.eer) + (e.pts - g.pts) + (e.ff - g.ff),
      tS: e.tot - g.tot,
    });
  }
  const nmTot = eA - fA,
    btmTot = eA - gA;
  // Cost, incentive, net cost and payback come from the shared cost-lines functions (computations/cost-lines.js); no payback formula here.
  // The Interconnection choice picks the savings and the size the cost is for (workbook Summary!O5, P5): net metering is capped at netMeterMax kW.
  const usedSavings = interconnect === 'nm' ? nmTot : btmTot;
  const cost = measureCostTotals({ costLines: solarCostLines(solarCostSizeKw(arrayKw, interconnect, nmCap), costPerWatt, taxCredit) }, 0);
  const totCost = cost.gross,
    taxCreditDollars = cost.incentive,
    costAT = totCost - taxCreditDollars,
    solarYears = simplePayback(cost.gross, cost.incentive, usedSavings).years, // Summary!S5
    solarYearsGross = simplePayback(cost.gross, 0, usedSavings).years; // Summary!R5

  // Formatters
  const fn = (n) => Math.round(n).toLocaleString();
  const fd = (n) => '$' + (n < 0 ? '-' : '') + Math.abs(Math.round(n)).toLocaleString();
  const f2 = (n) => (n < 0 ? '-$' + Math.abs(n).toFixed(2) : '$' + n.toFixed(2));
  const sa = (a, k) => a.reduce((s, e) => s + (e[k] || 0), 0);
  const mc = 'text-align:right;font-family:var(--mono);font-size:10px;padding:3px 4px';
  const hc = 'text-align:center;font-size:9px;padding:3px 4px;white-space:nowrap';

  // Summary KPIs
  const sumEl = document.getElementById('sc-summary');
  if (sumEl) {
    const noData = bKwh.every((k) => k === 0) && !manKw;
    const kpi = (lbl, val, col) =>
      `<div class="card" style="background:var(--s1);padding:10px 12px;text-align:center"><div style="font-size:9px;color:var(--text3);text-transform:uppercase;letter-spacing:.5px">${lbl}</div><div style="font-size:17px;font-weight:800;font-family:var(--mono);color:var(--${col})">${val}</div></div>`;
    sumEl.innerHTML = `${noData ? '<div style="background:var(--warn-dim);border:1px solid var(--warn);border-radius:8px;padding:8px 12px;font-size:12px;color:var(--warn);margin-bottom:12px">⚠️ No baseline data — populate Section A for accurate results.</div>' : ''}<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(115px,1fr));gap:8px">${kpi('Array', arrayKw + ' kW', 'accent')}${kpi('Production', fn(totProd) + ' kWh', 'em')}${kpi('Baseline $/yr', fd(dA), 'text')}${kpi('NM $/yr', fd(fA), 'teal')}${kpi('BTM $/yr', fd(gA), 'violet')}${kpi('NM Savings', fd(nmTot), 'green')}${kpi('BTM Savings', fd(btmTot), 'green')}${kpi('System Cost', fd(totCost), 'text')}${kpi('Tax Credit', fd(taxCreditDollars), 'teal')}${kpi('After Credit', fd(costAT), 'teal')}${kpi('Payback (no credit)', solarYearsGross == null ? '—' : solarYearsGross.toFixed(1) + ' yrs', 'amber')}${kpi('Payback (after credit)', solarYears == null ? '—' : solarYears.toFixed(1) + ' yrs', 'amber')}</div>`;
  }

  // Table builders — exact Excel match
  // Determine if rate has 3 tiers (None column visible) or 2 tiers (None hidden)
  const is3Tier = sched.match(/1LGA/i) ? true : false; // 1LGAE etc have 3 tiers; 2LGSF, 2MGAEW etc have 2
  const noneCS = is3Tier ? 2 : 0; // colspan for None group (0=hidden)

  function stdTbl(lbl, sec, prof, ann, savArr) {
    const showSav = !!savArr;
    let rows = '';
    prof.forEach((e, i) => {
      const bg = i % 2 ? 'background:rgba(255,255,255,0.015)' : '';
      let r = `<tr style="${bg}"><td style="font-weight:600;font-size:11px;padding:3px 6px">${MO[i]}</td><td style="${mc}">${e.akw ? e.akw.toFixed(1) : ''}</td><td style="${mc}">${e.bilKw ? e.bilKw.toFixed(1) : ''}</td><td style="${mc};font-weight:600">${fn(e.kwh)}</td><td style="${mc}">${fn(Math.round(e.onKwh))}</td><td style="${mc}">${f2(e.onPk)}</td><td style="${mc}">${fn(Math.round(e.offKwh))}</td><td style="${mc}">${f2(e.offPk)}</td>`;
      if (is3Tier)
        r += `<td style="${mc}">${e.noneKwh ? fn(Math.round(e.noneKwh)) : '-'}</td><td style="${mc}">${e.noneCh ? f2(e.noneCh) : '$-'}</td>`;
      r += `<td style="${mc};border-left:2px solid var(--border)">${f2(e.cust)}</td><td style="${mc}">${f2(e.dem)}</td><td style="${mc}">${f2(e.fac)}</td><td style="${mc}">${f2(e.cons)}</td><td style="${mc}">${e.ren > 0 ? f2(e.ren) : ''}</td><td style="${mc}">${f2(e.eca)}</td><td style="${mc}">${f2(e.eer)}</td><td style="${mc}">${f2(e.pts)}</td><td style="${mc}">${f2(e.tdc)}</td><td style="${mc};color:var(--amber)">${e.sc > 0 ? '-' + f2(e.sc) : ''}</td><td style="${mc}">${f2(e.ff)}</td><td style="${mc};font-weight:700;border-left:2px solid var(--border)">${f2(e.tot)}</td>`;
      if (showSav) {
        const s = savArr[i];
        r += `<td style="${mc}">${f2(s.dS)}</td><td style="${mc}">${f2(s.cS)}</td><td style="${mc}">${f2(s.oS)}</td><td style="${mc};font-weight:700;color:var(--green)">${f2(s.tS)}</td>`;
      }
      r += `</tr>`;
      rows += r;
    });
    const t = prof;
    let tot = `<tr style="background:rgba(59,130,246,0.06);font-weight:700;border-top:2px solid var(--border)"><td style="font-weight:800;padding:4px 6px"></td><td style="${mc}">${sa(t, 'akw').toFixed(1)}</td><td style="${mc}">${sa(t, 'bilKw').toFixed(1)}</td><td style="${mc};font-weight:800">${fn(sa(t, 'kwh'))}</td><td style="${mc}">${fn(Math.round(sa(t, 'onKwh')))}</td><td style="${mc}">${f2(sa(t, 'onPk'))}</td><td style="${mc}">${fn(Math.round(sa(t, 'offKwh')))}</td><td style="${mc}">${f2(sa(t, 'offPk'))}</td>`;
    if (is3Tier)
      tot += `<td style="${mc}">${fn(Math.round(sa(t, 'noneKwh')))}</td><td style="${mc}">${f2(sa(t, 'noneCh'))}</td>`;
    tot += `<td style="${mc};border-left:2px solid var(--border)">${f2(sa(t, 'cust'))}</td><td style="${mc}">${f2(sa(t, 'dem'))}</td><td style="${mc}">${f2(sa(t, 'fac'))}</td><td style="${mc}">${f2(sa(t, 'cons'))}</td><td style="${mc}">${f2(sa(t, 'ren'))}</td><td style="${mc}">${f2(sa(t, 'eca'))}</td><td style="${mc}">${f2(sa(t, 'eer'))}</td><td style="${mc}">${f2(sa(t, 'pts'))}</td><td style="${mc}">${f2(sa(t, 'tdc'))}</td><td style="${mc};color:var(--amber)">${sa(t, 'sc') > 0 ? '-' + f2(sa(t, 'sc')) : ''}</td><td style="${mc}">${f2(sa(t, 'ff'))}</td><td style="${mc};font-weight:800;border-left:2px solid var(--border)">${f2(ann)}</td>`;
    if (showSav) {
      const tD = savArr.reduce((a, s) => a + s.dS, 0),
        tC = savArr.reduce((a, s) => a + s.cS, 0),
        tO = savArr.reduce((a, s) => a + s.oS, 0),
        tS = savArr.reduce((a, s) => a + s.tS, 0);
      tot += `<td style="${mc};font-weight:700">${f2(tD)}</td><td style="${mc};font-weight:700">${f2(tC)}</td><td style="${mc};font-weight:700">${f2(tO)}</td><td style="${mc};font-weight:800;color:var(--green)">${f2(tS)}</td>`;
    }
    tot += `</tr>`;

    // Header row 1: group headers
    let h1 = `<tr><th style="${hc}" rowspan="2">Month</th><th style="${hc}" rowspan="2">ACTUAL KW</th><th style="${hc}" rowspan="2">BILLING KW</th><th style="${hc}" rowspan="2">kWh</th><th colspan="2" style="${hc};border-bottom:1px solid var(--text3)">On-Peak kWh</th><th colspan="2" style="${hc};border-bottom:1px solid var(--text3)">Off-Peak kWh</th>`;
    if (is3Tier) h1 += `<th colspan="2" style="${hc};border-bottom:1px solid var(--text3)">None</th>`;
    h1 += `<th colspan="11" style="${hc};border-left:2px solid var(--border);border-bottom:1px solid var(--text3)">TOTALS</th><th style="${hc}" rowspan="2" colspan="1"></th>`;
    if (showSav)
      h1 += `<th colspan="4" style="${hc};border-left:2px solid var(--border);border-bottom:1px solid var(--text3)">SAVINGS</th>`;
    h1 += `</tr>`;

    // Header row 2: column headers
    let h2 = `<tr><th style="${hc}">kWh</th><th style="${hc}">kWh $ COST</th><th style="${hc}">kWh</th><th style="${hc}">kWh $ COST</th>`;
    if (is3Tier) h2 += `<th style="${hc}">kWh</th><th style="${hc}">kWh $ COST</th>`;
    h2 += `<th style="${hc};border-left:2px solid var(--border)">Customer Charge $</th><th style="${hc}">Demand Charge $</th><th style="${hc}">Facilities Charge $</th><th style="${hc}">Consumption Charges $</th><th style="${hc}">Renewable Participation Charge $</th><th style="${hc}">ECA Charge $</th><th style="${hc}">EER Charge $</th><th style="${hc}">PTS Charge $</th><th style="${hc}">TDC Charge $</th><th style="${hc}">Solar Over Production Credit $</th><th style="${hc}">Franchise Fee $</th><th style="${hc};font-weight:800;border-left:2px solid var(--border)">TOTAL COST $</th>`;
    if (showSav)
      h2 += `<th style="${hc};border-left:2px solid var(--border)">Demand Charges $</th><th style="${hc}">Consumption Charges $</th><th style="${hc}">Other Charges $</th><th style="${hc};font-weight:800">TOTAL SAVINGS $</th>`;
    h2 += `</tr>`;

    return `<div class="card" style="margin-bottom:16px"><div class="card-hdr"><span class="card-title">${sec} — ${lbl}</span></div><div style="padding:12px;overflow-x:auto"><table class="dtbl" style="min-width:1500px;font-size:10px;border-collapse:collapse"><thead>${h1}${h2}</thead><tbody>${rows}${tot}</tbody></table></div></div>`;
  }

  function nmTbl(prof, ann, savArr) {
    const showSav = !!savArr;
    let rows = '';
    prof.forEach((e, i) => {
      const bg = i % 2 ? 'background:rgba(255,255,255,0.015)' : '';
      let r = `<tr style="${bg}"><td style="font-weight:600;font-size:11px;padding:3px 6px">${MO[i]}</td><td style="${mc}">${e.akw ? e.akw.toFixed(1) : ''}</td><td style="${mc}">${e.bilKw ? e.bilKw.toFixed(1) : ''}</td><td style="${mc};font-weight:600">${fn(e.kwh)}</td><td style="${mc}">${fn(Math.round(e.t1))}</td><td style="${mc}">${f2(e.onPk)}</td><td style="${mc}">${fn(Math.round(e.t2))}</td><td style="${mc}">${f2(e.offPk)}</td><td style="${mc}">${fn(Math.round(e.t3))}</td><td style="${mc}">${f2(e.noneCh || 0)}</td><td style="${mc};border-left:2px solid var(--border)">${f2(e.cust)}</td><td style="${mc}">${f2(e.dem)}</td><td style="${mc}">${f2(e.fac)}</td><td style="${mc}">${f2(e.cons)}</td><td style="${mc}">${f2(e.eca)}</td><td style="${mc}">${f2(e.eer)}</td><td style="${mc}">${f2(e.pts)}</td><td style="${mc}">${f2(e.tdc)}</td><td style="${mc};color:var(--amber);font-weight:600">${e.sc > 0 ? '-' + f2(e.sc) : ''}</td><td style="${mc}">${f2(e.ff)}</td><td style="${mc};font-weight:700;border-left:2px solid var(--border)">${f2(e.tot)}</td>`;
      if (showSav) {
        const s = savArr[i];
        r += `<td style="${mc}">${f2(s.dS)}</td><td style="${mc}">${f2(s.cS)}</td><td style="${mc};color:var(--amber)">${s.oP > 0 ? f2(s.oP) : ''}</td><td style="${mc}">${f2(s.oS)}</td><td style="${mc};font-weight:700;color:var(--green)">${f2(s.tS)}</td>`;
      }
      r += `</tr>`;
      rows += r;
    });
    const t = prof;
    let tot = `<tr style="background:rgba(59,130,246,0.06);font-weight:700;border-top:2px solid var(--border)"><td style="font-weight:800;padding:4px 6px"></td><td></td><td></td><td style="${mc};font-weight:800">${fn(sa(t, 'kwh'))}</td><td style="${mc}">${fn(Math.round(sa(t, 't1')))}</td><td style="${mc}">${f2(sa(t, 'onPk'))}</td><td style="${mc}">${fn(Math.round(sa(t, 't2')))}</td><td style="${mc}">${f2(sa(t, 'offPk'))}</td><td style="${mc}">${fn(Math.round(sa(t, 't3')))}</td><td style="${mc}">${f2(sa(t, 'noneCh'))}</td><td style="${mc};border-left:2px solid var(--border)">${f2(sa(t, 'cust'))}</td><td style="${mc}">${f2(sa(t, 'dem'))}</td><td style="${mc}">${f2(sa(t, 'fac'))}</td><td style="${mc}">${f2(sa(t, 'cons'))}</td><td style="${mc}">${f2(sa(t, 'eca'))}</td><td style="${mc}">${f2(sa(t, 'eer'))}</td><td style="${mc}">${f2(sa(t, 'pts'))}</td><td style="${mc}">${f2(sa(t, 'tdc'))}</td><td style="${mc};color:var(--amber)">${sa(t, 'sc') > 0 ? '-' + f2(sa(t, 'sc')) : ''}</td><td style="${mc}">${f2(sa(t, 'ff'))}</td><td style="${mc};font-weight:800;border-left:2px solid var(--border)">${f2(ann)}</td>`;
    if (showSav) {
      const tD = savArr.reduce((a, s) => a + s.dS, 0),
        tC = savArr.reduce((a, s) => a + s.cS, 0),
        tOP = savArr.reduce((a, s) => a + (s.oP || 0), 0),
        tO = savArr.reduce((a, s) => a + s.oS, 0),
        tS = savArr.reduce((a, s) => a + s.tS, 0);
      tot += `<td style="${mc};font-weight:700">${f2(tD)}</td><td style="${mc};font-weight:700">${f2(tC)}</td><td style="${mc};font-weight:700;color:var(--amber)">${f2(tOP)}</td><td style="${mc};font-weight:700">${f2(tO)}</td><td style="${mc};font-weight:800;color:var(--green)">${f2(tS)}</td>`;
    }
    tot += `</tr>`;

    let h1 = `<tr><th style="${hc}" rowspan="2">Month</th><th style="${hc}" rowspan="2">ACTUAL KW</th><th style="${hc}" rowspan="2">BILLING KW</th><th style="${hc}" rowspan="2">kWh</th><th colspan="2" style="${hc};border-bottom:1px solid var(--text3)">First 180 Hours</th><th colspan="2" style="${hc};border-bottom:1px solid var(--text3)">Next 180 Hours</th><th colspan="2" style="${hc};border-bottom:1px solid var(--text3)">Over 360 Hours</th><th colspan="11" style="${hc};border-left:2px solid var(--border);border-bottom:1px solid var(--text3)">TOTALS</th>`;
    if (showSav)
      h1 += `<th colspan="5" style="${hc};border-left:2px solid var(--border);border-bottom:1px solid var(--text3)">SAVINGS</th>`;
    h1 += `</tr>`;
    let h2 = `<tr><th style="${hc}">kWh</th><th style="${hc}">kWh $ COST</th><th style="${hc}">kWh</th><th style="${hc}">kWh $ COST</th><th style="${hc}">kWh</th><th style="${hc}">kWh $ COST</th><th style="${hc};border-left:2px solid var(--border)">Customer Charge $</th><th style="${hc}">Demand Charge $</th><th style="${hc}">Facilities Charge $</th><th style="${hc}">Consumption Charges $</th><th style="${hc}">ECA Charge $</th><th style="${hc}">EER Charge $</th><th style="${hc}">PTS Charge $</th><th style="${hc}">TDC Charge $</th><th style="${hc}">Solar Over Production Credit $</th><th style="${hc}">Franchise Fee $</th><th style="${hc};font-weight:800;border-left:2px solid var(--border)">TOTAL COST $</th>`;
    if (showSav)
      h2 += `<th style="${hc};border-left:2px solid var(--border)">Demand Charges $</th><th style="${hc}">Consumption Charges $</th><th style="${hc}">Solar Overproduction</th><th style="${hc}">Other Charges $</th><th style="${hc};font-weight:800">TOTAL SAVINGS $</th>`;
    h2 += `</tr>`;

    return `<div class="card" style="margin-bottom:16px"><div class="card-hdr"><span class="card-title">F — PROPOSED POST-SOLAR — Net Metering</span></div><div style="padding:12px;overflow-x:auto"><table class="dtbl" style="min-width:1500px;font-size:10px;border-collapse:collapse"><thead>${h1}${h2}</thead><tbody>${rows}${tot}</tbody></table></div></div>`;
  }

  // H — Effective Rates
  function effTbl() {
    const rows = [];
    for (let i = 0; i < 12; i++) {
      const ns = nmSav[i],
        sk = solKw[i] || 0,
        skwh = prod[i] || 0;
      rows.push({
        mo: MO[i],
        mDR: sk > 0 ? ns.dS / sk : 0,
        mUR: skwh > 0 ? ns.cS / skwh : 0,
        isS: dP[i].isS,
        sk,
        skwh,
        dS: ns.dS,
        cS: ns.cS,
      });
    }
    const sR = rows.filter((r) => r.isS),
      wR = rows.filter((r) => !r.isS);
    const sDR =
      sR.reduce((a, r) => a + r.sk, 0) > 0 ? sR.reduce((a, r) => a + r.dS, 0) / sR.reduce((a, r) => a + r.sk, 0) : 0;
    const wDR =
      wR.reduce((a, r) => a + r.sk, 0) > 0 ? wR.reduce((a, r) => a + r.dS, 0) / wR.reduce((a, r) => a + r.sk, 0) : 0;
    const sUR =
      sR.reduce((a, r) => a + r.skwh, 0) > 0
        ? sR.reduce((a, r) => a + r.cS, 0) / sR.reduce((a, r) => a + r.skwh, 0)
        : 0;
    const wUR =
      wR.reduce((a, r) => a + r.skwh, 0) > 0
        ? wR.reduce((a, r) => a + r.cS, 0) / wR.reduce((a, r) => a + r.skwh, 0)
        : 0;
    let h = '';
    rows.forEach((r, i) => {
      const bg = i % 2 ? 'background:rgba(255,255,255,0.015)' : '';
      h += `<tr style="${bg}"><td style="font-weight:600;font-size:11px;padding:3px 6px">${r.mo}</td><td style="${mc}">${r.mDR.toFixed(3)}</td><td style="${mc}">${(r.isS ? sDR : wDR).toFixed(3)}</td><td style="${mc};color:${r.isS ? 'var(--amber)' : 'var(--accent)'};font-weight:600">${r.isS ? 'SUMMER' : 'WINTER'}</td><td style="${mc}">${(r.isS ? sUR : wUR).toFixed(5)}</td><td style="${mc}">${r.mUR.toFixed(5)}</td></tr>`;
    });
    return `<div class="card" style="margin-bottom:16px"><div class="card-hdr"><span class="card-title">H — EFFECTIVE RATES</span></div><div style="padding:12px;overflow-x:auto"><table class="dtbl" style="min-width:600px;font-size:11px"><thead><tr><th style="${hc}">Month</th><th style="${hc}">Monthly Demand/Facilities Rate</th><th style="${hc}">Seasonal Demand/Facilities Rate</th><th style="${hc}">BILLING SEASON</th><th style="${hc}">Seasonal Usage Rate</th><th style="${hc}">Monthly Usage Rate</th></tr></thead><tbody>${h}</tbody></table></div></div>`;
  }

  // Render all — SAVINGS embedded in Section E and F, not separate cards
  const rW = document.getElementById('sc-results');
  if (!rW) return;
  rW.innerHTML =
    stdTbl('EXISTING ELECTRIC COST PROFILE', 'D', dP, dA, null) +
    stdTbl('EXISTING ELECTRIC COST PROFILE (BEFORE SOLAR)', 'E', eP, eA, nmSav) +
    nmTbl(fP, fA, nmSav) +
    stdTbl('PROPOSED POST-SOLAR — Behind the Meter', 'G', gP, gA, btmSav) +
    effTbl();
}

// solarMonthlyProduction - the ONE owner of the Solar calculator's month-by-month production (kWh, Jan..Dec):
// the sum of the array rows when the project has arrays, else the manual production row (`manual` when the page is
// open and passes what is on screen, else the saved p.solarCalc.production). Everything that needs the monthly solar
// production (the calculation, Add as Measure, Apply to Measure, the Solar Production template) calls this.
function solarMonthlyProduction(p, manual) {
  const arrays = (p && p.solarArrays) || [];
  if (arrays.length > 0) {
    const prod = Array(12).fill(0);
    arrays.forEach((a) => {
      solarArrayScaledProduction(a).forEach((v, i) => {
        prod[i] += v;
      });
    });
    return prod;
  }
  const m = manual || (p && p.solarCalc && p.solarCalc.production) || [];
  return Array.from({ length: 12 }, (_, i) => parseFloat(m[i]) || 0);
}

// solarArrayScaledProduction - one array's monthly production (kWh, Jan..Dec) scaled to its size: the pasted production row
// (Helioscope, PVWatts) was simulated for `simKw` kW and the array is `kw` kW, so production x kw / simKw (workbook
// "Solar Calc - template 2026.03.27" LPW!AG4:AG15 = Array Data x array kW / 115). An array with no simKw is not scaled.
// solarMonthlyProduction and the Scaled kWh row on the Solar page both call it.
function solarArrayScaledProduction(arr) {
  const kw = parseFloat(arr && arr.kw) || 0;
  const simKw = parseFloat(arr && arr.simKw) || 0;
  const factor = kw > 0 && simKw > 0 ? kw / simKw : 1;
  return Array.from({ length: 12 }, (_, i) => (parseFloat(arr && arr.production && arr.production[i]) || 0) * factor);
}

// Month weights of the Solar calculator's production, in the shape ecmBuildMeasure takes from getEndUseWeights.
function solarMonthlyWeights(projId) {
  const p = projects.find((x) => String(x.id) === String(projId));
  const prod = solarMonthlyProduction(p);
  const total = prod.reduce((a, v) => a + v, 0);
  if (!(total > 0))
    return {
      ok: false,
      reason: 'The Solar calculator has no monthly production yet. Open it and enter the production by month.',
    };
  return {
    ok: true,
    weights: prod.map((v) => v / total),
    endUse: 'solar',
    eu: {
      label: 'Solar calculator monthly production',
      sourceLabel: 'Solar calculator monthly production (' + Math.round(total).toLocaleString() + ' kWh per year)',
    },
  };
}

// solarCostLines - the ONE owner of the cost lines the Solar calculator puts on its measure: the system cost (kW x $/W) as a
// third-party line and the tax credit (% of the system cost) as an incentive line. The calculator cards and Add as Measure both call it.
function solarCostLines(arrayKw, costPerWatt, taxCreditPct) {
  const cost = (parseFloat(arrayKw) || 0) * 1000 * (parseFloat(costPerWatt) || 0);
  const pct = parseFloat(taxCreditPct) || 0;
  if (!(cost > 0)) return [];
  const lines = [
    newCostLine('thirdParty', {
      label: `Solar PV array, ${arrayKw} kW at $${costPerWatt}/W`,
      amount: cost,
      source: 'solarCalculator',
      note: `System cost = ${arrayKw} kW x 1,000 x $${costPerWatt} per Watt`,
    }),
  ];
  if (pct > 0)
    lines.push(
      newCostLine('incentive', {
        label: 'Solar tax credit',
        amount: cost * (pct / 100),
        note: `${pct}% tax credit on the system cost ($${Math.round(cost).toLocaleString()})`,
      }),
    );
  return lines;
}

// solarCostSizeKw - the array size (kW) the system cost is for: the whole array behind the meter, at most the net metering limit
// (netMeterMax, default 150 on the page) under net metering (workbook Summary!P5 = IF(net metering, MIN(F5,150), F5) x $/W x 1000).
function solarCostSizeKw(arrayKw, interconnect, netMeterMax) {
  const kw = parseFloat(arrayKw) || 0;
  const cap = parseFloat(netMeterMax) || 0;
  return interconnect === 'btm' || !(cap > 0) ? kw : Math.min(kw, cap);
}

// solarMeasureKwh - the monthly kWh Add as Measure and Apply to Measure put on the measure: the production, scaled by the same
// size as the cost (solarCostSizeKw): the first netMeterMax kW under net metering, the whole array behind the meter.
function solarMeasureKwh(p, sc) {
  const arrayKw = parseFloat(sc.arrayKw) || 0;
  const scale = arrayKw > 0 ? solarCostSizeKw(arrayKw, sc.interconnect, sc.netMeterMax) / arrayKw : 1;
  return solarMonthlyProduction(p).map((k) => Math.round(k * scale));
}

function solarAddAsMeasure(projId) {
  const p = projects.find((x) => x.id === projId);
  if (!p || !p.solarCalc) return;
  const sc = p.solarCalc;
  const sd = ensureProjSavingsData(projId);
  const bldgs = typeof getUDBldgs === 'function' ? getUDBldgs(projId) : p.buildings || [];
  const m = {
    id: 'm' + Date.now(),
    selected: true,
    msrNum: sd.measures.length + 1 + '',
    bldgId: bldgs[0]?.id || '',
    desc: `Solar PV — ${sc.arrayKw} kW Array`,
    kwh: solarMeasureKwh(p, sc),
    kw: Array(12).fill(0),
    gas: Array(12).fill(0),
    totalDollar: 0,
    source: 'solar',
    costLines: solarCostLines(solarCostSizeKw(sc.arrayKw, sc.interconnect, sc.netMeterMax), sc.costPerWatt, sc.taxCredit),
  };
  initMeasureRates(m, projId, m.bldgId, 'solar add measure');
  sd.measures.push(m);
  sset('en_projects', projects);
  closeCalcTemplate();
  showToast('Solar measure added to savings matrix ✓');
}

function solarApplyToMeasure(projId) {
  const p = projects.find((x) => x.id === projId);
  if (!p || !p.solarCalc || !_calcTemplateContext?.targetMeasureId) return;
  const sc = p.solarCalc;
  const sd = getProjSavingsData(projId);
  const m = sd.measures.find((x) => x.id === _calcTemplateContext.targetMeasureId);
  if (!m) {
    showToast('Measure not found');
    return;
  }
  // Rates that fail the rate guard block the apply (ensureMeasureRates logs it); nothing is written.
  if (!ensureMeasureRates(m, projId, 'solar apply')) return;
  // Apply solar production as kWh savings
  m.kwh = solarMeasureKwh(p, sc);
  m.source = 'solar';
  if (!m.desc || m.desc.trim() === '') m.desc = `Solar PV — ${sc.arrayKw} kW Array`;
  // Dollar savings use the measure's own rates, the same rates the matrix prices it with.
  writeMeasureTotal(projId, m, calcMeasureDollars(m, measureRatesNow(projId, m)).total);
  sset('en_projects', projects);
  const msrNum = m.msrNum;
  closeCalcTemplate();
  showToast('Solar calc applied to Measure #' + msrNum + ' ✓');
}

/* ══════════════════════════════════════════════════════
         BAS SAVINGS CALCULATOR
      ══════════════════════════════════════════════════════ */

/* ── A. Load Profile Constants ── */
// Load fraction per 5-degree step row: Savings Calculator!O3:O12 cached values, full precision (the
// workbook keeps 0.18571428571428567 etc.; rounding to 3 decimals moved annual cooling by 5 kWh).
const BAS_COOL_CURVE = [
  [55, 0],
  [60, 0],
  [65, 0.05],
  [70, 0.18571428571428567],
  [75, 0.3214285714285715],
  [80, 0.4571428571428573],
  [85, 0.5928571428571431],
  [90, 0.728571428571429],
  [95, 0.8642857142857148],
  [100, 1.0000000000000004],
];
const BAS_HEAT_CURVE = [
  [-2.5, 1.0],
  [2.5, 0.93],
  [7.5, 0.86],
  [12.5, 0.79],
  [17.5, 0.72],
  [22.5, 0.65],
  [27.5, 0.58],
  [32.5, 0.51],
  [37.5, 0.44],
  [42.5, 0.37],
  [47.5, 0.3],
];
// Excel Savings Calculator!M3:M13 cached values (2026-09-22 parity audit finding #3 — the
// site's prior curve kept COP flat at 0.8 through 32.5F, ramping 15F later than the workbook).
const BAS_VRF_COP = [
  [-2.5, 0.8],
  [2.5, 0.8],
  [7.5, 0.8],
  [12.5, 0.8],
  [17.5, 0.8],
  [22.5, 1.34],
  [27.5, 1.88],
  [32.5, 2.42],
  [37.5, 2.96],
  [42.5, 3.5],
  [47.5, 3.5],
];
// Real bin set from the Excel template's weather data (23 bins, 107.5F down to -2.5F) —
// see app/data/bas-weather-bins.js. Wider than the old synthetic 19-bin set, which never
// reached above 82.5F and silently dropped hot-climate hours (Phoenix, Brownsville, Dallas).
const BAS_TEMP_BINS = BAS_WEATHER_BINS.bins;
const BAS_MO = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

// Peak / non-peak / rebate rule of the BAS Savings Calc workbook (BAS Savings Calc Template.xlsm
// and the Multi Room Template, identical in both). One place for every constant:
//  - Peak cooling counts only Jun, Jul, Aug: Existing!BH10:BH12 and New!BH10:BH12 hold
//    =SUM(AF...) for those three months; BH5:BH9 and BH13:BH16 are hard-coded 0. (0-based months 5-7)
const BAS_PEAK_MONTHS = [5, 6, 7];
//  - Only temperature bins ABOVE 92.5F: Existing!AF118 =IF($A118>92.5, ...) and the matching AK cells.
const BAS_PEAK_MIN_BIN_F = 92.5;
//  - Rebate = peak kWh saved x 0.10 plus non-peak kWh saved x 0.04: Savings Calculator!V88
//    =$N$94*0.1, V89 =$N$95*0.04, V90 =SUM(V88:V89). No floor or cap anywhere in that chain.
const BAS_REBATE_PER_PEAK_KWH = 0.1;
const BAS_REBATE_PER_NONPEAK_KWH = 0.04;

// Weekly weight of weekday hour column `label` (1..24) in the workbook peak sum, Existing!AF / AK:
//   AF = 5/7 * ( SUMIFS(hours >= on  AND hours >= peakStart)            [I20 and BP23]
//              - SUMIFS(hours > min(off,peakEnd)-1 AND the BP24 test) ) [BQ24 and BP24]
// i.e. hour columns from max(on, peakStart) up, less hour columns from the second bound up.
// Existing!BP24 = IF(E21<BJ24, ">"&E21-1, ">"&BJ24-1): second bound = min(off, peakEnd).
// New!BP24 adds IF(E21<BJ23, ">="&BJ23, ...): second bound = max(peakStart, min(off, peakEnd)).
// Copied literally: a weekday schedule that ends before peak starts gives a NEGATIVE weight for
// the hours between, exactly as the workbook sums do.
function _bcPeakWeight(label, mfOn, mfOff, peakStart, peakEnd, isNewSheet) {
  const offOrPeakEnd = Math.min(mfOff, peakEnd);
  const firstFrom = Math.max(mfOn, peakStart);
  const secondFrom = isNewSheet ? Math.max(peakStart, offOrPeakEnd) : offOrPeakEnd;
  return (5 / 7) * ((label >= firstFrom ? 1 : 0) - (label >= secondFrom ? 1 : 0));
}
// Days per month of the typical weather year the bin hours describe (no leap day: 8,760 hours).
const BAS_MO_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

// Company-standard unoccupied heating setpoint default, by BAS Savings Calc heating source —
// reads the ONE setpoint default table (EM_SP_DEFAULTS.unocc, app/equipment-matrix.js; see
// docs/dashboardlogic.md project_default_setpoint_standards) instead of keeping its own copy of
// the same 55/60/65 numbers (2026-09-23 single-source fix). Occupied setpoints (70 heat / 74
// cool) and unoccupied cooling (85) are constant across heat sources — only unoccupied heat
// varies, so this is the only value that needs the heat-source branch. Falls back to the same
// literal numbers only if EM_SP_DEFAULTS hasn't loaded (defensive — never happens in the shipped
// page, equipment-matrix.js always loads alongside calculators.js).
// D-15 (2026-09-28): heat source -> the setpoint-standard row. 1/3 = gas, 4 = Both (gas + electric:
// the gas / hot-water plant sets the standard, so 55, not the heat-pump 65), 2 = electric reheat.
// (Electric unit heaters, VRF and heat pumps are 65 in the same table; they are chosen per zone from
// the Equipment Matrix, not from this single building-level heat source.)
function _bcUnoccHeatType(heatSrc) {
  return heatSrc === 2
    ? { key: 'electricReheat', name: 'electric reheat' }
    : { key: 'hydronic', name: 'gas or hot water heat' };
}
function _bcDefaultUnoccHeat(heatSrc) {
  return EM_SP_DEFAULTS.unocc[_bcUnoccHeatType(heatSrc).key].heat;
}
// Plain-words source label shown under a default-valued field (never claims building data).
function _bcDefaultUnoccHeatLabel(heatSrc) {
  return (
    'Default value: company standard for ' + _bcUnoccHeatType(heatSrc).name + ' (' + _bcDefaultUnoccHeat(heatSrc) +
    '°F), not from building data'
  );
}

function _bcInterp(curve, temp) {
  if (temp <= curve[0][0]) return curve[0][1];
  if (temp >= curve[curve.length - 1][0]) return curve[curve.length - 1][1];
  for (let i = 0; i < curve.length - 1; i++) {
    if (temp >= curve[i][0] && temp <= curve[i + 1][0]) {
      const f = (temp - curve[i][0]) / (curve[i + 1][0] - curve[i][0]);
      return curve[i][1] + f * (curve[i + 1][1] - curve[i][1]);
    }
  }
  return 0;
}

/* ── B. Weather Data — 16 cities, real typical-year bin data from the BAS Savings Calc
   Excel template (app/data/bas-weather-bins.js, generated by
   tools/generate-bas-weather-data.py from "Temperature Data" and "Humidity Data").
   Temperature and humidity are both real data — no synthetic generation, no empty
   humidity path. A manual CSV upload still overrides either one per project. */
const BAS_CITIES = Object.keys(BAS_WEATHER_BINS.cities)
  .map((k) => parseInt(k))
  .sort((a, b) => a - b)
  .map((id) => ({ id, name: BAS_WEATHER_BINS.cities[id].name }));

function _basCityWeather(cityIdx) {
  const c = BAS_WEATHER_BINS.cities[cityIdx];
  if (!c) return null;
  return { hourlyBins: c.temp, humidityBins: c.humidity, cityName: c.name };
}

/* ── C. Main UI Render ── */
function openBASCalc(projId) {
  const p = projects.find((x) => x.id === projId);
  if (!_calcTemplateContext) _calcTemplateContext = { projId, returnTo: 'sv' };
  const wrap =
    _calcTemplateContext.returnTo === 'ptab'
      ? document.getElementById('ptab-savings')
      : document.getElementById('svDetailWrap');
  if (!wrap) return;
  const hdrBtns = document.getElementById('svDetailHdrBtns');
  if (hdrBtns) hdrBtns.style.display = 'none';
  const bc = p?.basCalc || {};
  const bldgId = _calcTemplateContext.bldgId || null;

  // Auto-populate from the target building — runs on every open, not gated on
  // whether a basCalc object already exists. A prior all-or-nothing gate
  // (`!p?.basCalc`) meant any project that already had a basCalc — even one still
  // holding nothing but shipped defaults (sqft 0, Electric heat, 55/70 setpoints),
  // which is what most real projects had before this fix — never got auto-filled
  // again. Per-field resolution below protects real user edits instead. See
  // docs/dashboardlogic.md 2026-09-22 entry ("BAS Savings Calc real autofill fix").
  const auto = bldgId && typeof chCalcAutofillFields === 'function' ? chCalcAutofillFields(projId, bldgId) : null;

  // City best-effort match from the building address — BAS_CITIES/TMY city list is
  // BAS-calc-specific presentation data, so this stays local rather than in the
  // shared helper (no other calc template has a location field today).
  let autoCity = null;
  if (bldgId) {
    const bldg = typeof getUDBldg === 'function' ? getUDBldg(projId, bldgId) : null;
    if (bldg?.addr) {
      const addrLower = String(bldg.addr).toLowerCase();
      const match = BAS_CITIES.find((c) => {
        const cityName = c.name.split(',')[0].trim().toLowerCase();
        return cityName && addrLower.includes(cityName);
      });
      if (match) autoCity = { value: match.id, source: 'building address' };
    }
  }

  // Calibration (Section D): the baseline of THIS building's cooling, electric heating and gas heating, from
  // getEndUse (computations/end-use.js), the one reader of the building's HVAC Load Estimate. One rule for all
  // three fields (a typed value still wins in _bcResolve below). The load estimate is per building, so with no
  // building chosen nothing is filled. A zero end use (for example no electric heating) fills nothing.
  let autoCalCool = null,
    autoCalHeat = null,
    autoCalGas = null;
  if (bldgId) {
    const euFill = (endUse) => endUseFill(getEndUse(projId, bldgId, endUse));
    autoCalCool = euFill('cooling');
    autoCalHeat = euFill('heatingElectric');
    autoCalGas = euFill('heatingGas');
  }

  // A saved basCalc that exactly matches the old BAS Savings Calc Excel template's 22-value
  // placeholder set (see chIsLegacyCalcPlaceholderSave) is never a real user edit — treat those
  // 22 fields as never-saved so autofill/company-standard resolution runs instead of protecting
  // stale placeholder data as if it were a survey result.
  const _legacyPlaceholder = typeof chIsLegacyCalcPlaceholderSave === 'function' && chIsLegacyCalcPlaceholderSave(bc);

  // Resolve one field via the shared chResolveCalcField (app/calc-autofill.js): a
  // real prior user edit always wins (explicitly touched this session, or a saved
  // value that differs from the shipped default — evidence a human typed something).
  // Otherwise autofill wins when available; otherwise the shipped default is used
  // and flagged so the user knows it isn't building data.
  const touched = new Set(bc.__userTouched || []);
  const _bcResolve = (field, shippedDefault, autoResult) => {
    const savedValue =
      _legacyPlaceholder && typeof CH_LEGACY_CALC_PLACEHOLDERS === 'object' && field in CH_LEGACY_CALC_PLACEHOLDERS
        ? undefined
        : bc[field];
    return chResolveCalcField(savedValue, shippedDefault, autoResult, touched, field);
  };
  const _bcHintSpan = chCalcFieldHintHTML;

  const rSqft = _bcResolve('sqft', 0, auto?.sqft);
  const rHeatSrc = _bcResolve('heatSrc', 2, auto?.heatSrc);
  const rCity = _bcResolve('city', MS_WEATHER_CITY, autoCity);
  // Company-standard shipped defaults (occupied 70 heat / 74 cool, unoccupied cool 85, unoccupied
  // heat by heating source — see docs/dashboardlogic.md project_default_setpoint_standards): these
  // are placeholders shown only when no building/Set Points/Equipment Matrix data exists (flagged
  // by the "Default value (not from building data)" hint), never claimed as real survey data.
  const rExCoolOcc = _bcResolve('exCoolOcc', 74, auto?.exCoolOcc);
  const rExCoolUnocc = _bcResolve('exCoolUnocc', 85, auto?.exCoolUnocc);
  const rExHeatOcc = _bcResolve('exHeatOcc', 70, auto?.exHeatOcc);
  const rExHeatUnocc = _bcResolve('exHeatUnocc', _bcDefaultUnoccHeat(parseInt(rHeatSrc.value) || 2), auto?.exHeatUnocc);
  const rExMfOn = _bcResolve('exMfOn', 0, auto?.exMfOn);
  const rExMfOff = _bcResolve('exMfOff', 24, auto?.exMfOff);
  // Existing Saturday/Sunday occupied window (2026-09-24 fix): shipped default is now 0-0 (no
  // occupied hours — building closed) instead of the old 0-24 (occupied all day, no setback),
  // which is the exact "same as occupied, no setback, 24 hours" pattern that is not the company
  // standard and inflates the existing load. chCalcAutofillFields resolves a real value (also
  // 0-0, but sourced and not flagged as default) whenever an Effective Schedules import exists
  // for this building; a building with no import at all still shows the shipped default, now
  // correctly flagged "Default value (not from building data)" via the hint span below (it
  // previously had no hint at all).
  const rExSatOn = _bcResolve('exSatOn', 0, auto?.exSatOn);
  const rExSatOff = _bcResolve('exSatOff', 0, auto?.exSatOff);
  const rExSunOn = _bcResolve('exSunOn', 0, auto?.exSunOn);
  const rExSunOff = _bcResolve('exSunOff', 0, auto?.exSunOff);
  // Outside Air Shut Off When Unoccupied — no Equipment Matrix or import field measures this.
  // 2026-09-25 (Matt's decision): "just assume no outside air when unoccupied" — default is
  // 'yes', sourced as an assumption (Matt / company default), not measured building data.
  const rExOAShutoff = _bcResolve('exOAShutoff', 'yes', auto?.exOAShutoff);
  if (rExHeatUnocc.hint && rExHeatUnocc.hint.indexOf('Default value') === 0)
    rExHeatUnocc.hint = _bcDefaultUnoccHeatLabel(parseInt(rHeatSrc.value) || 2);
  const rCalCoolKwh = _bcResolve('calCoolKwh', '', autoCalCool);
  const rCalHeatKwh = _bcResolve('calHeatKwh', '', autoCalHeat);
  if (rCalHeatKwh.hint && rCalHeatKwh.hint.indexOf('Default value') === 0)
    rCalHeatKwh.hint = 'Electric heating is not separated by the baseload method. Enter a value, or save an HVAC Load Estimate.';
  const rCalHeatGas = _bcResolve('calHeatGas', '', autoCalGas);

  // Proposed Conditions (2026-09-23): chCalcAutofillFields always returns a company-standard
  // value for these (isDefault:false — see its header comment), so every field below resolves
  // to real data or a company standard, never the bare "no data" flag Existing Conditions can
  // show. Weekend schedule (Sat/Sun) is always company-standard unoccupied (0/0) — no per-
  // building weekend source exists.
  const rNewHeatOcc = _bcResolve('newHeatOcc', 70, auto?.newHeatOcc);
  const rNewCoolOcc = _bcResolve('newCoolOcc', 74, auto?.newCoolOcc);
  const rNewHeatUnocc = _bcResolve(
    'newHeatUnocc',
    _bcDefaultUnoccHeat(parseInt(rHeatSrc.value) || 2),
    auto?.newHeatUnocc,
  );
  if (rNewHeatUnocc.hint && rNewHeatUnocc.hint.indexOf('Default value') === 0)
    rNewHeatUnocc.hint = _bcDefaultUnoccHeatLabel(parseInt(rHeatSrc.value) || 2);
  const rNewCoolUnocc = _bcResolve('newCoolUnocc', 85, auto?.newCoolUnocc);
  const rNewMfOn = _bcResolve('newMfOn', 6, auto?.newMfOn);
  const rNewMfOff = _bcResolve('newMfOff', 17, auto?.newMfOff);
  const rNewSatOn = _bcResolve('newSatOn', 0, auto?.newSatOn);
  const rNewSatOff = _bcResolve('newSatOff', 0, auto?.newSatOff);
  const rNewSunOn = _bcResolve('newSunOn', 0, auto?.newSunOn);
  const rNewSunOff = _bcResolve('newSunOff', 0, auto?.newSunOff);
  const rNewOAShutoff = _bcResolve('newOAShutoff', 'yes', auto?.newOAShutoff);

  const sqft = rSqft.value || p?.sqft || 0;
  const cityOpts = BAS_CITIES.map(
    (c) => `<option value="${c.id}" ${rCity.value == c.id ? 'selected' : ''}>${c.name}</option>`,
  ).join('');
  const hasMsr = !!_calcTemplateContext?.targetMeasureId;
  const msrLabel = hasMsr
    ? (() => {
        const sd = getProjSavingsData(projId);
        const m = sd.measures.find((x) => x.id === _calcTemplateContext.targetMeasureId);
        return '#' + (m?.msrNum || '?');
      })()
    : '';

  wrap.innerHTML = `
        <div style="padding:20px;overflow-y:auto;flex:1" id="bc-main-wrap">
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:20px;flex-wrap:wrap">
            <button class="btn btn-ghost btn-sm" onclick="openCalcTemplates(${projId},'${_calcTemplateContext.returnTo}')">← Templates</button>
            <h2 style="font-size:18px;font-weight:700;margin:0">🏢 Building Automation System Savings Calc</h2>
            <div style="flex:1"></div>
            <button class="btn btn-ghost btn-sm" onclick="bcSaveInputs(${projId})">💾 Save</button>
            <button class="btn btn-ghost btn-sm" id="bc-use-em-btn">📥 Use Equipment Matrix Data</button>
            <button class="btn btn-ghost btn-sm" id="bc-setpoint-export-btn">📤 Setpoint Export</button>
            ${
              hasMsr
                ? `<button class="btn btn-em btn-sm" onclick="bcApplyToMeasure(${projId})">⚡ Apply to Measure ${msrLabel}</button>`
                : `<button class="btn btn-em btn-sm" onclick="bcAddAsMeasure(${projId})">+ Add as Savings Measure</button>`
            }
          </div>

          <!-- SUMMARY KPIs -->
          <div id="bc-summary" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:16px">
            <div class="card" style="padding:14px;text-align:center;background:var(--s1)">
              <div style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:1px">Annual kWh Savings</div>
              <div style="font-size:22px;font-weight:700;font-family:var(--mono);color:var(--em);margin-top:4px" id="bc-kpi-kwh">—</div>
            </div>
            <div class="card" style="padding:14px;text-align:center;background:var(--s1)">
              <div style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:1px">Heating Gas Savings</div>
              <div style="font-size:22px;font-weight:700;font-family:var(--mono);color:var(--amber);margin-top:4px" id="bc-kpi-gas">—</div>
            </div>
            <div class="card" style="padding:14px;text-align:center;background:var(--s1)">
              <div style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:1px">Cooling kWh Saved</div>
              <div style="font-size:22px;font-weight:700;font-family:var(--mono);color:var(--em2);margin-top:4px" id="bc-kpi-cool">—</div>
            </div>
            <div class="card" id="bc-rebate-card" style="padding:14px;text-align:center;background:var(--s1);display:${bc.showRebate ? '' : 'none'}">
              <div style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:1px">Evergy Rebate (estimate)</div>
              <div style="font-size:22px;font-weight:700;font-family:var(--mono);color:var(--green);margin-top:4px" id="bc-kpi-rebate">—</div>
            </div>
          </div>

          <!-- A — BUILDING & EQUIPMENT -->
          <div class="card" style="margin-bottom:14px">
            <div class="card-hdr"><span class="card-title">A — Building &amp; Equipment</span></div>
            <div style="padding:14px">
              <div class="f3">
                <div class="fg"><label class="fl">Building Square Feet</label><input class="fi bc-inp" id="bc-sqft" type="number" value="${_escHtml(sqft)}" placeholder="e.g. 50000">${_bcHintSpan(rSqft.hint)}</div>
                <div class="fg"><label class="fl">Heating Source</label><select class="fs bc-inp" id="bc-heatSrc">
                  <option value="1" ${rHeatSrc.value == 1 ? 'selected' : ''}>1 — Gas (Thousand Cubic Feet)</option>
                  <option value="2" ${rHeatSrc.value == 2 ? 'selected' : ''}>2 — Electric (kWh)</option>
                  <option value="3" ${rHeatSrc.value == 3 ? 'selected' : ''}>3 — Gas (Therms)</option>
                  <option value="4" ${rHeatSrc.value == 4 ? 'selected' : ''}>4 — Both (Electric + Gas)</option>
                </select>${_bcHintSpan(rHeatSrc.hint)}</div>
                <div class="fg"><label class="fl">Percent of Variable Refrigerant Flow kWh</label><input class="fi bc-inp" id="bc-vrfPct" type="number" value="${_escHtml(bc.vrfPct || 0)}" min="0" max="100" step="1"></div>
              </div>
              <div style="display:grid;grid-template-columns:repeat(3,1fr) repeat(3,auto);gap:10px;margin-top:8px;align-items:end">
                <div class="fg"><label class="fl">Cooling Efficiency (kW per Ton)</label><input class="fi bc-inp" id="bc-coolEff" type="number" step="0.01" value="${_escHtml(bc.coolEff || 0.86)}"></div>
                <div class="fg"><label class="fl">Gas Furnace Efficiency (Annual Fuel Utilization Efficiency)</label><input class="fi bc-inp" id="bc-afue" type="number" step="0.01" value="${_escHtml(bc.afue || 0.8)}"></div>
                <div class="fg"><label class="fl">Electric Heating Efficiency (Coefficient of Performance)</label><input class="fi bc-inp" id="bc-elecCOP" type="number" step="0.1" value="${_escHtml(bc.elecCOP || 1.0)}"></div>
                <div class="fg"><label class="fl">Humidity Setpoint (pounds of water per pound of dry air)</label><input class="fi bc-inp" id="bc-humRatioSP" type="number" step="0.0001" value="${_escHtml(bc.humRatioSP || 0.0082)}"></div>
                <div style="text-align:center;padding:6px 10px;background:var(--s3);border-radius:7px;border:1px solid var(--border)">
                  <div style="font-size:9px;color:var(--text3);text-transform:uppercase">Maximum Tons</div>
                  <div style="font-size:14px;font-weight:700;font-family:var(--mono);color:var(--em2)" id="bc-dispTons">—</div>
                </div>
                <div style="text-align:center;padding:6px 10px;background:var(--s3);border-radius:7px;border:1px solid var(--border)">
                  <div style="font-size:9px;color:var(--text3);text-transform:uppercase">Maximum Heating (thousand British Thermal Units per hour)</div>
                  <div style="font-size:14px;font-weight:700;font-family:var(--mono);color:var(--amber)" id="bc-dispMbtu">—</div>
                </div>
                <div style="text-align:center;padding:6px 10px;background:var(--s3);border-radius:7px;border:1px solid var(--border)">
                  <div style="font-size:9px;color:var(--text3);text-transform:uppercase">Outside Air Cubic Feet per Minute</div>
                  <div style="font-size:14px;font-weight:700;font-family:var(--mono);color:var(--text2)" id="bc-dispCfm">—</div>
                </div>
              </div>
            </div>
          </div>

          <!-- B — LOCATION & WEATHER -->
          <div class="card" style="margin-bottom:14px">
            <div class="card-hdr"><span class="card-title">B — Location &amp; Weather Data</span>
              <div style="display:flex;align-items:center;gap:8px">
                <select class="fs bc-inp" id="bc-city" style="width:200px;font-size:11px">${cityOpts}</select>
              </div>
            </div>
            <div style="padding:0 14px 4px">${_bcHintSpan(rCity.hint)}</div>
            <div style="padding:14px;display:flex;align-items:center;gap:16px;flex-wrap:wrap">
              <div style="font-size:12px;color:var(--text2)" id="bc-weatherStatus">${bc.weatherOverride ? 'Weather: uploaded data (' + bc.weatherOverride.rowsParsed + ' rows)' : 'Weather: typical-year data from the Building Automation System Savings Calc template'}</div>
              <label class="btn btn-ghost btn-sm" style="cursor:pointer">
                🌡️ Temperature CSV
                <input type="file" accept=".csv,.txt" id="bc-weatherUpload" style="display:none" onchange="_bcHandleCSV(this,${projId})">
              </label>
              <label class="btn btn-ghost btn-sm" style="cursor:pointer">
                💧 Humidity CSV
                <input type="file" accept=".csv,.txt" id="bc-humidityUpload" style="display:none" onchange="_bcHandleHumidityCSV(this,${projId})">
              </label>
              <div style="font-size:11px;color:var(--text3)" id="bc-humidityStatus">${bc.humidityOverride ? 'Humidity data: uploaded (' + bc.humidityOverride.rowsParsed + ' rows)' : 'Humidity data: included'}</div>
              ${bc.weatherOverride ? `<button class="btn btn-ghost btn-sm" onclick="_bcClearWeather(${projId})">✕ Clear</button>` : ''}
            </div>
          </div>

          <!-- C — OPERATING CONDITIONS -->
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:14px">
            <!-- EXISTING -->
            <div class="card">
              <div class="card-hdr"><span class="card-title" style="color:var(--amber)">Existing Conditions</span></div>
              <div style="padding:14px">
                <div class="f2">
                  <div class="fg"><label class="fl">Occupied Cooling Setpoint (°F)</label><input class="fi bc-inp" id="bc-exCoolOcc" type="number" value="${_escHtml(rExCoolOcc.value)}">${_bcHintSpan(rExCoolOcc.hint)}</div>
                  <div class="fg"><label class="fl">Unoccupied Cooling Setpoint (°F)</label><input class="fi bc-inp" id="bc-exCoolUnocc" type="number" value="${_escHtml(rExCoolUnocc.value)}">${_bcHintSpan(rExCoolUnocc.hint)}</div>
                </div>
                <div class="f2">
                  <div class="fg"><label class="fl">Occupied Heating Setpoint (°F)</label><input class="fi bc-inp" id="bc-exHeatOcc" type="number" value="${_escHtml(rExHeatOcc.value)}">${_bcHintSpan(rExHeatOcc.hint)}</div>
                  <div class="fg"><label class="fl">Unoccupied Heating Setpoint (°F)</label><input class="fi bc-inp" id="bc-exHeatUnocc" type="number" value="${_escHtml(rExHeatUnocc.value)}">${_bcHintSpan(rExHeatUnocc.hint)}</div>
                </div>
                <div class="fg"><label class="fl">Outside Air Shut Off When Unoccupied?</label><select class="fs bc-inp" id="bc-exOAShutoff">
                  <option value="no" ${(rExOAShutoff.value || 'no') === 'no' ? 'selected' : ''}>No</option>
                  <option value="yes" ${rExOAShutoff.value === 'yes' ? 'selected' : ''}>Yes</option>
                </select>${_bcHintSpan(rExOAShutoff.hint)}</div>
                <div style="font-size:11px;font-weight:600;color:var(--text2);margin:10px 0 6px;text-transform:uppercase;letter-spacing:1px">Schedule (24-Hour)</div>
                <div class="f2">
                  <div class="fg"><label class="fl">Monday–Friday Start</label><input class="fi bc-inp" id="bc-exMfOn" type="number" min="0" max="24" value="${_escHtml(rExMfOn.value)}">${_bcHintSpan(rExMfOn.hint)}</div>
                  <div class="fg"><label class="fl">Monday–Friday Stop</label><input class="fi bc-inp" id="bc-exMfOff" type="number" min="0" max="24" value="${_escHtml(rExMfOff.value)}">${_bcHintSpan(rExMfOff.hint)}</div>
                </div>
                <div class="f2">
                  <div class="fg"><label class="fl">Saturday Start</label><input class="fi bc-inp" id="bc-exSatOn" type="number" min="0" max="24" value="${_escHtml(rExSatOn.value)}">${_bcHintSpan(rExSatOn.hint)}</div>
                  <div class="fg"><label class="fl">Saturday Stop</label><input class="fi bc-inp" id="bc-exSatOff" type="number" min="0" max="24" value="${_escHtml(rExSatOff.value)}">${_bcHintSpan(rExSatOff.hint)}</div>
                </div>
                <div class="f2">
                  <div class="fg"><label class="fl">Sunday Start</label><input class="fi bc-inp" id="bc-exSunOn" type="number" min="0" max="24" value="${_escHtml(rExSunOn.value)}">${_bcHintSpan(rExSunOn.hint)}</div>
                  <div class="fg"><label class="fl">Sunday Stop</label><input class="fi bc-inp" id="bc-exSunOff" type="number" min="0" max="24" value="${_escHtml(rExSunOff.value)}">${_bcHintSpan(rExSunOff.hint)}</div>
                </div>
              </div>
            </div>
            <!-- NEW -->
            <div class="card">
              <div class="card-hdr"><span class="card-title" style="color:var(--em)">New (Proposed) Conditions</span></div>
              <div style="padding:14px">
                <div class="f2">
                  <div class="fg"><label class="fl">Occupied Cooling Setpoint (°F)</label><input class="fi bc-inp" id="bc-newCoolOcc" type="number" value="${_escHtml(rNewCoolOcc.value)}">${_bcHintSpan(rNewCoolOcc.hint)}</div>
                  <div class="fg"><label class="fl">Unoccupied Cooling Setpoint (°F)</label><input class="fi bc-inp" id="bc-newCoolUnocc" type="number" value="${_escHtml(rNewCoolUnocc.value)}">${_bcHintSpan(rNewCoolUnocc.hint)}</div>
                </div>
                <div class="f2">
                  <div class="fg"><label class="fl">Occupied Heating Setpoint (°F)</label><input class="fi bc-inp" id="bc-newHeatOcc" type="number" value="${_escHtml(rNewHeatOcc.value)}">${_bcHintSpan(rNewHeatOcc.hint)}</div>
                  <div class="fg"><label class="fl">Unoccupied Heating Setpoint (°F)</label><input class="fi bc-inp" id="bc-newHeatUnocc" type="number" value="${_escHtml(rNewHeatUnocc.value)}">${_bcHintSpan(rNewHeatUnocc.hint)}</div>
                </div>
                <div class="fg"><label class="fl">Outside Air Shut Off When Unoccupied?</label><select class="fs bc-inp" id="bc-newOAShutoff">
                  <option value="no" ${(rNewOAShutoff.value || 'yes') === 'no' ? 'selected' : ''}>No</option>
                  <option value="yes" ${(rNewOAShutoff.value || 'yes') === 'yes' ? 'selected' : ''}>Yes</option>
                </select>${_bcHintSpan(rNewOAShutoff.hint)}</div>
                <div style="font-size:11px;font-weight:600;color:var(--text2);margin:10px 0 6px;text-transform:uppercase;letter-spacing:1px">Schedule (24-Hour)</div>
                <div class="f2">
                  <div class="fg"><label class="fl">Monday–Friday Start</label><input class="fi bc-inp" id="bc-newMfOn" type="number" min="0" max="24" value="${_escHtml(rNewMfOn.value)}">${_bcHintSpan(rNewMfOn.hint)}</div>
                  <div class="fg"><label class="fl">Monday–Friday Stop</label><input class="fi bc-inp" id="bc-newMfOff" type="number" min="0" max="24" value="${_escHtml(rNewMfOff.value)}">${_bcHintSpan(rNewMfOff.hint)}</div>
                </div>
                <div class="f2">
                  <div class="fg"><label class="fl">Saturday Start</label><input class="fi bc-inp" id="bc-newSatOn" type="number" min="0" max="24" value="${_escHtml(rNewSatOn.value)}">${_bcHintSpan(rNewSatOn.hint)}</div>
                  <div class="fg"><label class="fl">Saturday Stop</label><input class="fi bc-inp" id="bc-newSatOff" type="number" min="0" max="24" value="${_escHtml(rNewSatOff.value)}">${_bcHintSpan(rNewSatOff.hint)}</div>
                </div>
                <div class="f2">
                  <div class="fg"><label class="fl">Sunday Start</label><input class="fi bc-inp" id="bc-newSunOn" type="number" min="0" max="24" value="${_escHtml(rNewSunOn.value)}">${_bcHintSpan(rNewSunOn.hint)}</div>
                  <div class="fg"><label class="fl">Sunday Stop</label><input class="fi bc-inp" id="bc-newSunOff" type="number" min="0" max="24" value="${_escHtml(rNewSunOff.value)}">${_bcHintSpan(rNewSunOff.hint)}</div>
                </div>
              </div>
            </div>
          </div>

          <!-- D — CALIBRATION -->
          <div class="card" style="margin-bottom:14px">
            <div class="card-hdr"><span class="card-title">D — Calibration (Match to Utility Analysis)</span></div>
            <div style="padding:14px">
              <div style="font-size:11px;color:var(--text2);margin-bottom:10px">Enter actual annual energy from utility analysis. Leave blank to skip calibration (factor = 1.0).</div>
              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;align-items:end">
                <div class="fg"><label class="fl">Existing Cooling kWh (from Utility Analysis)</label><input class="fi bc-inp" id="bc-calCoolKwh" type="number" value="${_escHtml(rCalCoolKwh.value)}">${_bcHintSpan(rCalCoolKwh.hint)}</div>
                <div class="fg"><label class="fl">Existing Heating kWh (from Utility Analysis)</label><input class="fi bc-inp" id="bc-calHeatKwh" type="number" value="${_escHtml(rCalHeatKwh.value)}">${_bcHintSpan(rCalHeatKwh.hint)}</div>
                ${
                  parseInt(rHeatSrc.value) === 1 || parseInt(rHeatSrc.value) === 3 || parseInt(rHeatSrc.value) === 4
                    ? `<div class="fg"><label class="fl">Existing Heating Gas — ${parseInt(rHeatSrc.value) === 1 ? 'Thousand Cubic Feet' : 'Therms'} (from Utility Analysis)</label><input class="fi bc-inp" id="bc-calHeatGas" type="number" value="${_escHtml(rCalHeatGas.value)}">${_bcHintSpan(rCalHeatGas.hint)}<div style="font-size:9px;color:var(--text3);margin-top:2px">${parseInt(rHeatSrc.value) === 4 ? 'Splits combined "Both" heating between kWh and gas by share of load' : 'Calibrates the existing gas heating estimate to match utility analysis'}</div></div>`
                    : ''
                }
                <div style="text-align:center;padding:8px;background:var(--s3);border-radius:7px;border:1px solid var(--border)">
                  <div style="font-size:9px;color:var(--text3);text-transform:uppercase">Cooling Adjustment Factor</div>
                  <div style="font-size:14px;font-weight:700;font-family:var(--mono);color:var(--em2)" id="bc-adjCool">1.000</div>
                </div>
                <div style="text-align:center;padding:8px;background:var(--s3);border-radius:7px;border:1px solid var(--border)">
                  <div style="font-size:9px;color:var(--text3);text-transform:uppercase">Heating Adjustment Factor</div>
                  <div style="font-size:14px;font-weight:700;font-family:var(--mono);color:var(--amber)" id="bc-adjHeat">1.000</div>
                </div>
              </div>
              <div id="bc-coolAdjWarn" style="display:none;margin-top:10px;background:var(--warn-dim);border:1px solid var(--warn);border-radius:8px;padding:10px 14px;font-size:12px;color:var(--warn)">
                The cooling kWh entered is lower than the outside air cooling alone. Check the cooling kWh.
              </div>
            </div>
          </div>

          <!-- E — PEAK DEMAND -->
          <div class="card" style="margin-bottom:14px">
            <div class="card-hdr"><span class="card-title">E — Peak Demand Hours</span></div>
            <div style="padding:14px">
              <div class="f2" style="max-width:400px">
                <div class="fg"><label class="fl">Peak Start (24-hour)</label><input class="fi bc-inp" id="bc-peakStart" type="number" min="0" max="23" value="${bc.peakStart ?? 16}"></div>
                <div class="fg"><label class="fl">Peak End (24-hour)</label><input class="fi bc-inp" id="bc-peakEnd" type="number" min="1" max="24" value="${bc.peakEnd ?? 18}"></div>
              </div>
              <label style="display:flex;align-items:center;gap:6px;margin-top:10px;font-size:11px;color:var(--text2)">
                <input type="checkbox" id="bc-showRebate" ${bc.showRebate ? 'checked' : ''}>
                Show Evergy Rebate estimate (informational only — not included in savings totals)
              </label>
            </div>
          </div>

          <!-- F — RESULTS -->
          <div class="card" style="margin-bottom:14px">
            <div class="card-hdr"><span class="card-title">F — Results</span></div>
            <div style="padding:14px;overflow-x:auto" id="bc-results">
              <div style="text-align:center;padding:40px;color:var(--text3);font-size:13px">Enter building square footage above to calculate savings...</div>
            </div>
          </div>

        </div>`;

  // Attach live-calc listeners — also marks the field as user-touched so a future
  // open never lets autofill silently overwrite an edit the user just made, even
  // before they click Save.
  wrap.querySelectorAll('.bc-inp').forEach((inp) => {
    const field = inp.id.replace(/^bc-/, '');
    inp.addEventListener('input', () => {
      _bcMarkTouched(projId, field);
      _bcLiveCalc(projId);
    });
    inp.addEventListener('change', () => {
      _bcMarkTouched(projId, field);
      _bcLiveCalc(projId);
    });
  });
  // Setpoint export button — bound here (not an inline onclick) so the building id
  // stays a real JS value and never round-trips through an HTML attribute string.
  document.getElementById('bc-setpoint-export-btn')?.addEventListener('click', () => {
    emOpenSetpointExportDialog(projId, _calcTemplateContext.bldgId || null);
  });
  document.getElementById('bc-use-em-btn')?.addEventListener('click', () => {
    bcUseEquipmentMatrixData(projId);
  });
  document.getElementById('bc-showRebate')?.addEventListener('change', _bcToggleRebateVisibility);
  // Heating Source changes which fields Section D and the unoccupied-heat default need (the
  // gas-calibration input only applies to heatSrc 4 "Both") — those are baked into the HTML at
  // render time, not live-updated by _bcDoCalc (which only rewrites the results panel and KPI
  // text), so a plain recalc would leave a stale field set showing. Save first so no unsaved
  // edit in another field is lost, then fully re-render.
  document.getElementById('bc-heatSrc')?.addEventListener('change', () => {
    bcSaveInputs(projId);
    openBASCalc(projId);
  });
  _bcToggleRebateVisibility();
  // What every field shows now, so Save can tell what the user changed.
  _bcInitial = _calcFormSnapshot('[id^="bc-"]');
  _bcLiveCalc(projId);
}

// Shows/hides the Utility E rebate KPI card and detail breakdown based on the "Show Utility E
// Rebate" checkbox (Section E). Off by default (item 5ap) — the rebate estimate is informational
// only and must never be implied as part of the savings totals shown to a client, so it stays
// out of sight unless someone deliberately opts in.
function _bcToggleRebateVisibility() {
  const show = document.getElementById('bc-showRebate')?.checked;
  const card = document.getElementById('bc-rebate-card');
  if (card) card.style.display = show ? '' : 'none';
  const detail = document.getElementById('bc-rebate-detail');
  if (detail) detail.style.display = show ? '' : 'none';
}

function _bcMarkTouched(projId, field) {
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  if (!p.basCalc) p.basCalc = {};
  if (!Array.isArray(p.basCalc.__userTouched)) p.basCalc.__userTouched = [];
  if (!p.basCalc.__userTouched.includes(field)) p.basCalc.__userTouched.push(field);
}

/* ── D. Calculation Engine ── */
let _bcCalcTimer = null;
function _bcLiveCalc(projId) {
  clearTimeout(_bcCalcTimer);
  _bcCalcTimer = setTimeout(() => _bcDoCalc(projId), 150);
}

function _bcGv(id) {
  const e = document.getElementById(id);
  if (!e) return 0;
  if (e.tagName === 'SELECT') return e.value;
  return parseFloat(e.value) || 0;
}

// Calibration factor (Excel goal seek on Savings Calculator!K50 cooling / K46 heating): solve
// totalFn(adj) = target for adj. totalFn never decreases as adj grows, so bisection converges.
// When even adj = 0 (outside air alone) is at or above the target, no non-negative factor
// reaches it and 0 is returned.
function _bcSolveAdj(totalFn, target) {
  if (totalFn(0) >= target) return 0;
  let lo = 0,
    hi = 1;
  for (let i = 0; i < 60 && totalFn(hi) < target; i++) hi *= 2;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (totalFn(mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function _bcDoCalc(projId) {
  const p = projects.find((x) => x.id === projId);
  if (!p) return;

  const sqft = _bcGv('bc-sqft');
  const heatSrc = parseInt(_bcGv('bc-heatSrc')) || 2;
  const vrfPct = (_bcGv('bc-vrfPct') || 0) / 100;
  const coolEff = _bcGv('bc-coolEff') || 0.86;
  const afue = _bcGv('bc-afue') || 0.8;
  const elecCOP = _bcGv('bc-elecCOP') || 1.0;
  const cityIdx = parseInt(_bcGv('bc-city')) || MS_WEATHER_CITY;

  const exCoolOcc = _bcGv('bc-exCoolOcc');
  const exCoolUnocc = _bcGv('bc-exCoolUnocc');
  const exHeatOcc = _bcGv('bc-exHeatOcc');
  const exHeatUnocc = _bcGv('bc-exHeatUnocc');
  const exOAShutoff = document.getElementById('bc-exOAShutoff')?.value === 'yes';
  const exMfOn = _bcGv('bc-exMfOn'),
    exMfOff = _bcGv('bc-exMfOff');
  const exSatOn = _bcGv('bc-exSatOn'),
    exSatOff = _bcGv('bc-exSatOff');
  const exSunOn = _bcGv('bc-exSunOn'),
    exSunOff = _bcGv('bc-exSunOff');

  const newCoolOcc = _bcGv('bc-newCoolOcc');
  const newCoolUnocc = _bcGv('bc-newCoolUnocc');
  const newHeatOcc = _bcGv('bc-newHeatOcc');
  const newHeatUnocc = _bcGv('bc-newHeatUnocc');
  const newOAShutoff = document.getElementById('bc-newOAShutoff')?.value === 'yes';
  const newMfOn = _bcGv('bc-newMfOn'),
    newMfOff = _bcGv('bc-newMfOff');
  const newSatOn = _bcGv('bc-newSatOn'),
    newSatOff = _bcGv('bc-newSatOff');
  const newSunOn = _bcGv('bc-newSunOn'),
    newSunOff = _bcGv('bc-newSunOff');

  const calCoolKwh = _bcGv('bc-calCoolKwh');
  const calHeatKwh = _bcGv('bc-calHeatKwh');
  const calHeatGas = _bcGv('bc-calHeatGas');
  const peakStart = _bcGv('bc-peakStart');
  const peakEnd = _bcGv('bc-peakEnd');
  const humRatioSP = _bcGv('bc-humRatioSP') || 0.0082;

  // "Both (Electric + Gas)" (heatSrc 4) splits one combined heating load into a kWh share and
  // a gas share by %GasHeat, matching Excel Savings Calculator!O39 (=IFERROR(K43/K44,0), where
  // K42 is the existing electric-heating calibration kWh and K43 is the existing gas-heating
  // calibration input in Therms) — 2026-09-22 parity audit finding #1, previously the site routed
  // 100% of "Both" heating into kWh and never produced a gas savings number for that heat source.
  // THERMS_PER_KWH (computations/physics.js) converts the kWh calibration figure to the same therm basis as the Therms input
  // before taking the gas share of the combined total; falls back to 0 (all-kWh, today's
  // behavior) when no gas calibration figure has been entered.
  const pctGasHeat = heatSrc === 4 && calHeatGas > 0 ? calHeatGas / (calHeatKwh * THERMS_PER_KWH + calHeatGas) : 0;

  const maxTons = sqft / 300;
  const maxMbtu = (sqft * 30) / 1000;
  const oaCfm = sqft * 0.1;
  const el = (id) => document.getElementById(id);
  if (el('bc-dispTons')) el('bc-dispTons').textContent = maxTons ? maxTons.toFixed(1) : '—';
  if (el('bc-dispMbtu')) el('bc-dispMbtu').textContent = maxMbtu ? maxMbtu.toFixed(1) : '—';
  if (el('bc-dispCfm')) el('bc-dispCfm').textContent = oaCfm ? Math.round(oaCfm).toLocaleString() : '—';

  if (!sqft) {
    _bcRenderEmpty();
    return;
  }

  const weather = p.basCalc?.weatherOverride || _basCityWeather(cityIdx);
  if (el('bc-weatherStatus')) {
    el('bc-weatherStatus').textContent = p.basCalc?.weatherOverride
      ? 'Weather: uploaded data (' + p.basCalc.weatherOverride.rowsParsed + ' rows)'
      : weather
        ? 'Weather: typical-year data from the Building Automation System Savings Calc template (' +
          weather.cityName +
          ')'
        : 'Weather: no data available for this location — select a different city or upload a temperature CSV';
  }
  if (!weather) {
    _bcRenderEmpty();
    return;
  }
  const humBins = p.basCalc?.humidityOverride?.hourlyBins || weather.humidityBins || null;
  if (el('bc-humidityStatus')) {
    el('bc-humidityStatus').textContent = p.basCalc?.humidityOverride
      ? 'Humidity data: uploaded (' + p.basCalc.humidityOverride.rowsParsed + ' rows)'
      : humBins
        ? 'Humidity data: included'
        : 'Humidity data: not available for this location — upload a humidity CSV to include latent load';
  }
  const hb = weather.hourlyBins;

  // D-14 hour convention = the BAS Savings Calc workbook (the oracle): its 24 hour columns are
  // labelled 1..24 (label = h + 1, h = 0..23) and an hour is occupied when on <= label <= off
  // (both ends inclusive). Weather-bin hour h therefore counts as occupied for on <= h+1 <= off,
  // i.e. one hour longer per day than the old [on, off) rule. on === off stays "never occupied"
  // (the 0-0 closed-weekend entry). Wrapped windows (on > off) use the same inclusive labels.
  function isOcc(h, on, off) {
    if (on === off) return false;
    const label = h + 1;
    return on < off ? label >= on && label <= off : label >= on || label <= off;
  }

// ── Workbook model (BAS Savings Calc Template.xlsm, Existing and New sheets) — D-14 / E-BAS-3 ──
// One cell per (month, temperature bin, hour). Each cell carries
//   b = setback load per unit of calibration factor (ton-hours x kW/ton for cooling, MBtu for heating),
//   o = outside-air load in the same unit, w = share of the week that hour is in this block
//       (occupied block: 5/7 + 1/7 + 1/7 by day type; unoccupied block: the rest).
// Workbook rule per cell: net = MAX(factor * b - o, 0)  (Existing!D106 = MAX(load - D579/12, 0)),
// then the outside-air load is added back in full (Existing!AJ = eff * OA / 12; heating AK).
// Unoccupied cells use the OUTSIDE AIR AT THE UNOCCUPIED SETPOINT (D816 / D744), and that
// unoccupied OA is added back only when outside air is NOT shut off when unoccupied.
// Season split is fixed in the workbook: cooling is May-Oct only, heating is Nov-Apr only
// (the other months' cells are hard-coded 0 on the Existing and New sheets).
// Load percent is a STEP table keyed on the 5-degree row (VLOOKUP approximate match), not
// interpolated at the bin midpoint. The calibration factor is solved by bisection on the whole
// model (Excel goal seek on Savings Calculator!K50 / K46).
const isCoolMo = (m) => m >= 4 && m <= 9;
const mkList = () => ({
  cells: [],
  add: new Array(12).fill(0),
  pkCells: [],
  addPk: new Array(12).fill(0),
  load: 0,
});
const exCool = mkList(),
  newCool = mkList(),
  exHeat = mkList(),
  newHeat = mkList();
const coolStepRow = (t) => {
  let r = -1;
  for (let i = 0; i < BAS_COOL_CURVE.length; i++)
    if (BAS_COOL_CURVE[i][0] <= t) r = i;
  return r;
};
const humFor = (m, bi, h) =>
  humBins && humBins[m] && humBins[m][bi] ? (humBins[m][bi][h] || 0) / 7000 : 0;
const coolOAMbtu = (binTemp, sp, hum) =>
  ((binTemp > sp ? SENSIBLE_HEAT_FACTOR * oaCfm * (binTemp - sp) : 0) +
    (hum > humRatioSP ? 4840 * oaCfm * (hum - humRatioSP) : 0)) /
  1000;
const heatOAMbtu = (binTemp, sp) =>
  binTemp < sp ? (SENSIBLE_HEAT_FACTOR * oaCfm * (sp - binTemp)) / 1000 : 0;
// pw = peak weight of the cell (_bcPeakWeight, occupied cooling cells only; 0 otherwise). Peak
// cells are kept apart from the all-hours cells because the workbook peak sum (Existing!AF)
// weights hours by its own rule, not by the occupied share w.
const pushCell = (list, m, b, o, w, pw) => {
  if (pw) {
    list.pkCells.push({ m, b, o, w: pw });
    list.addPk[m] += pw * o;
  }
  if (w <= 0) return;
  list.cells.push({ m, b, o, w });
  list.load += b * w;
};

for (let m = 0; m < 12; m++) {
  for (let bi = 0; bi < BAS_TEMP_BINS.length; bi++) {
    const binTemp = BAS_TEMP_BINS[bi];

    // Cooling (May-Oct): load from the step row of this bin; none below the first row (55F).
    let exOccCoolTons = 0,
      exUnoccCoolTons = 0,
      newOccCoolTons = 0,
      newUnoccCoolTons = 0;
    if (isCoolMo(m)) {
      const ri = coolStepRow(binTemp);
      if (ri >= 0) {
        const stepT = BAS_COOL_CURVE[ri][0];
        const full = maxTons * BAS_COOL_CURVE[ri][1];
        exOccCoolTons = exCoolOcc - 10 >= stepT ? 0 : full;
        exUnoccCoolTons =
          exCoolUnocc >= stepT
            ? 0
            : stepT - exCoolOcc === 0
              ? exOccCoolTons
              : ((stepT - exCoolUnocc) / (stepT - exCoolOcc)) * exOccCoolTons;
        newOccCoolTons =
          newCoolOcc - 10 >= stepT
            ? 0
            : stepT - exCoolOcc + 10 === 0
              ? full
              : (full * (stepT - newCoolOcc + 10)) / (stepT - exCoolOcc + 10);
        newUnoccCoolTons =
          newCoolUnocc >= stepT
            ? 0
            : stepT - newCoolOcc === 0
              ? newOccCoolTons
              : ((stepT - newCoolUnocc) / (stepT - newCoolOcc)) *
                newOccCoolTons;
      }
    }

    // Heating (Nov-Apr): none above 50F (Existing!AH34 IF(A>50,0,...)).
    let exOccHeatMbtu = 0,
      exUnoccHeatMbtu = 0,
      newOccHeatMbtu = 0,
      newUnoccHeatMbtu = 0;
    if (!isCoolMo(m) && binTemp <= 50) {
      const heatPct = _bcInterp(BAS_HEAT_CURVE, binTemp);
      const vrfCOP = _bcInterp(BAS_VRF_COP, binTemp);
      const toSource = (rawLoad) =>
        heatSrc === 2 || heatSrc === 4
          ? (rawLoad * vrfPct) / Math.max(vrfCOP, 0.1) +
            (rawLoad * (1 - vrfPct)) / Math.max(elecCOP, 0.1)
          : rawLoad / Math.max(afue, 0.1);
      if (binTemp + 10 <= exHeatOcc)
        exOccHeatMbtu = toSource(maxMbtu * heatPct);
      exUnoccHeatMbtu =
        binTemp >= exHeatUnocc
          ? 0
          : exOccHeatMbtu > 0 && exHeatOcc - binTemp > 0
            ? ((exHeatUnocc - binTemp) / (exHeatOcc - binTemp)) * exOccHeatMbtu
            : 0;
      if (binTemp + 10 <= newHeatOcc) {
        const exHeatDenom = exHeatOcc - binTemp;
        const scale =
          exHeatDenom > 0 ? (newHeatOcc - binTemp) / exHeatDenom : 1;
        newOccHeatMbtu = toSource(maxMbtu * heatPct * Math.max(scale, 0));
      }
      newUnoccHeatMbtu =
        binTemp >= newHeatUnocc
          ? 0
          : newOccHeatMbtu > 0 && newHeatOcc - binTemp > 0
            ? ((newHeatUnocc - binTemp) / (newHeatOcc - binTemp)) *
              newOccHeatMbtu
            : 0;
    }

    for (let h = 0; h < 24; h++) {
      const hrs = hb[m][bi][h];
      if (!hrs) continue;
      const inPeakSet = BAS_PEAK_MONTHS.includes(m) && binTemp > BAS_PEAK_MIN_BIN_F;
      const exPeakW = inPeakSet ? _bcPeakWeight(h + 1, exMfOn, exMfOff, peakStart, peakEnd, false) : 0;
      const newPeakW = inPeakSet ? _bcPeakWeight(h + 1, newMfOn, newMfOff, peakStart, peakEnd, true) : 0;

      // Weekly weights of this hour: occupied block and unoccupied block, existing and new.
      const exOccW =
        (isOcc(h, exMfOn, exMfOff) ? 5 / 7 : 0) +
        (isOcc(h, exSatOn, exSatOff) ? 1 / 7 : 0) +
        (isOcc(h, exSunOn, exSunOff) ? 1 / 7 : 0);
      const exUnoccW = 1 - exOccW;
      const newOccW =
        (isOcc(h, newMfOn, newMfOff) ? 5 / 7 : 0) +
        (isOcc(h, newSatOn, newSatOff) ? 1 / 7 : 0) +
        (isOcc(h, newSunOn, newSunOff) ? 1 / 7 : 0);
      const newUnoccW = 1 - newOccW;

      if (isCoolMo(m)) {
        const hum = humFor(m, bi, h);
        const k = coolEff / 12; // MBtu of outside air -> ton-hours -> kWh
        const exOAo = coolOAMbtu(binTemp, exCoolOcc, hum) * hrs;
        const exOAu = coolOAMbtu(binTemp, exCoolUnocc, hum) * hrs;
        pushCell(
          exCool,
          m,
          hrs * exOccCoolTons * coolEff,
          exOAo * k,
          exOccW,
          exPeakW,
        );
        pushCell(
          exCool,
          m,
          hrs * exUnoccCoolTons * coolEff,
          exOAu * k,
          exUnoccW,
          0,
        );
        const exAdd =
          (exOccW * exOAo + (exOAShutoff ? 0 : exUnoccW * exOAu)) * k;
        exCool.add[m] += exAdd;
        const newOAo = coolOAMbtu(binTemp, newCoolOcc, hum) * hrs;
        const newOAu = coolOAMbtu(binTemp, newCoolUnocc, hum) * hrs;
        pushCell(
          newCool,
          m,
          hrs * newOccCoolTons * coolEff,
          newOAo * k,
          newOccW,
          newPeakW,
        );
        pushCell(
          newCool,
          m,
          hrs * newUnoccCoolTons * coolEff,
          newOAu * k,
          newUnoccW,
          0,
        );
        const newAdd =
          (newOccW * newOAo + (newOAShutoff ? 0 : newUnoccW * newOAu)) * k;
        newCool.add[m] += newAdd;
      } else {
        const exOAo = heatOAMbtu(binTemp, exHeatOcc) * hrs;
        const exOAu = heatOAMbtu(binTemp, exHeatUnocc) * hrs;
        pushCell(exHeat, m, hrs * exOccHeatMbtu, exOAo, exOccW, 0);
        pushCell(exHeat, m, hrs * exUnoccHeatMbtu, exOAu, exUnoccW, 0);
        exHeat.add[m] += exOccW * exOAo + (exOAShutoff ? 0 : exUnoccW * exOAu);
        const newOAo = heatOAMbtu(binTemp, newHeatOcc) * hrs;
        const newOAu = heatOAMbtu(binTemp, newHeatUnocc) * hrs;
        pushCell(newHeat, m, hrs * newOccHeatMbtu, newOAo, newOccW, 0);
        pushCell(newHeat, m, hrs * newUnoccHeatMbtu, newOAu, newUnoccW, 0);
        newHeat.add[m] +=
          newOccW * newOAo + (newOAShutoff ? 0 : newUnoccW * newOAu);
      }
    }
  }
}

// Monthly totals of one list at calibration factor `adj`, times unit factor `k`
// (kWh: 0.293 per MBtu; MCF: 0.001; therms: 0.01). peakOnly sums the workbook peak cells
// (Existing!BH:BV) instead: net MAX(load - OA, 0) times the peak weight, plus the OA add-back.
const monthly = (list, adj, k, peakOnly) => {
  const r = new Array(12).fill(0);
  for (const c of peakOnly ? list.pkCells : list.cells) r[c.m] += c.w * Math.max(adj * c.b - c.o, 0);
  const add = peakOnly ? list.addPk : list.add;
  return r.map((v, m) => k * (v + add[m]));
};
const sum12 = (a) => a.reduce((x, y) => x + y, 0);

// Heating unit factors by heat source: kWh bucket and gas bucket (Both splits by gas share).
const heatKwhK =
  heatSrc === 2 ? 0.293 : heatSrc === 4 ? 0.293 * (1 - pctGasHeat) : 0;
const heatGasK =
  heatSrc === 1
    ? 0.001
    : heatSrc === 3
      ? 0.01
      : heatSrc === 4
        ? 0.01 * pctGasHeat
        : 0;

// Calibration: solve the existing total = the entered utility-analysis figure.
let coolAdj = 1,
  heatAdj = 1,
  coolUnreachable = false;
if (calCoolKwh > 0 && exCool.load > 0) {
  coolUnreachable = sum12(monthly(exCool, 0, 1)) >= calCoolKwh;
  coolAdj = _bcSolveAdj((a) => sum12(monthly(exCool, a, 1)), calCoolKwh);
}
// heatSrc 1/3 (gas): the whole heating load is in the gas bucket. heatSrc 4 with an empty kWh
// bucket (all gas) calibrates on gas. Otherwise the kWh bucket calibrates on the kWh figure.
if (heatSrc === 1 || heatSrc === 3) {
  if (calHeatGas > 0 && exHeat.load > 0)
    heatAdj = _bcSolveAdj(
      (a) => sum12(monthly(exHeat, a, heatGasK)),
      calHeatGas,
    );
} else if (heatSrc === 4 && heatKwhK <= 0 && exHeat.load > 0) {
  if (calHeatGas > 0)
    heatAdj = _bcSolveAdj(
      (a) => sum12(monthly(exHeat, a, heatGasK)),
      calHeatGas,
    );
} else if (calHeatKwh > 0 && heatKwhK > 0 && exHeat.load > 0) {
  heatAdj = _bcSolveAdj((a) => sum12(monthly(exHeat, a, heatKwhK)), calHeatKwh);
}
if (el("bc-adjCool")) el("bc-adjCool").textContent = coolAdj.toFixed(3);
if (el("bc-adjHeat")) el("bc-adjHeat").textContent = heatAdj.toFixed(3);
// The entered cooling kWh is at or below the outside-air cooling alone: no non-negative factor
// can reach it (factor is held at 0). Plain-language warning only.
const coolAdjNegative = coolUnreachable;
if (el("bc-coolAdjWarn"))
  el("bc-coolAdjWarn").style.display = coolAdjNegative ? "" : "none";

const exCoolM = monthly(exCool, coolAdj, 1);
const newCoolM = monthly(newCool, coolAdj, 1);
const exHeatKwhM = monthly(exHeat, heatAdj, heatKwhK);
const newHeatKwhM = monthly(newHeat, heatAdj, heatKwhK);
const exHeatGasM = monthly(exHeat, heatAdj, heatGasK);
const newHeatGasM = monthly(newHeat, heatAdj, heatGasK);
const exPeakCoolM = monthly(exCool, coolAdj, 1, true);
const newPeakCoolM = monthly(newCool, coolAdj, 1, true);

  // Compute savings with calibration
  const coolSavM = [],
    heatKwhSavM = [],
    heatGasSavM = [],
    totalKwhSavM = [];
  const peakKwhSavM = [],
    nonPeakKwhSavM = [];
  let annCoolSav = 0,
    annHeatKwhSav = 0,
    annHeatGasSav = 0,
    annTotalKwh = 0,
    annPeak = 0,
    annNonPeak = 0;
  const gasLabel = heatSrc === 1 ? 'Thousand Cubic Feet' : heatSrc === 3 ? 'Therms' : 'Therms';

  for (let m = 0; m < 12; m++) {
    const cs = exCoolM[m] - newCoolM[m];
    const hs = exHeatKwhM[m] - newHeatKwhM[m];
    const gs = exHeatGasM[m] - newHeatGasM[m];
    coolSavM[m] = cs;
    heatKwhSavM[m] = hs;
    heatGasSavM[m] = gs;
    totalKwhSavM[m] = cs + hs;
    const pkSav = exPeakCoolM[m] - newPeakCoolM[m];
    peakKwhSavM[m] = pkSav;
    nonPeakKwhSavM[m] = cs - pkSav; // Savings Calculator!B95 =B87-B92: cooling only, heating is in neither line
    annCoolSav += cs;
    annHeatKwhSav += hs;
    annHeatGasSav += gs;
    annTotalKwh += cs + hs;
    annPeak += pkSav;
    annNonPeak += cs - pkSav;
  }

  // Utility E rebate — Excel Savings Calculator!V88 =N94*0.1, V89 =N95*0.04, V90 =SUM(V88:V89)
  // (BAS_REBATE_PER_PEAK_KWH / BAS_REBATE_PER_NONPEAK_KWH). No MAX/IF floor anywhere in that
  // chain: a negative peak or non-peak figure gives a negative line that flows into the total, as
  // in the workbook. N94 = peak cooling kWh saved (Jun-Aug, bins above 92.5F, peak hours),
  // N95 = all other cooling kWh saved (total cooling less peak); heating is in neither line.
  // Informational only — see _bcToggleRebateVisibility, never folds into m.totalDollar.
  const rebatePeak = annPeak * BAS_REBATE_PER_PEAK_KWH;
  const rebateNonPeak = annNonPeak * BAS_REBATE_PER_NONPEAK_KWH;
  const totalRebate = rebatePeak + rebateNonPeak;

  // Update KPIs
  const fmt = (n) => (n ? Math.round(n).toLocaleString() : '0');
  const fmtD = (n) =>
    n ? (n < 0 ? '-$' + Math.abs(Math.round(n)).toLocaleString() : '$' + Math.round(n).toLocaleString()) : '$0';
  if (el('bc-kpi-kwh')) el('bc-kpi-kwh').textContent = fmt(annTotalKwh) + ' kWh';
  if (el('bc-kpi-gas')) el('bc-kpi-gas').textContent = fmt(annHeatGasSav) + ' ' + gasLabel;
  if (el('bc-kpi-cool')) el('bc-kpi-cool').textContent = fmt(annCoolSav) + ' kWh';
  if (el('bc-kpi-rebate')) el('bc-kpi-rebate').textContent = fmtD(totalRebate);

  // Store for measure integration
  p._bcResults = {
    kwhSavings: totalKwhSavM,
    gasSavings: heatGasSavM,
    coolKwhSavings: coolSavM,
    heatKwhSavings: heatKwhSavM,
    peakKwhSavings: peakKwhSavM,
    nonPeakKwhSavings: nonPeakKwhSavM,
    peakHours: peakEnd - peakStart,
    gasUnit: heatSrc === 1 ? 'MCF' : 'Therms',
    annTotalKwh,
    annHeatGasSav,
    totalRebate,
  };

  // Render results table
  const res = el('bc-results');
  if (!res) return;
  let html = coolAdjNegative
    ? `<div style="margin-bottom:12px;background:var(--warn-dim);border:1px solid var(--warn);border-radius:8px;padding:10px 14px;font-size:12px;color:var(--warn)">The cooling kWh entered is lower than the outside air cooling alone. Check the cooling kWh.</div>`
    : '';
  html += `<table class="dtbl" style="font-size:11px;border-collapse:collapse;width:100%">
          <thead><tr>
            <th style="text-align:left;padding:5px 8px;font-size:10px">Month</th>
            <th style="text-align:right;padding:5px 6px;font-size:10px">Existing Cooling kWh</th>
            <th style="text-align:right;padding:5px 6px;font-size:10px">New Cooling kWh</th>
            <th style="text-align:right;padding:5px 6px;font-size:10px;color:var(--em2)">Cooling Saved</th>
            <th style="text-align:right;padding:5px 6px;font-size:10px">Heating kWh Saved</th>
            <th style="text-align:right;padding:5px 6px;font-size:10px">Heating ${gasLabel} Saved</th>
            <th style="text-align:right;padding:5px 6px;font-size:10px;color:var(--em);font-weight:700">Total kWh</th>
            <th style="text-align:right;padding:5px 6px;font-size:10px;color:var(--amber)">Peak kWh</th>
            <th style="text-align:right;padding:5px 6px;font-size:10px">Non-Peak kWh</th>
          </tr></thead><tbody>`;
  for (let m = 0; m < 12; m++) {
    const bg = m % 2 ? 'background:rgba(255,255,255,0.015)' : '';
    html += `<tr style="${bg}">
            <td style="font-weight:600;padding:4px 8px">${BAS_MO[m]}</td>
            <td style="text-align:right;padding:4px 6px;font-family:var(--mono);font-size:10px;color:var(--text2)">${fmt(exCoolM[m])}</td>
            <td style="text-align:right;padding:4px 6px;font-family:var(--mono);font-size:10px;color:var(--text2)">${fmt(newCoolM[m])}</td>
            <td style="text-align:right;padding:4px 6px;font-family:var(--mono);font-size:10px;color:var(--em2)">${fmt(coolSavM[m])}</td>
            <td style="text-align:right;padding:4px 6px;font-family:var(--mono);font-size:10px">${fmt(heatKwhSavM[m])}</td>
            <td style="text-align:right;padding:4px 6px;font-family:var(--mono);font-size:10px">${fmt(heatGasSavM[m])}</td>
            <td style="text-align:right;padding:4px 6px;font-family:var(--mono);font-size:10px;color:var(--em);font-weight:600">${fmt(totalKwhSavM[m])}</td>
            <td style="text-align:right;padding:4px 6px;font-family:var(--mono);font-size:10px;color:var(--amber)">${fmt(peakKwhSavM[m])}</td>
            <td style="text-align:right;padding:4px 6px;font-family:var(--mono);font-size:10px">${fmt(nonPeakKwhSavM[m])}</td>
          </tr>`;
  }
  html += `<tr style="border-top:2px solid var(--border);font-weight:700">
          <td style="padding:6px 8px">TOTAL</td>
          <td style="text-align:right;padding:6px;font-family:var(--mono);font-size:11px;color:var(--text2)">${fmt(exCoolM.reduce((a, b) => a + b, 0))}</td>
          <td style="text-align:right;padding:6px;font-family:var(--mono);font-size:11px;color:var(--text2)">${fmt(newCoolM.reduce((a, b) => a + b, 0))}</td>
          <td style="text-align:right;padding:6px;font-family:var(--mono);font-size:11px;color:var(--em2)">${fmt(annCoolSav)}</td>
          <td style="text-align:right;padding:6px;font-family:var(--mono);font-size:11px">${fmt(annHeatKwhSav)}</td>
          <td style="text-align:right;padding:6px;font-family:var(--mono);font-size:11px">${fmt(annHeatGasSav)}</td>
          <td style="text-align:right;padding:6px;font-family:var(--mono);font-size:11px;color:var(--em)">${fmt(annTotalKwh)}</td>
          <td style="text-align:right;padding:6px;font-family:var(--mono);font-size:11px;color:var(--amber)">${fmt(annPeak)}</td>
          <td style="text-align:right;padding:6px;font-family:var(--mono);font-size:11px">${fmt(annNonPeak)}</td>
        </tr></tbody></table>`;

  // Utility E rebate summary — hidden unless "Show Utility E Rebate estimate" is checked (item 5ap):
  // informational only, never part of a savings total shown to a client (m.totalDollar in
  // bcApplyToMeasure/bcAddAsMeasure never includes it).
  const showRebate = document.getElementById('bc-showRebate')?.checked;
  html += `<div id="bc-rebate-detail" style="margin-top:14px;display:${showRebate ? 'flex' : 'none'};gap:12px;flex-wrap:wrap;align-items:center">
          <div style="background:var(--s3);border:1px solid var(--border);border-radius:8px;padding:10px 16px">
            <span style="font-size:11px;color:var(--text2)">Peak kWh × $0.10 =</span>
            <span style="font-family:var(--mono);font-weight:700;color:var(--amber);margin-left:6px">${fmtD(rebatePeak)}</span>
          </div>
          <div style="background:var(--s3);border:1px solid var(--border);border-radius:8px;padding:10px 16px">
            <span style="font-size:11px;color:var(--text2)">Non-Peak kWh × $0.04 =</span>
            <span style="font-family:var(--mono);font-weight:700;color:var(--text);margin-left:6px">${fmtD(rebateNonPeak)}</span>
          </div>
          <div style="background:var(--em-dim);border:1px solid var(--em);border-radius:8px;padding:10px 16px">
            <span style="font-size:11px;color:var(--em)">Total Evergy Rebate (estimate) =</span>
            <span style="font-family:var(--mono);font-weight:700;color:var(--em);font-size:16px;margin-left:6px">${fmtD(totalRebate)}</span>
          </div>
        </div>`;

  res.innerHTML = html;
}

function _bcRenderEmpty() {
  const el = document.getElementById('bc-results');
  if (el)
    el.innerHTML =
      '<div style="text-align:center;padding:40px;color:var(--text3);font-size:13px">Enter building square footage above to calculate savings...</div>';
  ['bc-kpi-kwh', 'bc-kpi-gas', 'bc-kpi-cool', 'bc-kpi-rebate'].forEach((id) => {
    const e = document.getElementById(id);
    if (e) e.textContent = '—';
  });
  const warnEl = document.getElementById('bc-coolAdjWarn');
  if (warnEl) warnEl.style.display = 'none';
}

/* ── E. Save ── */
let _bcInitial = null; // snapshot of the open BAS calculator page (see _calcFormSnapshot)
// Saved BAS fields: [stored key, element id, kind]. 'int' reads a whole number, 'num' a number,
// 'text' a select value, 'bool' a checkbox.
const _BC_SAVE_FIELDS = [
  ['sqft', 'bc-sqft', 'num'],
  ['heatSrc', 'bc-heatSrc', 'int'],
  ['vrfPct', 'bc-vrfPct', 'num'],
  ['coolEff', 'bc-coolEff', 'num'],
  ['afue', 'bc-afue', 'num'],
  ['elecCOP', 'bc-elecCOP', 'num'],
  ['city', 'bc-city', 'int'],
  ['exCoolOcc', 'bc-exCoolOcc', 'num'],
  ['exCoolUnocc', 'bc-exCoolUnocc', 'num'],
  ['exHeatOcc', 'bc-exHeatOcc', 'num'],
  ['exHeatUnocc', 'bc-exHeatUnocc', 'num'],
  ['exOAShutoff', 'bc-exOAShutoff', 'text'],
  ['exMfOn', 'bc-exMfOn', 'num'],
  ['exMfOff', 'bc-exMfOff', 'num'],
  ['exSatOn', 'bc-exSatOn', 'num'],
  ['exSatOff', 'bc-exSatOff', 'num'],
  ['exSunOn', 'bc-exSunOn', 'num'],
  ['exSunOff', 'bc-exSunOff', 'num'],
  ['newCoolOcc', 'bc-newCoolOcc', 'num'],
  ['newCoolUnocc', 'bc-newCoolUnocc', 'num'],
  ['newHeatOcc', 'bc-newHeatOcc', 'num'],
  ['newHeatUnocc', 'bc-newHeatUnocc', 'num'],
  ['newOAShutoff', 'bc-newOAShutoff', 'text'],
  ['newMfOn', 'bc-newMfOn', 'num'],
  ['newMfOff', 'bc-newMfOff', 'num'],
  ['newSatOn', 'bc-newSatOn', 'num'],
  ['newSatOff', 'bc-newSatOff', 'num'],
  ['newSunOn', 'bc-newSunOn', 'num'],
  ['newSunOff', 'bc-newSunOff', 'num'],
  ['calCoolKwh', 'bc-calCoolKwh', 'num'],
  ['calHeatKwh', 'bc-calHeatKwh', 'num'],
  ['calHeatGas', 'bc-calHeatGas', 'num'],
  ['peakStart', 'bc-peakStart', 'num'],
  ['peakEnd', 'bc-peakEnd', 'num'],
  ['humRatioSP', 'bc-humRatioSP', 'num'],
  ['showRebate', 'bc-showRebate', 'bool'],
];

/* Save only what the user changed (Matt 2026-12-06). A field the user did not change is not written: its stored
   value and type stay, including a stored 0. Exception, the same rule as the Solar Save: a field with nothing
   stored yet takes what the page shows on the first Save (Add as Measure reads sqft and city). A changed number field that was cleared is stored as 0
   (the calculation reads an empty field as 0). weatherOverride and humidityOverride are never touched here.
   The Heating Source change (which saves and re-renders) goes through this too, so it writes heatSrc and any
   other field the user already edited on the page, nothing else. */
function bcSaveInputs(projId) {
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  const next = { ...(p.basCalc || {}) };
  _BC_SAVE_FIELDS.forEach(([key, id, kind]) => {
    const el = document.getElementById(id);
    if (!el) return;
    // Written when the user changed it, or when nothing is stored for it yet (the first Save stores what the page shows).
    if (!_calcFieldChanged(_bcInitial, el) && next[key] != null) return;
    if (kind === 'bool') next[key] = !!el.checked;
    else if (kind === 'text') next[key] = el.value;
    else if (kind === 'int') next[key] = parseInt(el.value) || 0;
    else next[key] = parseFloat(el.value) || 0;
  });
  p.basCalc = next;
  sset('en_projects', projects);
  showToast('BAS calc saved ✓');
}

/* ── F. Measure Integration ── */
// The ONE place BAS results become Energy Savings measure arrays (WP-13).
//  kW  = AVERAGE kW reduction in the month = peak-window kWh saved / (days in month x peak hours).
//        (The matrix multiplies each month's kW by the demand rate, so it needs a rate-of-power
//        figure, not a monthly total.)
//  gas = therms. Heat source 1 results are thousand cubic feet (MCF): convert with the one unit
//        table (UNIT_TO_BASE via convertUnit), never a private factor.
function _bcMeasureArrays(r) {
  const kw = r.peakKwhSavings
    ? r.peakKwhSavings.map((pk, mo) => {
        const hrs = BAS_MO_DAYS[mo] * r.peakHours;
        return hrs > 0 ? Math.round((pk / hrs) * 10) / 10 : 0;
      })
    : Array(12).fill(0);
  return {
    kwh: r.kwhSavings.map((k) => Math.round(k)),
    kw,
    gas: r.gasSavings.map((g) => Math.round(convertUnit(g, r.gasUnit, 'Therms', 'Gas'))),
  };
}

function bcAddAsMeasure(projId) {
  const p = projects.find((x) => x.id === projId);
  if (!p || !p._bcResults) {
    showToast('Run calculation first');
    return;
  }
  const r = p._bcResults;
  const sd = ensureProjSavingsData(projId);
  const bldgs = typeof getUDBldgs === 'function' ? getUDBldgs(projId) : p.buildings || [];
  const cityName = BAS_CITIES.find((c) => c.id === (p.basCalc?.city || MS_WEATHER_CITY))?.name || 'Unknown';
  const arrays = _bcMeasureArrays(r);
  const m = {
    id: 'm' + Date.now(),
    selected: true,
    msrNum: sd.measures.length + 1 + '',
    bldgId: _calcTemplateContext?.bldgId || bldgs[0]?.id || '',
    desc: 'BAS HVAC Optimization — ' + cityName + ' — ' + (p.basCalc?.sqft || 0) + ' sf',
    ...arrays,
    totalDollar: 0, // recalculated live by calcProjSavingsMatrix (includes kW)
    source: 'bas',
  };
  initMeasureRates(m, projId, m.bldgId, 'BAS add measure');
  sd.measures.push(m);
  sset('en_projects', projects);
  closeCalcTemplate();
  showToast('BAS measure added to savings matrix ✓');
}

function bcApplyToMeasure(projId) {
  const p = projects.find((x) => x.id === projId);
  if (!p || !p._bcResults || !_calcTemplateContext?.targetMeasureId) {
    showToast('No target measure');
    return;
  }
  const r = p._bcResults;
  const sd = getProjSavingsData(projId);
  const m = sd.measures.find((x) => x.id === _calcTemplateContext.targetMeasureId);
  if (!m) {
    showToast('Measure not found');
    return;
  }
  // Rates that fail the rate guard block the apply (ensureMeasureRates logs it); nothing is written.
  if (!ensureMeasureRates(m, projId, 'BAS apply')) return;
  Object.assign(m, _bcMeasureArrays(r));
  m.source = 'bas';
  const cityName = BAS_CITIES.find((c) => c.id === (p.basCalc?.city || MS_WEATHER_CITY))?.name || 'Unknown';
  if (!m.desc || m.desc.trim() === '') m.desc = 'BAS HVAC Optimization — ' + cityName;
  // The measure's own rates, the same rates the matrix prices it with (see solarApplyToMeasure).
  writeMeasureTotal(projId, m, calcMeasureDollars(m, measureRatesNow(projId, m)).total);
  sset('en_projects', projects);
  const msrNum = m.msrNum;
  closeCalcTemplate();
  showToast('BAS calc applied to Measure #' + msrNum + ' ✓');
}

/* ── G. Use Equipment Matrix Data ── */
// Pulls averaged existing/proposed setpoints for the target building's Equipment Matrix rows
// into Section C (item 5ap) — a deliberate, one-click pull distinct from the automatic Set
// Points autofill in calc-autofill.js (chCalcAutofillFields): the Equipment Matrix's own
// zone-level setpoint columns (added in 5aa/5ao) are a separate source a user pulls on demand
// rather than have silently override a typed edit on every open. Reuses
// emBuildSetpointExportRows (app/equipment-matrix.js) — same join/normalize/heating-type logic
// as the Setpoint Export feature, not a second implementation of it.
function bcUseEquipmentMatrixData(projId) {
  const bldgId = _calcTemplateContext?.bldgId || null;
  if (!bldgId) {
    showToast('Open this calculator from a specific building to use its Equipment Matrix data', 'error');
    return;
  }
  if (typeof emBuildSetpointExportRows !== 'function') {
    showToast('Equipment Matrix data is not available', 'error');
    return;
  }
  const rows = emBuildSetpointExportRows(projId, bldgId, null);
  if (!rows.length) {
    showToast('No Equipment Matrix rows found for this building');
    return;
  }
  const avg = (idx) =>
    avgSetpoint(
      rows.map((r) => r[idx]),
      0,
    );
  // Column indices match EM_SETPOINT_EXPORT_HEADERS / emBuildSetpointExportRows's push order.
  const fields = {
    'bc-exHeatOcc': avg(3),
    'bc-exCoolOcc': avg(4),
    'bc-exHeatUnocc': avg(5),
    'bc-exCoolUnocc': avg(6),
    'bc-newHeatOcc': avg(12),
    'bc-newCoolOcc': avg(13),
    'bc-newHeatUnocc': avg(14),
    'bc-newCoolUnocc': avg(15),
  };
  let filled = 0;
  Object.keys(fields).forEach((id) => {
    const v = fields[id];
    if (v === null) return;
    const inp = document.getElementById(id);
    if (!inp) return;
    inp.value = v;
    filled++;
    _bcMarkTouched(projId, id.replace(/^bc-/, ''));
  });
  if (!filled) {
    showToast('No numeric setpoint data in the Equipment Matrix for this building');
    return;
  }
  _bcDoCalc(projId);
  showToast(
    'Filled ' +
      filled +
      ' setpoint field' +
      (filled === 1 ? '' : 's') +
      ' from ' +
      rows.length +
      ' Equipment Matrix row' +
      (rows.length === 1 ? '' : 's') +
      ' ✓',
  );
}

/* ── H. Weather CSV Upload ── */
function _bcHandleCSV(input, projId) {
  const file = input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function (e) {
    try {
      const text = e.target.result;
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length < 10) {
        showToast('CSV too short — expected weather bin data');
        return;
      }
      const header = lines[0].toLowerCase();
      const delim = header.includes('\t') ? '\t' : ',';
      const rows = lines.slice(1).map((l) => l.split(delim));
      const hb = [];
      for (let m = 0; m < 12; m++) {
        hb[m] = [];
        for (let b = 0; b < BAS_TEMP_BINS.length; b++) hb[m][b] = new Array(24).fill(0);
      }
      const moMap = {
        jan: 0,
        feb: 1,
        mar: 2,
        apr: 3,
        may: 4,
        jun: 5,
        jul: 6,
        aug: 7,
        sep: 8,
        oct: 9,
        nov: 10,
        dec: 11,
        january: 0,
        february: 1,
        march: 2,
        april: 3,
        june: 5,
        july: 6,
        august: 7,
        september: 8,
        october: 9,
        november: 10,
        december: 11,
      };
      let parsed = 0;
      rows.forEach((r) => {
        if (r.length < 28) return;
        const tempMid = parseFloat(r[1]);
        const moStr = (r[3] || '').trim().toLowerCase().replace(/\./g, '');
        const mi = moMap[moStr] ?? moMap[moStr.slice(0, 3)];
        if (isNaN(tempMid) || mi === undefined) return;
        let bi = -1;
        for (let b = 0; b < BAS_TEMP_BINS.length; b++) {
          if (Math.abs(BAS_TEMP_BINS[b] - tempMid) < 3) {
            bi = b;
            break;
          }
        }
        if (bi < 0) return;
        for (let h = 0; h < 24; h++) {
          hb[mi][bi][h] = parseFloat(r[h + 4]) || 0;
        }
        parsed++;
      });
      if (parsed < 20) {
        showToast('Could not parse enough rows (' + parsed + ' found). Check CSV format.');
        return;
      }
      const p = projects.find((x) => x.id === projId);
      if (!p) return;
      if (!p.basCalc) p.basCalc = {};
      p.basCalc.weatherOverride = { hourlyBins: hb, cityName: file.name, rowsParsed: parsed };
      sset('en_projects', projects);
      openBASCalc(projId);
      showToast('Weather data uploaded ✓ (' + parsed + ' rows)');
    } catch (err) {
      showToast('CSV parse error: ' + err.message);
    }
  };
  reader.readAsText(file);
}

function _bcHandleHumidityCSV(input, projId) {
  const file = input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function (e) {
    try {
      const text = e.target.result;
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length < 10) {
        showToast('CSV too short');
        return;
      }
      const delim = lines[0].includes('\t') ? '\t' : ',';
      const rows = lines.slice(1).map((l) => l.split(delim));
      const hb = [];
      for (let m = 0; m < 12; m++) {
        hb[m] = [];
        for (let b = 0; b < BAS_TEMP_BINS.length; b++) hb[m][b] = new Array(24).fill(0);
      }
      const moMap = {
        jan: 0,
        feb: 1,
        mar: 2,
        apr: 3,
        may: 4,
        jun: 5,
        jul: 6,
        aug: 7,
        sep: 8,
        oct: 9,
        nov: 10,
        dec: 11,
        january: 0,
        february: 1,
        march: 2,
        april: 3,
        june: 5,
        july: 6,
        august: 7,
        september: 8,
        october: 9,
        november: 10,
        december: 11,
      };
      let parsed = 0;
      rows.forEach((r) => {
        if (r.length < 28) return;
        const humMid = parseFloat(r[1]);
        const moStr = (r[3] || '').trim().toLowerCase().replace(/\./g, '');
        const mi = moMap[moStr] ?? moMap[moStr.slice(0, 3)];
        if (isNaN(humMid) || mi === undefined) return;
        let bi = -1;
        for (let b = 0; b < BAS_TEMP_BINS.length; b++) {
          if (Math.abs(BAS_TEMP_BINS[b] - humMid) < 3) {
            bi = b;
            break;
          }
        }
        if (bi < 0) return;
        for (let h = 0; h < 24; h++) {
          hb[mi][bi][h] = parseFloat(r[h + 4]) || 0;
        }
        parsed++;
      });
      if (parsed < 20) {
        showToast('Could not parse enough humidity rows (' + parsed + ')');
        return;
      }
      const p = projects.find((x) => x.id === projId);
      if (!p || !p.basCalc) return;
      p.basCalc.humidityOverride = { hourlyBins: hb, cityName: file.name, rowsParsed: parsed };
      sset('en_projects', projects);
      const statusEl = document.getElementById('bc-humidityStatus');
      if (statusEl) statusEl.textContent = '✓ Humidity loaded (' + parsed + ' rows)';
      _bcLiveCalc(projId);
      showToast('Humidity data uploaded ✓ (' + parsed + ' rows)');
    } catch (err) {
      showToast('Humidity CSV parse error: ' + err.message);
    }
  };
  reader.readAsText(file);
}

function _bcClearWeather(projId) {
  const p = projects.find((x) => x.id === projId);
  if (!p || !p.basCalc) return;
  p.basCalc.weatherOverride = null;
  p.basCalc.humidityOverride = null;
  sset('en_projects', projects);
  openBASCalc(projId);
  showToast('Weather data cleared — using typical-year weather data');
}
