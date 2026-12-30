// tools/section-s9-common.js: shared code of the S9 section tests (tools/test-section-equipment-matrix-a.js, -b.js, -real.js, backlog 191c5db9,
// plan _context/research/2026-12-06-site-section-test-map.md 12.2 row S9: Project tab Equipment Matrix > Equipment Matrix grid).
// Not a test (the gate runs only tools/test-*.js). It holds: the SYNTHETIC WebCTRL point-list CSV builder (made-up names only; every
// expected value is known from how the file is built, not read back from the page), page navigation by clicks, the import-by-UI
// helper, readers of what the matrix shows, and the one-action dump diff. It computes no count of its own that a page owner computes:
// the counts owners (emGetBldgCounts, emIsPhantomRow, emRowFeatures + EM_COUNT_COLS, emLoadMatrix) are called in the page.
'use strict';
const s10 = require('./section-s10-common.js');
const { lib, seed, sleep, clone, bare, pick, makeChecker, enter, openProject, actDump, keysOf, short } = s10;

const PID = seed.IDS.A; // project with the imported matrix
const PID_B = seed.IDS.B; // projected-savings project: no matrix; the target of Copy From Project
const PID_C = seed.IDS.C; // empty project
const MX = (pid) => 'en_eqmatrix_' + pid;
const COLS = (pid) => 'en_eqmatrix_cols_' + pid;
const EDITS = (pid) => 'en_eqmatrix_edits_' + pid;
const CMAPS = (pid) => 'en_eqmatrix_cmaps_' + pid;
const ZOOM_KEY = 'en_em_zoom'; // a per-user UI pref (docs: ch_/en_em_ prefs); allowed to change on a zoom click

// ---------------------------------------------------------------------------------------------------------------------------
// The made-up WebCTRL export. 30 units in two buildings. Every point name is made up. Expected content is known from this table.
// ---------------------------------------------------------------------------------------------------------------------------
const HEADER = 'Location,Control Program,Name,Value,Type,COV Increment,I/O Type,Sensor/Actuator Type,Min/Max,Locked,Path';
const BLDG_HALL = 'Synth Hall';
const BLDG_ANNEX = 'Synth Annex';
// [building, unit, [[point name, value], ...]]
function unitTable() {
  const u = [];
  const ahu = (b, n, vfd) => u.push([b, 'AHU-' + n, [['Supply Air Temp', '55 F'], ['Supply Fan Status', 'On']].concat(vfd ? [['Supply Fan VFD Speed', '60 %']] : [['Supply Fan Amperage', '22.0 A']]).concat([['Zone CO2', '640'], ['Wibble Wobble 3', '12'], ['K7 Q9 Reading', '7']])]);
  ahu(BLDG_HALL, 1, true);
  ahu(BLDG_HALL, 2, false);
  ahu(BLDG_ANNEX, 3, true);
  for (let i = 1; i <= 12; i++) u.push([BLDG_HALL, 'VAV-' + i, [['Zone Temp', '71 F'], ['Air Flow', '295']].concat(i <= 7 ? [['Zone CO2', '600']] : [])]);
  for (let i = 13; i <= 24; i++) u.push([BLDG_ANNEX, 'VAV-' + i, [['Zone Temp', '72 F'], ['Air Flow', '310']].concat(i % 2 ? [['Zone CO2', '610']] : [['Wibble Wobble 3', '3']])]);
  u.push([BLDG_HALL, 'EF-1', [['Exhaust Fan Status', 'On'], ['Exhaust Fan Amperage', '9.0 A']]]);
  u.push([BLDG_ANNEX, 'EF-2', [['Exhaust Fan Status', 'On']]]);
  u.push([BLDG_ANNEX, 'BLR-1', [['Boiler Status', 'On'], ['Hot Water Supply Temp', '150 F']]]);
  return u;
}
const UNITS = unitTable(); // 30 units
const EXTRA_UNITS = [[BLDG_HALL, 'VAV-25', [['Zone Temp', '70 F'], ['Air Flow', '280']]], [BLDG_ANNEX, 'VAV-26', [['Zone Temp', '73 F'], ['Air Flow', '300']]]];
const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';
function csvFor(units) {
  const lines = [HEADER];
  units.forEach(([b, eq, pts]) => pts.forEach(([name, val]) => lines.push([q('/Synth District/' + b + '/Roof'), q(eq), q(name), q(val), 'BAI', '', '', '', '', '', q('/Synth District/' + b + '/Roof#' + eq.toLowerCase().replace(/\W/g, '') + '/' + name.toLowerCase().replace(/\W/g, ''))].join(','))));
  return lines.join('\r\n') + '\r\n';
}
const pointCount = (units) => units.reduce((n, u) => n + u[2].length, 0);

