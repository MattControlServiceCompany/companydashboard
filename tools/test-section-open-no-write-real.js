// SECTION TEST S0 part real: open every page with the real backup (CH_GATE_DATA or argv[2]), read-only. The shared code is tools/section-open-no-write-core.js (backlog 191c5db9).
'use strict';
process.env.CH_S0_PART = 'real';
require('./section-open-no-write-core.js');
