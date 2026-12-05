/* app/baseline-calc-view.js - the "Baseline calculation" view (Matt, 2026-12-01).
   Shows every step from the stored data to each baseline number of one meter, one building or the whole project.
   It does NOT calculate a baseline. It READS the stored record (getContractFrozenBaseline, contractBaselineMonthValues,
   baselineUsageByCalMo) and CALLS the owner functions (getNormRows, buildMoMap, getMeterBaselineTotals, billMonth,
   _nmMonthDays, regressionBaseline with its termsOut argument, kwCddFitValue, getMeterSavings). Every number it shows is the
   value an owner function returns or the stored value; the only arithmetic here is adding stored values to show a total, and
   the check marks that compare a shown value with the value the site displays.
   Owners: computations/normalization.js, computations/regression.js, computations/savings.js, app/utility-data.js.
   Opening the view writes nothing. */

const BC_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// the open view: { open, pid, bid, mid, ym } (bid and mid null = whole project; mid null = one building)
let blCalcState = { open: false, pid: null, bid: null, mid: null, ym: null };

function _bcNear(a, b, tol) {
  return a == null || b == null ? a == b : Math.abs(a - b) <= (tol == null ? 0.005 : tol);
}
function _bcMean(list) {
  const v = list.filter((x) => x != null && isFinite(x));
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
}
// a month key is 'YYYY-MM' (a stored or user-entered value is never trusted as HTML or as a month)
const _BC_YM = /^\d{4}-\d{2}$/;
function _bcValidMonths(list) {
  return (Array.isArray(list) ? list : []).map(String).filter((x) => _BC_YM.test(x));
}
// _bcE(v) - every stored or entered value that goes into HTML passes through here (encodes & < > " and ')
function _bcE(v) {
  return _escHtml(String(v == null ? '' : v));
}
function _bcWeatherDriven(m) {
  return m.commodity === 'Electric' || m.commodity === 'Gas' || m.commodity === 'Propane';
}