// ---------------------------------------------------------------------------------------------------------------------------
// Navigation by clicks (like a user). Project tab Equipment Matrix, pill "Equipment Matrix" (data-sub="matrix").
// ---------------------------------------------------------------------------------------------------------------------------
async function gotoMatrix(S, pid) {
  await openProject(S, pid);
  await S.page.click('.pdt[data-tab="eq-matrix"]');
  await S.page.click('.ptpill[data-sub="matrix"]');
  await S.page.waitForSelector('#em-proj-wrap button', { state: 'attached', timeout: 15000 });
  await sleep(700);
}
// A hang fails fast (2026-12-30): every test that loads this file stops itself after the limit (default 480 s; CH_TEST_LIMIT_MS changes it).
setTimeout(() => { console.log('  FAIL: time limit of the test'); process.exit(1); }, Number(process.env.CH_TEST_LIMIT_MS) || 480000).unref();
// The tools of the toolbar that stand in the four menus (Import, Manage, Export, Reports; 2026-12-30): a click opens the menu, then the item.
const MENU_OF = { 'Import CSVs': 'Import', 'Re-Import CSVs': 'Import', 'Copy From Project': 'Import', 'Schedules: import on Calendar': 'Import', 'WebCTRL backup': 'Import', 'Add Row': 'Manage', 'Add Column': 'Manage', 'Manage Mappings': 'Manage', 'Create Buildings': 'Manage', 'Clear All Data': 'Manage', 'Export CSV': 'Export', 'Export Setpoints & Schedules': 'Export', 'Audit Report': 'Reports', 'Service Proposal': 'Reports', 'Energy Services Agreement': 'Reports' };
async function menuPick(page, menu, label) {
  await page.click('#em' + menu + 'Btn');
  await page.locator('#em' + menu + 'Menu [role=menuitem]').filter({ hasText: new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }).first().click();
}
const btn = (S, text) => MENU_OF[text]
  ? { click: async () => ((await S.page.locator('#em' + MENU_OF[text] + 'Btn').count()) ? menuPick(S.page, MENU_OF[text], text) : S.page.locator('#em-proj-wrap button').filter({ hasText: text }).filter({ visible: true }).first().click()) }
  : S.page.locator('#em-proj-wrap button').filter({ hasText: text }).filter({ visible: true }).first();
