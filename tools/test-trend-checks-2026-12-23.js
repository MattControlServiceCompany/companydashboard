// tools/test-trend-checks-2026-12-23.js - the pure rules of app/trend-checks.js on SYNTHETIC samples (neutral names, no client data).
// Each rule has: a case that must report, a case that must not, a case with no point and a case that is too short. Also: gaps, on/off hold, 24-hour units.
// Run: node tools/test-trend-checks-2026-12-23.js
'use strict';
const fs = require('fs');
const path = require('path');
process.env.TZ = 'UTC';
const TC = require(path.join(__dirname, '..', 'app', 'trend-checks.js'));
let pass = 0;
let fail = 0;
function check(ok, text) {
  if (ok) pass++;
  else {
    fail++;
    console.log('  FAIL: ' + text);
  }
}
const HOUR = 3600000;
const DAY = 86400000;
const START = Date.UTC(2026, 0, 5, 0, 0, 0);
// one point: a sample every stepMin minutes for `days` days; fn(hourIndex, ms) gives the value
function pt(name, days, fn, stepMin, binary) {
  const step = (stepMin || 5) * 60000;
  const n = Math.floor((days * DAY) / step);
  const t = [];
  const y = [];
  for (let i = 0; i < n; i++) {
    const ms = START + i * step;
    t.push(ms);
    y.push(fn((ms - START) / HOUR, ms));
  }
  return { name, kind: binary ? { id: 'onoff', binary: true, setpoint: false } : { id: 'other', setpoint: false }, t, y };
}
function unit(name, points, extra) {
  return Object.assign({ name, points }, extra || {});
}
function run(u) {
  return TC.runUnit(u);
}
function find(results, id) {
  return results.filter((r) => r.id === id)[0];
}
const ON = (h) => 1;
const OFF = (h) => 0;
const hourOfDay = (h) => h % 24;

// ---- the limits table ----
console.log('[limits]');
check(Object.keys(TC.LIMITS).every((k) => typeof TC.LIMITS[k].text === 'string' && TC.LIMITS[k].text.length > 10 && isFinite(TC.LIMITS[k].value)), 'every limit has a number and a plain-word text');
const btSource = fs.readFileSync(path.join(__dirname, '..', 'app', 'bas-trends.js'), 'utf8');
Object.keys(TC.LIMITS).forEach((k) => {
  const item = TC.LIMITS[k];
  if (!item.bt) return;
  const m = btSource.match(new RegExp('var ' + item.bt + ' = ([0-9.]+);'));
  check(m && Number(m[1]) === item.value, 'limit ' + k + ' equals ' + item.bt + ' of bas-trends.js (' + (m && m[1]) + ')');
});

// ---- heating and cooling at the same time ----
console.log('[heat-cool-same-time]');
{
  const fan = pt('Supply Fan Status', 10, ON, 5, true);
  const bad = unit('AHU-1', [fan, pt('Heating Valve', 10, (h) => (h % 24 < 12 ? 50 : 0), 5), pt('Cooling Valve', 10, (h) => (h % 24 < 12 ? 40 : 0), 5)]);
  let r = find(run(bad), 'heat-cool-same-time');
  check(r.state === 'opportunity' && Math.abs(r.hours - 120) < 2, 'both valves open 12 h a day for 10 days report 120 h: ' + r.state + ' ' + r.hours);
  check(r.numbers.some((x) => /Share of fan hours/.test(x.label)) && /\u00B0F|h/.test(r.formula) && r.limitText.length > 10, 'the result has numbers, a formula and the limit text');
  const good = unit('AHU-1', [fan, pt('Heating Valve', 10, (h) => (h % 24 < 12 ? 50 : 0), 5), pt('Cooling Valve', 10, (h) => (h % 24 >= 12 ? 40 : 0), 5)]);
  r = find(run(good), 'heat-cool-same-time');
  check(r.state === 'ok', 'heating in the morning and cooling after noon is not a result: ' + r.state);
  const noCool = unit('AHU-1', [fan, pt('Heating Valve', 10, (h) => 50, 5)]);
  r = find(run(noCool), 'heat-cool-same-time');
  check(r.state === 'no-point' && /cooling/.test(r.sentence), 'no cooling point: no-point ' + r.sentence);
  const short = unit('AHU-1', [pt('Supply Fan Status', 0.2, ON, 5, true), pt('Heating Valve', 0.2, () => 50, 5), pt('Cooling Valve', 0.2, () => 50, 5)]);
  r = find(run(short), 'heat-cool-same-time');
  check(r.state === 'too-short', 'a few hours of data: too-short ' + r.state);
  const preheat = unit('AHU-1', [fan, pt('Preheat Valve', 10, () => 80, 5), pt('Heating Valve', 10, () => 0, 5), pt('Cooling Valve', 10, () => 60, 5)]);
  r = find(run(preheat), 'heat-cool-same-time');
  check(r.state === 'ok', 'a preheat valve is not heating: ' + r.state);
  const fanOff = unit('AHU-1', [pt('Supply Fan Status', 10, OFF, 5, true), pt('Heating Valve', 10, () => 50, 5), pt('Cooling Valve', 10, () => 50, 5)]);
  r = find(run(fanOff), 'heat-cool-same-time');
  check(r.state === 'ok', 'valves open with the fan off are not counted: ' + r.state);
}

// ---- fan runs with no request ----
console.log('[fan-no-request]');
{
  const fan = pt('Supply Fan Status', 10, ON, 5, true);
  const noRequest = unit('AHU-2', [fan, pt('Zone Heating Requests', 10, () => 0, 5), pt('Zone Cooling Requests', 10, () => 0, 5), pt('Scheduled Occupied', 10, (h) => (h % 24 >= 7 && h % 24 < 17 ? 1 : 0), 60, true)]);
  let r = find(run(noRequest), 'fan-no-request');
  check(r.state === 'opportunity' && r.hours > 100 && r.hours < 150, 'fan on in unoccupied mode with every request point at 0: ' + r.state + ' ' + r.hours);
  const enough = unit('AHU-2', [fan, pt('Zone Heating Requests', 10, () => 3, 5), pt('Zone Cooling Requests', 10, () => 3, 5), pt('Scheduled Occupied', 10, (h) => (h % 24 >= 7 && h % 24 < 17 ? 1 : 0), 60, true)]);
  r = find(run(enough), 'fan-no-request');
  check(r.state === 'ok', '6 requests are above the minimum: ' + r.state);
  const own = unit('AHU-2', [fan, pt('Zone Heating Requests', 10, () => 0, 5), pt('Zone Cooling Requests', 10, () => 1, 5), pt('Scheduled Occupied', 10, () => 0, 60, true)]);
  r = find(run(own), 'fan-no-request');
  check(r.state === 'ok', 'one request is a request (no minimum of 5, a unit of 2 zones can not reach it): ' + r.state);
  const noMode = unit('AHU-2', [fan, pt('Zone Heating Requests', 10, () => 0, 5), pt('Zone Cooling Requests', 10, () => 0, 5)]);
  r = find(run(noMode), 'fan-no-request');
  check(r.state === 'check' && /unoccupied/.test(r.sentence), 'requests but no mode point: check with the open question: ' + r.state);
  const none = unit('AHU-2', [fan]);
  r = find(run(none), 'fan-no-request');
  check(r.state === 'no-point' && r.sentence === 'No zone request point: not judged', 'no request, no mode: "No zone request point: not judged": ' + r.sentence);
  check(!run(none).some((x) => /no schedule/i.test(x.sentence + x.title)), 'the words "no schedule" are never written for a serving unit');
  const modeOnly = unit('RTU-1', [fan, pt('Scheduled Occupied', 10, (h) => (h % 24 >= 7 && h % 24 < 17 ? 1 : 0), 60, true), pt('Heating Stage 1', 10, () => 0, 5, true), pt('Cooling Stage 1', 10, () => 0, 5, true), pt('Zone Temp', 10, () => 72, 5), pt('Effective Heating Setpoint', 10, () => 68, 5), pt('Effective Cooling Setpoint', 10, () => 76, 5)]);
  r = find(run(modeOnly), 'fan-no-request');
  check(r.state === 'opportunity' && r.hours > 100, 'mode point, no request point: fan on in unoccupied mode, no heat or cool, zone inside set points: ' + r.state + ' ' + r.hours);
  const hot = unit('RTU-1', [fan, pt('Scheduled Occupied', 10, (h) => (h % 24 >= 7 && h % 24 < 17 ? 1 : 0), 60, true), pt('Cooling Stage 1', 10, (h) => (h % 24 < 7 ? 1 : 0), 5, true), pt('Heating Stage 1', 10, () => 0, 5, true), pt('Zone Temp', 10, () => 80, 5), pt('Effective Heating Setpoint', 10, () => 68, 5), pt('Effective Cooling Setpoint', 10, () => 76, 5)]);
  r = find(run(hot), 'fan-no-request');
  check(r.state === 'ok', 'a zone above its cooling set point asks: no result: ' + r.state);
  const setback = unit('RTU-1', [pt('Supply Fan VFD Speed', 20, (h) => 70 + 10 * Math.sin(h / 4), 5), pt('Zone Temp', 20, () => 72, 5), pt('Effective Heating Setpoint', 20, (h) => (h % 24 >= 7 && h % 24 < 17 ? 70 : 60), 5), pt('Effective Cooling Setpoint', 20, (h) => (h % 24 >= 7 && h % 24 < 17 ? 74 : 84), 5), pt('Heating Stage 1', 20, () => 0, 5, true), pt('Cooling Stage 1', 20, () => 0, 5, true)]);
  r = find(run(setback), 'fan-no-request');
  check(r.state === 'opportunity' && r.hours > 200, 'unoccupied set points (cooling 84 against 74): fan speed on, zone inside: ' + r.state + ' ' + r.hours);
  check(/Hours/.test(r.numbers[0].label), 'numbers carry labels');
  // the make-up air unit and its exhaust fans (in a neighbor unit of the area)
  const mua = unit('MUA-1', [pt('Supply Fan Status', 10, ON, 5, true)], { areaUnits: [{ name: 'Kitchen Hood', points: [pt('EF-1 Fan Status', 10, (h) => (h % 24 < 4 ? 1 : 0), 5, true)] }] });
  r = find(run(mua), 'fan-no-request');
  check(r.state === 'opportunity' && Math.abs(r.hours - 200) < 5, 'make-up air on while the hood fan is off 20 h a day = 200 h: ' + r.state + ' ' + r.hours);
}

