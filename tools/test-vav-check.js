'use strict';
// Tests for the VAV Check (app/vav-check.js): the one owner of the per-box checks on a WebCTRL point list report.
// Synthetic data only (made-up district, building and box names). No network, no browser.
// The real CSV reader (lib/csv-parser.js) and the real header reader (emDetectColMap in app/equipment-matrix.js) are loaded, not copied.
// Run: node tools/test-vav-check.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const Vav = require(path.join(ROOT, 'app', 'vav-check.js'));
const S = Vav.STATE;

let pass = 0;
let fail = 0;
function t(name, fn) {
  try {
    fn();
    pass++;
    console.log('PASS ' + name);
  } catch (e) {
    fail++;
    console.log('FAIL ' + name + ' -> ' + (e && e.message));
  }
}

// --- the real CSV reader and header reader -------------------------------------------------------------------------
const src = fs.readFileSync(path.join(ROOT, 'app', 'equipment-matrix.js'), 'utf8').split(String.fromCharCode(13, 10)).join(String.fromCharCode(10));
function fnSource(name) {
  const start = src.indexOf('\nfunction ' + name + '(');
  assert(start >= 0, 'function not found: ' + name);
  const end = src.indexOf('\n}\n', start);
  return src.slice(start + 1, end + 3);
}
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'lib', 'csv-parser.js'), 'utf8'), sandbox);
vm.runInContext(fnSource('emDetectColMap'), sandbox);

// --- synthetic report ------------------------------------------------------------------------------------------------
const { HEADER, boxRows, csvText, LOC_A, LOC_B } = require('./vav-check-fixture.js');
function read(rows) {
  const parsed = sandbox.csvParseText(csvText(rows));
  const out = Vav.readReport(parsed, sandbox.emDetectColMap(parsed[0]));
  assert(!out.error, out.error);
  return out;
}
function report(rows, fileName, modified) {
  return Vav.finishReport(read(rows).buildings[0], fileName || 'report1700000000000.csv', modified || 0, 'tester', 1);
}
// evaluate a list of boxes in one report: { 'Room - VAV-1': {over}, ... } -> result by tag
function run(boxes, fileName) {
  const rows = [];
  Object.keys(boxes).forEach((program, i) => {
    rows.push(...boxRows(i % 2 ? LOC_B : LOC_A, program, boxes[program].over, boxes[program].locked, boxes[program].range));
  });
  const ev = Vav.evaluate([report(rows, fileName)]);
  const byTag = {};
  ev.boxes.forEach((b) => (byTag[b.tag] = b));
  return { ev, byTag };
}
// four healthy siblings so "most boxes" comparisons have a majority
function family(extra) {
  const boxes = { 'R1 - VAV-1': {}, 'R2 - VAV-2': {}, 'R3 - VAV-3': {}, 'R4 - VAV-4': {} };
  return Object.assign(boxes, extra || {});
}

// a saved trend record in which every proof is PASS (for the result of a box)
function passRecord(since) {
  const proofs = {};
  Vav.TREND_ORDER.forEach((p) => (proofs[p] = { state: 'PASS', value: 'ok', from: 1, to: 2, samples: 3, when: '' }));
  return { fileName: 'trend.zip', importedAt: 1, first: 1, last: 2, since: since || 0, hasBefore: false, rule: Vav.TREND_RULE_VERSION, proofs };
}
function withTrend(rep, record, since) {
  const key = Object.keys(rep.boxes)[0];
  return Vav.evaluate([rep], { since: since || 0, trends: { [key]: record } });
}

// --- reading -------------------------------------------------------------------------------------------------------
t('reads the real WebCTRL header (BOM, quoted cells with a space after the quote) and finds the boxes', () => {
  const out = read([...boxRows(LOC_A, 'R1 - VAV-1'), ...boxRows(LOC_A, 'Plant Room', { 'Air Flow|BAV': null, 'Air Flow Set Point|BAV': null })]);
  assert.strictEqual(out.counts.programs, 2);
  assert.strictEqual(out.counts.boxes, 1, 'a program with no Air Flow and Air Flow Set Point is not a box');
  assert.deepStrictEqual(out.buildings.map((b) => [b.building, b.counts.boxes]), [['Test Building', 1]]);
});
t('a file that is not a WebCTRL point list is refused in words', () => {
  const parsed = sandbox.csvParseText('a,b,c\r\n1,2,3\r\n');
  const out = Vav.readReport(parsed, sandbox.emDetectColMap(parsed[0]));
  assert(/not a WebCTRL point list/.test(out.error));
});
t('a program holding the same point name twice with different types keeps both', () => {
  const rep = report(boxRows(LOC_A, 'R1 - VAV-1'));
  const names = rep.names.filter((n) => n[0] === 'Air Source Mode').map((n) => n[1]).sort();
  assert.deepStrictEqual(names, ['ANI', 'BMSV']);
});
t('the report time is the epoch in the file name, else the file modified time, labelled', () => {
  assert.deepStrictEqual(Vav.reportTime('report1797959259706.csv', 5), { at: 1797959259706, atSource: 'file name' });
  assert.deepStrictEqual(Vav.reportTime('my export.csv', 1234), { at: 1234, atSource: 'file modified time' });
  assert.strictEqual(Vav.reportTime('report12.csv', 77).atSource, 'file modified time');
});
t('only the points the checks use keep a value; every point stays in the point set', () => {
  const rep = report(boxRows(LOC_A, 'R1 - VAV-1', { 'Zone Temp|BAI': '71.0 F ', 'Spare Note|BAV': '9.9 ' }));
  const box = rep.boxes[Object.keys(rep.boxes)[0]];
  const idx = (n, ty) => rep.names.findIndex((x) => x[0] === n && x[1] === ty);
  assert(box.s.indexOf(idx('Spare Note', 'BAV')) >= 0, 'in the point set');
  assert.strictEqual(box.v[idx('Spare Note', 'BAV')], undefined, 'no value kept');
  assert.strictEqual(box.v[idx('Air Flow', 'BAV')], '300.0');
});
t('the box location is a text: a location and a program with the key separator is read back', () => {
  const { byTag } = run({ 'Room A | ZBX2-N01': {}, 'Room B | ZBX2-N02': {} });
  assert(byTag['ZBX2-N01'] && byTag['ZBX2-N02']);
  assert.strictEqual(byTag['ZBX2-N01'].program, 'Room A | ZBX2-N01');
  assert.strictEqual(byTag['ZBX2-N01'].family, 'ZBX2');
});

// --- check: points -------------------------------------------------------------------------------------------------------
t('points: PASS with the same points; CHECK (not FAIL) naming the missing point and how many boxes share this point set; NO DATA with no box to compare', () => {
  const { byTag } = run(family({ 'R5 - VAV-5': { over: { 'Heating Valve|BAO': null } } }));
  assert.strictEqual(byTag['VAV-1'].checks.points.state, S.PASS);
  assert.strictEqual(byTag['VAV-5'].checks.points.state, S.CHECK);
  assert(/Missing: Heating Valve \(BAO\)/.test(byTag['VAV-5'].checks.points.value), byTag['VAV-5'].checks.points.value);
  assert(/1 of 5 boxes with the same tag letters \(VAV\) have exactly this point set/.test(byTag['VAV-5'].checks.points.value), byTag['VAV-5'].checks.points.value);
  assert(/4 of 5 boxes with the same tag letters/.test(byTag['VAV-1'].checks.points.value), byTag['VAV-1'].checks.points.value);
  assert.strictEqual(byTag['VAV-5'].result, 'attention', 'CHECK counts as needs attention');
  assert(!/same program/.test(byTag['VAV-5'].checks.points.value + Vav.RULE_TEXT.points), 'the text never says same program');
  const alone = run({ 'R1 - VAV-1': {} });
  assert.strictEqual(alone.byTag['VAV-1'].checks.points.state, S.NO_DATA);
  assert(/^No data: /.test(alone.byTag['VAV-1'].checks.points.value));
});
t('points: boxes of another program (FPB) are compared with their own program, not with VAV', () => {
  const { byTag } = run(family({ 'F1 - FPB-1': { over: { 'Zone Htg PID|BPID': null } }, 'F2 - FPB-2': { over: { 'Zone Htg PID|BPID': null } } }));
  assert.strictEqual(byTag['FPB-1'].checks.points.state, S.PASS);
  assert.strictEqual(byTag['VAV-1'].checks.points.state, S.PASS);
});

// --- check: network inputs --------------------------------------------------------------------------------------------------
t('network: PASS when the alarm is Normal and no input is suspect', () => {
  const { byTag } = run(family());
  assert.strictEqual(byTag['VAV-1'].checks.network.state, S.PASS);
});
t('network: FAIL when Network Point Read Error is Active', () => {
  const { byTag } = run(family({ 'R5 - VAV-5': { over: { 'Network Point Read Error|BALM': 'Active' } } }));
  assert.strictEqual(byTag['VAV-5'].checks.network.state, S.FAIL);
  assert(/Network Point Read Error: Active/.test(byTag['VAV-5'].checks.network.value));
});
t('network: FAIL names each input at 0 or blank where most sibling boxes are not 0', () => {
  const { byTag } = run(family({ 'R5 - VAV-5': { over: { 'Occupied Heat Setpoint|ANI': '0.0', 'Air Source Dehumidification Mode|BNI2': '' } } }));
  const net = byTag['VAV-5'].checks.network;
  assert.strictEqual(net.state, S.FAIL);
  assert(/Occupied Heat Setpoint \(ANI\) is 0\.0 where 4 of 4 other boxes are not 0/.test(net.value), net.value);
  assert(!/Demand Level/.test(net.value), 'an input that is 0 in every box is not named');
  assert(!/Dehumidification/.test(net.value), 'a binary input (BNI2) is never compared: Off is a normal value');
});
t('network: an input that is 0 in most siblings is not suspect; the same name as a status point is not mixed up', () => {
  const { byTag } = run(family({ 'R5 - VAV-5': { over: { 'Air Source Mode|ANI': '0.0' } } }));
  assert.strictEqual(byTag['VAV-5'].checks.network.state, S.FAIL, 'the ANI "Air Source Mode" at 0 is named');
  assert(/Air Source Mode \(ANI\)/.test(byTag['VAV-5'].checks.network.value));
  assert.strictEqual(byTag['VAV-1'].checks.network.state, S.PASS);
});
t('network: NO DATA when the box has no alarm point', () => {
  const { byTag } = run(family({ 'R5 - VAV-5': { over: { 'Network Point Read Error|BALM': null } } }));
  assert.strictEqual(byTag['VAV-5'].checks.network.state, S.NO_DATA);
  assert(/^No data: Network Point Read Error/.test(byTag['VAV-5'].checks.network.value));
});

// --- check: airflow ---------------------------------------------------------------------------------------------------------
t('airflow: PASS inside the larger of 10 % and 25 cfm; CHECK outside (one reading); the edge passes', () => {
  const air = (flow, sp) => run({ 'R1 - VAV-1': { over: { 'Air Flow|BAV': flow, 'Air Flow Set Point|BAV': sp } } }).byTag['VAV-1'].checks.airflow;
  assert.strictEqual(air('320.0 ', '300.0 ').state, S.PASS, '20 off, 30 allowed');
  assert.strictEqual(air('330.0 ', '300.0 ').state, S.PASS, 'exactly 30 off passes');
  assert.strictEqual(air('331.0 ', '300.0 ').state, S.CHECK);
  assert.strictEqual(air('60.0 ', '40.0 ').state, S.PASS, 'small setpoint: 25 cfm is the larger limit, 20 off');
  assert.strictEqual(air('66.0 ', '40.0 ').state, S.CHECK, '26 off, 25 allowed');
  assert.strictEqual(air('100.0 ', '200.0 ').state, S.CHECK);
  assert(/off by 331\.?\d* cfm|off by 1 cfm|allowed 30 cfm/.test(air('331.0 ', '300.0 ').value), 'real values and the rule in the text');
});
t('airflow: NO DATA names the missing or blank point', () => {
  const a = run({ 'R1 - VAV-1': { over: { 'Air Flow|BAV': '' } } }).byTag['VAV-1'].checks.airflow;
  assert.strictEqual(a.state, S.NO_DATA);
  assert(/^No data: Air Flow is blank/.test(a.value), a.value);
});

