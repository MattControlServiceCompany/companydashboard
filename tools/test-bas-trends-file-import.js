// tools/test-bas-trends-file-import.js - the BAS Trends import works from the file alone (backlog 7687ce58).
// Run: node tools/test-bas-trends-file-import.js
// The real app/bas-trends.js, lib/csv-parser.js and app/equipment-matrix.js run in a vm. SYNTHETIC data only
// (Building A, AHU-1 ...). The zip tests need JSZip: require('jszip') or the vendor copy in the backlog tool folder;
// they are reported as SKIP when neither exists.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');

let pass = 0;
let fail = 0;
let skip = 0;
const queue = [];
function t(name, fn) {
  queue.push({ name, fn });
}

function makeSandbox() {
  const store = {};
  const sb = { console, Date, Math, JSON, Object, parseFloat, parseInt, isNaN, String, Array, Number, RegExp, Map, Set, Promise, setTimeout };
  sb.window = sb;
  sb.document = {
    addEventListener() {},
    getElementById() {
      return null;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    createElement() {
      return { style: {}, appendChild() {}, classList: { add() {} } };
    },
    body: { appendChild() {} },
  };
  sb.localStorage = { getItem() { return null; }, setItem() {} };
  sb.sget = (k, d) => (store[k] === undefined ? d : JSON.parse(JSON.stringify(store[k])));
  sb.sset = (k, v) => {
    store[k] = JSON.parse(JSON.stringify(v));
  };
  sb.__store = store;
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'lib', 'csv-parser.js'), 'utf8'), sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'app', 'equipment-matrix.js'), 'utf8'), sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'app', 'bas-trends.js'), 'utf8'), sb);
  return sb;
}
const sb = makeSandbox();

// ---- synthetic files, both real shapes ----
const PATH_A = 'Acme Campus / Building A / First Floor / AHU-1';
function singlePoint(unitPath, point, values) {
  const lines = ['\uFEFF"' + unitPath + ' / ' + point + '"', '"Date","Excel Time","Value","Notes"'];
  values.forEach((v, i) => {
    const m = String(5 * i).padStart(2, '0');
    const hh = String(7 + Math.floor((5 * i) / 60)).padStart(2, '0');
    const mm = String((5 * i) % 60).padStart(2, '0');
    lines.push('"12/13/2025 ' + hh + ':' + mm + ':00 CST","46004.3","' + v + '"');
  });
  return lines.join('\r\n') + '\r\n';
}
const POINTS = {
  'Supply Air Temperature': [60, 61, 62, 63],
  'Supply Air Temperature Set Point': [65, 65, 65, 65],
  'Supply Static Pressure Set Point': [1, 1, 1, 1],
  'Supply Static Pressure': [0.9, 1, 1.1, 1],
  'Zone Cooling Requests': [0, 1, 2, 0],
  'Outside Air Damper': [20, 21, 22, 23],
};
const SINGLES = Object.keys(POINTS).map((k) => singlePoint(PATH_A, k, POINTS[k]));
const COMBINED_HEADER = Object.keys(POINTS);
const COMBINED =
  '\uFEFF"Date","Excel Time",' + COMBINED_HEADER.map((h) => '"' + h + '"').join(',') + '\n' +
  '"12/13/2025 07:00:00 CST","46004.29","60.0","65.0","1.0","0.9","0.0","20.0"\n' +
  '"12/13/2025 07:05:00 CST","46004.30","61.0","65.0","1.0","1.0","1.0","21.0"\n';

t('time stamp "12/13/2025 07:15:00 CST" reads as local 7:15 am', () => {
  const d = sb.btParseTimestamp('12/13/2025 07:15:00 CST');
  assert.strictEqual(d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate() + ' ' + d.getHours() + ':' + d.getMinutes(), '2025-12-13 7:15');
  const pm = sb.btParseTimestamp('1/2/2026 1:30 PM');
  assert.strictEqual(pm.getHours(), 13);
  assert.strictEqual(sb.btParseTimestamp('12/1/2026 12:05 AM').getHours(), 0);
});

t('one-point file (path on line 1): format, point name, rows, Excel Time and empty Notes columns', () => {
  const p = sb.btParseCSV(SINGLES[0]);
  assert.strictEqual(p.format, 'webctrl_path');
  assert.strictEqual(p.meta.pointName, 'Supply Air Temperature');
  assert.strictEqual(p.rows.length, 4);
  assert.strictEqual(p.columns[2].detected, 'sat');
  assert.strictEqual(p.columns[1].detected, 'timestamp'); // Excel Time
  assert.strictEqual(p.columns[3].empty, true); // Notes has no number
  assert.strictEqual(p.rows[3].values[2], 63);
});

