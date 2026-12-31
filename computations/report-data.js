// computations/report-data.js — Report data collection (canonical source)

/**
 * collectUtilityAuditData — Utility Audit / EUI Report v1 (2026-09-06).
 *
 * Builds a per-building annual spend-by-commodity table + campus roll-up, and
 * per-building EUI where floor area exists, straight from the app's own loaded
 * utility data. Baseline-free — no regression, no baseline months required.
 *
 * Reused verbatim from existing shipped logic (do not re-derive):
 *   - getNormRows(m, bills, incl, null, projId) (computations/normalization.js) — prorates
 *     each bill's usage/cost across the calendar months it spans.
 *   - computeKBtu(kwh, therms, propaneGal) (computations/eui.js) — canonical
 *     kBtu conversion factors (electric, gas, propane: computations/physics.js).
 *
 * Trust rule (per commodity row from getNormRows): `cost` is trustworthy for every
 * commodity. `usage` is only trustworthy for Electric/Gas/Propane — other commodities'
 * usage field in getNormRows falls back through mismatched bill fields and must not
 * be displayed or summed as a quantity.
 *
 * @param {number} projId - Project ID
 * @param {Array<string>|null} buildingIds - optional building-id filter; null/empty = all buildings
 * @returns {object|null} {
 *   project: { name, id },
 *   period: { startYm, endYm },            // trailing-12 window actually covered by bill data
 *   buildings: [{
 *     id, name, sqft, hasSqft, hasMeter,
 *     commodities: {
 *       Electric: { kwh, cost }, Gas: { therms, cost }, Water: { cost }, Sewer: { cost },
 *       Stormwater: { cost }, Steam: { cost }, Propane: { gal, cost },
 *       // every commodity also carries meters (count of its meters in the building) and coverage (null with no meter, else
 *       // { months, missing:[YYYY-MM], gaps:[{ meter, missing:[YYYY-MM], noBills }], older:[YYYY-MM] }: the months of the 12 that end at the newest row of
 *       // the commodity, the months with no row of any meter, the meters that miss other months, and the months
 *       // before the 12 that the amount holds, because it is made of the 12 newest rows of each meter). Display only: no amount reads them.
 *     },
 *     totalCost, kBtu, eui,                // eui: number | null (null when no sqft or no kBtu)
 *   }],
 *   campus: {
 *     totalSqft, totalCost, totalKBtu, campusEUI,   // totalKBtu: the buildings with square footage; campusEUI: number | null (no square footage or no energy)
 *     flags: { noSqft: [names], noMeter: [names], missingMonths: [names of buildings with fewer than 12 months or a meter with gaps] },
 *   },
 * } or null if the project/buildings can't be found.
 */