/* baselineCalcMeterModel(pid, b, m, projectMonths) - everything the view shows for one meter. */
function baselineCalcMeterModel(pid, b, m, projectMonths) {
  const wx = getWeatherForBuilding(pid, b.id); // the building weather: the same rows every reader of this meter gets
  const d = _udMeterBaselineForAllBldgs(m, projectMonths, wx.byYm, pid); // owner: totals, effMeter, effMonths, bills, base (getMeterBaselineMonths)
  const eff = d.effMeter;
  const bills = d.bills;
  const incl = d.incl;
  const fz = getContractFrozenBaseline(eff);
  const months = _bcValidMonths(d.effMonths).sort();
  const invalidMonths = d.effMonths.length - months.length;
  const isElec = m.commodity === 'Electric';
  const weatherDriven = _bcWeatherDriven(m);
  const normBasis = getProjectNormBasis(pid);
  const costBasis = getProjectCostBasis(pid); // the project setting "Bill credits in cost"
  const unit = getMeterDisplayUnit(m);
  const out = {
    meterId: m.id,
    meterName: m.name || m.commodity,
    commodity: m.commodity,
    unit,
    isElec,
    weatherDriven,
    normBasis,
    frozen: !!fz,
    ownMonths: d.ownMonths,
    included: d.included,
    months,
    invalidMonths,
    weatherZip: wx.zip || '',
    record: null,
    rows: [],
    fit: null,
    kwFit: null,
    total: { use: 0, billedUse: 0, cost: 0, billedCost: 0, kwhKw: null },
    owner: d.totals,
    effMeter: eff,
    bills,
    incl,
  };
  if (!months.length || !bills.length) return out;
  if (fz) {
    out.record = {
      version: String(fz.version || (fz.history ? fz.history.length : 1)),
      frozenAt: fz.frozenAt || '',
      codeVersion: fz.codeVersion || '',
      reason: fz.reason || '',
      months: _bcValidMonths(fz.months).sort(),
      history: (fz.history || []).map((v, i) => ({
        version: String(v.version || i + 1),
        frozenAt: v.frozenAt || '',
        reason: v.reason || '',
        codeVersion: v.codeVersion || '',
      })),
      hasInputs: !!(fz.inputs && fz.inputs.bl),
    };
  }
  // the record: the stored one, or (a meter with no stored record) the map the owner builds from the bills now
  let rec = fz;
  let rowsAll;
  if (fz) {
    const wxStored = {};
    Object.keys((fz.inputs && fz.inputs.bl) || {}).forEach((ym) => {
      const e = fz.inputs.bl[ym];
      wxStored[ym] = { hdd: e.hdd, cdd: e.cdd };
    });
    // rows built with the STORED degree days, never the live weather; a record with no stored inputs shows the building weather
    rowsAll = getNormRows(eff, bills, incl, fz.inputs && fz.inputs.bl ? wxStored : wx.byYm, pid);
  } else {
    // no stored record: the rows and the map are the ones the owner (getMeterBaselineMonths) built for this meter; no second buildMoMap here
    rowsAll = d.base && d.base.rows ? d.base.rows : [];
    rec = { moMap: d.base ? d.base.map : {} };
  }
  const reg = fz ? fz.reg : d.base ? d.base.fit : null; // no stored record: the fit the owner (getMeterBaselineMonths) used
  out.fit = reg || null;
  if (fz && fz.kw && fz.kw.fits) out.kwFit = fz.kw;
  out.regOnWeatherFreeMeter = !weatherDriven && !!(reg && (reg.hdd || reg.cdd || reg.dual));
  out.weatherAdjustedWeatherFree = false;
  const byMo = {};
  months.forEach((ym) => {
    const mo = parseInt(ym.slice(5, 7), 10) - 1;
    (byMo[mo] = byMo[mo] || []).push(ym);
  });
  Object.keys(byMo)
    .map(Number)
    .sort((x, y) => x - y)
    .forEach((mo) => {
      const yms = byMo[mo];
      const stored = contractBaselineMonthValues(rec, mo, costBasis); // the ONE reader of the stored month
      const perYear = yms.map((ym) => {
        const storedIn = fz && fz.inputs && fz.inputs.bl ? fz.inputs.bl[ym] || null : null;
        const row = rowsAll.find((r) => r.ym === ym) || null;
        const monthBills = bills
          .filter((x) => billMonth(x, bills) === ym)
          .map((x) => {
            const split = _nmMonthDays(x.start, x.end) || {};
            const spanned = Object.values(split).reduce((s, v) => s + v, 0) || 1;
            return {
              start: x.start,
              end: x.end,
              days: calcDays(x.start, x.end, incl),
              use: getBillUsageOrNull(x, m.commodity),
              cost: parseBillNumber(x.totalCost), // null when the bill has no total: missing is not zero
              demandKW: x.demandKW != null && x.demandKW !== '' ? parseFloat(x.demandKW) : null,
              billedKW: x.billedKW != null && x.billedKW !== '' ? parseFloat(x.billedKW) : null,
              split: Object.keys(split)
                .sort()
                .map((k) => ({ ym: k, days: split[k], share: split[k] / spanned })),
            };
          });
        const terms = {};
        let modelValue = null;
        if (weatherDriven && reg && row) {
          modelValue = regressionBaseline(row, reg, m.commodity, normBasis, terms);
        }
        return {
          ym,
          input: storedIn,
          hdd: storedIn ? storedIn.hdd : row ? row.hdd : null,
          cdd: storedIn ? storedIn.cdd : row ? row.cdd : null,
          row: row
            ? { days: row.days, normDays: row.normDays, usage: row.usage, cost: row.cost, regrBaseline: row.regrBaseline }
            : null,
          bills: monthBills,
          terms: terms.kind ? terms : null,
          modelValue,
        };
      });
      const modelMean = _bcMean(perYear.map((p) => p.modelValue));
      // the billed use of the month split by days (getNormRows usage, no weather); a weather-free meter should equal it
      const plainUse = _bcMean(perYear.map((p) => (p.row ? p.row.usage : null)));
      const adjusted = !weatherDriven && plainUse != null && stored.use != null && !_bcNear(plainUse, stored.use, 0.01);
      let kwTerm = null;
      if (isElec && out.kwFit && out.kwFit.fits && out.kwFit.fits.actual) {
        const mm = String(mo + 1).padStart(2, '0');
        const cddMean = _bcMean(perYear.map((p) => p.cdd));
        const fit = out.kwFit.fits.actual;
        kwTerm = {
          fit,
          cddMean,
          recheck: cddMean != null ? kwCddFitValue(fit, cddMean) : null,
          stored: out.kwFit.actualByCalMo ? out.kwFit.actualByCalMo[mm] : null,
        };
      }
      // a month value the user typed on the Baseline tab (m.baseline.overrides, read by getNormRows): the stored value is that number, not the fit
      const overrideBook = (eff.baseline && eff.baseline.overrides) || {};
      const overrideYms = yms.filter((ym) => overrideBook[ym] != null);
      out.rows.push({
        mo,
        overrideYms,
        overrideValues: overrideYms.map((ym) => overrideBook[ym]),
        label: BC_MON[mo],
        yms,
        stored,
        perYear,
        modelMean,
        plainUse,
        adjusted,
        modelMatch: modelMean == null || stored.use == null ? null : _bcNear(modelMean, stored.use, 0.01),
        kwTerm,
      });
      if (adjusted) out.weatherAdjustedWeatherFree = true;
      out.total.use += stored.use || 0;
      out.total.billedUse += stored.billedUse || 0;
      out.total.cost += stored.cost || 0;
      out.total.billedCost += stored.billedCost || 0;
    });
  return out;
}

/* baselineCalcSavingsMonth(pid, b, model, ym) - the savings link: one post-baseline month, the row getMeterSavings returns.
   Only a meter with a complete stored record is passed to getMeterSavings, so opening the view never writes a record. */
function baselineCalcSavingsMonth(pid, b, model, ym) {
  const m = model.effMeter;
  const fz = getContractFrozenBaseline(m);
  if (!fz || !fz.history || !fz.history.length || !projHasContract(pid)) return { rows: [], row: null };
  if (model.isElec && !(fz.kw && fz.kw.normByYm)) return { rows: [], row: null };
  const sav = getMeterSavings(m, model.bills, model.incl, pid, b.id);
  const rows = (sav.rows || []).filter((r) => !r.pinned);
  const row = rows.find((r) => r.ym === ym) || null;
  return { rows, row };
}

