// lib/date-helpers.js — Date utility functions (canonical source)
// Extracted from energy-department.html. No DOM dependencies.

// a5cfe2a6: the ONE reader for an ISO "YYYY-MM-DD" bill or baseline date (a trailing "T..." is ignored).
// new Date("2025-01-01") reads UTC midnight, which is the day before in US time zones. This returns local
// midnight, or null when the text is not an ISO date (the caller then uses its own fallback).
function parseLocalISODate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(String(s == null ? '' : s));
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getMonth() === +m[2] - 1 ? d : null;
}

// The ONE converter of a bill date text ("1/19/26", "01/19/2026", "2026-01-19", "2026/1/9") to "YYYY-MM-DD".
// It calls extractedDateToISO (computations/bill-repair.js), where the contract is written. Text it cannot read is
// returned unchanged; empty gives ''. Every page that turns a bill date text into ISO calls this.
function toIsoDate(dateText) {
  return extractedDateToISO(dateText);
}

// The ONE writer of a local "YYYY-MM-DD" date (default: today). toISOString() gives the UTC date, which is
// tomorrow after 6 PM in US Central time.
function localISODate(d) {
  const t = d || new Date();
  return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
}

// The ONE writer of a local "YYYY-MM-DDTHH:mm" text (a datetime-local box value; default: now).
function localISODateTime(d) {
  const t = d || new Date();
  return localISODate(t) + 'T' + String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0');
}

function calDaysInMonth(ym) {
  const [yr, mo] = ym.split('-').map(Number);
  return new Date(yr, mo, 0).getDate(); // day 0 of next month = last day of this month
}

// The ONE add-months helper for 'YYYY-MM' strings (n may be negative).
function addMonth(ym, n) {
  const [y, mo] = ym.split('-').map(Number);
  const t = y * 12 + (mo - 1) + (n === undefined ? 1 : n);
  return Math.floor(t / 12) + '-' + String((t % 12) + 1).padStart(2, '0');
}

// The ONE choice of the year for a table by calendar month (January to December) of a list of 'YYYY-MM' months. Such a table holds one
// year: two Januaries beside one baseline January would double the percent. year = wantedYear when the list has a month of it, else the
// newest year of the list. Returns { years (newest first), year, yms (the months of that year, sorted) }.
function monthsOfOneYear(yms, wantedYear) {
  const years = Array.from(new Set(yms.map((ym) => ym.slice(0, 4)))).sort().reverse();
  const wanted = String(wantedYear || '');
  const year = years.includes(wanted) || !years.length ? wanted : years[0];
  return { years, year, yms: yms.filter((ym) => ym.slice(0, 4) === year).sort() };
}

function lastDayOfMonth(dateStr) {
  const d = new Date(dateStr + 'T12:00:00');
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  return localISODate(last);
}

function billMonthLabel(bill, allBills) {
  const ym = billMonth(bill, allBills);
  if (!ym) return '—';
  const [y, mo] = ym.split('-');
  const dt = new Date(parseInt(y), parseInt(mo) - 1, 1);
  return dt.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}