function collectUtilityAuditData(projId, buildingIds) {
  const p = projects.find((x) => x.id === projId);
  if (!p) return null;

  let bldgs = getUDBldgs(projId);
  if (buildingIds && buildingIds.length) bldgs = bldgs.filter((b) => buildingIds.includes(String(b.id)));
  if (!bldgs.length) return null;

  let earliestYm = null,
    latestYm = null;

  const outBuildings = bldgs.map((b) => {
    const sqft = parseFloat(b.sqft || 0);
    const hasSqft = sqft > 0;
    const meters = b.meters || [];
    let hasMeter = false;

    const commodities = {
      Electric: { kwh: 0, cost: 0 },
      Gas: { therms: 0, cost: 0 },
      Water: { cost: 0 },
      Sewer: { cost: 0 },
      Stormwater: { cost: 0 },
      Steam: { cost: 0 },
      Propane: { gal: 0, cost: 0 },
    };
    // Which meters made each yearly amount, and which months have no bill (display only; no amount reads it).
    // meters = every meter of the commodity in the building. meterRows = per meter { label, yms, amountYms }: the months with a row, and those the amount holds.
    // coverage is made from them after the loop (see below).
    Object.keys(commodities).forEach((name) => {
      commodities[name].meters = 0;
      commodities[name].coverage = null;
    });
    const meterRows = {};

    meters.forEach((m) => {
      const bills = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
      const c = commodities[m.commodity];
      const ownRows = { label: m.meter || m.account || '', yms: new Set(), amountYms: [] };
      if (c) {
        c.meters++;
        (meterRows[m.commodity] = meterRows[m.commodity] || []).push(ownRows);
      }
      if (!bills.length) return;
      const incl = m.inclusive !== false;
      const allRows = getNormRows(m, bills, incl, null, projId);
      // Trailing 12 months — mirrors the shipped loop at app/utility-data.js:1815-1848.
      // Exclude propane's explicit zero-fill rows (2026-09-10 guard) so they
      // don't displace real months out of the window — same fix as the
      // Building Comparison radar's trailing-12 gather.
      const t12 = allRows.filter((r) => !r.zeroFill).slice(-12);
      if (!t12.length) return;
      hasMeter = true;
      if (c) {
        allRows.forEach((r) => !r.zeroFill && ownRows.yms.add(r.ym));
        ownRows.amountYms = t12.map((r) => r.ym);
      }
      t12.forEach((r) => {
        if (!earliestYm || r.ym < earliestYm) earliestYm = r.ym;
        if (!latestYm || r.ym > latestYm) latestYm = r.ym;
        if (!c) return; // commodity not tracked in this report (e.g. unknown/custom type)
        // UA-D1 (Matt 2026-12-30, "Include it"): the actual cost of a bill is getBillChargesCost with the cost basis of the project
        // (gas = gas charge + customer charge), the rule of the baseline and savings pages. chargesCost holds it, prorated per month.
        c.cost += (m.commodity === 'Gas' ? r.chargesCost : r.cost) || 0;
        // Usage is only trustworthy for Electric/Gas/Propane (see file header note).
        if (m.commodity === 'Electric') c.kwh += r.usage || 0;
        else if (m.commodity === 'Gas') c.therms += r.usage || 0;
        else if (m.commodity === 'Propane') c.gal += r.usage || 0;
      });
    });

    // Coverage per commodity: months = the months with a row of ANY meter, in the 12 that end at the newest row of the
    // commodity; missing = the other months of the 12. A meter gap = a month between the meter's own first and last row
    // (same 12 months) with no row of the meter and not in missing; a meter with no bills while another has bills is a gap.
    // A meter that was replaced (one ends, the next begins) has no gap.
    Object.keys(meterRows).forEach((name) => {
      const list = meterRows[name];
      const allYms = list.flatMap((mr) => [...mr.yms]);
      if (!allYms.length) {
        commodities[name].coverage = { months: 0, missing: [], gaps: [], older: [] };
        return;
      }
      const newestYm = allYms.reduce((a, y) => (y > a ? y : a));
      const windowYms = presentedMonthRange(addMonth(newestYm, -11), newestYm);
      const inWindow = new Set(windowYms);
      const have = new Set(allYms.filter((y) => inWindow.has(y)));
      const missing = windowYms.filter((y) => !have.has(y));
      const gaps = [];
      list.forEach((mr) => {
        if (!mr.yms.size) return gaps.push({ meter: mr.label, missing: [], noBills: true });
        const own = [...mr.yms].filter((y) => inWindow.has(y)).sort();
        if (!own.length) return;
        const gapYms = presentedMonthRange(own[0], own[own.length - 1]).filter((y) => !mr.yms.has(y) && have.has(y));
        if (gapYms.length) gaps.push({ meter: mr.label, missing: gapYms, noBills: false });
      });
      const older = [...new Set(list.flatMap((mr) => mr.amountYms))].filter((y) => y < windowYms[0]).sort();
      commodities[name].coverage = { months: have.size, missing, gaps, older };
    });

    const totalCost = Object.values(commodities).reduce((s, c) => s + (c.cost || 0), 0);
    const kBtu = computeKBtu(commodities.Electric.kwh, commodities.Gas.therms, commodities.Propane.gal);
    const eui = hasSqft && kBtu > 0 ? kBtu / sqft : null;

    return {
      id: b.id,
      name: b.name || 'Building',
      sqft,
      hasSqft,
      hasMeter,
      commodities,
      totalCost,
      kBtu,
      eui,
    };
  });

  // Campus roll-up — mirrors the shipped math at app/utility-data.js:1397-1398. The shared/
  // central-plant meter case is handled implicitly: that meter simply lives under whichever
  // building record owns it, and its kBtu/cost roll into campusKBtu/campusCost like any other.
  // Energy use intensity: a building with no square footage enters neither part (its energy would add to the numerator with
  // nothing in the denominator). The campus cost holds every building.
  let campusKBtu = 0,
    campusCost = 0,
    campusSqft = 0;
  const noSqft = [],
    noMeter = [],
    missingMonths = [];
  outBuildings.forEach((b) => {
    campusCost += b.totalCost;
    if (b.hasSqft) {
      campusKBtu += b.kBtu;
      campusSqft += b.sqft;
    } else noSqft.push(b.name);
    if (!b.hasMeter) noMeter.push(b.name);
    else if (Object.values(b.commodities).some((c) => c.coverage && (c.coverage.months < 12 || c.coverage.gaps.length))) missingMonths.push(b.name);
  });

  return {
    project: { name: p.name, id: p.id },
    period: { startYm: earliestYm, endYm: latestYm },
    buildings: outBuildings,
    campus: {
      totalSqft: campusSqft,
      totalCost: campusCost,
      totalKBtu: campusKBtu,
      campusEUI: campusSqft > 0 && campusKBtu > 0 ? campusKBtu / campusSqft : null,
      flags: { noSqft, noMeter, missingMonths },
    },
  };
}