/* baselineCalcProjectModel(pid, scope) - meters of the scope, building totals and the project totals next to the numbers the site shows. */
function baselineCalcProjectModel(pid, bid, mid) {
  const bldgs = getUDBldgs(pid);
  const projectMonths = _udProjBaselineMonthsFallback(bldgs);
  const out = { pid, projectMonths, buildings: [], defA: null, defB: null };
  let aCost = 0,
    aKwh = 0,
    aTherms = 0,
    aOwnerCost = 0,
    aOwnerKwh = 0,
    aOwnerTherms = 0;
  bldgs.forEach((b) => {
    const meters = (b.meters || []).map((m) => baselineCalcMeterModel(pid, b, m, projectMonths));
    const ownerB = _udBuildingAllBaseline(b, projectMonths, pid); // what the Project Baseline "All Buildings" table shows
    const bt = { use: { kWh: 0, therms: 0, gal: 0, other: 0 }, cost: 0 };
    meters.forEach((mm) => {
      bt.cost += mm.total.cost;
      if (mm.commodity === 'Electric') bt.use.kWh += mm.total.use;
      else if (mm.commodity === 'Gas') bt.use.therms += mm.total.use;
      else if (mm.commodity === 'Propane') bt.use.gal += mm.total.use;
      else bt.use.other += mm.total.use;
    });
    out.buildings.push({ b, name: b.name || b.id, meters, total: bt, owner: { cost: ownerB.cost, kwh: ownerB.kwh, therms: ownerB.therms, gallons: ownerB.gallons } });
    aCost += bt.cost;
    aKwh += bt.use.kWh;
    aTherms += bt.use.therms;
    aOwnerCost += ownerB.cost || 0;
    aOwnerKwh += ownerB.kwh || 0;
    aOwnerTherms += ownerB.therms || 0;
  });
  out.defA = { cost: aCost, kwh: aKwh, therms: aTherms, ownerCost: aOwnerCost, ownerKwh: aOwnerKwh, ownerTherms: aOwnerTherms };
  // Definition B: the project header "Baseline" (getProjectBaselineTotals) - included meters of the buildings with floor area
  const ownerP = getProjectBaselineTotals(pid);
  const listed = getProjectBaselineMeters(pid);
  let bCost = 0,
    bKwh = 0,
    bTherms = 0,
    bGal = 0;
  out.defBMeters = [];
  listed.forEach(({ b, m }) => {
    const mm = out.buildings.find((x) => x.b === b).meters.find((x) => x.meterId === m.id);
    out.defBMeters.push({ b, m, model: mm });
    bCost += mm.total.cost;
    if (m.commodity === 'Gas') bTherms += mm.total.use;
    else if (m.commodity === 'Propane') bGal += mm.total.use;
    else if (m.commodity === 'Electric') bKwh += mm.total.use;
  });
  out.defB = { cost: bCost, kwh: bKwh, therms: bTherms, gallons: bGal, ownerCost: ownerP.cost, ownerKwh: ownerP.kwh, ownerTherms: ownerP.therms, ownerGallons: ownerP.gallons };
  return out;
}

// ───────────────────────────── page ─────────────────────────────
function _bcN(v, digits) {
  return v == null || !isFinite(v) ? '-' : v.toLocaleString('en-US', { minimumFractionDigits: digits || 0, maximumFractionDigits: digits == null ? 0 : digits });
}
function _bcUsd(v, digits) {
  return v == null || !isFinite(v) ? '-' : (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: digits == null ? 2 : digits, maximumFractionDigits: digits == null ? 2 : digits });
}
function _bcMark(ok) {
  if (ok == null) return '<span style="font-weight:700">n/a</span>';
  return ok
    ? '<span style="font-weight:700;color:var(--em)">Match</span>'
    : '<span style="font-weight:700;color:var(--warn)">MISMATCH</span>';
}
const _BC_TH =
  'padding:6px 10px;text-align:right;font-size:13px;font-weight:700;color:var(--text);background:var(--s1);border-right:1px solid var(--border);border-bottom:1px solid var(--border2);white-space:nowrap';
const _BC_TD = 'padding:5px 10px;text-align:right;font-size:13px;color:var(--text);border-right:1px solid var(--border);border-bottom:1px solid var(--border)';
const _BC_TDL = _BC_TD + ';text-align:left';
const _BC_TBL = 'border-collapse:separate;border-spacing:0;width:100%;font-size:13px;table-layout:auto';
// A column is left aligned when its first body cell is text (words), right aligned when it is a number, amount or a Match mark.
function _bcIsText(cellHtml) {
  const plain = String(cellHtml).replace(/<[^>]*>/g, '');
  return /[A-Za-z]{3,}/.test(plain) && !/^\s*(Match|MISMATCH|n\/a)\s*$/.test(plain);
}
function _bcTable(headCells, bodyRows, footRows) {
  const first = bodyRows.length ? bodyRows[0].cells : [];
  const left = headCells.map((h, i) => i === 0 || (first[i] != null && _bcIsText(first[i])));
  const rowHtml = (r) =>
    '<tr>' +
    r.cells.map((c, i) => '<td style="' + (left[i] ? _BC_TDL : _BC_TD) + (r.bold ? ';font-weight:700;background:var(--s1)' : '') + '">' + c + '</td>').join('') +
    '</tr>';
  return (
    '<div class="ch-tbl-outer"><table class="ch-tbl" style="' +
    _BC_TBL +
    '"><thead><tr>' +
    headCells.map((h, i) => '<th style="' + _BC_TH + (left[i] ? ';text-align:left' : '') + '">' + h + '</th>').join('') +
    '</tr></thead><tbody>' +
    bodyRows.map(rowHtml).join('') +
    '</tbody>' +
    (footRows && footRows.length ? '<tfoot>' + footRows.map(rowHtml).join('') + '</tfoot>' : '') +
    '</table></div>'
  );
}
function _bcRow(cells, bold) {
  return { cells, bold: !!bold };
}
function _bcH(text) {
  return '<div style="font-size:14px;font-weight:700;color:var(--em);margin:16px 0 6px">' + text + '</div>';
}
function _bcP(text) {
  return '<div style="font-size:13px;color:var(--text);margin:4px 0 8px;line-height:1.5">' + text + '</div>';
}
function _bcDate(iso) {
  return _escHtml(String(iso || '').slice(0, 10));
}

