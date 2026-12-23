// tools/test-project/answers-audit.js: the KNOWN ANSWERS of part "audit" of tools/verify-test-project.js (Facility Audit, Audit Report, Service Proposal,
// Cost Estimate, Audit Estimate, price list, exports). compute(backup) reads ONLY the fake layer (the backup that tools/test-project/part-audit.js made) and the
// WRITTEN RULES below. It does not require, read or call any file of app/, computations/ or lib/ (it has no require).
// Each rule is written as a comment with its source: a line of docs/dashboardlogic.md (DL), a memory rule (MEM), or a dated decision of Matt that is written in
// the code comment next to the constant (CODE-NOTE, the note is the written rule; the constant is copied here as a number, never read).
//
// WHAT THIS FILE DOES NOT KNOW (it is not a copy of the app): which row the Recommended option keeps when a budget is set (greedy ROI order, DL 16506-16603).
// For the Recommended option it states the rule of membership for the case "no budget" (units of tier high only) and checks the budget case by the ceiling rule.
'use strict';

// ======================================================================= 1. the Labor Rates sheet and the Dash chain of the CSC change-order workbook
// Source: the sheet "Labor Rates" and the sheet "Dash" of the CSC change-order cost workbook (DL: "Estimate workbook pricing engine", WP4 2026-10-01;
// the rows used here: PE, SE, EI). Overtime "Not Applicable" = column P (base rate + burden).
const FRINGE_L = 10.84 + 0.84 + 0.1 + 0.06 + 0.37 + 0.1 + 1.92;
const ROLE = {
  PE: { base: 66 * 1.25, insA: 2.97, insB: 9.93, j: 0, k: null, l: FRINGE_L, m: null, nPct: 0.11 },
  SE: { base: 68 * 1.15, insA: 0.15, insB: 9.93, j: 0, k: null, l: FRINGE_L, m: null, nPct: 0.11 },
  EI: { base: 55.51 * 1.2, insA: 2.97, insB: 3.951, j: 0.15 + 0.18, k: 0.65 + 0.1, l: 10.25, m: { fixed: 6 + 4.25, pct: 0.03 }, nPct: 0.07 },
};
// Excel ROUND(x,0): half away from zero, value first cut to 15 significant digits.
const round0 = (x) => { const a = Math.abs(Number(Math.abs(x).toPrecision(15))); const r = Math.floor(a + 0.5); return x < 0 ? (r === 0 ? 0 : -r) : r; };
function roleRate(code) {
  const r = ROLE[code];
  const D = r.base;
  const E = D * 0.062, F = D * 0.0145, G = D * 0.006, H = D * 0.00352;
  const I = (r.insA / 100) * D + (r.insB / 1000) * D;
  const K = r.k != null ? r.k : (D * 80 + 0.1) / 2080;
  const M = r.m ? r.m.fixed + D * r.m.pct : D * 0.03;
  const N = D * r.nPct;
  return E + F + G + H + I + r.j + K + r.l + M + N + D;
}
// Dash chain. input = { hours: {role: h}, materials: dollars (parts at their unit prices, no freight), pct: {overhead, profit} }
// Rules (sheet Dash): labor = sum round(rate x hours); freight 5% of materials; tools 1.5% of labor; direct = labor + materials + freight + tools;
// overhead = round(direct x oh); profit = round((direct + overhead) x profit); tax 0 (Kansas, rate 0), bond off.
function chain(input) {
  const oh = input.pct.overhead, pr = input.pct.profit;
  let labor = 0;
  Object.keys(input.hours).forEach((code) => { labor += round0(roleRate(code) * input.hours[code]); });
  const materials = round0(input.materials || 0);
  const freight = round0(materials * 0.05);
  const materialTotal = materials + freight;
  const tools = round0(labor * 0.015);
  const direct = labor + materialTotal + tools;
  const overhead = round0(direct * oh);
  const profit = round0((direct + overhead) * pr);
  return { labor, materials: materialTotal, partsOnly: materials, freight, tools, direct, overhead, profit, total: direct + overhead + profit };
}
// largest-remainder split of a whole number (DL 36058 area: "whole dollars, largest remainder, weighted by the hourly line total"); a zero weight gets 0
function allocate(total, weights) {
  const sum = weights.reduce((s, w) => s + w, 0);
  const out = weights.map(() => 0);
  if (!(sum > 0) || !total) return out;
  const rem = [];
  let given = 0;
  weights.forEach((w, i) => { const exact = (total * w) / sum; out[i] = Math.floor(exact + 1e-9); given += out[i]; rem.push({ i, r: exact - out[i], w }); });
  rem.filter((x) => x.w > 0).sort((a, b) => b.r - a.r || b.w - a.w || a.i - b.i).slice(0, Math.max(0, total - given)).forEach((x) => { out[x.i]++; });
  return out;
}