/**
 * getReportCoverage — the ONE rule for which months a report covers (Matt 2026-10-27).
 *
 * The period ends at the last month that has a REAL bill for an included meter. A month filled
 * with zero by getNormRows (a delivery meter such as propane with no bill after the last
 * delivery, flag zeroFill) is not a bill and never extends the period. The report-date month
 * does not extend it either. Every report page, chart and table reads its month list and the
 * "bills through" dates from this one result (collectReportData -> data.period).
 *
 * Eligible meters: the rule _rptMeterEligible (app/report-engine.js), energy commodities with a
 * baseline of 3 months or more, and meterIds when the caller passes a selection.
 * A bill counts when billMonth(bill) is after the meter's last baseline month.
 *
 * @param {string|number} projId
 * @param {Array<string>|null} meterIds   user selection; null/empty = every eligible meter
 * @param {Array<string>|null} buildingIds user building selection; null/empty = every building (the same
 *   building/meter set collectReportData reports on)
 * @param {string} [reqStartYm]           optional YYYY-MM: the user's first month (clamps start)
 * @param {string} [reqEndYm]             optional YYYY-MM: the user's last month (clamps end)
 * electricThrough/gasThrough/deliveryThrough/lastBillDate are the latest bill dates INSIDE startYm..endYm
 * (a date after the last day of endYm shows that last day). They are for the Generate Report dialog only; no printed page uses them.
 * @returns {{startYm:string, endYm:string, yms:string[], lastBillDate:string,
 *   gasThrough:string, electricThrough:string, deliveryThrough:string, hasData:boolean,
 *   complete:boolean, missing:Array, waitingText:string}}
 *   yms = every month from startYm to endYm, startYm/endYm '' when no meter has a bill after its baseline.
 *
 * Completeness (Matt 2026-10-27): the period is complete only when EVERY included monthly meter
 * (electric, gas) has a bill for EVERY month of the requested range (reqStartYm..reqEndYm, else
 * startYm..endYm). `missing` lists {commodity, building, meter, ym} for each gap and `waitingText`
 * is the plain line "waiting for Gas High School Sep 2026, ... bills". A delivery meter (propane)
 * has no monthly bill, so it never makes a period incomplete. Completeness does NOT change any
 * printed number and the report never prints it; the Generate Report dialog and the file name use it.
 */
