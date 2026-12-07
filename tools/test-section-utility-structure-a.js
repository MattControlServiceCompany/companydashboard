// tools/test-section-utility-structure-a.js: SECTION TEST S2 part a (backlog 191c5db9).
// Actions: viewProjectFromUtility and udGoToFlagged, confirmMeterAutoCreate, saveBuilding, saveMeter (with setBaselineExcluded and the move), setMeterIncl.
// The test body is tools/section-s2-structure-core.js (split in two files to stay under 150 s in the gate).
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-utility-structure-a.js
'use strict';
require('./section-s2-structure-core.js').run('a');
