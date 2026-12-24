// tools/test-project/answers-bas2.js: the KNOWN ANSWERS of the part "bas2" (part-bas2.js): BAS pages and their downloads.
// Every value is typed here by hand, or is plain arithmetic of the typed values (counts, sums, hours = samples x step). This file does not require
// or call app/, computations/ or lib/. Fake names only. The source of each rule is written in the comment above it.
'use strict';

// ---- Setpoint & Schedule export. Rule source: the comment block above EM_SP_DEFAULTS in app/equipment-matrix.js (Matt 2026-09-22/23 spec,
// dashboardlogic "Setpoint & Schedule export (Update 275)"): 20 headings; Existing columns are the BAS point values, "?" when the unit has no point;
// Proposed occupied heating/cooling = company standard 70 / 74 when no option is chosen; Proposed unoccupied of a zone with no heating-source signal
// in a building that has a gas meter = hydronic 55 / 85; adjustment range 2; schedule = school hours 7:30 to 15:30 minus and plus 1.5 hours = 6:00 and 17:00;
// Saturday and Sunday = None.
const EXPORT_HEADERS = ['Building Name', 'Building location or equipment affected', 'Type of Equipment', 'Existing Occupied Heating', 'Existing Occupied Cooling', 'Existing Unoccupied Heating', 'Existing Unoccupied Cooling', 'Existing Adjustment', 'Existing Occupied Time Monday-Friday', 'Existing Occupied Start Time Monday-Friday', 'Existing Occupied Stop Time Monday-Friday', 'Existing Occupied Sat & Sun', 'Proposed Occupied Heating', 'Proposed Occupied Cooling', 'Proposed Unoccupied Heating', 'Proposed Unoccupied Cooling', 'Proposed Adjustment Range +-', 'Proposed Occupied Start Time Monday-Friday', 'Proposed Occupied Stop Time Monday-Friday', 'Proposed Occupied Sat & Sun'];
// the units of the seed (part-bas2.js layer) and what the export must hold for each: [building, location, existing[3..7], proposed[12..19]]
const UNOCC_HEAT_PROPOSED = process.env.TP_BREAK ? '56' : '55'; // NEGATIVE CONTROL: with TP_BREAK one proposed value is planted wrong
const EXPORT_ROWS = [
  { building: 'Test Building 1', location: 'Zone 101 - Classroom', existing: ['68', '72', '60', '85', '2'], proposed: ['70', '74', UNOCC_HEAT_PROPOSED, '85', '2', '6:00', '17:00', 'None'] },
  { building: 'Test Building 1', location: 'Zone 102 - Office', existing: ['66', '74', '58', '86', 'H:1 / C:3'], proposed: ['70', '74', '55', '85', '2', '6:00', '17:00', 'None'] },
  { building: 'Test Building 1', location: 'AHU-1', existing: ['?', '?', '?', '?', '?'], proposed: ['70', '74', '55', '85', '2', '6:00', '17:00', 'None'] },
  { building: 'Test Building 2', location: 'Zone 201 - Gym', existing: ['70', '75', '?', '?', '?'], proposed: ['70', '74', '55', '85', '2', '6:00', '17:00', 'None'] },
];

// ---- Matrix: the units of the seed. The CSV must hold one line per unit with these names, buildings and types (the type in words, as the table shows it).
const MATRIX_UNITS = [
  { building: 'Test Building 1', name: 'VAV-1', type: 'Variable Air Volume' }, { building: 'Test Building 1', name: 'VAV-2', type: 'Variable Air Volume' }, { building: 'Test Building 1', name: 'AHU-1', type: 'Air Handling Unit' }, { building: 'Test Building 2', name: 'VAV-3', type: 'Variable Air Volume' },
];

// ---- Set Points page. Rule source: the zones typed in the seed (project.setpoints); the "Building Average" view = the mean of each column of the zones
// (computed here), a tie of two different schedule texts shows "Varies" (the comment of _spComputeAvgRow in app/graphics-setpoints.js).
const SETPOINT_ZONES = [
  { name: 'Classrooms', occHeat: 70, occCool: 74, unoccHeat: 60, unoccCool: 84, schedule: 'M-F 6:00a-4:30p' },
  { name: 'Offices', occHeat: 68, occCool: 76, unoccHeat: 58, unoccCool: 86, schedule: 'M-F 7:00a-5:00p' },
];
const mean = (key) => SETPOINT_ZONES.reduce((sum, zone) => sum + zone[key], 0) / SETPOINT_ZONES.length;
const SETPOINT_AVERAGE = { occHeat: mean('occHeat'), occCool: mean('occCool'), unoccHeat: mean('unoccHeat'), unoccCool: mean('unoccCool'), schedule: 'Varies' }; // 69, 75, 59, 85

// ---- Schedules page (District Calendar, BAS schedules card). Rule source: the files made in part-bas2.js: day 1 has 4 programs in Test Building 1 and
// 2 in Test Building 2, every one "Occupied from 6:00 AM to 6:00 PM" = one block 360 to 1080 minutes. Day 2: 1 program starts 7:30 AM (changed), 1 is
// missing (removed), 1 is new (added).
const SCHEDULE = { day1Hall: 4, day1Annex: 2, day1Total: 6, block: [[360, 1080, 'occ']], day2Counts: { added: 1, removed: 1, changed: 1 }, day2Total: 6 };

// ---- Alarms. Rule source: the rows are made in part-bas2.js from tools/section-s10-common.js alarmRows (every field is a function of the row number);
// counts below are plain counts of those rows.
const count = (rows, test) => rows.filter(test).length;