// ---- free cooling not used ----
console.log('[free-cooling-unused]');
{
  const fan = pt('Supply Fan Status', 10, ON, 5, true);
  const base = [fan, pt('Cooling Valve', 10, () => 60, 5), pt('Return Air Temperature', 10, () => 74, 5), pt('Outside Air Temperature', 10, () => 55, 5)];
  let r = find(run(unit('AHU-3', base.concat([pt('Outside Air Damper', 10, () => 15, 5)]))), 'free-cooling-unused');
  check(r.state === 'opportunity' && r.hours > 230, 'cooling with 55F outdoor, 74F return and the damper at 15%: ' + r.state + ' ' + r.hours);
  r = find(run(unit('AHU-3', base.concat([pt('Outside Air Damper', 10, (h) => (h % 24 < 12 ? 100 : 15), 5)]))), 'free-cooling-unused');
  check(r.hours > 100 && r.hours < 130, 'only the hours with the damper at its minimum count: ' + r.hours);
  r = find(run(unit('AHU-3', [fan, pt('Cooling Valve', 10, () => 60, 5), pt('Return Air Temperature', 10, () => 74, 5), pt('Outside Air Temperature', 10, () => 80, 5), pt('Outside Air Damper', 10, () => 15, 5)])), 'free-cooling-unused');
  check(r.state === 'ok', 'warm outdoor air: no free cooling: ' + r.state);
  r = find(run(unit('AHU-3', base)), 'free-cooling-unused');
  check(r.state === 'no-point' && /damper/.test(r.sentence), 'no damper point: no-point ' + r.sentence);
  r = find(run(unit('AHU-3', base.concat([pt('Outside Air Damper', 10, () => 70, 5)]))), 'free-cooling-unused');
  check(r.state === 'ok', 'a damper that is open at 70% is not at its minimum: ' + r.state);
  // the mixed air sensor first (rule 6): supply 6 F below mixed with the valves closed
  const withMixed = base.concat([pt('Outside Air Damper', 10, () => 15, 5), pt('Mixed Air Temperature', 10, () => 66, 5), pt('Supply Air Temperature', 10, () => 60, 5), pt('Heating Valve', 10, () => 0, 5)]);
  const closed = withMixed.map((p) => (p.name === 'Cooling Valve' ? pt('Cooling Valve', 10, (h) => (h % 24 < 12 ? 60 : 0), 5) : p));
  r = find(run(unit('AHU-3', closed)), 'free-cooling-unused');
  check(r.state === 'check' && /mixed air sensor/.test(r.sentence), 'a mixed air offset of 6 F with the valves closed: check the sensor first: ' + r.state);
}

// ---- outside air share ----
console.log('[oa-share-high]');
{
  const fan = pt('Supply Fan Status', 10, ON, 5, true);
  const mk = (mixed, outdoor) => unit('AHU-4', [fan, pt('Mixed Air Temperature', 10, () => mixed, 5), pt('Return Air Temperature', 10, () => 70, 5), pt('Outside Air Temperature', 10, () => outdoor, 5)]);
  let r = find(run(mk(46, 20)), 'oa-share-high'); // share = (70-46)/(70-20) = 48% -> not above 50
  check(r.state === 'ok', '48% outside air in the cold: ' + r.state);
  r = find(run(mk(40, 20)), 'oa-share-high'); // 60%
  check(r.state === 'opportunity' && /60%/.test(r.sentence), '60% outside air at 20F outdoor: ' + r.state + ' ' + r.sentence);
  r = find(run(mk(60, 55)), 'oa-share-high');
  check(r.state === 'too-short' || r.state === 'ok', 'mild weather (outdoor 55F) is not judged: ' + r.state);
  r = find(run(unit('AHU-4', [fan, pt('Return Air Temperature', 10, () => 70, 5)])), 'oa-share-high');
  check(r.state === 'no-point', 'no mixed air point: no-point');
}

// ---- resets ----
console.log('[resets]');
{
  const fan = pt('Supply Fan Status', 20, ON, 5, true);
  let r = find(run(unit('AHU-5', [fan, pt('Supply Air Temperature Set Point', 20, () => 55, 5)])), 'sat-no-reset');
  check(r.state === 'check' && /55/.test(r.sentence), 'a supply air set point fixed at 55: ' + r.state + ' ' + r.sentence);
  r = find(run(unit('AHU-5', [fan, pt('Supply Air Temperature Set Point', 20, (h) => 55 + 10 * Math.sin(h / 24), 5)])), 'sat-no-reset');
  check(r.state === 'ok', 'a moving set point resets: ' + r.state);
  r = find(run(unit('AHU-5', [fan])), 'sat-no-reset');
  check(r.state === 'no-point', 'no set point: no-point');
  r = find(run(unit('AHU-5', [pt('Supply Fan Status', 3, ON, 5, true), pt('Supply Air Temperature Set Point', 3, () => 55, 5)])), 'sat-no-reset');
  check(r.state === 'too-short', '3 days: too-short');
  r = find(run(unit('AHU-5', [fan, pt('Supply Duct Static Set Point', 20, () => 1.5, 5)])), 'static-no-reset');
  check(r.state === 'check', 'a fixed static set point: ' + r.state);
  r = find(run(unit('AHU-5', [fan, pt('Supply Duct Static Set Point', 20, (h) => 1 + 0.5 * Math.sin(h / 12), 5)])), 'static-no-reset');
  check(r.state === 'ok', 'a moving static set point: ' + r.state);
  // hot water: the supply against the outdoor temperature
  const outdoor = pt('Outside Air Temperature', 30, (h) => 40 + 35 * Math.sin(h / 60), 5);
  const hwFixed = unit('Hot Water System', [outdoor, pt('Hot Water Supply Temperature', 30, () => 168, 5), pt('Boiler 1 Status', 30, ON, 5, true)]);
  r = find(run(hwFixed), 'hw-no-reset');
  check(r.state === 'opportunity' && /168/.test(r.sentence) && /outdoor/.test(r.sentence), 'hot water fixed at 168F over an outdoor range of 70F: ' + r.state + ' ' + r.sentence);
  const hwReset = unit('Hot Water System', [outdoor, pt('Hot Water Supply Temperature', 30, (h) => 200 - 1.5 * (40 + 35 * Math.sin(h / 60)), 5), pt('Boiler 1 Status', 30, ON, 5, true)]);
  r = find(run(hwReset), 'hw-no-reset');
  check(r.state === 'ok', 'hot water that follows the outdoor temperature: ' + r.state);
  r = find(run(unit('Hot Water System', [pt('Hot Water Supply Temperature', 30, () => 168, 5)])), 'hw-no-reset');
  check(r.state === 'no-point' && /outdoor/.test(r.sentence), 'no outdoor point: no-point');
  const narrow = unit('Hot Water System', [pt('Outside Air Temperature', 30, () => 40, 5), pt('Hot Water Supply Temperature', 30, () => 168, 5)]);
  r = find(run(narrow), 'hw-no-reset');
  check(r.state === 'too-short', 'an outdoor range under 30F cannot show a reset: ' + r.state);
  const own = unit('Hot Water System', [pt('Hot Water Supply Temperature', 30, () => 168, 5)], { outdoor: { t: outdoor.t, y: outdoor.y, from: 'Synth Hall: Outside Air Temperature' } });
  r = find(run(own), 'hw-no-reset');
  check(r.state === 'opportunity' && /Synth Hall/.test(r.formula), 'the outdoor air of the building is used and named: ' + r.state);
}