function _bcMeterHtml(model, pid, b, savingsYm) {
  const costBasis = getProjectCostBasis(pid); // the project setting "Bill credits in cost"
  const u = _escHtml(model.unit);
  const isElec = model.isElec;
  let h = '<div style="border-top:1px solid var(--border);margin-top:14px;padding-top:6px">';
  h += '<div style="font-size:15px;font-weight:700;color:var(--text)">' + _escHtml(model.meterName) + ' (' + _escHtml(model.commodity) + ', unit ' + u + ')</div>';
  if (model.invalidMonths) h += _bcP('<strong>' + _bcN(model.invalidMonths) + ' baseline month value(s) are not a month (YYYY-MM) and are left out of this view.</strong>');
  if (!model.months.length) return h + _bcP('This meter has no baseline months. No baseline calculation applies.') + '</div>';
  // 1. the record
  h += _bcH('1. The record');
  if (model.frozen && model.record) {
    const r = model.record;
    h += _bcP(
      'Stored frozen record. Version <strong>' + _bcE(r.version) + '</strong>, frozen <strong>' + _bcDate(r.frozenAt) + '</strong>, code version <strong>' + _bcE(r.codeVersion || 'not stored') +
        '</strong>, reason: <strong>' + _bcE(r.reason || 'not stored') + '</strong>. Baseline months: <strong>' + _bcE(r.months.join(', ')) + '</strong>. The site reads these values and never recomputes them from the bills or the weather.' +
        (r.hasInputs ? '' : ' This record has no stored inputs. The inputs below come from the bills now.'),
    );
    // the Baseline history table of the Baseline tab: the one renderer (renderBaselineHistoryPanel, app/utility-data.js)
    if (model.record.history.length) h += renderBaselineHistoryPanel(model.effMeter, getContractFrozenBaseline(model.effMeter));
  } else {
    h += _bcP('<strong>This meter has no stored frozen record.</strong> ' + (model.ownMonths ? '' : 'It has no baseline of its own, so the project baseline months are used. ') + 'The values below are built from the bills now by the same owner function the site uses (buildMoMap). They are not frozen.');
  }
  // 2. inputs
  h += _bcH('2. Inputs for each baseline month (bills and weather)');
  const zip = model.weatherZip ? 'weather station: ZIP ' + _escHtml(model.weatherZip) : 'no weather station set for this building';
  h += _bcP(
    model.weatherDriven
      ? 'Degree days come from the ' + zip + '. HDD = heating degree days, CDD = cooling degree days (base ' + WX_DD_BASE_F + ' °F, per month).'
      : 'Water, sewer and stormwater meters: no weather adjustment applies. No degree days are used.',
  );
  const inHead = ['Month', 'Bill start', 'Bill end', 'Days', 'Use (' + u + ')'];
  if (isElec) inHead.push('Actual kW', 'Billed kW');
  inHead.push('Cost ($, whole bill)');
  if (model.weatherDriven) inHead.push('HDD (°F-days)', 'CDD (°F-days)');
  const inRows = [];
  model.rows.forEach((row) =>
    row.perYear.forEach((py) => {
      const bl = py.bills.length ? py.bills : [null];
      bl.forEach((bill, i) => {
        const cells = [i === 0 ? _bcE(py.ym) : '', bill ? _bcDate(bill.start) : '-', bill ? _bcDate(bill.end) : '-', bill ? _bcN(bill.days) : '-', bill ? _bcN(bill.use) : '-'];
        if (isElec) cells.push(bill ? _bcN(bill.demandKW, 1) : '-', bill ? _bcN(bill.billedKW, 1) : '-');
        cells.push(bill ? (bill.cost == null ? '- missing on the bill' : _bcUsd(bill.cost)) : '-');
        if (model.weatherDriven) cells.push(i === 0 ? _bcN(py.hdd, 1) : '', i === 0 ? _bcN(py.cdd, 1) : '');
        inRows.push(_bcRow(cells));
      });
    }),
  );
  h += _bcTable(inHead, inRows);
  // 3. the fit
  h += _bcH('3. The fit (weather model)');
  if (!model.weatherDriven) {
    h += _bcP(
      model.weatherAdjustedWeatherFree
        ? '<strong>No weather fit is used for this meter type, but the stored baseline use is NOT the billed use.</strong> Step 5 shows the month values that differ. The stored value follows a weather fit that was applied when the record was frozen.'
        : 'No weather adjustment applies to this meter. The baseline use of a calendar month is the use of the bills, split by days (step 4).',
    );
    if (model.regOnWeatherFreeMeter) h += _bcP('<strong>Note:</strong> a weather fit is stored on this meter, but this view treats it as not applied. Check this meter.');
  } else if (!model.fit) {
    h += _bcP('<strong>No weather fit:</strong> model use = billed use, date-normalized. The owner found no weather fit for this meter.');
  } else {
    const f = model.fit;
    const fitRow = (name, x, ddName) =>
      x ? _bcRow([name, _bcN(x.intercept, 4), _bcN(x.slope, 4), _bcN(x.interceptRaw, 4), _bcN(x.bias, 4), x.r2 == null ? '-' : _bcN(x.r2, 3), _bcN(x.n)]) : '';
    h += _bcP('Model use of a month = intercept × days + slope × degree days of the month. This is the formula regressionBaseline (computations/regression.js) evaluates. Intercept is the bias-corrected value; the model adds up to the billed use of the baseline months.');
    h += _bcTable(
      ['Fit', 'Intercept (' + u + '/day)', 'Slope (' + u + '/°F-day)', 'Raw intercept', 'Bias', 'R²', 'Months (n)'],
      [fitRow('HDD fit', f.hdd), fitRow('CDD fit', f.cdd)].filter(Boolean).concat(
        f.dual
          ? [
              _bcRow(['Dual fit (HDD and CDD)', _bcN(f.dual.intercept, 4), 'HDD ' + _bcN(f.dual.slopeHDD, 4) + ' / CDD ' + _bcN(f.dual.slopeCDD, 4), _bcN(f.dual.interceptRaw, 4), _bcN(f.dual.bias, 4), f.dual.r2 == null ? '-' : _bcN(f.dual.r2, 3), _bcN(f.dual.n)]),
            ]
          : [],
      ),
    );
    const anyTerms = model.rows.map((r) => r.perYear.map((p) => p.terms).filter(Boolean)).flat()[0];
    h += _bcP(
      anyTerms
        ? 'Fit used by the site for this meter: <strong>' +
            (anyTerms.kind === 'dual' ? 'dual fit (HDD and CDD)' : _bcE(anyTerms.ddName) + ' fit') +
            '</strong>. Formula: <strong>model use = ' +
            (anyTerms.kind === 'dual'
              ? 'intercept × days + slope HDD × HDD + slope CDD × CDD'
              : 'intercept × days + slope × ' + _bcE(anyTerms.ddName)) +
            '</strong>.'
        : 'The fit has no usable term for the degree days of these months.',
    );
    if (isElec && model.kwFit && model.kwFit.fits) {
      const k = model.kwFit.fits;
      const kRow = (name, x) => (x ? _bcRow([name, _bcN(x.intercept, 4), _bcN(x.slope, 4), x.r2 == null ? '-' : _bcN(x.r2, 3), _bcN(x.n)]) : '');
      h += _bcP('kW fit: kW = intercept + slope × CDD of the month (never below 0). Actual kW is the baseline basis from July 2026. Billed kW is the basis before that.');
      h += _bcTable(['kW fit', 'Intercept (kW)', 'Slope (kW/°F-day)', 'R²', 'Months (n)'], [kRow('Actual kW', k.actual), kRow('Billed kW', k.billed)].filter(Boolean));
    }
  }
  // 4. date normalization
  h += _bcH('4. Date normalization (bill period split into calendar months)');
  h += _bcP(
    'Each bill is placed in one calendar month by billMonth (the month rule). The date split below is how getNormRows shares a bill across months: share = days of the bill in the month ÷ days of the bill. The baseline use of a month below is the whole bill placed in that month, not this split. The split feeds the date-normalized values in step 5.',
  );
  const dnRows = [];
  model.rows.forEach((row) =>
    row.perYear.forEach((py) =>
      py.bills.forEach((bill) =>
        dnRows.push(
          _bcRow([
            _bcE(py.ym),
            _bcDate(bill.start) + ' to ' + _bcDate(bill.end),
            _bcN(bill.days),
            bill.split.map((s) => _bcE(s.ym) + ': ' + _bcN(s.days) + ' days (' + _bcN(s.share * 100, 1) + '%)').join('; '),
          ]),
        ),
      ),
    ),
  );
  h += _bcTable(['Placed in month', 'Bill period', 'Bill days', 'Days in each calendar month (share)'], dnRows);
  // 5. result per calendar month
  h += _bcH('5. Baseline result per calendar month');
  h += _bcP(
    '<strong>Baseline use</strong> (weather and date normalized) is the stored model value. The savings use this number. <strong>Baseline cost</strong> = baseline use × the energy rate of the baseline month' +
      (isElec ? ' + baseline Actual kW × the total actual kW rate of the baseline month' : '') +
      ' + ' + (costBasis === 'billed' ? 'every other charge on the bill, credits and franchise fee included' : 'the fixed charges (customer charge, rKVA and similar); credits and the franchise fee are left out') + ', as billed (project setting "Bill credits in cost"). The site shows baseline use and baseline cost (step 6). <strong>Billed use</strong> and <strong>billed cost</strong> are the whole bills placed in the month; they are the inputs, not the baseline.',
  );
  const resHead = ['Calendar month', 'Normalized use (' + u + ')', 'Check: formula with the numbers', 'Billed use (' + u + ')', 'Baseline cost ($, ' + getCostBasisLabel(costBasis) + ')', 'Billed cost ($, whole bills)'];
  if (isElec) resHead.splice(4, 0, 'Baseline kW (Actual)');
  const resRows = model.rows.map((row) => {
    let formula = '-';
    if (!model.weatherDriven)
      formula = row.adjusted
        ? '<strong>Differs from billed use ' + _bcN(row.plainUse, 1) + ': a weather adjustment is in the stored value.</strong>'
        : 'No weather adjustment. Value = date-normalized billed use.';
    else {
      const parts = row.perYear
        .filter((p) => p.terms)
        .map((p) => {
          const t = p.terms;
          const dd = t.kind === 'dual' ? _bcN(t.intercept, 4) + ' × ' + _bcN(t.normDays) + ' + ' + _bcN(t.slopeHDD, 4) + ' × ' + _bcN(t.hdd, 1) + ' + ' + _bcN(t.slopeCDD, 4) + ' × ' + _bcN(t.cdd, 1) : _bcN(t.intercept, 4) + ' × ' + _bcN(t.normDays) + ' + ' + _bcN(t.slope, 4) + ' × ' + _bcN(t.dd, 1);
          return _bcE(p.ym) + ': ' + dd + ' = ' + _bcN(t.value, 1);
        });
      formula = parts.length ? parts.join('<br>') + (row.perYear.length > 1 ? '<br>mean = ' + _bcN(row.modelMean, 1) : '') + '<br>' + (row.overrideYms && row.overrideYms.length && row.modelMatch === false ? '<span style="font-weight:700;color:var(--warn)">MANUAL OVERRIDE</span> - the user typed ' + _bcN(row.overrideValues[0], 1) + ' for this month (m.baseline.overrides). The stored value is that number, not this formula result.' : _bcMark(row.modelMatch) + ' with the stored value') : 'no degree days stored';
    }
    const cells = [_bcE(row.label) + ' (' + _bcE(row.yms.join(', ')) + ')', _bcN(row.stored.use, 1), formula, _bcN(row.stored.billedUse, 1)];
    if (isElec) cells.push(_bcN(row.stored.kw, 1));
    cells.push(_bcUsd(row.stored.cost), _bcUsd(row.stored.billedCost));
    return _bcRow(cells);
  });
  const tot = model.total;
  const totCells = ['Total', _bcN(tot.use, 1), '', _bcN(tot.billedUse, 1)];
  if (isElec) totCells.push('');
  totCells.push(_bcUsd(tot.cost), _bcUsd(tot.billedCost));
  h += _bcTable(
    resHead.length === totCells.length + 0 ? resHead : resHead,
    resRows,
    [_bcRow(totCells, true)],
  );
  if (isElec && model.kwFit && model.kwFit.fits && model.kwFit.fits.actual) {
    h += _bcP('Baseline kW of a month = Actual kW fit at the baseline CDD of the month: kW = intercept + slope × CDD.');
    h += _bcTable(
      ['Calendar month', 'CDD (°F-days)', 'Formula with the numbers', 'Stored baseline kW', 'Check'],
      model.rows
        .filter((r) => r.kwTerm)
        .map((r) =>
          _bcRow([
            _bcE(r.label),
            _bcN(r.kwTerm.cddMean, 1),
            _bcN(r.kwTerm.fit.intercept, 4) + ' + ' + _bcN(r.kwTerm.fit.slope, 4) + ' × ' + _bcN(r.kwTerm.cddMean, 1) + ' = ' + _bcN(r.kwTerm.recheck, 2),
            _bcN(r.kwTerm.stored, 2),
            _bcMark(r.kwTerm.recheck == null ? null : _bcNear(r.kwTerm.recheck, r.kwTerm.stored, 0.005)),
          ]),
        ),
    );
  }
  // 6. totals of the meter
  h += _bcH('6. Totals of this meter');
  const own = model.owner;
  const ownUse = isElec ? own.kwh : model.commodity === 'Gas' ? own.therms : model.commodity === 'Propane' ? own.gallons : own.kgal;
  h += _bcP('The total adds the 12 calendar months of step 5 (baseline use and baseline cost). The site number is getMeterBaselineTotals (computations/normalization.js).');
  h += _bcTable(
    ['Value', 'This view (sum of the months)', 'Site shows', 'Check'],
    [
      _bcRow(['Baseline use (' + u + ')', _bcN(tot.use, 2), _bcN(ownUse, 2), _bcMark(_bcNear(tot.use, ownUse, 0.01))]),
      _bcRow(['Baseline cost ($, ' + getCostBasisLabel(costBasis) + ')', _bcUsd(tot.cost), _bcUsd(own.cost), _bcMark(_bcNear(tot.cost, own.cost, 0.01))]),
    ],
  );
  // 7. savings link
  h += _bcH('7. Savings link');
  if (!model.frozen) h += _bcP('Savings are not shown here: this meter has no stored frozen record.');
  else {
    const sv = baselineCalcSavingsMonth(pid, b, model, savingsYm);
    if (!sv.rows.length) h += _bcP('No savings month is available for this meter (no contract, no month after the baseline, or the record is not complete).');
    else {
      const sel = sv.rows.map((r) => '<option value="' + _bcE(r.ym) + '"' + (r.ym === savingsYm ? ' selected' : '') + '>' + _bcE(r.ym) + '</option>').join('');
      h += _bcP('Month: <select style="font-size:13px" data-bc-action="month"><option value="">Choose a month</option>' + sel + '</select>');
      const r = sv.row;
      if (r) {
        const mo = parseInt(r.ym.slice(5, 7), 10) - 1;
        const storedMo = model.rows.find((x) => x.mo === mo);
        h += _bcP(
          'Baseline use of ' + _bcE(r.ym.slice(5, 7)) + ' = stored normalized use ' + (storedMo ? _bcN(storedMo.stored.use, 1) : '-') + ' ' + u + ' (step 5). The savings function used ' + _bcN(r.expUsage, 1) + ' ' + u + ' ' +
            _bcMark(storedMo ? _bcNear(storedMo.stored.use, r.expUsage, 0.01) : null) + '. Savings = (baseline use − actual use) × the rate of the month. The row below is the Meter Performance table (buildMeterPerfTableHTML, lib/perf-table.js) for this month.',
        );
        // the Meter Performance table itself, for the chosen month (the one renderer; its rows are the getMeterSavings rows)
        const perf = buildMeterPerfTableHTML(model.effMeter, model.bills, model.incl, { mode: 'tab', projId: pid, bldgId: b.id, filterYMs: [r.ym], wrapperId: 'bc-perf-wrap' });
        h += perf && perf.html ? '<div>' + perf.html + '</div>' : '';
      }
    }
  }
  return h + '</div>';
}

