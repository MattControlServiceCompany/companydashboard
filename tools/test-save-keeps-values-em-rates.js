/**
 * test-save-keeps-values-em-rates.js (backlog 191c5db9)
 *
 * A save writes ONLY what the user changed (same rule as tools/test-bill-save-keeps-values.js, v415).
 *  A. Equipment Matrix Edit Mode cell edits (app/equipment-matrix.js focusin/focusout + emSetAssetEdit).
 *  B. The dead Baseline Rates save code is gone (checked by name).
 * Real app code in a vm sandbox; synthetic data only.
 *
 * Usage: node tools/test-save-keeps-values-em-rates.js
 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const root = path.join(__dirname, '..');
const bfs = require('./bill-flags-sandbox.js');

let failures = 0;
let passes = 0;
function check(name, ok, detail) {
  if (ok) {
    passes++;
    console.log('PASS ' + name);
  } else {
    failures++;
    console.log('FAIL ' + name + (detail ? ' -- ' + detail : ''));
  }
}
const clone = (o) => JSON.parse(JSON.stringify(o));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ───────── A. Equipment Matrix cell edits ─────────
function emSetup() {
  const handlers = {};
  const sb = {
    console: { log() {}, warn() {}, error() {} },
    window: { _emActivePid: 'p1' },
    document: { addEventListener: (t, fn) => (handlers[t] = (handlers[t] || []).concat(fn)) },
    WeakMap,
    String,
    Object,
    Promise,
    _emNavListenersAttached: false,
  };
  sb.window.window = sb.window;
  vm.createContext(sb);
  const src = ['emSetAssetEdit', 'emHandleCellEdit'].map((n) => bfs.fnSource('app/equipment-matrix.js', n)).join('\n');
  const att = bfs.fnSource('app/equipment-matrix.js', '_emAttachNavDelegatedListeners');
  vm.runInContext(
    `var _emNavListenersAttached = false; var _emCellTextAtFocus = new WeakMap();
     var __data = { rows: [], edits: {} }; var __saves = 0;
     function emLoadMatrix() { return __data; }
     function emSaveMatrix(pid, d) { __saves++; __data = d; return Promise.resolve(); }
     function emSetColFilter() {} function emSetScreenshot() {}
     ${src}\n${att}\n_emAttachNavDelegatedListeners();`,
    sb,
  );
  // test cell: a td (data-em-ek) inside a tr (data-em-rid)
  const cell = (rid, ek, text) => {
    const tr = { hasAttribute: (a) => a === 'data-em-rid', getAttribute: (a) => (a === 'data-em-rid' ? rid : null) };
    const td = {
      textContent: text,
      parentNode: tr,
      getAttribute: (a) => (a === 'data-em-ek' ? ek : null),
      closest: () => td,
    };
    return td;
  };
  const fire = (type, td) => (handlers[type] || []).forEach((fn) => fn({ target: td }));
  return { sb, cell, focusIn: (td) => fire('focusin', td), focusOut: (td) => fire('focusout', td) };
}
{
  const t = emSetup();
  const cells = [
    t.cell('r1', 'tag', 'AHU-1'),
    t.cell('r1', 'vfd', '--'), // empty shown as '--'
    t.cell('r1', 'hasVfd', 'Yes'),
    t.cell('r1', 'hasVfd2', 'No'),
    t.cell('r2', 'subtype', 'SZ-RTU'), // subtype label
    t.cell('r2', 'status', 'offline'),
  ];
  const before = clone(vm.runInContext('__data', t.sb));
  cells.forEach((c) => {
    t.focusIn(c);
    t.focusOut(c);
  });
  const d = vm.runInContext('__data', t.sb);
  check('A1 focus in/out of 6 cells (incl. "--", Yes, No, subtype, offline) leaves data.edits unchanged', same(d, before));
  check('A1 no save call', vm.runInContext('__saves', t.sb) === 0);
  // focusout with no focusin (a stray event) writes nothing
  t.focusOut(t.cell('r1', 'tag', 'XYZ'));
  check('A1 focusout without focusin writes nothing', vm.runInContext('__saves', t.sb) === 0);

  // A2: type a new value
  const c = t.cell('r1', 'tag', 'AHU-1');
  t.focusIn(c);
  c.textContent = '  AHU  1-A  ';
  t.focusOut(c);
  const e = vm.runInContext('__data.edits', t.sb);
  check('A2 exactly one edit stored, trimmed, inner spaces kept', same(e, { 'r1::tag': 'AHU  1-A' }), JSON.stringify(e));
  check('A2 one save', vm.runInContext('__saves', t.sb) === 1);

  // A3: type back the original (the cell shows what the render shows, so the shown text is the baseline)
  const c2 = t.cell('r1', 'tag', 'AHU  1-A');
  t.focusIn(c2);
  c2.textContent = 'AHU  1-A ';
  t.focusOut(c2);
  const c3 = t.cell('r2', 'subtype', 'SZ-RTU');
  t.focusIn(c3);
  c3.textContent = 'SZ-RTU';
  t.focusOut(c3);
  check('A3 typing the same text back writes nothing (still 1 edit, 1 save)', same(Object.keys(vm.runInContext('__data.edits', t.sb)), ['r1::tag']) && vm.runInContext('__saves', t.sb) === 1);
  // a real change of a "--" cell stores the typed value; the token itself is never stored by focus alone
  const c4 = t.cell('r3', 'vfd', '--');
  t.focusIn(c4);
  c4.textContent = '7.5';
  t.focusOut(c4);
  check('A2b "--" cell changed to 7.5 stores 7.5', vm.runInContext('__data.edits["r3::vfd"]', t.sb) === '7.5');
  check('A edit tokens never stored by focus alone', !Object.values(vm.runInContext('__data.edits', t.sb)).some((v) => ['--', 'Yes', 'No', 'offline', 'SZ-RTU'].includes(v)));
}

// ───────── B. The unreachable Baseline Rates save code is removed (no caller, inputs never rendered) ─────────
{
  const src = fs.readFileSync(path.join(root, 'app/energy-savings.js'), 'utf8');
  ['renderProjBaselineRates', 'saveProjBaselineRates', 'svSaveProjBaselineRates', '_svSaveRatesFrom'].forEach((n) =>
    check('B ' + n + ' no longer exists in app/energy-savings.js', src.indexOf(n) === -1),
  );
}
console.log(String.fromCharCode(10) + passes + ' passed, ' + failures + ' failed');
process.exit(failures ? 1 : 0);
