// tools/test-trend-templates-pure-2026-12-23.js - the pure functions of app/trend-templates.js, with the REAL classifier of the site (emClassifyPoint,
// btGraphKind: cut out of the app files by tools/lib-trend-classifier-2026-12-23.js, no copy). Point names are the common names of a WebCTRL trend zip;
// the units are made up. Run: node tools/test-trend-templates-pure-2026-12-23.js
// With TT_INDEX_CSV=<index.csv of the trend zips> it also runs every template over every unit of the file and prints the table (nothing is written).
'use strict';
const fs = require('fs');
const path = require('path');
const TT = require('../app/trend-templates.js');
const { loadClassifier } = require('./lib-trend-classifier-2026-12-23.js');
const { btGraphKind } = loadClassifier();

let passed = 0;
let failed = 0;
function check(ok, label) {
  if (ok) passed++;
  else failed++;
  console.log((ok ? '  ok   ' : '  FAIL ') + label);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const unit = (unitKey, label, names) => ({ unitKey, label, points: names.map((name) => ({ key: unitKey + '|' + name, name, kind: btGraphKind(name, []) })) });
const found = (picked) => picked.points.map((p) => p.name);
const template = (id) => TT.findTemplate(id);

const BOX = unit('p|b|BOX-1', 'BOX-1', ['Heating Control Loop', 'Damper Position', 'Zone Airflow Set Point', 'Flow Input', 'Supply Temperature', 'Discharge Air Heating Setpoint', 'Zone Temp', 'Effective Cooling Setpoint', 'Effective Heating Setpoint', 'Zone Run Requests', 'Heating Stage 1', 'Cooling Control Loop', 'Zone CO2', 'Scheduled Occupied']);
const AHU = unit('p|b|AHU-A', 'AHU-A', ['Supply Fan Status', 'Supply Fan Enable', 'Heating Valve', 'Return Air Temperature', 'Supply Duct Static Set Point', 'Supply Fan VFD Speed', 'Supply Air Temperature', 'Mixed Air Temperature', 'Supply Duct Static Pressure', 'Outside Air Temperature', 'Cooling Valve', 'Outside Air Damper', 'Supply Air Temperature Set Point', 'Zone Supply Air Requests', 'Exhaust Duct Static Pressure', 'Exhaust Fan Status']);
const PLANT = unit('p|b|HWS-1', 'HWS-1', ['Hot Water Supply Temperature', 'Hot Water Supply Temperature Setpoint Trend', 'Hot Water Return Temperature', 'Boiler 1 Status', 'Boiler 2 Status', 'Hot Water Pump 1 Status', 'Hot Water Pump 1 Speed', 'Loop Dp', 'Loop Differential Pressure Setpoint Trend', 'Hot Water Pump 1 Amperage', 'Outside Air Temperature']);
const RTU = unit('p|b|RTU-2', 'RTU-2', ['Cooling Stage 1', 'Cooling Stage 2', 'Economizer Damper', 'Heating Stage 1', 'Mixed Air Temperature', 'Supply Air Temperature', 'Supply Fan Enable', 'Zone Temp', 'Heating Set Point', 'Cooling Set Point']);
const SOLO = unit('p|b|ZT-9', 'ZT-9', ['Zone Temp']);

console.log('[slots: what a point is]');
check(same(found(TT.pickUnit(template('zone-control'), BOX.points)), ['Zone Temp', 'Effective Heating Setpoint', 'Effective Cooling Setpoint', 'Supply Temperature', 'Discharge Air Heating Setpoint', 'Flow Input', 'Zone Airflow Set Point', 'Damper Position', 'Heating Stage 1', 'Heating Control Loop', 'Cooling Control Loop']), 'zone temperature control on a box: ' + found(TT.pickUnit(template('zone-control'), BOX.points)).join(', '));
const heating = TT.pickUnit(template('heating-check'), BOX.points);
check(heating.foundCount === 7 && heating.slotCount === 7 && !heating.missing.length && TT.unitSummary(template('heating-check'), heating) === 'Heating check: 7 of 7 points.', 'heating check on a box: ' + TT.unitSummary(template('heating-check'), heating));
const heatingRtu = TT.pickUnit(template('heating-check'), RTU.points);
check(heatingRtu.enabled && heatingRtu.missing.join(', ') === 'discharge air set point, heating loop, airflow' && /^Heating check: 4 of 7 points\. No point: discharge air set point, /.test(TT.unitSummary(template('heating-check'), heatingRtu)), 'a missing slot is named, nothing stands in for it: ' + TT.unitSummary(template('heating-check'), heatingRtu));
const cooling = TT.pickUnit(template('cooling-check'), BOX.points);
check(same(found(cooling), ['Zone Temp', 'Effective Cooling Setpoint', 'Damper Position', 'Flow Input', 'Zone Airflow Set Point', 'Cooling Control Loop', 'Supply Temperature']), 'cooling check on a box: ' + found(cooling).join(', '));
check(same(found(TT.pickUnit(template('air-quality'), BOX.points)), ['Flow Input', 'Zone CO2']) || same(found(TT.pickUnit(template('air-quality'), BOX.points)).sort(), ['Flow Input', 'Zone CO2']), 'air quality on a box: CO2 and the airflow (no CO2 set point, no outside air damper): ' + found(TT.pickUnit(template('air-quality'), BOX.points)).join(', '));
const ahuOverview = TT.pickUnit(template('air-handler'), AHU.points);
check(same(found(ahuOverview), ['Supply Air Temperature', 'Supply Air Temperature Set Point', 'Return Air Temperature', 'Mixed Air Temperature', 'Outside Air Temperature', 'Supply Duct Static Pressure', 'Supply Duct Static Set Point', 'Supply Fan Status', 'Supply Fan VFD Speed', 'Heating Valve', 'Cooling Valve']), 'air handler overview: ' + found(ahuOverview).join(', '));
check(!found(ahuOverview).includes('Exhaust Duct Static Pressure') && !found(ahuOverview).includes('Exhaust Fan Status'), 'the exhaust static pressure and the exhaust fan are not the supply points');
const econ = TT.pickUnit(template('economizer'), AHU.points);
check(same(found(econ), ['Outside Air Temperature', 'Return Air Temperature', 'Mixed Air Temperature', 'Supply Air Temperature', 'Outside Air Damper', 'Cooling Valve', 'Supply Fan Status']), 'economizer check: ' + found(econ).join(', '));
const econRtu = TT.pickUnit(template('economizer'), RTU.points);
check(found(econRtu).includes('Cooling Stage 1') && found(econRtu).includes('Cooling Stage 2') && !found(econRtu).includes('Heating Stage 1'), 'economizer on an RTU: the cooling stages are the cooling actuator, the heating stage is not');
check(found(econRtu).includes('Economizer Damper'), 'an economizer damper is the outside air damper');
// A damper whose samples are all 0 is drawn as an on/off lane: the templates must still find it (v494 said "No economizer point in this unit").
const point = (name, samples) => ({ key: 'q|' + name, name, kind: btGraphKind(name, samples) });
const closedRtu = [point('Economizer Damper', [0, 0, 0]), point('Supply Air Temperature', [55, 56]), point('Supply Fan Enable', [0, 1])];
check(closedRtu[0].kind.id === 'onoff' && TT.pickUnit(template('economizer'), closedRtu).enabled && found(TT.pickUnit(template('economizer'), closedRtu)).includes('Economizer Damper'), 'an economizer damper that stays at 0 is still found');
check(found(TT.pickUnit(template('cooling-check'), [point('Damper Position', [0, 0]), point('Damper Command', [0, 1])])).length === 2, 'a box damper that is only 0 and 1 is still the damper');
check(!TT.pickUnit(template('economizer'), [point('Economizer Enable', [0, 1])]).enabled, 'an economizer enable signal is not a damper');
check(found(TT.pickUnit(template('fan-static'), [point('Supply Fan Status', [0, 1]), point('Zone Heating Requests', [0, 1, 0])])).includes('Zone Heating Requests'), 'zone requests that are only 0 and 1 are still requests');
const fan = TT.pickUnit(template('fan-static'), AHU.points);
check(same(found(fan), ['Supply Fan Status', 'Supply Fan Enable', 'Supply Fan VFD Speed', 'Supply Duct Static Pressure', 'Supply Duct Static Set Point', 'Zone Supply Air Requests']), 'fan and static pressure: ' + found(fan).join(', '));
const plant = TT.pickUnit(template('plant'), PLANT.points);
check(same(found(plant), ['Hot Water Supply Temperature', 'Hot Water Supply Temperature Setpoint Trend', 'Hot Water Return Temperature', 'Outside Air Temperature', 'Hot Water Pump 1 Status', 'Hot Water Pump 1 Speed', 'Boiler 1 Status', 'Boiler 2 Status', 'Loop Dp', 'Loop Differential Pressure Setpoint Trend']), 'plant: ' + found(plant).join(', '));
check(!found(plant).includes('Hot Water Pump 1 Amperage'), 'a pump amperage is not a pump status');

console.log('[grey templates and their reason]');
const noCo2 = TT.pickUnit(template('air-quality'), AHU.points);
check(!noCo2.enabled && noCo2.reason === 'No CO2 point in this unit', 'no CO2 point: "' + noCo2.reason + '"');
check(TT.pickUnit(template('plant'), BOX.points).reason === 'No plant point in this unit', 'a box has no plant point: "' + TT.pickUnit(template('plant'), BOX.points).reason + '"');
check(!TT.pickUnit(template('heating-check'), SOLO.points).enabled, 'a unit with only a zone temperature: the heating check is grey (the zone temperature alone is no heating point)');
check(TT.pickUnit(template('zone-control'), SOLO.points).enabled, 'the zone temperature control works with the zone temperature alone');
check(!TT.pickUnit(template('air-handler'), BOX.points).enabled, 'a box with a supply (discharge) temperature is not an air handler');

console.log('[kind of a unit]');
check(TT.unitKindOf(BOX.points, BOX.label) === 'box' && TT.unitKindOf(AHU.points, AHU.label) === 'air' && TT.unitKindOf(PLANT.points, PLANT.label) === 'plant' && TT.unitKindOf(RTU.points, RTU.label) === 'air', 'box, air handler, plant, rooftop unit');
check(TT.unitKindOf(unit('x', 'RTU-9', ['Run Trend']).points, 'RTU-9') === 'air' && TT.unitKindOf(SOLO.points, SOLO.label) === 'box', 'the name RTU makes a unit an air unit; a zone temperature alone makes a box');

console.log('[many units]');
const units = [BOX, AHU, PLANT, RTU, SOLO];
let many = TT.pickMany(template('all-zone-temps'), units);
check(many.unitCount === 5 && many.withCount === 3 && many.points.length === 3 && same(many.withoutLabels, ['AHU-A', 'HWS-1']), 'all zone temperatures: 5 units, 3 with the point; units with none are named: ' + many.withoutLabels.join(', '));
check(TT.manyAvailability(template('all-zone-temps'), many, 'Synth Hall').note === '5 units, 3 with this point', 'the item note: "' + TT.manyAvailability(template('all-zone-temps'), many, 'Synth Hall').note + '"');
many = TT.pickMany(template('zone-with-setpoints'), units);
check(many.withCount === 3 && same(many.units[0].points.map((p) => p.name), ['Zone Temp', 'Effective Heating Setpoint', 'Effective Cooling Setpoint']) && same(many.units[1].points.map((p) => p.name), ['Zone Temp', 'Heating Set Point', 'Cooling Set Point']), 'zone temperature with set points: reading, heating, cooling per zone');
many = TT.pickMany(template('all-discharge-temps'), units);
check(many.unitCount === 2 && many.withCount === 1 && many.units[0].label === 'BOX-1', 'all discharge air temperatures counts the boxes only (' + many.unitCount + ' units, ' + many.withCount + ' with the point)');
many = TT.pickMany(template('all-supply-temps'), units);
check(many.unitCount === 2 && many.withCount === 2 && same(many.units.map((u) => u.label), ['AHU-A', 'RTU-2']), 'all supply air temperatures: the air handler and the rooftop unit');
many = TT.pickMany(template('all-fan-status'), units);
check(many.withCount === 1 && many.points.length === 2 && many.points.some((p) => p.name === 'Exhaust Fan Status'), 'all fan status: the supply and the exhaust fan of the air handler');
check(TT.pickMany(template('all-co2'), units).withCount === 1 && TT.pickMany(template('all-dampers'), units).withCount === 1 && TT.pickMany(template('all-airflows'), units).withCount === 1 && TT.pickMany(template('all-heating-valves'), units).withCount === 1, 'CO2, dampers, airflows and heating valves are each found once');
const none = TT.pickMany(template('all-co2'), [AHU, PLANT]);
check(!TT.manyAvailability(template('all-co2'), none, 'Synth Hall').enabled && TT.manyAvailability(template('all-co2'), none, 'Synth Hall').reason === 'No CO2 point in Synth Hall', 'grey: "' + TT.manyAvailability(template('all-co2'), none, 'Synth Hall').reason + '"');
check(TT.manySummary(template('all-zone-temps'), TT.pickMany(template('all-zone-temps'), units), 'Synth Hall', 1, 3, 3) === 'All zone temperatures in Synth Hall: 3 points. 5 units, 3 with this point.', 'the summary line: "' + TT.manySummary(template('all-zone-temps'), TT.pickMany(template('all-zone-temps'), units), 'Synth Hall', 1, 3, 3) + '"');

console.log('[menu text]');
const html = TT.menuHtml({
  activeId: 'plant',
  unit: { name: 'Area <5> / Room 101 - VAV-1', canChange: true, items: [{ id: 'unit-overview', label: 'Unit overview', enabled: true, note: '', reason: '' }, { id: 'air-quality', label: 'Air quality', enabled: false, note: '', reason: 'No CO2 point in this unit' }] },
  units: [],
  many: { scopes: [{ id: 'a', label: 'Synth Hall / Area 5' }], scopeId: 'a', items: [{ id: 'all-co2', label: 'All CO2', enabled: true, note: '3 units, 1 with this point', reason: '' }] },
});
check(html.indexOf('Area &lt;5&gt;') > 0 && html.indexOf('<5>') < 0, 'the unit name is escaped');
check(/aria-disabled="true"[^>]*>.*No CO2 point in this unit/.test(html.replace(/\n/g, '')), 'a grey template shows its reason and is aria-disabled');
check(html.indexOf('role="menuitem"') > 0 && html.indexOf('id="tg-tpl-scope"') > 0 && html.indexOf('One unit') > 0 && html.indexOf('Many units') > 0, 'the two groups and the scope list are in the menu');
check(!/#[0-9a-fA-F]{3,6}\b/.test(html) && !/style=/.test(html), 'no color and no inline style in the menu');
const picker = TT.menuHtml({ activeId: '', unit: null, units: [{ key: 'k', name: 'Room 1 - VAV-1' }], unitSearch: 'va', many: null });
check(picker.indexOf('id="tg-tpl-unitsearch"') > 0 && picker.indexOf('data-tplunit="k"') > 0 && picker.indexOf('Many units') < 0, 'no unit chosen: the search box and the unit list');

console.log('[all slots have a label, all templates name real slots]');
check(TT.UNIT_TEMPLATES.concat(TT.MANY_TEMPLATES).every((t) => t.slots.every((s) => TT.SLOTS[s] && TT.SLOTS[s].label) && (t.group === 'many' ? TT.SLOTS[t.need] : t.anchors.every((a) => t.slots.includes(a)))), 'every slot of every template exists; every anchor is one of its slots');
check(new Set(TT.UNIT_TEMPLATES.concat(TT.MANY_TEMPLATES).map((t) => t.id)).size === 17, '8 templates of one unit and 9 of many units, 17 ids');

if (process.env.TT_INDEX_CSV && fs.existsSync(process.env.TT_INDEX_CSV)) {
  console.log('[real names: ' + path.basename(process.env.TT_INDEX_CSV) + ']');
  const text = fs.readFileSync(process.env.TT_INDEX_CSV, 'utf8').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (ch !== '\r') cell += ch;
  }
  const head = rows.shift();
  const byUnit = {};
  rows.forEach((r) => {
    if (!r[head.indexOf('unit_path')]) return;
    const parts = r[head.indexOf('unit_path')].split(' / ').map((s) => s.trim());
    while (parts.length > 2 && /^(setpoint|zone temp|flow control)$/i.test(parts[parts.length - 1])) parts.pop();
    (byUnit[parts.join(' / ')] = byUnit[parts.join(' / ')] || []).push(r[head.indexOf('point')]);
  });
  const list = Object.keys(byUnit).map((key) => unit(key, key.split(' / ').pop(), byUnit[key]));
  const kinds = {};
  list.forEach((u) => { u.kind = TT.unitKindOf(u.points, u.label); kinds[u.kind] = (kinds[u.kind] || 0) + 1; });
  console.log('  units ' + list.length + ' ' + JSON.stringify(kinds));
  TT.UNIT_TEMPLATES.forEach((t) => {
    const cells = Object.keys(kinds).map((k) => {
      const of = list.filter((u) => u.kind === k);
      const on = of.filter((u) => TT.pickUnit(t, u.points).enabled).length;
      return k + ' ' + on + '/' + of.length;
    });
    console.log('  ' + t.label.padEnd(34) + cells.join(' | '));
  });
  TT.MANY_TEMPLATES.forEach((t) => {
    const p = TT.pickMany(t, list);
    console.log('  ' + t.label.slice(0, 60).padEnd(62) + p.unitCount + ' units, ' + p.withCount + ' with the point, ' + p.points.length + ' points');
  });
  check(list.length > 100, 'the file holds more than 100 units');
}

console.log('[trend templates pure] ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
