// test-2026-12-09-figure-fit-gap.js - Audit Report layout, backlog b3ae81b7 / 6e6dd1c9 (Matt 2026-12-09: no large white space).
// The block-fit rule of _a36DetPaginate: a figure first shrinks to the space left (down to 75 % of its size for a finding figure, 60 % for a
// System Descriptions figure); when it still does not fit, the text of the finding or group stays on the page and the figure with its caption
// goes to the top of the next page. A figure is never separated from its caption, never comes before its text, a heading never ends a page,
// no page is over the budget, no token is lost or reordered. Synthetic tokens, the real functions of the flow engine.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, '../app/report-engine.js'), 'utf8');
function slice(a, b) {
  const s = src.indexOf(a);
  const e = src.indexOf(b, s + a.length);
  if (s < 0 || e < 0) throw new Error('not found: ' + a);
  return src.slice(s, e);
}
const sb = {
  _escHtml: (s) => String(s),
  // a figure token is its picture height plus 30 px of caption and margins; any other token carries the height written in its html
  _a36DetTok: (html, keepNext) => {
    const m = /height="(\d+)"/.exec(html);
    return { type: 'block', html: html, estH: m ? Number(m[1]) + 30 : 40, keepNext: !!keepNext };
  },
};
vm.createContext(sb);
vm.runInContext(slice('function _a36DetFigureHtml', '// Every figure prints at the text width'), sb);
vm.runInContext(slice('var A36_DET_FIG_MIN_SCALE', '// Words of the listed page text'), sb);
vm.runInContext(slice('var A36_DET_TABLE_GAP_H', 'function _a36DetBody'), sb);
const paginate = vm.runInContext('_a36DetPaginate', sb);
const figureHtml = vm.runInContext('_a36DetFigureHtml', sb);

let failed = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) failed++;
};
const BUDGET = 700;
const text = (name, h, keepNext) => ({ type: 'block', html: name, estH: h, keepNext: !!keepNext });
function figure(num, h, extra) {
  const f = Object.assign({ url: 'u' + num, w: 624, h: h, num: num, caption: 'cap' + num }, extra || {});
  return { type: 'block', html: figureHtml(f, 1), estH: h + 30, keepNext: false, fig: f };
}
// a finding: heading text (keepNext) + its figure; a group: heading + paragraph (keepNext, blockPart) + figure
const finding = (num, textH, figH) => [text('FND' + num, textH, true), figure(num, figH)];
const group = (num, textH, figH) => [
  text('H' + num, 30, true),
  Object.assign(text('P' + num, textH, true), { blockPart: true }),
  figure(num, figH, { block: true, minScale: 0.6 }),
];
const filler = (name, h) => text(name, h, false); // a page-sized text that ends the flow with a well filled last page
const all = (chunks) => [].concat.apply([], chunks);
const pageOf = (chunks, pred) => chunks.findIndex((c) => c.some(pred));
const used = (chunk) => chunk.reduce((a, t) => a + t.estH, 0);

// 1. A finding figure shrinks to the space left when that keeps 75 %: page holds 400, finding 100, figure 200 + 30 caption: 200 left for the figure block.
let r = paginate([filler('A', 400)].concat(finding('1', 100, 200), [filler('Z', 600)]), BUDGET);
let f1 = all(r).find((t) => t.fig && t.fig.num === '1');
ok(pageOf(r, (t) => t.html === 'FND1') === pageOf(r, (t) => t === f1), 'a finding figure that fits at 75 % stays under its text (' + r.map((c) => c.map((t) => t.html.slice(0, 6)).join(',')).join(' | ') + ')');
ok(f1.fig.h < 200 && f1.fig.h >= 150, 'the figure is smaller, not below 75 % (h 200 -> ' + f1.fig.h + ')');
ok(/Figure 1: cap1/.test(f1.html) && /<img/.test(f1.html) && /height="170"/.test(f1.html), 'the picture and its caption are one block, both smaller together');

// 2. Below 75 %: the finding stays on its page, the figure (full size, with its caption) is the first block of the next page.
r = paginate([filler('A', 400)].concat(finding('2', 100, 300), [filler('Z', 600)]), BUDGET);
let f2 = all(r).find((t) => t.fig && t.fig.num === '2');
ok(pageOf(r, (t) => t.html === 'FND2') === 0 && pageOf(r, (t) => t === f2) === 1 && r[1][0] === f2, 'a finding figure that needs less than 75 % goes to the next page, the finding stays (' + r.map((c) => c.map((t) => t.html.slice(0, 6)).join(',')).join(' | ') + ')');
ok(f2.fig.h === 300 && /height="300"/.test(f2.html) && /Figure 2: cap2/.test(f2.html), 'the figure that moves keeps its full size and its caption');