t('combined file (header only): every column is named, Set Point is not mistaken for the point itself', () => {
  const p = sb.btParseCSV(COMBINED);
  assert.strictEqual(p.format, 'generic');
  assert.strictEqual(p.rows.length, 2);
  const by = {};
  p.columns.forEach((c) => (by[c.raw] = c.detected));
  assert.strictEqual(by['Supply Air Temperature'], 'sat');
  assert.strictEqual(by['Supply Air Temperature Set Point'], 'satsp');
  assert.strictEqual(by['Supply Static Pressure'], 'staticp');
  assert.strictEqual(by['Supply Static Pressure Set Point'], 'staticpsp');
  assert.strictEqual(by['Zone Cooling Requests'], 'zonecoolreq');
  assert.strictEqual(by['Outside Air Damper'], 'oadamper');
  p.columns.forEach((c) => assert.ok(c.detected, 'unnamed column ' + c.raw));
});

t('vocabulary: set point and setpoint are one word; the other request points and old names still match', () => {
  const d = (h) => sb.btDetectPointType(h);
  assert.strictEqual(d('Mixed Air Temperature Set Point'), 'mat'); // no mat setpoint type: stays the mixed air point
  assert.strictEqual(d('Zone Heating Requests'), 'zoneheatreq');
  assert.strictEqual(d('Zone Supply Air Requests'), 'zonesareq');
  assert.strictEqual(d('Supply Air Temp Setpoint'), 'satsp');
  assert.strictEqual(d('SAT'), 'sat');
  assert.strictEqual(d('Zone 101 Temp'), 'zonetemp');
  assert.strictEqual(d('Economizer Set Point'), 'econsp');
});

t('merge of one-point files: one wide file, one column per point, blanks where a point has no value', () => {
  const extra = singlePoint(PATH_A, 'Return Air Temperature', [70, 71]).replace(/\r\n/g, '\n');
  const merged = sb.btMergeTrendFiles(SINGLES.concat([extra]));
  assert.strictEqual(merged.pointCount, 7);
  assert.strictEqual(merged.unitPath, PATH_A);
  const p = sb.btParseCSV(merged.text);
  assert.strictEqual(p.format, 'webctrl_path');
  assert.strictEqual(p.meta.pointName, undefined); // many points
  assert.strictEqual(p.rows.length, 4);
  assert.strictEqual(p.columns.length, 8); // Date + 7 points
  const by = {};
  p.columns.forEach((c) => (by[c.raw] = c));
  assert.strictEqual(by['Return Air Temperature'].detected, 'rat');
  assert.strictEqual(p.rows[1].values[by['Return Air Temperature'].index], 71);
  assert.strictEqual(p.rows[3].values[by['Return Air Temperature'].index], undefined);
  assert.strictEqual(p.rows[2].values[by['Supply Air Temperature'].index], 62);
  p.columns.forEach((c) => assert.ok(c.detected, 'unnamed column ' + c.raw));
});

t('merge keeps the unit with the most points and names the others', () => {
  const other = singlePoint('Acme Campus / Building A / First Floor / AHU-2', 'Supply Air Temperature', [50, 51]);
  const merged = sb.btMergeTrendFiles(SINGLES.concat([other]));
  assert.strictEqual(merged.unitPath, PATH_A);
  assert.deepStrictEqual(Array.from(merged.otherUnits), ['Acme Campus / Building A / First Floor / AHU-2']);
  assert.strictEqual(sb.btMergeTrendFiles(['not a trend file']), null);
});

const BLDGS = [
  { id: 'b1', name: 'Building A' },
  { id: 'b2', name: 'Building B' },
];

t('identity, no Equipment Matrix: building from a path part, equipment from the unit part', () => {
  const p = sb.btParseCSV(SINGLES[0]);
  const id = sb.btDeriveTrendIdentity(p, 'x.csv', { buildings: BLDGS, matrixRows: [] });
  assert.strictEqual(id.buildingId, 'b1');
  assert.strictEqual(id.buildingSource, 'path');
  assert.strictEqual(id.equipName, 'AHU-1');
  assert.strictEqual(id.equipSource, 'path');
});

