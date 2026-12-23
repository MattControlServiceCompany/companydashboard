// app/trend-templates.js
//
// The templates of the Trend Graphs (backlog 5e6f2da2): a template is a list of SLOTS. A slot says what a point must be (its pane kind, its measure, its
// subject, a word of its name); the slot tests read what btGraphKind / emClassifyPoint already say about the point (app/bas-trends.js, app/equipment-matrix.js):
// kind = { id, setpoint, group, measure, subject, words }. No second name matcher is here. A slot finds every point of the unit that fits it, or none;
// a point that fits no slot is never ticked in its place (the point stays in Select).
// Pure: it reads the points it is given and writes nothing. Browser script and CommonJS module (tested by tools/test-trend-templates-pure-2026-12-23.js).
//
// A point here is { name, kind } (the point of the graph state of app/bas-trends.js). A unit here is { unitKey, label, points }.
(function (root) {
  'use strict';

  var PUMP_SUBJECTS = ['hwPump', 'chwPump', 'cwPump', 'pump'];
  var LOOP_SUBJECTS = ['', 'hwLoop', 'chwLoop']; // a differential pressure of the water loop (a pump or a chiller has its own)

  // A test = AND of its fields; a slot passes when ANY of its tests passes. kind: pane kind ids; group: the pane group of the kind; measure, subject: what
  // emClassifyPoint says ('' = no subject); words / notWords: a word test on the words of the name (lower case).
  var SLOTS = {
    zoneTemp: { label: 'zone temperature', tests: [{ kind: ['zone'], setpoint: false }] },
    heatSp: { label: 'heating set point', tests: [{ kind: ['zone'], setpoint: true, subject: ['heatingCoil'] }] },
    coolSp: { label: 'cooling set point', tests: [{ kind: ['zone'], setpoint: true, subject: ['coolingCoil'] }] },
    dischargeTemp: { label: 'discharge air temperature', tests: [{ kind: ['supply'], setpoint: false }] },
    dischargeSp: { label: 'discharge air set point', tests: [{ kind: ['supply'], setpoint: true }] },
    supplyTemp: { label: 'supply air temperature', tests: [{ kind: ['supply'], setpoint: false }] },
    supplySp: { label: 'supply air set point', tests: [{ kind: ['supply'], setpoint: true }] },
    airflow: { label: 'airflow', tests: [{ kind: ['flow'], setpoint: false, group: ['main', 'sf'] }] },
    airflowSp: { label: 'airflow set point', tests: [{ kind: ['flow'], setpoint: true, group: ['main', 'sf'] }] },
    // a damper that stays at 0 (or is only open and closed) is an on/off lane on the graph: it is still the damper of the unit
    damper: { label: 'damper', tests: [{ kind: ['percent', 'onoff'], subject: ['damper'] }] },
    heatValve: {
      label: 'heating valve',
      tests: [
        { subject: ['heatingCoil'], measure: ['position', 'command'], words: /\bvalve\b/, notWords: /isolation|bypass/ },
        { measure: ['position', 'command'], words: /\b(?:hot water|hw|heating water)\b.*\bvalve\b/ },
      ],
    },
    heatActuator: {
      label: 'heating valve or stages',
      tests: [
        { subject: ['heatingCoil'], measure: ['position', 'command'], words: /\bvalve\b/, notWords: /isolation|bypass/ },
        { measure: ['position', 'command'], words: /\b(?:hot water|hw|heating water)\b.*\bvalve\b/ },
        { subject: ['heatingCoil'], measure: ['command'], words: /\bstage\b/ },
      ],
    },
    coolActuator: {
      label: 'cooling valve or stages',
      tests: [
        { subject: ['coolingCoil'], measure: ['position', 'command'], words: /\bvalve\b/, notWords: /isolation|bypass/ },
        { subject: ['coolingCoil'], measure: ['command'], words: /\bstage\b/ },
      ],
    },
    heatLoop: { label: 'heating loop', tests: [{ subject: ['heatingCoil'], words: /\bloop\b/ }] },
    coolLoop: { label: 'cooling loop', tests: [{ subject: ['coolingCoil'], words: /\bloop\b/ }] },
    co2: { label: 'CO2', tests: [{ kind: ['co2'], setpoint: false }] },
    co2Sp: { label: 'CO2 set point', tests: [{ kind: ['co2'], setpoint: true }] },
    oaDamper: { label: 'outside air damper', tests: [{ kind: ['percent', 'onoff'], subject: ['oaDamper'], notMeasure: ['enable'] }] },
    oaFlow: { label: 'outside airflow', tests: [{ kind: ['flow'], setpoint: false, group: ['oa'] }] },
    oaTemp: { label: 'outside air temperature', tests: [{ measure: ['temperature'], setpoint: false, subject: ['outdoorAir'] }] },
    returnTemp: { label: 'return air temperature', tests: [{ kind: ['airtemp'], measure: ['temperature'], subject: ['returnAir'] }] },
    mixedTemp: { label: 'mixed air temperature', tests: [{ measure: ['temperature'], subject: ['mixedAir'] }] },
    ductStatic: { label: 'duct static pressure', tests: [{ kind: ['static'], setpoint: false, group: ['sup'] }] },
    ductStaticSp: { label: 'duct static set point', tests: [{ kind: ['static'], setpoint: true, group: ['sup'] }] },
    fanStatus: { label: 'fan status', tests: [{ subject: ['supplyFan'], measure: ['status'] }] },
    anyFanStatus: { label: 'fan status', tests: [{ subject: ['supplyFan', 'returnFan', 'exhaustFan', 'reliefFan'], measure: ['status'] }] },
    fanEnable: { label: 'fan enable', tests: [{ subject: ['supplyFan'], measure: ['enable'] }] },
    fanSpeed: { label: 'fan speed', tests: [{ subject: ['supplyFan'], kind: ['speed'], measure: ['speed', 'command'] }] },
    zoneRequests: { label: 'zone requests', tests: [{ measure: ['request'] }] },
    waterSupply: {
      label: 'supply temperature',
      tests: [
        { kind: ['water'], setpoint: false, measure: ['temperature'], words: /\b(?:supply|leaving)\b/ },
        { subject: ['boiler', 'chiller'], setpoint: false, measure: ['temperature'], words: /\bleaving\b/ },
      ],
    },
    waterSupplySp: { label: 'supply set point', tests: [{ kind: ['water'], setpoint: true }] },
    waterReturn: {
      label: 'return temperature',
      tests: [
        { kind: ['water'], setpoint: false, measure: ['temperature'], words: /\b(?:return|entering)\b/ },
        { subject: ['boiler', 'chiller'], setpoint: false, measure: ['temperature'], words: /\bentering\b/ },
      ],
    },
    pumpStatus: { label: 'pump status', tests: [{ subject: PUMP_SUBJECTS, measure: ['status'] }] },
    pumpSpeed: { label: 'pump speed', tests: [{ subject: PUMP_SUBJECTS, measure: ['speed'] }] },
    plantStatus: { label: 'boiler or chiller status', tests: [{ subject: ['boiler', 'chiller'], measure: ['status'] }] },
    diffPressure: { label: 'differential pressure', tests: [{ kind: ['pressure'], setpoint: false, subject: LOOP_SUBJECTS }] },
    diffPressureSp: { label: 'differential pressure set point', tests: [{ kind: ['pressure'], setpoint: true, subject: LOOP_SUBJECTS }] },
  };

  // One unit: the slots in the order of the list; anchors: a template with no point for any of its anchors is grey; noPoint: the word of the reason.
  var UNIT_TEMPLATES = [
    { id: 'zone-control', group: 'unit', label: 'Zone temperature control', noPoint: 'zone temperature', anchors: ['zoneTemp'],
      slots: ['zoneTemp', 'heatSp', 'coolSp', 'dischargeTemp', 'dischargeSp', 'airflow', 'airflowSp', 'damper', 'heatActuator', 'heatLoop', 'coolLoop'] },
    { id: 'heating-check', group: 'unit', label: 'Heating check', noPoint: 'heating', anchors: ['heatSp', 'dischargeSp', 'heatLoop', 'heatActuator'],
      slots: ['zoneTemp', 'heatSp', 'dischargeTemp', 'dischargeSp', 'heatLoop', 'heatActuator', 'airflow'] },
    { id: 'cooling-check', group: 'unit', label: 'Cooling check', noPoint: 'cooling', anchors: ['coolSp', 'coolLoop', 'damper'],
      slots: ['zoneTemp', 'coolSp', 'damper', 'airflow', 'airflowSp', 'coolLoop', 'dischargeTemp'] },
    { id: 'air-quality', group: 'unit', label: 'Air quality', noPoint: 'CO2', anchors: ['co2'],
      slots: ['co2', 'co2Sp', 'airflow', 'oaDamper', 'oaFlow'] },
    { id: 'air-handler', group: 'unit', label: 'Air handler overview', noPoint: 'air handler', anchors: ['returnTemp', 'mixedTemp', 'ductStatic', 'fanStatus'],
      slots: ['supplyTemp', 'supplySp', 'returnTemp', 'mixedTemp', 'oaTemp', 'ductStatic', 'ductStaticSp', 'fanStatus', 'fanSpeed', 'heatActuator', 'coolActuator'] },
    { id: 'economizer', group: 'unit', label: 'Economizer check', noPoint: 'economizer', anchors: ['oaDamper', 'mixedTemp'],
      slots: ['oaTemp', 'returnTemp', 'mixedTemp', 'supplyTemp', 'oaDamper', 'coolActuator', 'fanStatus'] },
    { id: 'fan-static', group: 'unit', label: 'Fan and static pressure', noPoint: 'fan or static pressure', anchors: ['fanStatus', 'fanSpeed', 'ductStatic'],
      slots: ['fanStatus', 'fanEnable', 'fanSpeed', 'ductStatic', 'ductStaticSp', 'zoneRequests'] },
    { id: 'plant', group: 'unit', label: 'Hot water / chilled water plant', noPoint: 'plant', anchors: ['waterSupply', 'waterReturn', 'pumpStatus', 'plantStatus', 'diffPressure'],
      slots: ['waterSupply', 'waterSupplySp', 'waterReturn', 'oaTemp', 'pumpStatus', 'pumpSpeed', 'plantStatus', 'diffPressure', 'diffPressureSp'] },
  ];

  // Many units: the units of a scope (a building, an area). need: the slot a unit must have to count "with this point"; unitKinds: only units of these kinds count.
  var MANY_TEMPLATES = [
    { id: 'all-zone-temps', group: 'many', label: 'All zone temperatures', noPoint: 'zone temperature', need: 'zoneTemp', slots: ['zoneTemp'], commonScale: true },
    { id: 'zone-with-setpoints', group: 'many', label: 'Zone temperature with set points, one pane per zone', noPoint: 'zone temperature', need: 'zoneTemp', slots: ['zoneTemp', 'heatSp', 'coolSp'], layout: 'perUnit' },
    { id: 'all-airflows', group: 'many', label: 'All airflows', noPoint: 'airflow', need: 'airflow', slots: ['airflow'] },
    { id: 'all-dampers', group: 'many', label: 'All dampers', noPoint: 'damper', need: 'damper', slots: ['damper'] },
    { id: 'all-heating-valves', group: 'many', label: 'All heating valves', noPoint: 'heating valve', need: 'heatValve', slots: ['heatValve'] },
    { id: 'all-discharge-temps', group: 'many', label: 'All discharge air temperatures', noPoint: 'discharge air temperature', need: 'dischargeTemp', slots: ['dischargeTemp'], unitKinds: ['box'] },
    { id: 'all-co2', group: 'many', label: 'All CO2', noPoint: 'CO2', need: 'co2', slots: ['co2'] },
    { id: 'all-supply-temps', group: 'many', label: 'All supply air temperatures of the air handlers and rooftop units', noPoint: 'supply air temperature', need: 'supplyTemp', slots: ['supplyTemp'], unitKinds: ['air'] },
    { id: 'all-fan-status', group: 'many', label: 'All fan status', noPoint: 'fan status', need: 'anyFanStatus', slots: ['anyFanStatus'] },
  ];

  function inList(list, value) {
    return list.indexOf(value) >= 0;
  }

  function testPasses(test, kind) {
    if (!kind) return false;
    var subject = kind.subject || '';
    var words = kind.words || '';
    if (test.kind && !inList(test.kind, kind.id)) return false;
    if (test.setpoint !== undefined && !!kind.setpoint !== test.setpoint) return false;
    if (test.group && !inList(test.group, kind.group)) return false;
    if (test.measure && !inList(test.measure, kind.measure)) return false;
    if (test.notMeasure && inList(test.notMeasure, kind.measure)) return false;
    if (test.subject && !inList(test.subject, subject)) return false;
    if (test.words && !test.words.test(words)) return false;
    if (test.notWords && test.notWords.test(words)) return false;
    return true;
  }

  /** True when the point (its kind from btGraphKind) fits the slot. */
  function matchSlot(slotId, point) {
    var slot = SLOTS[slotId];
    if (!slot || !point) return false;
    for (var i = 0; i < slot.tests.length; i++) if (testPasses(slot.tests[i], point.kind)) return true;
    return false;
  }

  function findTemplate(id) {
    var all = UNIT_TEMPLATES.concat(MANY_TEMPLATES);
    for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
    return null;
  }

  /**
   * What a unit template finds in the points of ONE unit: { found: [{ slot, label, points }], missing: [label], points, foundCount, slotCount, enabled, reason }.
   * points: the points in the order of the slots, each once. A slot with no point is in "missing": no other point stands in for it.
   */
  function pickUnit(template, points) {
    var found = [];
    var missing = [];
    var flat = [];
    var seen = {};
    var anchorHit = false;
    template.slots.forEach(function (slotId) {
      var hits = points.filter(function (p) { return matchSlot(slotId, p); });
      if (!hits.length) {
        missing.push(SLOTS[slotId].label);
        return;
      }
      found.push({ slot: slotId, label: SLOTS[slotId].label, points: hits });
      if (inList(template.anchors, slotId)) anchorHit = true;
      hits.forEach(function (p) {
        if (!seen[p.key || p.name]) {
          seen[p.key || p.name] = true;
          flat.push(p);
        }
      });
    });
    return {
      found: found,
      missing: missing,
      points: flat,
      foundCount: found.length,
      slotCount: template.slots.length,
      enabled: anchorHit,
      reason: anchorHit ? '' : 'No ' + template.noPoint + ' point in this unit',
    };
  }

  /** "Heating check: 6 of 8 points. No point: discharge air set point." The count is slots (a slot with two points counts once). */
  function unitSummary(template, picked) {
    var text = template.label + ': ' + picked.foundCount + ' of ' + picked.slotCount + ' points.';
    if (picked.missing.length) text += ' No point: ' + picked.missing.join(', ') + '.';
    return text;
  }

  /**
   * The kind of a unit by its points and its name: 'air' (an air handler or a rooftop unit: it has a supply fan, a mixed or outside air damper, a duct
   * static pressure, or its name says AHU / RTU ...), 'plant' (a boiler, chiller, pump or water loop), 'box' (a zone unit), 'other'.
   */
  function unitKindOf(points, label) {
    var airSubjects = ['supplyFan', 'mixedAir', 'oaDamper', 'ductStatic', 'raDamper', 'returnFan', 'exhaustFan'];
    var plantSubjects = ['boiler', 'chiller', 'hwPump', 'chwPump', 'cwPump', 'pump', 'hwLoop', 'chwLoop', 'hwSupply', 'chwSupply'];
    var air = /\b(?:ahu|rtu|asu|doas|eru|hru|mau|erv)\b/i.test(String(label || ''));
    var plant = false;
    var box = false;
    points.forEach(function (p) {
      var kind = p.kind || {};
      if (inList(airSubjects, kind.subject || '')) air = true;
      if (inList(plantSubjects, kind.subject || '') || kind.id === 'water') plant = true;
      if (kind.id === 'zone' && !kind.setpoint) box = true;
      if (kind.id === 'flow' && (kind.subject === 'zone' || kind.subject === '')) box = box || kind.group === 'main';
      if (kind.id === 'percent' && kind.subject === 'damper') box = true;
    });
    if (air) return 'air';
    if (plant) return 'plant';
    if (box) return 'box';
    return 'other';
  }

  /**
   * What a many-unit template finds in a scope. units: [{ unitKey, label, points }] (the units of the scope, in the order of the tree).
   * { units: [{ unitKey, label, points }] (only the units that have a point), unitCount, withCount, withoutLabels, points }.
   * unitCount counts the units the template can apply to (its unit kinds); withCount those with a point of its "need" slot.
   */
  function pickMany(template, units) {
    var applicable = units.filter(function (unit) {
      return !template.unitKinds || inList(template.unitKinds, unitKindOf(unit.points, unit.label));
    });
    var withPoints = [];
    var withoutLabels = [];
    applicable.forEach(function (unit) {
      var hasNeed = unit.points.some(function (p) { return matchSlot(template.need, p); });
      var picked = [];
      var seen = {};
      if (hasNeed) {
        template.slots.forEach(function (slotId) {
          unit.points.forEach(function (p) {
            if (matchSlot(slotId, p) && !seen[p.key || p.name]) {
              seen[p.key || p.name] = true;
              picked.push(p);
            }
          });
        });
      }
      if (picked.length) withPoints.push({ unitKey: unit.unitKey, label: unit.label, points: picked });
      else withoutLabels.push(unit.label);
    });
    var flat = [];
    withPoints.forEach(function (unit) { flat = flat.concat(unit.points); });
    return { units: withPoints, unitCount: applicable.length, withCount: withPoints.length, withoutLabels: withoutLabels, points: flat };
  }

  /** The item note of a many-unit template in the menu: "12 units, 9 with this point", or the reason it is grey. */
  function manyAvailability(template, picked, scopeLabel) {
    var counts = picked.unitCount + (picked.unitCount === 1 ? ' unit, ' : ' units, ') + picked.withCount + ' with this point';
    return picked.withCount
      ? { enabled: true, note: counts, reason: '' }
      : { enabled: false, note: '', reason: 'No ' + template.noPoint + ' point in ' + (scopeLabel || 'this scope') };
  }

  /** The line above the graph for a many-unit template: what is shown, and the units that have no point. */
  function manySummary(template, picked, scopeLabel, from, to, total) {
    var text = template.label + ' in ' + scopeLabel + ': ';
    if (total > to - from + 1 || from > 1) text += (template.layout === 'perUnit' ? 'zones ' : 'points ') + from + ' to ' + to + ' of ' + total + '. ';
    else text += total + (total === 1 ? ' point. ' : ' points. ');
    text += picked.unitCount + (picked.unitCount === 1 ? ' unit' : ' units') + ', ' + picked.withCount + ' with this point.';
    return text;
  }

  // The ONE HTML escape: _escHtml (lib/formatting.js) in the page, the same function through require in node.
  function escapeHtml(text) {
    var escape = typeof _escHtml === 'function' ? _escHtml : require('../lib/formatting.js')._escHtml;
    return escape(text);
  }

  function itemHtml(item, activeId) {
    var disabled = !item.enabled;
    var note = disabled ? item.reason : item.note || '';
    return (
      '<button class="tg-tplitem' + (disabled ? ' tg-tpl-off' : '') + (item.id === activeId ? ' tg-tpl-on' : '') + '" type="button" role="menuitem" data-tpl="' + escapeHtml(item.id) + '"' +
      (disabled ? ' aria-disabled="true"' : '') + (item.id === activeId ? ' aria-current="true"' : '') + '>' +
      '<span class="tg-tpl-name">' + escapeHtml(item.label) + '</span>' +
      (note ? '<small class="tg-tpl-note">' + escapeHtml(note) + '</small>' : '') + '</button>'
    );
  }

  /**
   * The menu. model: { unit: { name, items: [{ id, label, enabled, note, reason }], canChange }, units: [{ key, name }] | null (the unit list while no unit is chosen),
   * unitSearch, many: { scopes: [{ id, label }], scopeId, items }, activeId }. All text is escaped here.
   */
  function menuHtml(model) {
    var html = '<div class="tg-tplhead">One unit</div>';
    if (model.unit) {
      html += '<div class="tg-tplunit"><span>' + escapeHtml(model.unit.name) + '</span>' + (model.unit.canChange ? ' <button class="tg-btn" type="button" id="tg-tpl-change">Change unit</button>' : '') + '</div>';
      html += '<div role="group" aria-label="One unit">' + model.unit.items.map(function (item) { return itemHtml(item, model.activeId); }).join('') + '</div>';
    } else {
      html += '<div class="tg-tplhint">Click a unit in the tree, or choose one here.</div>' +
        '<input type="text" id="tg-tpl-unitsearch" placeholder="Search units" aria-label="Search units" value="' + escapeHtml(model.unitSearch || '') + '" />' +
        '<div id="tg-tpl-units" role="group" aria-label="Units">' +
        (model.units.length
          ? model.units.map(function (unit) { return '<button class="tg-tplitem" type="button" role="menuitem" data-tplunit="' + escapeHtml(unit.key) + '"><span class="tg-tpl-name">' + escapeHtml(unit.name) + '</span></button>'; }).join('')
          : '<div class="tg-tplhint">No unit matches.</div>') +
        '</div>';
    }
    if (model.many) {
      html += '<div class="tg-tplhead">Many units</div>' +
        '<label class="tg-tplscope">In <select id="tg-tpl-scope" aria-label="Scope of the template">' +
        model.many.scopes.map(function (scope) { return '<option value="' + escapeHtml(scope.id) + '"' + (scope.id === model.many.scopeId ? ' selected' : '') + '>' + escapeHtml(scope.label) + '</option>'; }).join('') +
        '</select></label>' +
        '<div role="group" aria-label="Many units">' + model.many.items.map(function (item) { return itemHtml(item, model.activeId); }).join('') + '</div>';
    }
    return html;
  }

  var api = {
    SLOTS: SLOTS,
    UNIT_TEMPLATES: UNIT_TEMPLATES,
    MANY_TEMPLATES: MANY_TEMPLATES,
    findTemplate: findTemplate,
    matchSlot: matchSlot,
    pickUnit: pickUnit,
    unitSummary: unitSummary,
    unitKindOf: unitKindOf,
    pickMany: pickMany,
    manyAvailability: manyAvailability,
    manySummary: manySummary,
    menuHtml: menuHtml,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TrendTemplates = api;
})(typeof window !== 'undefined' ? window : this);