function getReportCoverage(projId, meterIds, reqStartYm, reqEndYm, buildingIds) {
  const idSet = meterIds && meterIds.length ? new Set(meterIds.map(String)) : null;
  const bldgSet = buildingIds && buildingIds.length ? new Set(buildingIds.map(String)) : null;
  const energy = ['Electric', 'Gas', 'Propane'];
  let first = '',
    last = '';
  const billDates = []; // {commodity, ym, d}: clamped to the period below
  const monthly = []; // monthly-billed meters: {m, building, blEnd, have}
  getUDBldgs(projId).forEach((b) =>
    (b.meters || []).forEach((m) => {
      if (bldgSet && !bldgSet.has(String(b.id))) return;
      if (_rptMeterEligible(projId, m)) return;
      if (idSet && !idSet.has(String(m.id))) return;
      if (energy.indexOf(m.commodity) < 0) return;
      const bl = m.baseline;
      if (!bl || !bl.months || bl.months.length < 3) return;
      const blEnd = bl.months.slice().sort().pop();
      const bills = (m.bills || []).filter((x) => x && (x.end || x.start));
      const have = {};
      if (!DELIVERY_COMMODITIES.has(m.commodity))
        monthly.push({ m: m, building: b.name || 'Unnamed', blEnd: blEnd, have: have });
      bills.forEach((x) => {
        const ym = billMonth(x, m.bills);
        if (!ym || ym <= blEnd) return;
        have[ym] = true;
        if (!first || ym < first) first = ym;
        if (!last || ym > last) last = ym;
        billDates.push({ commodity: m.commodity, ym: ym, d: String(x.end || x.start).slice(0, 10) });
      });
    }),
  );
  let startYm = first,
    endYm = last;
  if (reqStartYm && startYm && reqStartYm > startYm) startYm = reqStartYm;
  if (reqEndYm && endYm && reqEndYm < endYm) endYm = reqEndYm;
  const span = (a, z) => {
    const out = [];
    if (!a || !z) return out;
    let y = Number(a.slice(0, 4)),
      mo = Number(a.slice(5, 7));
    while (y + '-' + String(mo).padStart(2, '0') <= z) {
      out.push(y + '-' + String(mo).padStart(2, '0'));
      if (++mo > 12) {
        mo = 1;
        y++;
      }
    }
    return out;
  };
  const yms = span(startYm, endYm);
  const through = { Electric: '', Gas: '', Propane: '' };
  const periodEndDate = endYm ? endYm + '-' + String(new Date(Number(endYm.slice(0, 4)), Number(endYm.slice(5, 7)), 0).getDate()).padStart(2, '0') : '';
  billDates.forEach((x) => {
    if (x.ym < startYm || x.ym > endYm) return;
    const d = x.d > periodEndDate ? periodEndDate : x.d; // a bill that runs past the period end shows the period end
    if (d > through[x.commodity]) through[x.commodity] = d;
  });
  if (!yms.length) {
    startYm = '';
    endYm = '';
  }
  // Completeness over the range the user asked for (not clamped to the months with bills).
  const wantYms = span(reqStartYm || first, reqEndYm || last);
  const missing = [];
  monthly.forEach((x) =>
    wantYms.forEach((ym) => {
      if (ym > x.blEnd && !x.have[ym])
        missing.push({ commodity: x.m.commodity, building: x.building, meter: x.m.id, ym: ym });
    }),
  );
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const names = missing.map(
    (x) => x.commodity + ' ' + x.building + ' ' + MON[Number(x.ym.slice(5, 7)) - 1] + ' ' + x.ym.slice(0, 4),
  );
  const waitingText = names.length
    ? 'waiting for ' + names.slice(0, 6).join(', ') + (names.length > 6 ? ' and ' + (names.length - 6) + ' more' : '') + ' bills'
    : '';
  const lastBillDate = [through.Electric, through.Gas].reduce((a, x) => (x > a ? x : a), '');
  return {
    startYm: startYm,
    endYm: endYm,
    yms: yms,
    lastBillDate: lastBillDate,
    electricThrough: through.Electric,
    gasThrough: through.Gas,
    deliveryThrough: through.Propane,
    hasData: yms.length > 0,
    complete: yms.length > 0 && missing.length === 0,
    missing: missing,
    waitingText: waitingText,
  };
}