t('identity, no Equipment Matrix and no project building match: the path part after the site is the new building', () => {
  const single = singlePoint('Acme Campus / Annex North / Second Floor / Air Handling Unit 7B', 'Supply Air Temperature', [1]);
  const id = sb.btDeriveTrendIdentity(sb.btParseCSV(single), 'x.csv', { buildings: BLDGS, matrixRows: [] });
  assert.strictEqual(id.buildingId, null);
  assert.strictEqual(id.buildingName, 'Annex North');
  assert.strictEqual(id.equipName, 'Air Handling Unit 7B'); // the Equipment Matrix classifier calls this part equipment
});

t('identity, with Equipment Matrix: the matrix row name and building win', () => {
  const single = singlePoint('Acme Campus / Building B / Roof / Air Handling Unit 7B', 'Supply Air Temperature', [1]);
  const rows = [
    { building: 'Building B', equipName: 'AHU-7B' },
    { building: 'Building B', equipName: 'AHU-7' },
    { building: 'Building A', equipName: 'AHU-1' },
  ];
  const id = sb.btDeriveTrendIdentity(sb.btParseCSV(single), 'x.csv', { buildings: BLDGS, matrixRows: rows });
  assert.strictEqual(id.equipName, 'AHU-7B');
  assert.strictEqual(id.equipSource, 'matrix');
  assert.strictEqual(id.buildingId, 'b2');
  assert.strictEqual(id.buildingSource, 'matrix');
});

t('identity, with Equipment Matrix: AHU-1 is not matched to AHU-10 (whole words only)', () => {
  const single = singlePoint('Acme Campus / Building A / Roof / AHU-10', 'Supply Air Temperature', [1]);
  const rows = [{ building: 'Building A', equipName: 'AHU-1' }];
  const id = sb.btDeriveTrendIdentity(sb.btParseCSV(single), 'x.csv', { buildings: BLDGS, matrixRows: rows });
  assert.strictEqual(id.equipSource, 'path');
  assert.strictEqual(id.equipName, 'AHU-10');
});

t('identity, matrix name inside a longer path part (control program name) still matches', () => {
  const single = singlePoint('Acme Campus / Building A / Roof / Supply Duct - AHU-3', 'Supply Air Temperature', [1]);
  const rows = [{ building: 'Building A', equipName: 'AHU-3' }];
  const id = sb.btDeriveTrendIdentity(sb.btParseCSV(single), 'x.csv', { buildings: BLDGS, matrixRows: rows });
  assert.strictEqual(id.equipSource, 'matrix');
  assert.strictEqual(id.equipName, 'AHU-3');
});

t('identity, combined file with no path: columns prefix, then file name, then a fixed name; only building is chosen', () => {
  const one = [{ id: 'only', name: 'Main' }];
  const prefixed = sb.btParseCSV('Date,AHU-2 SAT,AHU-2 RAT\n12/13/2025 07:00:00 CST,60,70\n');
  let id = sb.btDeriveTrendIdentity(prefixed, 'f.csv', { buildings: one, matrixRows: [] });
  assert.strictEqual(id.equipName, 'AHU-2');
  assert.strictEqual(id.equipSource, 'columns');
  assert.strictEqual(id.buildingId, 'only');
  id = sb.btDeriveTrendIdentity(sb.btParseCSV(COMBINED), 'Air Handling Unit 7B - SummaryCSV.zip', { buildings: BLDGS, matrixRows: [] });
  assert.strictEqual(id.equipName, 'Air Handling Unit 7B');
  assert.strictEqual(id.equipSource, 'file');
  assert.strictEqual(id.buildingId, null);
  assert.strictEqual(id.buildingSource, '');
  id = sb.btDeriveTrendIdentity(sb.btParseCSV(COMBINED), 'combined_12_4_2026 15_41_22.747 CST.csv', { buildings: BLDGS, matrixRows: [] });
  assert.strictEqual(id.equipName, 'TREND');
  assert.strictEqual(id.equipSource, 'default');
});

t('identity: the old "Site:" header file still gives its building', () => {
  const txt = 'Site: Building A\nExported: 2026-01-01\nPeriod: 2026-01-01 to 2026-01-02\nInterval: 15 min\n\nDate/Time,AHU-1 SAT\n2026-01-01 00:00:00,60\n';
  const p = sb.btParseCSV(txt);
  assert.strictEqual(p.format, 'webctrl_multi');
  const id = sb.btDeriveTrendIdentity(p, 'f.csv', { buildings: BLDGS, matrixRows: [] });
  assert.strictEqual(id.buildingId, 'b1');
  assert.strictEqual(id.buildingSource, 'site');
  assert.strictEqual(id.equipName, 'AHU-1');
});