// ======================================================================= 2. the pricing rules of the Service Proposal (DL 36044-36063, MEM)
const HOURLY = process.env.TP_BREAK ? 171 : 170; // CODE-NOTE Matt 2026-08-07 "$170/hour now everywhere": the weight of a row in the split of an option total
const CONTRACT_PCT = process.env.TP_BREAK ? 0.41 : 0.4; // MEM project_proposal_material_basis_contract: the material is at Contract price = 40 percent of List
const contractPrice = (list) => parseFloat((CONTRACT_PCT * list).toFixed(2));
// install hours by device class and the class of each point (CODE-NOTE "Matt's field-verified defaults", Deliverable E 2026-07-19)
const CLASS_HOURS = { ductTempRhSensor: 1.5, ductStaticPressureSensor: 2.0, unitaryDdcController: 3.5, vfdIntegration: 5.0 };
const POINT = {
  discFlow: { label: 'Terminal Airflow Sensor', sku: 'OF253A-E2', cls: 'unitaryDdcController' },
  raEnthalpy: { label: 'Return Air Enthalpy', sku: 'N1-10K-2-H200-D-BB-A', cls: 'ductTempRhSensor' },
  dsp: { label: 'Duct Static Pressure', sku: 'N1-ZPS-LR-EZ-NT-IN-A', cls: 'ductStaticPressureSensor' },
  // CODE-NOTE Manager covering estimate 2026-11-14: a pump speed drive has no price-list part; the covering price is $3,000 per unit
  hwPumpSpeed: { label: 'Hot Water Pump Speed', sku: null, cover: 3000, cls: 'vfdIntegration' },
};
// programming hours of a sequence (CODE-NOTE COST_PER_SEQ_HOURS_DEFAULT) and the points it needs (DL: EM_SEQUENCE_DEFS requiredCats)
const SEQ = {
  ahu_dsp_reset: { label: 'Duct Static Pressure Reset', hours: 2.5, needs: ['dsp', 'sfSpeed', 'sfSpeedCmd'], on: ['ahu', 'rtu'], tier: 'high' },
  hwp_pump_dp_reset: { label: 'Hot Water Pump Differential Pressure Reset', hours: 3.0, needs: ['hwdp', 'hwPumpSpeed'], on: ['hwp'], tier: 'med' },
};
const ZONE_SETPOINT_HOURS = 0.25; // CODE-NOTE Manager decision 2026-12-14: one zone program set to the standard values = 0.25 hour per zone
const STANDARD_OCC = { heat: 70, cool: 74 }; // MEM: the CSC standard occupied set points (70 heating, 74 cooling)
const POWER_METER_PRICE = 5000; // CODE-NOTE Matt 2026-11-19: one building power meter = 5,000 dollars in total, a fixed price outside the workbook
const POWER_METER_MIN = { air: 3, terminal: 10 }; // CODE-NOTE Matt 2026-11-18: a plant, 3 air units or 10 terminal units justify a meter

