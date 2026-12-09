// tools/section-s12-common.js: shared code of SECTION TEST S12 (Facility Audit, Audit Estimate, Set Points, Space map; backlog 191c5db9, plan
// _context/research/2026-12-06-site-section-test-map.md 12.2 row S12). Used by
//   tools/test-section-audit-setpoints-a.js   (Facility Audit tab, Audit Estimate on the Cost Estimate tab, Excel download)
//   tools/test-section-audit-setpoints-b.js   (Set Points tab, BAS snapshot card, Space map, read-only pass on a real backup)
// It builds on tools/section-test-lib.js (server, browser, write recorder, snapshots), tools/section-s11-common.js (check counter, page helpers,
// download helper) and tools/section-seed.js (the synthetic backup); nothing is copied from them. All data is synthetic, no client names.
// This file computes no price, hours, coverage or set point: every owner (auditEstComputeBreakdown, auditComputeCoverage, faAllFindings,
// emCurrentSetpointZones, emZonesFromSetpointRows, detectSHCFaults, avgSetpoint) is called in the page.
'use strict';
const s11 = require('./section-s11-common.js');
const { lib, seed, harness, ui, downloadOf, ID } = s11;

const PID = ID.A;
const B1 = seed.BLDG.A1; // 'Synth Hall': has a saved Set Points record
const B2 = seed.BLDG.A2; // 'Synth Annex': no saved record, rows come from the Equipment Matrix
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

// The Chicago calendar day of the run (the calendar seed and the page both read it).
function chicagoToday() {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const g = (k) => f.find((x) => x.type === k).value;
  return g('year') + '-' + g('month') + '-' + g('day');
}

// Equipment Matrix rows (schema 2, point values in pointsRaw as the importer stores them).
const mrow = (building, equip, category, pointsRaw, extra) => Object.assign({ id: building + '||' + equip, building, category, subtype: '', equipName: equip, location: '', bacnetLocation: '/Synth/' + building, schema: 2, pointsRaw: pointsRaw || {}, checks: {}, floor: 'First Floor', notes: '' }, extra || {});
const SP_OK = { 'Occupied Heating Setpoint': '70', 'Occupied Cooling Setpoint': '74' };
function matrixRows() {
  return [
    mrow('Synth Hall', 'Zone | VAV-1', 'vav', { 'Occupied Heating Setpoint': '72', 'Occupied Cooling Setpoint': '74' }), // set point off the standard -> one automatic finding
    mrow('Synth Hall', 'Zone | VAV-2', 'vav', SP_OK),
    mrow('Synth Hall', 'Zone | VAV-3', 'vav', SP_OK),
    mrow('Synth Hall', 'AHU-1', 'ahu', { 'Supply Air Temp Setpoint': '55', 'Return Air CO2': '600', 'Economizer Damper': '40', 'Heat Request': '0', 'Cool Request': '0', 'System Mode': '2' }),
    mrow('Synth Hall', 'EF-1', 'ef', {}), // no BAS points captured: the one gap of the coverage view
    mrow('Synth Annex', 'Zone | VAV-4', 'vav', { 'Zone CO2': '-5' }), // sensor reading outside the possible range -> a deficiency
    mrow('Synth Annex', 'Zone | VAV-5', 'vav', SP_OK),
    mrow('Synth Annex', 'RTU-1', 'rtu', { 'Economizer Position': '0', 'Return Air CO2': '500', Mode: '1', 'Heat Request': '0', 'Occupied Heating Setpoint': '70', 'Occupied Cooling Setpoint': '74' }),
  ];
}

// A BAS snapshot (Set Points tab, "BAS Equipment Snapshot" card): two copies so the selector shows. Row 1 of copy 1 heats and cools together (one SHC fault).
const bsRow = (loc, bldg, o) => Object.assign({ location: loc, zoneTemp: 71.2, heatSP: 70, coolSP: 74, defHeatSP: 70, defCoolSP: 74, spAdj: 0, zoneCO2: 640, raCO2: 600, zoneHum: 45, zoneState: 'Good', flowSP: 120, heatPct: 0, coolPct: 0, sat: 55, building: bldg, controlProgram: 'VAV-Prog' }, o || {});
function basSnapshots() {
  const rows1 = [bsRow('Room 101', 'Synth Hall', { heatPct: 30, coolPct: 20 }), bsRow('Room 102', 'Synth Hall'), bsRow('Room 201', 'Synth Annex', { zoneState: 'Out of Range', zoneTemp: 90 })];
  const rows2 = [bsRow('Room 101', 'Synth Hall'), bsRow('Room 202', 'Synth Annex')];
  const bld = (name, n) => ({ building: name, count: n, avgHeatSP: 70, avgCoolSP: 74, avgDefHeatSP: 70, avgDefCoolSP: 74, avgZoneTemp: 71.2, avgSPAdj: 0, avgCO2: 640, avgRACO2: 600, avgHum: 45, totalProgs: n, uniqueProgs: 1, changedProgs: 0, auditHrs: 1, implHrs: 1 });
  return [
    { id: 'bs1', fileName: 'synth-bas-1.csv', snapshotDate: '2026-11-20', importedAt: '2026-11-21T10:00:00.000Z', rows: rows1, buildings: [bld('Synth Hall', 2), bld('Synth Annex', 1)] },
    { id: 'bs2', fileName: 'synth-bas-2.csv', snapshotDate: '2026-12-01', importedAt: '2026-12-02T10:00:00.000Z', rows: rows2, buildings: [bld('Synth Hall', 1), bld('Synth Annex', 1)] },
  ];
}