function _bcProjectTotalsHtml(pm) {
  const costBasis = getProjectCostBasis(pm.pid); // the project setting "Bill credits in cost"
  let h = _bcH('Project totals and the numbers the site shows');
  h += _bcP(
    'The site shows the baseline in more than one way. Each way has its own definition. This view adds the stored baseline values of the meters named in each definition, and compares the sum with the number the site shows.',
  );
  const A = pm.defA;
  const B = pm.defB;
  h += _bcTable(
    ['Definition', 'Which meters', 'This view', 'Site shows', 'Check'],
    [
      _bcRow(['A. Project Baseline, All Buildings table (baseline cost)', 'Every meter of every building (water, sewer, stormwater, and meters not in savings included). Source: _udBuildingAllBaseline', _bcUsd(A.cost), _bcUsd(A.ownerCost), _bcMark(_bcNear(A.cost, A.ownerCost, 0.01))]),
      _bcRow(['A. kWh', 'Electric meters of definition A', _bcN(A.kwh), _bcN(A.ownerKwh), _bcMark(_bcNear(A.kwh, A.ownerKwh, 0.01))]),
      _bcRow(['A. Therms', 'Gas meters of definition A', _bcN(A.therms), _bcN(A.ownerTherms), _bcMark(_bcNear(A.therms, A.ownerTherms, 0.01))]),
      _bcRow(['B. Project header and Dashboard Baseline (baseline cost)', 'Meters in savings, buildings with floor area, calculated commodities. Source: getProjectBaselineTotals', _bcUsd(B.cost), _bcUsd(B.ownerCost), _bcMark(_bcNear(B.cost, B.ownerCost, 0.01))]),
      _bcRow(['B. kWh', 'Electric meters of definition B', _bcN(B.kwh), _bcN(B.ownerKwh), _bcMark(_bcNear(B.kwh, B.ownerKwh, 0.01))]),
      _bcRow(['B. Therms', 'Gas meters of definition B', _bcN(B.therms), _bcN(B.ownerTherms), _bcMark(_bcNear(B.therms, B.ownerTherms, 0.01))]),
      _bcRow(['B. Gallons', 'Propane meters of definition B', _bcN(B.gallons), _bcN(B.ownerGallons), _bcMark(_bcNear(B.gallons, B.ownerGallons, 0.01))]),
    ],
  );
  h += _bcP(
    '<strong>C. Reports</strong> (Baseline cost in the savings reports): the same stored baseline cost of the calendar month (getMeterBaselineMonths, computations/normalization.js), read once per report month.',
  );
  h += _bcP(
    '<strong>Baseline cost</strong> (Matt, 2026-12-01) = baseline use × the energy rate of the baseline month + (electric) baseline Actual kW × the total actual kW rate of the baseline month + ' + (costBasis === 'billed' ? 'every other charge on the bill (credits and franchise fee included)' : 'the fixed charges (credits and franchise fee left out)') + ', as billed. The prices are those of the baseline month. It is stored with the baseline and does not change with later bills or weather.',
  );
  return h;
}