// Import one or more CSV texts through the real Import CSVs panel (file chooser input), wait for the summary, press Done.
async function importFiles(S, files, mode) {
  await btn(S, mode === 'reimport' ? 'Re-Import CSVs' : 'Import CSVs').click();
  await S.page.waitForSelector('#em-file-input', { state: 'attached' });
  await S.page.setInputFiles('#em-file-input', files.map((f) => ({ name: f.name, mimeType: 'text/csv', buffer: Buffer.from(f.text) })));
  await S.page.waitForFunction(() => { const e = document.getElementById('em-import-success-wrap'); return e && e.style.display !== 'none'; }, null, { timeout: 20000 });
  const msg = await S.page.evaluate(() => document.getElementById('em-import-success-msg').textContent);
  await S.page.locator('#em-import-success-wrap button').click();
  await sleep(400);
  return msg;
}
// Same, but the file arrives as a drop on the drop zone (no OS drag exists in headless; a real DragEvent with a DataTransfer is dispatched).
async function dropFiles(S, files) {
  await btn(S, 'Import CSVs').click();
  await S.page.waitForSelector('#em-drop-zone', { state: 'attached' });
  await S.page.evaluate((fs) => {
    const dt = new DataTransfer();
    fs.forEach((f) => dt.items.add(new File([f.text], f.name, { type: 'text/csv' })));
    document.getElementById('em-drop-zone').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, files);
  await S.page.waitForFunction(() => { const e = document.getElementById('em-import-success-wrap'); return e && e.style.display !== 'none'; }, null, { timeout: 20000 });
  const msg = await S.page.evaluate(() => document.getElementById('em-import-success-msg').textContent);
  await S.page.locator('#em-import-success-wrap button').click();
  await sleep(400);
  return msg;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Readers (run in the page). The owners are called in the page; nothing is recounted here.
// ---------------------------------------------------------------------------------------------------------------------------
function ownerFacts() {
  const pid = window._emActivePid;
  const data = emLoadMatrix(pid);
  const rows = data.rows || [];
  const c = emGetBldgCounts(data);
  return {
    pid, nRows: rows.length, nPhantom: rows.filter((r) => emIsPhantomRow(r)).length,
    total: c.total, perBldg: c.perBldg, buildings: (data.buildings || []).slice(), viewMode: _emViewMode,
    names: rows.map((r) => r.id),
  };
}
function shownFacts() {
  const tb = document.querySelectorAll('#em-table-wrap tbody tr');
  const dataRows = [...tb].filter((tr) => tr.querySelector('td') && !tr.querySelector('td[colspan]'));
  const sel = document.getElementById('em-filter-bldg');
  return {
    rowsShown: dataRows.length,
    rowCountText: (document.getElementById('em-row-count') || {}).textContent || '',
    bldgOptions: sel ? [...sel.options].map((o) => o.textContent) : [],
    heads: [...document.querySelectorAll('#em-table-wrap thead th')].map((t) => t.innerText.replace(/\s+/g, ' ').trim()),
  };
}


// ---------------------------------------------------------------------------------------------------------------------------
// Dialogs (the matrix asks with confirm, prompt and alert), downloads and the xlsx reader
// ---------------------------------------------------------------------------------------------------------------------------
// answer: 'accept' | 'dismiss' | a string (the answer of a prompt). Every dialog is recorded in S.dialogs {type, message}.
function installDialogs(S) {
  S.dialogs = [];
  S.dlgAnswer = 'accept';
  S.page.on('dialog', (d) => {
    S.dialogs.push({ type: d.type(), message: d.message() });
    if (S.dlgAnswer === 'dismiss') return d.dismiss();
    return d.type() === 'prompt' && typeof S.dlgAnswer === 'string' && S.dlgAnswer !== 'accept' ? d.accept(S.dlgAnswer) : d.accept();
  });
}
const fs = require('fs');
const path = require('path');
const { mkTmpDir, rmTmp } = require('./tmp-root.js');
async function download(S, clickFn) {
  const dir = mkTmpDir('s9-dl-');
  try {
    const [dl] = await Promise.all([S.page.waitForEvent('download', { timeout: 30000 }), clickFn()]);
    const f = path.join(dir, 'x.dl');
    await dl.saveAs(f);
    return { name: dl.suggestedFilename(), buf: fs.readFileSync(f) };
  } finally { rmTmp(dir); }
}
// Minimal xlsx reader (XML only, no Excel): sheet name -> { 'A1': value }. Shared strings, inline strings and numbers.
async function readXlsx(buf) {
  const JSZip = require('jszip');
  const zip = await JSZip.loadAsync(buf);
  const un = (t) => t.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  const wbx = await zip.files['xl/workbook.xml'].async('string');
  const rels = await zip.files['xl/_rels/workbook.xml.rels'].async('string');
  const sstF = zip.files['xl/sharedStrings.xml'];
  const sst = sstF ? (await sstF.async('string')).split(/<si>|<si /).slice(1).map(un) : [];
  const sheets = {};
  for (const m of wbx.matchAll(/<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)) {
    const t = new RegExp('<Relationship [^>]*Id="' + m[2] + '"[^>]*>').exec(rels)[0];
    const target = /Target="([^"]+)"/.exec(t)[1].replace(/^\/?(xl\/)?/, '');
    const xml = await zip.files['xl/' + target].async('string');
    const cells = {};
    for (const c of xml.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>(.*?)<\/c>)/g)) {
      const v = /<v>(.*?)<\/v>/.exec(c[3] || '');
      const is = /<is>(.*?)<\/is>/.exec(c[3] || '');
      if (is) cells[c[1]] = un(is[1]);
      else if (v) cells[c[1]] = /t="s"/.test(c[2]) ? sst[+v[1]] : /t="(str|e)"/.test(c[2]) ? un(v[1]) : Number(v[1]);
    }
    sheets[un(m[1])] = cells;
  }
  return sheets;
}
// the toast text (any element whose text starts with the words)
const toastText = (S, re) => S.page.evaluate((src) => { const r = new RegExp(src); const el = [...document.querySelectorAll('body *')].filter((e) => e.children.length === 0 && r.test(e.textContent || '')); return el.length ? el[el.length - 1].textContent.trim() : ''; }, re.source);

