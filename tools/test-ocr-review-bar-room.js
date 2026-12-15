// tools/test-ocr-review-bar-room.js - the OCR review bar is always on screen AND no value scrolls behind it.
// Rule (a): the bar is a normal row (not sticky/fixed/absolute), the foot of the rail of bills.
// Rule (b) since the 2026-12-14 redesign (item ea4a2b7f): the bar is in the rail column, beside the values, never over them, and
// no box inside the page scrolls (no inner scroll region: the page scrolls).
// Static check, no browser. Run: node tools/test-ocr-review-bar-room.js
// SYNTHETIC: reads only the page source.
'use strict';
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'energy-department.html'), 'utf8');
let pass = 0;
const fails = [];
const ok = (c, l) => (c ? pass++ : fails.push(l));
const rule = (selRe) => [...src.matchAll(/(^|\n)\s*([^{}\n]*)\{([^}]*)\}/g)].filter((m) => selRe.test(m[2])).map((m) => m[3]).join('\n');

// Bar CSS: a normal row.
const barCss = rule(/\.pdf-review-bar\s*$/);
ok(barCss.length > 0, 'a .pdf-review-bar CSS rule exists');
ok(!/position\s*:\s*(sticky|fixed|absolute)/.test(barCss), 'bar is not sticky, fixed or absolute (it would sit over the values)');
ok(!/\bbottom\s*:/.test(barCss), 'bar has no bottom offset');
ok(!/\.pdf-review-bar::(after|before)/.test(src), 'bar has no pseudo strip outside its own box');

// No inner scroll region: the values are plain page flow, and the PDF page itself is not clipped.
const scCss = rule(/^\s*#pdfValuesScroll\s*$/);
ok(!/overflow(-y)?\s*:\s*(auto|scroll)/.test(scCss), '#pdfValuesScroll does not scroll (no inner scroll box)');
ok(!/max-height/.test(scCss), '#pdfValuesScroll has no height limit');
ok(!/overflow\s*:\s*hidden/.test(rule(/#view-pdf\.view\.active\s*$/)), 'the PDF page is not clipped: the page scrolls');
ok(!/overflow-y\s*:\s*auto/.test(rule(/^\s*#pdfFrozen\s*$/)), 'the file row does not scroll');
ok(/grid-template-columns\s*:\s*250px/.test(rule(/^\s*\.pdf-work\s*$/)), 'the rail is its own column beside the values');

// HTML structure: column, file row, work grid with the rail (review bar in its foot) then the main column (values grid).
const lc = src.indexOf('id="pdfLeftCol"');
const wk = src.indexOf('id="pdfWork"');
const rl = src.indexOf('id="pdfRail"');
const bi = src.indexOf('id="pdfReviewBar"');
const mn = src.indexOf('id="pdfMain"');
const sc = src.indexOf('id="pdfValuesScroll"');
const gi = src.indexOf('id="extractedFieldsGrid"');
ok(lc > 0 && wk > lc && rl > wk && bi > rl && mn > bi && sc > mn && gi > sc, 'order is column, work grid, rail with the review bar, main column, values, values grid');
const railToMain = src.slice(rl, mn);
ok((railToMain.match(/<\/nav>/g) || []).length === 1 && railToMain.indexOf('</nav>') > railToMain.indexOf('id="pdfReviewBar"'), 'the review bar is inside the rail');
const frozenBlockAt = src.indexOf('id="pdfFrozen"');
ok(frozenBlockAt > lc && frozenBlockAt < wk && src.indexOf('id="pdfTopBar"') > frozenBlockAt && src.indexOf('id="pdfTopBar"') < wk, 'the file row is above the work grid');
ok(/#pdfTopBar\s*\{[^}]*position\s*:\s*relative/.test(src), 'the file row is in the page flow (it only holds the More menu)');

if (fails.length) {
  console.log(pass + ' passed, ' + fails.length + ' failed');
  fails.forEach((f) => console.log('  - ' + f));
  process.exit(1);
}
console.log('test-ocr-review-bar-room: ' + pass + ' passed, 0 failed');
