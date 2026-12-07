// tools/test-section-utility-structure-b.js: SECTION TEST S2 part b (backlog 191c5db9).
// Actions: importBuildingList, importBillsMulti, importBillCsvRows (partial re-import, ERASE), deleteAllBills, deleteMeter,
// plus the read-only real-data pass (argv[2] or CH_GATE_DATA): Edit Building and Edit Meter, Save with no edit.
// The test body is tools/section-s2-structure-core.js (split in two files to stay under 150 s in the gate).
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-utility-structure-b.js [backup.json]
'use strict';
require('./section-s2-structure-core.js').run('b');
