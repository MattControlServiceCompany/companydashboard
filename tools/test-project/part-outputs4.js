// tools/test-project/part-outputs4.js: part "outputs4" of tools/verify-test-project.js (workbooks, HVAC Load, Energy Savings measures, Baseline + Savings Report). The checks are in part-outputs2.js.
'use strict';
const { layer, runFeatures } = require('./part-outputs2.js');

module.exports = { layer, run: (context) => runFeatures(context, 'outputs4') };