// ---- plants in the wrong weather, snow melt ----
console.log('[plants]');
{
  const outdoorWarm = pt('Outside Air Temperature', 20, () => 80, 5);
  let r = find(run(unit('Hot Water System', [outdoorWarm, pt('Boiler 1 Status', 20, ON, 5, true)])), 'heating-plant-warm');
  check(r.state === 'check' && r.hours > 400, 'a boiler on at 80F outdoor: check ' + r.state);
  r = find(run(unit('Hot Water System', [pt('Outside Air Temperature', 20, () => 30, 5), pt('Boiler 1 Status', 20, ON, 5, true)])), 'heating-plant-warm');
  check(r.state === 'ok', 'a boiler on at 30F outdoor is fine: ' + r.state);
  r = find(run(unit('Hot Water System', [outdoorWarm])), 'heating-plant-warm');
  check(r.state === 'no-point', 'no boiler status: no-point');
  r = find(run(unit('Chilled Water Plant', [pt('Outside Air Temperature', 20, () => 25, 5), pt('Chiller Status', 20, ON, 5, true)])), 'cooling-cold-weather');
  check(r.state === 'check' && r.hours > 400, 'a chiller on at 25F outdoor: check ' + r.state);
  r = find(run(unit('Chilled Water Plant', [pt('Outside Air Temperature', 20, () => 90, 5), pt('Chiller Status', 20, ON, 5, true)])), 'cooling-cold-weather');
  check(r.state === 'ok', 'a chiller on at 90F is fine: ' + r.state);
  r = find(run(unit('Chilled Water Plant', [pt('Outside Air Temperature', 20, () => 25, 5), pt('Chilled Water Pump 1 Status', 20, ON, 5, true)])), 'cooling-cold-weather');
  check(!r, 'a chilled water PUMP in cold weather is not a result (freeze protection)');
  r = find(run(unit('Snow Melt System', [pt('Outside Air Temperature', 20, () => 50, 5), pt('Pump 1 Status', 20, ON, 5, true)])), 'snow-melt-warm');
  check(r.state === 'check', 'snow melt on at 50F: ' + r.state);
  r = find(run(unit('Snow Melt System', [pt('Outside Air Temperature', 20, () => 20, 5), pt('Pump 1 Status', 20, ON, 5, true)])), 'snow-melt-warm');
  check(r.state === 'ok', 'snow melt on at 20F: ' + r.state);
}

// ---- short cycles ----
console.log('[short-cycles]');
{
  // 5 minutes on, 5 off, 40 days: 2880 starts
  const cycling = pt('Boiler 1 Status', 40, (h, ms) => (Math.floor((ms - START) / 300000) % 2 === 0 ? 1 : 0), 5, true);
  let r = find(run(unit('Boiler Plant', [cycling])), 'short-cycles');
  check(r && r.state === 'opportunity' && /5 minutes/.test(r.sentence), 'a boiler with 5 minute runs: ' + (r && r.sentence));
  // two points of one unit that cycle: ONE result, the point with the most run hours first, both named
  const shorter = pt('Boiler 2 Status', 20, (h, ms) => (Math.floor((ms - START) / 300000) % 2 === 0 ? 1 : 0), 5, true);
  const two = run(unit('Boiler Plant', [shorter, cycling])).filter((x) => x.id === 'short-cycles');
  check(two.length === 1 && two[0].pointNames.join() === 'Boiler 1 Status,Boiler 2 Status' && two[0].numbers[0].label === 'Starts of Boiler 1 Status', 'two boilers that cycle are one result, the one with the most run hours first: ' + two.map((x) => x.pointNames.join('+') + ' ' + x.numbers[0].label).join(' | '));
  check(/Boiler 1 Status started/.test(two[0].sentence) && /Boiler 2 Status started/.test(two[0].sentence) && two[0].hours === r.hours, 'both sentences are in it, the hours are of the first point (not added): ' + two[0].hours);
  const slow = pt('Boiler 1 Status', 40, (h, ms) => (Math.floor((ms - START) / (6 * HOUR)) % 2 === 0 ? 1 : 0), 5, true);
  r = find(run(unit('Boiler Plant', [slow])), 'short-cycles');
  check(!r, 'a boiler with 6 hour runs is not a result');
  const fewSamples = pt('Boiler 1 Status', 40, () => 1, 600, true);
  r = find(run(unit('Boiler Plant', [fewSamples])), 'short-cycles');
  check(!r, 'a point with no change: no short cycle result');
  // chatter: on/off every 2 seconds in bursts
  const t = [];
  const y = [];
  for (let day = 0; day < 6; day++) for (let k = 0; k < 600; k++) {
    t.push(START + day * DAY + k * 2000);
    y.push(k % 2);
  }
  r = find(run(unit('RTU-9', [{ name: 'Cooling Stage 1', kind: { id: 'onoff', binary: true }, t, y }])), 'chatter');
  check(r && r.state === 'check' && /runs shorter than/.test(r.sentence) && !/cause/i.test(r.sentence), 'a signal that switches every 2 seconds: check without a cause: ' + (r && r.sentence));
}

// ---- low delta T ----
console.log('[low-delta-t]');
{
  const outdoor = pt('Outside Air Temperature', 20, () => 30, 5);
  const mk = (supply, back) => unit('Hot Water System', [outdoor, pt('Hot Water Supply Temperature', 20, () => supply, 5), pt('Hot Water Return Temperature', 20, () => back, 5), pt('HW Pump 1A Status', 20, ON, 5, true)]);
  let r = find(run(mk(168, 161)), 'low-delta-t');
  check(r.state === 'check' && /7/.test(r.sentence), 'supply 168 return 161 while the pump runs: ' + r.state + ' ' + r.sentence);
  r = find(run(mk(168, 140)), 'low-delta-t');
  check(r.state === 'ok', 'a difference of 28F: ' + r.state);
  r = find(run(unit('Hot Water System', [outdoor, pt('Hot Water Supply Temperature', 20, () => 168, 5)])), 'low-delta-t');
  check(r.state === 'no-point', 'no return point: no-point');
}

