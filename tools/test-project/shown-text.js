// tools/test-project/shown-text.js: no shortened word in the text that the page shows (backlog b7cdd105, 2026-12-24).
//
// The source check (tools/test-no-ui-abbreviations.js) reads the label texts of the source. A label can be built in more ways than a source check
// can read. This check reads the page itself while a part of the Test Project runs: every header, button, label, option, tab, tooltip, message
// and text that the page adds to the document. The rules are the same ones (tools/ui-text-rules.js, read as shown text).
//
// Not judged:
//   - a word inside a name that comes from the data (a unit, a room, a point, a meter, a file): the page says which found words lie inside a
//     string of the store;
//   - the pages of a report (a client file: the source check reads its labels, and a report that a client already has is frozen), also while
//     the report engine measures them in an element that is not shown;
//   - the release notes (history).
'use strict';
const rules = require('../ui-text-rules.js');

const FLUSH_FUNCTION = '__shownTextFlush';

// Runs in the page, before the site code. Sends every distinct text that the page shows to the test, with the kind of place and where it is.
function collectShownText(flushFunction) {
  const sent = new Set();
  let waiting = [];
  const LABEL_SELECTOR = 'th,button,label,option,legend,summary,caption,h1,h2,h3,h4,h5,h6,[role=tab],[role=button],.btn,.tab,.s-item,.card-title,.modal-title';
  const NOT_JUDGED_SELECTOR = '.rpt-page,.rpt-preview-page,.report-pages,#reportOverlay,#reportPreviewContainer,#rnOverlay,#rnHistory';
  const NO_TEXT_TAG = /^(SCRIPT|STYLE|NOSCRIPT)$/;
  const TEXT_ATTRIBUTES = ['title', 'placeholder', 'aria-label', 'alt'];
  const nearestId = (element) => {
    for (let node = element; node && node.nodeType === 1; node = node.parentNode) if (node.id) return node.id;
    return '';
  };
  function keep(kind, text, element) {
    const plain = String(text || '').replace(/\s+/g, ' ').trim();
    if (!plain || plain.length > 500 || !/[A-Za-z]/.test(plain)) return;
    const key = kind + '|' + plain;
    // Not kept: text that the page took away again before it could draw it, and text in an element that is not shown (the report engine measures its pages this way).
    if (sent.has(key) || !element.isConnected || element.closest(NOT_JUDGED_SELECTOR) || getComputedStyle(element).visibility === 'hidden') return;
    sent.add(key);
    waiting.push({ kind, text: plain, id: nearestId(element) });
  }
  function readElement(element) {
    if (NO_TEXT_TAG.test(element.tagName)) return;
    TEXT_ATTRIBUTES.forEach((name) => { const value = element.getAttribute(name); if (value) keep('tooltip', value, element); });
    if (element.matches(LABEL_SELECTOR)) keep('label', element.textContent, element);
    for (let node = element.firstChild; node; node = node.nextSibling) if (node.nodeType === 3) keep('text', node.nodeValue, element);
  }
  function read(node) {
    if (node.nodeType === 3) {
      const parent = node.parentNode;
      if (parent && parent.nodeType === 1 && !NO_TEXT_TAG.test(parent.tagName)) keep('text', node.nodeValue, parent);
      return;
    }
    if (node.nodeType !== 1) return;
    readElement(node);
    node.querySelectorAll('*').forEach(readElement);
  }
  new MutationObserver((records) => {
    records.forEach((record) => {
      if (record.type === 'childList') record.addedNodes.forEach(read);
      else if (record.type === 'characterData') read(record.target);
      else if (record.target.nodeType === 1) readElement(record.target);
    });
  }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: TEXT_ATTRIBUTES });
  const activeText = (selector) => String((document.querySelector(selector) || {}).textContent || '').replace(/\s+/g, ' ').trim();
  window.__shownTextSend = () => {
    if (!waiting.length || typeof window[flushFunction] !== 'function') return null;
    const batch = waiting;
    waiting = [];
    return window[flushFunction]({ where: [activeText('.s-item.active'), activeText('#pdTabBar button.active')].filter(Boolean).join(' > '), items: batch });
  };
  setInterval(window.__shownTextSend, 250);
}

// Runs in the page. For each found word: true when a string of the store holds the word and the shown text holds that string (a name from the data).
function insideDataName(hits) {
  const words = [...new Set(hits.map((hit) => hit.found.toLowerCase()))];
  const stringsOfWord = {};
  words.forEach((word) => { stringsOfWord[word] = new Set(); });
  const visit = (value) => {
    if (typeof value === 'string') {
      if (value.length < 2 || value.length > 300) return;
      const lower = value.toLowerCase();
      words.forEach((word) => { if (lower.includes(word)) stringsOfWord[word].add(value.replace(/\s+/g, ' ').trim()); });
    } else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') Object.keys(value).forEach((key) => { visit(key); visit(value[key]); });
  };
  visit(DB.getAll());
  return hits.map((hit) => [...stringsOfWord[hit.found.toLowerCase()]].some((name) => name && hit.text.includes(name)));
}

/** Starts the collector on the page of the Test Project. Returns { judge }. Call it before the first page load. */
async function watch(page) {
  const shown = new Map(); // kind + text -> { kind, text, id, where }
  await page.exposeFunction(FLUSH_FUNCTION, (batch) => {
    batch.items.forEach((item) => { if (!shown.has(item.kind + '|' + item.text)) shown.set(item.kind + '|' + item.text, { ...item, where: batch.where }); });
  });
  await page.addInitScript(collectShownText, FLUSH_FUNCTION);
  return {
    /** Plants one header with a cut word (the control run: this check must then fail). */
    plantCutWord: () => page.evaluate(() => { const header = document.createElement('th'); header.textContent = 'Compl.'; header.hidden = true; document.body.appendChild(header); }),
    /** { ok, detail, hits }: the shortened words in what the page showed up to now. */
    judge: async () => {
      await page.evaluate(() => window.__shownTextSend && window.__shownTextSend());
      const hits = [];
      shown.forEach((item) => {
        rules.shortenedWordsIn(item.text, { header: item.kind === 'label', shown: true }).forEach((found) => hits.push({ ...item, found: found.found.replace(/\.$/, ''), write: found.write }));
      });
      const fromData = hits.length ? await page.evaluate(insideDataName, hits.map((hit) => ({ found: hit.found, text: hit.text }))) : [];
      const real = hits.filter((hit, position) => !fromData[position]);
      const detail = real.length
        ? real.length + ' shortened word(s): ' + real.slice(0, 6).map((hit) => '"' + hit.found + '" (write ' + hit.write + ') in "' + hit.text.slice(0, 70) + '" at ' + (hit.where || 'the page') + (hit.id ? ' #' + hit.id : '')).join(' ; ')
        : shown.size + ' texts shown, no shortened word (' + (hits.length - real.length) + ' inside names of the data)';
      return { ok: real.length === 0, detail, hits: real };
    },
  };
}

module.exports = { watch, collectShownText, insideDataName };