// ---- the names the layer uses for each required point (the layer is the only source of these names) ----
const REQUIRED = {
  ahu: ['sat', 'rat', 'mat', 'oat', 'dsp', 'oaFlow', 'sfStatus', 'sfSpeed', 'sfEnable', 'sfSpeedCmd', 'oaDampCmd', 'raDampCmd', 'clgValve', 'htgValve', 'freezeStat', 'co2', 'raEnthalpy'],
  vav: ['zoneTemp', 'coolSP', 'htgSP', 'discFlow', 'dat', 'fanStatus', 'dampCmd', 'co2', 'occSensor'],
  hwp: ['hwst', 'hwrt', 'hwdp', 'oat', 'boilerStatus', 'hwPumpStatus', 'boilerEnable', 'hwSetpoint', 'hwPumpEnable', 'hwPumpSpeed'],
  ef: ['fanStatus'],
  fcu: ['zoneTemp'],
};
REQUIRED.rtu = REQUIRED.ahu;
const NAME_BOOK = {
  ahu: { sat: 'Supply Air Temp', rat: 'Return Air Temp', mat: 'Mixed Air Temp', oat: 'Outside Air Temp', dsp: 'Duct Static Pressure', oaFlow: 'Outdoor Air CFM', sfStatus: 'Supply Fan Status', sfSpeed: 'Supply Fan Speed', sfEnable: 'Supply Fan Start/Stop', sfSpeedCmd: 'Supply Fan VFD Speed Command', oaDampCmd: 'OA Damper Command', raDampCmd: 'RA Damper Command', clgValve: 'Cooling Valve', htgValve: 'Heating Valve', freezeStat: 'Freeze Stat', co2: 'CO2 Sensor', raEnthalpy: 'Return Air Enthalpy' },
  vav: { zoneTemp: 'Zone Temp', coolSP: 'Zone Cooling Setpoint', htgSP: 'Zone Heating Setpoint', discFlow: 'Zone Airflow', dat: 'Discharge Air Temp', fanStatus: 'Fan Status', dampCmd: 'Damper Position Command', co2: 'Zone CO2', occSensor: 'Occupancy Sensor' },
  hwp: { hwst: 'HW Supply Temp', hwrt: 'HW Return Temp', hwdp: 'HW DP', oat: 'Outside Air Temp', boilerStatus: 'Boiler Run Status', hwPumpStatus: 'Primary HW Pump Status', boilerEnable: 'Boiler Enable', hwSetpoint: 'Boiler Setpoint', hwPumpEnable: 'Primary HW Pump Start/Stop', hwPumpSpeed: 'Primary HW Pump VFD Speed' },
  ef: { fanStatus: 'Exhaust Fan Status' },
  fcu: { zoneTemp: 'Zone Temp' },
};
NAME_BOOK.rtu = NAME_BOOK.ahu;
// the sequences that need the points of the unit (EM_SEQUENCE_DEFS requiredCats in app/equipment-matrix.js:27827: the written list of sequences per equipment type; the return fan sequence needs a return fan flag the layer does not set). A sequence is applicable to a unit of its
// type; ready when every needed point is there, blocked when one is missing. Applicable sequences of each type:
const SEQ_ALL = {
  ahu: { ahu_sat_reset: ['sat', 'oat', 'sfSpeed'], ahu_dsp_reset: ['dsp', 'sfSpeed', 'sfSpeedCmd'], ahu_economizer: ['oat', 'oaDampCmd', 'mat'], ahu_freeze_prot: ['freezeStat', 'mat'], ahu_min_oa: ['oaDampCmd', 'sfSpeedCmd'], ahu_dcv: ['co2', 'oaDampCmd'] },
  vav: { vav_zone_temp: ['zoneTemp'], vav_damper_writeback: ['dampCmd'], vav_dcv: ['co2', 'dampCmd'] },
  hwp: { hwp_supply_reset: ['hwst', 'oat', 'hwSetpoint'], hwp_pump_dp_reset: ['hwdp', 'hwPumpSpeed'], hwp_staging: ['boilerStatus', 'boilerEnable', 'hwPumpStatus'] },
};
SEQ_ALL.rtu = SEQ_ALL.ahu;

