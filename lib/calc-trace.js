// lib/calc-trace.js: the ONE helper that shows how a calculated number is made (backlog b12d1e77, Matt 2026-12-08: "I should be able to see exactly
// where values come from"). It computes NOTHING. A calculation owner returns a trace (its inputs, its steps, the values it used); this file shows it.
//
// A trace is a plain object:
//   { label,                       the title (text)
//     notes:  [text],              short sentences under the title (text)
//     inputs: [calcInput(...)],    optional: the table "Input | Value | Where it comes from"
//     steps:  [calcStep(...)],     optional: the table "Step | Formula | With the real values | Result"
//     lead:   [block],             optional: blocks shown before the inputs
//     blocks: [block] }            optional: more content in order. A block is one of
//       { kind: 'heading', text }
//       { kind: 'table', headers: [html], rows: [[html]], right: [column index] }   (cells are HTML: the caller escapes)
//       { kind: 'note', html, pad }                                                 (one line of HTML text; pad = CSS padding)
//
// calcStep(name, formula, value, unit, numeric, note)   one step: the symbolic formula, the stored result, the same formula with the real values
// calcInput(name, value, unit, source)            one input: source = { text, nav? }; nav = { kind, ... } makes the source a link (see calcTraceOpenSource)
// calcTraceHtml(trace)                            the HTML of a trace
// calcTraceLink(text, key)                        a link that opens the trace registered under key
// calcTraceRegister(key, fn)                      fn() returns the trace; it runs when the link is clicked
// calcTraceOpenSource(nav)                        go to the page that holds an input (navigation only, nothing is written)
// nav kinds: { kind: 'page', projId, tab }  a tab of the project (sPTab id, for example 'matrix', 'utility', 'bas-trends')
//            { kind: 'bills' | 'perf', projId, bldgId, meterId }  the meter in Utility Data on its Bills or Meter Performance tab
//            { kind: 'baseline', projId, bldgId, meterId }  the baseline calculation view of the meter

// A number as text for a step line: 100 or more to a whole number with thousands commas, 10 to 100 one decimal, 1 to 10 two decimals, below 1 four
// decimals (trailing zeros dropped). Display only: no stored value is rounded.
function calcNum(v) {
  if (typeof v !== 'number' || !isFinite(v)) return String(v);
  var a = Math.abs(v);
  var d = a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : 4;
  return v.toLocaleString('en-US', { maximumFractionDigits: d });
}

// A step: { name, formula (the symbolic formula), value (the stored result, never rounded), unit, numeric (the same formula with the real values put in, the
// result last; text only, built with calcNum), note (optional plain sentence the reader needs next to the line, for example a disclosed limit; never part of
// numeric, so numeric stays the formula and ends in its result) }.
function calcStep(name, formula, value, unit, numeric, note) {
  var step = { name: name, formula: formula, value: value, unit: unit || '', numeric: numeric || '' };
  if (note) step.note = note;
  return step;
}

// An input: { name, value, unit, source: { text, nav? } }.
function calcInput(name, value, unit, source) {
  return { name: name, value: value, unit: unit || '', source: source || { text: '' } };
}

var CALC_TRACE_HEAD = 'font-weight:700;font-size:12px;margin:8px 0 2px;color:var(--text)';
var CALC_TRACE_NOTE = 'padding:2px 0 6px;color:var(--text2)';

function _calcTable(headers, rows, rightCols) {
  var th = 'border-right:1px solid var(--border);border-bottom:1px solid var(--border2);background:var(--s1);padding:3px 8px;text-align:left;font-weight:600;white-space:normal';
  var td = 'border-right:1px solid var(--border);border-bottom:1px solid var(--border);padding:3px 8px;white-space:normal;word-break:break-word;vertical-align:top';
  var cell = function (c, i, tag, st) {
    return '<' + tag + ' style="' + st + ';' + (rightCols && rightCols.indexOf(i) > -1 ? 'text-align:right' : '') + '">' + c + '</' + tag + '>';
  };
  return (
    '<div class="ch-tbl-outer" style="border:1px solid var(--border);border-radius:6px;overflow:hidden;margin:4px 0 10px"><table class="dtbl" style="width:100%;table-layout:auto"><thead><tr>' +
    headers.map(function (h, i) { return cell(h, i, 'th', th); }).join('') +
    '</tr></thead><tbody>' +
    rows.map(function (r) { return '<tr>' + r.map(function (c, i) { return cell(c, i, 'td', td); }).join('') + '</tr>'; }).join('') +
    '</tbody></table></div>'
  );
}

// The source cell of an input: text, or a link when the input has a nav target.
function _calcSourceHtml(source) {
  var text = _escHtml(source.text || '');
  if (!source.nav) return text;
  return '<a href="#" data-calc-nav="' + _escHtml(JSON.stringify(source.nav)) + '" title="Open the page that holds this value" style="color:var(--accent);text-decoration:underline dotted">' + text + '</a>';
}