function _bcBuildingHtml(bm, pid) {
  let h = '<div style="border-top:1px solid var(--border);margin-top:14px;padding-top:6px"><div style="font-size:15px;font-weight:700;color:var(--text)">Building: ' + _escHtml(bm.name) + '</div>';
  h += _bcTable(
    ['Meter', 'Commodity', 'Baseline use', 'Unit', 'Baseline cost ($, ' + getCostBasisLabel(getProjectCostBasis(pid)) + ')', 'Site shows (cost)', 'Check'],
    bm.meters
      .filter((m) => m.months.length)
      .map((m) => _bcRow([_escHtml(m.meterName), _escHtml(m.commodity), _bcN(m.total.use, 1), _escHtml(m.unit), _bcUsd(m.total.cost), _bcUsd(m.owner.cost), _bcMark(_bcNear(m.total.cost, m.owner.cost, 0.01))])),
    [_bcRow(['Building total', '', '', '', _bcUsd(bm.total.cost), _bcUsd(bm.owner.cost), _bcMark(_bcNear(bm.total.cost, bm.owner.cost, 0.01))], true)],
  );
  h += _bcP('The building total adds the meter totals above. The site number is the Project Baseline "All Buildings" row of the building (_udBuildingAllBaseline).');
  // the building Baseline Data table of the Energy Graphics page and the report: the one renderer (_buildBaselineDataHtml, app/calculators.js)
  if (typeof _buildBaselineDataHtml === 'function') h += _bcH('The Baseline Data table of this building (the same table the report and the Energy Graphics page show)') + _buildBaselineDataHtml(bm.b, pid);
  return h + '</div>';
}