// ---- faults ----
console.log('[supply-not-reached]');
{
  const fan = pt('Supply Fan Status', 10, ON, 5, true);
  let r = find(run(unit('AHU-6', [fan, pt('Supply Air Temperature', 10, () => 70, 5), pt('Cooling Valve', 10, () => 0, 5), pt('Heating Valve', 10, () => 0, 5), pt('Supply Air Temperature Set Point', 10, () => 55, 5)])), 'supply-not-reached');
  check(r.state === 'check' && r.hours > 230, 'supply 15F above its set point all day: ' + r.state + ' ' + r.hours);
  r = find(run(unit('AHU-6', [fan, pt('Supply Air Temperature', 10, () => 57, 5), pt('Cooling Valve', 10, () => 0, 5), pt('Heating Valve', 10, () => 0, 5), pt('Supply Air Temperature Set Point', 10, () => 55, 5)])), 'supply-not-reached');
  check(r.state === 'ok', '2F away: ok');
  r = find(run(unit('AHU-6', [pt('Supply Fan Status', 10, OFF, 5, true), pt('Supply Air Temperature', 10, () => 70, 5), pt('Cooling Valve', 10, () => 0, 5), pt('Heating Valve', 10, () => 0, 5), pt('Supply Air Temperature Set Point', 10, () => 55, 5)])), 'supply-not-reached');
  check(r.state === 'ok', 'the fan is off: no result');
  r = find(run(unit('AHU-6', [fan, pt('Supply Air Temperature', 10, () => 70, 5)])), 'supply-not-reached');
  check(r.state === 'no-point', 'no set point: no-point');
  r = find(run(unit('AHU-6', [pt('Supply Fan Status', 0.2, ON, 5, true), pt('Supply Air Temperature', 0.2, () => 70, 5), pt('Cooling Valve', 0.2, () => 0, 5), pt('Heating Valve', 0.2, () => 0, 5), pt('Supply Air Temperature Set Point', 0.2, () => 55, 5)])), 'supply-not-reached');
  check(r.state === 'too-short', 'a few hours: too-short');
}
console.log('[zone-out-of-band]');
{
  const mk = (zone) => unit('RTU-2', [pt('Supply Fan Status', 10, ON, 5, true), pt('Zone Temp', 10, () => zone, 5), pt('Effective Heating Setpoint', 10, () => 68, 5), pt('Effective Cooling Setpoint', 10, () => 74, 5)]);
  check(find(run(mk(80)), 'zone-out-of-band').state === 'check', 'a zone at 80 with a cooling set point of 74 (more than 3F): check');
  check(find(run(mk(72)), 'zone-out-of-band').state === 'ok', 'a room inside its set points is never a result');
  check(find(run(mk(75)), 'zone-out-of-band').state === 'ok', 'a zone 1F above the set point is inside the limit');
  check(find(run(unit('RTU-2', [pt('Supply Fan Status', 10, ON, 5, true), pt('Zone Temp', 10, () => 80, 5)])), 'zone-out-of-band').state === 'no-point', 'no set points: no-point');
  const off = unit('RTU-2', [pt('Supply Fan Status', 10, OFF, 5, true), pt('Zone Temp', 10, () => 90, 5), pt('Effective Heating Setpoint', 10, () => 68, 5), pt('Effective Cooling Setpoint', 10, () => 74, 5)]);
  check(find(run(off), 'zone-out-of-band').state === 'ok', 'a zone outside its set points while its unit is off is not judged');
}
console.log('[saturated]');
{
  const fan = pt('Supply Fan Status', 10, ON, 5, true);
  const mk = (valve, outdoor) => unit('AHU-7', [fan, pt('Heating Valve', 10, () => valve, 5), pt('Supply Air Temperature', 10, () => 50, 5), pt('Supply Air Temperature Set Point', 10, () => 70, 5), pt('Outside Air Temperature', 10, () => outdoor, 5)]);
  let r = find(run(mk(100, 55)), 'saturated');
  check(r.state === 'check' && /100%/.test(r.sentence) && !/because|cause/i.test(r.sentence), 'heating valve at 100% at 55F outdoor with supply 20F low: check, measured only: ' + r.state + ' ' + r.sentence);
  r = find(run(mk(100, 20)), 'saturated');
  check(r.state === 'ok', 'a heating valve at 100% below 40F outdoor is not a result: ' + r.state);
  r = find(run(mk(60, 55)), 'saturated');
  check(r.state === 'ok', 'a valve at 60% is not saturated');
  r = find(run(unit('AHU-7', [fan, pt('Supply Air Temperature', 10, () => 50, 5), pt('Supply Air Temperature Set Point', 10, () => 70, 5)])), 'saturated');
  check(r.state === 'no-point', 'no valve: no-point');
}
console.log('[fan-status-enable]');
{
  let r = find(run(unit('AHU-8', [pt('Supply Fan Status', 10, OFF, 5, true), pt('Supply Fan Enable', 10, ON, 60, true)])), 'fan-status-enable');
  check(r.state === 'check' && r.hours > 200, 'enable on, status off: ' + r.state);
  r = find(run(unit('AHU-8', [pt('Supply Fan Status', 10, ON, 5, true), pt('Supply Fan Enable', 10, ON, 60, true)])), 'fan-status-enable');
  check(r.state === 'ok', 'status follows enable: ok');
  r = find(run(unit('AHU-8', [pt('Supply Fan Status', 10, ON, 5, true), pt('Supply Fan Enable', 10, OFF, 60, true)])), 'fan-status-enable');
  check(r.state === 'check', 'status on while the enable is off: check');
  r = find(run(unit('AHU-8', [pt('Supply Fan Status', 10, ON, 5, true)])), 'fan-status-enable');
  check(r.state === 'no-point', 'no enable: no-point');
}
console.log('[fan-speed-held]');
{
  const workday = (h) => hourOfDay(h) >= 6 && hourOfDay(h) < 17;
  const request = pt('Zone Heating Requests', 20, (h) => (workday(h) ? 6 : 0), 5);
  const mode = pt('Scheduled Occupied', 20, (h) => (workday(h) ? 1 : 0), 60, true);
  const valve = pt('Cooling Valve', 20, (h) => (workday(h) ? 30 : 0), 5);
  // the speed follows the schedule for 10 days, then it is locked at 80%
  const lockedLater = pt('Supply Fan VFD Speed', 20, (h) => (h >= 240 || workday(h) ? 80 : 0), 5);
  let results = run(unit('AHU-7', [lockedLater, request, mode, valve]));
  let r = find(results, 'fan-speed-held');
  check(r.state === 'check' && /reads 80% in every sample of 240 hours/.test(r.sentence) && Math.round(r.hours) === 240, 'a speed locked at 80%: ' + r.state + ' ' + r.hours + ' ' + r.sentence);
  r = find(results, 'fan-no-request');
  check(r.state !== 'opportunity' && r.state !== 'check', 'a locked speed is no proof that the fan runs with no request: ' + r.state + ' ' + r.sentence);
  // the same speed with a status that stays on: the fan does run
  results = run(unit('AHU-7', [lockedLater, pt('Supply Fan Status', 20, ON, 5, true), request, mode, valve]));
  check(find(results, 'fan-speed-held').state === 'ok', 'a status shows the run: ok');
  check(find(results, 'fan-no-request').state === 'opportunity', 'the status proves the run with no request: ' + find(results, 'fan-no-request').state);
  // a speed that moves day and night is still a proof
  results = run(unit('AHU-7', [pt('Supply Fan VFD Speed', 20, (h) => 60 + 10 * Math.sin(h / 4), 5), request, mode, valve]));
  check(find(results, 'fan-speed-held').state === 'ok', 'a speed that moves: ok');
  check(find(results, 'fan-no-request').state === 'opportunity', 'a speed that moves proves the run: ' + find(results, 'fan-no-request').state);
  // one value in each work day is a normal schedule
  results = run(unit('AHU-7', [pt('Supply Fan VFD Speed', 20, (h) => (workday(h) ? 80 : 0), 5), request, mode, valve]));
  check(find(results, 'fan-speed-held').state === 'ok', 'one value for 11 hours a day: ok');
  check(find(run(unit('AHU-7', [request, mode, valve])), 'fan-speed-held').state === 'no-point', 'no speed point: no-point');
  // two speed signals: one is locked, the other one moves
  results = run(unit('AHU-7', [pt('Supply Fan VFD Speed', 20, () => 80, 5), pt('Supply Fan 2 VFD Speed', 20, (h) => 60 + 10 * Math.sin(h / 4), 5), request, mode, valve]));
  check(find(results, 'fan-speed-held').state === 'check', 'the locked signal is still listed: ' + find(results, 'fan-speed-held').state);
  check(find(results, 'fan-no-request').state === 'opportunity', 'the second signal proves the run: ' + find(results, 'fan-no-request').state);
}
console.log('[sensor-flat, impossible, mixed range, hunting, gaps]');
{
  const fan = pt('Supply Fan Status', 10, ON, 5, true);
  let r = find(run(unit('AHU-9', [fan, pt('Return Air Temperature', 10, () => 72, 5)])), 'sensor-flat');
  check(r.state === 'check' && /Does not move/.test(r.sentence), 'a return air sensor at 72.0 for 10 days of running: ' + r.state);
  r = find(run(unit('AHU-9', [fan, pt('Return Air Temperature', 10, (h) => 72 + Math.sin(h), 5)])), 'sensor-flat');
  check(r.state === 'ok', 'a moving sensor: ok');
  r = find(run(unit('AHU-9', [fan, pt('Heating Valve', 10, () => 0, 5)])), 'sensor-flat');
  check(r.state === 'no-point', 'no sensor point: no-point');
  r = find(run(unit('AHU-9', [pt('Supply Fan Status', 10, OFF, 5, true), pt('Return Air Temperature', 10, () => 72, 5)])), 'sensor-flat');
  check(r.state === 'no-point' || r.state === 'ok', 'a flat sensor while its unit is off is not judged: ' + r.state);
  r = find(run(unit('AHU-9', [fan, pt('Zone Temp', 10, (h) => (h > 100 && h < 101 ? 999 : 72 + Math.sin(h)), 5)])), 'value-impossible');
  check(r.state === 'check' && /999/.test(r.sentence), 'a zone temperature of 999: ' + r.state + ' ' + r.sentence);
  r = find(run(unit('AHU-9', [fan, pt('Zone Temp', 10, (h) => 72 + Math.sin(h), 5)])), 'value-impossible');
  check(r.state === 'ok', 'possible values: ok');
  r = find(run(unit('AHU-9', [fan])), 'value-impossible');
  check(r.state === 'no-point', 'no sensor kind: no-point');
  const mixedBad = unit('AHU-9', [fan, pt('Mixed Air Temperature', 10, () => 40, 5), pt('Return Air Temperature', 10, () => 72, 5), pt('Outside Air Temperature', 10, () => 60, 5)]);
  r = find(run(mixedBad), 'mixed-out-of-range');
  check(r.state === 'check', 'mixed air 40 with outdoor 60 and return 72 is outside the range: ' + r.state);
  r = find(run(unit('AHU-9', [fan, pt('Mixed Air Temperature', 10, () => 65, 5), pt('Return Air Temperature', 10, () => 72, 5), pt('Outside Air Temperature', 10, () => 60, 5)])), 'mixed-out-of-range');
  check(r.state === 'ok', 'mixed air between outdoor and return: ok');
  // hunting: a valve that swings 0 to 60 every 10 minutes
  const hunt = unit('AHU-9', [fan, pt('Cooling Valve', 10, (h, ms) => (Math.floor((ms - START) / 600000) % 2 ? 60 : 0), 5)]);
  r = find(run(hunt), 'hunting');
  check(r.state === 'check', 'a valve that changes direction every 10 minutes: hunting ' + r.state);
  r = find(run(unit('AHU-9', [fan, pt('Cooling Valve', 10, (h) => 50 + 40 * Math.sin(h / 6), 5)])), 'hunting');
  check(r.state === 'ok', 'a slow valve: no hunting');
  r = find(run(unit('AHU-9', [fan, pt('Return Air Temperature', 10, () => 72, 5)])), 'hunting');
  check(r.state === 'no-point', 'no valve, damper or speed: no-point');
  // gaps: a point with a 4 day hole
  const gapPoint = pt('Supply Air Temperature', 12, (h) => 55, 5);
  const keep = gapPoint.t.map((x, i) => i).filter((i) => gapPoint.t[i] < START + 3 * DAY || gapPoint.t[i] > START + 7 * DAY);
  const gapped = { name: gapPoint.name, kind: gapPoint.kind, t: keep.map((i) => gapPoint.t[i]), y: keep.map((i) => gapPoint.y[i]) };
  r = find(run(unit('AHU-9', [fan, gapped])), 'samples-missing');
  check(r.state === 'check' && /4/.test(r.sentence), 'a 4 day hole: samples missing ' + r.state + ' ' + r.sentence);
  r = find(run(unit('AHU-9', [fan, gapPoint])), 'samples-missing');
  check(r.state === 'ok', 'no hole: ok');
  // a change-of-value on/off point is not a gap
  r = find(run(unit('AHU-9', [pt('Supply Fan Status', 10, (h) => (h < 100 ? 1 : 0), 600, true)])), 'samples-missing');
  check(!r || r.state !== 'check', 'a quiet on/off point is a state, not a gap');
}

