// SECTION TEST S8 part d: the real-data pass of the Solar and BAS calculators and one ECM calculator (read-only, throwaway headless profile, counts only).
// Same code as tools/test-section-calculators-b.js, run with the group 'real' (backlog 191c5db9). Argument or CH_GATE_DATA = the backup file; with none it checks nothing.
'use strict';
process.env.CH_S8B_GROUP = 'real';
require('./test-section-calculators-b.js');
