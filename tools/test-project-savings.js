// tools/test-project-savings.js: part "savings" of tools/verify-test-project.js (joins the full gate as one test file; under 240 s).
process.env.TP_PART = 'savings';
require('./verify-test-project.js');
