// tools/test-section-energy-savings-edits.js: SECTION TEST S5, part b (backlog 191c5db9). One edit at a time on the Energy Savings matrix:
// the whole en_projects array is diffed after each real-UI edit (checks 3, 4, 5, 7). The code and the full description are in
// tools/test-section-energy-savings.js; this file only runs its part 'b' so each file stays inside the 240 s gate limit.
// Run: CH_TMP_ROOT=<scratch dir> NODE_PATH=<playwright node_modules> node tools/test-section-energy-savings-edits.js
// APP_ROOT=<tree> runs the test against another copy of the app.
'use strict';
require('./test-section-energy-savings.js').main('b', false);