t('import end to end from the file alone (merged one-point files): days stored under the derived building and unit', (done) => {
  const merged = sb.btMergeTrendFiles(SINGLES);
  const p = sb.btParseCSV(merged.text);
  const id = sb.btDeriveTrendIdentity(p, 'x', { buildings: BLDGS, matrixRows: [] });
  return new Promise((resolve, reject) => {
    sb.btImportCSV(merged.text, 'P1', id.buildingId, 'Building A', id.equipName.toUpperCase().replace(/\s+/g, '-'), null, null, {
      onError: (m) => reject(new Error(m)),
      onComplete: (r) => {
        try {
          assert.strictEqual(r.imported, 1);
          assert.strictEqual(r.rows, 4);
          const eq = sb.sget('en_bas_P1', {}).buildings.b1.equipment['AHU-1'];
          ['sat', 'satsp', 'staticp', 'staticpsp', 'zonecoolreq', 'oadamper'].forEach((k) => assert.ok(eq.points.indexOf(k) !== -1, 'missing ' + k));
          resolve();
        } catch (e) {
          reject(e);
        }
      },
    });
  });
});

t('import end to end from a one-point file', () => {
  return new Promise((resolve, reject) => {
    sb.btImportCSV(SINGLES[0], 'P2', 'b1', 'Building A', 'AHU-1', null, null, {
      onError: (m) => reject(new Error(m)),
      onComplete: (r) => {
        try {
          assert.strictEqual(r.rows, 4);
          assert.strictEqual(r.format, 'webctrl_path');
          resolve();
        } catch (e) {
          reject(e);
        }
      },
    });
  });
});

// ---- zip ----
let JSZip = null;
try {
  JSZip = require('jszip');
} catch (e) {
  const vendor = require('path').join(process.env.CH_CONTEXT_DIR || require('path').join(require('os').homedir(), 'AI', '_context'), 'backlog', 'vendor', 'jszip.min.js'); // the context dir, as the gate finds it
  if (fs.existsSync(vendor)) {
    const m = { exports: {} };
    vm.runInNewContext(fs.readFileSync(vendor, 'utf8'), { module: m, exports: m.exports, setTimeout, Promise, Uint8Array, ArrayBuffer, console });
    JSZip = m.exports;
  }
}
async function zipBuffer(files) {
  const z = new JSZip();
  Object.keys(files).forEach((n) => z.file(n, files[n]));
  return z.generateAsync({ type: 'nodebuffer' });
}
function zipTest(name, fn) {
  t(name, async () => {
    if (!JSZip) {
      skip++;
      console.log('SKIP ' + name + ' (no JSZip)');
      return 'skip';
    }
    sb.window.JSZip = JSZip;
    sb.JSZip = JSZip;
    return fn();
  });
}
zipTest('zip of one-point files plus combined/: merged from the one-point files, path kept', async () => {
  const files = { 'combined/combined_12_4_2026.csv': COMBINED, '12_13_2025 07_14_01.477 CST': '' };
  Object.keys(POINTS).forEach((k, i) => (files[k + '.csv'] = SINGLES[i]));
  const buf = await zipBuffer(files);
  sb.chLoadLib = undefined;
  const r = await sb.btReadTrendZip(buf);
  assert.strictEqual(r.pointCount, 6);
  assert.strictEqual(r.unitPath, PATH_A);
  const p = sb.btParseCSV(r.text);
  assert.strictEqual(p.rows.length, 4);
  p.columns.forEach((c) => assert.ok(c.detected, 'unnamed column ' + c.raw));
});
zipTest('zip with only a combined file uses it', async () => {
  const r = await sb.btReadTrendZip(await zipBuffer({ 'combined/combined_x.csv': COMBINED }));
  assert.strictEqual(r.pointCount, 0);
  assert.strictEqual(sb.btParseCSV(r.text).rows.length, 2);
});
zipTest('zip with no CSV is refused in plain words', async () => {
  let msg = '';
  try {
    await sb.btReadTrendZip(await zipBuffer({ 'readme.txt': 'x' }));
  } catch (e) {
    msg = e.message;
  }
  assert.strictEqual(msg, 'The zip file holds no CSV file.');
});

(async () => {
  for (const { name, fn } of queue) {
    try {
      const r = await fn();
      if (r === 'skip') continue;
      pass++;
      console.log('PASS ' + name);
    } catch (e) {
      fail++;
      console.log('FAIL ' + name + ' -> ' + (e && e.message));
    }
  }
  console.log('\ntest-bas-trends-file-import: ' + pass + ' passed, ' + fail + ' failed, ' + skip + ' skipped');
  process.exit(fail ? 1 : 0);
})();
