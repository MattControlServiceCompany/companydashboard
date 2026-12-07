// tools/section-s10-common.js: shared code of the S10 section tests (tools/test-section-bas-*.js, backlog 191c5db9, plan
// _context/research/2026-12-06-site-section-test-map.md 12.2 row S10: BAS Trends, BAS Alarms, BAS schedules).
// Not a test (the gate runs only tools/test-*.js). It holds the SYNTHETIC alarm CSV and trend CSV builders (made-up names only; every
// expected value is known from how the file is built, not read back from the page), page navigation by clicks, and readers of what the
// BAS pages show. It computes no savings, rate or fault number: the owners (btFaultKwh, btMonthsCovered, btBldgRate, btEstimateSavings,
// btRunBehavioralChecks, btComputeHealthScore ...) are called in the page.
'use strict';
const s3 = require('./section-s3-common.js');
const { lib, seed, sleep, clone, bare, pick, makeChecker, enter } = s3;

const PID = seed.IDS.A; // contracted project of the section seed; the section tests use it for BAS data
const PID_B = seed.IDS.B; // second project: has no BAS data; proves a write goes to one project only
const ALARMS_KEY = (pid) => 'en_alarms_' + pid;
const BAS_KEY = (pid) => 'en_bas_' + pid;
const STATUS_KEY = (pid) => 'en_bas_faultstatus_' + pid;
const RAW_KEY = (bldg, equip) => 'en_bas_raw_' + bldg + '_' + equip;
const COLW_KEY = 'ba_alarm_log_col_widths'; // alarm table column widths: a per-user UI pref (app/sync-classification.js), allowed to change

