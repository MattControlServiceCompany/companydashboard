// tools/test-project-pdf.js: part "pdf" of tools/verify-test-project.js (joins the full gate as one test file; under 240 s).
process.env.TP_PART = 'pdf';
require('./verify-test-project.js');
