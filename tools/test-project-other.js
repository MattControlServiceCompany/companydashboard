// tools/test-project-other.js: part "other" of tools/verify-test-project.js. Parts "other2" and "sync" are in test-project-other2.js (the gate stops a test after 240 s).
process.env.TP_PART = 'other';
require('./verify-test-project.js');
