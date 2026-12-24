// tools/report-layout-check.js - the layout check of a finished report, for the tests that open one in a browser.
// layoutProblems(selector) runs INSIDE the page (page.evaluate(layoutProblems, '#reportPages')): it returns one text line for each defect that a reader sees:
//   a table that goes past the right or left margin of its page; text that is cut off by its box; two texts printed on top of each other.
'use strict';
function layoutProblems(selector) {
  const problems = [];
  const short = (text) => text.replace(/\s+/g, ' ').trim().slice(0, 50);
  document.querySelectorAll(selector + ' .rpt-page').forEach((pageElement, index) => {
    const add = (text) => problems.push('page ' + (index + 1) + ': ' + text);
    const body = pageElement.querySelector('.rpt-body');
    if (body) {
      const box = body.getBoundingClientRect();
      const style = getComputedStyle(body);
      const left = box.left + parseFloat(style.paddingLeft);
      const right = box.right - parseFloat(style.paddingRight);
      body.querySelectorAll('table').forEach((table) => {
        const r = table.getBoundingClientRect();
        if (r.right > right + 2 || r.left < left - 2) add('table "' + short(table.innerText) + '" is ' + Math.round(Math.max(r.right - right, left - r.left)) + ' px past the margin');
      });
    }
    const lines = [];
    const walker = document.createTreeWalker(pageElement, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = short(node.textContent);
      const parent = node.parentElement;
      if (!text || !parent || /^(style|script|title)$/i.test(parent.tagName) || getComputedStyle(parent).visibility === 'hidden') continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
      if (!rects.length) continue;
      for (let up = parent; up && up !== pageElement; up = up.parentElement) {
        if (!/hidden|clip/.test(getComputedStyle(up).overflow) || up.tagName.toLowerCase() === 'svg') continue;
        const box = up.getBoundingClientRect();
        if (rects.some((r) => r.right > box.right + 1.5 || r.left < box.left - 1.5 || r.top + r.height / 2 > box.bottom)) add('text "' + text + '" is cut off');
        break;
      }
      rects.forEach((r) => lines.push({ text, parent, left: r.left, right: r.right, top: r.top, bottom: r.bottom }));
    }
    lines.sort((a, b) => a.top - b.top);
    for (let i = 0; i < lines.length; i++) {
      for (let j = i + 1; j < lines.length && lines[j].top < lines[i].bottom; j++) {
        const a = lines[i], b = lines[j];
        const wide = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const high = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (wide > 1.5 && high > 0.5 * Math.min(a.bottom - a.top, b.bottom - b.top)) add('text "' + a.text + '" is on top of "' + b.text + '"');
      }
    }
  });
  return [...new Set(problems)];
}
module.exports = { layoutProblems };