function renderBaselineCalcPanel() {
  const st = blCalcState;
  const pid = st.pid;
  const pm = baselineCalcProjectModel(pid);
  const bldgOpts = pm.buildings.map((x) => '<option value="' + _escHtml(x.b.id) + '"' + (String(x.b.id) === String(st.bid) ? ' selected' : '') + '>' + _escHtml(x.name) + '</option>').join('');
  const bm = st.bid ? pm.buildings.find((x) => String(x.b.id) === String(st.bid)) : null;
  const meterOpts = bm ? bm.meters.map((x) => '<option value="' + _escHtml(x.meterId) + '"' + (String(x.meterId) === String(st.mid) ? ' selected' : '') + '>' + _escHtml(x.meterName) + '</option>').join('') : '';
  let h =
    '<div id="blCalcPanel" style="margin:10px 0;padding:10px 14px;border:1px solid var(--border);border-radius:6px;background:var(--s2)">' +
    '<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;font-size:13px;color:var(--text)"><strong style="font-size:15px">Baseline calculation</strong>' +
    '<label>Show: <select style="font-size:13px" data-bc-action="building"><option value="">Whole project</option>' + bldgOpts + '</select></label>' +
    (bm ? '<label>Meter: <select style="font-size:13px" data-bc-action="meter" data-bid="' + _escHtml(String(st.bid)) + '"><option value="">Whole building</option>' + meterOpts + '</select></label>' : '') +
    '<button class="ud-incl-btn" data-bc-action="close">Hide calculation</button></div>' +
    _bcP('This view reads the stored baseline and the owner functions. It changes nothing.');
  if (bm && st.mid) {
    const mm = bm.meters.find((x) => String(x.meterId) === String(st.mid));
    if (mm) h += _bcMeterHtml(mm, pid, bm.b, st.ym);
  } else if (bm) {
    h += _bcBuildingHtml(bm, pid);
    bm.meters.filter((m) => m.months.length).forEach((m) => (h += _bcMeterHtml(m, pid, bm.b, st.ym)));
  } else {
    h += _bcProjectTotalsHtml(pm);
    pm.buildings.forEach((x) => (h += _bcBuildingHtml(x, pid)));
  }
  return h + '</div>';
}

