// tools/test-trend-hours-2026-12-22.js - what is left of the Trend Graphs hour test after the page was removed: the zip store writes the area path of a unit and keeps it (backlog 313fcb3d, build 3b).
// The ranges, the update line and the tree notes of the old page are not here any more: the Equipment Check page has its own tests (tools/test-equipment-check-graph-page.js).
// Real headless Chromium, the real site files. SYNTHETIC data. No file is committed or written.
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-trend-hours-2026-12-22.js
'use strict';
const path = require('path');
const c = require('./section-s10-common.js');
const { lib, seed, sleep, PID } = c;
const REPO = process.env.APP_ROOT || path.join(__dirname, '..');
const T0 = Date.now();
const { st, check } = c.makeChecker();
const SHOT_DIR = process.env.TH_SHOT_DIR || '';

const START = Date.UTC(2026, 10, 20, 12, 0);
const STEP = 60 * 60000;
const UPDATE = START + 200 * STEP; // inside the last week of the data

async function main(srv) {
  const S = await lib.openApp('trend-hours', REPO, srv.base);
  const page = S.page;
  try {
    page.setDefaultTimeout(15000);
    await S.restore(seed.buildBackup());
    await c.enter(S);
    const cdp = await S.ctx.newCDPSession(page);
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Chicago' });
    await page.setViewportSize({ width: 1920, height: 1080 });

    // ---- D: the zip store writes the path, a store with no path keeps it ----
    console.log('[store]');
    const stored = await page.evaluate(async (pid) => {
      const series = [{ name: 'Zone Temp', header: 'Zone Temp', t: [1000, 2000, 3000], y: [70, 71, 72], bad: 0 }];
      const done = (spec) => new Promise((res, rej) => btImportTrendZipUnits([spec], pid, { onComplete: res, onError: rej }));
      await done({ series, bldgId: 'b3', bldgName: 'Third Hall', tag: 'BOX-9', unitPath: 'Synth Site / Third Hall / Wing C / BOX-9' });
      const first = btGetData(pid).buildings.b3.equipment['BOX-9'].graph.path;
      await done({ series, bldgId: 'b3', bldgName: 'Third Hall', tag: 'BOX-9' });
      const second = btGetData(pid).buildings.b3.equipment['BOX-9'].graph.path;
      return { first, second };
    }, PID);
    check(stored.first === 'Synth Site / Third Hall / Wing C / BOX-9' && stored.second === stored.first, 'btImportTrendZipUnits saves the path with the graph meta; a store with no path keeps it: "' + stored.first + '"');

    check(S.pageErrors.length === 0 && S.errors.length === 0, 'no console or page error (' + S.pageErrors.concat(S.errors).slice(0, 3).join(' | ') + ')');
  } finally {
    await S.close();
  }
}

(async () => {
  const srv = await lib.startServer(REPO);
  try {
    await main(srv);
  } catch (e) {
    st.failed++;
    console.log('  FAIL: test crashed: ' + (e && e.stack ? e.stack : e));
  } finally {
    srv.close();
  }
  console.log('[trend hours] ' + st.passed + ' passed, ' + st.failed + ' failed, ' + Math.round((Date.now() - T0) / 1000) + ' s');
  process.exit(st.failed ? 1 : 0);
})();
