// tools/test-project-bas.js: part "bas" of tools/verify-test-project.js (joins the full gate as one test file; under 240 s).
process.env.TP_PART = 'bas';
require('./verify-test-project.js');