const unitHas = (row, key) => { const names = NAME_BOOK[row.category]; const raw = row.pointsRaw || {}; return !!names && names[key] != null && raw[names[key]] != null && raw[names[key]] !== ''; };
const num = (v) => { const n = parseFloat(v); return isNaN(n) ? null : n; };

// ======================================================================= 3. compute(backup)
function compute(backup, projectId) {
  const matrix = backup['en_eqmatrix_' + projectId];
  const rows = matrix.rows;
  const catalog = backup.en_pricing_catalog || {};
  const wbConfig = backup.en_pricing_workbook_config || {};
  const pct = { overhead: (wbConfig.pct || {}).overhead != null ? wbConfig.pct.overhead : 0.1, profit: (wbConfig.pct || {}).profit != null ? wbConfig.pct.profit : 0.3 };
  const a = { pct };

  // ---- counts of units, points, buildings ----
  const byBuilding = {};
  const byCategory = {};
  let points = 0;
  rows.forEach((r) => {
    byBuilding[r.building] = (byBuilding[r.building] || 0) + 1;
    byCategory[r.category] = (byCategory[r.category] || 0) + 1;
    points += Object.keys(r.pointsRaw).filter((k) => r.pointsRaw[k] !== '').length;
  });
  Object.assign(a, { units: rows.length, buildings: Object.keys(byBuilding).length, byBuilding, byCategory, points });

  // ---- required points, planted gaps, scores ----
  const gaps = []; // { building, unit, category, key }
  let ptsRequired = 0, ptsMatched = 0, seqRequired = 0, seqMatched = 0;
  const perBuilding = {};
  const bAdd = (b, f, n) => { perBuilding[b] = perBuilding[b] || { ptsRequired: 0, ptsMatched: 0, seqRequired: 0, seqMatched: 0 }; perBuilding[b][f] += n; };
  const blockedSeq = []; // { building, unit, seq, missing }
  rows.forEach((r) => {
    const req = REQUIRED[r.category] || [];
    req.forEach((k) => { ptsRequired++; bAdd(r.building, 'ptsRequired', 1); if (unitHas(r, k)) { ptsMatched++; bAdd(r.building, 'ptsMatched', 1); } else gaps.push({ building: r.building, unit: r.equipName, category: r.category, key: k }); });
    const defs = SEQ_ALL[r.category] || {};
    Object.keys(defs).forEach((sq) => {
      seqRequired++; bAdd(r.building, 'seqRequired', 1);
      const missing = defs[sq].filter((k) => !unitHas(r, k));
      if (!missing.length) { seqMatched++; bAdd(r.building, 'seqMatched', 1); } else blockedSeq.push({ building: r.building, unit: r.equipName, seq: sq, missing });
    });
    // sequences that depend on a reheat valve: applicable only to a VAV with a reheat valve point (DL EM_SEQUENCE_DEFS vav_reheat, configFlag hasReheat)
    if (r.category === 'vav' && r.pointsRaw['Reheat Valve'] != null) {
      const need = ['reheatValve', 'zoneTemp', 'dat'];
      seqRequired++; bAdd(r.building, 'seqRequired', 1);
      const ok = unitHas(r, 'zoneTemp') && unitHas(r, 'dat');
      if (ok) { seqMatched++; bAdd(r.building, 'seqMatched', 1); } else blockedSeq.push({ building: r.building, unit: r.equipName, seq: 'vav_reheat', missing: need });
    }
  });
  const pctOf = (m, t) => (t > 0 ? Math.round((m / t) * 100) : 0);
  Object.assign(a, { gaps, blockedSeq, ptsRequired, ptsMatched, seqRequired, seqMatched,
    pointPct: pctOf(ptsMatched, ptsRequired), seqPct: pctOf(seqMatched, seqRequired), composite: pctOf(ptsMatched + seqMatched, ptsRequired + seqRequired),
    scoreByBuilding: Object.keys(perBuilding).reduce((o, b) => { const x = perBuilding[b]; o[b] = pctOf(x.ptsMatched + x.seqMatched, x.ptsRequired + x.seqRequired); return o; }, {}) });

  // ---- the opportunities of the Audit Report (DL 36052: the Service Proposal uses the same names and counts) ----
  const opportunities = [];
  const addOpp = (b, key, label, units) => opportunities.push({ building: b, key, label, units });
  gaps.forEach((g) => { if (POINT[g.key] && g.key !== 'hwPumpSpeed' && g.key !== 'dsp') addOpp(g.building, g.key, POINT[g.key].label, 1); });
  Object.keys(SEQ).forEach((sq) => {
    const mine = blockedSeq.filter((x) => x.seq === sq);
    byBuildingGroup(mine).forEach(([b, list]) => addOpp(b, sq, SEQ[sq].label, list.length));
  });
  function byBuildingGroup(list) { const m = {}; list.forEach((x) => { (m[x.building] = m[x.building] || []).push(x); }); return Object.keys(m).map((b) => [b, m[b]]); }
  // zone set points off the standard (VAV zones, occupied heating or cooling differs from 70 / 74)
  const zoneOff = {};
  rows.filter((r) => r.category === 'vav').forEach((r) => {
    const h = num(r.pointsRaw['Zone Heating Setpoint']), c = num(r.pointsRaw['Zone Cooling Setpoint']);
    if ((h != null && Math.abs(h - STANDARD_OCC.heat) > 0.5) || (c != null && Math.abs(c - STANDARD_OCC.cool) > 0.5)) zoneOff[r.building] = (zoneOff[r.building] || 0) + 1;
  });
  Object.keys(zoneOff).forEach((b) => addOpp(b, 'zoneSetpoints', 'Zone setpoints differ from the standard setpoints', zoneOff[b]));
  // building power meter: no meter in the matrix and a plant, 3 air units or 10 terminal units in the building
  const meters = [];
  Object.keys(byBuilding).forEach((b) => {
    const inB = rows.filter((r) => r.building === b);
    const plants = inB.filter((r) => ['hwp', 'chwp'].indexOf(r.category) > -1).length;
    const air = inB.filter((r) => ['ahu', 'rtu', 'doas'].indexOf(r.category) > -1).length;
    const term = inB.filter((r) => ['vav', 'fpb', 'ddvav', 'zone'].indexOf(r.category) > -1).length;
    if (plants > 0 || air >= POWER_METER_MIN.air || term >= POWER_METER_MIN.terminal) { meters.push(b); addOpp(b, 'powerMeter', 'Building power meter', 0); }
  });
  a.opportunities = opportunities;
  a.opportunityCount = opportunities.length;
  a.perBuilding = perBuilding;
  // the Audit Report counts every opportunity type of the list plus every reported deficiency (one type each), and the units they sit on
  const involved = new Set();
  gaps.filter((g) => POINT[g.key]).forEach((g) => involved.add(g.building + '||' + g.unit));
  blockedSeq.filter((x) => SEQ[x.seq]).forEach((x) => involved.add(x.building + '||' + x.unit));
  rows.filter((r) => r.category === 'vav').forEach((r) => { const h = num(r.pointsRaw['Zone Heating Setpoint']), c = num(r.pointsRaw['Zone Cooling Setpoint']); if ((h != null && Math.abs(h - STANDARD_OCC.heat) > 0.5) || (c != null && Math.abs(c - STANDARD_OCC.cool) > 0.5)) involved.add(r.building + '||' + r.equipName); });
  const deficiencyList = (((backup['en_audit_' + projectId] || {}).findings) || []).filter((f) => f.issueType === 'Deficiency');
  deficiencyList.forEach((f) => involved.add(f.building + '||' + f.equipment));
  a.opportunityTypes = opportunities.length + deficiencyList.length;
  a.opportunityUnits = involved.size;

  // ---- rows of the three options ----
  const matCost = (sku) => { const e = catalog[sku]; return e && e.list != null ? contractPrice(e.list) : null; };
  const hwRows = []; // Phase 1 rows from the required point gaps that have a price (PRICE_POINT_MAP rule: perUnit)
  gaps.forEach((g) => {
    const p = POINT[g.key];
    if (!p) return;
    const part = p.sku ? matCost(p.sku) : p.cover;
    const hrs = CLASS_HOURS[p.cls];
    hwRows.push({ id: 'hw|' + g.building + '|' + g.key, label: p.label, building: g.building, item: p.label + '|', qty: 1, phase: 1, parts: part, installHours: hrs, line: part + hrs * HOURLY });
  });
  const seqRows = [];
  Object.keys(SEQ).forEach((sq) => byBuildingGroup(blockedSeq.filter((x) => x.seq === sq)).forEach(([b, list]) => {
    seqRows.push({ id: 'seq|' + b + '|' + sq, label: SEQ[sq].label, building: b, item: SEQ[sq].label + '|' + sq, qty: list.length, phase: 2, progHours: SEQ[sq].hours * list.length, line: SEQ[sq].hours * list.length * HOURLY, tier: SEQ[sq].tier });
  }));
  const zoneRows = Object.keys(zoneOff).map((b) => ({ id: 'opp|zoneSetpoints|' + b, label: 'Zone setpoints differ from the standard setpoints', building: b, item: 'Zone setpoints differ from the standard setpoints|zoneSetpoints', qty: zoneOff[b], phase: 2, progHours: ZONE_SETPOINT_HOURS * zoneOff[b], line: ZONE_SETPOINT_HOURS * zoneOff[b] * HOURLY }));
  // CODE-NOTE Matt 2026-12-18 (decision C-2026-12-17-1, "Check, labor only"): one labor line, 1.0 hour at the hourly rate, for each reported deficiency of the Audit;
  // the line is in every option and is programming-side labor (role SE), no part cost
  const SENSOR_CHECK_HOURS = 1.0;
  const deficiencies = (((backup['en_audit_' + projectId] || {}).findings) || []).filter((f) => f.issueType === 'Deficiency');
  const checkRows = deficiencies.map((f) => ({ id: 'check|' + f.building + '|' + f.equipment, label: 'Sensor check (labor only)', building: f.building, item: 'Sensor check (labor only)|', qty: 1, phase: 2, progHours: SENSOR_CHECK_HOURS, line: SENSOR_CHECK_HOURS * HOURLY, finding: f.issue }));
  a.deficiencies = deficiencies.map((f) => ({ building: f.building, equipment: f.equipment, issue: f.issue }));
  const meterRows = meters.map((b) => ({ id: 'opp|powerMeter|' + b, label: 'Building power meter', building: b, item: 'Building power meter|powerMeter', qty: 1, phase: 1, fixed: POWER_METER_PRICE, line: POWER_METER_PRICE }));
  const bundles = (sq) => { // a savings sequence with the hardware it needs (DL 16543: unit = sequence + claimed hardware)
    const need = SEQ[sq].needs;
    return seqRows.filter((s) => s.id.endsWith('|' + sq)).map((s) => ({ seq: s, hw: hwRows.filter((h) => h.building === s.building && need.indexOf(h.id.split('|')[2]) > -1) }));
  };
  const options = {
    compliance: hwRows.concat(seqRows, checkRows), // DL 16506: Compliance = every required point gap and the programming of the sequences those gaps block
    'full-scope': hwRows.concat(seqRows, checkRows, zoneRows, meterRows), // DL 16506: Full Scope = Compliance + opportunities of the Audit (set points, meter)
  };
  // Recommended with no budget (DL 16543): the units of tier "high" (sequence + its hardware) and the opportunities (set points, meter); no standalone device
  const recRows = [];
  Object.keys(SEQ).filter((sq) => SEQ[sq].tier === 'high').forEach((sq) => bundles(sq).forEach((bd) => { recRows.push(...bd.hw, bd.seq); }));
  options.recommended = recRows.concat(checkRows, zoneRows, meterRows);

  // ---- the workbook of each option, the split in phases, the shares of the rows (DL 36062-36063) ----
  const price = {};
  Object.keys(options).forEach((opt) => {
    const list = options[opt];
    const hours = {};
    let parts = 0, fixed = 0, progEI = 0;
    list.forEach((r) => {
      if (r.fixed) { fixed += r.fixed * r.qty; return; }
      if (r.phase === 1) { parts += r.parts * r.qty; hours.EI = (hours.EI || 0) + r.installHours * r.qty; }
      else { hours.SE = (hours.SE || 0) + r.progHours; progEI += r.progHours; }
    });
    const c = chain({ hours, materials: parts, pct });
    const p2 = progEI ? Math.min(c.total, chain({ hours: { SE: progEI }, materials: 0, pct }).total) : 0;
    const p1Workbook = c.total - p2;
    const hw = list.filter((r) => r.phase === 1 && !r.fixed), sq = list.filter((r) => r.phase === 2);
    const sh1 = allocate(p1Workbook, hw.map((r) => Math.round(r.line * 100)));
    const sh2 = allocate(p2, sq.map((r) => Math.round(r.line * 100)));
    const shares = {};
    hw.forEach((r, i) => { shares[r.id] = sh1[i]; });
    sq.forEach((r, i) => { shares[r.id] = sh2[i]; });
    list.filter((r) => r.fixed).forEach((r) => { shares[r.id] = r.fixed * r.qty; });
    price[opt] = { rows: list, hours, parts, fixed, chain: c, workbookTotal: c.total + fixed, shares };
  });
  // one price for a row in every option: the highest share (DL 36053 "one price per item, the highest")
  const rowHigh = {};
  Object.keys(price).forEach((opt) => Object.keys(price[opt].shares).forEach((id) => { if (rowHigh[id] == null || price[opt].shares[id] > rowHigh[id]) rowHigh[id] = price[opt].shares[id]; }));
  Object.keys(price).forEach((opt) => Object.keys(price[opt].shares).forEach((id) => { price[opt].shares[id] = rowHigh[id]; }));
  // one unit price for an item: the highest share / quantity over all rows of the item, raised to the next whole dollar
  const unitHigh = {};
  Object.keys(price).forEach((opt) => price[opt].rows.forEach((r) => { const u = price[opt].shares[r.id] / r.qty; if (unitHigh[r.item] == null || u > unitHigh[r.item]) unitHigh[r.item] = u; }));
  Object.keys(price).forEach((opt) => {
    const P = price[opt];
    let p1 = 0, p2 = 0;
    P.rows.forEach((r) => { P.shares[r.id] = r.fixed ? r.fixed * r.qty : Math.ceil(unitHigh[r.item] - 1e-6) * r.qty; if (r.phase === 1) p1 += P.shares[r.id]; else p2 += P.shares[r.id]; });
    P.phase1 = p1; P.phase2 = p2; P.grand = p1 + p2; P.onePriceAdded = P.grand - P.workbookTotal;
    P.unitPrice = {};
    P.rows.forEach((r) => { P.unitPrice[r.item] = P.shares[r.id] / r.qty; });
  });
  a.options = price;
  a.hourly = HOURLY;
  a.laborRates = { PE: roleRate('PE'), SE: roleRate('SE'), EI: roleRate('EI') };

  // ---- the price list (page and export): contract = 40 percent of list, net as given ----
  a.priceList = Object.keys(catalog).sort().map((sku) => ({ sku, desc: catalog[sku].desc, category: catalog[sku].category, list: catalog[sku].list, csc: contractPrice(catalog[sku].list), net: catalog[sku].net }));

  // ---- Audit Estimate: BAS Audit and Full Facility Audit (DL: Audit Estimate; CODE-NOTE hours from the Optimization Strategy Sheet "Equipment Data") ----
  const HOURS_EACH = { ahu: 2.83, rtu: 5.37, vav: 1.12, hwp: 4.0, ef: 0.5, fcu: 2.0 };
  const MATRIX_REVIEW = 0.5, REPORT = 4, PER_BUILDING = 2;
  const FULL = { mech: 2, light: 1, env: 1, util: 1, reportExtra: 4 };
  // CODE-NOTE (computations/equipment-features.js EM_FEATURE_CONCEPTS): units of one type with the same set of control concepts are one group; the
  // estimate counts one reviewed unit for each group. A concept is there when the unit has the point that shows it.
  const concepts = (r) => {
    const c = [];
    if (r.pointsRaw['Reheat Valve'] != null || unitHas(r, 'htgValve')) c.push('Hot-water heat');
    if (unitHas(r, 'clgValve')) c.push('Chilled-water cooling');
    if (unitHas(r, 'oaDampCmd')) c.push('Economizer');
    if (unitHas(r, 'sfSpeed') || unitHas(r, 'sfSpeedCmd')) c.push('Fan speed/VFD');
    if (unitHas(r, 'co2')) c.push('CO2');
    if (unitHas(r, 'zoneTemp') && r.category !== 'ahu' && r.category !== 'rtu') c.push('Zone temp');
    return c.sort().join('|');
  };
  const cats = Object.keys(HOURS_EACH);
  const audit = {};
  ['bas', 'full'].forEach((type) => {
    const typeRows = []; let matrixHundredths = 0, equipHundredths = 0;
    cats.forEach((cat) => {
      const mine = rows.filter((r) => r.category === cat);
      if (!mine.length) return;
      const groups = new Set(mine.map(concepts)).size;
      const reviewed = Math.min(mine.length, groups);
      const full = mine.length * HOURS_EACH[cat];
      const hours = Math.round(Math.min(full, MATRIX_REVIEW + reviewed * HOURS_EACH[cat]) * 100) / 100; // DL: sample hours = 0.5 + reviewed x each, never above all units
      const matrixC = reviewed === mine.length ? 0 : Math.min(Math.round(hours * 100), Math.round(MATRIX_REVIEW * 100));
      typeRows.push({ category: cat, count: mine.length, groups, reviewed, hours });
      equipHundredths += Math.round(hours * 100);
      matrixHundredths += matrixC;
    });
    const nb = Object.keys(byBuilding).length;
    const reportHours = REPORT + (type === 'full' ? FULL.reportExtra : 0);
    const siteHours = type === 'full' ? nb * PER_BUILDING : 0;
    const extras = type === 'full' ? { mechanical: nb * FULL.mech, lighting: nb * FULL.light, envelope: nb * FULL.env, utility: nb * FULL.util } : {};
    const extraSum = Object.keys(extras).reduce((t, k) => t + extras[k], 0);
    const equipmentReview = (equipHundredths - matrixHundredths) / 100;
    const matrixReview = matrixHundredths / 100;
    const totalHours = Math.round((equipmentReview + matrixReview + reportHours + siteHours + extraSum) * 100) / 100;
    const c = chain({ hours: { PE: totalHours }, materials: 0, pct });
    audit[type] = { rows: typeRows, equipmentReview, matrixReview, totalHours, report: reportHours, site: siteHours, extras, chain: c, total: c.total, buildings: nb };
  });
  a.audit = audit;
  return a;
}

// NEGATIVE CONTROL: with TP_BREAK set, HOURLY and CONTRACT_PCT above are planted wrong. The run must then FAIL.
module.exports = { compute, chain, allocate, roleRate, round0, contractPrice, POINT, SEQ, NAME_BOOK, REQUIRED };
