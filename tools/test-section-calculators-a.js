// SECTION TEST S8 part a: HVAC Load Estimate (four methods, Save, building select, Excel / Word / PDF export) + the real-data pass of the HVAC tab.
// The shared code is tools/section-s8-calculators-core.js (backlog 191c5db9). Part b (Solar, BAS, ECM templates) is tools/test-section-calculators-b.js.
'use strict';
const C = require('./section-s8-calculators-core.js');

(async () => {
  const srv = await C.lib.startServer(C.REPO);
  try {
    await require('./gate-cdn-cache.js').prefetch([require('path').join(C.REPO, 'energy-department.html'), require('path').join(C.REPO, 'lib', 'lazy-libs.js')]).catch(() => {});
    const S = await C.newApp('s8a-synth', srv);
    try { await C.hvacRun(S); } finally { await S.close(); }
    if (C.REAL && !C.SYNTH_ONLY) await C.hvacReal(srv);
  } catch (e) {
    C.check(false, 'test crashed: ' + (e && e.stack ? e.stack : e));
  } finally {
    srv.close();
  }
  const n = C.counts();
  console.log('[S8a] ' + n.passed + ' passed, ' + n.failed + ' failed, ' + Math.round((Date.now() - C.T0) / 1000) + ' s');
  process.exit(n.failed ? 1 : 0);
})();
