// tools/test-section-pdf-bills-real.js: SECTION TEST S4, real-data part (backlog 191c5db9). Read-only, counts only, no names, throwaway headless profile.
// It runs the realRun of tools/test-section-pdf-bills-d.js: node tools/test-section-pdf-bills-real.js <backup.json>   or env CH_GATE_DATA.
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-pdf-bills-real.js [backup.json]
'use strict';
process.env.S4_PART = 'real';
require('./test-section-pdf-bills-d.js');