// ---------------------------------------------------------------------------------------------------------------------------
// Alarm CSV (WebCTRL alarm report export, 11 columns)
// ---------------------------------------------------------------------------------------------------------------------------
const ALARM_HEADER = ['S No', 'Date', 'Acknowledged', 'Category', 'Location', 'Source', 'Current State', 'To Do', 'Duration', 'Description', 'Acknowledge Comments'];
const BUILDINGS = ['Synth Hall', 'Synth Annex', 'System Wide']; // the third is a location with no building level
const CATEGORIES = ['HVAC Maintenance', 'Comm Failure', 'Life Safety'];
const mdyhms = (d) => {
  const h = d.getHours();
  return d.getMonth() + 1 + '/' + d.getDate() + '/' + d.getFullYear() + ' ' + (h % 12 || 12) + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0') + ' ' + (h < 12 ? 'AM' : 'PM');
};
const q = (v) => '"' + String(v).replace(/"/g, '""') + '"';

// n alarm rows, newest 3 to 20 hours old, oldest about 19 days old (age is never within 3 h of a whole day, so a "7 days" range cut
// cannot flip while the test runs). Every field is a function of the row number i.
function alarmRows(n, now) {
  now = now || Date.now();
  const rows = [];
  for (let i = 0; i < n; i++) {
    const age = ((i % 20) * 24 + 3 + (i % 18)) * 3600000; // ms
    const d = new Date(now - age);
    d.setSeconds(0, 0);
    const b = i % 3;
    const state = i % 5 === 0 ? 'Normal' : i % 4 === 0 ? 'Fault' : 'Offnormal';
    const acked = i % 6 === 0;
    const ackAt = new Date(d.getTime() + 15 * 60000);
    rows.push({
      sNo: i + 1,
      ms: d.getTime(),
      dateText: mdyhms(d),
      ackText: acked ? mdyhms(ackAt) + ' Pat Tester (ptester' + (i % 2) + ')' : 'Unacknowledged',
      acknowledged: acked,
      ackBy: acked ? 'Pat Tester' : null,
      category: CATEGORIES[Math.floor(i / 3) % 3],
      location: b === 2 ? '/Synth District' : '/Synth District/' + BUILDINGS[b] + '/AHU-' + ((i % 4) + 1),
      building: BUILDINGS[b],
      source: 'Point ' + String(i % 9).padStart(2, '0') + (i % 2 ? ' Fan' : ' Valve'),
      state,
      duration: i % 2 ? '00:' + String(5 + (i % 50)).padStart(2, '0') + ':00' : '',
      description: 'Synth alarm ' + i,
      comment: i % 11 === 0 ? 'checked ' + i : '',
    });
  }
  // Two rows that carry text a page must show as text and a CSV file must quote.
  rows[7].description = '<img src=x onerror="window.__xss=1">, "quoted"\nsecond line';
  rows[8].description = 'Température, high; =1+1';
  rows[8].source = 'Point <b>bold</b>';
  return rows;
}
function alarmCsv(rows, opts) {
  opts = opts || {};
  const head = (opts.header || ALARM_HEADER).map(q).join(',');
  const lines = [head];
  rows.forEach((r) => lines.push([r.sNo, q(r.dateText), q(r.ackText), q(r.category), q(r.location), q(r.source), q(r.state), '""', q(r.duration), q(r.description), q(r.comment)].join(',')));
  if (opts.extraLines) opts.extraLines.forEach((l) => lines.push(l));
  return lines.join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------------------------------------------------------------------
// Trend CSV (WebCTRL trend export, one combined file: Date, Excel Time, then one column per point). 15 minute rows.
// The faults in it are made by design, so the expected hours are known before the page reads the file:
//   weekday (Mon-Fri), occupied 06:00 to 18:00:
//     fan runs 05:00 to 20:00                      -> after hours 05:00-06:00 and 18:00-20:00 = 12 rows = 3.0 h
//     cooling and heating valves both 50 10:00-12:00 -> simultaneous heating and cooling 8 rows = 2.0 h
//     supply 70 against setpoint 55, 12:00-13:00    -> setpoint deviation 4 rows = 1.0 h
//     outside air damper 10, cooling valve 30, 14:00-16:00, outside temp below 75 -> economizer 8 rows = 2.0 h
//   Saturday and Sunday: fan runs 05:00 to 20:00 = 15.0 h after hours, simultaneous heating and cooling 2.0 h, nothing else.
//   Override on the day named in opts.overrideDay, 07:00-08:00 = 1.0 h.
// ---------------------------------------------------------------------------------------------------------------------------
const TREND_COLS = ['Outside Air Temperature', 'Supply Air Temperature', 'Supply Air Temperature Set Point', 'Supply Fan Status', 'Cooling Valve', 'Heating Valve', 'Outside Air Damper', 'Manual Override'];
function designFaultHours(isWeekend) {
  return isWeekend ? { afterHours: 15, shc: 2, economizer: 0, setpointDeviation: 0, override: 0 } : { afterHours: 3, shc: 2, economizer: 2, setpointDeviation: 1, override: 0 };
}
// days: list of 'YYYY-MM-DD'. Returns { text, expect: { 'YYYY-MM-DD': {afterHours, shc, economizer, setpointDeviation, override} }, rows }
function trendCsv(days, opts) {
  opts = opts || {};
  const lines = ['﻿' + ['Date', 'Excel Time'].concat(TREND_COLS).map(q).join(',')];
  const expect = {};
  let rows = 0;
  days.forEach((day) => {
    const [y, m, d] = day.split('-').map(Number);
    const weekend = [0, 6].includes(new Date(y, m - 1, d).getDay());
    const ex = Object.assign({}, designFaultHours(weekend));
    if (opts.overrideDay === day) ex.override = 1;
    if (opts.noFaults) Object.keys(ex).forEach((k) => (ex[k] = 0));
    expect[day] = ex;
    for (let step = 0; step < 96; step++) {
      const h = Math.floor(step / 4);
      const mi = (step % 4) * 15;
      const t = h + mi / 60;
      const oat = 40 + h;
      let fan = t >= 5 && t < 20 ? 1 : 0;
      let cool = 0, heat = 0, sat = 55, sp = 55, damper = 60, ov = 0;
      if (opts.noFaults) fan = t >= 6 && t < 18 && !weekend ? 1 : 0;
      else {
        if (t >= 10 && t < 12) { cool = 50; heat = 50; }
        if (t >= 12 && t < 13) sat = 70;
        if (t >= 14 && t < 16) { damper = 10; cool = 30; }
        if (opts.overrideDay === day && t >= 7 && t < 8) ov = 1;
      }
      // small steady variation (under every fault threshold) so no sensor is flat for the whole day
      const wob = (step % 8) / 8;
      lines.push([q(m + '/' + d + '/' + y + ' ' + String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0') + ':00 CST'), q(46000 + step / 96), q(oat + wob), q(sat + wob), q(sp + wob * 0.5), q(fan), q(cool + wob * 4), q(heat + wob * 4), q(damper + wob * 2), q(ov)].join(','));
      rows++;
    }
  });
  return { text: lines.join('\r\n') + '\r\n', expect, rows };
}
function daysFrom(start, n) {
  const [y, m, d] = start.split('-').map(Number);
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = new Date(y, m - 1, d + i);
    out.push(t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'));
  }
  return out;
}

// RFC 4180 reader for downloaded files (node side; independent of the page's csvParseText). Returns rows of cells.
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false; } else cell += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Navigation by clicks (like a user): the project is opened with openDetail (the project list opens it the same way)
// ---------------------------------------------------------------------------------------------------------------------------
async function openProject(S, pid) {
  await S.page.evaluate((id) => openDetail(id), pid);
  await sleep(500);
}
async function gotoSection(S, sub) {
  await S.page.click('.pdt[data-tab="eq-matrix"]');
  await S.page.click('.ptpill[data-sub="' + sub + '"]');
  await sleep(500);
}
// One action with the dump before and after: changed JSON paths per key (allow-listed keys dropped), and the data writes seen.
// keysAllowed: extra keys that may change (the caller names them). Returns { changed: [{key, paths}], writes }.
async function actDump(S, fn, settleMs) {
  await S.takeWrites();
  const before = await S.dump();
  await fn();
  await sleep(settleMs || 450);
  const after = await S.dump();
  const w = await S.takeWrites();
  const derived = lib.derivedPathRe(await S.derivedMeterFields());
  return { changed: lib.diffDumps(before, after, derived), writes: w.data, before, after };
}
const keysOf = (r) => r.changed.map((c) => bare(c.key)).sort();
const short = (r) => r.changed.map((c) => bare(c.key) + ' ' + c.paths.slice(0, 3).join('; ')).join(' | ') || '(nothing)';

module.exports = { parseCsv, s3, lib, seed, sleep, clone, bare, pick, makeChecker, enter, PID, PID_B, ALARMS_KEY, BAS_KEY, STATUS_KEY, RAW_KEY, COLW_KEY, ALARM_HEADER, BUILDINGS, CATEGORIES, alarmRows, alarmCsv, TREND_COLS, trendCsv, daysFrom, designFaultHours, openProject, gotoSection, actDump, keysOf, short, mdyhms };