// ---- Trend graphs page / Faults and energy. Rule source: the made-up samples in part-bas2.js (20 days, one sample each 15 minutes) and the written limits
// of app/trend-checks.js LIMITS (valve open above 10 percent; listed from 24 hours; hot water does not reset when the supply stays within 15 F while the
// outdoor temperature moves 30 F or more; warm weather = outdoor above 65 F).
//   AHU-A: heating valve 50 and cooling valve 40 for hour of day 0 to 13, fan on all the time: 14 hours x 20 days = 280 hours heating and cooling.
//   AHU-C: fan on all the time, zone requests 0, occupied 7 to 16 (hour 7 to 17): 14 unoccupied hours x 20 days = 280 hours fan runs with no request.
//   Hot water: supply 150 all the time, outdoor 30 F for hour of day 0 to 11 and 80 F for 12 to 23 (range 50 F), boiler on: warm hours = 12 x 20 = 240.
const TREND_DAYS = 20;
const TREND_HOURS = { heatCool: 14 * TREND_DAYS, fanNoRequest: 14 * TREND_DAYS + (process.env.TP_BREAK ? 1 : 0), hotWaterNoReset: 12 * TREND_DAYS };

// ---- Trend export zip. Rule source: the zip made in part-bas2.js: INDEX.json with 4 sources (two read, one with an export error, one with no file).
const TREND_ZIP = { unitPath: 'Test Site / Test Building 1 / AHU-1', series: ['Supply Fan Status', 'Supply Air Temp'], samples: 8, notRead: 2 };

// ---- Trend savings. Rule source: the estimate formulas written in app/bas-trends.js btEstimateSavings comments and the constants of
// computations/fan-savings.js and computations/physics.js (typed here): 5 HP fan, motor efficiency 0.91, 0.746 kW per HP (NEMA), load factor 0.8, after-hours
// uses 1.2 x fan kW; hours scaled to 365 days; rate = the baseline kWh rate of the seed (0.055 dollars per kWh in 2025).
const SAVINGS = { hp: 5, motorEff: 0.91, kwPerHp: 0.746, loadFactor: 0.8, aftUplift: 1.2, rate: 0.055, gasRate: 0.75, cfm: 10000, sensible: 1.08, riseF: 20, wasteShare: 0.4, coolOverhead: 1.3, btuPerTherm: 100000, btuPerKwh: 3412.14 };
function afterHoursEstimate(afterHoursInWindow, daysInWindow) {
  const fanKw = (SAVINGS.hp * SAVINGS.kwPerHp / SAVINGS.motorEff) * SAVINGS.loadFactor;
  const annualHours = afterHoursInWindow * (365 / daysInWindow);
  const kwh = fanKw * SAVINGS.aftUplift * annualHours;
  return { annualHours: Math.round(annualHours), kwh: Math.round(kwh), dollars: Math.round(kwh * SAVINGS.rate) };
}
// SHC: 40 percent of the heating coil capacity (10,000 cfm x 1.08 x 20 F) is wasted during the simultaneous hours; cooling overhead 1.3; gas rate 0.75 in 2025.
function shcEstimate(shcHoursInWindow, daysInWindow) {
  const annualHours = shcHoursInWindow * (365 / daysInWindow);
  const wasteBtu = SAVINGS.cfm * SAVINGS.sensible * SAVINGS.riseF * annualHours * SAVINGS.wasteShare;
  const therms = wasteBtu / SAVINGS.btuPerTherm;
  const kwh = (wasteBtu * SAVINGS.coolOverhead) / SAVINGS.btuPerKwh;
  return { annualHours: Math.round(annualHours), therms: Math.round(therms), kwh: Math.round(kwh), dollars: Math.round(therms * SAVINGS.gasRate + kwh * SAVINGS.rate) };
}

// ---- VAV Check. Rule source: RULE_TEXT of app/vav-check.js (shown on the page): judged only while the air handler runs; airflow CHECK when off its
// setpoint by more than the larger of 10 percent of the setpoint or 25 cfm; room CHECK outside effective heating setpoint - 1 F to effective cooling
// setpoint + 1 F (70 and 74 in the made-up report); a warm room inside its setpoints is not a problem; NOT TESTED while the air handler is not running.
const VAV_BOXES = [
  { program: 'Room 1 - VAV-1', result: 'Not fully tested' }, // healthy; no trend zip, so not fully tested
  { program: 'Room 2 - VAV-2', result: 'Needs attention', airflow: 'CHECK' }, // airflow 100 against setpoint 300 while the air handler runs
  { program: 'Room 3 - VAV-3', result: 'Not fully tested', airflow: 'NOT TESTED', room: 'NOT TESTED' }, // air handler Off: not judged
  { program: 'Room 4 - VAV-4', result: 'Not fully tested', room: 'PASS' }, // 74.5 F with cooling setpoint 74 and margin 1: inside, no issue
  { program: 'Room 5 - VAV-5', result: 'Needs attention', room: 'CHECK' }, // 90 F
];

// ---- Energy Graphics export. Rule source: the baseline EUI of the Test Project = the floor-area weighted mean of the two building baseline EUIs of
// answers.json (24.9065604 for 50,000 sq ft and 24.260944 for 20,000 sq ft) = total kBtu / total sq ft.
const GRAPHICS = { baselineEui: (24.9065604 * 50000 + 24.260944 * 20000) / 70000 };

module.exports = { EXPORT_HEADERS, EXPORT_ROWS, MATRIX_UNITS, SETPOINT_ZONES, SETPOINT_AVERAGE, SCHEDULE, count, TREND_DAYS, TREND_HOURS, TREND_ZIP, SAVINGS, afterHoursEstimate, shcEstimate, VAV_BOXES, GRAPHICS };