// projectBillsToUpload(projId, today) - the ONE list of the bills a person must upload for a project (Matt 2026-12-30, item 4a5d1662).
// One row per missing bill period, from the two existing owners: computeMeterGaps (normalization.js: a gap between two bills of a
// meter) and a late bill (the next bill after the last one should exist by now). It never decides a gap itself.
// A late bill uses the meter's OWN rhythm from its real bills: the middle length of its last 6 bills of 62 days or less (LONG_BILL_DAYS),
// at least 3 such bills; the next period ends one length after the last bill, and the bill is late when `today` is after that end plus the
// meter's usual days from period end to bill date (billDate, 0 when the bills carry none). A late row is also needed only while the project
// still receives bills: its newest bill ends within LONG_BILL_DAYS of `today` (else the project is closed or an old audit and not a late bill).
// Not listed: a delivery meter (propane has no monthly bill), a meter marked closed (m.active === false), a meter with no bills.
// A meter excluded from the baseline IS listed (flag inBaseline = false): its bills are still needed.
// A late bill is listed only when even the meter's longest period has ended. A gap or late span of several periods shows `count` (the number of bills) only when the meter's own period lengths prove it: exactly one
// whole number of periods fits between its shortest and longest period; else count is null and only the dates show.
// today = 'YYYY-MM-DD'. Returns rows newest first inside each building, buildings in project order:
// { bldgId, bldgName, meterId, commodity, provider, account, meterNumber, from, to, days, count, kind: 'gap'|'late', inBaseline, cycle }
// from/to are the dates the missing bills cover (a gap: end of the bill before to start of the bill after; late: end of the last bill to the
// end of the last period that has ended). cycle = the meter's usual period length in days (null when it has no rhythm).
function projectBillsToUpload(projId, today) {
  const todayIso = String(today || '').slice(0, 10);
  const isoOf = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const plusDays = (iso, n) => {
    const d = _parseISO(iso);
    d.setDate(d.getDate() + n);
    return isoOf(d);
  };
  const median = (list) => {
    const s = list.slice().sort((a, b) => a - b);
    const h = s.length >> 1;
    return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
  };
  const metersOut = [];
  let projNewest = '';
  (getUDBldgs(projId) || []).forEach((b) => {
    if (b && b._unmatchedSentinel === true) return;
    (b.meters || []).forEach((m) => {
      if (m.active === false) return;
      if (DELIVERY_COMMODITIES.has(m.commodity) || String(m.commodity || '').toLowerCase() === 'propane') return;
      const bills = (m.bills || []).filter((x) => x && x.start && x.end).sort((x, y) => _parseISO(x.start) - _parseISO(y.start));
      if (!bills.length) return;
      const lastEnd = bills.reduce((a, x) => (_parseISO(x.end) > _parseISO(a) ? x.end : a), bills[0].end);
      if (!projNewest || _parseISO(lastEnd) > _parseISO(projNewest)) projNewest = lastEnd;
      metersOut.push({ b: b, m: m, bills: bills, lastEnd: lastEnd });
    });
  });
  const projActive = !!projNewest && !!todayIso && calcDays(projNewest, todayIso, false) <= LONG_BILL_DAYS;
  const rows = [];
  metersOut.forEach((x) => {
    const m = x.m;
    const inBaseline = !isBaselineExcluded(projId, m.id);
    const lens = x.bills.map((bl) => calcDays(bl.start, bl.end, false)).filter((n) => n > 0 && n <= LONG_BILL_DAYS);
    const rhythm = lens.length >= 3 ? { cycle: median(x.bills.map((bl) => calcDays(bl.start, bl.end, false)).filter((n) => n > 0 && n <= LONG_BILL_DAYS).slice(-6)), min: Math.min.apply(null, lens), max: Math.max.apply(null, lens) } : null;
    const base = {
      bldgId: x.b.id,
      bldgName: x.b.name || 'Unnamed',
      meterId: m.id,
      commodity: m.commodity || '',
      provider: m.provider || '',
      account: m.account || '',
      meterNumber: m.meter || ((x.bills.map((bl) => bl.meterNumber).filter(Boolean).pop()) || ''),
      inBaseline: inBaseline,
      cycle: rhythm ? Math.round(rhythm.cycle) : null,
    };
    // How many bills fit a span: a whole number n with n * shortest <= span <= n * longest, only when exactly one n fits.
    const fit = (span) => {
      if (!rhythm || !(span > 0)) return null;
      const ns = [];
      for (let n = 1; n <= 24; n++) if (n * rhythm.min <= span && span <= n * rhythm.max) ns.push(n);
      return ns.length === 1 ? ns[0] : null;
    };
    computeMeterGaps(m, inBaseline).forEach((g) => {
      rows.push(Object.assign({}, base, { kind: 'gap', from: g.earlier, to: g.later, days: g.days, count: fit(calcDays(g.earlier, g.later, false)) }));
    });
    if (!projActive || !rhythm || !todayIso) return;
    const lags = x.bills
      .map((bl) => (bl.billDate ? calcDays(bl.end, bl.billDate, false) : ''))
      .filter((n) => n !== '' && n >= 0 && n <= LONG_BILL_DAYS)
      .slice(-6); // the recent bills: the utility's habit changes over the years
    const lag = lags.length ? median(lags) : 0;
    // Late only when even the meter's LONGEST period has ended (and the usual days to the bill date have passed): no false alarm.
    const sinceLast = calcDays(x.lastEnd, todayIso, false) - lag;
    const nMin = Math.floor(sinceLast / rhythm.max);
    const nMax = Math.floor(sinceLast / rhythm.min);
    if (!(nMin >= 1)) return;
    const cycle = Math.round(rhythm.cycle);
    rows.push(Object.assign({}, base, {
      kind: 'late',
      from: x.lastEnd,
      to: plusDays(x.lastEnd, nMin * cycle),
      days: nMin * cycle,
      count: nMin === nMax ? nMin : null,
    }));
  });
  const order = {};
  (getUDBldgs(projId) || []).forEach((b, i) => (order[b.id] = i));
  rows.sort((p, q) => order[p.bldgId] - order[q.bldgId] || (_parseISO(q.from) - _parseISO(p.from)) || String(p.commodity).localeCompare(String(q.commodity)));
  return rows;
}