// --- check: heating discharge setpoint ------------------------------------------------------------------------------------------
t('discharge setpoint: PASS from the occupied heating setpoint to +20 F (edges pass); FAIL outside; the effective setpoint of the night does not move the limits', () => {
  const box = (over) => run({ 'R1 - VAV-1': { over: Object.assign({ 'Setpoint / Heating Occupied Setpoint|BAV': '70.0 F' }, over) } }).byTag['VAV-1'].checks.discharge;
  const dis = (v) => box({ 'Heating Discharge Air Setpoint|BAV': v });
  assert.strictEqual(dis('70.0 ').state, S.PASS);
  assert.strictEqual(dis('90.0 ').state, S.PASS);
  assert.strictEqual(dis('90.1 ').state, S.FAIL);
  assert.strictEqual(dis('0.0 ').state, S.FAIL);
  assert(/allowed 70\u00B0F to 90\u00B0F \(occupied heating setpoint 70/.test(dis('0.0 ').value), dis('0.0 ').value);
  const night = box({ 'Setpoint / Effective Heating Setpoint|BAV': '60.0 F', 'Heating Discharge Air Setpoint|BAV': '90.0 F' });
  assert.strictEqual(night.state, S.PASS, 'the heating loop at 100% before occupancy asks for 90 F: ' + night.value);
});
t('discharge setpoint: a box with no occupied heating setpoint uses the effective one (also in the program\'s own spelling "Virtual Effecitve Heating Setpoint") and says so; none = NO DATA', () => {
  const eff = run({ 'R1 - VAV-1': { over: { 'Heating Discharge Air Setpoint|BAV': '0.0 ' } } }).byTag['VAV-1'].checks.discharge;
  assert(/allowed 70\u00B0F to 90\u00B0F \(effective heating setpoint 70/.test(eff.value), eff.value);
  const alt = run({ 'R1 - VAV-1': { over: { 'Setpoint / Effective Heating Setpoint|BAV': null, 'Virtual Effecitve Heating Setpoint|BAV': '68.0 ', 'Heating Discharge Air Setpoint|BAV': '60.0 ' } } }).byTag['VAV-1'].checks.discharge;
  assert.strictEqual(alt.state, S.FAIL);
  const none = run({ 'R1 - VAV-1': { over: { 'Setpoint / Effective Heating Setpoint|BAV': null } } }).byTag['VAV-1'].checks.discharge;
  assert.strictEqual(none.state, S.NO_DATA);
  assert(/^No data: Setpoint \/ Heating Occupied Setpoint \(or Setpoint \/ Effective Heating Setpoint\)/.test(none.value), none.value);
});

// --- check: valve and supply air ----------------------------------------------------------------------------------------------
t('valve: CHECK hot air with the valve closed (one reading); PASS valve open; PASS cool air; edge of 10 F passes', () => {
  const valve = (over) => run({ 'R1 - VAV-1': { over } }).byTag['VAV-1'].checks.valve;
  assert.strictEqual(valve({ 'Heating Valve|BAO': '0.0 %', 'Supply Temperature|BAI': '90.0 F ' }).state, S.CHECK);
  assert(/hot air with the valve closed/.test(valve({ 'Heating Valve|BAO': '0.0 %', 'Supply Temperature|BAI': '90.0 F ' }).value));
  assert.strictEqual(valve({ 'Heating Valve|BAO': '0.0 %', 'Supply Temperature|BAI': '76.0 F ' }).state, S.PASS, 'exactly 10 F above passes');
  assert.strictEqual(valve({ 'Heating Valve|BAO': '0.0 %', 'Supply Temperature|BAI': '66.0 F ' }).state, S.PASS);
  assert.strictEqual(valve({ 'Heating Valve|BAO': '25.0 %', 'Supply Temperature|BAI': '90.0 F ' }).state, S.PASS, 'valve open');
});
t('valve: NOT TESTED under 25 cfm; NO DATA names the missing point', () => {
  const low = run({ 'R1 - VAV-1': { over: { 'Heating Valve|BAO': '0.0 %', 'Supply Temperature|BAI': '90.0 F ', 'Air Flow|BAV': '2.6 ', 'Air Flow Set Point|BAV': '0.0 ' } } }).byTag['VAV-1'].checks.valve;
  assert.strictEqual(low.state, S.NOT_TESTED);
  const miss = run({ 'R1 - VAV-1': { over: { 'Air Source Supply Temp|ANI': null } } }).byTag['VAV-1'].checks.valve;
  assert.strictEqual(miss.state, S.NO_DATA);
  assert(/^No data: Air Source Supply Temp/.test(miss.value));
});
t('valve: a valve in volts is NOT TESTED (the direction is not in the report), never open or closed', () => {
  ['10.0 V', '0.0 V', '5.5 V'].forEach((text) => {
    const v = run({ 'R1 - VAV-1': { over: { 'Heating Valve|BAO': text } } }).byTag['VAV-1'].checks.valve;
    assert.strictEqual(v.state, S.NOT_TESTED, text);
    assert(/valve signal in volts: the direction is not in the report/.test(v.value), v.value);
  });
});

// --- check: loops --------------------------------------------------------------------------------------------------------------------
t('loops: FAIL when both are above 0; PASS otherwise; NO DATA when a loop is not in the box', () => {
  const loops = (over) => run({ 'R1 - VAV-1': { over } }).byTag['VAV-1'].checks.loops;
  assert.strictEqual(loops({ 'Zone Htg PID|BPID': '10.0 %', 'Zone Clg PID|BPID': '5.0 %' }).state, S.FAIL);
  assert.strictEqual(loops({ 'Zone Htg PID|BPID': '0.0 %', 'Zone Clg PID|BPID': '5.0 %' }).state, S.PASS);
  assert.strictEqual(loops({ 'Zone Clg PID|BPID': null }).state, S.NO_DATA);
});

// --- check: alarms and locks ---------------------------------------------------------------------------------------------------------
t('alarms: FAIL names each active alarm; PASS when none', () => {
  const ok = run({ 'R1 - VAV-1': {} }).byTag['VAV-1'].checks.alarms;
  assert.strictEqual(ok.state, S.PASS);
  const bad = run({ 'R1 - VAV-1': { over: { 'High Zone Temperature|BALM': 'Active' } } }).byTag['VAV-1'].checks.alarms;
  assert.strictEqual(bad.state, S.FAIL);
  assert(/Active alarms: High Zone Temperature \(Active\)/.test(bad.value), bad.value);
});
t('locks: a Locked mark with the Point(s) Locked alarm Normal = CHECK with the words of the brief; alarm not Normal = FAIL; no alarm point = CHECK', () => {
  const normal = run({ 'R1 - VAV-1': { locked: ['Air Flow Set Point'] } }).byTag['VAV-1'].checks.alarms;
  assert.strictEqual(normal.state, S.CHECK);
  assert(/The report marks Air Flow Set Point as locked, but the Point\(s\) Locked alarm is Normal; not confirmed, look at the box in WebCTRL/.test(normal.value), normal.value);
  const active = run({ 'R1 - VAV-1': { over: { 'Point(s) Locked|BALM': 'Active' }, locked: ['Air Flow Set Point'] } }).byTag['VAV-1'].checks.alarms;
  assert.strictEqual(active.state, S.FAIL);
  assert(/Point\(s\) Locked \(Active\)/.test(active.value) && /locked: Air Flow Set Point/.test(active.value), active.value);
  const none = run({ 'R1 - VAV-1': { over: { 'Point(s) Locked|BALM': null }, locked: ['Air Flow Set Point'] } }).byTag['VAV-1'].checks.alarms;
  assert.strictEqual(none.state, S.CHECK);
  assert(/no Point\(s\) Locked alarm point/.test(none.value), none.value);
  const both = run({ 'R1 - VAV-1': { over: { 'High Zone Temperature|BALM': 'Active' }, locked: ['Air Flow Set Point'] } }).byTag['VAV-1'].checks.alarms;
  assert.strictEqual(both.state, S.FAIL, 'a proven fault wins over an unconfirmed mark');
});
t('alarms: the network read error is not listed twice (it has its own check)', () => {
  const a = run({ 'R1 - VAV-1': { over: { 'Network Point Read Error|BALM': 'Active' } } }).byTag['VAV-1'].checks.alarms;
  assert.strictEqual(a.state, S.PASS);
});
t('alarms: NO DATA when the box has no alarm point', () => {
  const over = { 'Network Point Read Error|BALM': null, 'Point(s) Locked|BALM': null, 'High Zone Temperature|BALM': null };
  const a = run({ 'R1 - VAV-1': { over } }).byTag['VAV-1'].checks.alarms;
  assert.strictEqual(a.state, S.NO_DATA);
});

// --- reports add up ---------------------------------------------------------------------------------------------------------------------
// two boxes of one program, so the points check has a box to compare with
function twin(over) {
  return [...boxRows(LOC_A, 'R1 - VAV-1', over), ...boxRows(LOC_A, 'R2 - VAV-2', over)];
}
t('reports of one building add up: the latest report gives the check results; every report is listed newest first', () => {
  const older = report(twin(), 'report1700000000000.csv');
  const newest = report(twin({ 'Air Flow|BAV': '310.0 ' }), 'report1700000900000.csv');
  const middle = report(twin({ 'Air Flow|BAV': '320.0 ' }), 'report1700000500000.csv');
  const ev = Vav.evaluate([older, newest, middle]);
  const b = ev.boxes.filter((x) => x.tag === 'VAV-1')[0];
  assert.strictEqual(b.latest.at, 1700000900000, 'the latest report gives the check results');
  assert(/Air Flow 310\.0 cfm/.test(b.checks.airflow.value), b.checks.airflow.value);
  assert.strictEqual(b.reportCount, 3);
  assert.strictEqual(b.result, 'partial', 'one snapshot never proves a box: no trend, no pass');
  assert.strictEqual(ev.reports.length, 3);
  assert.deepStrictEqual(ev.reports.map((r) => r.at), [1700000900000, 1700000500000, 1700000000000], 'newest first');
});
t('the same report twice counts once; a different report is kept; delete removes only the named report', () => {
  const first = report(boxRows(LOC_A, 'R1 - VAV-1'), 'report1700000000000.csv');
  const again = report(boxRows(LOC_A, 'R1 - VAV-1'), 'copy of report.csv', 99);
  assert.strictEqual(first.id, again.id, 'same content, same id');
  const other = report(boxRows(LOC_A, 'R1 - VAV-1', { 'Air Flow|BAV': '310.0 ' }), 'report1700000100000.csv');
  let a = Vav.addReport(Vav.emptyStore(), 'Test Building', first);
  assert(a.added);
  const b = Vav.addReport(a.store, 'Test Building', again);
  assert.strictEqual(b.added, false);
  assert.strictEqual(b.duplicateOf.id, first.id);
  const c = Vav.addReport(b.store, 'Test Building', other);
  assert.strictEqual(Vav.reportsOf(c.store, 'Test Building').length, 2);
  assert.strictEqual(Vav.reportsOf(c.store, 'Test Building')[0].id, other.id, 'newest first');
  const d = Vav.removeReport(c.store, 'Test Building', other.id);
  assert.deepStrictEqual(Vav.reportsOf(d, 'Test Building').map((r) => r.id), [first.id]);
  assert.strictEqual(Vav.reportsOf(Vav.removeReport(d, 'Test Building', first.id), 'Test Building').length, 0);
  assert(require(path.join(ROOT, 'app', 'bas-audit-log.js')).storeSize(c.store) > 0, 'the size of the saved value is the audit log store size (one function)');
});
t('a saved (JSON round trip) store gives the same result as the fresh report', () => {
  const rep = report([...boxRows(LOC_A, 'R1 - VAV-1'), ...boxRows(LOC_A, 'R2 - VAV-2', { 'Air Flow|BAV': '100.0 ' })]);
  const fresh = Vav.evaluate([rep]);
  const saved = Vav.evaluate(JSON.parse(JSON.stringify([rep])));
  assert.deepStrictEqual(saved, fresh);
});

// --- the list, the summary line, the Excel rows --------------------------------------------------------------------------------------------
t('every box is listed, failing boxes first; FPB boxes with missing points say No data and never PASS', () => {
  const fpbOver = { 'Network Point Read Error|BALM': null, 'Heating Discharge Air Setpoint|BAV': null, 'Setpoint / Effective Heating Setpoint|BAV': null, 'Zone Htg PID|BPID': null, 'Zone Clg PID|BPID': null };
  const { ev, byTag } = run(family({ 'F1 - FPB-1': { over: fpbOver }, 'F2 - FPB-2': { over: fpbOver }, 'R9 - VAV-9': { over: { 'Air Flow|BAV': '10.0 ' } } }));
  assert.strictEqual(ev.boxes.length, 7, 'no box is dropped');
  assert.strictEqual(ev.boxes[0].tag, 'VAV-9', 'the failing box is first');
  ['network', 'discharge', 'loops'].forEach((c) => {
    assert.strictEqual(byTag['FPB-1'].checks[c].state, S.NO_DATA, c);
    assert(/^No data: /.test(byTag['FPB-1'].checks[c].value), c);
  });
  assert.notStrictEqual(byTag['FPB-1'].result, 'pass');
});
t('summary line: boxes by kind, pass, need attention, not fully tested', () => {
  const { ev } = run(family({ 'F1 - FPB-1': {}, 'R9 - VAV-9': { over: { 'Air Flow|BAV': '10.0 ' } } }));
  assert.strictEqual(Vav.summaryLine(ev.counts), '6 boxes (5 VAV, 1 FPB): 0 pass, 1 need attention, 5 not fully tested');
  const one = run({ 'R1 - VAV-1': {} });
  assert.strictEqual(Vav.summaryLine(one.ev.counts), '1 box: 0 pass, 0 need attention, 1 not fully tested');
});
t('Excel rows: one row per box, one value per header, the real values in the cells', () => {
  const { ev } = run(family({ 'R9 - VAV-9': { over: { 'Air Flow|BAV': '10.0 ' } } }));
  const x = Vav.exportRows(ev);
  assert.strictEqual(x.rows.length, 5);
  x.rows.forEach((r) => assert.strictEqual(r.length, x.headers.length));
  assert.strictEqual(x.rows[0][0], 'Wing A');
  assert.strictEqual(x.rows[0][1], 'R9 - VAV-9', 'the Box column is the room and tag as WebCTRL has it');
  assert(!x.headers.includes('Program') && !x.headers.includes('Location'));
  assert(x.rows[0].some((c) => /Air Flow 10\.0 cfm/.test(String(c))));
});
// --- CHECK state, valve open, output range, CO2, two buildings, times -----------------------------------------------------------------
t('CHECK is a state of its own and counts as needs attention, in the list and the summary line', () => {
  assert.strictEqual(S.CHECK, 'CHECK');
  const { ev, byTag } = run(family({ 'R5 - VAV-5': { locked: ['Heating Valve'] } }));
  assert.strictEqual(byTag['VAV-5'].checks.alarms.state, S.CHECK);
  assert.strictEqual(byTag['VAV-5'].result, 'attention');
  assert.deepStrictEqual(byTag['VAV-5'].flagged, ['alarms']);
  assert.strictEqual(ev.boxes[0].tag, 'VAV-5', 'listed first');
  assert(/1 need attention/.test(Vav.summaryLine(ev.counts)));
});
t('valve open: CHECK when the supply air is the margin or less above the source (edge = CHECK); PASS above the margin; below the source is CHECK in words', () => {
  const v = (supply) => run({ 'R1 - VAV-1': { over: { 'Heating Valve|BAO': '14.1 %', 'Supply Temperature|BAI': supply } } }).byTag['VAV-1'].checks.valve;
  assert.strictEqual(v('66.6 F ').state, S.CHECK);
  assert(/valve open, supply air only 0\.6\u00B0F above the air source supply/.test(v('66.6 F ').value), v('66.6 F ').value);
  assert.strictEqual(v('76.0 F ').state, S.CHECK, 'exactly 10 F above');
  assert.strictEqual(v('76.1 F ').state, S.PASS);
  assert(/only 2\u00B0F below the air source supply/.test(v('64.0 F ').value), v('64.0 F ').value);
});
t('output range: compared as numbers ("100.00/0.00" equals "100/0"); different from most boxes = CHECK showing both ranges and the count; stored in the report', () => {
  const boxes = {};
  for (let i = 1; i <= 4; i++) boxes['R' + i + ' - VAV-' + i] = { range: i % 2 ? '(100.00/0.00)' : '(100/0)' };
  boxes['R5 - VAV-5'] = { range: '(0.00/100.00)' };
  const { byTag, ev } = run(boxes);
  assert.strictEqual(byTag['VAV-1'].checks.range.state, S.PASS);
  assert.strictEqual(byTag['VAV-2'].checks.range.state, S.PASS);
  const odd = byTag['VAV-5'].checks.range;
  assert.strictEqual(odd.state, S.CHECK);
  assert(/Min\/Max \(0\/100\); 4 of 4 other boxes with the same tag letters have \(100\/0\); 4 of 4 differ from this box/.test(odd.value), odd.value);
  const rep = report(boxRows(LOC_A, 'R1 - VAV-1', {}, [], '(100.00/0.00)'));
  assert.strictEqual(rep.boxes[Object.keys(rep.boxes)[0]].r, '100/0', 'stored as numbers');
  const noRange = run({ 'R1 - VAV-1': { range: '' }, 'R2 - VAV-2': {} }).byTag['VAV-1'].checks.range;
  assert.strictEqual(noRange.state, S.NO_DATA);
  assert(/^No data: Min\/Max of Heating Valve/.test(noRange.value), noRange.value);
  const noValve = run({ 'R1 - VAV-1': { over: { 'Heating Valve|BAO': null } }, 'R2 - VAV-2': {} }).byTag['VAV-1'].checks.range;
  assert.strictEqual(noValve.state, S.NO_DATA);
  assert(ev.boxes.length === 5);
});
t('output range: one box that differs from fewer than half of the others stays PASS', () => {
  const boxes = { 'R1 - VAV-1': { range: '(0/100)' }, 'R2 - VAV-2': { range: '(0/100)' }, 'R3 - VAV-3': { range: '(100/0)' } };
  const { byTag } = run(boxes);
  assert.strictEqual(byTag['VAV-3'].checks.range.state, S.CHECK, 'differs from 2 of 2');
  assert.strictEqual(byTag['VAV-1'].checks.range.state, S.PASS, 'differs from 1 of 2: not more than half');
});
t('CO2: PASS with the ppm value above 0; FAIL at 0 or blank; a box without the point shows "-" and never stops a Pass', () => {
  const co2 = (over) => run({ 'R1 - VAV-1': { over } }).byTag['VAV-1'].checks.co2;
  assert.strictEqual(co2({}).state, S.NONE);
  assert.strictEqual(co2({}).state, '-');
  const good = co2({ 'Zone CO2|BAI': '412.0625 ' });
  assert.strictEqual(good.state, S.PASS);
  assert(/Zone CO2 412\.0625 ppm/.test(good.value), good.value);
  assert.strictEqual(co2({ 'Zone CO2|BAI': '0.0 ' }).state, S.FAIL);
  assert.strictEqual(co2({ 'Zone CO2|BAI': '' }).state, S.FAIL);
  const rep = report(twin(), 'report1700000000000.csv');
  const b = withTrend(rep, passRecord()).boxes.filter((x) => x.tag === 'VAV-1')[0];
  assert.strictEqual(b.checks.co2.state, S.NONE);
  assert.strictEqual(b.result, 'pass', 'the "-" does not stop a Pass');
});
t('network: a binary input (BNI2) at Off is never named, even where the other boxes are On', () => {
  const boxes = family({ 'R5 - VAV-5': { over: { 'Air Source Dehumidification Mode|BNI2': 'Off' } } });
  ['R1 - VAV-1', 'R2 - VAV-2', 'R3 - VAV-3', 'R4 - VAV-4'].forEach((k) => (boxes[k] = { over: { 'Air Source Dehumidification Mode|BNI2': 'On' } }));
  assert.strictEqual(run(boxes).byTag['VAV-5'].checks.network.state, S.PASS);
});
t('a file with two buildings gives one report per building, each with its own boxes, ids and names list', () => {
  const rows = [
    ...boxRows('/Test District/Building One/Wing A', 'R1 - VAV-1'),
    ...boxRows('/Test District/Building One/Wing A', 'R2 - VAV-2'),
    ...boxRows('/Test District/Building Two/Wing A', 'R3 - VAV-3', { 'Zone CO2|BAI': '450.0 ' }),
  ];
  const out = read(rows);
  assert.deepStrictEqual(out.buildings.map((b) => [b.building, b.counts.boxes]), [['Building One', 2], ['Building Two', 1]]);
  assert.strictEqual(out.counts.boxes, 3);
  const one = Vav.finishReport(out.buildings[0], 'report1700000000000.csv', 0, 't', 1);
  const two = Vav.finishReport(out.buildings[1], 'report1700000000000.csv', 0, 't', 1);
  assert.notStrictEqual(one.id, two.id);
  assert.strictEqual(Object.keys(one.boxes).length, 2);
  assert.strictEqual(Object.keys(two.boxes).length, 1);
  assert(two.names.some((n) => n[0] === 'Zone CO2') && !one.names.some((n) => n[0] === 'Zone CO2'), 'each report has its own names list');
});
t('times: the page and the Excel file use local time in one text; no UTC text in the Excel rows', () => {
  const at = 1797959259706;
  const expected = new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' (from file name)';
  assert.strictEqual(Vav.timeText(at, 'file name'), expected);
  assert.strictEqual(Vav.timeText(0, 'file modified time'), 'unknown time (file modified time)');
  const x = Vav.exportRows(Vav.evaluate([report(twin(), 'report1700000000000.csv')]));
  const cells = x.rows.flat().map(String);
  assert(!cells.some((c) => /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*Z/.test(c)), 'no UTC ISO time');
  assert.strictEqual(x.widths.length, x.headers.length, 'one column width per column');
});
// --- the air handler (round 2): a box is judged only while its air handler runs --------------------------------------------------
const OFF = { 'Air Source Status|BMSV': 'Off' };
t('A: airHandler reads Running (no case) as running, any other text as not running, a missing or blank point as unknown', () => {
  const box = (over) => {
    const b = run({ 'R1 - VAV-1': { over } }).byTag['VAV-1'].latest;
    assert(b);
    return b;
  };
  const P = Vav.POINT.airStatus;
  const make = (text) => {
    const has = {};
    const values = {};
    if (text !== undefined) {
      has[P.name + '\t' + P.type] = true;
      values[P.name + '\t' + P.type] = text;
    }
    return { has, values };
  };
  assert.strictEqual(Vav.airHandler(make('Running Normal')).state, 'running');
  assert.strictEqual(Vav.airHandler(make('running')).state, 'running');
  assert.strictEqual(Vav.airHandler(make('RUNNING - Warm up')).state, 'running');
  assert.strictEqual(Vav.airHandler(make('Off')).state, 'not running');
  assert.strictEqual(Vav.airHandler(make('Unoccupied Shutdown')).state, 'not running');
  assert.strictEqual(Vav.airHandler(make('')).state, 'unknown');
  assert.strictEqual(Vav.airHandler(make('  ')).state, 'unknown');
  assert.strictEqual(Vav.airHandler(make(undefined)).state, 'unknown');
  assert(box({}));
});
t('B: air handler off, setpoint 0, airflow 45: airflow and valve are NOT TESTED with the status text; nothing needs attention', () => {
  const b = run({ 'R1 - VAV-1': { over: Object.assign({ 'Air Flow Set Point|BAV': '0.0 ', 'Air Flow|BAV': '45.0 ', 'Heating Valve|BAO': '0.0 %' }, OFF) } }).byTag['VAV-1'];
  assert.strictEqual(b.checks.airflow.state, S.NOT_TESTED);
  assert.strictEqual(b.checks.airflow.value, 'air handler not running (Air Source Status: Off)');
  assert.strictEqual(b.checks.valve.state, S.NOT_TESTED);
  assert.strictEqual(b.checks.valve.value, 'air handler not running (Air Source Status: Off)');
  assert.notStrictEqual(b.result, 'attention');
  assert.strictEqual(b.result, 'partial');
});
t('B: air handler status missing or blank: airflow and valve are NO DATA that names the point', () => {
  ['missing', 'blank'].forEach((kind) => {
    const over = kind === 'missing' ? { 'Air Source Status|BMSV': null } : { 'Air Source Status|BMSV': '' };
    const b = run({ 'R1 - VAV-1': { over } }).byTag['VAV-1'];
    assert.strictEqual(b.checks.airflow.state, S.NO_DATA, kind);
    assert(/Air Source Status/.test(b.checks.airflow.value), b.checks.airflow.value);
    assert.strictEqual(b.checks.valve.state, S.NO_DATA, kind);
    assert(/Air Source Status/.test(b.checks.valve.value), b.checks.valve.value);
  });
});
t('B: air handler running: airflow off setpoint and hot air with the valve closed are CHECK, because one reading does not prove a fault', () => {
  const b = run({ 'R1 - VAV-1': { over: { 'Air Flow|BAV': '100.0 ', 'Heating Valve|BAO': '0.0 %' } } }).byTag['VAV-1'];
  assert.strictEqual(b.checks.airflow.state, S.CHECK);
  assert.strictEqual(b.checks.valve.state, S.CHECK);
});
t('C: setpoint 0 with the air handler running is NOT TESTED, never PASS or FAIL, whatever the airflow reads', () => {
  [0, 45, 345].forEach((flow) => {
    const a = run({ 'R1 - VAV-1': { over: { 'Air Flow Set Point|BAV': '0.0 ', 'Air Flow|BAV': flow + '.0 ' } } }).byTag['VAV-1'].checks.airflow;
    assert.strictEqual(a.state, S.NOT_TESTED, 'airflow ' + flow);
    assert(/^no airflow is called for \(setpoint 0\)/.test(a.value), a.value);
  });
});
t('D: air handler off and airflow 345 cfm (above 100): CHECK that names the sensor zero; 45 cfm is not flagged; the limit is a named constant', () => {
  assert.strictEqual(Vav.RULES.FAN_OFF_AIRFLOW_CFM, 100);
  const hi = run({ 'R1 - VAV-1': { over: Object.assign({ 'Air Flow Set Point|BAV': '0.0 ', 'Air Flow|BAV': '345.0 ' }, OFF) } } ).byTag['VAV-1'];
  assert.strictEqual(hi.checks.airflow.state, S.CHECK);
  assert(/airflow reads 345 cfm with the air handler off/i.test(hi.checks.airflow.value) && /zero of the airflow sensor/.test(hi.checks.airflow.value), hi.checks.airflow.value);
  assert.strictEqual(hi.result, 'attention', 'CHECK is attention');
  const edge = run({ 'R1 - VAV-1': { over: Object.assign({ 'Air Flow Set Point|BAV': '0.0 ', 'Air Flow|BAV': '100.0 ' }, OFF) } } ).byTag['VAV-1'];
  assert.strictEqual(edge.checks.airflow.state, S.NOT_TESTED, 'exactly 100 is not above the limit');
  assert.strictEqual(hi.checks.valve.state, S.NOT_TESTED, 'the valve stays NOT TESTED; the airflow exception is for airflow only');
});
t('E: two air handlers in one report, one off, its Air Source inputs at 0: no false network FAIL; the same inputs at 0 with the air handler running FAIL', () => {
  const zero = { 'Air Source Supply Temp|ANI': '0.0', 'Air Source Mode|ANI': '0.0' };
  const boxes = family({ 'R5 - VAV-5': { over: Object.assign({}, zero, OFF) } });
  const net = run(boxes).byTag['VAV-5'].checks.network;
  assert.strictEqual(net.state, S.PASS, net.value);
  const running = run(family({ 'R5 - VAV-5': { over: zero } })).byTag['VAV-5'].checks.network;
  assert.strictEqual(running.state, S.FAIL);
  assert(/Air Source Mode \(ANI\)/.test(running.value));
  // other network inputs of the off box are still compared
  const other = run(family({ 'R5 - VAV-5': { over: Object.assign({ 'Occupied Heat Setpoint|ANI': '0.0' }, zero, OFF) } })).byTag['VAV-5'].checks.network;
  assert.strictEqual(other.state, S.FAIL);
  assert(/Occupied Heat Setpoint/.test(other.value) && !/Air Source/.test(other.value), other.value);
});
t('G: discharge, range, loops, alarms, CO2 and points are judged the same with the air handler off', () => {
  const off = run(family({ 'R5 - VAV-5': { over: Object.assign({ 'Heating Discharge Air Setpoint|BAV': '120.0 ', 'Zone Htg PID|BPID': '10.0 %', 'Zone Clg PID|BPID': '10.0 %', 'High Zone Temperature|BALM': 'Active', 'Zone CO2|BAI': '0.0 ' }, OFF) } }), 'report1700000000000.csv').byTag['VAV-5'].checks;
  assert.strictEqual(off.discharge.state, S.FAIL);
  assert.strictEqual(off.loops.state, S.FAIL);
  assert.strictEqual(off.alarms.state, S.FAIL);
  assert.strictEqual(off.co2.state, S.FAIL);
});
t('H: NOT TESTED keeps a box "not fully tested" and never makes "needs attention"', () => {
  const b = run({ 'R1 - VAV-1': { over: Object.assign({ 'Air Flow Set Point|BAV': '0.0 ', 'Air Flow|BAV': '0.0 ', 'Heating Valve|BAO': '0.0 %' }, OFF) } }).byTag['VAV-1'];
  assert.strictEqual(b.flagged.length, 0);
  assert.strictEqual(b.result, 'partial');
});
t('I: the rules say why in plain words and the stored report keeps Air Source Status', () => {
  assert(/minimum number of zone requests/.test(Vav.RULE_TEXT.airflow));
  const rep = report(twin());
  assert(rep.names.some((n) => n[0] === 'Air Source Status' && n[1] === 'BMSV'));
  const sizeKey = Object.keys(rep.boxes)[0];
  assert(Object.keys(rep.boxes[sizeKey].v).some((i) => rep.names[i][0] === 'Air Source Status'), 'the value is stored');
});
t('every threshold is a named constant in one object', () => {
  assert.deepStrictEqual(Object.keys(Vav.RULES).sort(), ['AIRFLOW_MIN_CFM', 'AIRFLOW_PERCENT', 'AIRFLOW_SETTLE_MIN', 'AIRFLOW_SHARE', 'AIRFLOW_STABLE_MIN', 'CO2_RESET_PPM', 'DISCHARGE_SETPOINT_SPAN_F', 'FAN_OFF_AIRFLOW_CFM', 'HEAT_DISCHARGE_MARGIN_F', 'HEAT_SETTLE_MIN', 'HEAT_WARM_F', 'HOT_AIR_MARGIN_F', 'MIN_TESTED_CFM', 'NO_CALL_HOT_F', 'NO_CALL_SETTLE_MIN', 'OCCUPIED_SETTLE_H', 'PERIOD_MIN', 'ROOM_MARGIN_F', 'ROOM_SHARE', 'SIBLING_MAJORITY']);
});

// =====================================================================================================================================
// Round 3: room temperature, valve in volts, rooms and areas, trend evidence (synthetic names and values only)
// =====================================================================================================================================
// --- B: the room temperature check ------------------------------------------------------------------------------------------------
t('room: PASS from the heating setpoint - 1 F to the cooling setpoint + 1 F (edges pass); CHECK outside, with the values', () => {
  const room = (temp) => run({ 'R1 - VAV-1': { over: { 'Zone Temp / Zone Temp|BAI': temp } } }).byTag['VAV-1'].checks.room;
  assert.strictEqual(Vav.RULES.ROOM_MARGIN_F, 1);
  assert.strictEqual(room('69.0 F ').state, S.PASS, 'heating setpoint 70 - 1');
  assert.strictEqual(room('75.0 F ').state, S.PASS, 'cooling setpoint 74 + 1');
  assert.strictEqual(room('73.5 F ').state, S.PASS, 'warm but inside the setpoints is not a comfort problem');
  assert.strictEqual(room('68.9 F ').state, S.CHECK);
  const hot = room('75.1 F ');
  assert.strictEqual(hot.state, S.CHECK);
  assert(/Room 75\.1\u00B0F; allowed 69\u00B0F to 75\u00B0F \(effective heating setpoint 70\.0\u00B0F - 1\u00B0F, effective cooling setpoint 74\.0\u00B0F \+ 1\u00B0F\)/.test(hot.value), hot.value);
});
t('room: the virtual zone temperature and the virtual cooling setpoint are read when the first points are not there; NO DATA names the missing point', () => {
  const virtual = { 'Zone Temp / Zone Temp|BAI': null, 'Virtual Zone Temperature|BAV': '71.0', 'Setpoint / Effective Cooling Setpoint|BAV': null, 'Virtual Effecitve Cooling Setpoint|BAV': '74.0' };
  assert.strictEqual(run({ 'R1 - VAV-1': { over: virtual } }).byTag['VAV-1'].checks.room.state, S.PASS);
  const none = run({ 'R1 - VAV-1': { over: { 'Zone Temp / Zone Temp|BAI': null } } }).byTag['VAV-1'].checks.room;
  assert.strictEqual(none.state, S.NO_DATA);
  assert(/^No data: Zone Temp \/ Zone Temp \(or Virtual Zone Temperature\)/.test(none.value), none.value);
  const blank = run({ 'R1 - VAV-1': { over: { 'Setpoint / Effective Cooling Setpoint|BAV': '' } } }).byTag['VAV-1'].checks.room;
  assert.strictEqual(blank.state, S.NO_DATA);
  assert(/Effective Cooling Setpoint/.test(blank.value), blank.value);
});
t('room: judged only while the air handler runs; the first check column', () => {
  const off = run({ 'R1 - VAV-1': { over: Object.assign({ 'Zone Temp / Zone Temp|BAI': '90.0 F ' }, OFF) } }).byTag['VAV-1'].checks.room;
  assert.strictEqual(off.state, S.NOT_TESTED);
  assert.strictEqual(off.value, 'air handler not running (Air Source Status: Off)');
  const unknown = run({ 'R1 - VAV-1': { over: { 'Air Source Status|BMSV': null } } }).byTag['VAV-1'].checks.room;
  assert.strictEqual(unknown.state, S.NO_DATA);
  assert.strictEqual(Vav.CHECK_ORDER[0], 'room');
  assert.strictEqual(Vav.CHECK_LABEL.room, 'Room temperature');
});
t('room: the valve text gives the room temperature and the effective setpoints; no room points, no room text', () => {
  const v = run({ 'R1 - VAV-1': { over: { 'Zone Temp / Zone Temp|BAI': '73.5 F ' } } }).byTag['VAV-1'].checks.valve;
  assert(/Air Flow 300\.0 cfm, room 73\.5\u00B0F, effective setpoints heating 70\.0\u00B0F, cooling 74\.0\u00B0F/.test(v.value), v.value);
  assert(/supply air 80\.0\u00B0F, air source supply 66\.0\u00B0F/.test(v.value), 'the supply air of the box and of the air handler stay in the text');
  const bare = run({ 'R1 - VAV-1': { over: { 'Zone Temp / Zone Temp|BAI': null, 'Setpoint / Effective Cooling Setpoint|BAV': null } } }).byTag['VAV-1'].checks.valve;
  assert(!/room/.test(bare.value), bare.value);
});
// --- C: a valve in volts ---------------------------------------------------------------------------------------------------------------
t('volts: Valve is NOT TESTED; valvePercent is the one reader (percent or unknown)', () => {
  const b = run({ 'R1 - VAV-1': { over: { 'Heating Valve|BAO': '10.0 V' } } }).byTag['VAV-1'];
  assert.strictEqual(b.checks.valve.state, S.NOT_TESTED);
  assert.notStrictEqual(b.result, 'attention', 'NOT TESTED never needs attention');
  assert.strictEqual(Vav.valvePercent({ number: 40, text: '40.0 %' }), 40);
  assert.strictEqual(Vav.valvePercent({ number: 0, text: '0.0 %' }), 0);
  assert.strictEqual(Vav.valvePercent({ number: 10, text: '10.0 V' }), null);
  assert.strictEqual(Vav.valvePercent({ blank: true }), null);
  assert.strictEqual(Vav.valvePercent({ missing: true }), null);
  const pct = run({ 'R1 - VAV-1': {} }).byTag['VAV-1'];
  assert.strictEqual(pct.checks.valve.state, S.PASS, 'a valve in percent is unchanged');
});

// --- A: rooms and areas ----------------------------------------------------------------------------------------------------------------
t('areas: grouped in natural order; inside an area attention first, then not fully tested, then pass; then the tag in natural order; groupLine counts', () => {
  const areas = { 'Wing 10': ['R1 - VAV-2', 'R2 - VAV-10'], 'Wing 2': ['R3 - VAV-3'], 'Wing 9': ['R4 - VAV-1', 'R5 - VAV-9', 'R6 - VAV-2'] };
  const rows = [];
  Object.keys(areas).forEach((area) => {
    areas[area].forEach((program) => {
      const over = program === 'R5 - VAV-9' ? { 'Air Flow|BAV': '10.0 ' } : {};
      rows.push(...boxRows('/Test District/Test Building/' + area, program, over));
    });
  });
  const ev = Vav.evaluate([report(rows)], { trends: {} });
  assert.deepStrictEqual(ev.boxes.map((b) => b.program), ['R3 - VAV-3', 'R5 - VAV-9', 'R4 - VAV-1', 'R6 - VAV-2', 'R1 - VAV-2', 'R2 - VAV-10'], 'Wing 2, Wing 9 (the failing box first, then natural tags), Wing 10');
  const wing9 = ev.boxes.filter((b) => b.area === 'Wing 9');
  assert.strictEqual(Vav.groupLine(Vav.areaLabel(wing9[0]), wing9), 'Wing 9: 3 boxes, 1 need attention');
  assert.strictEqual(Vav.groupLine('Wing 2', [ev.boxes[0]]), 'Wing 2: 1 box, 0 need attention');
  assert.strictEqual(Vav.areaLabel({ area: '' }), 'Building level');
});
t('rooms: the Box is the program (room and tag), in the list, the detail words and the Excel file', () => {
  const { ev } = run({ 'Lobby 33 - VAV-19': {}, 'Hall 32 - VAV-20b': {} });
  assert.deepStrictEqual(ev.boxes.map((b) => b.program).sort(), ['Hall 32 - VAV-20b', 'Lobby 33 - VAV-19']);
  const x = Vav.exportRows(ev);
  assert.strictEqual(x.headers[1], 'Box');
  assert(x.rows.every((r) => /^(Lobby 33 - VAV-19|Hall 32 - VAV-20b)$/.test(r[1])), 'no bare tag in the Box column');
});

// --- D: trend evidence -----------------------------------------------------------------------------------------------------------------
const T0 = new Date(2026, 11, 22, 0, 0, 0).getTime();
const MIN = 60000;
// a series from minute a to minute b every `step` minutes; fn(minute) = value
function ser(name, fn, a, b, step) {
  const t = [];
  const y = [];
  for (let m = a; m <= b; m += step || 5) {
    t.push(T0 + m * MIN);
    y.push(fn(m));
  }
  return { name, t, y };
}
// a change-of-value series: [minute, value] pairs
function cov(name, pairs) {
  return { name, t: pairs.map((p) => T0 + p[0] * MIN), y: pairs.map((p) => p[1]) };
}
const ev1 = (series, options) => Vav.trendEvidence(series, options || {});
t('trend airflow: while the setpoint is above 0 and held 15 minutes (and 30 minutes after it rose from 0): PASS at 90 % or more; FAIL with the share and the worst value; NOT SEEN with no such time', () => {
  const sp = cov('Zone Airflow Set Point', [[0, 0], [60, 600]]);
  const good = ev1([sp, ser('Flow Input', () => 610, 0, 300)]).proofs.airflow;
  assert.strictEqual(good.state, S.PASS);
  assert.strictEqual(good.samples, 43, 'minutes 90 to 300: the first 30 minutes after the setpoint rose are left out');
  assert.strictEqual(good.from, T0 + 90 * MIN);
  // 90 % edge: 43 samples, 4 outside = 90.7 %; 5 outside = 88.4 %
  const edge = (n) => ev1([sp, ser('Flow Input', (m) => (m >= 90 && m < 90 + n * 5 ? 100 : 610), 0, 300)]).proofs.airflow;
  assert.strictEqual(edge(4).state, S.PASS);
  const bad = edge(5);
  assert.strictEqual(bad.state, S.FAIL);
  assert(/^88% of 43 samples inside the airflow limits \(90% needed\); worst 100 cfm against setpoint 600 cfm at /.test(bad.value), bad.value);
  assert.strictEqual(ev1([cov('Zone Airflow Set Point', [[0, 0]]), ser('Flow Input', () => 50, 0, 300)]).proofs.airflow.state, S.NOT_SEEN);
  // a setpoint that changes every 10 minutes never holds 15 minutes
  assert.strictEqual(ev1([ser('Flow Set Point', (m) => 500 + m, 0, 300, 10), ser('Airflow Input', () => 500, 0, 300)]).proofs.airflow.state, S.NOT_SEEN, 'the other point names are read');
  // the limit is the larger of 10 % or 25 cfm: 1000 cfm setpoint, 100 cfm off is inside; 101 is outside
  const big = (flow) => ev1([cov('Zone Airflow Set Point', [[0, 1000]]), ser('Flow Input', () => flow, 0, 300)]).proofs.airflow.state;
  assert.strictEqual(big(1100), S.PASS);
  assert.strictEqual(big(1101), S.FAIL);
});
t('trend heating: PASS only when the supply air goes above 85\u00B0F in a call for heat; CHECK when it does not and the loop was at 100% for 30 minutes; else NOT SEEN', () => {
  const loop = cov('Heating Control Loop', [[0, 0], [60, 100], [200, 0]]);
  const flow = cov('Flow Input', [[0, 500]]);
  const set = cov('Zone Airflow Set Point', [[0, 500]]);
  const run1 = (supply) => ev1([loop, set, flow, supply]).proofs.heating;
  assert.strictEqual(run1(cov('Supply Temperature', [[0, 65], [61, 70], [100, 90]])).state, S.PASS, 'above 85\u00B0F');
  const edge = run1(cov('Supply Temperature', [[0, 65], [100, 85]]));
  assert.strictEqual(edge.state, S.CHECK, 'exactly 85\u00B0F is not above 85\u00B0F');
  assert(/^Call for heat, heating loop 100% for 140 minutes from .*: supply air did not go above 85\u00B0F \(highest 85\.0\u00B0F at .*\)$/.test(edge.value), edge.value);
  assert.strictEqual(ev1([cov('Heating Control Loop', [[0, 0], [60, 100], [80, 0]]), set, flow, cov('Supply Temperature', [[0, 65]])]).proofs.heating.state, S.NOT_SEEN, '20 minutes is too short');
  assert.strictEqual(ev1([loop, set, cov('Flow Input', [[0, 20]]), cov('Supply Temperature', [[0, 65]])]).proofs.heating.state, S.NOT_SEEN, 'airflow 20 cfm is not above 25');
  const noSupply = ev1([loop, set, flow]).proofs.heating;
  assert.strictEqual(noSupply.state, S.NO_DATA);
  assert.strictEqual(noSupply.value, 'No data: Supply Temperature');
});
t('trend no hot air without a call: heating loop 0 for 30 minutes while the box moves air and supply air above 90\u00B0F from 30 minutes after the start is FAIL with the first time and the maximum', () => {
  const loop = cov('Heating Control Loop', [[0, 0]]);
  const flow = cov('Flow Input', [[0, 500]]);
  const set = cov('Zone Airflow Set Point', [[0, 500]]);
  const hot = ev1([loop, set, flow, cov('Supply Temperature', [[0, 70], [375, 98], [400, 108], [500, 95]]), ser('Damper Position', () => 40, 0, 600)]).proofs.noHotAir;
  assert.strictEqual(hot.state, S.FAIL);
  assert(/^Hot air without a call for heat: supply air above 90\u00B0F from Dec 22, 6:15 AM, highest 108\u00B0F/.test(hot.value), hot.value);
  assert.strictEqual(hot.from, T0 + 375 * MIN);
  assert.strictEqual(ev1([loop, set, flow, ser('Supply Temperature', () => 90, 0, 100)]).proofs.noHotAir.state, S.PASS, 'exactly 90\u00B0F is not above 90\u00B0F');
  assert.strictEqual(ev1([cov('Heating Control Loop', [[0, 5]]), set, flow, cov('Supply Temperature', [[0, 120]])]).proofs.noHotAir.state, S.NOT_SEEN, 'heating loop above 0: not this proof');
  assert.strictEqual(ev1([loop, set, flow]).proofs.noHotAir.state, S.NO_DATA);
  assert(/Supply Temperature/.test(ev1([loop, set, flow]).proofs.noHotAir.value));
});
t('trend room: after 2 hours of occupancy, 90 % of the samples from heating setpoint - 1 F to cooling setpoint + 1 F; the setpoints come from the point list report; NO DATA without them or without Scheduled Occupied', () => {
  const occ = cov('Scheduled Occupied', [[0, 0], [360, 1]]);
  const sets = { heat: 70, cool: 74 };
  const room = (fn, opts) => ev1([occ, ser('Zone Temp', fn, 0, 1000)], opts === undefined ? { setpoints: sets } : opts).proofs.room;
  const ok = room(() => 72);
  assert.strictEqual(ok.state, S.PASS);
  assert.strictEqual(ok.from, T0 + 480 * MIN, 'the first 2 hours of occupancy are left out');
  assert(/^100% of 105 occupied samples from 69\u00B0F to 75\u00B0F \(setpoints 70\u00B0F and 74\u00B0F\)/.test(ok.value), ok.value);
  assert.strictEqual(room((m) => (m < 480 + 10 * 5 ? 80 : 72)).state, S.PASS, '10 of 105 outside is 90.5 %');
  assert.strictEqual(room((m) => (m < 480 + 11 * 5 ? 80 : 72)).state, S.CHECK, '11 of 105 outside is 89.5 %');
  assert.strictEqual(room(() => 72, {}).state, S.NO_DATA);
  assert(/setpoints/.test(room(() => 72, {}).value));
  const noOcc = ev1([ser('Zone Temp', () => 72, 0, 100)], { setpoints: sets }).proofs.room;
  assert.strictEqual(noOcc.state, S.NO_DATA);
  assert.strictEqual(noOcc.value, 'No data: Scheduled Occupied');
  assert.strictEqual(ev1([cov('Scheduled Occupied', [[0, 0]]), ser('Zone Temp', () => 72, 0, 100)], { setpoints: sets }).proofs.room.state, S.NOT_SEEN);
});
t('trend damper: setpoint above 0 for 30 minutes with the damper at 0 % and the airflow outside the limits is FAIL (too low or too high); PASS when called for and not seen', () => {
  const sp = cov('Zone Airflow Set Point', [[0, 0], [60, 600]]);
  const dam = (flow, damper) => ev1([sp, ser('Flow Input', () => flow, 0, 300), ser('Damper Position', () => damper, 0, 300)]).proofs.damper;
  const low = dam(100, 0);
  assert.strictEqual(low.state, S.FAIL);
  assert(/^Damper at 0% while airflow is called for from Dec 22, 1:00 AM to Dec 22, 5:00 AM \(240 minutes\): airflow 100 to 100 cfm, setpoint 600 cfm/.test(low.value), low.value);
  const high = dam(900, 0);
  assert.strictEqual(high.state, S.FAIL);
  assert(/^Airflow above setpoint with the damper at 0%/.test(high.value), high.value);
  assert.strictEqual(dam(610, 0).state, S.PASS, 'the damper at 0 % but the airflow inside the limits');
  assert.strictEqual(dam(100, 40).state, S.PASS, 'the damper is open: that is the airflow proof, not this one');
  assert.strictEqual(ev1([cov('Zone Airflow Set Point', [[0, 0]]), ser('Flow Input', () => 0, 0, 300), ser('Damper Position', () => 0, 0, 300)]).proofs.damper.state, S.NOT_SEEN);
  // 20 minutes only
  const brief = ev1([cov('Zone Airflow Set Point', [[0, 0], [60, 600], [80, 0]]), ser('Flow Input', () => 100, 0, 300), ser('Damper Position', () => 0, 0, 300)]).proofs.damper;
  assert.notStrictEqual(brief.state, S.FAIL);
});
t('trend airflow sensor zero: damper 0 % and setpoint 0 for 30 minutes: a median airflow above 100 cfm is CHECK (look at the airflow sensor zero and at the damper); 100 or less is PASS', () => {
  const zero = (flow) => ev1([cov('Zone Airflow Set Point', [[0, 0]]), ser('Flow Input', flow, 0, 300), cov('Damper Position', [[0, 0]])]).proofs.sensorZero;
  const bad = zero((m) => 343 + (m % 10 === 0 ? 4 : 0));
  assert.strictEqual(bad.state, S.CHECK);
  assert(/^Look at the airflow sensor zero and at the damper: airflow 343 to 347 cfm \(median 347 cfm\) from Dec 22, 12:00 AM to Dec 22, 5:00 AM/.test(bad.value), bad.value);
  assert.strictEqual(zero(() => 100).state, S.PASS, 'exactly 100 is not above 100');
  assert.strictEqual(zero(() => 0).state, S.PASS);
  assert.strictEqual(ev1([cov('Zone Airflow Set Point', [[0, 600]]), ser('Flow Input', () => 600, 0, 300), cov('Damper Position', [[0, 40]])]).proofs.sensorZero.state, S.NOT_SEEN);
});
t('trend CO2: above 0 and reaching 600 ppm is PASS; under 600 ppm at all times is NOT SEEN "reset not seen"; never above 0 is FAIL; no point is NO DATA', () => {
  const co2 = (v) => ev1([ser('Zone CO2', typeof v === 'function' ? v : () => v, 0, 100)]).proofs.co2;
  assert.strictEqual(co2((m) => (m === 50 ? 650 : 500)).state, S.PASS);
  const low = co2(512);
  assert.strictEqual(low.state, S.NOT_SEEN);
  assert.strictEqual(low.value, 'Reset not seen (highest 512 ppm, under 600 ppm)');
  assert.strictEqual(co2(0).state, S.FAIL);
  assert.strictEqual(ev1([]).proofs.co2.state, S.NO_DATA);
  assert.strictEqual(ev1([]).proofs.co2.value, 'No data: Zone CO2');
});
t('trend since the update: samples before the update are not used for the proof; the first judged sample after it gives the time', () => {
  const since = T0 + 720 * MIN;
  const loop = cov('Heating Control Loop', [[0, 0]]);
  const flow = cov('Flow Input', [[0, 500]]);
  const set = cov('Zone Airflow Set Point', [[0, 500]]);
  const wave = (pairs) => {
    const out = { name: 'Supply Temperature', t: [], y: [] };
    for (let m = 0; m <= 1440; m += 30) {
      let v = null;
      pairs.forEach((p) => { if (p[0] <= m) v = p[1]; });
      out.t.push(T0 + m * MIN);
      out.y.push(v);
    }
    return out;
  };
  const fresh = ev1([loop, set, flow, wave([[0, 70], [740, 95]])], { since });
  assert.strictEqual(fresh.proofs.noHotAir.state, S.FAIL);
  assert.strictEqual(fresh.proofs.noHotAir.from, T0 + 750 * MIN, 'the first sample of hot air after the update; nothing before it is used');
  assert.strictEqual(fresh.hasBefore, true);
  const old = ev1([loop, set, flow, wave([[0, 95], [700, 70]])], { since });
  assert.strictEqual(old.proofs.noHotAir.state, S.PASS, 'hot air only before the update: not a fault now');
  const after = ev1([cov('Heating Control Loop', [[800, 0]]), cov('Zone Airflow Set Point', [[800, 500]]), cov('Flow Input', [[800, 500]]), ser('Supply Temperature', () => 95, 800, 1000)], { since });
  assert.strictEqual(after.hasBefore, false);
  assert.strictEqual(after.proofs.noHotAir.when, '');
  assert.strictEqual(ev1([loop, set, flow, wave([[0, 95]])]).proofs.noHotAir.when, '', 'no date: all samples, no mark');
});
t('trend: a missing role is NO DATA with the point name; trendEvidence is pure (the same input gives the same result)', () => {
  const none = ev1([ser('Damper Position', () => 0, 0, 100)]);
  assert.strictEqual(none.proofs.airflow.value, 'No data: Flow Input or Airflow Input or Zone Airflow, Zone Airflow Set Point or Flow Set Point');
  assert.strictEqual(none.proofs.heating.state, S.NO_DATA);
  const a = ev1([cov('Zone Airflow Set Point', [[0, 600]]), ser('Zone Airflow', () => 600, 0, 200)]);
  assert.deepStrictEqual(ev1([cov('Zone Airflow Set Point', [[0, 600]]), ser('Zone Airflow', () => 600, 0, 200)]), a);
  assert.strictEqual(a.proofs.airflow.state, S.PASS, 'Zone Airflow is read as the airflow point');
  assert.deepStrictEqual(Vav.TREND_ORDER, ['airflow', 'heating', 'noHotAir', 'room', 'damper', 'sensorZero', 'co2']);
});
// --- D: matching a zip to a box by the path --------------------------------------------------------------------------------------------
const TARGETS = [
  { building: 'Test Building', key: '/Test District/Test Building/Wing A|Room 1 - VAV-1', location: '/Test District/Test Building/Wing A', program: 'Room 1 - VAV-1' },
  { building: 'Test Building', key: '/Test District/Test Building/Wing B|Room 1 - VAV-1', location: '/Test District/Test Building/Wing B', program: 'Room 1 - VAV-1' },
  { building: 'Test Building', key: '/Test District/Test Building/Wing A|Room 9 | VAV2-N3', location: '/Test District/Test Building/Wing A', program: 'Room 9 | VAV2-N3' },
  { building: 'Other Building', key: '/Test District/Other Building/Wing A|Room 7 - VAV-7', location: '/Test District/Other Building/Wing A', program: 'Room 7 - VAV-7' },
];
t('matching: building, area and program of the path decide (never the file name); the same program name in two areas is told apart; a trailing space in the area is ignored', () => {
  const a = Vav.matchTrendUnit('Test District / Test Building / Wing A / Room 1 - VAV-1', TARGETS);
  assert.strictEqual(a.target.key, TARGETS[0].key);
  assert.strictEqual(Vav.matchTrendUnit('Test District / Test Building / Wing B / Room 1 - VAV-1', TARGETS).target.key, TARGETS[1].key);
  assert.strictEqual(Vav.matchTrendUnit('Test District / Test Building / Wing A  / Room 1 - VAV-1 / Zone Temp', TARGETS).target.key, TARGETS[0].key, 'a folder of points after the program, an extra space');
  assert.strictEqual(Vav.matchTrendUnit('Test District / Test Building / Wing A / Room 9 | VAV2-N3', TARGETS).target.key, TARGETS[2].key, 'a program name with a bar');
  assert.strictEqual(Vav.matchTrendUnit('Test District / Other Building / Wing A / Room 7 - VAV-7', TARGETS).target.building, 'Other Building');
});
t('matching: no match gives the reason in words (unknown program, wrong area, wrong building, an air handler); nothing is dropped silently', () => {
  const r1 = Vav.matchTrendUnit('Test District / Test Building / Wing A / AHU-2', TARGETS);
  assert(!r1.target && /No VAV box of the saved point list reports is named like a part of the path/.test(r1.reason), r1.reason);
  const r2 = Vav.matchTrendUnit('Test District / Test Building / Wing C / Room 1 - VAV-1', TARGETS);
  assert(!r2.target && /A box named "Room 1 - VAV-1" is in "Test Building \/ Wing A" in the saved reports, but the path says "Test Building \/ Wing C"/.test(r2.reason), r2.reason);
  const r3 = Vav.matchTrendUnit('Test District / Other Building / Wing A / Room 1 - VAV-1', TARGETS);
  assert(!r3.target && /but the path says "Other Building \/ Wing A"/.test(r3.reason), r3.reason);
  const r4 = Vav.matchTrendUnit('Test District', TARGETS);
  assert(!r4.target && /no building and program/.test(r4.reason));
  const plan = Vav.planTrendUnits(
    [
      { unitPath: 'Test District / Test Building / Wing A / Room 1 - VAV-1', series: [{ name: 'Damper Position', t: [1], y: [0] }] },
      { unitPath: 'Test District / Test Building / Wing A / Room 1 - VAV-1 / Zone Temp', series: [{ name: 'Zone Temp', t: [1], y: [70] }] },
      { unitPath: 'Test District / Test Building / Wing A / AHU-2', series: [] },
    ],
    TARGETS,
  );
  assert.strictEqual(plan.matched.length, 1, 'the two units of one box are one box');
  assert.deepStrictEqual(plan.matched[0].series.map((x) => x.name), ['Damper Position', 'Zone Temp']);
  assert.strictEqual(plan.unmatched.length, 1);
  assert.strictEqual(plan.unmatched[0].unitPath, 'Test District / Test Building / Wing A / AHU-2');
});
// --- D: saving results, the result of a box -----------------------------------------------------------------------------------------------
t('saved trends: a newer zip of the same box replaces the older result only when its last sample is newer; reports, the update date and trends keep each other', () => {
  const rep = report([...boxRows(LOC_A, 'R1 - VAV-1'), ...boxRows(LOC_A, 'R2 - VAV-2')]);
  let store = Vav.addReport(Vav.emptyStore(), 'Test Building', rep).store;
  store = Vav.setProgramUpdated(store, 'Test Building', T0);
  const key = Object.keys(rep.boxes)[0];
  const rec = (last, name) => Object.assign(passRecord(), { last, fileName: name });
  let r = Vav.addTrend(store, 'Test Building', key, rec(100, 'first.zip'));
  assert(r.saved);
  store = r.store;
  r = Vav.addTrend(store, 'Test Building', key, rec(100, 'same.zip'));
  assert.strictEqual(r.saved, false, 'the same last sample');
  assert(/first\.zip/.test(r.why));
  assert.strictEqual(Vav.addTrend(store, 'Test Building', key, rec(50, 'older.zip')).saved, false);
  const another = Object.assign(rec(100, 'same-zip-new-date.zip'), { since: 12345 });
  assert.strictEqual(Vav.addTrend(store, 'Test Building', key, another).saved, true, 'the same zip again with another program update date replaces the old result');
  r = Vav.addTrend(store, 'Test Building', key, rec(200, 'newer.zip'));
  assert(r.saved);
  store = r.store;
  assert.strictEqual(store.buildings['Test Building'].trends[key].fileName, 'newer.zip');
  // adding a report and deleting one keep the update date and the trends
  const other = report(boxRows(LOC_A, 'R1 - VAV-1', { 'Air Flow|BAV': '310.0 ' }), 'report1700000100000.csv');
  const added = Vav.addReport(store, 'Test Building', other);
  assert.strictEqual(added.store.buildings['Test Building'].programUpdatedAt, T0);
  assert(added.store.buildings['Test Building'].trends[key]);
  const removed = Vav.removeReport(added.store, 'Test Building', other.id);
  assert.strictEqual(removed.buildings['Test Building'].programUpdatedAt, T0);
  assert(removed.buildings['Test Building'].trends[key]);
  assert.strictEqual(Vav.sinceOf(removed, 'Test Building'), T0);
  assert.strictEqual(Vav.sinceOf(removed, 'No Building'), 0);
  assert.strictEqual(Vav.setProgramUpdated(removed, 'Test Building', 0).buildings['Test Building'].programUpdatedAt, undefined);
  // only results are saved: no sample arrays
  assert(!/"t":\[|"y":\[/.test(JSON.stringify(store)));
});
t('trendRecord keeps states, values, times, samples and the file name only', () => {
  const ev = ev1([cov('Zone Airflow Set Point', [[0, 600]]), ser('Zone Airflow', () => 600, 0, 200)], { since: T0 - MIN });
  const rec = Vav.trendRecord('Room 1 - VAV-1 - CxCSV.zip', 5, ev);
  assert.strictEqual(rec.fileName, 'Room 1 - VAV-1 - CxCSV.zip');
  assert.strictEqual(rec.since, T0 - MIN);
  assert.deepStrictEqual(Object.keys(rec.proofs), Vav.TREND_ORDER);
  assert.deepStrictEqual(Object.keys(rec.proofs.airflow).sort(), ['from', 'samples', 'state', 'to', 'value', 'when']);
  assert.strictEqual(rec.last, ev.last);
});
t('result of a box: a trend FAIL or CHECK needs attention; Pass needs the point list checks AND airflow, heating, no hot air, room, damper proofs PASS; a result for another update date is not used', () => {
  const rep = report(twin());
  const key = Object.keys(rep.boxes)[0];
  const one = (ev) => ev.boxes.filter((x) => x.tag === 'VAV-1')[0];
  const none = one(Vav.evaluate([rep]));
  assert.strictEqual(none.result, 'partial');
  assert.strictEqual(none.trend, null);
  assert.strictEqual(one(withTrend(rep, passRecord())).result, 'pass');
  const notSeen = passRecord();
  notSeen.proofs.heating.state = 'NOT SEEN';
  assert.strictEqual(one(withTrend(rep, notSeen)).result, 'partial', 'a required proof that is not PASS');
  const co2 = passRecord();
  co2.proofs.co2.state = 'NOT SEEN';
  co2.proofs.sensorZero.state = 'NOT SEEN';
  assert.strictEqual(one(withTrend(rep, co2)).result, 'pass', 'CO2 and the sensor zero are not required for a pass');
  const failing = passRecord();
  failing.proofs.noHotAir = { state: 'FAIL', value: 'hot', from: 1, to: 2, samples: 1, when: 'new since the update' };
  const b = one(withTrend(rep, failing));
  assert.strictEqual(b.result, 'attention');
  assert.deepStrictEqual(b.trendFlagged, ['noHotAir']);
  assert.deepStrictEqual(b.flaggedLabels, ['Trend: No hot air without a call']);
  assert.strictEqual(b.trend.proven, 6);
  const sensor = passRecord();
  sensor.proofs.sensorZero.state = 'CHECK';
  assert.strictEqual(one(withTrend(rep, sensor)).result, 'attention', 'a CHECK needs attention');
  // another program update date: the result is kept but not used
  const old = one(Vav.evaluate([rep], { since: 999, trends: { [key]: failing } }));
  assert.strictEqual(old.trend.valid, false);
  assert.strictEqual(old.result, 'partial');
  assert.deepStrictEqual(old.trendFlagged, []);
  assert(/import the zip again/.test(Vav.trendSummary(old)));
  assert.strictEqual(Vav.trendSummary(one(withTrend(rep, passRecord()))), '7 of 7 proven');
  assert.strictEqual(Vav.trendSummary(none), 'none imported');
});
t('one reading against a trend: a CHECK of airflow, room or valve is a PASS with the reason when the trend proof of it is PASS at the time of the report', () => {
  const at = 1700000000000;
  const rep = report(twin({ 'Air Flow|BAV': '480.0 ', 'Heating Valve|BAO': '0.0 %', 'Supply Temperature|BAI': '90.0 F ', 'Zone Temp / Zone Temp|BAI': '80.0 F ' }), 'report' + at + '.csv');
  const one = (record, since) => withTrend(rep, record, since).boxes.filter((x) => x.tag === 'VAV-1')[0];
  const rec = (over) => Object.assign(passRecord(), { first: at - 1000, last: at + 1000 }, over || {});
  const alone = Vav.evaluate([rep]).boxes[0];
  assert.deepStrictEqual(alone.flagged, ['room', 'airflow', 'valve'], 'no trend: each reading needs a look');
  const settled = one(rec());
  assert.deepStrictEqual(settled.flagged, []);
  assert.strictEqual(settled.result, 'pass');
  assert(/off by 180 cfm.*The trend proof "Airflow control" is PASS at this time, so this reading is not a fault\.$/.test(settled.checks.airflow.value), settled.checks.airflow.value);
  const hot = rec();
  hot.proofs.noHotAir = { state: 'FAIL', value: 'hot', from: 1, to: 2, samples: 1, when: '' };
  assert.deepStrictEqual(one(hot).flagged, ['valve'], 'the proof of hot air is not PASS: the reading stays');
  const missing = rec();
  missing.proofs.airflow = { state: 'NO DATA', value: 'No data', from: null, to: null, samples: 0, when: '' };
  assert.deepStrictEqual(one(missing).flagged, ['airflow']);
  assert.deepStrictEqual(one(rec({ last: at - 1 })).flagged, ['room', 'airflow', 'valve'], 'the trend ends before the report');
  assert.deepStrictEqual(one(rec({ first: at + 1 })).flagged, ['room', 'airflow', 'valve'], 'the trend starts after the report');
  assert.deepStrictEqual(one(rec(), 5).flagged, ['room', 'airflow', 'valve'], 'a result of another update date does not count');
  // an airflow that reads high with the air handler off is a sensor question: no trend proof settles it
  const off = report(twin(Object.assign({ 'Air Flow|BAV': '345.0 ', 'Air Flow Set Point|BAV': '0.0 ' }, { 'Air Source Status|BMSV': 'Off' })), 'report' + at + '.csv');
  assert.deepStrictEqual(withTrend(off, rec()).boxes.filter((x) => x.tag === 'VAV-1')[0].flagged, ['airflow']);
});
t('Excel: the sheet "Trends" has one row per box and proof with the state, the times and the file; the main sheet has the Trends column', () => {
  const rep = report(boxRows(LOC_A, 'R1 - VAV-1'));
  const failing = passRecord();
  failing.proofs.noHotAir = { state: 'FAIL', value: 'Hot air without a call for heat', from: T0, to: T0 + 60 * MIN, samples: 12, when: 'also before the update' };
  const ev = withTrend(rep, failing);
  const x = Vav.exportTrendRows(ev);
  assert.strictEqual(x.rows.length, 7);
  assert.strictEqual(x.widths.length, x.headers.length);
  x.rows.forEach((r) => assert.strictEqual(r.length, x.headers.length));
  const hot = x.rows.filter((r) => r[2] === 'No hot air without a call')[0];
  assert.deepStrictEqual(hot.slice(0, 2), ['Wing A', 'R1 - VAV-1']);
  assert.strictEqual(hot[3], 'FAIL');
  assert.strictEqual(hot[8], 'also before the update');
  assert.strictEqual(hot[9], 'trend.zip');
  assert.strictEqual(Vav.exportRows(ev).rows[0].slice(-1)[0], '6 of 7 proven');
  assert.strictEqual(Vav.exportTrendRows(Vav.evaluate([rep])).rows.length, 0, 'no trend, no row');
});
t('the stored report keeps the room points and the effective cooling setpoint; the point set of a trend is exactly the roles', () => {
  const rep = report(boxRows(LOC_A, 'R1 - VAV-1'));
  const key = Object.keys(rep.boxes)[0];
  const stored = Object.keys(rep.boxes[key].v).map((i) => rep.names[i][0]);
  assert(stored.includes('Zone Temp / Zone Temp') && stored.includes('Setpoint / Effective Cooling Setpoint'), stored.join(', '));
  assert.deepStrictEqual(Object.keys(Vav.TREND_ROLES).sort(), ['co2', 'damper', 'dischargeSet', 'flow', 'flowSet', 'heatLoop', 'occupied', 'supply', 'zoneTemp']);
  assert.deepStrictEqual(Vav.evaluate([rep]).boxes[0].setpoints, { heat: 70, cool: 74 });
});

// =====================================================================================================================================
// Round 4: a trend never judges a box while its air handler is off, heat left after a call, true words, true "before the update"
// =====================================================================================================================================
const DEG = '\u00B0F';
const SP = (v) => cov('Zone Airflow Set Point', [[0, v]]);
t('R4-1 the box moves air only when the airflow setpoint is above 0 AND the airflow is above 25 cfm: heating and no hot air are not judged while the fan is off', () => {
  // fan off: setpoint 0, damper 0 %, Flow Input still reads 84 and 238 cfm (sensor zero)
  const heatOff = ev1([cov('Heating Control Loop', [[0, 100]]), SP(0), ser('Flow Input', () => 84, 0, 300), ser('Supply Temperature', () => 65, 0, 300)]);
  assert.strictEqual(heatOff.proofs.heating.state, S.NOT_SEEN, heatOff.proofs.heating.value);
  const hotOff = ev1([cov('Heating Control Loop', [[0, 0]]), SP(0), ser('Flow Input', () => 238, 0, 300), ser('Supply Temperature', () => 98, 0, 300)]);
  assert.strictEqual(hotOff.proofs.noHotAir.state, S.NOT_SEEN, hotOff.proofs.noHotAir.value);
  // the same samples with the fan on (setpoint above 0): judged
  const heatOn = ev1([cov('Heating Control Loop', [[0, 100]]), SP(300), ser('Flow Input', () => 300, 0, 300), ser('Supply Temperature', () => 65, 0, 300)]);
  assert.strictEqual(heatOn.proofs.heating.state, S.CHECK);
  const hotOn = ev1([cov('Heating Control Loop', [[0, 0]]), SP(300), ser('Flow Input', () => 300, 0, 300), ser('Supply Temperature', () => 98, 0, 300)]);
  assert.strictEqual(hotOn.proofs.noHotAir.state, S.FAIL);
  // setpoint above 0 but airflow under 26 cfm: also not judged
  const low = ev1([cov('Heating Control Loop', [[0, 100]]), SP(300), ser('Flow Input', () => 20, 0, 300), ser('Supply Temperature', () => 65, 0, 300)]);
  assert.strictEqual(low.proofs.heating.state, S.NOT_SEEN);
  // the setpoint is a need of both proofs: missing = NO DATA with the point name
  const noSet = ev1([cov('Heating Control Loop', [[0, 100]]), ser('Flow Input', () => 300, 0, 300), ser('Supply Temperature', () => 65, 0, 300)]);
  assert.strictEqual(noSet.proofs.heating.state, S.NO_DATA);
  assert.strictEqual(noSet.proofs.heating.value, 'No data: Zone Airflow Set Point or Flow Set Point');
  assert.strictEqual(noSet.proofs.noHotAir.state, S.NO_DATA);
  assert.strictEqual(noSet.proofs.noHotAir.value, 'No data: Zone Airflow Set Point or Flow Set Point');
});
t('R4-2 no hot air: heat that is left after a call is not a fault; supply air is judged from 30 minutes after the start of the period', () => {
  const loop = cov('Heating Control Loop', [[0, 100], [20, 0]]);
  const flow = ser('Flow Input', () => 300, 0, 200);
  // the loop went to 0 at minute 20; supply 98.9, then 85.6 ten minutes later, then 76.6 (normal cooling)
  const normal = ev1([loop, SP(300), flow, cov('Supply Temperature', [[0, 90], [20, 98.9], [30, 85.6], [45, 76.6]])]);
  assert.strictEqual(normal.proofs.noHotAir.state, S.NOT_SEEN, 'no supply sample 30 minutes after the start of the period: not judged: ' + normal.proofs.noHotAir.value);
  const later = ev1([loop, SP(300), flow, cov('Supply Temperature', [[0, 90], [20, 98.9], [30, 85.6], [45, 76.6], [60, 74]])]);
  assert.strictEqual(later.proofs.noHotAir.state, S.PASS, later.proofs.noHotAir.value);
  // still above 90 F after the 30 minutes: FAIL
  const hot = ev1([loop, SP(300), flow, cov('Supply Temperature', [[0, 90], [20, 98.9], [55, 97], [80, 96]])]);
  assert.strictEqual(hot.proofs.noHotAir.state, S.FAIL, hot.proofs.noHotAir.value);
  assert.strictEqual(hot.proofs.noHotAir.from, T0 + 55 * MIN, 'the first judged sample, not the sample at the start');
  assert.strictEqual(Vav.RULES.NO_CALL_SETTLE_MIN, 30);
});
t('R4-3 heating: a rise that the air handler can make alone is not a proof of reheat (CHECK); heat that comes after the loop leaves 100% is a proof (PASS)', () => {
  const loop = cov('Heating Control Loop', [[0, 0], [60, 100], [200, 0]]);
  const flow = cov('Flow Input', [[0, 500]]);
  // the air handler warms from 65 to 77 in its first minutes: the supply air of a box with a dead reheat valve rises 12 F with it
  const dead = ev1([loop, SP(500), flow, cov('Supply Temperature', [[0, 65], [65, 77]])]).proofs.heating;
  assert.strictEqual(dead.state, S.CHECK, dead.value);
  assert(dead.value.indexOf('(highest 77.0' + DEG) > 0, dead.value);
  // loop 100% for 50 minutes at 82 F with much air, then the loop goes down, the airflow drops and the supply air reaches 92.2 F: it heats
  const late = ev1([cov('Heating Control Loop', [[0, 100], [50, 79], [70, 11], [80, 0]]), SP(500), flow, cov('Supply Temperature', [[0, 78.2], [20, 82.2], [70, 92.2], [80, 73]])]).proofs.heating;
  assert.strictEqual(late.state, S.PASS, late.value);
  assert(late.value.indexOf('Supply air reached 92.2' + DEG + ' at ') === 0, late.value);
  assert.strictEqual(late.samples, 3, 'the supply samples of the call (the sample at the end of the call is not in it)');
  // a warm call on one day does not hide a cold call on another
  const both = ev1([cov('Heating Control Loop', [[0, 100], [60, 0], [100, 100], [160, 0]]), SP(500), flow, cov('Supply Temperature', [[0, 70], [20, 95], [90, 66], [120, 75]])]).proofs.heating;
  assert.strictEqual(both.state, S.CHECK, both.value);
  assert.strictEqual(both.from, T0 + 100 * MIN);
  // a loop that never reached 100% for 30 minutes and no warm air: nothing is proved
  const part = ev1([cov('Heating Control Loop', [[0, 60], [100, 0]]), SP(500), flow, cov('Supply Temperature', [[0, 70], [50, 80]])]).proofs.heating;
  assert.strictEqual(part.state, S.NOT_SEEN, part.value);
});
// --- heating at 100% for more than an hour: the median of the supply air against the discharge setpoint that the program has at 100% --------------
const fullLoop = cov('Heating Control Loop', [[0, 0], [60, 100], [300, 0]]);
const FACTS = { base: 70, baseName: 'occupied heating setpoint', occupiedHeatInput: 70, airSource: 66, hotWater: 148 };
const heatAt = (supply, facts, extra) => ev1([fullLoop, SP(500), cov('Flow Input', [[0, 500]]), supply].concat(extra || []), { facts: facts === undefined ? FACTS : facts }).proofs.heating;
const spread = (name, values) => ({ name, t: values.map((v, n) => T0 + (60 + 60 + n * 5) * MIN), y: values }); // the first sample is 60 minutes after the start of the period
const AT_FULL = 'Heating loop at 100% for more than 60 minutes: supply air median ';
const LIMIT = 'Limit 88' + DEG + ': the heating discharge air setpoint at 100% is 90' + DEG + ' (occupied heating setpoint 70' + DEG + ' + 20' + DEG + '), less 2' + DEG + '.';
t('heating at 100%: median under the discharge setpoint of 100% less 2 F is CHECK with the numbers; the median at or above it is PASS', () => {
  assert.strictEqual(Vav.RULES.HEAT_SETTLE_MIN, 60);
  assert.strictEqual(Vav.RULES.HEAT_DISCHARGE_MARGIN_F, 2);
  const low = heatAt(spread('Supply Temperature', [85.2, 85.2, 85.2, 85.2, 89.2]));
  assert.strictEqual(low.state, S.CHECK, low.value);
  assert.strictEqual(low.value, AT_FULL + '85.2' + DEG + ', highest 89.2' + DEG + ' (5 samples). ' + LIMIT + ' Point list: air from the air handler 66.0' + DEG + ', hot water 148' + DEG + '.');
  assert.strictEqual(low.samples, 5);
  const edge = heatAt(spread('Supply Temperature', [88, 88, 88]));
  assert.strictEqual(edge.state, S.PASS, 'exactly the limit passes: ' + edge.value);
  assert.strictEqual(heatAt(spread('Supply Temperature', [89.5, 90.1, 91])).state, S.PASS);
  assert(heatAt(spread('Supply Temperature', [86.5]), Object.assign({}, FACTS, { base: 68 })).state === S.PASS, 'a box with an occupied setpoint of 68 has the limit 86');
});
t('heating at 100%: one high sample must not pass the box; the first hour is not judged; a period of an hour or less uses the call-for-heat rule', () => {
  const oneHigh = heatAt(spread('Supply Temperature', [80, 80, 80, 80, 95]));
  assert.strictEqual(oneHigh.state, S.CHECK, oneHigh.value);
  const early = heatAt({ name: 'Supply Temperature', t: [62, 100, 119, 120, 130, 140].map((m) => T0 + m * MIN), y: [99, 99, 99, 80, 80, 80] });
  assert.strictEqual(early.state, S.CHECK, early.value);
  assert(early.value.indexOf(AT_FULL + '80.0' + DEG + ', highest 80.0' + DEG + ' (3 samples)') === 0, early.value);
  // a good long period does not hide a cold call on another day
  const twoDays = ev1([cov('Heating Control Loop', [[0, 100], [120, 0], [200, 100], [250, 0]]), SP(500), cov('Flow Input', [[0, 500]]), cov('Supply Temperature', [[0, 70], [70, 90], [100, 90], [210, 66], [230, 70]])], { facts: FACTS }).proofs.heating;
  assert.strictEqual(twoDays.state, S.CHECK, twoDays.value);
  assert(twoDays.value.indexOf('Call for heat, heating loop 100% for 50 minutes') === 0, twoDays.value);
  // a cold start: 84 F after 36 minutes, 86 F after 57 minutes, then the room is warm: the reheat works
  const start = ev1([cov('Heating Control Loop', [[0, 0], [60, 100], [120, 50], [140, 0]]), SP(500), cov('Flow Input', [[0, 500]]), cov('Supply Temperature', [[0, 66], [80, 74], [96, 84], [117, 86], [130, 80]])], { facts: FACTS }).proofs.heating;
  assert.strictEqual(start.state, S.PASS, start.value);
  assert(start.value.indexOf('Supply air reached 86.0') === 0, start.value);
});
t('heating at 100%: the program asked for less than the limit = CHECK with the cause, also when hot air comes', () => {
  const samples = ser('Discharge Air Heating Setpoint', (m) => (m >= 60 && m < 300 ? 20 : 0), 0, 320, 10);
  const zero = Object.assign({}, FACTS, { occupiedHeatInput: 0 });
  const cold = heatAt(spread('Supply Temperature', [75, 75]), zero, [samples]);
  assert.strictEqual(cold.state, S.CHECK, cold.value);
  assert(cold.value.indexOf(LIMIT + ' The program asked for only 20' + DEG + ' (trend of the discharge air heating setpoint): the network input Occupied Heat Setpoint reads 0. Point list:') > 0, cold.value);
  const hot = heatAt(spread('Supply Temperature', [95, 95]), zero);
  assert.strictEqual(hot.state, S.CHECK, 'heat that the program did not ask for is not a proof: ' + hot.value);
  assert(hot.value.indexOf(' The point list shows the network input Occupied Heat Setpoint at 0: with it the program asks for only 20' + DEG + ' at a heating loop of 100%.') > 0, hot.value);
  assert(hot.value.indexOf('The program asked for') < 0, 'with no trend of the discharge setpoint the site does not say what the program asked for: ' + hot.value);
  const short = ev1([cov('Heating Control Loop', [[0, 0], [60, 100], [110, 0]]), SP(500), cov('Flow Input', [[0, 500]]), cov('Supply Temperature', [[0, 66], [90, 75.8]]), samples], { facts: zero }).proofs.heating;
  assert.strictEqual(short.state, S.CHECK, short.value);
  assert(/^Call for heat, heating loop 100% for 50 minutes .*\. The program asked for only 20\u00B0F \(trend of the discharge air heating setpoint\): the network input Occupied Heat Setpoint reads 0\.$/.test(short.value), short.value);
  const right = heatAt(spread('Supply Temperature', [89, 89]), zero, [ser('Discharge Air Heating Setpoint', () => 90, 0, 320, 10)]);
  assert.strictEqual(right.state, S.PASS, 'the trend of the setpoint is stronger than one reading of the input: ' + right.value);
});
t('heating at 100%: the fixed limit is used and named when the box has no heating setpoint; no fact is made up', () => {
  const nothing = { base: null, baseName: '', occupiedHeatInput: null, airSource: null, hotWater: null };
  const none = heatAt(spread('Supply Temperature', [84, 84, 84]), nothing);
  assert.strictEqual(none.state, S.CHECK, none.value);
  assert.strictEqual(none.value, AT_FULL + '84.0' + DEG + ', highest 84.0' + DEG + ' (3 samples). The point list has no heating setpoint for this box: the fixed limit of 85' + DEG + ' is used.');
  assert.strictEqual(heatAt(spread('Supply Temperature', [86, 86, 86]), null).state, S.PASS, 'no facts at all: the fixed limit');
  const part = heatAt(spread('Supply Temperature', [89]), Object.assign({}, FACTS, { airSource: null, hotWater: 150 }));
  assert(part.value.indexOf('(1 sample). ' + LIMIT + ' Point list: hot water 150' + DEG + '.') > 0, part.value);
});
t('heating at 100%: the facts of a box come from its point list', () => {
  const over = { 'Setpoint / Heating Occupied Setpoint|BAV': '68.0 F', 'Occupied Heat Setpoint|ANI': '0.0', 'Heat Source Supply|ANI': '139.5 ', 'Setpoint / Effective Heating Setpoint|BAV': '60.0 F' };
  const facts = run({ 'R1 - VAV-1': { over } }).byTag['VAV-1'].facts;
  assert.strictEqual(JSON.stringify([facts.base, facts.baseName, facts.occupiedHeatInput, facts.hotWater]), JSON.stringify([68, 'occupied heating setpoint', 0, 139.5]));
});
t('heating at 100%: no period at 100% keeps the call-for-heat rule; a box with no airflow is not judged; the saved result has the rule version', () => {
  const callOnly = ev1([cov('Heating Control Loop', [[0, 60], [100, 0]]), SP(500), cov('Flow Input', [[0, 500]]), cov('Supply Temperature', [[0, 70], [50, 92]])], { facts: FACTS }).proofs.heating;
  assert.strictEqual(callOnly.state, S.PASS, callOnly.value);
  assert(callOnly.value.indexOf('Supply air reached 92.0') === 0, callOnly.value);
  const noAir = ev1([fullLoop, SP(0), cov('Flow Input', [[0, 80]]), spread('Supply Temperature', [60, 60, 60])], { facts: FACTS }).proofs.heating;
  assert.strictEqual(noAir.state, S.NOT_SEEN, noAir.value);
  const rec = Vav.trendRecord('a.zip', 1, ev1([fullLoop, SP(500)], {}));
  assert.strictEqual(rec.rule, Vav.TREND_RULE_VERSION);
  const old = Object.assign({}, rec, { rule: undefined, since: 0 });
  assert.strictEqual(Vav.addTrend({ buildings: { B: { reports: [], trends: { k: old } } } }, 'B', 'k', Object.assign({}, rec, { last: old.last })).saved, true, 'a result of an older rule is replaced by the same zip again');
  const oldPass = Object.assign(passRecord(0), { rule: undefined });
  assert.strictEqual(withTrend(report(boxRows(LOC_A, 'R1 - VAV-1')), oldPass).boxes[0].trend.valid, false, 'a saved result of an older rule is not valid: the zip is imported again');
  assert.strictEqual(withTrend(report(boxRows(LOC_A, 'R1 - VAV-1')), passRecord(0)).boxes[0].trend.valid, true);
});
t('R4-4 before and after the update: the mark is proved or it says "not tested before the update"; a PASS now that was FAIL or CHECK before says so', () => {
  const since = T0 + 720 * MIN;
  const wave = (name, pairs) => {
    const out = { name, t: [], y: [] };
    for (let m = 0; m <= 1440; m += 30) {
      let v = null;
      pairs.forEach((p) => { if (p[0] <= m) v = p[1]; });
      out.t.push(T0 + m * MIN);
      out.y.push(v);
    }
    return out;
  };
  const loop = cov('Heating Control Loop', [[0, 0]]);
  const hot = (pairs, flowFrom) => ev1([loop, SP(300), cov('Flow Input', [[flowFrom === undefined ? 0 : flowFrom, 500]]), wave('Supply Temperature', pairs)], { since });
  assert.strictEqual(hot([[0, 95]]).proofs.noHotAir.when, 'also before the update');
  assert.strictEqual(hot([[0, 70], [740, 95]]).proofs.noHotAir.when, 'new since the update', 'before PASS');
  const untested = hot([[0, 95]], 800);
  assert.strictEqual(untested.hasBefore, true);
  assert.strictEqual(untested.proofs.noHotAir.state, S.FAIL);
  assert.strictEqual(untested.proofs.noHotAir.when, 'not tested before the update', 'the flow starts after the update: before is NOT SEEN');
  assert.strictEqual(hot([[0, 95], [700, 70]]).proofs.noHotAir.state, S.PASS);
  assert.strictEqual(hot([[0, 95], [700, 70]]).proofs.noHotAir.when, 'was FAIL before the update');
  assert.strictEqual(hot([[0, 70]]).proofs.noHotAir.when, '', 'PASS before and now: no mark');
  assert.strictEqual(ev1([loop, SP(300), cov('Flow Input', [[800, 500]]), wave('Supply Temperature', [[0, 95]])], { since: T0 + 790 * MIN }).proofs.noHotAir.when, 'not tested before the update');
  // a CHECK before (sensor zero), PASS now
  const zero = (before, after) => ev1([SP(0), cov('Damper Position', [[0, 0]]), wave('Flow Input', [[0, before], [750, after]])], { since });
  assert.strictEqual(zero(300, 20).proofs.sensorZero.when, 'was CHECK before the update');
  assert.strictEqual(zero(300, 20).proofs.sensorZero.state, S.PASS);
  assert.strictEqual(zero(300, 300).proofs.sensorZero.when, 'also before the update');
  // no sample before the update: nothing
  assert.strictEqual(ev1([cov('Heating Control Loop', [[800, 0]]), cov('Zone Airflow Set Point', [[800, 300]]), cov('Flow Input', [[800, 500]]), ser('Supply Temperature', () => 95, 800, 1000)], { since }).proofs.noHotAir.when, '');
});
t('R4-5 sensor zero text does not guess: look at the sensor zero AND at the damper', () => {
  const bad = ev1([SP(0), ser('Flow Input', () => 345, 0, 300), cov('Damper Position', [[0, 0]])]).proofs.sensorZero;
  assert.strictEqual(bad.state, S.CHECK);
  assert(/^Look at the airflow sensor zero and at the damper: airflow 345 to 345 cfm \(median 345 cfm\) from /.test(bad.value), bad.value);
  assert(/airflow sensor zero and at the damper/.test(Vav.TREND_RULE_TEXT.sensorZero), Vav.TREND_RULE_TEXT.sensorZero);
});
t('R4-6 the sample count is the count of the point that is judged', () => {
  // supply air every 10 minutes; heating loop and airflow change at other times: merged rows must not be counted
  const loop = cov('Heating Control Loop', [[0, 0], [60, 100], [180, 0]]);
  const flow = cov('Flow Input', [[0, 500], [75, 510], [95, 520]]);
  const supply = ser('Supply Temperature', (m) => (m < 60 ? 65 : 66 + (m - 60) / 2), 0, 300, 10);
  const heat = ev1([loop, SP(500), flow, supply]).proofs.heating;
  assert.strictEqual(heat.samples, 6, 'supply samples at minutes 120 to 170 (from 60 minutes after the start of the period): ' + heat.value);
  const quiet = ev1([cov('Heating Control Loop', [[0, 0], [5, 0.5], [7, 0]]), SP(500), cov('Flow Input', [[0, 500], [11, 501], [13, 500]]), ser('Supply Temperature', () => 70, 0, 300, 10)]).proofs.noHotAir;
  assert.strictEqual(quiet.state, S.PASS);
  assert.strictEqual(quiet.samples, 27, 'the period starts at minute 7: supply samples at minutes 40 to 300, not the rows of three points: ' + quiet.samples);
  const damper = ev1([cov('Zone Airflow Set Point', [[0, 0], [60, 600]]), ser('Flow Input', () => 100, 0, 300, 10), cov('Damper Position', [[0, 0], [100, 0], [120, 0]])]).proofs.damper;
  assert.strictEqual(damper.state, S.FAIL);
  assert.strictEqual(damper.samples, 25, 'airflow samples from minute 60 to 300: ' + damper.samples);
  const zero = ev1([SP(0), ser('Flow Input', () => 345, 0, 300, 10), cov('Damper Position', [[0, 0], [111, 0], [113, 0]])]).proofs.sensorZero;
  assert.strictEqual(zero.samples, 31, 'airflow samples of the period: ' + zero.samples);
});

t('R4-7 the three snapshot modes are gone: no mode in a box result, no mode column in the Excel file', () => {
  const { ev } = run(family());
  assert.strictEqual(ev.boxes[0].modes, undefined);
  ['MODE_ORDER', 'MODE_LABEL', 'MODE_RULE_TEXT', 'MODE_STATE'].forEach((name) => assert.strictEqual(Vav[name], undefined, name));
  const x = Vav.exportRows(ev);
  assert(!x.headers.some((h) => /Heating$|Cooling$|Unoccupied|seen in report/.test(h)), x.headers.join(' | '));
  assert.strictEqual(x.headers.length, 3 + 2 * Vav.CHECK_ORDER.length + 1);
  assert.strictEqual(Vav.POINT.modeStatus, undefined);
  assert.strictEqual(Vav.POINT.zoneStatus, undefined);
});
t('R4-8 units: "70\u00B0F" and "100%" without a space, cfm and ppm with one, in the point list texts and the rules', () => {
  const b = run({ 'R1 - VAV-1': { over: { 'Zone Htg PID|BPID': '10.0 %', 'Zone Clg PID|BPID': '5.0 %', 'Zone Temp / Zone Temp|BAI': '71.0 F ' } } }).byTag['VAV-1'];
  assert.strictEqual(b.checks.loops.value, 'Heating loop 10.0%, cooling loop 5.0%');
  assert(/Room 71\.0\u00B0F; allowed 69\u00B0F to 75\u00B0F/.test(b.checks.room.value), b.checks.room.value);
  assert(/Air Flow 300\.0 cfm/.test(b.checks.valve.value));
  const all = Vav.CHECK_ORDER.map((n) => Vav.RULE_TEXT[n]).concat(Vav.TREND_ORDER.map((n) => Vav.TREND_RULE_TEXT[n]), Vav.CHECK_ORDER.map((n) => run(family()).byTag['VAV-1'].checks[n].value)).join(' | ');
  assert(!/\d\s+F\b|\d\s+%|\s%\s/.test(all.replace(/\d+ \/ \d+/g, '')), 'no "70 F" or "100 %": ' + (all.match(/.{20}(\d\s+F\b|\d\s+%).{10}/) || [''])[0]);
});
t('R4-9 the last report of a building can be deleted: the trend results and the update date stay', () => {
  const rep = report(boxRows(LOC_A, 'R1 - VAV-1'));
  const key = Object.keys(rep.boxes)[0];
  let store = Vav.addReport(Vav.emptyStore(), 'Test Building', rep).store;
  store = Vav.setProgramUpdated(store, 'Test Building', T0);
  store = Vav.addTrend(store, 'Test Building', key, passRecord(T0)).store;
  const gone = Vav.removeReport(store, 'Test Building', rep.id);
  assert.deepStrictEqual(Vav.reportsOf(gone, 'Test Building'), []);
  assert.strictEqual(gone.buildings['Test Building'].programUpdatedAt, T0);
  assert(gone.buildings['Test Building'].trends[key]);
  // a building with nothing else saved is removed with its last report
  const bare = Vav.removeReport(Vav.addReport(Vav.emptyStore(), 'Test Building', rep).store, 'Test Building', rep.id);
  assert.strictEqual(bare.buildings['Test Building'], undefined);
  // a report imported again finds the old trend result
  const again = Vav.addReport(gone, 'Test Building', rep).store;
  assert.strictEqual(Vav.evaluate(Vav.reportsOf(again, 'Test Building'), { since: T0, trends: again.buildings['Test Building'].trends }).boxes[0].trend.valid, true);
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
