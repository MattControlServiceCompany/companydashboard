// Lighting text of the Audit Report (2026-12-09, JOCO r25 page review):
// 1. a lighting row with no opportunity claims no point (Lenexa and Merriam have exterior units without a photocell point and no photocell opportunity);
// 2. schedule groups with a list are parted by semicolons (no "A and B and 5:00 AM-10:00 PM on C");
// 3. a schedule text with two occupied periods keeps the plain list.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'report-engine.js'), 'utf8').split('\r\n').join('\n');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok ' : 'FAIL ') + m); if (!c) fails++; };
function fn(name) {
  const a = src.indexOf('function ' + name + '(');
  const b = src.indexOf('\n}\n', a);
  if (a < 0 || b < 0) throw new Error('not found: ' + name);
  return src.slice(a, b) + '\n}\n';
}
const sb = { console };
vm.createContext(sb);
vm.runInContext(fn('_a36NoFindingText') + fn('_a36DetSchedules'), sb);
sb._a36DetJoin = (l) => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]);
sb._a36DetJoinMidnightBlocks = (l) => l;
sb._a36DetScheduleBlock = (b) => b;
sb._a36DetEquipName = (n) => n;
sb.emZoneScheduleDisplay = (row) => row.existingSchedule;

const rowText = sb._a36NoFindingText('lighting', 9, 0, 'library');
ok(rowText === 'No opportunities: the lighting points of the units are listed in the chapter of the library', '1. lighting row: ' + rowText);
ok(!/every/.test(rowText) && /unit are/.test(sb._a36NoFindingText('lighting', 1, 0, 'library')), '1. no "every point" claim, one unit reads "unit are"');

const units = (list) => ({ units: list.map((x, i) => ({ id: 'u' + i, name: x[0] })), rows: Object.fromEntries(list.map((x, i) => ['u' + i, { existingSchedule: 'Occ ' + x[1] }])) });
const u1 = units([['Closed Sign', '8:00 PM-9:00 AM'], ['A', '7:00 AM-8:15 PM'], ['B', '7:00 AM-8:15 PM'], ['C', '5:00 AM-10:00 PM']]);
const s1 = sb._a36DetSchedules({ units: u1.units }, u1.rows);
ok(s1 === '8:00 PM-9:00 AM on Closed Sign; 7:00 AM-8:15 PM on A and B; and 5:00 AM-10:00 PM on C', '2. groups parted by semicolons: ' + s1);
const u2 = units([['A', '7:00 AM-8:15 PM'], ['B', '5:00 AM-10:00 PM']]);
const s2 = sb._a36DetSchedules({ units: u2.units }, u2.rows);
ok(s2 === '7:00 AM-8:15 PM on A and 5:00 AM-10:00 PM on B', '2. one unit per group keeps the plain list: ' + s2);
const u3 = units([['A', '7:00 AM-9:00 AM; 4:00 PM-8:00 PM'], ['B', '5:00 AM-10:00 PM'], ['C', '5:00 AM-10:00 PM']]);
const s3 = sb._a36DetSchedules({ units: u3.units }, u3.rows);
ok(s3 === '7:00 AM-9:00 AM; 4:00 PM-8:00 PM on A and 5:00 AM-10:00 PM on B and C', '3. a schedule with two periods keeps the plain list: ' + s3);
console.log(fails ? 'FAILED ' + fails : 'ALL PASS');
process.exit(fails ? 1 : 0);
