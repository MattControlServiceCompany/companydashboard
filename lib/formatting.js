// lib/formatting.js — Shared formatting functions (canonical source)

// _fmtUSD(v, missing) — the ONE US-dollar formatter (WP-20, 2026-09-28). Whole dollars, en-US
// thousands separators, keeps the minus sign: -1234.5 -> "-$1,235" (the absolute value is
// rounded first, so a negative half rounds away from zero exactly like a positive one).
// A value that rounds to zero prints "$0", never "-$0". Missing or non-numeric input
// (null, undefined, "", NaN) returns `missing` (default null) so a caller can choose a
// client-safe fallback: report tables pass '$0'; client price pages test for null and print
// their own text. Cents formats (agreement invoices, rate tables) are separate on purpose.
function _fmtUSD(v, missing) {
  if (missing === undefined) missing = null;
  if (v === null || v === undefined || v === '' || isNaN(v)) return missing;
  var n = Math.round(Math.abs(Number(v)));
  return (Number(v) < 0 && n > 0 ? '-$' : '$') + n.toLocaleString('en-US');
}

// allocateTargetByBaselineCost(total, costs) - the ONE rule that shares a savings target among buildings: each building's share is
// proportional to its baseline cost, in whole dollars that add to the target (_rptApportion). A zero or missing target gives 0 each.
// Used by the quarterly report Building Performance table (_rptBuildingTarget) and the Dashboard Status column.
function allocateTargetByBaselineCost(total, costs) {
  var sum =
    costs.reduce(function (s, c) {
      return s + (c || 0);
    }, 0) || 1;
  if (!(total > 0)) return costs.map(function () { return 0; });
  return _rptApportion(
    costs.map(function (c) {
      return total * ((c || 0) / sum);
    }),
    total,
  );
}

// _rptApportion(values, total, dp) - numbers with dp decimals (default 0, whole numbers) that add to total rounded to dp:
// each value is rounded down, then the units still owed go to the largest fractions (ties: first). The ONE rounding rule
// for rows that must add to a total; nothing is adjusted by hand.
function _rptApportion(values, total, dp) {
  var sc = Math.pow(10, dp || 0);
  var want = Math.round((total || 0) * sc);
  var scaled = values.map(function (v) {
    return Math.round((v || 0) * sc * 1e6) / 1e6;
  });
  var fl = scaled.map(function (v) {
    return Math.floor(v);
  });
  var left =
    want -
    fl.reduce(function (s, v) {
      return s + v;
    }, 0);
  var order = scaled
    .map(function (v, i) {
      return { i: i, f: v - fl[i] };
    })
    .sort(function (a, c) {
      return c.f - a.f || a.i - c.i;
    });
  for (var k = 0; k < Math.abs(left) && order.length; k++) fl[order[left > 0 ? k % order.length : order.length - 1 - (k % order.length)].i] += left > 0 ? 1 : -1;
  return fl.map(function (v) {
    return v / sc;
  });
}

// _rptShownRows(values, dp) - the numbers printed for the rows of ONE column that has a total row (Matt, 2026-11-09, v256):
// the rows are apportioned to the rounded exact sum (_rptApportion), so the printed rows add to the printed total and the
// total keeps its true value. Every table of the quarterly report prints a rounded unit or cost column through this one
// function (building monthly use, meter tables, Appendix B, baseline cost by building and by fuel).
function _rptShownRows(values, dp) {
  return _rptApportion(
    values,
    values.reduce(function (s, v) {
      return s + (v || 0);
    }, 0),
    dp,
  );
}


// _escHtml(s) - the ONE HTML escape. Encodes & < > " ' (so the result is safe in element text and in
// double- or single-quoted attribute values). null/undefined become ''. Every page and report calls this.
// Do not write another escaper: tools/test-single-html-escape.js fails when a private copy appears.
function _escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

// parseBillNumber(v) - the ONE parser for numbers printed on a bill or stored as bill text.
// Returns a finite number, or null when the value is missing or cannot be read.
// null means "missing". It is never 0. Callers must treat null as missing.
//   Accepts: 4271.5  "4,271.50"  "$ 1,000"  "(12.00)"  "12.00-"  "12.00CR"  "-12.00"  ".5"
//   Negative: parentheses, a leading "-", a trailing "-", or a trailing "CR".
//   Comma is a thousands mark only (groups of 3 digits); one trailing comma is dropped ("2.19," = 2.19). "1.234,5" and "12,5" return null.
function parseBillNumber(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  let s = v.replace(/[$\s]/g, '');
  s = s.replace(/,$/, ''); // one trailing comma is a stray mark ("2.19,"), not part of the number
  if (s === '') return null;
  let signs = 0;
  if (s.charAt(0) === '(' && s.charAt(s.length - 1) === ')') {
    signs++;
    s = s.slice(1, -1);
  }
  if (/cr$/i.test(s)) {
    signs++;
    s = s.slice(0, -2);
  }
  if (s.charAt(s.length - 1) === '-') {
    signs++;
    s = s.slice(0, -1);
  }
  if (s.charAt(0) === '-') {
    signs++;
    s = s.slice(1);
  } else if (s.charAt(0) === '+') {
    s = s.slice(1);
  }
  if (signs > 1) return null;
  if (!/^(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d*)?$/.test(s) || !/\d/.test(s)) return null;
  const n = parseFloat(s.replace(/,/g, ''));
  if (!isFinite(n)) return null;
  return signs === 1 && n !== 0 ? -n : n;
}

// parseBillNumberOrZero(v) - same as parseBillNumber, but returns 0 for a missing or unreadable value.
// Use ONLY inside a check or a message where "missing" and 0 mean the same thing (a sum, a "> 0" test,
// text shown to the user). NEVER use it for a value that is saved or shown as a bill figure.
function parseBillNumberOrZero(v) {
  const n = parseBillNumber(v);
  return n === null ? 0 : n;
}

// billValueOrBlank(a, b, ...) - the ONE "value to store or show" rule (Matt 2026-10-05):
// a missing value is blank (''), a real 0 stays 0. Returns the first argument that parseBillNumber
// reads as a number, unchanged. Never use `x || ''` on a bill number: it turns a real 0 into blank.
function billValueOrBlank() {
  const v = billValueOrNull.apply(null, arguments);
  return v === null ? '' : v;
}
// billValueOrNull(a, b, ...) - same rule, but null (not '') when every argument is missing.
function billValueOrNull() {
  for (let i = 0; i < arguments.length; i++) {
    if (parseBillNumber(arguments[i]) !== null) return arguments[i];
  }
  return null;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    _escHtml: _escHtml,
    _fmtUSD: _fmtUSD,
    parseBillNumber: parseBillNumber,
    parseBillNumberOrZero: parseBillNumberOrZero,
    billValueOrBlank: billValueOrBlank,
    billValueOrNull: billValueOrNull,
  };
}
