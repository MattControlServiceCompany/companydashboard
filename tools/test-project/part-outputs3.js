// tools/test-project/part-outputs3.js: part "outputs3" of tools/verify-test-project.js (cumulative and current period reports, presented figures). The checks are in part-outputs2.js.
'use strict';
const { layer, runFeatures } = require('./part-outputs2.js');

module.exports = { layer, run: (context) => runFeatures(context, 'outputs3') };