// ---- time rules ----
console.log('[time rules]');
{
  // on/off holds the last state until the next sample: ONE sample "on" at day 0 and ONE at day 8 keep the fan on in between
  const t = [START, START + 8 * DAY];
  const fanOnce = { name: 'Supply Fan Status', kind: { id: 'onoff', binary: true }, t, y: [1, 0] };
  const ctx = TC.makeContext(unit('AHU-10', [fanOnce, pt('Heating Valve', 8, () => 50, 5), pt('Cooling Valve', 8, () => 50, 5)]));
  const results = run(unit('AHU-10', [fanOnce, pt('Heating Valve', 8, () => 50, 5), pt('Cooling Valve', 8, () => 50, 5)]));
  const r = find(results, 'heat-cool-same-time');
  check(r.state === 'opportunity' && r.hours > 180, 'an on/off point holds its last state for 8 days: ' + r.state + ' ' + r.hours);
  // another point is held as long as the line of the graph (point.gap): a valve with one sample on day 0 gives no data after that
  const lone = { name: 'Heating Valve', kind: { id: 'percent' }, t: [START], y: [50] };
  const r2 = find(run(unit('AHU-10', [pt('Supply Fan Status', 8, ON, 5, true), lone, pt('Cooling Valve', 8, () => 50, 5)])), 'heat-cool-same-time');
  check(r2.state === 'too-short', 'a point with no gap is held 25 hours, less than the 36 hours the check needs: ' + r2.state);
  lone.gap = 40 * HOUR;
  const r3 = find(run(unit('AHU-10', [pt('Supply Fan Status', 8, ON, 5, true), lone, pt('Cooling Valve', 8, () => 50, 5)])), 'heat-cool-same-time');
  check(r3.hours > 39.9 && r3.hours < 40.3, 'a point is held as long as the graph holds it (gap 40 hours): ' + r3.hours);
  // a trend that ends is not "off": the hours after its last sample are "hours with no data"
  const noData = find(run(unit('AHU-11', [pt('Supply Fan Status', 4, ON, 5, true), pt('Zone Heating Requests', 10, () => 0, 5), pt('Scheduled Occupied', 10, () => 0, 60, true)])), 'fan-no-request');
  const nd = noData.numbers.filter((x) => /no data/.test(x.label))[0];
  check(nd && Number(nd.value.replace(/,/g, '')) > 100, 'the time after the fan trend ended is shown as hours with no data: ' + (nd && nd.value));
  // a 24 hour unit: fan on all hours, no set back, no request point: not judged by a clock
  const all = unit('RTU-24', [pt('Supply Fan Status', 30, ON, 5, true), pt('Zone Temp', 30, () => 72, 5)]);
  const rr = run(all);
  check(find(rr, 'fan-no-request').state === 'no-point', 'a unit that runs all hours with no request or mode point is not judged by a clock: ' + find(rr, 'fan-no-request').state);
  check(!rr.some((x) => x.state === 'opportunity'), 'a jail style unit that always runs has no opportunity');
}