// reportWeatherGaps(projId, meterIds, buildingIds, yms) -> { reporting:[ym], baseline:[ym] } - the weather the CONTRACT
// method needs, tested directly in the weather cache (getWeatherForBuilding), never read as 0:
//   reporting = a month of yms with an Electric bill whose CDD is missing (the kW baseline is the kW-vs-CDD fit at that CDD)
//   baseline  = a baseline month of an included meter whose HDD or CDD is missing (the fitted baseline needs both)
// A month inside a presented quarter keeps its printed figure and is not tested as a reporting month.
function reportWeatherGaps(projId, meterIds, buildingIds, yms) {
  const idSet = meterIds && meterIds.length ? new Set(meterIds.map(String)) : null;
  const bldgSet = buildingIds && buildingIds.length ? new Set(buildingIds.map(String)) : null;
  const presented = new Set();
  _presentedApplied(projId, yms).forEach((a) => a.months.forEach((y) => presented.add(y)));
  const reporting = {};
  const baseline = {};
  getUDBldgs(projId).forEach((b) => {
    if (bldgSet && !bldgSet.has(String(b.id))) return;
    const wx = getWeatherForBuilding(projId, b.id).byYm || {};
    (b.meters || []).forEach((m) => {
      if (_rptMeterEligible(projId, m)) return;
      if (idSet && !idSet.has(String(m.id))) return;
      if (['Electric', 'Gas', 'Propane'].indexOf(m.commodity) < 0) return;
      const bl = m.baseline;
      if (!bl || !bl.months || bl.months.length < 3) return;
      bl.months.forEach((ym) => {
        const w = wx[ym];
        if (!w || w.hdd == null || w.cdd == null) baseline[ym] = true;
      });
      if (m.commodity !== 'Electric') return;
      const have = {};
      (m.bills || []).forEach((x) => {
        const ym = billMonth(x, m.bills);
        if (ym) have[ym] = true;
      });
      yms.forEach((ym) => {
        if (!have[ym] || presented.has(ym)) return;
        const w = wx[ym];
        if (!w || w.cdd == null) reporting[ym] = true;
      });
    });
  });
  return { reporting: Object.keys(reporting).sort(), baseline: Object.keys(baseline).sort() };
}

// reportEarlierQuarterGaps(projId, meterIds, buildingIds, reqStartYm, reqEndYm) - the bills missing in the EARLIER quarters of the same
// calendar year, when the request is one calendar quarter after Q1 (a quarterly report). The report prints "Savings billed to date", the sum
// of the quarters from Q1 through the quarter reported, so a quarter before it with a missing bill makes that figure incomplete (2026-12-23:
// the Q3 report used the Q2 figure although a Q2 bill was missing). The rule is getReportCoverage (the one owner of "which bills are
// missing"), asked for each earlier quarter. A quarter with a presented record is settled and never gaps (the same test as
// quarterMissingBills); a quarter before the first bill has no data and never gaps (the same test as the period itself). [] = none.
// Returns the getReportCoverage().missing items: { commodity, building, meter, ym }.
function reportEarlierQuarterGaps(projId, meterIds, buildingIds, reqStartYm, reqEndYm) {
  const out = [];
  if (!reqStartYm || !reqEndYm) return out;
  const year = reqStartYm.slice(0, 4);
  const startMonth = Number(reqStartYm.slice(5, 7));
  const pad = (n) => String(n).padStart(2, '0');
  if (startMonth === 1 || (startMonth - 1) % 3 !== 0 || reqEndYm !== year + '-' + pad(startMonth + 2)) return out;
  for (let quarter = 1; quarter < (startMonth + 2) / 3; quarter++) {
    const yms = [1, 2, 3].map((k) => year + '-' + pad((quarter - 1) * 3 + k));
    if (_presentedApplied(projId, yms).some((a) => a.months.length === 3)) continue;
    const cov = getReportCoverage(projId, meterIds, yms[0], yms[2], buildingIds);
    if (cov.hasData) cov.missing.forEach((gap) => out.push(gap));
  }
  return out;
}

