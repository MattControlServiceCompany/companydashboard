// SECTION TEST S12 part real: the read-only pass on a real backup (Set Points, Facility Audit, Audit Estimate numbers; counts only). The shared code is in
// tools/test-section-audit-setpoints-b.js (backlog 191c5db9). Needs a backup file: argument 1 or env CH_GATE_DATA; without one it says so and passes.
'use strict';
process.env.CH_S12_PART = 'real';
require('./test-section-audit-setpoints-b.js');