// The blocks of a trace (heading, table, note) as HTML, one piece at a time.
function _calcBlocks(blocks, add) {
  (blocks || []).forEach(function (b) {
    if (b.kind === 'heading') add('<div style="' + CALC_TRACE_HEAD + '">' + _escHtml(b.text) + '</div>');
    else if (b.kind === 'table') add(_calcTable(b.headers, b.rows, b.right));
    else if (b.kind === 'note') add('<div style="padding:' + (b.pad || '2px 0 6px') + ';color:var(--text2)">' + b.html + '</div>');
  });
}

function calcTraceHtml(trace) {
  var h = '<div style="' + CALC_TRACE_HEAD + '">' + _escHtml(trace.label) + '</div>';
  (trace.notes || []).forEach(function (n) {
    h += '<div style="' + CALC_TRACE_NOTE + '">' + _escHtml(n) + '</div>';
  });
  _calcBlocks(trace.lead, function (x) { h += x; });
  if (trace.inputs) {
    h += '<div style="' + CALC_TRACE_HEAD + '">Inputs</div>';
    h += trace.inputs.length
      ? _calcTable(
          ['Input', 'Value', 'Where it comes from'],
          trace.inputs.map(function (i) { return [_escHtml(i.name), _escHtml(calcNum(i.value)) + (i.unit ? ' ' + _escHtml(i.unit) : ''), _calcSourceHtml(i.source)]; }),
        )
      : '<div style="color:var(--text2);padding:2px 0 6px">This item has no inputs.</div>';
  }
  if (trace.steps) {
    h += '<div style="' + CALC_TRACE_HEAD + '">Steps</div>';
    h += trace.steps.length
      ? _calcTable(
          ['Step', 'Formula', 'With the real values', 'Result'],
          trace.steps.map(function (st) { return [_escHtml(st.name), _escHtml(st.formula), _escHtml(st.numeric || '') + (st.note ? '<div style="color:var(--text2);margin-top:2px">' + _escHtml(st.note) + '</div>' : ''), _escHtml(calcNum(st.value)) + (st.unit ? ' ' + _escHtml(st.unit) : '')]; }),
          [3],
        )
      : '<div style="color:var(--text2);padding:2px 0 6px">This item has no steps.</div>';
  }
  _calcBlocks(trace.blocks, function (x) { h += x; });
  return h;
}

// ── Links and the dialog ──
var _calcTraceRegistry = {};
function calcTraceRegister(key, fn) {
  _calcTraceRegistry[key] = fn;
}
function calcTraceLink(text, key) {
  return '<a href="#" data-calc-trace="' + _escHtml(key) + '" title="Click to see how this is calculated" style="color:inherit;text-decoration:underline dotted">' + text + '</a>';
}
function calcTraceClose() {
  var el = document.getElementById('calc-trace-modal');
  if (el) el.remove();
}
function calcTraceOpen(key) {
  var fn = _calcTraceRegistry[key];
  if (!fn) return;
  var trace = fn();
  calcTraceClose();
  var wrap = document.createElement('div');
  wrap.id = 'calc-trace-modal';
  wrap.className = 'modal-bg open';
  wrap.style.zIndex = '2000';
  wrap.innerHTML =
    '<div class="modal" style="width:960px;overflow:hidden" role="dialog" aria-label="How this is calculated">' +
    '<div class="modal-hdr"><span class="modal-title">How this is calculated</span><button type="button" class="modal-x" data-calc-close="1" title="Close" aria-label="Close">&#x2715;</button></div>' +
    '<div class="modal-body" style="font-size:12px">' + calcTraceHtml(trace) + '</div></div>';
  document.body.appendChild(wrap);
}
// Navigation only: nothing is written.
function calcTraceOpenSource(nav) {
  if (!nav) return;
  if (nav.kind === 'page') {
    if (String(window._activeProjId) !== String(nav.projId) && typeof openDetail === 'function') openDetail(nav.projId);
    sPTab(nav.tab);
  } else if (nav.kind === 'bills' || nav.kind === 'perf') {
    dashOpenMeterSource(nav.projId, nav.bldgId, nav.meterId, nav.kind === 'perf' ? 'perf' : 'bills');
  } else if (nav.kind === 'baseline') {
    baselineCalcOpen(nav.projId, nav.bldgId, nav.meterId);
  }
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  // Capture phase: a click on a trace link does not reach the row handler under it.
  document.addEventListener('click', function (ev) {
    var t = ev.target && ev.target.closest ? ev.target : null;
    if (!t) return;
    var close = t.closest('[data-calc-close]');
    if (close || (t.id === 'calc-trace-modal')) {
      calcTraceClose();
      return;
    }
    var nav = t.closest('[data-calc-nav]');
    if (nav) {
      ev.preventDefault();
      calcTraceClose();
      calcTraceOpenSource(JSON.parse(nav.getAttribute('data-calc-nav')));
      return;
    }
    var link = t.closest('[data-calc-trace]');
    if (link) {
      ev.preventDefault();
      ev.stopPropagation();
      calcTraceOpen(link.getAttribute('data-calc-trace'));
    }
  }, true);
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') calcTraceClose();
  });
}