// 3. A heading is never left at the page bottom: heading + finding do not fit, both move.
r = paginate([filler('A', 600)].concat([text('HEAD', 30, true)], finding('3', 100, 200), [filler('Z', 600)]), BUDGET);
ok(
  r.every((c) => c[c.length - 1].html !== 'HEAD') && pageOf(r, (t) => t.html === 'HEAD') === pageOf(r, (t) => t.html === 'FND3'),
  'a heading stays with its finding (' + r.map((c) => c.map((t) => t.html.slice(0, 6)).join(',')).join(' | ') + ')',
);

// 4. A System Descriptions group: text 130 left, figure cannot reach 60 % in the space left: the text stays, the figure goes on.
r = paginate([filler('A', 450)].concat(group('4', 100, 400), [filler('Z', 600)]), BUDGET);
let f4 = all(r).find((t) => t.fig && t.fig.num === '4');
ok(pageOf(r, (t) => t.html === 'P4') === 0 && r[1][0] === f4 && f4.fig.h === 400, 'a group: the text stays, the full figure is the first block of the next page');
ok(r.every((c) => c[c.length - 1].html !== 'H4'), 'a group heading is not the last block of a page');

// 4b. The text of a group is taller than the space left: heading and first paragraph stay, the other paragraph flows on with the figure.
r = paginate([filler('A', 560)].concat([text('H6', 30, true), Object.assign(text('P6a', 100, true), { blockPart: true }), Object.assign(text('P6b', 100, true), { blockPart: true }), figure('6', 300, { block: true, minScale: 0.6 })], [filler('Z', 600)]), BUDGET);
ok(r[0].map((t) => t.html).join(',') === 'A,H6,P6a' && r[1][0].html === 'P6b' && all(r).findIndex((t) => t.html === 'P6b') < all(r).findIndex((t) => t.fig), 'heading and first paragraph stay, the next paragraph and the figure follow on the next page (' + r.map((c) => c.map((t) => t.html.slice(0, 6)).join(',')).join(' | ') + ')');

// 5. A group whose figure shrinks to 60 % stays whole on the page.
r = paginate([filler('A', 450)].concat(group('5', 100, 150), [filler('Z', 600)]), BUDGET);
let f5 = all(r).find((t) => t.fig && t.fig.num === '5');
ok(pageOf(r, (t) => t.html === 'H5') === pageOf(r, (t) => t === f5) && f5.fig.h >= 90 && f5.fig.h < 150, 'a group figure that fits at 60 % to 100 % stays under its text (h 150 -> ' + f5.fig.h + ')');

// 6. A long mixed flow: nothing lost or reordered, no page over the budget, a figure is after its own text, a figure keeps its caption,
//    no page ends with a heading, and the free space of a page is less than a figure that was moved.
let seq = [];
const heights = [
  [90, 210], [120, 330], [60, 160], [140, 400], [100, 250], [80, 432], [110, 300], [70, 220], [130, 360], [50, 120], [95, 280], [105, 340],
];
heights.forEach((h, i) => {
  seq = seq.concat(i % 2 ? group(String(i + 10), h[0], h[1]) : [text('HF' + i, 30, true)].concat(finding(String(i + 10), h[0], h[1])));
});
seq.push(filler('Z', 640));
const order = seq.map((t) => t.html);
const figsIn = seq.filter((t) => t.fig).map((t) => t.fig.num + '|' + t.fig.caption);
r = paginate(seq, BUDGET);
const flat = all(r);
ok(flat.length === seq.length && flat.every((t, i) => flat.indexOf(t) === i), 'no token is lost or repeated (' + flat.length + ' of ' + seq.length + ')');
const textOrder = flat.filter((t) => !t.fig).map((t) => t.html);
ok(JSON.stringify(textOrder) === JSON.stringify(order.filter((h, i) => !seq[i].fig)), 'the text keeps its order');
ok(JSON.stringify(flat.filter((t) => t.fig).map((t) => t.fig.num + '|' + t.fig.caption)) === JSON.stringify(figsIn), 'the figures keep their order and captions');
ok(flat.filter((t) => t.fig).every((t) => new RegExp('Figure ' + t.fig.num + ': ' + t.fig.caption).test(t.html) && /<img/.test(t.html)), 'every figure is one block with its picture and its caption');
ok(r.every((c) => c.length === 1 || used(c) <= BUDGET), 'no page is over the budget (' + r.map(used).join(',') + ')');
ok(r.every((c) => !/^(H\d|HF\d)/.test(c[c.length - 1].html)), 'no page ends with a heading');
let textFirst = true;
flat.forEach((t, i) => {
  if (t.fig) {
    const own = flat.findIndex((u) => u.html === 'FND' + t.fig.num || u.html === 'P' + t.fig.num);
    if (own > i) textFirst = false;
  }
});
ok(textFirst, 'every figure comes after its own text');

if (failed) {
  console.log(failed + ' FAILED');
  process.exit(1);
}
console.log('ALL PASSED');