// earlierQuarterGapsText(gaps) - the plain sentence for reportEarlierQuarterGaps(): which bill of which earlier month is missing.
function earlierQuarterGapsText(gaps) {
  const names = gaps.map((x) => x.commodity + ' ' + x.building + ' ' + weatherWaitingLabel([x.ym]));
  return 'Savings billed to date also counts the earlier quarters of the year. These bills are missing: ' + names.join(', ') + '.';
}

// reportMissingInputs(projId, meterIds, buildingIds, reqStartYm, reqEndYm) - the ONE gate before a report of any type is built
// (Matt 2026-11-03, 2026-12-18). A report is generated only when every input is there. No range (cumulative, current): the months with bills.
//   bills   = getReportCoverage().missing (a monthly meter with no bill for a month of the range), and the bills missing in the earlier
//             quarters of the year (reportEarlierQuarterGaps: "Savings billed to date" sums them)
//   weather = reportWeatherGaps() (the reporting months' CDD and the baseline months' HDD and CDD, tested directly)
// Returns { ok, bills:[line], weather:[ym], baselineWeather:[ym], completeThrough, lines:[text] }. completeThrough = the last month before
// the first month with a missing bill or missing weather ('' when the first month is the open one). `lines` is the internal message the site shows
// inline in the Generate Report dialog. Nothing from this result is ever printed in a report page.
function reportMissingInputs(projId, meterIds, buildingIds, reqStartYm, reqEndYm) {
  const cov = getReportCoverage(projId, meterIds, reqStartYm, reqEndYm, buildingIds);
  const span = [];
  if (reqStartYm && reqEndYm) {
    let y = Number(reqStartYm.slice(0, 4)),
      mo = Number(reqStartYm.slice(5, 7));
    while (y + '-' + String(mo).padStart(2, '0') <= reqEndYm) {
      span.push(y + '-' + String(mo).padStart(2, '0'));
      if (++mo > 12) {
        mo = 1;
        y++;
      }
    }
  }
  const yms = span.length ? span : cov.yms;
  const bills = cov.hasData && !cov.complete ? cov.missing.map((x) => x.commodity + ' ' + x.building + ' ' + x.ym) : [];
  const wg = cov.hasData ? reportWeatherGaps(projId, meterIds, buildingIds, yms) : { reporting: [], baseline: [] };
  const weather = wg.reporting;
  const lines = [];
  const earlier = reportEarlierQuarterGaps(projId, meterIds, buildingIds, reqStartYm, reqEndYm);
  if (!cov.hasData) lines.push('No bill after the baseline in this period.');
  if (bills.length) lines.push('Bills missing: ' + bills.join(', ') + '.');
  if (earlier.length) lines.push(earlierQuarterGapsText(earlier));
  if (weather.length) lines.push('Weather data missing: ' + weatherWaitingLabel(weather) + '.');
  if (wg.baseline.length) lines.push('Baseline weather data missing: ' + weatherWaitingLabel(wg.baseline) + '.');
  const openYms = (bills.length ? cov.missing.map((x) => x.ym) : []).concat(weather).sort();
  const completeThrough = openYms.length ? cov.yms.filter((ym) => ym < openYms[0]).pop() || '' : '';
  return { ok: !lines.length, bills: bills, earlierBills: earlier, weather: weather, baselineWeather: wg.baseline, completeThrough: completeThrough, lines: lines };
}

// The first and last month a report request asks for: a quarter picked -> its 3 months; a custom
// range or a year -> its first and last month; anything else -> null (the months with bills decide). Used with
// getReportCoverage by collectReportData and by the Generate Report dialog.
function reportRequestRange(selectedPeriod) {
  const sp = selectedPeriod;
  if (!sp) return null;
  if (sp.quarter && sp.year) {
    const a = (Number(sp.quarter) - 1) * 3 + 1;
    return {
      startYm: sp.year + '-' + String(a).padStart(2, '0'),
      endYm: sp.year + '-' + String(a + 2).padStart(2, '0'),
    };
  }
  return sp.startYm || sp.endYm ? { startYm: sp.startYm || '', endYm: sp.endYm || '' } : null;
}
