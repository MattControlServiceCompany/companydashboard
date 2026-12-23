// tools/test-project-other2.js: parts "other2" and "sync" of tools/verify-test-project.js (the sync part runs last, against a mock server).
process.env.TP_PART = 'other2,sync';
require('./verify-test-project.js');