// Dump-diff of one action. Returns the actDump record plus the matrix key's changed paths.
const matrixKeys = (r, pid) => r.changed.filter((c) => bare(c.key) === MX(pid));
const onlyKeys = (r, list) => JSON.stringify(keysOf(r)) === JSON.stringify(list.slice().sort());
const rowsOf = (dump, pid) => ((pick(dump, MX(pid)) || {}).rows || []);
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------------------------------------------------------------------------------------------------------------------------
// The shared file store of the site as a list in the test program: store = { files: new Map(), puts: [], failAfter: Infinity }. Every page of one test
// gets the same list. The stand-ins take the place of the upload and the download of app/core.js; a key that is there already is not written again
// (the server never changes a key). signedIn(S, false) = the gate of a user who is not signed in.
// ---------------------------------------------------------------------------------------------------------------------------
async function installFileStore(S, store) {
  await S.page.exposeFunction('__storePut', (key, base64) => {
    if (store.files.size >= store.failAfter) return { status: 'network-error' };
    store.puts.push(key);
    if (!store.files.has(key)) store.files.set(key, base64);
    return { status: 'ok' };
  });
  await S.page.exposeFunction('__storeGet', (key) => store.files.get(key) || null);
  await S.page.evaluate(() => {
    window.__signedIn = true;
    window.pictureStoreAvailable = () => window.__signedIn;
    window._pdfUploadCommit = (key, base64) => window.__storePut(key, base64);
    window._pdfDownload = (key) => window.__storeGet(key);
  });
}
const signedIn = (S, on) => S.page.evaluate((value) => { window.__signedIn = value; }, on);

module.exports = { menuPick, MENU_OF, installFileStore, signedIn, installDialogs, download, readXlsx, toastText, s10, lib, seed, sleep, clone, bare, pick, makeChecker, enter, openProject, actDump, keysOf, short, PID, PID_B, PID_C, MX, COLS, EDITS, CMAPS, ZOOM_KEY, HEADER, BLDG_HALL, BLDG_ANNEX, UNITS, EXTRA_UNITS, csvFor, pointCount, gotoMatrix, btn, importFiles, dropFiles, ownerFacts, shownFacts, matrixKeys, onlyKeys, rowsOf, sameJson };
