// tools/test-project/answers-other.js: the KNOWN ANSWERS of the parts "other", "other2" and "sync" (part-other.js, part-other2.js, part-sync.js).
// Every value is typed here by hand, or is simple arithmetic of the typed values (sums of the hours, the budget months). This file does not require or
// call app/, computations/ or lib/. Fake names only. The pages get these values through their real controls; the checks read them back.
'use strict';

// ---- hours: the layer file of the seed has one entry (2026-01-12, 2.5 hours); the test logs 3 more ----
const HOURS = {
  seed: { date: '2026-01-12', hours: 2.5 },
  days: [
    { date: '2026-12-03', hours: 1.5, category: 'Reporting', note: 'Test report work' },
    { date: '2026-12-04', hours: 3, category: 'Reporting', note: 'Test report work 2' },
  ],
  week: { date: '2026-12-07', hours: 12.5, category: 'Programming', note: 'Test week' }, // a Monday: the week 2026-12-07 to 2026-12-13
  total: 19.5, // 2.5 + 1.5 + 3 + 12.5
  weeklyBuckets: [2.5, 4.5, 12.5], // week of 2026-01-12; week of 2026-11-30 (Dec 3 and Dec 4); week of 2026-12-07
  monthlyBuckets: { 'Jan 2026': 2.5, 'Dec 2026': 17 }, // 1.5 + 3 + 12.5
  entryCount: 4,
};

// ---- budget: a fiscal year that starts in July (the default), the year July 2025 to June 2026; one electric line for all buildings, twelve typed months ----
const BUDGET = {
  fiscalYear: 2025,
  months: ['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'],
  monthLabels: ['Jul 2025', 'Aug 2025', 'Sep 2025', 'Oct 2025', 'Nov 2025', 'Dec 2025', 'Jan 2026', 'Feb 2026', 'Mar 2026', 'Apr 2026', 'May 2026', 'Jun 2026'],
  budgetOfMonth: (index) => 1000 + 50 * index, // 1000, 1050, ... 1550
  commodity: 'electric',
  header: 'Month,Budget,Actual,Variance,Variance%,YTD Budget,YTD Actual,YTD Variance',
};

// ---- contacts: the contact of the layer and the one that the test adds ----
const CONTACTS = {
  seeded: { first: 'Test', last: 'Contact', title: 'Owner', phone: '555-0100', email: 'contact@example.test' },
  added: { first: 'Test', last: 'Added', title: 'Engineer', phone: '555-0101', email: 'added@example.test' },
};

// ---- meeting agenda (Word) ----
const MEETING = {
  nickname: 'Test Client',
  heading: 'Test Heading For Agenda',
  date: '2026-12-20T14:30',
  year: '2026',
  monthLong: 'December',
  topics: ['Welcome', 'Test topic one', 'Test topic two', 'Questions?'],
  extraTopic: 'Test topic one', // typed into the first free topic box
};

// ---- agreement preview ----
const AGREEMENT = { effectiveDate: '2026-02-01', effectiveText: 'February 1, 2026', escalation: 3, minimumSpendText: '6,250', template: 'monthlyAllowance', clientName: 'Test Client', buildingName: 'Synth Hall' };

// ---- home tasks and project calendar ----
const TASK = { text: 'Test task for the home page', due: '2026-12-18', priority: 'high' };
const CALENDAR = { name: 'Test Calendar Event', date: '2026-12-15', start: '09:00', end: '10:30', space: 'Test Room' };
const IMPORT_TEXT = 'August 10\nNo Classes - Test Day\nOctober 9\nEarly Release - Test Day\n';

// ---- EMS leads ----
const LEAD = { company: 'Test Lead Two Co', value: '7500', city: 'Testville', renamed: 'Test Lead Two Renamed Co', note: 'Called the test contact' };

// ---- the Saved Bills record of the layer (hidden tab "Saved Bills") ----
const SAVED_BILL = { id: 'sbTpOne', account: '1000099', start: '03/01/2026', end: '03/31/2026', kwh: '1200', total: '300.00', company: 'Test Power Co' };

// ---- alarm import: the CSV of the Alarms page. Acknowledged column: "Unacknowledged" or a date and a name ----
const ALARM_ROWS = [
  { sNo: 1, dateText: '1/5/2026 8:00:00 AM', ackText: 'Unacknowledged', category: 'HVAC Maintenance', location: '/Test District/Test Hall', source: 'Test Point 1', state: 'Alarm', duration: '', description: 'Test alarm one', comment: '' },
  { sNo: 2, dateText: '1/6/2026 9:00:00 AM', ackText: '1/6/2026 9:15:00 AM Test Operator (testop)', category: 'HVAC Maintenance', location: '/Test District/Test Hall', source: 'Test Point 2', state: 'Alarm', duration: '', description: 'Test alarm two', comment: 'Seen' },
];

// ---- site settings ----
const SITE_SETTINGS = { theme: 'light' };

const ALARM_ACK = { name: 'Test Operator', shownText: '\u2713 Test Operator', unacknowledgedText: 'Unacknowledged' };

module.exports = { ALARM_ACK, HOURS, BUDGET, CONTACTS, MEETING, AGREEMENT, TASK, CALENDAR, IMPORT_TEXT, LEAD, SAVED_BILL, ALARM_ROWS, SITE_SETTINGS };

// NEGATIVE CONTROL: with TP_BREAK set, one known answer is planted wrong (the total of the hours +1, the minimum spend of the agreement preview). The run must then FAIL.
if (process.env.TP_BREAK) {
  HOURS.total += 1;
  AGREEMENT.minimumSpendText = '9,999'; // the preview shows 6,250
}
