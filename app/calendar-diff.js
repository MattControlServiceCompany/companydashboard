// app/calendar-diff.js
//
// The ONE place that decides what changed between two calendar snapshots.
// Used by the Project page (app/project-calendar.js) and by tools/test-calendar-feed.js.
// Pure: no DOM, no storage, no network. Works as a browser script and as a CommonJS module.
//
// Snapshot: { window:{start,end}, events:{ <key>: [title, start, end, allDay(0/1), location] } }
// A change is a difference in title, start, end, all-day flag or location. Nothing else counts.
(function (root) {
  'use strict';

  var FIELDS = ['title', 'start', 'end', 'allDay', 'location'];
  var DETAIL_CAP = 500; // longest list stored per group in one history record

  // The overlap of two sync windows. Events outside it may have only fallen off one window edge.
  function overlap(oldWin, newWin) {
    if (!oldWin || !newWin) return null;
    var lo = oldWin.start > newWin.start ? oldWin.start : newWin.start;
    var hi = oldWin.end < newWin.end ? oldWin.end : newWin.end;
    return { start: lo, end: hi };
  }

  function inside(row, win) {
    if (!win) return true;
    var start = row[1];
    if (!start) return true;
    return start >= win.start && start <= win.end;
  }

  function sameRow(a, b) {
    for (var i = 0; i < FIELDS.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  // Returns { added:[{key,row}], removed:[{key,row}], changed:[{key,fields:{name:[old,new]},row}], unchanged, total }.
  // added/removed count only events inside the overlap of both windows.
  // changed/unchanged compare every key present in both snapshots.
  function diffSnapshots(oldSnap, newSnap) {
    var oldEv = (oldSnap && oldSnap.events) || {};
    var newEv = (newSnap && newSnap.events) || {};
    var win = overlap(oldSnap && oldSnap.window, newSnap && newSnap.window);
    var out = { added: [], removed: [], changed: [], unchanged: 0, total: Object.keys(newEv).length };
    Object.keys(newEv).forEach(function (key) {
      var n = newEv[key];
      var o = Object.prototype.hasOwnProperty.call(oldEv, key) ? oldEv[key] : null;
      if (!o) {
        if (inside(n, win)) out.added.push({ key: key, row: n });
        return;
      }
      if (sameRow(o, n)) {
        out.unchanged++;
        return;
      }
      var fields = {};
      FIELDS.forEach(function (f, i) {
        if (o[i] !== n[i]) fields[f] = [o[i], n[i]];
      });
      out.changed.push({ key: key, fields: fields, row: n });
    });
    Object.keys(oldEv).forEach(function (key) {
      if (!Object.prototype.hasOwnProperty.call(newEv, key) && inside(oldEv[key], win)) {
        out.removed.push({ key: key, row: oldEv[key] });
      }
    });
    return out;
  }

  // One history record from a diff. Lists are cut at DETAIL_CAP; the counts stay exact.
  function historyRecord(diff, at, id) {
    return {
      id: id,
      at: at,
      counts: {
        added: diff.added.length,
        removed: diff.removed.length,
        changed: diff.changed.length,
        unchanged: diff.unchanged,
        total: diff.total,
      },
      added: diff.added.slice(0, DETAIL_CAP).map(function (x) {
        return { key: x.key, title: x.row[0], start: x.row[1] };
      }),
      removed: diff.removed.slice(0, DETAIL_CAP).map(function (x) {
        return { key: x.key, title: x.row[0], start: x.row[1], row: x.row };
      }),
      changed: diff.changed.slice(0, DETAIL_CAP).map(function (x) {
        return { key: x.key, title: x.row[0], fields: x.fields };
      }),
    };
  }

  // The place of an event. Its own location when it has one. Otherwise the text after the LAST place marker in the title.
  // A place marker is: "@", a hyphen with a space on either side ("Gym- Main", "A - B"), or a hyphen glued between a
  // lowercase or uppercase letter and a capitalized word ("Practice-LHS Cheer Area", "PTO Breakfast RES-RES Gym"). A hyphen
  // inside a word (in-service, K-12, Pre-K, Mid-Winter) is never a marker.
  // Returns { text, fromTitle }. text is '' when there is no place. Stored data is not changed.
  var PLACE_MARK = /\s-|-\s|@|[A-Za-z]-(?=[A-Z][A-Za-z]{1,})/g;
  var WORD_PREFIX = /(^|[^A-Za-z])(pre|mid|non|co|ex|self|post|anti|semi|multi|re|all|k)$/i;
  function eventPlace(ev) {
    var own = ev && ev.location != null ? String(ev.location).trim() : '';
    if (own) return { text: own, fromTitle: false };
    var title = ev && ev.title != null ? String(ev.title) : '';
    var cut = -1;
    var m;
    PLACE_MARK.lastIndex = 0;
    while ((m = PLACE_MARK.exec(title))) {
      var mark = m[0];
      var at = m.index + mark.length;
      if (/^[A-Za-z]-$/.test(mark) && WORD_PREFIX.test(title.slice(0, m.index + 1))) continue;
      cut = at;
      PLACE_MARK.lastIndex = m.index + 1;
    }
    if (cut < 0) return { text: '', fromTitle: false };
    var t = title.slice(cut).trim();
    return { text: t, fromTitle: !!t };
  }

  // The calendar day (YYYY-MM-DD) of a stored time in the calendar time zone.
  // A date-only value ("2026-10-20") is already a calendar day. It must NOT go through Date, which reads it as UTC midnight.
  var DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
  var _fmt = {};
  // The day of one stored time never changes (the time zone rules are fixed), and one render asks for the same few hundred times thousands of times (the to-do list, the period list and the coverage each read the start and the end of every event):
  // formatToParts is the slow step, so each (time zone, stored time) is worked out once. The kept strings are values; the table is cleared when it is large.
  var _dayMemo = {};
  var _dayMemoSize = 0;
  function calendarDay(iso, tz) {
    if (DATE_ONLY.test(iso)) return iso;
    var byTz = _dayMemo[tz] || (_dayMemo[tz] = new Map());
    var kept = byTz.get(iso);
    if (kept !== undefined) return kept;
    var f = (_fmt[tz] = _fmt[tz] || new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }));
    var o = {};
    f.formatToParts(new Date(iso)).forEach(function (x) {
      o[x.type] = x.value;
    });
    var day = o.year + '-' + o.month + '-' + o.day;
    if (typeof iso === 'string') {
      if (_dayMemoSize >= 50000) {
        _dayMemo = {};
        _dayMemoSize = 0;
        byTz = _dayMemo[tz] = new Map();
      }
      byTz.set(iso, day);
      _dayMemoSize++;
    }
    return day;
  }

  // A wall-clock time ("2026-10-30", "18:30") in the time zone tz as an ISO time. '' when the time is not HH:MM.
  var _tzf = {};
  function localToIso(ymd, hhmm, tz) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
    if (!DATE_ONLY.test(ymd || '') || !m) return '';
    var a = ymd.split('-');
    var want = Date.UTC(Number(a[0]), Number(a[1]) - 1, Number(a[2]), Number(m[1]), Number(m[2]));
    var f = (_tzf[tz] = _tzf[tz] || new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }));
    var t = want;
    for (var i = 0; i < 2; i++) {
      var o = {};
      f.formatToParts(new Date(t)).forEach(function (x) { o[x.type] = x.value; });
      t += want - Date.UTC(Number(o.year), Number(o.month) - 1, Number(o.day), Number(o.hour), Number(o.minute));
    }
    return new Date(t).toISOString();
  }
  // Manual events ({ id, date, start, end, space, name }) as event rows [title, start, end, allDay, location] keyed "m<id>",
  // the same shape as the feed copy. Without a start time the row is date-only (all-day): the BAS check skips it.
  function manualRows(list, tz) {
    var out = {};
    (list || []).forEach(function (ev) {
      if (!ev || !DATE_ONLY.test(ev.date || '') || !ev.name) return;
      var s = localToIso(ev.date, ev.start, tz);
      var e = s ? localToIso(ev.date, ev.end, tz) : '';
      out['m' + ev.id] = [ev.name, s || ev.date, e, 0, ev.space || ''];
    });
    return out;
  }
  // Last day of an all-day event. The stored end is exclusive (a 1-day event on 10-20 ends 10-21), so it is one day back.
  function allDayLastDay(start, end, tz) {
    var first = calendarDay(start, tz);
    if (!end) return first;
    var e = calendarDay(end, tz).split('-');
    var last = new Date(Date.UTC(Number(e[0]), Number(e[1]) - 1, Number(e[2]) - 1)).toISOString().slice(0, 10);
    return last > first ? last : first;
  }

  // --- what to show on the District Calendar tab ------------------------------
  // The ONE place that decides which events a view shows and which badge each carries.
  // Badges come only from the last history record (made by diffSnapshots + historyRecord).
  var ARROW = '\u2192';
  function addDays(ymd, n) {
    var a = ymd.split('-');
    return new Date(Date.UTC(Number(a[0]), Number(a[1]) - 1, Number(a[2]) + n)).toISOString().slice(0, 10);
  }
  // Whole calendar days from day `from` to day `to` (YYYY-MM-DD; 0 when `to` is not later), counted with addDays (no millisecond math).
  // The ONE day count of the calendar, the coverage and the to-do rules.
  function daysBetween(from, to) {
    var age = 0;
    for (var c = from; c < to && age < 3660; age++) c = addDays(c, 1);
    return age;
  }
  function isAllDay(row) {
    return !!row[3] || DATE_ONLY.test(row[1] || '');
  }
  // --- Google Calendar text -----------------------------------------------------------------------
  // The ONE formatter of an event's date and time, in the form Google Calendar copies it (Matt 2026-12-07):
  //   timed, one day      'Monday, December 7\u22C57:00 \u2013 9:00pm'  (dot U+22C5; the start drops am/pm when both ends share it;
  //                       '10:30am \u2013 12:15pm' when they differ; always h:mm; a start with no end shows '7:00pm')
  //   all day, one day    'Monday, December 7'
  //   all day, many days  'December 7 \u2013 9, 2026' ; 'December 30 \u2013 January 2, 2026' ; 'December 30, 2026 \u2013 January 2, 2027'
  //   timed across days   'Monday, December 7\u22C57:00pm \u2013 Tuesday, December 8\u22C59:00am'
  // An end at exactly midnight of the next day counts as the same day ('7:00pm \u2013 12:00am'). All times are in the calendar time zone tz.
  // The year is added only when it is not the year of 'today' (YYYY-MM-DD, default: now in tz).
  // Display only: nothing here is stored. Every view that shows an event's time calls googleWhen (or googleClock / googleInstant).
  var DOT = '\u22C5';
  var _gz = {};
  function zoneParts(iso, tz) {
    var f = (_gz[tz] = _gz[tz] || new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }));
    var o = {};
    f.formatToParts(new Date(iso)).forEach(function (x) { o[x.type] = x.value; });
    return { ymd: o.year + '-' + o.month + '-' + o.day, h: Number(o.hour) % 24, m: Number(o.minute) };
  }
  function ampm(p) {
    return { n: (p.h % 12 || 12) + ':' + String(p.m).padStart(2, '0'), ap: p.h < 12 ? 'am' : 'pm' };
  }
  function utcDate(ymd) {
    var a = ymd.split('-');
    return new Date(Date.UTC(Number(a[0]), Number(a[1]) - 1, Number(a[2])));
  }
  // 'Monday, December 7' (with ', 2027' when the year is not the year of today)
  function googleDay(ymd, today) {
    var o = { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' };
    if (ymd.slice(0, 4) !== today.slice(0, 4)) o.year = 'numeric';
    return utcDate(ymd).toLocaleDateString('en-US', o);
  }
  function monthDay(ymd, withYear) {
    var o = { timeZone: 'UTC', month: 'long', day: 'numeric' };
    if (withYear) o.year = 'numeric';
    return utcDate(ymd).toLocaleDateString('en-US', o);
  }
  function todayIn(tz, today) {
    return today || calendarDay(new Date().toISOString(), tz);
  }
  function googleWhen(row, tz, today) {
    if (!row || !row[1]) return '';
    var t = todayIn(tz, today);
    if (isAllDay(row)) {
      var first = calendarDay(row[1], tz);
      var last = allDayLastDay(row[1], row[2], tz);
      if (last <= first) return googleDay(first, t);
      if (first.slice(0, 4) !== last.slice(0, 4)) return monthDay(first, true) + ' \u2013 ' + monthDay(last, true);
      if (first.slice(0, 7) === last.slice(0, 7)) return monthDay(first, false) + ' \u2013 ' + Number(last.slice(8, 10)) + ', ' + first.slice(0, 4);
      return monthDay(first, false) + ' \u2013 ' + monthDay(last, false) + ', ' + first.slice(0, 4);
    }
    var s = zoneParts(row[1], tz);
    var sc = ampm(s);
    if (!row[2] || row[2] <= row[1]) return googleDay(s.ymd, t) + DOT + sc.n + sc.ap;
    var e = zoneParts(row[2], tz);
    var ec = ampm(e);
    var midnightEnd = e.h === 0 && e.m === 0 && e.ymd === addDays(s.ymd, 1);
    if (e.ymd === s.ymd || midnightEnd) {
      return googleDay(s.ymd, t) + DOT + (sc.ap === ec.ap ? sc.n : sc.n + sc.ap) + ' \u2013 ' + ec.n + ec.ap;
    }
    return googleDay(s.ymd, t) + DOT + sc.n + sc.ap + ' \u2013 ' + googleDay(e.ymd, t) + DOT + ec.n + ec.ap;
  }
  // The time part only ('7:00 \u2013 9:00pm'), for a line that already names the day. 'All day' for an all-day event.
  // A timed event across days has no short form: it gives the whole googleWhen text.
  function googleClock(row, tz, today) {
    if (!row || !row[1]) return '';
    if (isAllDay(row)) return 'All day';
    var w = googleWhen(row, tz, today);
    var parts = w.split(DOT);
    return parts.length === 2 ? parts[1] : w;
  }
  // One stored time as Google writes it: 'Monday, December 7\u22C57:00pm' ; a date-only value: 'Monday, December 7'.
  function googleInstant(iso, tz, today) {
    if (!iso) return '';
    var t = todayIn(tz, today);
    if (DATE_ONLY.test(iso)) return googleDay(iso, t);
    var p = zoneParts(iso, tz);
    var c = ampm(p);
    return googleDay(p.ymd, t) + DOT + c.n + c.ap;
  }
  // 'All day', or the time part of the Google text, or '' when there is no start. Used by the 'Time a -> b' lines of a changed event.
  function timeText(row, tz) {
    return googleClock(row, tz);
  }
  function dayLabel(ymd) {
    var a = ymd.split('-');
    return new Date(Number(a[0]), Number(a[1]) - 1, Number(a[2])).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  }
  // Plain-words lines for a changed event, e.g. 'Time 3:15 PM -> 4:00 PM', 'Location BES Gym -> LHS Main Gym'.
  // newRow is the event as it is now; the old row is the new row with each changed field put back.
  function changeLines(fields, newRow, tz) {
    var out = [];
    var oldRow = newRow.slice();
    FIELDS.forEach(function (f, i) {
      if (fields[f]) oldRow[i] = fields[f][0];
    });
    if (fields.start && oldRow[1] && newRow[1] && calendarDay(oldRow[1], tz) !== calendarDay(newRow[1], tz)) {
      out.push('Date ' + googleDay(calendarDay(oldRow[1], tz), todayIn(tz)) + ' ' + ARROW + ' ' + googleDay(calendarDay(newRow[1], tz), todayIn(tz)));
    }
    if (fields.start || fields.end || fields.allDay) {
      var o = timeText(oldRow, tz);
      var n = timeText(newRow, tz);
      if (o !== n) out.push('Time ' + (o || 'none') + ' ' + ARROW + ' ' + (n || 'none'));
    }
    if (fields.location) out.push('Location ' + (fields.location[0] || 'none') + ' ' + ARROW + ' ' + (fields.location[1] || 'none'));
    if (fields.title) out.push('Title ' + fields.title[0] + ' ' + ARROW + ' ' + fields.title[1]);
    return out;
  }

  // The first and last calendar day an event covers (all-day events can run several days).
  function eventDays(row, tz) {
    var first = calendarDay(row[1], tz);
    var last = isAllDay(row) ? allDayLastDay(row[1], row[2], tz) : first;
    return [first, last];
  }
  // Does a day span touch the shown period? o.from and o.to are YYYY-MM-DD (both included).
  function inView(days, o) {
    return days[1] >= o.from && days[0] <= o.to;
  }

  // The shown period for a view ('day', 'week', 'month', 'year') around an anchor day (YYYY-MM-DD).
  // A week runs Monday to Sunday. clipFrom (optional, YYYY-MM-DD) cuts the start of the period to that day, so the default
  // view starts today and shows no past days. Returns { from, to, label } (the label is plain words, e.g. 'Nov 2 - Nov 8, 2026').
  function periodRange(view, anchor, clipFrom) {
    var y = +anchor.slice(0, 4);
    var m = +anchor.slice(5, 7);
    var pad = function (n) { return String(n).padStart(2, '0'); };
    var md = function (d) { return dayLabel(d).replace(/^\w+, /, ''); };
    if (view === 'day') return { from: anchor, to: anchor, label: dayLabel(anchor) + ', ' + y };
    var from;
    var to;
    var label;
    if (view === 'month') {
      from = y + '-' + pad(m) + '-01';
      to = y + '-' + pad(m) + '-' + pad(new Date(Date.UTC(y, m, 0)).getUTCDate());
      label = new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    } else if (view === 'year') {
      from = y + '-01-01';
      to = y + '-12-31';
      label = String(y);
    } else {
      var wd = new Date(Date.UTC(y, m - 1, +anchor.slice(8, 10))).getUTCDay(); // 0 = Sunday
      from = addDays(anchor, -((wd + 6) % 7));
      to = addDays(from, 6);
      label = md(from) + ' - ' + md(to) + ', ' + to.slice(0, 4);
    }
    if (clipFrom && from < clipFrom && clipFrom <= to) {
      from = clipFrom;
      label = md(from) + ' - ' + md(to) + ', ' + to.slice(0, 4);
    }
    return { from: from, to: to, label: label };
  }
  // The default period of the Calendar tab, the To do card and the Dashboard card: today and the next DEFAULT_DAYS days, the same days as the
  // count on the tab and in the sidebar (SchedActions.dueSoon). Returns { from, to, label } like periodRange ('Dec 30 - Jan 6, 2027').
  var DEFAULT_DAYS = 7;
  function defaultPeriod(today) {
    var md = function (d) { return dayLabel(d).replace(/^\w+, /, ''); };
    var to = addDays(today, DEFAULT_DAYS);
    return { from: today, to: to, label: md(today) + ' - ' + md(to) + ', ' + to.slice(0, 4) };
  }
  // Move the anchor one period: delta -1 (back) or 1 (forward).
  function shiftAnchor(view, anchor, delta) {
    if (view === 'day') return addDays(anchor, delta);
    if (view === 'week') return addDays(anchor, 7 * delta);
    var y = +anchor.slice(0, 4);
    var m = +anchor.slice(5, 7);
    if (view === 'year') return (y + delta) + '-' + anchor.slice(5, 7) + '-01';
    var d = new Date(y, m - 1 + delta, 1);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-01';
  }
  // The word on an event's mark. A changed event whose day or time changed is 'Moved'; any other change is 'Changed'.
  function markLabel(status, lines) {
    if (status === 'new') return 'New';
    if (status === 'canceled') return 'Canceled';
    if (status !== 'changed') return '';
    return (lines || []).some(function (l) { return /^(Date|Time) /.test(l); }) ? 'Moved' : 'Changed';
  }

  // opts: { events (snapshot events), last (newest history record or null), tz, from, to (the shown period, YYYY-MM-DD), q, changesOnly }
  // Returns { items:[{key,row,day,status:'new'|'changed'|'canceled'|'',lines:[]}], counts:{new,changed,canceled}, compared }.
  // counts cover the whole view (not the search or the Changes-only filter). items are sorted by day, then start (a calendar reads left to right in time).
  function listView(o) {
    var compared = !!(o.last && !o.last.first);
    var tag = {};
    var gone = [];
    if (compared) {
      (o.last.added || []).forEach(function (x) { tag[x.key] = { status: 'new', lines: [] }; });
      (o.last.changed || []).forEach(function (x) { tag[x.key] = { status: 'changed', lines: o.events[x.key] ? changeLines(x.fields || {}, o.events[x.key], o.tz) : [] }; });
      (o.last.removed || []).forEach(function (x) {
        if (Object.prototype.hasOwnProperty.call(o.events, x.key)) return;
        gone.push({ key: x.key, row: x.row || [x.title, x.start, '', 0, ''], tag: { status: 'canceled', lines: [] } });
      });
    }
    var all = Object.keys(o.events).map(function (key) {
      return { key: key, row: o.events[key], tag: tag[key] || null };
    }).concat(gone);
    var counts = { 'new': 0, changed: 0, canceled: 0 };
    var q = (o.q || '').trim().toLowerCase();
    var items = [];
    all.forEach(function (e) {
      if (!e.row[1]) return;
      var days = eventDays(e.row, o.tz);
      var inV = inView(days, o);
      if (inV && e.tag) counts[e.tag.status]++;
      var keep = q ? (e.row[0] + ' ' + e.row[4]).toLowerCase().indexOf(q) !== -1 : inV;
      if (!keep || (o.changesOnly && !e.tag)) return;
      // An event that began before the period is listed under the first day of the period that it covers.
      var day = days[0];
      if (!q && day < o.from) day = o.from;
      items.push({ key: e.key, row: e.row, day: day, status: e.tag ? e.tag.status : '', lines: e.tag ? e.tag.lines : [] });
    });
    items.sort(function (a, b) {
      if (a.day !== b.day) return a.day < b.day ? -1 : 1;
      var x = a.row[1];
      var y = b.row[1];
      return x < y ? -1 : x > y ? 1 : 0;
    });
    return { items: items, counts: counts, compared: compared };
  }

  var MARK_DAYS = 7;
  var AUTO_SYNC_MS = 60 * 60 * 1000;
  var STALE_MS = 26 * 60 * 60 * 1000; // 24 hours between daily updates plus 2 hours for a late start

  // Should the tab sync by itself on open? Needs a saved feed, a signed-in user, and a copy older than 1 hour (or none).
  // Client copy of the feed address rule in netlify/functions/lib/calendar/feed-url.mjs (the server stays the real gate).
  // Returns '' when the address looks like a Google Calendar iCal link, else a plain message.
  function feedUrlProblem(value) {
    var u;
    try {
      u = new URL(String(value || ''));
    } catch (e) {
      return 'That is not a web address. Paste the secret address in iCal format from Google Calendar.';
    }
    if (u.protocol !== 'https:' || u.hostname !== 'calendar.google.com' || u.port || u.username || u.password || !/\.ics$/i.test(u.pathname)) {
      return 'That is not a Google Calendar feed. The address must start with https://calendar.google.com and end in .ics.';
    }
    return '';
  }

  function needsAutoSync(o) {
    if (!o.cfg || !o.token) return false;
    var t = o.snap && o.snap.fetchedAt ? Date.parse(o.snap.fetchedAt) : NaN;
    return isNaN(t) || o.nowMs - t > AUTO_SYNC_MS;
  }

  // True when the feed was last read more than 26 hours ago: the daily update (scripts/calendar-daily-sync.js, every 24 hours)
  // did not run. Last read = the newer of the saved copy (o.snap.fetchedAt) and the daily update's check (o.check.at, en_cal_check_<pid>).
  function lastRead(o) {
    var a = o.snap && o.snap.fetchedAt ? Date.parse(o.snap.fetchedAt) : NaN;
    var b = o.check && o.check.at ? Date.parse(o.check.at) : NaN;
    return isNaN(a) ? b : isNaN(b) ? a : Math.max(a, b);
  }
  function isStale(o) {
    var t = lastRead(o);
    return !isNaN(t) && o.nowMs - t > STALE_MS;
  }

  // The marks to show: every New / Changed / Canceled from the kept history records (newest first) that were first seen
  // in the last 7 days, and whose event date has not passed. The newest record wins for each event.
  // Returns a record shaped like a history record ({added, removed, changed}) for listView, or the newest record when
  // there is nothing to carry (no history, or only the first copy).
  function carriedMarks(hist, o) {
    if (!hist || !hist.length || hist[0].first) return hist && hist[0] ? hist[0] : null;
    var cd = new Date(o.nowMs);
    cd.setUTCDate(cd.getUTCDate() - MARK_DAYS);
    var cutoff = cd.getTime();
    var by = {};
    for (var i = hist.length - 1; i >= 0; i--) {
      var r = hist[i];
      if (r.first || Date.parse(r.at) < cutoff) continue;
      ['added', 'changed', 'removed'].forEach(function (kind) {
        (r[kind] || []).forEach(function (x) { by[x.key] = { kind: kind, x: x }; });
      });
    }
    var out = { at: hist[0].at, added: [], changed: [], removed: [] };
    Object.keys(by).forEach(function (key) {
      var m = by[key];
      var row = m.kind === 'removed' ? m.x.row : o.events[key];
      if (!row || !row[1]) return;
      if (eventDays(row, o.tz)[1] < o.today) return;
      out[m.kind].push(m.x);
    });
    return out;
  }

  var api = {
    MARK_DAYS: MARK_DAYS,
    needsAutoSync: needsAutoSync,
    isStale: isStale,
    lastRead: lastRead,
    feedUrlProblem: feedUrlProblem,
    carriedMarks: carriedMarks,
    calendarDay: calendarDay,
    allDayLastDay: allDayLastDay,
    localToIso: localToIso,
    manualRows: manualRows,
    FIELDS: FIELDS,
    DETAIL_CAP: DETAIL_CAP,
    diffSnapshots: diffSnapshots,
    historyRecord: historyRecord,
    eventPlace: eventPlace,
    listView: listView,
    periodRange: periodRange,
    defaultPeriod: defaultPeriod,
    DEFAULT_DAYS: DEFAULT_DAYS,
    daysBetween: daysBetween,
    shiftAnchor: shiftAnchor,
    markLabel: markLabel,
    timeText: timeText,
    googleWhen: googleWhen,
    googleClock: googleClock,
    googleInstant: googleInstant,
    googleDay: googleDay,
    dayLabel: dayLabel,
    changeLines: changeLines,
    addDays: addDays,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CalendarDiff = api;
})(typeof window !== 'undefined' ? window : this);