// The synthetic backup of S12: tools/section-seed.js (with its calendar seed: space map, saved BAS programs, calendar copy) plus the records these sections show.
function makeBackup() {
  const today = chicagoToday();
  const b = seed.buildBackup({ calendar: { today, todo: 2 } });
  const A = b.en_projects[0];
  A.setpoints = [{ buildingId: B1, zones: [
    { name: 'Zone VAV-1', occHeat: 70, occCool: 74, unoccHeat: 60, unoccCool: 85, schedule: 'M-F 6:00-17:00' },
    { name: 'Zone VAV-2', occHeat: 72, occCool: 75, unoccHeat: 55, unoccCool: '?', schedule: '' },
    { name: 'AHU-1', occHeat: null, occCool: null, unoccHeat: null, unoccCool: null, schedule: '?' },
  ] }];
  A.basSnapshots = basSnapshots();
  b['en_eqmatrix_' + PID] = { rows: matrixRows(), buildings: ['Synth Hall', 'Synth Annex'], importedAt: '2026-01-05T00:00:00.000Z', totalBASPoints: 0 };
  b['en_audit_' + PID] = { findings: [{ id: 'useed1', rowId: null, building: 'Synth Hall', equipment: 'Boiler 1', type: 'Boiler', issueType: 'Deficiency', issue: 'Seed deficiency', change: 'Seed change', how: '', picture: '', pictureLink: '', notes: 'seed note', needsMod: '', measureId: null, hours: null, cost: null, status: 'Open', deficiency: true, cscList: false }], edits: {}, evidence: {}, pictureMap: [] };
  // Two more calendar events for spaces that are NOT in the space map yet: one with a matching BAS program (suggested: the first word TSH is the initials of Test Sigma Hall and the program name holds Gym), one without (not mapped).
  const cal = b['en_cal_snap_' + PID];
  const at = (h) => today + 'T' + String(h).padStart(2, '0') + ':00:00.000Z';
  cal.events['syn-sug'] = ['Practice - TSH Gym', at(20), at(21), 0, ''];
  cal.events['syn-none'] = ['Meeting - Tau Room', at(20), at(21), 0, ''];
  cal.count = Object.keys(cal.events).length;
  const snapDay = b['en_bas_snap_' + PID][today];
  snapDay.rows['/Test District/Test Sigma Hall/Area 1|AHU-7 - Gym'] = [[0, 300, 'unocc'], [300, 1080, 'occ'], [1080, 0, 'unocc']];
  snapDay.rows['/Test District/Test Sigma Hall/Area 1|AHU-8 - Other Wing'] = [[0, 300, 'unocc'], [300, 1080, 'occ'], [1080, 0, 'unocc']];
  return b;
}

// ---- navigation (real clicks) ----
async function openProject(S, pid) { await S.page.evaluate((id) => openDetail(id), pid); await sleep(500); }
async function eqSection(S, sub) {
  await S.page.click('.pdt[data-tab="eq-matrix"]');
  await S.page.click('.ptpill[data-sub="' + sub + '"]');
  await sleep(600);
}
async function costEstimate(S) {
  await S.page.click('.pdt[data-tab="cost-estimate"]');
  await S.page.click('.ptpill[data-sub="estimate"]');
  await sleep(700);
}
async function calendarTab(S) { await S.page.click('.pdt[data-tab="district"]'); await sleep(900); }
const L = (S, sel) => S.page.locator(sel).filter({ visible: true });
async function typeInto(loc, value) { await loc.fill(String(value)); await loc.press('Tab'); } // Tab = the change event of a real edit

// ---- the stored value of a project (parsed copy) ----
const projOf = (S, idx) => S.page.evaluate((i) => JSON.parse(JSON.stringify(DB.get('en_projects', [])[i])), idx);

module.exports = { s11, lib, seed, harness, ui, downloadOf, PID, B1, B2, ID, sleep, clone, makeBackup, matrixRows, basSnapshots, chicagoToday, openProject, eqSection, costEstimate, calendarTab, L, typeInto, projOf };
