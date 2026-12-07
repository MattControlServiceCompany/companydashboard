// tools/test-calendar-google-text.js - the event text is the feed text, and the date and time are written as Google Calendar copies them
// (backlog 21a16a10, Matt 2026-12-07). One formatter: CalendarDiff.googleWhen. SYNTHETIC events only.
// Run: node tools/test-calendar-google-text.js
'use strict';
const assert = require('assert');
const CD = require('../app/calendar-diff.js');
const TZ = 'America/Chicago';
const TODAY = '2026-12-07';
const DOT = '⋅';
const row = (title, start, end, allDay) => [title, start, end || '', allDay ? 1 : 0, ''];
let pass = 0;
const t = (name, got, want) => {
  assert.strictEqual(got, want, name + '\n  got:  ' + got + '\n  want: ' + want);
  pass++;
  console.log('PASS ' + name);
};

// Matt's copied example: 2026-12-07 19:00-21:00 Central (CST = UTC-6).
const theater = row('Theater Arts Show- LHS Auditorium', '2026-12-08T01:00:00.000Z', '2026-12-08T03:00:00.000Z');
t('title is the feed text exactly', theater[0], 'Theater Arts Show- LHS Auditorium');
t('same-day timed, both pm', CD.googleWhen(theater, TZ, TODAY), 'Monday, December 7' + DOT + '7:00 – 9:00pm');
t('time part alone', CD.googleClock(theater, TZ, TODAY), '7:00 – 9:00pm');
t('am to pm keeps both marks', CD.googleWhen(row('x', '2026-12-07T16:30:00Z', '2026-12-07T18:15:00Z'), TZ, TODAY), 'Monday, December 7' + DOT + '10:30am – 12:15pm');
t('both am', CD.googleWhen(row('x', '2026-12-07T14:00:00Z', '2026-12-07T15:30:00Z'), TZ, TODAY), 'Monday, December 7' + DOT + '8:00 – 9:30am');
t('noon start', CD.googleWhen(row('x', '2026-12-07T18:00:00Z', '2026-12-07T19:00:00Z'), TZ, TODAY), 'Monday, December 7' + DOT + '12:00 – 1:00pm');
t('end at midnight of the next day is the same day', CD.googleWhen(row('x', '2026-12-08T01:00:00Z', '2026-12-08T06:00:00Z'), TZ, TODAY), 'Monday, December 7' + DOT + '7:00pm – 12:00am');
t('start with no end', CD.googleWhen(row('x', '2026-12-08T01:00:00Z'), TZ, TODAY), 'Monday, December 7' + DOT + '7:00pm');
t('timed across days', CD.googleWhen(row('x', '2026-12-08T01:00:00Z', '2026-12-08T15:00:00Z'), TZ, TODAY), 'Monday, December 7' + DOT + '7:00pm – Tuesday, December 8' + DOT + '9:00am');
t('all day, one day (stored end is exclusive)', CD.googleWhen(row('x', '2026-12-07', '2026-12-08', true), TZ, TODAY), 'Monday, December 7');
t('all day, date only, no end', CD.googleWhen(row('x', '2026-12-07'), TZ, TODAY), 'Monday, December 7');
t('all day, same month', CD.googleWhen(row('x', '2026-12-07', '2026-12-10', true), TZ, TODAY), 'December 7 – 9, 2026');
t('all day, two months', CD.googleWhen(row('x', '2026-12-30', '2027-01-03', true), TZ, TODAY), 'December 30, 2026 – January 2, 2027');
t('all day, two months of one year', CD.googleWhen(row('x', '2026-10-30', '2026-11-03', true), TZ, TODAY), 'October 30 – November 2, 2026');
t('another year adds the year', CD.googleWhen(row('x', '2027-01-04T16:00:00Z', '2027-01-04T17:00:00Z'), TZ, TODAY), 'Monday, January 4, 2027' + DOT + '10:00 – 11:00am');
t('summer time (CDT = UTC-5)', CD.googleWhen(row('x', '2026-07-16T00:00:00Z', '2026-07-16T02:00:00Z'), TZ, '2026-07-01'), 'Wednesday, July 15' + DOT + '7:00 – 9:00pm');
t('DST start day (clock jumps 2:00 to 3:00)', CD.googleWhen(row('x', '2026-03-08T07:30:00Z', '2026-03-08T08:30:00Z'), TZ, '2026-03-01'), 'Sunday, March 8' + DOT + '1:30 – 3:30am');
t('DST end day (clock repeats 1:00 to 2:00)', CD.googleWhen(row('x', '2026-11-01T05:30:00Z', '2026-11-01T08:30:00Z'), TZ, '2026-11-01'), 'Sunday, November 1' + DOT + '12:30 – 2:30am');
t('another zone is used', CD.googleWhen(row('x', '2026-12-08T01:00:00Z', '2026-12-08T03:00:00Z'), 'America/Denver', TODAY), 'Monday, December 7' + DOT + '6:00 – 8:00pm');
t('instant', CD.googleInstant('2026-12-08T01:00:00Z', TZ, TODAY), 'Monday, December 7' + DOT + '7:00pm');
t('instant, date only', CD.googleInstant('2026-12-07', TZ, TODAY), 'Monday, December 7');
t('no start gives empty text', CD.googleWhen(['x', '', '', 0, ''], TZ, TODAY), '');
t('all-day time part', CD.timeText(row('x', '2026-12-07', '2026-12-08', true), TZ), 'All day');
console.log(pass + ' passed, 0 failed');