// ---- peers ----
console.log('[hours-vs-peers]');
{
  const mk = (name, hoursOn) => unit(name, [pt('Supply Fan Status', 30, (h) => ((h % 24) < hoursOn ? 1 : 0), 5, true)]);
  const peers = ['RTU-1', 'RTU-2', 'RTU-3'].map((n) => TC.peerSummary(mk(n, 10)));
  const long = mk('RTU-4', 24);
  long.peers = peers;
  let r = find(run(long), 'hours-vs-peers');
  check(r.state === 'opportunity' && /does anyone need/i.test(r.sentence), 'a unit on 24 h against 3 peers on 10 h: ' + r.state);
  const same = mk('RTU-5', 10);
  same.peers = peers;
  r = find(run(same), 'hours-vs-peers');
  check(r.state === 'ok', 'same hours: ok');
  const lone = mk('RTU-6', 24);
  lone.peers = peers.slice(0, 1);
  check(!find(run(lone), 'hours-vs-peers'), 'fewer than 2 peers: not judged');
}

// ---- VAV box: the one owner is VavCheck.trendEvidence ----
console.log('[vav box]');
{
  const box = unit('VAV-1', [
    pt('Zone Airflow Set Point', 10, () => 400, 5),
    pt('Flow Input', 10, () => 400, 5),
    pt('Damper Position', 10, () => 60, 5),
    pt('Zone Temp', 10, () => 72, 5),
    pt('Heating Control Loop', 10, () => 0, 5),
    pt('Effective Heating Setpoint', 10, () => 68, 5),
    pt('Effective Cooling Setpoint', 10, () => 74, 5),
  ]);
  const results = run(box);
  check(TC.isBoxUnit(box), 'a unit with a zone temperature and a damper is a box');
  check(results.some((x) => x.id === 'vav-airflow') && results.every((x) => x.group === 'fault' || x.group === 'data'), 'a box gets the VAV Check proofs as fault results');
  check(!results.some((x) => x.id === 'heat-cool-same-time' || x.id === 'fan-no-request'), 'a box gets no air handler rule');
  const vav = require('../app/vav-check.js');
  const direct = vav.trendEvidence(box.points.map((p) => ({ name: p.name, t: p.t, y: p.y })), {});
  const airflow = results.find((x) => x.id === 'vav-airflow');
  check(airflow.state === (direct.proofs.airflow.state === 'PASS' ? 'ok' : direct.proofs.airflow.state === 'FAIL' || direct.proofs.airflow.state === 'CHECK' ? 'check' : airflow.state), 'the state is the state of VavCheck.trendEvidence (' + direct.proofs.airflow.state + ' -> ' + airflow.state + ')');
  check(airflow.sentence.indexOf(direct.proofs.airflow.value) === 0, 'the sentence starts with the words of the proof');
  // judged only while the air handler runs: the air handler is off the whole time -> the box has no samples to judge
  const fanOff = { name: 'AHU-1', fan: { t: [START], y: [0] } };
  const boxLinked = unit('VAV-1', box.points, { link: fanOff });
  const linked = run(boxLinked).find((x) => x.id === 'vav-airflow');
  check(linked.state !== 'check', 'a box with no airflow while its air handler is off is not a result: ' + linked.state);
  const notLinked = run(unit('VAV-1', box.points.map((p) => (p.name === 'Flow Input' ? pt('Flow Input', 10, () => 0, 5) : p)))).find((x) => x.id === 'vav-airflow');
  check(/Air handler not linked/.test(notLinked.sentence) || notLinked.state !== 'check', 'without a link the result says "Air handler not linked": ' + notLinked.state + ' ' + notLinked.sentence);
}

// ---- the result shape and the words ----
console.log('[shape]');
{
  const fan = pt('Supply Fan Status', 10, ON, 5, true);
  const results = run(unit('AHU-12', [fan, pt('Heating Valve', 10, () => 50, 5), pt('Cooling Valve', 10, () => 50, 5), pt('Supply Air Temperature', 10, () => 70, 5), pt('Supply Air Temperature Set Point', 10, () => 55, 5)]));
  const keys = ['id', 'group', 'state', 'title', 'sentence', 'numbers', 'formula', 'hours', 'periodStart', 'periodEnd', 'showFrom', 'showTo', 'pointNames', 'limitText'];
  check(results.length > 5 && results.every((r) => keys.every((k) => k in r)), 'every result has all the fields');
  check(results.every((r) => TC.STATES.indexOf(r.state) >= 0 && (r.group === 'fault' || r.group === 'energy' || r.group === 'data')), 'states and groups are from the lists');
  const text = results.map((r) => r.title + ' ' + r.sentence + ' ' + r.formula).join(' ');
  check(!/\bfinding\b/i.test(text) && !/\$\s?\d/.test(text) && !/kWh/.test(text), 'no "finding", no dollar number, no kWh number');
  check(!/because|caused by|due to/i.test(text), 'a cause is never stated');
  const shown = results.filter((r) => r.state === 'opportunity' || r.state === 'check');
  check(shown.every((r) => r.showFrom && r.showTo && r.showTo > r.showFrom && r.pointNames.length > 0 && r.limitText.length > 5), 'a listed result has a window, points and its limit text');
}

