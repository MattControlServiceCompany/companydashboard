// tools/test-open-no-mutate-derived.js (backlog 191c5db9): an open never changes the stored copy of client data, and one real edit
// saves only what the user changed. Covers the five defects S0 found (synthetic data only, tools/section-seed.js):
//   1  Equipment Matrix: category / subtype / pointEvidenceFlag are derived on a VIEW; the stored rows keep their own values;
//      a cell edit saves only that cell. 2  BAS alarms: the '(System)' label shows as 'System Wide' (display only).
//   3  getProjSavingsData is a read (attaches nothing); ensureProjSavingsData / addSavingsMeasure attach and the measure is stored.
//   4  renderDistCalTable attaches no empty list; distCalAddRow stores the event.   5  emRenderMatrix attaches no `edits`.
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-open-no-mutate-derived.js
'use strict';
const path = require('path');
const lib = require('./section-test-lib.js');
const seed = require('./section-seed.js');

let passed = 0;
let failed = 0;
const check = (cond, msg) => {
  if (cond) passed++;
  else failed++;
  console.log((cond ? '  PASS: ' : '  FAIL: ') + msg);
};

(async () => {
  const srv = await lib.startServer(path.join(__dirname, '..'));
  const S = await lib.openApp('onm-derived', path.join(__dirname, '..'), srv.base);
  try {
    const backup = seed.buildBackup();
    await S.restore(backup);
    const A = seed.IDS.A;
    const C = seed.IDS.C;
    const mxKey = 'en_eqmatrix_' + A;
    const alKey = 'en_alarms_' + A;
    const stored = () => S.page.evaluate((k) => JSON.parse(JSON.stringify(DB.get(k))), mxKey);
    const before = await stored();
    const doasId = before.rows[3].id;
    check(before.rows[3].category === 'vav' && !('pointEvidenceFlag' in before.rows[3]), '1 setup: the stored DOAS row is typed vav, no flag');

    // 1: open = emLoadMatrix + render; the page sees the derived type, the stored row does not change
    const view = await S.page.evaluate((a) => { const d = emLoadMatrix(a.pid); const r = d.rows.find((x) => x.id === a.id); return { cat: r.category, flag: r.pointEvidenceFlag }; }, { pid: A, id: doasId });
    check(view.cat !== 'vav', '1 the matrix view shows the derived type (' + view.cat + '), not the stored vav');
    const afterOpen = await stored();
    check(lib.jsonDiff(before, afterOpen).length === 0, '1 opening the matrix leaves the stored matrix unchanged (' + lib.jsonDiff(before, afterOpen).length + ' paths)');

    // 1 + 5: one cell edit saves only that cell (and the edits map that holds it)
    await S.page.evaluate((a) => emSetAssetEdit(a.pid, a.id, 'notes', 'one edit'), { pid: A, id: doasId });
    await S.page.waitForTimeout(400);
    const afterEdit = await stored();
    const d1 = lib.jsonDiff(before, afterEdit);
    check(d1.length > 0 && d1.every((p) => /^edits/.test(p)), "1 a cell edit changes only the edits map (" + d1.length + " paths: " + d1.slice(0, 3).join("; ") + ")");
    check(afterEdit.rows[3].category === 'vav' && afterEdit.rows.every((r, i) => JSON.stringify(r) === JSON.stringify(before.rows[i])), '1 after the edit every stored row is as before (the derived type is not stored)');
    const view2 = await S.page.evaluate((a) => { const d = emLoadMatrix(a.pid); return d.rows.find((x) => x.id === a.id).category; }, { pid: A, id: doasId });
    check(view2 === view.cat, '1 after the save the page still shows the derived type (' + view2 + ')');

    // 5: the matrix render attaches no `edits`
    const noEdits = JSON.parse(JSON.stringify(backup));
    delete noEdits[mxKey].edits;
    await S.restore(noEdits);
    await S.page.evaluate((a) => { const d = emLoadMatrix(a); const c = document.createElement('div'); emRenderMatrix(c, d, a); }, A);
    check((await stored()).edits === undefined, '5 rendering the matrix attaches no edits to the stored matrix');

    // 2: alarms
    await S.restore(backup);
    const al = await S.page.evaluate((k) => { const d = baGetData(k.pid); return { view: d.rows[3].building, viewTs: d.rows[3].ts instanceof Date, stored: DB.get(k.key).rows[3].building, storedTs: typeof DB.get(k.key).rows[3].ts }; }, { pid: A, key: alKey });
    check(al.view === 'System Wide' && al.stored === '(System)', '2 the alarm shows System Wide (' + al.view + '); the stored row keeps ' + al.stored);
    check(al.viewTs && al.storedTs === 'string', '2 the view has a Date; the stored row keeps its text date');

    // 3: savings data
    const sv = await S.page.evaluate((c) => {
      const p = () => DB.get('en_projects').find((x) => x.id === c);
      const had = !!p().savingsData;
      const read = getProjSavingsData(c);
      const afterRead = !!p().savingsData;
      return { had, readOk: Array.isArray(read.measures) && read.measures.length === 0, afterRead };
    }, C);
    check(!sv.had && sv.readOk && !sv.afterRead, '3 getProjSavingsData returns an empty value and attaches nothing');
    await S.page.evaluate((c) => { addSavingsMeasure(c); }, C).catch(() => {});
    await S.page.waitForTimeout(400);
    const n = await S.page.evaluate((c) => { const sd = DB.get('en_projects').find((x) => x.id === c).savingsData; return sd ? sd.measures.length : -1; }, C);
    check(n === 1, '3 addSavingsMeasure attaches the savings data and stores the measure (measures: ' + n + ')');

    // 4: district calendar
    await S.restore(backup);
    const dc = await S.page.evaluate((c) => {
      const p = () => DB.get('en_projects').find((x) => x.id === c);
      const had = 'districtCalendar' in p();
      renderDistCalTable(c);
      return { had, after: 'districtCalendar' in p() };
    }, C);
    check(!dc.had && !dc.after, '4 renderDistCalTable attaches no districtCalendar');
    await S.page.evaluate((c) => { try { distCalAddRow(c); } catch (e) { /* the panels need the project page */ } }, C);
    await S.page.waitForTimeout(400);
    const evs = await S.page.evaluate((c) => (DB.get('en_projects').find((x) => x.id === c).districtCalendar || []).length, C);
    check(evs === 1, '4 distCalAddRow stores the event (events: ' + evs + ')');
  } finally {
    await S.close();
    srv.close();
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.log('FAIL: test threw: ' + e.message);
  process.exit(1);
});
