'use strict';
// Test for defect eb2261e8: a repeating event took the end time of ANOTHER series' override (RECURRENCE-ID) that had the same
// start time, so some events ended before they started. Synthetic ICS, no client data, no network.
// Run: node tools/test-calendar-overrides.js
const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');

let pass = 0;
let fail = 0;
async function t(name, fn) {
  try {
    await fn();
    pass++;
    console.log('PASS ' + name);
  } catch (e) {
    fail++;
    console.log('FAIL ' + name + ' -> ' + (e && e.message));
  }
}

const WINDOW = { pastDays: 365, futureDays: 730, maxInstancesPerSeries: 1000, maxScannedPerSeries: 20000 };
const NOW = new Date('2026-09-01T12:00:00Z');
const TZ = 'TZID=America/Chicago';
const lines = (a) => a.join('\r\n');
const wrap = (events) => lines(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Example//Test//EN', ...events, 'END:VCALENDAR', '']);
const vevent = (a) => lines(['BEGIN:VEVENT', 'DTSTAMP:20260101T000000Z', ...a, 'END:VEVENT']);

// Series A: Wednesdays 06:00-07:30, 90 minutes. Series B: Wednesdays 06:00-08:00, 120 minutes.
// B has ONE override: its 2026-09-09 occurrence moved to Tuesday 2026-09-08 06:00-08:00.
// A has ONE override: its 2026-09-16 occurrence moved to 07:00-08:00 the same day.
// Before the fix, A's 2026-09-09 occurrence took the end of B's override (Tuesday 08:00): end before start.
const SERIES_A = vevent(['UID:series-a@example.test', 'SUMMARY:Series A', `DTSTART;${TZ}:20260902T060000`, `DTEND;${TZ}:20260902T073000`, 'RRULE:FREQ=WEEKLY;BYDAY=WE;COUNT=6']);
const SERIES_B = vevent(['UID:series-b@example.test', 'SUMMARY:Series B', `DTSTART;${TZ}:20260902T060000`, `DTEND;${TZ}:20260902T080000`, 'RRULE:FREQ=WEEKLY;BYDAY=WE;COUNT=6']);
const B_OVERRIDE = vevent(['UID:series-b@example.test', 'SUMMARY:Series B', `RECURRENCE-ID;${TZ}:20260909T060000`, `DTSTART;${TZ}:20260908T060000`, `DTEND;${TZ}:20260908T080000`]);
const A_OVERRIDE = vevent(['UID:series-a@example.test', 'SUMMARY:Series A', `RECURRENCE-ID;${TZ}:20260916T060000`, `DTSTART;${TZ}:20260916T070000`, `DTEND;${TZ}:20260916T080000`]);
// Control: a single timed event, an all-day event and a DURATION event.
const SINGLE = vevent(['UID:single@example.test', 'SUMMARY:Single', `DTSTART;${TZ}:20260905T090000`, `DTEND;${TZ}:20260905T100000`]);
const ALLDAY = vevent(['UID:allday@example.test', 'SUMMARY:All day', 'DTSTART;VALUE=DATE:20260906', 'DTEND;VALUE=DATE:20260907']);
const DUR = vevent(['UID:dur@example.test', 'SUMMARY:Duration', `DTSTART;${TZ}:20260907T090000`, 'DURATION:PT45M']);

(async () => {
  const { parseICS } = await import(pathToFileURL(path.join(__dirname, '../netlify/functions/lib/calendar/normalize.mjs')).href);
  const parse = (events) => parseICS(wrap(events), { timezone: 'America/Chicago', recurrenceWindow: WINDOW, now: NOW });
  const full = parse([SERIES_A, SERIES_B, B_OVERRIDE, A_OVERRIDE, SINGLE, ALLDAY, DUR]).events;
  const byKey = (k) => full.find((e) => e.sourceKey === k);

  await t('every event ends at or after its start (the check the live feed failed)', () => {
    assert.ok(full.length >= 12, 'events: ' + full.length);
    const bad = full.filter((e) => e.start && e.end && e.end < e.start);
    assert.deepStrictEqual(bad.map((e) => e.sourceKey), []);
  });

  await t('an occurrence of series A on the start time of a series B override keeps its own 90 minute length', () => {
    // 2026-09-09 06:00 Central = 11:00Z
    const e = byKey('series-a@example.test::2026-09-09T11:00:00.000Z');
    assert.ok(e, 'occurrence missing');
    assert.strictEqual(e.start, '2026-09-09T11:00:00.000Z');
    assert.strictEqual(e.end, '2026-09-09T12:30:00.000Z');
  });

  await t('the override of its own series still replaces the occurrence (B moved to Tuesday)', () => {
    assert.strictEqual(byKey('series-b@example.test::2026-09-09T11:00:00.000Z').start, '2026-09-08T11:00:00.000Z');
    assert.strictEqual(byKey('series-b@example.test::2026-09-09T11:00:00.000Z').end, '2026-09-08T13:00:00.000Z');
    // the moved occurrence is not listed twice at its old time
    assert.strictEqual(full.filter((e) => e.sourceKey.startsWith('series-b@example.test::2026-09-09')).length, 1);
  });

  await t('the override of series A (later start, same day) is used for series A', () => {
    const e = byKey('series-a@example.test::2026-09-16T11:00:00.000Z');
    assert.strictEqual(e.start, '2026-09-16T12:00:00.000Z');
    assert.strictEqual(e.end, '2026-09-16T13:00:00.000Z');
  });

  await t('series without an override are unchanged by other series (B on 09-02 and 09-23)', () => {
    assert.strictEqual(byKey('series-b@example.test::2026-09-02T11:00:00.000Z').end, '2026-09-02T13:00:00.000Z');
    assert.strictEqual(byKey('series-a@example.test::2026-09-23T11:00:00.000Z').end, '2026-09-23T12:30:00.000Z');
  });

  await t('result of series A does not depend on what other series are in the calendar', () => {
    const alone = parse([SERIES_A, A_OVERRIDE]).events.filter((e) => e.id === 'series-a@example.test');
    const together = full.filter((e) => e.id === 'series-a@example.test');
    assert.deepStrictEqual(together, alone);
  });

  await t('single timed, all-day and DURATION events keep their end', () => {
    assert.strictEqual(byKey('single@example.test').end, '2026-09-05T15:00:00.000Z');
    assert.strictEqual(byKey('allday@example.test').allDay, true);
    assert.ok(byKey('allday@example.test').end > byKey('allday@example.test').start);
    assert.strictEqual(byKey('dur@example.test').end, '2026-09-07T14:45:00.000Z');
  });

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