// The entry button and the host of the view. scope: bid and mid null = whole project.
function renderBaselineCalcEntry(pid, bid, mid) {
  const showPanel = blCalcState.open && String(blCalcState.pid) === String(pid);
  // the ids go into data- attributes (escaped); the click is handled by the one listener at the end of this file
  return (
    '<div style="margin:8px 0"><button class="ud-incl-btn" data-bc-action="open" data-pid="' +
    _escHtml(pid) +
    '" data-bid="' +
    _escHtml(bid || '') +
    '" data-mid="' +
    _escHtml(mid || '') +
    '">Show calculation</button></div><div data-bc-host="1">' +
    (showPanel ? renderBaselineCalcPanel() : '') +
    '</div>'
  );
}
function _bcRefresh() {
  const html = blCalcState.open ? renderBaselineCalcPanel() : '';
  document.querySelectorAll('[data-bc-host]').forEach((host) => {
    host.innerHTML = html;
  });
}
function baselineCalcOpen(pid, bid, mid) {
  blCalcState = { open: true, pid, bid, mid, ym: null };
  _bcRefresh();
}
function baselineCalcClose() {
  blCalcState.open = false;
  _bcRefresh();
}
function baselineCalcSetScope(bid, mid) {
  blCalcState.bid = bid || null;
  blCalcState.mid = mid || null;
  blCalcState.ym = null;
  _bcRefresh();
}
function baselineCalcSetMonth(ym) {
  blCalcState.ym = ym || null;
  _bcRefresh();
}
// One delegated listener for the buttons and selects of this view. Ids are read from el.dataset or el.value, never from code text.
function _bcOnEvent(ev) {
  const el = ev.target && ev.target.closest ? ev.target.closest('[data-bc-action]') : null;
  if (!el) return;
  const action = el.dataset.bcAction;
  const isClick = ev.type === 'click';
  if (isClick && action === 'open') baselineCalcOpen(el.dataset.pid, el.dataset.bid || null, el.dataset.mid || null);
  else if (isClick && action === 'close') baselineCalcClose();
  else if (!isClick && action === 'building') baselineCalcSetScope(el.value, null);
  else if (!isClick && action === 'meter') baselineCalcSetScope(el.dataset.bid, el.value);
  else if (!isClick && action === 'month') baselineCalcSetMonth(el.value);
}
if (typeof document !== 'undefined') {
  document.addEventListener('click', _bcOnEvent);
  document.addEventListener('change', _bcOnEvent);
}
