// tools/test-section-equipment-matrix-real.js: SECTION TEST S9 real-data part (backlog 191c5db9). READ-ONLY, counts only (no client names printed).
// Restores a real backup (argv[2] or env CH_GATE_DATA) into a fresh headless profile and opens, for every project that has a stored matrix,
// the Equipment Matrix in Audit, Raw, Counts and Summary view as a person would. Checks 1, 2, 3 of the plan:
//   1 LOAD     no console or page error;  2 NUMBERS  the equipment count and per-building counts in the Building filter equal emGetBldgCounts, the Counts
//              view totals equal emRowFeatures + EM_COUNT_COLS over the stored rows, the Raw view point total equals emPointTotal;
//   3 NO-EDIT  no data write and no stored value changes while only opening (only the designed baseline freeze is allowed).
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-equipment-matrix-real.js <backup.json>
'use strict';
const fs = require('fs');
const path = require('path');
const c = require('./section-s9-common.js');
const { lib, sleep } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const REAL = process.argv[2] || process.env.CH_GATE_DATA || '';
const T0 = Date.now();
const { st, check } = c.makeChecker();

function inPage() {
  const pid = window._emActivePid, d = emLoadMatrix(pid), edits = d.edits || {};
  const own = emGetBldgCounts(d);
  const items = (d.rows || []).filter((r) => !emIsPhantomRow(r)).map((r) => emRowFeatures(r, pid, edits));
  return { total: own.total, perBldg: own.perBldg, nFeat: items.length, all: items.filter((f) => EM_COUNT_COLS.all.test(f)).length, pointTotal: emPointTotal(d.rows || []).total };
}
const read = () => ({
  opts: [...document.querySelectorAll('#em-filter-bldg option')].map((o) => o.textContent),
  foot: [...document.querySelectorAll('#em-counts-type tfoot tr td')].map((td) => td.textContent.trim()),
  text: (document.getElementById('em-proj-wrap') ? document.getElementById('em-proj-wrap').innerText : '') + ' ' + ((document.getElementById('em-row-count') || {}).textContent || ''), // the point-type sentence is the hover text of the points fact since 2026-12-30 (hidden holder)
});

async function main(srv) {
  const S = await lib.openApp('s9-real', REPO, srv.base);
  const P = S.page;
  try {
    P.setDefaultTimeout(120000); // a large real backup takes longer than the default 30 s to reload
    await S.restore(JSON.parse(fs.readFileSync(REAL, 'utf8')));
    await c.enter(S);
    P.setDefaultTimeout(60000);
    await S.takeWrites();
    await S.snapshot('before');
    const pids = await P.evaluate(() => DB.get('en_projects', []).filter((p) => { const m = DB.get('en_eqmatrix_' + p.id, null); return m && m.rows && m.rows.length; }).map((p) => p.id));
    const tot = { projects: pids.length, rows: 0, buildings: 0, points: 0 };
    const bad = [];
    for (const pid of pids) {
      await c.gotoMatrix(S, pid);
      await sleep(800);
      const o = await P.evaluate(inPage);
      tot.rows += o.total; tot.buildings += Object.keys(o.perBldg).length; tot.points += o.pointTotal || 0;
      const a = await P.evaluate(read);
      const all = a.opts.find((x) => /^All Buildings/.test(x));
      if (!all || all !== 'All Buildings (' + o.total + ' equipment)') bad.push('filter total: "' + (all || '').replace(/\d+/g, 'N') + '" vs owner ' + o.total);
      Object.keys(o.perBldg).forEach((b) => { const n = typeof o.perBldg[b] === 'object' ? o.perBldg[b].total : o.perBldg[b]; if (!a.opts.some((x) => x.endsWith('(' + n + ')'))) bad.push('a building option lacks its count ' + n); });
      await S.page.click('#em-raw-btn'); await sleep(900);
      const raw = await P.evaluate(read);
      if (o.pointTotal !== null && !raw.text.includes(o.pointTotal.toLocaleString('en-US') + ' Total')) bad.push('raw point total ' + o.pointTotal + ' not shown');
      await S.page.click('#em-counts-btn'); await sleep(900);
      const cn = await P.evaluate(read);
      if (Number(String(cn.foot[1]).replace(/,/g, '')) !== o.all) bad.push('counts total ' + cn.foot[1] + ' vs owner ' + o.all);
      await S.page.click('#em-summary-btn'); await sleep(700);
      await S.page.click('#em-audit-btn'); await sleep(500);
    }
    await sleep(2500);
    const w = await S.takeWrites();
    await S.snapshot('after');
    const d = await S.diffSnapshots('before', 'after', lib.derivedPathRe(await S.derivedMeterFields()));
    console.log('[S9 real] ' + tot.projects + ' projects with a matrix; ' + tot.rows + ' equipment rows; ' + tot.buildings + ' building entries; ' + tot.points + ' points');
    check(tot.projects > 0, 'real data: at least one project has a matrix (' + tot.projects + ')');
    check(bad.length === 0, 'real data: every shown count equals its owner count (' + bad.length + ' differences' + (bad.length ? ': ' + bad.slice(0, 5).join(' | ') : '') + ')');
    const freezeOnly = d.filter((x) => x.paths.every((p) => /\.baseline\.contractFrozen/.test(p)));
    check(w.data.length === 0 || d.length === freezeOnly.length, 'real data: opening the matrix writes no client data (' + w.data.length + ' writes, ' + d.length + ' changed keys, ' + freezeOnly.length + ' of them the designed baseline freeze)');
    check(d.length === freezeOnly.length, 'real data: no stored value changed except the designed baseline freeze (' + (d.length - freezeOnly.length) + ' other keys changed)');
    check(S.loadErrors.length === 0 && S.pageErrors.length === 0, 'real data: no console or page error (' + (S.loadErrors.length + S.pageErrors.length) + ')');
  } finally { await S.close(); }
}

(async () => {
  if (!REAL) { console.log('  NOTE: no real-data backup (argument or CH_GATE_DATA): S9 real part skipped'); return; }
  const srv = await lib.startServer(REPO);
  try {
    await require('./gate-cdn-cache.js').prefetch([path.join(REPO, 'energy-department.html'), path.join(REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    await main(srv);
  } catch (e) { st.failed++; console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e)); } finally { srv.close(); }
  console.log('[S9 real] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