// ---- the 14 corrections of 2026-12-23 (each: a unit that must be listed and a unit that must not) ----
console.log('[corrections]');
// a point from explicit [ms, value] pairs
function sr(name, pairs, binary) {
  return { name, kind: binary ? { id: 'onoff', binary: true, setpoint: false } : { id: 'other', setpoint: false }, t: pairs.map((p) => p[0]), y: pairs.map((p) => p[1]) };
}
// an on/off point from runs: [startHour, lengthMinutes] within `days`; samples on the change only
function runsPoint(name, days, runs, binary) {
  const pairs = [[START, 0]];
  runs.forEach(([startMs, lenMin]) => {
    pairs.push([startMs, 1]);
    pairs.push([startMs + lenMin * 60000, 0]);
  });
  pairs.push([START + days * DAY, 0]);
  return sr(name, pairs, binary !== false);
}
const unocc = (days) => pt('Scheduled Occupied', days, (h) => (h % 24 >= 7 && h % 24 < 17 ? 1 : 0), 60, true);
const outputs = (days) => [pt('Heating Stage 1', days, () => 0, 5, true), pt('Cooling Stage 1', days, () => 0, 5, true)];
const zoneOk = (days) => [pt('Zone Temp', days, () => 72, 5), pt('Effective Heating Setpoint', days, () => 68, 5), pt('Effective Cooling Setpoint', days, () => 76, 5)];
{
  // 1. the fan overrun after a stage: runs of 15 minutes are not counted
  const overrunRuns = [];
  for (let d = 0; d < 20; d++) for (let h = 18; h < 24; h++) overrunRuns.push([START + d * DAY + h * HOUR, 15]);
  const overrun = unit('RTU-1', [runsPoint('Supply Fan Status', 20, overrunRuns), unocc(20)].concat(outputs(20), zoneOk(20)));
  let r = find(run(overrun), 'fan-no-request');
  check(r && r.state === 'ok' && r.hours === 0, '1: a fan that overruns 15 minutes every hour is not a result: ' + (r && r.state + ' ' + r.hours));
  const longRuns = [];
  for (let d = 0; d < 20; d++) longRuns.push([START + d * DAY + 18 * HOUR, 180]);
  r = find(run(unit('RTU-1', [runsPoint('Supply Fan Status', 20, longRuns), unocc(20)].concat(outputs(20), zoneOk(20)))), 'fan-no-request');
  check(r.state === 'opportunity' && Math.abs(r.hours - 60) < 2 && /in runs of 1 hour or more/.test(r.sentence) && /in runs of 1 hour or more/.test(r.formula), '1: runs of 3 hours count, the sentence and the formula say runs of 1 hour or more: ' + r.state + ' ' + r.hours);
  // 2. no data is not off: the heating point starts on day 10
  const lateHeat = sr('Heating Stage 1', [[START + 10 * DAY, 0]], true);
  lateHeat.t.push(START + 20 * DAY);
  lateHeat.y.push(0);
  r = find(run(unit('RTU-1', [pt('Supply Fan Status', 20, ON, 5, true), unocc(20), lateHeat, pt('Cooling Stage 1', 20, () => 0, 5, true)].concat(zoneOk(20)))), 'fan-no-request');
  check(r.state === 'opportunity' && r.periodStart >= START + 10 * DAY - 1 && r.hours < 145 && r.hours > 130, '2: cells before the heating point has a value are not "no heating on": start ' + (r.periodStart - START) / DAY + ' days, ' + r.hours + ' h');
  // 3. no heating, cooling or compressor point at all
  r = find(run(unit('F-2', [pt('Supply Fan Status', 10, ON, 5, true), unocc(10), pt('Supply Fan Amperage', 10, () => 3, 5)])), 'fan-no-request');
  check(r.state === 'no-point' && r.sentence === 'No heating or cooling point to show that the fan was not needed: not judged', '3: only fan, occupied and amps: ' + r.state + ' ' + r.sentence);
  // 4. requests: every request point at 0; a unit of 2 zones (highest value 2) is judged at night only
  const nightFan = pt('Supply Fan Status', 10, ON, 5, true);
  r = find(run(unit('FU-1', [nightFan, pt('Zone Run Requests', 10, () => 0, 5), pt('Zone Heating Requests', 10, () => 0, 5)])), 'fan-no-request');
  check(r.state === 'check' && /Is the area in use at night\?/.test(r.sentence) && Math.abs(r.hours - 70) < 3, '4: no occupied point: the night hours only (7 h a day), state check: ' + r.state + ' ' + r.hours);
  check(!('requestMinimum' in TC.LIMITS) && TC.LIMITS.nightStartHour.value === 22 && TC.LIMITS.nightEndHour.value === 5 && /22:00/.test(TC.LIMITS.nightStartHour.text) && /05:00/.test(TC.LIMITS.nightEndHour.text), '4: requestMinimum is gone, the night hours are in LIMITS with plain words');
  r = find(run(unit('FU-1', [nightFan, pt('Zone Run Requests', 10, (h) => (h % 24 >= 22 || h % 24 < 5 ? 2 : 0), 5), pt('Zone Heating Requests', 10, () => 0, 5)])), 'fan-no-request');
  check(r.state === 'ok', '4: a request of 2 (the highest of a 2 zone furnace) is a request: ' + r.state);
  r = find(run(unit('FU-1', [nightFan, pt('Zone Run Requests', 10, () => 0, 5), pt('Zone Supply Air Requests', 10, () => 1, 5)])), 'fan-no-request');
  check(r.state === 'ok', '4: a supply air request counts too: ' + r.state);
  r = find(run(unit('AHU-2', [nightFan, pt('Zone Heating Requests', 10, () => 0, 5), pt('Zone Cooling Requests', 10, () => 0, 5), unocc(10)])), 'fan-no-request');
  check(r.state === 'opportunity' && r.hours > 100, '4: with an occupied point the unoccupied hours are judged (not only the night): ' + r.state + ' ' + r.hours);
  // 5. one old event: a run in the first 10 days of 60 only
  const oldRuns = [[START + 2 * DAY + 17 * HOUR, 840], [START + 3 * DAY + 17 * HOUR, 840]];
  const oldUnit = unit('FU-2', [runsPoint('Supply Fan Status', 60, oldRuns), unocc(60)].concat(outputs(60), zoneOk(60)));
  r = find(run(oldUnit), 'fan-no-request');
  check(r.state === 'check' && /Not seen since Jan 0?[0-9]+, 2026\.$/.test(r.sentence) && r.numbers.some((x) => x.label === 'Last seen' && /Jan/.test(x.value)), '5: a run that was never seen again for 55 days is a check with "Not seen since": ' + r.state + ' ' + r.sentence);
  const newRuns = oldRuns.concat([[START + 58 * DAY + 17 * HOUR, 300]]);
  r = find(run(unit('FU-2', [runsPoint('Supply Fan Status', 60, newRuns), unocc(60)].concat(outputs(60), zoneOk(60)))), 'fan-no-request');
  check(r.state === 'opportunity' && !/Not seen/.test(r.sentence), '5: a run in the last days stays an opportunity: ' + r.state);
  // 6. water judged as air
  const plantUnit = unit('Hot Water System', [pt('Supply Temp', 10, () => 187, 5), pt('Return Temp', 10, () => 160, 5), pt('Boiler 1 Entering Temp', 10, () => 190, 5), pt('Firing Rate', 10, () => 300, 5)]);
  r = find(run(plantUnit), 'value-impossible');
  check(r.state === 'ok', '6: a hot water plant at 187F and a firing rate of 300 are possible: ' + r.state + ' ' + r.sentence);
  r = find(run(unit('Hot Water Plant B', [pt('Boiler 2 Leaving Temp', 10, () => 190, 5)])), 'value-impossible');
  check(!r || r.state === 'ok', '6: a boiler leaving temperature of 190F is a water temperature: ' + (r && r.state));
  r = find(run(unit('AHU-9', [pt('Supply Fan Status', 10, ON, 5, true), pt('Supply Air Temperature', 10, () => 165, 5)])), 'value-impossible');
  check(r.state === 'ok', '6: a gas furnace supply air of 165F is possible: ' + r.state);
  r = find(run(unit('AHU-9', [pt('Supply Fan Status', 10, ON, 5, true), pt('Supply Air Temperature', 10, () => 300, 5)])), 'value-impossible');
  check(r.state === 'check', '6: a supply air of 300F is not possible: ' + r.state);
  r = find(run(unit('AHU-9', [pt('Supply Fan Status', 10, ON, 5, true), pt('Zone Temp', 10, () => 200, 5)])), 'value-impossible');
  check(r.state === 'check', '6: a zone air temperature of 200F is not possible: ' + r.state);
  // 7. many short runs or short cycles: one result per point
  const manyShort = [];
  for (let i = 0; i < 400; i++) manyShort.push([START + i * 20 * 60000, 0.5]);
  const manyUnit = unit('RTU-6', [runsPoint('Cooling Stage 1', 10, manyShort)]);
  let rs = run(manyUnit).filter((x) => x.id === 'chatter' || x.id === 'short-cycles');
  check(rs.length === 1 && rs[0].id === 'chatter' && rs[0].title === 'Many runs shorter than 1 minute' && rs[0].state === 'check', '7: 400 runs of 30 seconds: only the check "Many runs shorter than 1 minute": ' + rs.map((x) => x.id + ' ' + x.title).join(', '));
  const cycles = [];
  for (let i = 0; i < 400; i++) cycles.push([START + i * 30 * 60000, i % 4 === 0 ? 0.5 : 9]);
  rs = run(unit('RTU-6', [runsPoint('Cooling Stage 1', 10, cycles)])).filter((x) => x.id === 'chatter' || x.id === 'short-cycles');
  check(rs.length === 1 && rs[0].id === 'short-cycles' && rs[0].state === 'opportunity' && rs[0].numbers.some((x) => x.label === 'Runs under 1 minute'), '7: 400 runs of 9 minutes with a quarter under a minute: only short cycles, with the runs under 1 minute in its numbers: ' + rs.map((x) => x.id).join(', '));
  // 8. a heat pump: the compressor is no cooling point
  const cold = pt('Outside Air Temperature', 20, () => 20, 5);
  const compressorHeat = unit('FU-3', [pt('Supply Fan Status', 20, ON, 5, true), pt('Compressor Enable', 20, ON, 5, true), pt('Reversing Valve', 20, () => 1, 5, true), cold]);
  check(!find(run(compressorHeat), 'cooling-cold-weather') && TC.roleOf('Compressor Enable') === 'compressor', '8: a compressor below 40F outdoor in a unit with a reversing valve is heating, not cooling');
  r = find(run(unit('FU-3', [pt('Supply Fan Status', 20, ON, 5, true), pt('Compressor Enable', 20, ON, 5, true), cold])), 'cooling-cold-weather');
  check(r && r.state === 'check', '8: the same compressor with no reversing valve is a cooling point: ' + (r && r.state));
  r = find(run(unit('FU-3', [pt('Supply Fan Status', 20, ON, 5, true), unocc(20), pt('Compressor Enable', 20, ON, 5, true), pt('Reversing Valve', 20, () => 1, 5, true)].concat(zoneOk(20)))), 'fan-no-request');
  check(r.state === 'ok', '8: a running compressor counts as "asked" in fan-no-request: ' + r.state);
  rs = run(unit('FU-3', [runsPoint('Compressor Enable', 10, cycles), pt('Reversing Valve', 10, () => 1, 5, true)])).filter((x) => x.id === 'short-cycles');
  check(rs.length === 1, '8: the compressor is still judged for short cycles');
  // 9. fan status and enable: single 15 minute cells are not counted
  const enable = pt('Supply Fan Enable', 20, ON, 5, true);
  const quarter = [];
  for (let d = 0; d < 20; d++) for (let h = 0; h < 24; h++) quarter.push([START + d * DAY + h * HOUR, 45]);
  r = find(run(unit('AHU-4', [enable, runsPoint('Supply Fan Status', 20, quarter)])), 'fan-status-enable');
  check(r.state === 'ok', '9: the status follows the enable except for 15 minutes after each start: ' + r.state + ' ' + r.hours);
  // the fan starts every 15 minutes on the clock and the status comes one minute after the enable (and goes one minute after it): never one hour of difference
  const starts = [];
  for (let m = 0; m < 20 * 24 * 4; m++) starts.push(START + m * 15 * 60000);
  const flips = (delay) => ({ kind: { id: 'onoff', binary: true }, t: [].concat(...starts.map((s) => [s + delay, s + delay + 5 * 60000])), y: [].concat(...starts.map(() => [1, 0])) });
  r = find(run(unit('AHU-4', [Object.assign({ name: 'Supply Fan Enable' }, flips(0)), Object.assign({ name: 'Supply Fan Status' }, flips(60000))])), 'fan-status-enable');
  check(r.state === 'ok' && r.hours === 0, '9: a status one minute after the enable at every start is no difference: ' + r.state + ' ' + r.hours);
  const longOff = [];
  for (let d = 0; d < 20; d++) longOff.push([START + d * DAY + 8 * HOUR, 12 * 60]);
  r = find(run(unit('AHU-4', [enable, runsPoint('Supply Fan Status', 20, longOff)])), 'fan-status-enable');
  check(r.state === 'check' && /1 hour or more/.test(r.formula) && /1 hour or more/.test(r.limitText), '9: 12 hours a day with the status off while the enable is on: a check, the limit says periods of 1 hour or more: ' + r.state);
  // 10. supply air not reached: only the side the unit can work on
  const spFan = pt('Supply Fan Status', 10, ON, 5, true);
  const hotAir = [spFan, pt('Supply Air Temperature', 10, () => 70, 5), pt('Supply Air Temperature Set Point', 10, () => 55, 5)];
  r = find(run(unit('MUA-2', hotAir.concat([pt('Heating Valve', 10, () => 0, 5)]))), 'supply-not-reached');
  check(r.state === 'ok', '10: heating only: 15F above the set point in summer is normal: ' + r.state);
  r = find(run(unit('MUA-2', hotAir.concat([pt('Cooling Valve', 10, () => 0, 5)]))), 'supply-not-reached');
  check(r.state === 'check' && /above/.test(r.sentence), '10: with a cooling point the same samples are a check: ' + r.state);
  r = find(run(unit('AHU-6', [spFan, pt('Supply Air Temperature', 10, () => 40, 5), pt('Supply Air Temperature Set Point', 10, () => 55, 5), pt('Heating Valve', 10, () => 0, 5)])), 'supply-not-reached');
  check(r.state === 'check' && /15\.?\d*\u00B0F below it/.test(r.sentence) && !/-\d/.test(r.sentence), '10: below the set point with a heating point: the distance is positive in the sentence: ' + r.sentence);
  check(/cooling point/.test(r.limitText) && /heating point/.test(r.limitText), '10: the limit text says which side counts');
  // 11. chilled water: a check with the question; hot water an opportunity
  const outdoorSwing = pt('Outside Air Temperature', 20, (h) => 20 + 70 * ((h / 24) % 20) / 20, 60);
  r = find(run(unit('Chilled Water System', [pt('Chilled Water Supply Temperature', 20, () => 44, 60), outdoorSwing])), 'chw-no-reset');
  check(r.state === 'check' && /chiller or a free cooling heat exchanger/.test(r.sentence), '11: chilled water at 44F over all weather: a check with the question: ' + r.state);
  r = find(run(unit('Hot Water System', [pt('Hot Water Supply Temperature', 20, () => 170, 60), outdoorSwing])), 'hw-no-reset');
  check(r.state === 'opportunity', '11: hot water that does not reset stays an opportunity: ' + r.state);
  // 12. outside air share: every median above the limit is an opportunity, one of two a check
  const oaUnit = (hotMixed) => unit('AHU-1', [pt('Supply Fan Status', 20, ON, 5, true), pt('Return Air Temperature', 20, () => 75, 5), pt('Outside Air Temperature', 20, (h) => (Math.floor(h / 24) % 2 ? 90 : 30), 5), pt('Mixed Air Temperature', 20, (h) => (Math.floor(h / 24) % 2 ? hotMixed : 36), 5)]);
  r = find(run(oaUnit(85)), 'oa-share-high');
  check(r.state === 'opportunity', '12: cold share 87% and hot share 67%: both above 50%, an opportunity: ' + r.state + ' ' + r.sentence);
  r = find(run(oaUnit(76)), 'oa-share-high');
  check(r.state === 'check' && /do not agree/.test(r.sentence), '12: cold share above, hot share low: a check that says the two do not agree: ' + r.state + ' ' + r.sentence);
  // 13. samples-missing is its own group and not for on/off, set point, stage, status, enable
  const holed = (name, binary) => {
    const base = pt(name, 20, () => 55, 5, binary);
    const keepIndex = base.t.map((x, i) => i).filter((i) => base.t[i] < START + 3 * DAY || base.t[i] > START + 12 * DAY);
    return { name, kind: base.kind, t: keepIndex.map((i) => base.t[i]), y: keepIndex.map((i) => base.y[i]) };
  };
  r = find(run(unit('AHU-9', [pt('Supply Fan Status', 20, ON, 5, true), holed('Supply Air Temperature')])), 'samples-missing');
  check(r.state === 'check' && r.group === 'data', '13: a steady analog point with a 9 day hole: group data: ' + r.state + ' ' + r.group);
  r = find(run(unit('AHU-9', [pt('Supply Fan Status', 20, ON, 5, true), holed('Heating Stage 1', true), holed('Supply Air Temperature Set Point'), holed('Supply Fan Enable', true)])), 'samples-missing');
  check(!r || r.state !== 'check', '13: a stage, a set point and an enable with holes are no gap: ' + (r && r.state + ' ' + r.sentence));
  check(!run(unit('AHU-9', [pt('Supply Fan Status', 20, ON, 5, true), holed('Supply Air Temperature')])).some((x) => x.id === 'samples-missing' && x.group !== 'data'), '13: the result never has the group fault');
  // 14f. peers are compared with the same basis only
  check(TC.peerSummary(unit('RTU-1', [pt('Supply Fan Status', 20, ON, 5, true)])).basis === 'fan status' && TC.peerSummary(unit('RTU-1', [pt('Scheduled Occupied', 20, ON, 60, true)])).basis === 'occupied' && TC.peerSummary(unit('RTU-1', [pt('Supply Fan Enable', 20, ON, 5, true)])).basis === 'command', '14f: peerSummary says its basis');
  const basisUnit = unit('RTU-1', [pt('Supply Fan Status', 30, ON, 5, true)], { peers: [1, 2, 3].map((n) => ({ name: 'RTU-' + (n + 1), family: 'RTU', basis: 'occupied', hoursPerWeek: 40, from: 'Scheduled Occupied' })) });
  check(!find(run(basisUnit), 'hours-vs-peers'), '14f: fan hours are not compared with occupied hours');
  basisUnit.peers.forEach((p) => (p.basis = 'fan status'));
  check(find(run(basisUnit), 'hours-vs-peers') && find(run(basisUnit), 'hours-vs-peers').state === 'opportunity', '14f: the same basis is compared');
  // 14d. the box sentence has a full stop before the air handler text
  const boxResults = run(unit('VAV-1', [pt('Zone Temp', 10, () => 72, 5), pt('Damper Position', 10, () => 40, 5), pt('Flow Input', 10, () => 0, 5), pt('Zone Airflow Set Point', 10, () => 300, 5)]));
  check(boxResults.filter((x) => /Air handler not linked/.test(x.sentence)).every((x) => /\. Air handler not linked/.test(x.sentence)), '14d: ". " before "Air handler not linked"');
}

console.log('trend-checks: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
