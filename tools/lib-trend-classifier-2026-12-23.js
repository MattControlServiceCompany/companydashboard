// tools/lib-trend-classifier-2026-12-23.js - loads the REAL point classifier of the site for node tests (no copy): emClassifyPoint
// (app/equipment-matrix.js) and btGraphKind (app/bas-trends.js) are cut out of the app files by their markers and run in a vm.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function cut(text, startMarker, endMarker) {
  const from = text.indexOf(startMarker);
  if (from < 0) throw new Error('marker not found: ' + startMarker);
  const to = endMarker ? text.indexOf(endMarker, from) : text.length;
  if (to < 0) throw new Error('marker not found: ' + endMarker);
  return text.slice(from, to);
}

function loadClassifier(root) {
  const appRoot = root || path.join(__dirname, '..');
  const matrixText = fs.readFileSync(path.join(appRoot, 'app', 'equipment-matrix.js'), 'utf8');
  const trendText = fs.readFileSync(path.join(appRoot, 'app', 'bas-trends.js'), 'utf8');
  const code = [
    cut(matrixText, 'var EM_REPEAT_SUFFIX_RE', 'function emRepeatedPointStoredName'),
    cut(matrixText, '// The name without the BACnet object type', '// A pressure point is the loop differential'),
    cut(matrixText, 'var EM_MEASURE_RULES', '// What an audit key needs, in parts'),
    cut(trendText, 'var BT_PANE_LABELS', '// The fixed order of the panes'),
    cut(trendText, 'var BT_ANALOG_MEASURES', '/**' + '\n'.repeat(0) + ''),
    cut(trendText, 'function btGraphKind', '/** A unit with a zone temperature reading'),
    'this.emClassifyPoint = emClassifyPoint; this.btGraphKind = btGraphKind;',
  ].join('\n');
  const sandbox = {};
  vm.runInNewContext(code, sandbox);
  return { emClassifyPoint: sandbox.emClassifyPoint, btGraphKind: sandbox.btGraphKind };
}

module.exports = { loadClassifier };
