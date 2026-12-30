// app/trend-checks.js
//
// Fault detection and energy detection on the raw trend samples of ONE unit (the Trend Graphs page). Pure: no DOM, no storage, no network.
// Browser script and CommonJS module (like app/air-source.js). The page (app/bas-trends.js, "Faults and energy") gives the samples and shows the results.
//
// Input: one unit = {
//   name, isBox (optional),
//   points: [{ name, kind: { id, setpoint, binary } (from btGraphKind; optional), t: [epoch ms], y: [number] }],
//   outdoor: { t, y, from: 'text that says which point' } | null   the outdoor air of the building when the unit has no own point,
//   link: { name, fan: { t, y } | null } | null                      the confirmed air handler of a VAV box (btAirLinkOf); null = not known,
//   peers: [{ name, family, fanShare, occupiedHoursPerWeek }]         the other units of the building (peerSummary), optional
// }
// Output: a list of results { id, group: 'fault' | 'energy', state: 'opportunity' | 'check' | 'ok' | 'no-point' | 'too-short', title, sentence,
//   numbers: [{ label, value, unit }], formula, hours, periodStart, periodEnd, showFrom, showTo, pointNames, limitText }.
//
// The words: "Opportunity" for energy, "Check" for a fault that needs a look. A cause is never stated. No dollar number. No kWh number unless a kW point
// is in the data (then hours x measured kW, labeled "Measured kW"). A serving unit (air handler, rooftop unit, plant) has no schedule: it runs on requests.
//
// Time rules: an on/off point, a status, a stage and an enable hold the last value until the next sample. Another point holds one sample as long as the line
// of the graph does (point.gap, worked out by btGraphGapLimit in app/bas-trends.js; 25 hours when the caller gives no gap). A time with no data is not
// counted and is shown as "N hours with no data".
// Every limit is in LIMITS below (one table). A limit that exists in app/bas-trends.js (BT_*) is read from there when the page has it.
(function (root) {
  'use strict';

  var HOUR = 3600000;
  var DAY = 86400000;
  var STEP_MS = 300000; // the grid of the checks: 5 minutes
  var MAX_CELLS = 36000; // a year at 5 minutes would be 105,120 cells: longer data uses a grid of 10 minutes or more, so that no step of a rule takes long

  // ---- THE LIMITS: one table, each with its plain words. value = the number; text = what the page says. ---------------------------------------------
  var LIMITS = {
    minDays: { value: 3, text: 'A check needs at least 3 days of samples with all of its points' },
    valveOpen: { value: 10, text: 'A valve counts as open above 10% (the limit of the daily check)', bt: 'BT_SHC_THRESHOLD' },
    stageOn: { value: 0.5, text: 'A stage or status counts as on above 0.5' },
    preheatLockoutF: { value: 40, text: 'A preheat valve below 40\u00B0F outdoor is not a result (it protects the coil)' },
    minHours: { value: 24, text: 'Fewer than 24 hours are not listed' },
    heatCoolMinShare: { value: 0.02, text: 'Heating and cooling at the same time is listed when it is 2% of the fan hours or more' },
    nightStartHour: { value: 22, text: 'Without an occupied point, only the night hours are judged: from 22:00 local time' },
    nightEndHour: { value: 5, text: 'Without an occupied point, only the night hours are judged: until 05:00 local time' },
    runMinHours: { value: 1, text: 'Only runs of 1 hour or more are counted (the normal fan overrun after a stage is shorter)' },
    notSeenDays: { value: 30, text: 'A result is only a check when its last run is more than 30 days before the end of the unit data' },
    airSupplyHighF: { value: 250, text: 'A supply air temperature is possible up to 250\u00B0F (a gas furnace reaches 165\u00B0F)' },
    freeCoolingDeltaF: { value: 3, text: 'Free cooling is possible when the outdoor air is at least 3\u00B0F cooler than the return air' },
    freeCoolingDamperAboveMin: { value: 10, text: 'The outside air damper is "at its minimum" when it is within 10 percentage points of its lowest position' },
    freeCoolingDamperMaxPct: { value: 40, text: 'The outside air damper counts as at its minimum only when it is at or below 40%' },
    freeCoolingMinOutdoorF: { value: 35, text: 'Free cooling is counted only above 35\u00B0F outdoor' },
    oaMinDifferenceF: { value: 10, text: 'The outside air share is worked out only when return and outdoor air differ by 10\u00B0F or more' },
    oaShareLimit: { value: 0.5, text: 'The outside air share is much higher than needed when its median is above 50% in cold (below 40\u00B0F) or hot (above 80\u00B0F) weather' },
    oaColdF: { value: 40, text: 'Cold weather: below 40\u00B0F outdoor' },
    oaHotF: { value: 80, text: 'Hot weather: above 80\u00B0F outdoor' },
    mixedOffsetF: { value: 3, text: 'The mixed air sensor is checked first: with the fan on and every valve at 0, supply air that differs from mixed air by 3\u00B0F or more points to a sensor to look at' },
    resetFlatF: { value: 4, text: 'A set point does not reset when it stays within 4\u00B0F for the whole period (the limit of the daily check)', bt: 'BT_SAT_RANGE_FAIL' },
    staticFlatInWc: { value: 0.1, text: 'A static pressure set point does not reset when it stays within 0.1 inWC for the whole period (the limit of the daily check)', bt: 'BT_DSP_RANGE_FAIL' },
    waterResetBandF: { value: 15, text: 'Water temperature does not reset when the supply stays within 15\u00B0F while the outdoor temperature moves 30\u00B0F or more' },
    waterOutdoorRangeF: { value: 30, text: 'A reset is judged only over an outdoor range of 30\u00B0F or more' },
    waterWarmF: { value: 65, text: 'Warm weather for a hot water supply: outdoor above 65\u00B0F' },
    heatPlantWarmF: { value: 65, text: 'A heating plant runs in warm weather when it is on above 65\u00B0F outdoor' },
    coolPlantColdF: { value: 40, text: 'A cooling plant or compressor runs in cold weather when it is on below 40\u00B0F outdoor' },
    snowMeltF: { value: 35, text: 'Snow melt runs above freezing when it is on above 35\u00B0F outdoor' },
    cycleMedianMin: { value: 11, text: 'Short cycles: the median run is 11 minutes or less' },
    cycleStartsPerDay: { value: 6, text: 'Short cycles: at least 6 starts a day on average' },
    cycleMinStarts: { value: 100, text: 'Short cycles: at least 100 starts in the period' },
    chatterRunSec: { value: 60, text: 'Many short runs: runs shorter than 60 seconds' },
    chatterMinRuns: { value: 200, text: 'Many short runs: at least 200 runs shorter than 60 seconds' },
    chatterShare: { value: 0.5, text: 'Many short runs is the result when half of the runs or more are shorter than 60 seconds; otherwise the result is short cycles' },
    deltaTHotF: { value: 10, text: 'Low hot water temperature difference: supply minus return under 10\u00B0F while the pump runs (outdoor below 50\u00B0F)' },
    deltaTChilledF: { value: 5, text: 'Low chilled water temperature difference: return minus supply under 5\u00B0F while the pump runs (outdoor above 65\u00B0F)' },
    sideOfSetpoint: { value: 1, text: 'Supply air above its set point counts only when the unit has a cooling point; below only when it has a heating point' },
    satDeviationF: { value: 5, text: 'Supply air is away from its set point above 5\u00B0F (the limit of the daily check)', bt: 'BT_SAT_DEV_THRESHOLD' },
    zoneDeviationF: { value: 3, text: 'A zone is outside its heating or cooling set point by more than 3\u00B0F (the limit of the daily check)', bt: 'BT_ZONE_DEV_THRESHOLD' },
    faultMinEpisodeHours: { value: 1, text: 'A deviation counts when it lasts 1 hour or more without a break' },
    faultMinHours: { value: 24, text: 'A fault is listed when its periods add up to 24 hours or more' },
    saturatedEpisodeHours: { value: 6, text: 'A valve, damper or stage at 100% counts when it stays there 6 hours or more' },
    heatingFullColdF: { value: 40, text: 'A heating valve at 100% below 40\u00B0F outdoor is the coil at full output, not a result' },
    coolingFullHotF: { value: 85, text: 'A cooling valve at 100% above 85\u00B0F outdoor is the coil at full output, not a result' },
    enableMismatchHours: { value: 4, text: 'Fan status and fan enable disagree for 4 hours or more in total, counting only periods of 1 hour or more' },
    speedHeldHours: { value: 48, text: 'A fan speed signal that keeps one value above 5% for 48 hours or more does not prove that the fan runs: a locked signal keeps its value when the fan stops' },
    flatMinDays: { value: 2, text: 'A sensor does not move: no change at all for 2 days or more of unit running time' },
    flatMinSamples: { value: 50, text: 'A sensor does not move: at least 50 samples while the unit runs' },
    mixedRangeF: { value: 5, text: 'Mixed air is not possible when it is more than 5\u00B0F outside the range between outdoor and return air' },
    huntReversals: { value: 6, text: 'Hunting: a signal changes direction 6 times an hour or more (the limit of the daily check)', bt: 'BT_HUNT_REVERSALS' },
    huntAmplitude: { value: 10, text: 'Hunting: each swing is 10 percentage points or more (the limit of the daily check)', bt: 'BT_HUNT_AMPLITUDE' },
    huntHours: { value: 24, text: 'Hunting is listed when it adds up to 24 hours or more' },
    gapPoints: { value: 1, text: 'On/off points, set points and stage, status and enable points write only when the value changes: they are not judged for missing samples' },
    gapDays: { value: 2, text: 'Samples are missing when the gap is longer than 2 days' },
    peerRatio: { value: 2, text: 'A unit runs much longer than its peers when it runs 2 times the median of the units of the same kind in the building or more' },
    peerMinHours: { value: 20, text: 'A unit runs much longer than its peers: at least 20 hours a week more' },
    tooLongRunShare: { value: 0.95, text: 'Runs all hours: the fan is on 95% of the time or more' },
    setbackF: { value: 3, text: 'Unoccupied set points: the cooling set point has two levels at least 3\u00B0F apart; the upper half between its usual low level (10th percentile) and its high level (98th percentile) is unoccupied' },
    peerDays: { value: 60, text: 'Hours a week are counted over the last 60 days of the data of the unit' },
  };
  var FALLBACK_PCT_MAX = 105;

  function limit(key) {
    var item = LIMITS[key];
    if (item.bt && root && typeof root[item.bt] === 'number') return root[item.bt];
    return item.value;
  }
  function limitText(keys) {
    return keys
      .map(function (key) {
        return LIMITS[key].text;
      })
      .join('. ');
  }

  // ---- the words of the numbers ---------------------------------------------------------------------------------------------------------------------
  function round(value, digits) {
    var f = Math.pow(10, digits || 0);
    return Math.round(value * f) / f;
  }
  function num(value, digits) {
    var r = round(value, digits || 0);
    var s = String(r);
    var parts = s.split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return parts.join('.');
  }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function day(ms) {
    var d = new Date(ms);
    return MONTHS[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
  }
  function between(from, to) {
    return day(from) + ' to ' + day(to);
  }
  function degrees(value) {
    return num(value, 1) + '\u00B0F';
  }

  // ---- what a point is (the role) -------------------------------------------------------------------------------------------------------------------
  // The pane kind (btGraphKind / emClassifyPoint) says on/off, percent or temperature. The role says which one: it reads the words of the name.
  function cleanName(name) {
    return String(name || '')
      .toLowerCase()
      .replace(/_+/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/\s*-?\s*trend( log)?$/, '')
      .trim();
  }
  var ROLE_TABLE = [
    ['fanStatus', /^(supply )?fan( \d)?( & \d)?( vfd| dp)? status$|^supply fan( \d)?( & \d)?( vfd)? status/],
    ['fanEnable', /^supply fan( \d)?( & \d)?( vfd)? enable$|^energy recovery unit enable$|^eru enable$|^hru enable$/],
    ['fanSpeed', /^supply fan [\d &]*(vfd )?(speed|signal)$|^supply fan control signal$|^supply fan speed analog output$|^supply fan speed$/],
    ['fanAmps', /^(supply )?fan amperage$/],
    ['exhaustStatus', /^(ef-\d+|exhaust fan( \d)?)( vfd)?( fan)? status$/],
    ['preheatValve', /^pre-?heat valve$/],
    ['preheatTemp', /^pre-?heat( coil)?( discharge)? air temperature$/],
    ['heatValve', /^(heating valve( position)?|hot water valve signal|heating water valve|heating control loop|heating capacity|active heating capacity|heating|electric heat)$/],
    ['heatStage', /^(gas )?heating stage \d$|^baseboard heater status$/],
    ['coolValve', /^(cooling valve( position)?|chilled water valve signal|cooling control loop|cooling capacity|active cooling capacity|cooling)$/],
    ['coolStage', /^cooling stage \d$/],
    ['compressor', /^compressor enable$/],
    ['oaDamper', /^(outside air damper|economizer damper)$/],
    ['outdoor', /^(outside air temperature|local dry bulb sensor|primary dry bulb sensor|rtu outside air temperature|local outside air temperature|broadcast dry bulb|outdoor air temperature)$/],
    ['returnTemp', /^return( air)? temp(erature)?$|^return air temperature$/],
    ['mixedTemp', /^mixed +air temperature$/],
    ['supplySp', /^(supply air temperature set ?point|supply air set point|active supply temperature setpoint|active discharge temp setpoint)$/],
    ['supplyTemp', /^(supply air temperature|supply temperature|supply temp|discharge air temperature)$/],
    ['staticSp', /^supply (duct |fan duct )?static( pressure)? set ?point$|^supply static set point$/],
    ['staticPressure', /^supply (duct |fan duct )?static( pressure)?( \(smoothed\)| - smoothed)?$|^supply duct static - smoothed$|^supply static pressure \(smoothed\)$/],
    ['zoneTemp', /^zone temp$/],
    ['zoneCoolSp', /^effective cooling setpoint$|^cooling set ?point$/],
    ['zoneHeatSp', /^effective heating setpoint$|^heating set ?point$/],
    ['requestsHeat', /^(zone|air) heating requests?$/],
    ['requestsCool', /^(zone|air) cooling requests?$/],
    ['requestsSupply', /^zone supply air requests?$/],
    ['requestsRun', /^zone run requests?$/],
    ['minRequests', /min(imum)? .*requests?|requests?.* min(imum)?/],
    ['occupied', /^(occupied status|occupancy status|scheduled occupied|unit scheduled)$/],
    ['boilerStatus', /^boiler [\w-]+ (status|run)$|^boiler \d stage \d$/],
    ['chillerStatus', /^chiller( [\w-]+)? status$/],
    ['pumpStatus', /pump( [\w-]+)? (vfd )?status$|^system pump$|^hw pump \w+ status$|^heating water pump \d status$/],
    ['waterSupply', /^(hot water supply temperature|chilled water supply temp(erature)?|secondary supply temp|chilled water supply temperature - (primary|secondary) loop|heat source supply)$/],
    ['waterReturn', /^(hot water return temperature|chilled water return temperature|secondary return temp|chilled water return temperature - (primary|secondary) loop)$/],
    ['waterSupplySp', /^hot water supply temperature setpoint$/],
    ['kw', /\bkw$/],
  ];
  function roleOf(name) {
    var base = cleanName(name);
    for (var i = 0; i < ROLE_TABLE.length; i++) if (ROLE_TABLE[i][1].test(base)) return ROLE_TABLE[i][0];
    return '';
  }

  // ---- series on a grid ---------------------------------------------------------------------------------------------------------------------------------
  function medianStep(t) {
    var n = t.length;
    if (n < 2) return 0;
    var skip = Math.max(1, Math.floor((n - 1) / 4000));
    var steps = [];
    for (var i = skip; i < n; i += skip) {
      var d = (t[i] - t[i - skip]) / skip;
      if (d > 0) steps.push(d);
    }
    if (!steps.length) return 0;
    steps.sort(function (a, b) {
      return a - b;
    });
    return steps[steps.length >> 1];
  }
  // How long one sample is held: Infinity = until the next sample (on/off points); a number of ms = the graph draws no line after it, so there is no data.
  function holdOf(point, role) {
    var onOff = point.kind && point.kind.binary;
    if (onOff || /Status$|Stage$|Enable$|^occupied$|^compressor$/.test(role || '')) return Infinity;
    return point.gap || 25 * HOUR;
  }
  function gridOf(point, role, t0, step, cells) {
    var t = point.t;
    var y = point.y;
    var n = t.length;
    var hold = holdOf(point, role);
    var out = new Float64Array(cells);
    var j = -1;
    for (var i = 0; i < cells; i++) {
      var g = t0 + i * step;
      while (j + 1 < n && t[j + 1] <= g) j++;
      if (j < 0) {
        out[i] = NaN;
        continue;
      }
      var age = g - t[j];
      if (j === n - 1) out[i] = age <= (hold === Infinity ? step : hold) ? y[j] : NaN; // a trend that ends is not "off": the cells after the last sample have no data
      else out[i] = hold !== Infinity && age > hold ? NaN : y[j];
    }
    return out;
  }
  function percentile(values, p) {
    var count = 0;
    for (var i = 0; i < values.length; i++) if (isFinite(values[i])) count++;
    if (!count) return NaN;
    var list = new Float64Array(count); // a typed array sorts as numbers, fast
    var at = 0;
    for (var j = 0; j < values.length; j++) if (isFinite(values[j])) list[at++] = values[j];
    list.sort();
    return list[Math.min(list.length - 1, Math.max(0, Math.round((list.length - 1) * p)))];
  }

  // ---- the context of one unit ----------------------------------------------------------------------------------------------------------------------------
  function makeContext(unit) {
    var points = (unit.points || []).filter(function (p) {
      return p.t && p.t.length;
    });
    var ctx = { unit: unit, points: points, byRole: {}, roleOf: {}, cache: {} };
    var first = Infinity;
    var last = -Infinity;
    points.forEach(function (p) {
      var role = roleOf(p.name);
      ctx.roleOf[p.name] = role;
      if (role) (ctx.byRole[role] = ctx.byRole[role] || []).push(p);
      first = Math.min(first, p.t[0]);
      last = Math.max(last, p.t[p.t.length - 1]);
    });
    Object.keys(ctx.byRole).forEach(function (role) {
      ctx.byRole[role].sort(function (a, b) {
        return b.t[b.t.length - 1] - b.t[0] - (a.t[a.t.length - 1] - a.t[0]);
      });
    });
    ctx.first = first;
    ctx.last = last;
    var step = STEP_MS;
    while (isFinite(last - first) && (last - first) / step + 1 > MAX_CELLS) step += STEP_MS;
    ctx.step = step;
    ctx.stepMin = step / 60000;
    ctx.cells = isFinite(first) ? Math.floor((last - first) / step) + 1 : 0;
    ctx.t0 = first;
    ctx.name = unit.name || '';
    ctx.plant = /chilled|chws|chiller|chw\b/i.test(ctx.name) ? 'chilled' : /hot water|hws|heating water|boiler|hw system|\bhhw\b/i.test(ctx.name) ? 'hot' : '';
    ctx.snow = /snow/i.test(ctx.name);
    // A heat pump (a unit with a reversing valve): the compressor makes heat or cold, so it is no cooling point. It is judged for short cycles only.
    var heatPump = points.some(function (p) {
      return /reversing valve/i.test(p.name);
    });
    if (!heatPump && ctx.byRole.compressor) {
      ctx.byRole.coolStage = (ctx.byRole.coolStage || []).concat(ctx.byRole.compressor);
      delete ctx.byRole.compressor;
    }
    ctx.heatPump = heatPump;
    if (ctx.plant) {
      // in a plant a plain "Supply Temp" and "Return Temp" are the water temperatures
      ['supplyTemp', 'returnTemp'].forEach(function (role) {
        if (!ctx.byRole[role]) return;
        var target = role === 'supplyTemp' ? 'waterSupply' : 'waterReturn';
        ctx.byRole[target] = (ctx.byRole[target] || []).concat(ctx.byRole[role]);
        delete ctx.byRole[role];
      });
    }
    return ctx;
  }
  function ctxHas(ctx, role) {
    return !!(ctx.byRole[role] && ctx.byRole[role].length);
  }
  function ctxPoint(ctx, role) {
    return ctx.byRole[role] ? ctx.byRole[role][0] : null;
  }
  function ctxGrid(ctx, role, index) {
    var key = role + '#' + (index || 0);
    if (ctx.cache[key]) return ctx.cache[key];
    var point = ctx.byRole[role] && ctx.byRole[role][index || 0];
    if (!point) return null;
    ctx.cache[key] = gridOf(point, role, ctx.t0, ctx.step, ctx.cells);
    return ctx.cache[key];
  }
  // A list of roles in one flag array: 1 when any point of these roles is above `above`, 0 when all are at or below, NaN when none has data.
  function ctxAnyOn(ctx, roles, above) {
    var key = 'any|' + roles.join(',') + '|' + above;
    if (ctx.cache[key]) return ctx.cache[key];
    var grids = [];
    var names = [];
    roles.forEach(function (role) {
      (ctx.byRole[role] || []).forEach(function (point, index) {
        grids.push(ctxGrid(ctx, role, index));
        names.push(point.name);
      });
    });
    if (!grids.length) return null;
    var out = new Float64Array(ctx.cells);
    for (var i = 0; i < ctx.cells; i++) {
      var any = NaN;
      for (var g = 0; g < grids.length; g++) {
        var v = grids[g][i];
        if (!isFinite(v)) continue;
        if (v > above) {
          any = 1;
          break;
        }
        any = 0;
      }
      out[i] = any;
    }
    out.names = names;
    ctx.cache[key] = out;
    return out;
  }
  function ctxNames(ctx, roles) {
    var names = [];
    roles.forEach(function (role) {
      (ctx.byRole[role] || []).forEach(function (point) {
        names.push(point.name);
      });
    });
    return names;
  }
  // The periods where a fan speed signal keeps one value above 5% for speedHeldHours or more. The flags of these cells become NaN (not proven):
  // a speed locked by hand reads the same number day and night, also while the fan is off. [{ name, value, hours, from, to }]
  function takeOutHeldSpeed(ctx, flags) {
    var held = [];
    var proven = new Uint8Array(ctx.cells); // 1 = another speed signal of the unit, not held, is above 5%
    var notProven = new Uint8Array(ctx.cells);
    ctx.byRole.fanSpeed.forEach(function (point, index) {
      var grid = ctxGrid(ctx, 'fanSpeed', index);
      var first = -1;
      var last = -1;
      var cells = 0;
      function close() {
        if (first < 0) return;
        var long = hoursOf(ctx, cells) >= limit('speedHeldHours');
        for (var k = first; k <= last; k++) if (isFinite(grid[k])) (long ? notProven : proven)[k] = 1;
        if (long) held.push({ name: point.name, value: grid[first], hours: hoursOf(ctx, cells), from: cellTime(ctx, first), to: cellTime(ctx, last + 1) });
        first = -1;
      }
      for (var i = 0; i < ctx.cells; i++) {
        if (!isFinite(grid[i])) continue;
        if (first >= 0 && Math.abs(grid[i] - grid[first]) > 0.05) close();
        if (grid[i] <= 5) continue;
        if (first < 0) {
          first = i;
          cells = 0;
        }
        last = i;
        cells++;
      }
      close();
    });
    for (var c = 0; c < ctx.cells; c++) if (notProven[c] && !proven[c]) flags[c] = NaN;
    return held;
  }
  // The fan: Supply Fan Status first, then the speed above 5% where the signal moves. { flags, from, roles, held } or null.
  function ctxFan(ctx) {
    if (ctx.cache.fan !== undefined) return ctx.cache.fan;
    var found = null;
    if (ctxHas(ctx, 'fanStatus')) found = { flags: ctxAnyOn(ctx, ['fanStatus'], limit('stageOn')), from: ctxPoint(ctx, 'fanStatus').name, roles: ['fanStatus'] };
    else if (ctxHas(ctx, 'fanSpeed')) {
      var bySpeed = Float64Array.from(ctxAnyOn(ctx, ['fanSpeed'], 5));
      var heldPeriods = takeOutHeldSpeed(ctx, bySpeed);
      found = { flags: bySpeed, from: ctxPoint(ctx, 'fanSpeed').name + ' above 5%', roles: ['fanSpeed'], held: heldPeriods };
    }
    ctx.cache.fan = found;
    return found;
  }
  // The outdoor air: own point first, else the one of the building (unit.outdoor). { grid, from } or null.
  function ctxOutdoor(ctx) {
    if (ctx.cache.outdoor !== undefined) return ctx.cache.outdoor;
    var found = null;
    if (ctxHas(ctx, 'outdoor')) found = { grid: ctxGrid(ctx, 'outdoor'), from: 'this unit: ' + ctxPoint(ctx, 'outdoor').name, names: [ctxPoint(ctx, 'outdoor').name] };
    else if (ctx.unit.outdoor && ctx.unit.outdoor.t && ctx.unit.outdoor.t.length) {
      var point = { name: 'outdoor', t: ctx.unit.outdoor.t, y: ctx.unit.outdoor.y, gap: ctx.unit.outdoor.gap };
      found = { grid: gridOf(point, 'outdoor', ctx.t0, ctx.step, ctx.cells), from: ctx.unit.outdoor.from || 'the building', names: [] };
    }
    ctx.cache.outdoor = found;
    return found;
  }

  // ---- results ----------------------------------------------------------------------------------------------------------------------------------------------
  function result(ctx, id, group, state, title, sentence, extra) {
    var out = {
      id: id,
      group: group,
      state: state,
      title: title,
      sentence: sentence,
      numbers: [],
      formula: '',
      hours: 0,
      periodStart: null,
      periodEnd: null,
      showFrom: null,
      showTo: null,
      pointNames: [],
      limitText: '',
    };
    if (extra) Object.keys(extra).forEach(function (key) {
      out[key] = extra[key];
    });
    return out;
  }
  function noPoint(ctx, id, group, title, missing, keys) {
    return result(ctx, id, group, 'no-point', title, missing, { limitText: limitText(keys || []) });
  }
  function hoursOf(ctx, count) {
    return (count * ctx.step) / HOUR;
  }
  // Cells of the judged period: the first and last cell where every given grid has a value.
  function judged(ctx, grids) {
    var a = -1;
    var b = -1;
    var count = 0;
    for (var i = 0; i < ctx.cells; i++) {
      var ok = true;
      for (var g = 0; g < grids.length; g++) if (!isFinite(grids[g][i])) {
        ok = false;
        break;
      }
      if (!ok) continue;
      if (a < 0) a = i;
      b = i;
      count++;
    }
    return { from: a, to: b, count: count, hours: hoursOf(ctx, count) };
  }
  function cellTime(ctx, i) {
    return ctx.t0 + i * ctx.step;
  }
  // The 7 days with the most flagged cells: the window that shows the result.
  function worstWindow(ctx, flags) {
    var perDay = {};
    var any = false;
    for (var i = 0; i < ctx.cells; i++)
      if (flags[i] === 1) {
        var d = Math.floor(cellTime(ctx, i) / DAY);
        perDay[d] = (perDay[d] || 0) + 1;
        any = true;
      }
    if (!any) return { from: ctx.first, to: ctx.last };
    var days = Object.keys(perDay).map(Number);
    var best = -1;
    var bestDay = days[0];
    days.forEach(function (d0) {
      var sum = 0;
      for (var k = 0; k < 7; k++) sum += perDay[d0 + k] || 0;
      if (sum > best) {
        best = sum;
        bestDay = d0;
      }
    });
    var from = bestDay * DAY;
    return { from: Math.max(ctx.first, from - DAY / 2), to: Math.min(ctx.last, from + 7.5 * DAY) };
  }
  function countFlags(flags) {
    var n = 0;
    for (var i = 0; i < flags.length; i++) if (flags[i] === 1) n++;
    return n;
  }
  // Episodes of flagged cells at least minMs long (a break up to bridgeMs does not end an episode). Returns { flags, hours, count }.
  function episodeFlags(ctx, flags, minMs, bridgeMs) {
    var out = new Float64Array(ctx.cells);
    var start = -1;
    var lastOn = -1;
    var total = 0;
    var count = 0;
    function close() {
      if (start >= 0 && (lastOn - start + 1) * ctx.step >= minMs) {
        for (var k = start; k <= lastOn; k++) if (flags[k] === 1) {
          out[k] = 1;
          total++;
        }
        count++;
      }
      start = -1;
    }
    var bridge = Math.round((bridgeMs || 0) / ctx.step);
    for (var i = 0; i < ctx.cells; i++) {
      if (flags[i] === 1) {
        if (start < 0) start = i;
        lastOn = i;
      } else if (start >= 0 && i - lastOn > bridge) close();
    }
    close();
    return { flags: out, hours: hoursOf(ctx, total), count: count };
  }
  // The spans of minMs or more where one role is on and the other is off, from the exact times of the samples. No grid: a status that follows its enable one
  // minute later, on a unit that starts every 15 minutes, is read in that one minute again and again (2026-12-23: 51 hours on the grid, 0 real).
  // A role is on when one of its points is on; a point counts from its first to its last sample. -> { onlyFirst, onlySecond: hours; flagsFirst, flagsSecond: cells }
  function stateDifference(ctx, firstRole, secondRole, minMs) {
    var series = ctx.byRole[firstRole].concat(ctx.byRole[secondRole]);
    var firstCount = ctx.byRole[firstRole].length;
    var next = series.map(function () { return 0; });
    var state = series.map(function () { return NaN; });
    var out = { onlyFirst: 0, onlySecond: 0, flagsFirst: new Float64Array(ctx.cells), flagsSecond: new Float64Array(ctx.cells) };
    var kind = 0; // 1 = only the first role is on, 2 = only the second
    var since = 0;
    function roleOn(from, to) {
      var on = NaN;
      for (var s = from; s < to; s++) {
        if (state[s] === 1) return 1;
        if (state[s] === 0) on = 0;
      }
      return on;
    }
    function close(at) {
      if (!kind || at - since < minMs) return;
      out[kind === 1 ? 'onlyFirst' : 'onlySecond'] += (at - since) / HOUR;
      var flags = kind === 1 ? out.flagsFirst : out.flagsSecond;
      var lastCell = Math.min(ctx.cells - 1, Math.floor((at - ctx.t0) / ctx.step));
      for (var c = Math.max(0, Math.floor((since - ctx.t0) / ctx.step)); c <= lastCell; c++) flags[c] = 1;
    }
    for (;;) {
      var at = Infinity;
      for (var s = 0; s < series.length; s++) if (next[s] < series[s].t.length) at = Math.min(at, series[s].t[next[s]]);
      if (at === Infinity) return out;
      for (var p = 0; p < series.length; p++) {
        while (next[p] < series[p].t.length && series[p].t[next[p]] <= at) {
          var value = series[p].y[next[p]++];
          state[p] = next[p] === series[p].t.length || !isFinite(value) ? NaN : value > limit('stageOn') ? 1 : 0;
        }
      }
      var first = roleOn(0, firstCount);
      var second = roleOn(firstCount, series.length);
      var now = first === 1 && second === 0 ? 1 : first === 0 && second === 1 ? 2 : 0;
      if (now === kind) continue;
      close(at);
      kind = now;
      since = at;
    }
  }
  function noDataHours(ctx, grid) {
    var count = 0;
    for (var i = 0; i < ctx.cells; i++) if (!isFinite(grid[i])) count++;
    return hoursOf(ctx, count);
  }
  function makeNumbers(list) {
    return list.map(function (item) {
      return { label: item[0], value: item[1], unit: item[2] || '' };
    });
  }
  /** Several percentiles of one list with one sort: the values of the list in the same order as the fractions. */
  function percentiles(values, fractions) {
    var count = 0;
    for (var i = 0; i < values.length; i++) if (isFinite(values[i])) count++;
    if (!count) return fractions.map(function () { return NaN; });
    var list = new Float64Array(count);
    var at = 0;
    for (var j = 0; j < values.length; j++) if (isFinite(values[j])) list[at++] = values[j];
    list.sort();
    return fractions.map(function (p) {
      return list[Math.min(list.length - 1, Math.max(0, Math.round((list.length - 1) * p)))];
    });
  }
  function median(values) {
    return percentile(values, 0.5);
  }

  // ---- the summary of the fan and the heating / cooling of the unit ---------------------------------------------------------------------------------------
  var HEAT_ROLES = ['heatValve', 'heatStage'];
  var COOL_ROLES = ['coolValve', 'coolStage'];
  // A percent point is above the valve limit (10%), a stage above 0.5.
  function onFlags(ctx, roles) {
    var key = 'on|' + roles.join(',');
    if (ctx.cache[key]) return ctx.cache[key];
    var grids = [];
    var names = [];
    roles.forEach(function (role) {
      (ctx.byRole[role] || []).forEach(function (point, index) {
        var isStage = /Stage$/.test(role) || (point.kind && point.kind.binary);
        grids.push({ grid: ctxGrid(ctx, role, index), above: isStage ? limit('stageOn') : limit('valveOpen') });
        names.push(point.name);
      });
    });
    if (!grids.length) return null;
    var out = new Float64Array(ctx.cells);
    for (var i = 0; i < ctx.cells; i++) {
      var any = NaN;
      for (var g = 0; g < grids.length; g++) {
        var v = grids[g].grid[i];
        if (!isFinite(v)) continue;
        if (v > grids[g].above) {
          any = 1;
          break;
        }
        any = 0;
      }
      out[i] = any;
    }
    out.names = names;
    ctx.cache[key] = out;
    return out;
  }

  // ======================================== ENERGY CHECKS ==================================================================================================
  function ruleHeatCool(ctx) {
    var title = 'Heating and cooling at the same time';
    var keys = ['valveOpen', 'stageOn', 'preheatLockoutF', 'minHours', 'heatCoolMinShare'];
    var fan = ctxFan(ctx);
    var heat = onFlags(ctx, HEAT_ROLES);
    var cool = onFlags(ctx, COOL_ROLES);
    if (!heat || !cool) return noPoint(ctx, 'heat-cool-same-time', 'energy', title, 'No ' + (!heat ? 'heating' : 'cooling') + ' valve or stage point: not judged', keys);
    if (!fan) return noPoint(ctx, 'heat-cool-same-time', 'energy', title, 'No supply fan status or speed point: not judged', keys);
    var j = judged(ctx, [fan.flags, heat, cool]);
    if (j.hours < limit('minDays') * 24 * 0.5) return result(ctx, 'heat-cool-same-time', 'energy', 'too-short', title, 'Too little data with the fan, heating and cooling points together (' + num(j.hours) + ' hours).', { limitText: limitText(keys) });
    var flags = new Float64Array(ctx.cells);
    var fanOnCells = 0;
    var both = 0;
    for (var i = 0; i < ctx.cells; i++) {
      if (fan.flags[i] !== 1 || !isFinite(heat[i]) || !isFinite(cool[i])) continue;
      fanOnCells++;
      if (heat[i] === 1 && cool[i] === 1) {
        flags[i] = 1;
        both++;
      }
    }
    var hours = hoursOf(ctx, both);
    var fanH = hoursOf(ctx, fanOnCells);
    var window = worstWindow(ctx, flags);
    var names = ctxNames(ctx, HEAT_ROLES.concat(COOL_ROLES)).concat(fan.roles.map(function (r) {
      return ctxPoint(ctx, r).name;
    }));
    var state = hours >= limit('minHours') && hours >= limit('heatCoolMinShare') * fanH ? 'opportunity' : 'ok';
    return result(ctx, 'heat-cool-same-time', 'energy', state, title,
      state === 'ok'
        ? 'Heating and cooling were on together for ' + num(hours, 1) + ' hours of ' + num(fanH) + ' fan hours: below the limit.'
        : 'Heating and cooling were both on for ' + num(hours) + ' hours (' + num((hours / Math.max(fanH, 1)) * 100, 1) + '% of the ' + num(fanH) + ' fan hours).',
      {
        numbers: makeNumbers([['Hours with both on', num(hours), 'h'], ['Share of fan hours', num((hours / Math.max(fanH, 1)) * 100, 1), '%']]),
        formula: 'Hours = cells of ' + ctx.stepMin + ' minutes with ' + fan.from + ' on, a heating point above its limit and a cooling point above its limit = ' + num(both) + ' x ' + ctx.stepMin + ' min = ' + num(hours, 1) + ' h; fan hours ' + num(fanH, 1) + ' h; share ' + num((hours / Math.max(fanH, 1)) * 100, 1) + '%',
        hours: hours,
        periodStart: cellTime(ctx, j.from),
        periodEnd: cellTime(ctx, j.to),
        showFrom: window.from,
        showTo: window.to,
        pointNames: names,
        limitText: limitText(keys),
      });
  }

  // The unoccupied time from the cooling set point: two levels at least 3 F apart, the higher one is unoccupied.
  function unoccupiedBySetpoint(ctx) {
    if (ctx.cache.unocc !== undefined) return ctx.cache.unocc;
    var found = null;
    if (ctxHas(ctx, 'zoneCoolSp')) {
      var grid = ctxGrid(ctx, 'zoneCoolSp');
      var lo = percentile(grid, 0.1);
      var hi = percentile(grid, 0.98);
      if (isFinite(lo) && hi - lo >= limit('setbackF') && hi - lo < 25) {
        var mid = lo + (hi - lo) / 2;
        var flags = new Float64Array(ctx.cells);
        for (var i = 0; i < ctx.cells; i++) flags[i] = isFinite(grid[i]) ? (grid[i] >= mid ? 1 : 0) : NaN;
        found = { flags: flags, from: ctxPoint(ctx, 'zoneCoolSp').name + ' at ' + degrees(mid) + ' or higher (its usual low level is ' + degrees(lo) + ', its high level ' + degrees(hi) + ')', names: [ctxPoint(ctx, 'zoneCoolSp').name], hi: hi, lo: lo };
      }
    }
    ctx.cache.unocc = found;
    return found;
  }
  // The unoccupied time from a mode point: 0 = unoccupied.
  function unoccupiedByMode(ctx) {
    if (!ctxHas(ctx, 'occupied')) return null;
    var grid = ctxGrid(ctx, 'occupied');
    var flags = new Float64Array(ctx.cells);
    for (var i = 0; i < ctx.cells; i++) flags[i] = isFinite(grid[i]) ? (grid[i] > 0.5 ? 0 : 1) : NaN;
    return { flags: flags, from: ctxPoint(ctx, 'occupied').name + ' = unoccupied', names: [ctxPoint(ctx, 'occupied').name] };
  }
  // Hours from the last time the fan stood still for 12 hours: the "latest run".
  function latestRun(ctx, fanFlags, flags) {
    var gap = Math.round((12 * HOUR) / ctx.step);
    var offRun = 0;
    var start = 0;
    for (var i = 0; i < ctx.cells; i++) {
      if (fanFlags[i] === 0) {
        offRun++;
        if (offRun >= gap) start = i + 1;
      } else if (fanFlags[i] === 1) offRun = 0;
    }
    var count = 0;
    for (var k = start; k < ctx.cells; k++) if (flags[k] === 1) count++;
    return { from: start < ctx.cells ? cellTime(ctx, start) : null, hours: hoursOf(ctx, count) };
  }

  // The exhaust fans of a make-up air unit: its own exhaust status points, else those of the other units of its area (unit.areaUnits: [{ name, points }]).
  function exhaustOf(ctx) {
    var grids = [];
    var names = [];
    (ctx.byRole.exhaustStatus || []).forEach(function (point, index) {
      grids.push(ctxGrid(ctx, 'exhaustStatus', index));
      names.push(point.name);
    });
    if (!grids.length)
      (ctx.unit.areaUnits || []).forEach(function (other) {
        if (!/hood|exhaust|\bef\b/i.test(other.name || '')) return; // only the exhaust of the hoods or fans that the make-up air unit serves
        (other.points || []).forEach(function (point) {
          if (roleOf(point.name) !== 'exhaustStatus' || !point.t || !point.t.length) return;
          grids.push(gridOf(point, 'exhaustStatus', ctx.t0, ctx.step, ctx.cells));
          names.push(other.name + ': ' + point.name);
        });
      });
    if (!grids.length) return null;
    var out = new Float64Array(ctx.cells);
    for (var i = 0; i < ctx.cells; i++) {
      var any = NaN;
      for (var g = 0; g < grids.length; g++) {
        var v = grids[g][i];
        if (!isFinite(v)) continue;
        if (v > limit('stageOn')) {
          any = 1;
          break;
        }
        any = 0;
      }
      out[i] = any;
    }
    out.names = names;
    return out;
  }

  // The night hours (local time) of every cell: 1 from nightStartHour to nightEndHour. Used when the unit has no occupied point.
  function nightFlags(ctx) {
    if (ctx.cache.night) return ctx.cache.night;
    var out = new Float64Array(ctx.cells);
    var from = limit('nightStartHour');
    var to = limit('nightEndHour');
    for (var i = 0; i < ctx.cells; i++) {
      var hour = new Date(cellTime(ctx, i)).getHours();
      out[i] = hour >= from || hour < to ? 1 : 0;
    }
    ctx.cache.night = out;
    return out;
  }
  function lastFlagged(ctx, flags) {
    for (var i = ctx.cells - 1; i >= 0; i--) if (flags[i] === 1) return cellTime(ctx, i);
    return null;
  }

  function ruleFanNoRequest(ctx) {
    var id = 'fan-no-request';
    var title = 'Fan runs with no request';
    var keys = ['runMinHours', 'stageOn', 'valveOpen', 'minHours', 'setbackF', 'nightStartHour', 'nightEndHour', 'notSeenDays'];
    var fan = ctxFan(ctx);
    // every request point of the unit: the CSC program starts a unit at 5 requests and stops it below 3 (heating) or 1 (cooling), and a unit of 2 zones can never reach 5
    var requestRoles = ['requestsRun', 'requestsHeat', 'requestsCool', 'requestsSupply'].filter(function (role) {
      return ctxHas(ctx, role);
    });
    var exhaust = /\b(mua|make-?up)\b/i.test(ctx.name) ? exhaustOf(ctx) : null;
    var makeUp = !!exhaust;
    var mode = unoccupiedByMode(ctx);
    var bySetpoint = mode ? null : unoccupiedBySetpoint(ctx);
    if (!fan) {
      if (!requestRoles.length && !mode && !makeUp) return noPoint(ctx, id, 'energy', title, 'No zone request point: not judged', keys);
      return noPoint(ctx, id, 'energy', title, 'No supply fan status or speed point: not judged', keys);
    }
    var heat = onFlags(ctx, HEAT_ROLES);
    var cool = onFlags(ctx, COOL_ROLES);
    var compressor = onFlags(ctx, ['compressor']);
    var flagsRaw = new Float64Array(ctx.cells);
    var basis;
    var gridsJudged = [fan.flags];
    var names = ctxNames(ctx, fan.roles);
    var state = 'opportunity';
    var question = '';
    var formula;
    if (makeUp) {
      gridsJudged.push(exhaust);
      for (var m = 0; m < ctx.cells; m++) flagsRaw[m] = fan.flags[m] === 1 && exhaust[m] === 0 ? 1 : isFinite(fan.flags[m]) && isFinite(exhaust[m]) ? 0 : NaN;
      basis = 'with every exhaust fan of the unit off';
      names = names.concat(exhaust.names);
      formula = 'Hours = cells of ' + ctx.stepMin + ' minutes with ' + fan.from + ' on and every exhaust fan status (' + exhaust.names.join(', ') + ') off';
    } else if (requestRoles.length) {
      var requestGrids = [];
      requestRoles.forEach(function (role) {
        (ctx.byRole[role] || []).forEach(function (point, index) {
          requestGrids.push(ctxGrid(ctx, role, index));
        });
      });
      var night = mode ? null : nightFlags(ctx);
      gridsJudged = gridsJudged.concat(requestGrids);
      if (mode) gridsJudged.push(mode.flags);
      for (var r = 0; r < ctx.cells; r++) {
        var allZero = true;
        var allKnown = isFinite(fan.flags[r]);
        for (var g = 0; g < requestGrids.length; g++) {
          var v = requestGrids[g][r];
          if (!isFinite(v)) {
            allKnown = false;
            break;
          }
          if (v !== 0) allZero = false;
        }
        if (!allKnown || (mode && !isFinite(mode.flags[r]))) {
          flagsRaw[r] = NaN;
          continue;
        }
        var timeOk = mode ? mode.flags[r] === 1 : night[r] === 1;
        flagsRaw[r] = fan.flags[r] === 1 && allZero && timeOk ? 1 : 0;
      }
      basis = 'with every zone request point at 0' + (mode ? ' in unoccupied mode' : ' at night (' + limit('nightStartHour') + ':00 to 0' + limit('nightEndHour') + ':00 local time)');
      names = names.concat(ctxNames(ctx, requestRoles)).concat(mode ? mode.names : []);
      formula = 'Hours = cells of ' + ctx.stepMin + ' minutes with ' + fan.from + ' on and every request point (' + ctxNames(ctx, requestRoles).join(' + ') + ') at 0' + (mode ? ' while ' + mode.from : ' between ' + limit('nightStartHour') + ':00 and 0' + limit('nightEndHour') + ':00 local time') + ', in runs of ' + limit('runMinHours') + ' hour or more';
      if (!mode) {
        state = 'check';
        question = ' The data has no occupied/unoccupied point. Is the area in use at night?';
      }
    } else if (mode || bySetpoint) {
      var unocc = mode || bySetpoint;
      if (!heat && !cool && !compressor) return noPoint(ctx, id, 'energy', title, 'No heating or cooling point to show that the fan was not needed: not judged', keys);
      gridsJudged.push(unocc.flags);
      [heat, cool, compressor].forEach(function (grid) {
        if (grid) gridsJudged.push(grid);
      });
      var zone = ctxHas(ctx, 'zoneTemp') && ctxHas(ctx, 'zoneCoolSp') && ctxHas(ctx, 'zoneHeatSp') ? { t: ctxGrid(ctx, 'zoneTemp'), c: ctxGrid(ctx, 'zoneCoolSp'), h: ctxGrid(ctx, 'zoneHeatSp') } : null;
      if (!mode && !zone) return noPoint(ctx, id, 'energy', title, 'The cooling set point has unoccupied levels but the unit has no zone temperature or heating set point to show that no one asks: not judged', keys);
      for (var q = 0; q < ctx.cells; q++) {
        // a cell counts only when the fan, the unoccupied time and every kind of output the unit has (heating, cooling, compressor) have a value in it
        if (!isFinite(fan.flags[q]) || !isFinite(unocc.flags[q]) || (heat && !isFinite(heat[q])) || (cool && !isFinite(cool[q])) || (compressor && !isFinite(compressor[q]))) {
          flagsRaw[q] = NaN;
          continue;
        }
        var asked = (heat && heat[q] === 1) || (cool && cool[q] === 1) || (compressor && compressor[q] === 1);
        if (zone && isFinite(zone.t[q]) && isFinite(zone.c[q]) && isFinite(zone.h[q]) && (zone.t[q] > zone.c[q] || zone.t[q] < zone.h[q])) asked = true;
        flagsRaw[q] = fan.flags[q] === 1 && unocc.flags[q] === 1 && !asked ? 1 : 0;
      }
      basis = 'on ' + (mode ? 'unoccupied mode' : 'unoccupied set points') + ' with no heating or cooling on' + (zone ? ' and the zone inside its set points' : '');
      if (!zone) {
        state = 'check';
        question = ' The data has no zone temperature with its set points to show that no one needs the area. Open question: does anyone use the area in these hours?';
      }
      names = names.concat(unocc.names).concat(zone ? ctxNames(ctx, ['zoneTemp', 'zoneHeatSp', 'zoneCoolSp']) : []).concat(heat ? heat.names : []).concat(cool ? cool.names : []).concat(compressor ? compressor.names : []);
      formula = 'Hours = cells of ' + ctx.stepMin + ' minutes with ' + fan.from + ' on, ' + unocc.from + ', every heating, cooling and compressor point the unit has with a value and not above its limit' + (zone ? ' and the zone temperature between its heating and cooling set point' : '') + ', in runs of ' + limit('runMinHours') + ' hour or more';
    } else return noPoint(ctx, id, 'energy', title, 'No zone request point: not judged', keys);
    var j = judged(ctx, gridsJudged);
    if (j.hours < limit('minDays') * 24 * 0.5) return result(ctx, id, 'energy', 'too-short', title, 'Too little data with all the points of this check together (' + num(j.hours) + ' hours).', { limitText: limitText(keys) });
    // only runs of 1 hour or more count: a fan that runs on for a quarter of an hour after a stage is the normal overrun
    var episodes = episodeFlags(ctx, flagsRaw, limit('runMinHours') * HOUR, 0);
    var flags = episodes.flags;
    var hours = episodes.hours;
    var window = worstWindow(ctx, flags);
    var latest = latestRun(ctx, fan.flags, flags);
    var lastSeen = lastFlagged(ctx, flags);
    var fanOnCells = 0;
    for (var f = 0; f < ctx.cells; f++) if (fan.flags[f] === 1) fanOnCells++;
    var nodata = noDataHours(ctx, fan.flags);
    var old = lastSeen !== null && ctx.last - lastSeen > limit('notSeenDays') * DAY;
    if (old && state === 'opportunity') state = 'check';
    var sentence = hours >= limit('minHours')
      ? 'The fan ran ' + num(hours) + ' hours ' + basis + ', in runs of ' + limit('runMinHours') + ' hour or more, ' + between(cellTime(ctx, j.from), cellTime(ctx, j.to)) + '.' + question + (old ? ' Not seen since ' + day(lastSeen) + '.' : '')
      : 'The fan ran ' + num(hours, 1) + ' hours ' + basis + ' in runs of ' + limit('runMinHours') + ' hour or more: below the limit.';
    var numbers = [['Hours', num(hours), 'h'], ['Fan hours', num(hoursOf(ctx, fanOnCells)), 'h'], ['Last seen', lastSeen === null ? 'never' : day(lastSeen), '']];
    if (latest.from && latest.hours >= limit('minHours') && latest.hours < hours) numbers.push(['Hours in the latest run since ' + day(latest.from), num(latest.hours), 'h']);
    numbers.push(['Hours with no data', num(nodata), 'h']);
    return result(ctx, id, 'energy', hours >= limit('minHours') ? state : 'ok', title, sentence, {
      numbers: makeNumbers(numbers),
      formula: formula + ' = ' + num(hours / (ctx.step / HOUR)) + ' x ' + ctx.stepMin + ' min = ' + num(hours, 1) + ' h',
      hours: hours,
      periodStart: cellTime(ctx, j.from),
      periodEnd: cellTime(ctx, j.to),
      showFrom: window.from,
      showTo: window.to,
      pointNames: names,
      limitText: limitText(keys),
    });
  }

  function ruleFreeCooling(ctx) {
    var id = 'free-cooling-unused';
    var title = 'Free cooling not used';
    var keys = ['freeCoolingDeltaF', 'freeCoolingDamperAboveMin', 'freeCoolingDamperMaxPct', 'freeCoolingMinOutdoorF', 'valveOpen', 'minHours', 'mixedOffsetF'];
    var fan = ctxFan(ctx);
    var cool = onFlags(ctx, COOL_ROLES);
    var outdoor = ctxOutdoor(ctx);
    if (!cool || !ctxHas(ctx, 'returnTemp') || !ctxHas(ctx, 'oaDamper') || !outdoor)
      return noPoint(ctx, id, 'energy', title, 'No ' + (!cool ? 'cooling valve or stage' : !ctxHas(ctx, 'returnTemp') ? 'return air temperature' : !ctxHas(ctx, 'oaDamper') ? 'outside air damper' : 'outdoor air temperature') + ' point: not judged', keys);
    if (!fan) return noPoint(ctx, id, 'energy', title, 'No supply fan status or speed point: not judged', keys);
    var ret = ctxGrid(ctx, 'returnTemp');
    var damper = ctxGrid(ctx, 'oaDamper');
    var onGrid = [];
    for (var i = 0; i < ctx.cells; i++) if (fan.flags[i] === 1 && isFinite(damper[i])) onGrid.push(damper[i]);
    var minimum = percentile(onGrid, 0.05);
    var maximum = percentile(onGrid, 0.99);
    var j = judged(ctx, [fan.flags, cool, ret, damper, outdoor.grid]);
    if (j.hours < limit('minDays') * 24 * 0.5) return result(ctx, id, 'energy', 'too-short', title, 'Too little data with all the points of this check together (' + num(j.hours) + ' hours).', { limitText: limitText(keys) });
    var flags = new Float64Array(ctx.cells);
    var count = 0;
    for (var k = 0; k < ctx.cells; k++) {
      if (fan.flags[k] !== 1 || cool[k] !== 1 || !isFinite(ret[k]) || !isFinite(damper[k]) || !isFinite(outdoor.grid[k])) continue;
      if (outdoor.grid[k] <= ret[k] - limit('freeCoolingDeltaF') && outdoor.grid[k] >= limit('freeCoolingMinOutdoorF') && damper[k] <= Math.min(minimum + limit('freeCoolingDamperAboveMin'), limit('freeCoolingDamperMaxPct'))) {
        flags[k] = 1;
        count++;
      }
    }
    var hours = hoursOf(ctx, count);
    var window = worstWindow(ctx, flags);
    var offsetFc = mixedOffset(ctx);
    var suspectFc = offsetFc && Math.abs(offsetFc.offset) >= limit('mixedOffsetF');
    var state = hours >= limit('minHours') ? (suspectFc ? 'check' : 'opportunity') : 'ok';
    var names = ctxNames(ctx, COOL_ROLES.concat(['returnTemp', 'oaDamper'])).concat(outdoor.names).concat(fan.roles.map(function (r) {
      return ctxPoint(ctx, r).name;
    }));
    return result(ctx, id, 'energy', state, title,
      state === 'ok'
        ? 'Cooling ran ' + num(hours, 1) + ' hours with cooler outdoor air and the damper near its minimum: below the limit.'
        : 'Cooling ran ' + num(hours) + ' hours while the outdoor air was at least ' + limit('freeCoolingDeltaF') + '\u00B0F cooler than the return air and the outside air damper stayed at ' + num(percentile(onGrid, 0.05)) + ' to ' + num(minimum + limit('freeCoolingDamperAboveMin')) + '% (its lowest position is ' + num(minimum) + '%, its highest ' + num(maximum) + '%). Outdoor air from ' + outdoor.from + '.' + (suspectFc ? ' First check the mixed air sensor: with the fan on and every valve at 0 the supply air is a median ' + degrees(offsetFc.offset) + ' from the mixed air (' + num(offsetFc.hours) + ' hours).' : ''),
      {
        numbers: makeNumbers([['Hours', num(hours), 'h'], ['Lowest damper position', num(minimum), '%'], ['Highest damper position', num(maximum), '%']]),
        formula: 'Hours = cells of ' + ctx.stepMin + ' minutes with the fan on, cooling above its limit, outdoor air <= return air - ' + limit('freeCoolingDeltaF') + '\u00B0F, outdoor >= ' + limit('freeCoolingMinOutdoorF') + '\u00B0F and the damper <= ' + num(minimum + limit('freeCoolingDamperAboveMin')) + '% = ' + num(count) + ' x ' + ctx.stepMin + ' min = ' + num(hours, 1) + ' h. Outdoor air: ' + outdoor.from,
        hours: hours,
        periodStart: cellTime(ctx, j.from),
        periodEnd: cellTime(ctx, j.to),
        showFrom: window.from,
        showTo: window.to,
        pointNames: names,
        limitText: limitText(keys),
      });
  }

  // The mixed air sensor offset: fan on, every valve and stage at 0: supply minus mixed. { offset, hours } or null.
  function mixedOffset(ctx) {
    var fan = ctxFan(ctx);
    if (!fan || !ctxHas(ctx, 'mixedTemp') || !ctxHas(ctx, 'supplyTemp')) return null;
    var heat = onFlags(ctx, HEAT_ROLES.concat(['preheatValve']));
    var cool = onFlags(ctx, COOL_ROLES);
    if (!heat || !cool) return null;
    var mixed = ctxGrid(ctx, 'mixedTemp');
    var supply = ctxGrid(ctx, 'supplyTemp');
    var diffs = [];
    for (var i = 0; i < ctx.cells; i++) if (fan.flags[i] === 1 && heat[i] === 0 && cool[i] === 0 && isFinite(mixed[i]) && isFinite(supply[i])) diffs.push(supply[i] - mixed[i]);
    if (diffs.length * ctx.step < 12 * HOUR) return null;
    return { offset: median(diffs), hours: hoursOf(ctx, diffs.length) };
  }

  function ruleOutsideAirShare(ctx) {
    var id = 'oa-share-high';
    var title = 'Outside air share much higher than needed';
    var keys = ['oaMinDifferenceF', 'oaShareLimit', 'oaColdF', 'oaHotF', 'mixedOffsetF', 'minHours'];
    var fan = ctxFan(ctx);
    var outdoor = ctxOutdoor(ctx);
    if (!ctxHas(ctx, 'mixedTemp') || !ctxHas(ctx, 'returnTemp') || !outdoor)
      return noPoint(ctx, id, 'energy', title, 'No ' + (!ctxHas(ctx, 'mixedTemp') ? 'mixed air temperature' : !ctxHas(ctx, 'returnTemp') ? 'return air temperature' : 'outdoor air temperature') + ' point: not judged', keys);
    if (!fan) return noPoint(ctx, id, 'energy', title, 'No supply fan status or speed point: not judged', keys);
    var mixed = ctxGrid(ctx, 'mixedTemp');
    var ret = ctxGrid(ctx, 'returnTemp');
    var j = judged(ctx, [fan.flags, mixed, ret, outdoor.grid]);
    var cold = [];
    var hot = [];
    var coldCorrected = [];
    var hotCorrected = [];
    var offsetNow = mixedOffset(ctx);
    var shift = offsetNow && Math.abs(offsetNow.offset) >= limit('mixedOffsetF') ? offsetNow.offset : 0;
    var flags = new Float64Array(ctx.cells);
    var counted = 0;
    for (var i = 0; i < ctx.cells; i++) {
      if (fan.flags[i] !== 1 || !isFinite(mixed[i]) || !isFinite(ret[i]) || !isFinite(outdoor.grid[i])) continue;
      var span = ret[i] - outdoor.grid[i];
      if (Math.abs(span) < limit('oaMinDifferenceF')) continue;
      var share = (ret[i] - mixed[i]) / span;
      counted++;
      var shareFixed = (ret[i] - (mixed[i] + shift)) / span;
      if (outdoor.grid[i] < limit('oaColdF')) {
        cold.push(share);
        coldCorrected.push(shareFixed);
      } else if (outdoor.grid[i] > limit('oaHotF')) {
        hot.push(share);
        hotCorrected.push(shareFixed);
      }
    }
    var hoursCold = hoursOf(ctx, cold.length);
    var hoursHot = hoursOf(ctx, hot.length);
    var mCold = cold.length * ctx.step >= 12 * HOUR ? median(cold) : NaN;
    var mHot = hot.length * ctx.step >= 12 * HOUR ? median(hot) : NaN;
    if (!isFinite(mCold) && !isFinite(mHot)) return result(ctx, id, 'energy', 'too-short', title, 'Too little time with the fan on, return and outdoor air 10\u00B0F apart and outdoor air below 40\u00B0F or above 80\u00B0F (' + num(hoursOf(ctx, counted)) + ' hours).', { limitText: limitText(keys) });
    // an opportunity only when EVERY median that could be worked out (cold and hot) is above the limit; one of two is a check
    var medians = [mCold, mHot].filter(isFinite);
    var high = medians.every(function (m) {
      return m > limit('oaShareLimit');
    });
    var oneHigh = !high && medians.some(function (m) {
      return m > limit('oaShareLimit');
    });
    // the share is only judged on the whole period: a flag on the cells that are above the limit
    for (var k = 0; k < ctx.cells; k++) {
      if (fan.flags[k] !== 1 || !isFinite(mixed[k]) || !isFinite(ret[k]) || !isFinite(outdoor.grid[k])) continue;
      var sp = ret[k] - outdoor.grid[k];
      if (Math.abs(sp) < limit('oaMinDifferenceF') || (outdoor.grid[k] >= limit('oaColdF') && outdoor.grid[k] <= limit('oaHotF'))) continue;
      if ((ret[k] - mixed[k]) / sp > limit('oaShareLimit')) flags[k] = 1;
    }
    var hours = hoursOf(ctx, countFlags(flags));
    var window = worstWindow(ctx, flags);
    var offset = mixedOffset(ctx);
    var sensorSuspect = offset && Math.abs(offset.offset) >= limit('mixedOffsetF');
    var fixedCold = coldCorrected.length * ctx.step >= 12 * HOUR ? median(coldCorrected) : NaN;
    var fixedHot = hotCorrected.length * ctx.step >= 12 * HOUR ? median(hotCorrected) : NaN;
    var stillHigh = (isFinite(fixedCold) && fixedCold > limit('oaShareLimit')) || (isFinite(fixedHot) && fixedHot > limit('oaShareLimit'));
    var state = high && hours >= limit('minHours') ? (sensorSuspect && !stillHigh ? 'check' : 'opportunity') : oneHigh && hours >= limit('minHours') ? 'check' : 'ok';
    var parts = [];
    if (isFinite(mCold)) parts.push(num(mCold * 100) + '% below ' + limit('oaColdF') + '\u00B0F outdoor (' + num(hoursCold) + ' h)');
    if (isFinite(mHot)) parts.push(num(mHot * 100) + '% above ' + limit('oaHotF') + '\u00B0F outdoor (' + num(hoursHot) + ' h)');
    var sentence = state === 'ok'
      ? 'The outside air share is ' + parts.join(' and ') + ': not above the limit.'
      : 'The outside air share is a median of ' + parts.join(' and ') + ' while the fan runs.' + (oneHigh ? ' The cold and the hot weather share do not agree: only one is above ' + num(limit('oaShareLimit') * 100) + '%.' : '') +
        (sensorSuspect ? ' First check the mixed air sensor: with the fan on and every valve at 0 the supply air is a median ' + degrees(offset.offset) + ' from the mixed air (' + num(offset.hours) + ' hours).' + (stillHigh ? ' With the mixed air moved by that difference the share is still ' + (isFinite(fixedCold) ? num(fixedCold * 100) + '% in cold weather' : '') + (isFinite(fixedCold) && isFinite(fixedHot) ? ' and ' : '') + (isFinite(fixedHot) ? num(fixedHot * 100) + '% in hot weather' : '') + '.' : '') : '') +
        ' Outdoor air from ' + outdoor.from + '.';
    var names = ctxNames(ctx, ['mixedTemp', 'returnTemp']).concat(outdoor.names).concat(fan.roles.map(function (r) {
      return ctxPoint(ctx, r).name;
    }));
    return result(ctx, id, 'energy', state, title, sentence, {
      numbers: makeNumbers([['Median share, cold weather', isFinite(mCold) ? num(mCold * 100) : '-', '%'], ['Median share, hot weather', isFinite(mHot) ? num(mHot * 100) : '-', '%'], ['Hours above the limit', num(hours), 'h']]),
      formula: 'Share = (return - mixed) / (return - outdoor), only while the fan runs and return and outdoor differ by ' + limit('oaMinDifferenceF') + '\u00B0F or more; median below ' + limit('oaColdF') + '\u00B0F = ' + (isFinite(mCold) ? num(mCold * 100) + '%' : 'no data') + ', above ' + limit('oaHotF') + '\u00B0F = ' + (isFinite(mHot) ? num(mHot * 100) + '%' : 'no data') + '. Outdoor air: ' + outdoor.from,
      hours: hours,
      periodStart: j.from >= 0 ? cellTime(ctx, j.from) : ctx.first,
      periodEnd: j.to >= 0 ? cellTime(ctx, j.to) : ctx.last,
      showFrom: window.from,
      showTo: window.to,
      pointNames: names,
      limitText: limitText(keys),
    });
  }

  // Resets: the set point of the supply air temperature or the duct static pressure, the water temperature against the outdoor temperature.
  function ruleSetpointReset(ctx, id, title, roleSp, roleMeasured, flatKey, unit, fixed) {
    var keys = [flatKey, 'minDays'];
    var fan = ctxFan(ctx);
    if (!ctxHas(ctx, roleSp)) return noPoint(ctx, id, 'energy', title, 'No ' + title.replace(' does not reset', '').toLowerCase() + ' point: not judged', keys);
    if (!fan) return noPoint(ctx, id, 'energy', title, 'No supply fan status or speed point: not judged', keys);
    var grid = ctxGrid(ctx, roleSp);
    var values = [];
    var cells = 0;
    var flags = new Float64Array(ctx.cells);
    for (var i = 0; i < ctx.cells; i++)
      if (fan.flags[i] === 1 && isFinite(grid[i])) {
        values.push(grid[i]);
        flags[i] = 1;
        cells++;
      }
    var days = hoursOf(ctx, cells) / 24;
    if (days < 7) return result(ctx, id, 'energy', 'too-short', title, 'Too little time with the fan on and the set point (' + num(days, 1) + ' days; a reset is judged over 7 days or more).', { limitText: limitText(keys) });
    var low = percentile(values, 0.02);
    var high = percentile(values, 0.98);
    var flat = high - low < limit(flatKey);
    var j = judged(ctx, [fan.flags, grid]);
    var state = flat ? 'check' : 'ok';
    var window = worstWindow(ctx, flags);
    return result(ctx, id, 'energy', state, title,
      flat
        ? 'The set point stays at ' + num(low, unit === 'inWC' ? 2 : 0) + (high - low > 0.05 ? ' to ' + num(high, unit === 'inWC' ? 2 : 0) : '') + ' ' + unit + ' for ' + num(days, 1) + ' days of fan running. Open question: is a fixed set point required by the design?'
        : 'The set point moves from ' + num(low, unit === 'inWC' ? 2 : 0) + ' to ' + num(high, unit === 'inWC' ? 2 : 0) + ' ' + unit + ': it resets.',
      {
        numbers: makeNumbers([['Range of the set point', num(high - low, unit === 'inWC' ? 2 : 1), unit], ['Lowest (2nd percentile)', num(low, unit === 'inWC' ? 2 : 0), unit], ['Highest (98th percentile)', num(high, unit === 'inWC' ? 2 : 0), unit], ['Days with fan on', num(days, 1), 'days']]),
        formula: 'Range = 98th percentile - 2nd percentile of ' + ctxPoint(ctx, roleSp).name + ' while ' + fan.from + ' is on = ' + num(high, 2) + ' - ' + num(low, 2) + ' = ' + num(high - low, 2) + ' ' + unit + '; no reset below ' + limit(flatKey) + ' ' + unit,
        hours: hoursOf(ctx, cells),
        periodStart: j.from >= 0 ? cellTime(ctx, j.from) : ctx.first,
        periodEnd: j.to >= 0 ? cellTime(ctx, j.to) : ctx.last,
        showFrom: ctx.first,
        showTo: ctx.last,
        pointNames: ctxNames(ctx, [roleSp, roleMeasured]).concat(fan.roles.map(function (r) {
          return ctxPoint(ctx, r).name;
        })),
        limitText: limitText(keys),
      });
  }

  // The plant: is the plant running (pump or boiler or chiller status)? flags or null.
  function plantRunning(ctx) {
    return ctxAnyOn(ctx, ['boilerStatus', 'chillerStatus', 'pumpStatus'], limit('stageOn'));
  }
  function ruleWaterReset(ctx) {
    var kind = ctx.plant === 'chilled' ? 'Chilled water' : 'Hot water';
    var id = ctx.plant === 'chilled' ? 'chw-no-reset' : 'hw-no-reset';
    var title = kind + ' supply temperature does not reset with outdoor temperature';
    var keys = ['waterResetBandF', 'waterOutdoorRangeF', 'waterWarmF', 'minDays'];
    var outdoor = ctxOutdoor(ctx);
    if (!ctxHas(ctx, 'waterSupply')) return noPoint(ctx, id, 'energy', title, 'No ' + kind.toLowerCase() + ' supply temperature point: not judged', keys);
    if (!outdoor) return noPoint(ctx, id, 'energy', title, 'No outdoor air temperature point in this unit or building: not judged', keys);
    var supply = ctxGrid(ctx, 'waterSupply');
    var running = plantRunning(ctx);
    var bins = {};
    var outdoorValues = [];
    var supplyValues = [];
    var flags = new Float64Array(ctx.cells);
    for (var i = 0; i < ctx.cells; i++) {
      if (!isFinite(supply[i]) || !isFinite(outdoor.grid[i])) continue;
      if (running && running[i] !== 1) continue;
      var bin = Math.floor(outdoor.grid[i] / 10) * 10;
      (bins[bin] = bins[bin] || []).push(supply[i]);
      outdoorValues.push(outdoor.grid[i]);
      supplyValues.push(supply[i]);
    }
    var days = hoursOf(ctx, outdoorValues.length) / 24;
    var outdoorEnds = percentiles(outdoorValues, [0.02, 0.98]);
    var oLow = outdoorEnds[0];
    var oHigh = outdoorEnds[1];
    if (days < 7 || oHigh - oLow < limit('waterOutdoorRangeF'))
      return result(ctx, id, 'energy', 'too-short', title, days < 7 ? 'Too little time with the plant running and the outdoor air (' + num(days, 1) + ' days).' : 'The outdoor temperature moved only ' + num(oHigh - oLow) + '\u00B0F in the data: a reset is judged over ' + limit('waterOutdoorRangeF') + '\u00B0F or more.', { limitText: limitText(keys) });
    var medians = Object.keys(bins)
      .map(Number)
      .sort(function (a, b) {
        return a - b;
      })
      .filter(function (b) {
        return bins[b].length * ctx.step >= 6 * HOUR;
      })
      .map(function (b) {
        return { bin: b, value: median(bins[b]) };
      });
    var coolestSupply = medians.reduce(function (a, b) {
      return b.value < a.value ? b : a;
    }, medians[0]);
    var hottestSupply = medians.reduce(function (a, b) {
      return b.value > a.value ? b : a;
    }, medians[0]);
    var coldest = medians[0];
    var warmest = medians[medians.length - 1];
    var band = hottestSupply.value - coolestSupply.value;
    var supplyEnds = percentiles(supplyValues, [0.05, 0.95]);
    var sp = supplyEnds[0];
    var spHigh = supplyEnds[1];
    var noReset = band < limit('waterResetBandF');
    // the hours of the waste: warm weather with the supply as hot as the cold weather supply minus 10 F (hot water), or as cold as ... (chilled)
    var warmHours = 0;
    for (var k = 0; k < ctx.cells; k++) {
      if (!isFinite(supply[k]) || !isFinite(outdoor.grid[k]) || (running && running[k] !== 1)) continue;
      var warm = ctx.plant === 'chilled' ? outdoor.grid[k] <= 45 : outdoor.grid[k] >= limit('waterWarmF');
      var hotSupply = ctx.plant === 'chilled' ? supply[k] <= coldest.value + 3 : supply[k] >= (ctx.plant === 'chilled' ? 0 : coldest.value - 10);
      if (warm && hotSupply && noReset) flags[k] = 1;
    }
    var hours = hoursOf(ctx, countFlags(flags));
    // hot water stays an opportunity; for chilled water a cold weather supply can be a chiller or a free cooling heat exchanger: a check
    var state = noReset ? (ctx.plant === 'chilled' ? 'check' : 'opportunity') : 'ok';
    var window = worstWindow(ctx, flags);
    var sentence = noReset
      ? kind + ' supply stays at ' + num(sp) + ' to ' + num(spHigh) + '\u00B0F from ' + num(oLow) + ' to ' + num(oHigh) + '\u00B0F outdoor (' + num(days, 1) + ' days with the plant running). It does not reset with the outdoor temperature.' + (ctx.plant === 'chilled' ? ' Open question: what makes the cold water in cold weather (a chiller or a free cooling heat exchanger)?' : '')
      : kind + ' supply moves from ' + degrees(coolestSupply.value) + ' to ' + degrees(hottestSupply.value) + ' with the outdoor temperature: it resets.';
    return result(ctx, id, 'energy', state, title, sentence, {
      numbers: makeNumbers([['Hours in ' + (ctx.plant === 'chilled' ? 'cold' : 'warm') + ' weather with the supply unchanged', num(hours), 'h'], ['Supply, 5th to 95th percentile', num(sp) + ' to ' + num(spHigh), '\u00B0F'], ['Outdoor range', num(oLow) + ' to ' + num(oHigh), '\u00B0F']]),
      formula: 'Median supply per 10\u00B0F outdoor band: ' + medians.map(function (m) {
        return m.bin + '\u00B0F: ' + num(m.value);
      }).join(', ') + '. Spread of the band medians = ' + num(band, 1) + '\u00B0F; no reset below ' + limit('waterResetBandF') + '\u00B0F. Outdoor air: ' + outdoor.from,
      hours: hours,
      periodStart: ctx.first,
      periodEnd: ctx.last,
      showFrom: window.from,
      showTo: window.to,
      pointNames: ctxNames(ctx, ['waterSupply']).concat(outdoor.names).concat(running ? running.names : []),
      limitText: limitText(keys),
    });
  }

  function ruleWarmHeatingPlant(ctx) {
    var id = 'heating-plant-warm';
    var title = 'Heating plant runs in warm weather';
    var keys = ['heatPlantWarmF', 'minHours'];
    if (ctx.plant !== 'hot') return null;
    var outdoor = ctxOutdoor(ctx);
    var boilers = ctxAnyOn(ctx, ['boilerStatus'], limit('stageOn'));
    if (!boilers) return noPoint(ctx, id, 'energy', title, 'No boiler status point: not judged', keys);
    if (!outdoor) return noPoint(ctx, id, 'energy', title, 'No outdoor air temperature point in this unit or building: not judged', keys);
    var j = judged(ctx, [boilers, outdoor.grid]);
    if (j.hours < limit('minDays') * 24) return result(ctx, id, 'energy', 'too-short', title, 'Too little data with boiler and outdoor air (' + num(j.hours) + ' hours).', { limitText: limitText(keys) });
    var flags = new Float64Array(ctx.cells);
    var on = 0;
    var warmCells = 0;
    for (var i = 0; i < ctx.cells; i++) {
      if (!isFinite(boilers[i]) || !isFinite(outdoor.grid[i]) || outdoor.grid[i] < limit('heatPlantWarmF')) continue;
      warmCells++;
      if (boilers[i] === 1) {
        flags[i] = 1;
        on++;
      }
    }
    var hours = hoursOf(ctx, on);
    var warmHours = hoursOf(ctx, warmCells);
    var window = worstWindow(ctx, flags);
    var state = hours >= limit('minHours') ? 'check' : 'ok';
    return result(ctx, id, 'energy', state, title,
      state === 'ok' ? 'A boiler ran ' + num(hours, 1) + ' hours above ' + limit('heatPlantWarmF') + '\u00B0F outdoor: below the limit.' : 'A boiler status was on ' + num(hours) + ' of ' + num(warmHours) + ' hours above ' + limit('heatPlantWarmF') + '\u00B0F outdoor. Open question: is this heat needed (reheat, domestic or process load)? Outdoor air from ' + outdoor.from + '.',
      {
        numbers: makeNumbers([['Hours with a boiler on', num(hours), 'h'], ['Hours above the limit', num(warmHours), 'h']]),
        formula: 'Hours = cells of ' + ctx.stepMin + ' minutes with a boiler status on and the outdoor air at ' + limit('heatPlantWarmF') + '\u00B0F or more = ' + num(on) + ' x ' + ctx.stepMin + ' min = ' + num(hours, 1) + ' h',
        hours: hours,
        periodStart: cellTime(ctx, j.from),
        periodEnd: cellTime(ctx, j.to),
        showFrom: window.from,
        showTo: window.to,
        pointNames: boilers.names.concat(outdoor.names),
        limitText: limitText(keys),
      });
  }

  function ruleColdCooling(ctx) {
    var id = 'cooling-cold-weather';
    var title = 'Cooling runs in cold weather';
    var keys = ['coolPlantColdF', 'minHours'];
    var outdoor = ctxOutdoor(ctx);
    var cool = ctxAnyOn(ctx, ['chillerStatus'], limit('stageOn')) || onFlags(ctx, ['coolStage']);
    if (!cool) return null;
    if (!outdoor) return noPoint(ctx, id, 'energy', title, 'No outdoor air temperature point in this unit or building: not judged', keys);
    var fan = ctxHas(ctx, 'chillerStatus') ? null : ctxFan(ctx);
    var j = judged(ctx, [cool, outdoor.grid].concat(fan ? [fan.flags] : []));
    if (j.hours < limit('minDays') * 24) return result(ctx, id, 'energy', 'too-short', title, 'Too little data with cooling and outdoor air (' + num(j.hours) + ' hours).', { limitText: limitText(keys) });
    var flags = new Float64Array(ctx.cells);
    var on = 0;
    var coldCells = 0;
    for (var i = 0; i < ctx.cells; i++) {
      if (!isFinite(cool[i]) || !isFinite(outdoor.grid[i]) || outdoor.grid[i] >= limit('coolPlantColdF')) continue;
      if (fan && fan.flags[i] !== 1) continue;
      coldCells++;
      if (cool[i] === 1) {
        flags[i] = 1;
        on++;
      }
    }
    var hours = hoursOf(ctx, on);
    var window = worstWindow(ctx, flags);
    var state = hours >= limit('minHours') ? 'check' : 'ok';
    return result(ctx, id, 'energy', state, title,
      state === 'ok' ? 'Cooling ran ' + num(hours, 1) + ' hours below ' + limit('coolPlantColdF') + '\u00B0F outdoor: below the limit.' : 'Cooling (' + cool.names.join(', ') + ') was on ' + num(hours) + ' hours below ' + limit('coolPlantColdF') + '\u00B0F outdoor. Open question: is a process or a room load the reason? Outdoor air from ' + outdoor.from + '.',
      {
        numbers: makeNumbers([['Hours with cooling on', num(hours), 'h'], ['Hours below the limit', num(hoursOf(ctx, coldCells)), 'h']]),
        formula: 'Hours = cells of ' + ctx.stepMin + ' minutes with cooling on and the outdoor air below ' + limit('coolPlantColdF') + '\u00B0F = ' + num(on) + ' x ' + ctx.stepMin + ' min = ' + num(hours, 1) + ' h',
        hours: hours,
        periodStart: cellTime(ctx, j.from),
        periodEnd: cellTime(ctx, j.to),
        showFrom: window.from,
        showTo: window.to,
        pointNames: cool.names.concat(outdoor.names),
        limitText: limitText(keys),
      });
  }

  function ruleSnowMelt(ctx) {
    var id = 'snow-melt-warm';
    var title = 'Snow melt runs above freezing';
    var keys = ['snowMeltF', 'minHours'];
    if (!ctx.snow) return null;
    var outdoor = ctxOutdoor(ctx);
    var run = ctxAnyOn(ctx, ['pumpStatus', 'boilerStatus', 'fanStatus'], limit('stageOn'));
    if (!run) return noPoint(ctx, id, 'energy', title, 'No pump or status point of the snow melt: not judged', keys);
    if (!outdoor) return noPoint(ctx, id, 'energy', title, 'No outdoor air temperature point in this unit or building: not judged', keys);
    var j = judged(ctx, [run, outdoor.grid]);
    if (j.hours < limit('minDays') * 24) return result(ctx, id, 'energy', 'too-short', title, 'Too little data (' + num(j.hours) + ' hours).', { limitText: limitText(keys) });
    var flags = new Float64Array(ctx.cells);
    var on = 0;
    for (var i = 0; i < ctx.cells; i++) if (run[i] === 1 && isFinite(outdoor.grid[i]) && outdoor.grid[i] > limit('snowMeltF')) {
      flags[i] = 1;
      on++;
    }
    var hours = hoursOf(ctx, on);
    var window = worstWindow(ctx, flags);
    var state = hours >= limit('minHours') ? 'check' : 'ok';
    return result(ctx, id, 'energy', state, title,
      state === 'ok' ? 'Snow melt ran ' + num(hours, 1) + ' hours above ' + limit('snowMeltF') + '\u00B0F: below the limit.' : 'The snow melt was on ' + num(hours) + ' hours above ' + limit('snowMeltF') + '\u00B0F outdoor. Open question: was there snow or ice (the data has no precipitation point)?',
      {
        numbers: makeNumbers([['Hours', num(hours), 'h']]),
        formula: 'Hours = cells of ' + ctx.stepMin + ' minutes with the snow melt on and the outdoor air above ' + limit('snowMeltF') + '\u00B0F = ' + num(on) + ' x ' + ctx.stepMin + ' min = ' + num(hours, 1) + ' h',
        hours: hours,
        periodStart: cellTime(ctx, j.from),
        periodEnd: cellTime(ctx, j.to),
        showFrom: window.from,
        showTo: window.to,
        pointNames: run.names.concat(outdoor.names),
        limitText: limitText(keys),
      });
  }

  // Short cycles: the runs of a stage, compressor, boiler, chiller or fan from the raw change samples.
  function runsOf(point) {
    var t = point.t;
    var y = point.y;
    var runs = [];
    var onSince = null;
    for (var i = 0; i < t.length; i++) {
      var on = y[i] > 0.5;
      if (on && onSince === null) onSince = t[i];
      else if (!on && onSince !== null) {
        runs.push({ from: onSince, to: t[i] });
        onSince = null;
      }
    }
    return runs;
  }
  function ruleShortCycles(ctx) {
    var out = [];
    var keys = ['cycleMedianMin', 'cycleStartsPerDay', 'cycleMinStarts', 'chatterRunSec', 'chatterMinRuns'];
    var roles = ['heatStage', 'coolStage', 'compressor', 'boilerStatus', 'chillerStatus', 'fanStatus'];
    roles.forEach(function (role) {
      (ctx.byRole[role] || []).forEach(function (point) {
        if (point.t.length < 20) return;
        var runs = runsOf(point);
        if (runs.length < 20) return;
        var span = (point.t[point.t.length - 1] - point.t[0]) / DAY;
        if (span < limit('minDays')) return;
        var lengths = runs.map(function (r) {
          return r.to - r.from;
        });
        var minutes = median(lengths) / 60000;
        var perDay = runs.length / span;
        var chatter = lengths.filter(function (l) {
          return l < limit('chatterRunSec') * 1000;
        });
        // one kind per point: half of the runs or more under a minute = many short runs; else short cycles
        var isChatter = chatter.length >= limit('chatterMinRuns') && chatter.length >= limit('chatterShare') * runs.length;
        var isCycle = !isChatter && minutes <= limit('cycleMedianMin') && perDay >= limit('cycleStartsPerDay') && runs.length >= limit('cycleMinStarts');
        if (!isChatter && !isCycle) return;
        var flags = null;
        var from = point.t[0];
        var to = point.t[point.t.length - 1];
        var busiest = {};
        runs.forEach(function (r) {
          var d = Math.floor(r.from / DAY);
          busiest[d] = (busiest[d] || 0) + 1;
        });
        var bestDay = Object.keys(busiest).map(Number).sort(function (a, b) {
          return busiest[b] - busiest[a];
        })[0];
        var year = span >= 300 ? ' (Estimated about ' + num((runs.length / span) * 365) + ' starts a year at this rate)' : '';
        var cycleNumbers = makeNumbers([['Starts of ' + point.name, num(runs.length), ''], ['Starts a day', num(perDay, 1), ''], ['Median run', num(minutes, 1), 'min'], ['Runs under 1 minute', num(chatter.length), '']]);
        var cycleFormula = 'Runs from the raw change samples of ' + point.name + ': ' + num(runs.length) + ' starts / ' + num(span, 1) + ' days = ' + num(perDay, 1) + ' a day; median run ' + num(minutes, 1) + ' min';
        var onHours = lengths.reduce(function (a, b) {
          return a + b;
        }, 0) / HOUR;
        var shared = { numbers: cycleNumbers, formula: cycleFormula, hours: onHours, periodStart: from, periodEnd: to, pointNames: [point.name] };
        if (isCycle)
          out.push(result(ctx, 'short-cycles', 'energy', 'opportunity', 'Short cycles',
            point.name + ' started ' + num(runs.length) + ' times in ' + num(span) + ' days (' + num(perDay, 1) + ' a day) with a median run of ' + num(minutes, 1) + ' minutes, ' + between(from, to) + '.' + year,
            Object.assign({}, shared, { showFrom: Math.max(from, bestDay * DAY - DAY), showTo: Math.min(to, bestDay * DAY + 3 * DAY), limitText: limitText(keys) })));
        if (isChatter)
          out.push(result(ctx, 'chatter', 'energy', 'check', 'Many runs shorter than 1 minute',
            point.name + ' had ' + num(chatter.length) + ' of its ' + num(runs.length) + ' runs shorter than ' + limit('chatterRunSec') + ' seconds, ' + between(from, to) + '. Open question: what does this signal drive (the logic and the minimum on and off times)?',
            Object.assign({}, shared, { showFrom: Math.max(from, bestDay * DAY - DAY / 2), showTo: Math.min(to, bestDay * DAY + 1.5 * DAY), limitText: limitText(keys) })));
      });
    });
    return onePerUnit(out);
  }
  /** One result per check for a unit: a fan that starts with its cooling stage is one thing to look at, not two. The point with the most run hours is first; each point keeps its sentence and numbers. */
  function onePerUnit(list) {
    var byId = {};
    list.forEach(function (one) {
      (byId[one.id] = byId[one.id] || []).push(one);
    });
    return Object.keys(byId).map(function (id) {
      var all = byId[id].sort(function (a, b) {
        return b.hours - a.hours;
      });
      function each(field) {
        return all.map(function (one) {
          return one[field];
        });
      }
      return Object.assign({}, all[0], {
        sentence: each('sentence').join(' '),
        formula: each('formula').join('. '),
        numbers: [].concat.apply([], each('numbers')),
        pointNames: [].concat.apply([], each('pointNames')),
        periodStart: Math.min.apply(null, each('periodStart')),
        periodEnd: Math.max.apply(null, each('periodEnd')),
      });
    });
  }

  function ruleLowDeltaT(ctx) {
    if (!ctx.plant) return null;
    var id = 'low-delta-t';
    var title = 'Low water temperature difference';
    var keys = [ctx.plant === 'chilled' ? 'deltaTChilledF' : 'deltaTHotF', 'minHours'];
    if (!ctxHas(ctx, 'waterSupply') || !ctxHas(ctx, 'waterReturn')) return noPoint(ctx, id, 'energy', title, 'No supply and return water temperature points: not judged', keys);
    var pump = ctxAnyOn(ctx, ['pumpStatus'], limit('stageOn'));
    if (!pump) return noPoint(ctx, id, 'energy', title, 'No pump status point: not judged', keys);
    var outdoor = ctxOutdoor(ctx);
    var supply = ctxGrid(ctx, 'waterSupply');
    var back = ctxGrid(ctx, 'waterReturn');
    var diffs = [];
    var flags = new Float64Array(ctx.cells);
    var lim = ctx.plant === 'chilled' ? limit('deltaTChilledF') : limit('deltaTHotF');
    var low = 0;
    for (var i = 0; i < ctx.cells; i++) {
      if (pump[i] !== 1 || !isFinite(supply[i]) || !isFinite(back[i])) continue;
      if (outdoor && isFinite(outdoor.grid[i])) {
        if (ctx.plant === 'hot' && outdoor.grid[i] >= 50) continue;
        if (ctx.plant === 'chilled' && outdoor.grid[i] <= 65) continue;
      }
      var d = ctx.plant === 'chilled' ? back[i] - supply[i] : supply[i] - back[i];
      diffs.push(d);
      if (d < lim) {
        flags[i] = 1;
        low++;
      }
    }
    if (diffs.length * ctx.step < limit('minDays') * 24 * HOUR * 0.5) return result(ctx, id, 'energy', 'too-short', title, 'Too little time with the pump on and ' + (outdoor ? 'the loaded weather' : 'both temperatures') + ' (' + num(hoursOf(ctx, diffs.length)) + ' hours).', { limitText: limitText(keys) });
    var med = median(diffs);
    var hours = hoursOf(ctx, low);
    var state = med < lim && hours >= limit('minHours') ? 'check' : 'ok';
    var window = worstWindow(ctx, flags);
    return result(ctx, id, 'energy', state, title,
      state === 'ok' ? 'The water temperature difference is a median ' + degrees(med) + ' while the pump runs: not below the limit.' : 'The water temperature difference is a median ' + degrees(med) + ' while the pump runs (' + num(hours) + ' hours below ' + lim + '\u00B0F). Open question: what load do the coils carry in these hours?',
      {
        numbers: makeNumbers([['Median difference', num(med, 1), '\u00B0F'], ['Hours below the limit', num(hours), 'h']]),
        formula: 'Difference = ' + (ctx.plant === 'chilled' ? 'return - supply' : 'supply - return') + ' while a pump status is on' + (outdoor ? ' and the outdoor air is ' + (ctx.plant === 'chilled' ? 'above 65\u00B0F' : 'below 50\u00B0F') : '') + '; median ' + num(med, 1) + '\u00B0F',
        hours: hours,
        periodStart: ctx.first,
        periodEnd: ctx.last,
        showFrom: window.from,
        showTo: window.to,
        pointNames: ctxNames(ctx, ['waterSupply', 'waterReturn']).concat(pump.names),
        limitText: limitText(keys),
      });
  }

  // A unit that runs far longer than the units of the same kind in its building (peers from peerSummary).
  function rulePeers(ctx) {
    var id = 'hours-vs-peers';
    var title = 'Runs many more hours than the units of the same kind';
    var keys = ['peerRatio', 'peerMinHours', 'peerDays'];
    var own = unitHoursPerWeek(ctx);
    if (!own) return null;
    // only units with the same basis are compared (occupied point, fan status or command)
    var peers = (ctx.unit.peers || []).filter(function (p) {
      return p.name !== ctx.name && p.family === familyOf(ctx.name) && p.basis === own.basis && isFinite(p.hoursPerWeek);
    });
    if (peers.length < 2) return null;
    var others = peers.map(function (p) {
      return p.hoursPerWeek;
    });
    var med = median(others);
    var extra = own.hoursPerWeek - med;
    var state = own.hoursPerWeek >= limit('peerRatio') * med && extra >= limit('peerMinHours') ? 'opportunity' : 'ok';
    return result(ctx, id, 'energy', state, title,
      state === 'ok'
        ? 'The unit runs ' + num(own.hoursPerWeek) + ' hours a week; the units of its kind in the building run a median ' + num(med) + ': no large difference.'
        : 'The unit runs ' + num(own.hoursPerWeek) + ' hours a week; ' + peers.length + ' units of its kind in the building run a median ' + num(med) + ' (' + num(extra) + ' hours a week more). Open question: does anyone need this area in these extra hours?',
      {
        numbers: makeNumbers([['This unit', num(own.hoursPerWeek), 'h a week'], ['Median of the other ' + peers.length + ' units', num(med), 'h a week'], ['Extra', num(extra), 'h a week']]),
        formula: own.from + ' on, hours a week = hours on / days of data x 7 = ' + num(own.hoursPerWeek, 1) + '. Others: ' + peers.map(function (p) {
          return p.name + ' ' + num(p.hoursPerWeek);
        }).join(', '),
        hours: extra * (own.days / 7),
        periodStart: own.start,
        periodEnd: own.end,
        showFrom: own.end - 14 * DAY > own.start ? own.end - 14 * DAY : own.start,
        showTo: own.end,
        pointNames: own.names,
        limitText: limitText(keys),
      });
  }
  // The kind of a unit by its name: "RTU", "FU", "AHU" ... (the letters before the number).
  function familyOf(name) {
    var m = String(name || '').match(/\b(AHU|RTU|FU|ERV|ERU|MAU|MUA|DOAS|HRU|ASU|SS|F|VAV|CUH)\b[- ]?\d*[A-Za-z]*\s*$/i) || String(name || '').match(/\b(AHU|RTU|FU|ERV|ERU|MAU|MUA|DOAS|HRU|ASU|SS|VAV)\b/i);
    return m ? m[1].toUpperCase() : '';
  }
  // Hours a week the unit runs: the occupied command when it has one (the schedule of the unit), else the fan.
  function unitHoursPerWeek(ctx) {
    var flags = null;
    var from = '';
    var names = [];
    var basis = '';
    if (ctxHas(ctx, 'occupied')) {
      basis = 'occupied';
      flags = ctxGrid(ctx, 'occupied');
      from = ctxPoint(ctx, 'occupied').name;
      names = [from];
    } else {
      var fan = ctxFan(ctx);
      if (fan) {
        basis = 'fan status';
        flags = fan.flags;
        from = fan.from;
        names = ctxNames(ctx, fan.roles);
      } else if (ctxHas(ctx, 'fanEnable')) {
        basis = 'command';
        flags = ctxAnyOn(ctx, ['fanEnable'], limit('stageOn'));
        from = ctxPoint(ctx, 'fanEnable').name + ' (a command, not fan status)';
        names = flags.names;
      } else return null;
    }
    var on = 0;
    var seen = 0;
    var a = -1;
    var b = -1;
    var firstCell = 0;
    for (var back = ctx.cells - 1; back >= 0; back--) if (isFinite(flags[back])) {
      firstCell = Math.max(0, back - Math.round((limit('peerDays') * DAY) / ctx.step));
      break;
    }
    for (var i = firstCell; i < ctx.cells; i++) {
      if (!isFinite(flags[i])) continue;
      seen++;
      if (a < 0) a = i;
      b = i;
      if (flags[i] > 0.5) on++;
    }
    var days = (seen * ctx.step) / DAY;
    if (days < 14) return null;
    return { hoursPerWeek: (hoursOf(ctx, on) / days) * 7, days: days, basis: basis, from: from, names: names, start: cellTime(ctx, a), end: cellTime(ctx, b) };
  }
  function peerSummary(unit) {
    var ctx = makeContext(unit);
    var own = unitHoursPerWeek(ctx);
    return { name: ctx.name, family: familyOf(ctx.name), basis: own ? own.basis : '', hoursPerWeek: own ? own.hoursPerWeek : NaN, from: own ? own.from : '' };
  }

  // ======================================== FAULT CHECKS ====================================================================================================
  function ruleSupplyNotReached(ctx) {
    var id = 'supply-not-reached';
    var title = 'Supply air temperature away from its set point';
    var keys = ['satDeviationF', 'faultMinEpisodeHours', 'faultMinHours', 'sideOfSetpoint'];
    var fan = ctxFan(ctx);
    if (!ctxHas(ctx, 'supplyTemp') || !ctxHas(ctx, 'supplySp')) return noPoint(ctx, id, 'fault', title, 'No ' + (!ctxHas(ctx, 'supplyTemp') ? 'supply air temperature' : 'supply air temperature set point') + ' point: not judged', keys);
    if (!fan) return noPoint(ctx, id, 'fault', title, 'No supply fan status or speed point: not judged', keys);
    var supply = ctxGrid(ctx, 'supplyTemp');
    var sp = ctxGrid(ctx, 'supplySp');
    var j = judged(ctx, [fan.flags, supply, sp]);
    if (j.hours < limit('minDays') * 24 * 0.5) return result(ctx, id, 'fault', 'too-short', title, 'Too little data with the fan, supply air and its set point together (' + num(j.hours) + ' hours).', { limitText: limitText(keys) });
    var flags = new Float64Array(ctx.cells);
    var sum = 0;
    var n = 0;
    // above the set point counts only when the unit can cool; below only when it can heat
    var canHeat = ctxHas(ctx, 'heatValve') || ctxHas(ctx, 'heatStage');
    var canCool = ctxHas(ctx, 'coolValve') || ctxHas(ctx, 'coolStage');
    if (!canHeat && !canCool) return noPoint(ctx, id, 'fault', title, 'No heating or cooling point to show which way the supply air can move: not judged', keys);
    for (var i = 0; i < ctx.cells; i++) {
      if (fan.flags[i] !== 1 || !isFinite(supply[i]) || !isFinite(sp[i])) continue;
      var diff = supply[i] - sp[i];
      if ((diff > limit('satDeviationF') && canCool) || (-diff > limit('satDeviationF') && canHeat)) flags[i] = 1;
    }
    var episodes = episodeFlags(ctx, flags, limit('faultMinEpisodeHours') * HOUR, 0);
    for (var k = 0; k < ctx.cells; k++) if (episodes.flags[k] === 1) {
      sum += supply[k] - sp[k];
      n++;
    }
    var avg = n ? sum / n : 0;
    var state = episodes.hours >= limit('faultMinHours') ? 'check' : 'ok';
    var window = worstWindow(ctx, episodes.flags);
    return result(ctx, id, 'fault', state, title,
      state === 'ok'
        ? 'Supply air stayed within ' + limit('satDeviationF') + '\u00B0F of its set point (' + num(episodes.hours, 1) + ' hours away).'
        : 'Supply air was more than ' + limit('satDeviationF') + '\u00B0F from its set point for ' + num(episodes.hours) + ' hours while the fan ran (on average ' + degrees(Math.abs(avg)) + ' ' + (avg >= 0 ? 'above' : 'below') + ' it).',
      {
        numbers: makeNumbers([['Hours away', num(episodes.hours), 'h'], ['Average distance from the set point', num(Math.abs(avg), 1), '\u00B0F']]),
        formula: 'Hours = cells of ' + ctx.stepMin + ' minutes with ' + fan.from + ' on and |supply - set point| > ' + limit('satDeviationF') + '\u00B0F (above only with a cooling point, below only with a heating point), in periods of 1 hour or more = ' + num(episodes.hours, 1) + ' h',
        hours: episodes.hours,
        periodStart: cellTime(ctx, j.from),
        periodEnd: cellTime(ctx, j.to),
        showFrom: window.from,
        showTo: window.to,
        pointNames: ctxNames(ctx, ['supplyTemp', 'supplySp']),
        limitText: limitText(keys),
      });
  }

  function ruleZoneOutOfBand(ctx) {
    var id = 'zone-out-of-band';
    var title = 'Zone outside its set points';
    var keys = ['zoneDeviationF', 'faultMinEpisodeHours', 'faultMinHours'];
    if (!ctxHas(ctx, 'zoneTemp') || !ctxHas(ctx, 'zoneHeatSp') || !ctxHas(ctx, 'zoneCoolSp'))
      return noPoint(ctx, id, 'fault', title, 'No ' + (!ctxHas(ctx, 'zoneTemp') ? 'zone temperature' : 'heating and cooling set point') + ' point: not judged', keys);
    var fan = ctxFan(ctx);
    var zone = ctxGrid(ctx, 'zoneTemp');
    var heatSp = ctxGrid(ctx, 'zoneHeatSp');
    var coolSp = ctxGrid(ctx, 'zoneCoolSp');
    var grids = [zone, heatSp, coolSp].concat(fan ? [fan.flags] : []);
    var j = judged(ctx, grids);
    if (j.hours < limit('minDays') * 24 * 0.5) return result(ctx, id, 'fault', 'too-short', title, 'Too little data with the zone temperature and both set points together (' + num(j.hours) + ' hours).', { limitText: limitText(keys) });
    var flags = new Float64Array(ctx.cells);
    var sum = 0;
    for (var i = 0; i < ctx.cells; i++) {
      if (!isFinite(zone[i]) || !isFinite(heatSp[i]) || !isFinite(coolSp[i])) continue;
      if (fan && fan.flags[i] !== 1) continue;
      if (zone[i] > coolSp[i] + limit('zoneDeviationF') || zone[i] < heatSp[i] - limit('zoneDeviationF')) flags[i] = 1;
    }
    var episodes = episodeFlags(ctx, flags, limit('faultMinEpisodeHours') * HOUR, 0);
    var worst = 0;
    for (var k = 0; k < ctx.cells; k++) if (episodes.flags[k] === 1) {
      var off = zone[k] > coolSp[k] ? zone[k] - coolSp[k] : heatSp[k] - zone[k];
      if (off > worst) worst = off;
    }
    var state = episodes.hours >= limit('faultMinHours') ? 'check' : 'ok';
    var window = worstWindow(ctx, episodes.flags);
    return result(ctx, id, 'fault', state, title,
      state === 'ok'
        ? 'The zone stayed inside its set points (within ' + limit('zoneDeviationF') + '\u00B0F) in all but ' + num(episodes.hours, 1) + ' hours.'
        : 'The zone was more than ' + limit('zoneDeviationF') + '\u00B0F outside its heating or cooling set point for ' + num(episodes.hours) + ' hours' + (fan ? ' while the unit ran' : '') + ' (largest ' + degrees(worst) + ').',
      {
        numbers: makeNumbers([['Hours outside', num(episodes.hours), 'h'], ['Largest deviation', num(worst, 1), '\u00B0F']]),
        formula: 'Hours = cells of ' + ctx.stepMin + ' minutes ' + (fan ? 'with ' + fan.from + ' on ' : '') + 'and the zone temperature above the cooling set point + ' + limit('zoneDeviationF') + '\u00B0F or below the heating set point - ' + limit('zoneDeviationF') + '\u00B0F, in periods of 1 hour or more = ' + num(episodes.hours, 1) + ' h',
        hours: episodes.hours,
        periodStart: cellTime(ctx, j.from),
        periodEnd: cellTime(ctx, j.to),
        showFrom: window.from,
        showTo: window.to,
        pointNames: ctxNames(ctx, ['zoneTemp', 'zoneHeatSp', 'zoneCoolSp']).concat(fan ? ctxNames(ctx, fan.roles) : []),
        limitText: limitText(keys),
      });
  }

  // A valve, damper or stage at 100% for a long time while the supply air or the zone is not at its set point.
  function ruleSaturated(ctx) {
    var id = 'saturated';
    var title = 'Valve, damper or stage at 100% with the set point not reached';
    var keys = ['saturatedEpisodeHours', 'satDeviationF', 'zoneDeviationF', 'heatingFullColdF', 'coolingFullHotF', 'faultMinHours'];
    var fan = ctxFan(ctx);
    var outdoor = ctxOutdoor(ctx);
    var supply = ctxHas(ctx, 'supplyTemp') && ctxHas(ctx, 'supplySp') ? { t: ctxGrid(ctx, 'supplyTemp'), sp: ctxGrid(ctx, 'supplySp') } : null;
    var candidates = [];
    ['heatValve', 'coolValve'].forEach(function (role) {
      (ctx.byRole[role] || []).forEach(function (point, index) {
        if (point.kind && point.kind.binary) return;
        candidates.push({ role: role, point: point, grid: ctxGrid(ctx, role, index) });
      });
    });
    if (!candidates.length) return noPoint(ctx, id, 'fault', title, 'No heating or cooling valve point: not judged', keys);
    if (!supply) return noPoint(ctx, id, 'fault', title, 'No supply air temperature and set point to show that the set point is not reached: not judged', keys);
    if (!fan) return noPoint(ctx, id, 'fault', title, 'No supply fan status or speed point: not judged', keys);
    var found = [];
    var best = null;
    candidates.forEach(function (c) {
      var flags = new Float64Array(ctx.cells);
      for (var i = 0; i < ctx.cells; i++) {
        if (fan.flags[i] !== 1 || !isFinite(c.grid[i]) || c.grid[i] < 99.5 || !isFinite(supply.t[i]) || !isFinite(supply.sp[i])) continue;
        var out = outdoor && isFinite(outdoor.grid[i]) ? outdoor.grid[i] : NaN;
        if (c.role === 'heatValve' && isFinite(out) && out < limit('heatingFullColdF')) continue; // the coil at full output in cold weather is not a result
        if (c.role === 'coolValve' && isFinite(out) && out > limit('coolingFullHotF')) continue;
        var away = c.role === 'heatValve' ? supply.sp[i] - supply.t[i] : supply.t[i] - supply.sp[i];
        if (away > limit('satDeviationF')) flags[i] = 1;
      }
      var episodes = episodeFlags(ctx, flags, limit('saturatedEpisodeHours') * HOUR, 0);
      if (episodes.hours >= limit('faultMinHours')) found.push({ c: c, episodes: episodes });
    });
    if (!found.length) return result(ctx, id, 'fault', 'ok', title, 'No valve stayed at 100% for ' + limit('saturatedEpisodeHours') + ' hours or more with the supply air away from its set point.', { limitText: limitText(keys) });
    found.sort(function (a, b) {
      return b.episodes.hours - a.episodes.hours;
    });
    var top = found[0];
    var window = worstWindow(ctx, top.episodes.flags);
    return result(ctx, id, 'fault', 'check', title,
      top.c.point.name + ' was at 100% for ' + num(top.episodes.hours) + ' hours while the supply air was more than ' + limit('satDeviationF') + '\u00B0F from its set point' + (found.length > 1 ? '; ' + (found.length - 1) + ' other valve(s) also' : '') + '.',
      {
        numbers: makeNumbers(found.map(function (f) {
          return [f.c.point.name + ' at 100%', num(f.episodes.hours), 'h'];
        })),
        formula: 'Hours = cells of ' + ctx.stepMin + ' minutes with the fan on, ' + top.c.point.name + ' at 100% and supply air more than ' + limit('satDeviationF') + '\u00B0F away from its set point (' + (top.c.role === 'heatValve' ? 'below' : 'above') + '), in periods of 6 hours or more = ' + num(top.episodes.hours, 1) + ' h',
        hours: top.episodes.hours,
        periodStart: ctx.first,
        periodEnd: ctx.last,
        showFrom: window.from,
        showTo: window.to,
        pointNames: found.map(function (f) {
          return f.c.point.name;
        }).concat(ctxNames(ctx, ['supplyTemp', 'supplySp'])),
        limitText: limitText(keys),
      });
  }

  function ruleFanStatusEnable(ctx) {
    var id = 'fan-status-enable';
    var title = 'Fan status does not follow fan enable';
    var keys = ['enableMismatchHours', 'runMinHours', 'stageOn'];
    if (!ctxHas(ctx, 'fanStatus') || !ctxHas(ctx, 'fanEnable')) return noPoint(ctx, id, 'fault', title, 'No ' + (!ctxHas(ctx, 'fanStatus') ? 'supply fan status' : 'supply fan enable') + ' point: not judged', keys);
    var status = ctxAnyOn(ctx, ['fanStatus'], limit('stageOn'));
    var enable = ctxAnyOn(ctx, ['fanEnable'], limit('stageOn'));
    var j = judged(ctx, [status, enable]);
    if (j.hours < limit('minDays') * 24 * 0.5) return result(ctx, id, 'fault', 'too-short', title, 'Too little data with fan status and enable together (' + num(j.hours) + ' hours).', { limitText: limitText(keys) });
    var difference = stateDifference(ctx, 'fanStatus', 'fanEnable', limit('runMinHours') * HOUR);
    var statusOff = difference.onlySecond; // the enable is on, the status is off
    var statusOn = difference.onlyFirst;
    var total = statusOff + statusOn;
    var state = total >= limit('enableMismatchHours') ? 'check' : 'ok';
    var window = worstWindow(ctx, statusOff >= statusOn ? difference.flagsSecond : difference.flagsFirst);
    return result(ctx, id, 'fault', state, title,
      state === 'ok'
        ? 'Fan status followed fan enable (' + num(total, 1) + ' hours of difference).'
        : 'Fan status was off while the enable was on for ' + num(statusOff) + ' hours, and on while the enable was off for ' + num(statusOn) + ' hours.',
      {
        numbers: makeNumbers([['Status off, enable on', num(statusOff), 'h'], ['Status on, enable off', num(statusOn), 'h']]),
        formula: 'Hours = the time between the samples where the status and the enable disagree, in periods of ' + limit('runMinHours') + ' hour or more: ' + num(statusOff, 1) + ' + ' + num(statusOn, 1) + ' h',
        hours: total,
        periodStart: cellTime(ctx, j.from),
        periodEnd: cellTime(ctx, j.to),
        showFrom: window.from,
        showTo: window.to,
        pointNames: status.names.concat(enable.names),
        limitText: limitText(keys),
      });
  }

  // A fan speed that keeps one value: it cannot show when the fan runs, and the hours are not counted by the other checks (takeOutHeldSpeed).
  function ruleFanSpeedHeld(ctx) {
    var id = 'fan-speed-held';
    var title = 'Fan speed signal does not move';
    var keys = ['speedHeldHours'];
    if (!ctxHas(ctx, 'fanSpeed')) return noPoint(ctx, id, 'fault', title, 'No supply fan speed point: not judged', keys);
    var fan = ctxFan(ctx);
    if (!fan.held) return result(ctx, id, 'fault', 'ok', title, fan.from + ' shows when the fan runs.', { limitText: limitText(keys) });
    if (!fan.held.length) return result(ctx, id, 'fault', 'ok', title, 'The speed signal moved.', { limitText: limitText(keys) });
    var longest = fan.held.reduce(function (a, b) {
      return b.hours > a.hours ? b : a;
    });
    var total = fan.held.reduce(function (sum, period) {
      return sum + period.hours;
    }, 0);
    return result(ctx, id, 'fault', 'check', title,
      longest.name + ' reads ' + num(longest.value, 1) + '% in every sample of ' + num(longest.hours) + ' hours. A speed signal that is locked by hand keeps its value when the fan stops, so these hours do not prove that the fan runs, and no check counts them. See if the signal is locked, and trend the supply fan status.',
      {
        numbers: makeNumbers([['Speed', num(longest.value, 1), '%'], ['Longest period at one value', num(longest.hours), 'h'], ['Periods at one value', num(fan.held.length), '']]),
        formula: 'Hours = the periods of ' + limit('speedHeldHours') + ' hours or more where the signal keeps one value above 5%: ' + fan.held.map(function (period) {
          return num(period.hours);
        }).join(' + ') + ' = ' + num(total) + ' h',
        hours: total,
        periodStart: fan.held[0].from,
        periodEnd: fan.held[fan.held.length - 1].to,
        showFrom: longest.from,
        showTo: Math.min(longest.to, longest.from + 7 * DAY),
        pointNames: ctxNames(ctx, ['fanSpeed']),
        limitText: limitText(keys),
      });
  }

  // The kinds of sensors that must move: by role or by the pane kind.
  var SENSOR_ROLES = ['zoneTemp', 'supplyTemp', 'mixedTemp', 'returnTemp', 'outdoor', 'staticPressure', 'waterSupply', 'waterReturn', 'preheatTemp'];
  function ruleSensorFlat(ctx) {
    var id = 'sensor-flat';
    var title = 'Sensor does not move';
    var keys = ['flatMinDays', 'flatMinSamples'];
    var fan = ctxFan(ctx);
    var plant = plantRunning(ctx);
    var running = fan ? fan.flags : plant;
    var flat = [];
    var checked = 0;
    SENSOR_ROLES.forEach(function (role) {
      (ctx.byRole[role] || []).forEach(function (point, index) {
        var grid = ctxGrid(ctx, role, index);
        var min = Infinity;
        var max = -Infinity;
        var cells = 0;
        var samples = 0;
        for (var i = 0; i < ctx.cells; i++) {
          if (running && running[i] !== 1) continue;
          if (!isFinite(grid[i])) continue;
          cells++;
          if (grid[i] < min) min = grid[i];
          if (grid[i] > max) max = grid[i];
        }
        if (!cells) return;
        var days = hoursOf(ctx, cells) / 24;
        if (days < limit('flatMinDays')) return;
        checked++;
        // the samples of the point inside the running time
        var inside = 0;
        for (var s = 0; s < point.t.length; s++) {
          var cell = Math.floor((point.t[s] - ctx.t0) / ctx.step);
          if (cell >= 0 && cell < ctx.cells && (!running || running[cell] === 1)) inside++;
        }
        if (inside < limit('flatMinSamples')) return;
        if (max - min === 0) flat.push({ point: point, value: min, days: days, samples: inside });
      });
    });
    if (!checked) return noPoint(ctx, id, 'fault', title, 'No sensor point with 2 days or more of running time: not judged', keys);
    if (!flat.length) return result(ctx, id, 'fault', 'ok', title, 'Every sensor moved while the unit ran.', { limitText: limitText(keys) });
    return result(ctx, id, 'fault', 'check', title,
      flat.map(function (f) {
        return f.point.name + ' stays at ' + num(f.value, 1) + ' for ' + num(f.days, 1) + ' days of running time (' + num(f.samples) + ' samples)';
      }).join('; ') + '. Does not move.',
      {
        numbers: makeNumbers(flat.map(function (f) {
          return [f.point.name, num(f.value, 1), ''];
        })),
        formula: 'Maximum - minimum of the samples inside the running time = 0 for ' + flat.map(function (f) {
          return f.point.name;
        }).join(', '),
        hours: flat.reduce(function (a, f) {
          return Math.max(a, f.days * 24);
        }, 0),
        periodStart: ctx.first,
        periodEnd: ctx.last,
        showFrom: ctx.first,
        showTo: ctx.last,
        pointNames: flat.map(function (f) {
          return f.point.name;
        }),
        limitText: limitText(keys),
      });
  }

  // Values that are not possible, by kind.
  var POSSIBLE = {
    air: { low: -40, high: 160, text: 'an air temperature between -40 and 160\u00B0F' },
    supplyAir: { low: -40, high: 250, text: 'a supply air temperature between -40 and 250\u00B0F' },
    water: { low: 0, high: 300, text: 'a water temperature between 0 and 300\u00B0F' },
    static: { low: -5, high: 10, text: 'a static pressure between -5 and 10 inWC' },
    percent: { low: -5, high: 105, text: 'a position between -5 and 105%' },
    humidity: { low: 0, high: 100, text: 'a humidity between 0 and 100%' },
    co2: { low: 0, high: 5000, text: 'a CO2 between 0 and 5,000 ppm' },
  };
  function possibleKindOf(point, role, plant) {
    var id = point.kind && point.kind.id;
    if (point.kind && point.kind.setpoint) return null;
    if (/firing rate/i.test(point.name)) return null; // the integration has its own scale (0 to 370)
    if (role === 'waterSupply' || role === 'waterReturn' || id === 'water') return 'water';
    // a temperature of a plant or a water loop is a water temperature
    if (/temp/i.test(point.name) && (plant || /boiler|hot water|chilled water|condenser|entering|leaving|loop|glycol/i.test(point.name))) return 'water';
    if (/temp/i.test(point.name) && (role === 'supplyTemp' || /supply air|discharge air/i.test(point.name))) return 'supplyAir';
    if (/temp/i.test(point.name) || role === 'zoneTemp' || role === 'supplyTemp' || role === 'mixedTemp' || role === 'returnTemp' || role === 'outdoor' || id === 'zone' || id === 'supply' || id === 'airtemp') return 'air';
    if (id === 'static' || role === 'staticPressure') return 'static';
    if (id === 'percent' && !(point.kind && point.kind.binary)) return 'percent';
    if (id === 'humidity') return 'humidity';
    if (id === 'co2') return 'co2';
    return null;
  }
  function ruleImpossible(ctx) {
    var id = 'value-impossible';
    var title = 'Value not possible';
    var keys = ['minHours'];
    var bad = [];
    var judgedPoints = 0;
    ctx.points.forEach(function (point) {
      var kind = possibleKindOf(point, ctx.roleOf[point.name], !!ctx.plant);
      if (!kind) return;
      judgedPoints++;
      var rule = POSSIBLE[kind];
      var count = 0;
      var worst = null;
      var from = null;
      var to = null;
      var heldMs = 0;
      for (var i = 0; i < point.y.length; i++) {
        var v = point.y[i];
        if (v < rule.low || v > rule.high) {
          count++;
          if (worst === null || Math.abs(v) > Math.abs(worst)) worst = v;
          if (from === null) from = point.t[i];
          to = point.t[i];
          heldMs += Math.min(i + 1 < point.t.length ? point.t[i + 1] - point.t[i] : ctx.step, holdOf(point, ctx.roleOf[point.name]));
        }
      }
      if (count >= 3) bad.push({ point: point, count: count, worst: worst, from: from, to: to, rule: rule, hours: heldMs / HOUR });
    });
    if (!judgedPoints) return noPoint(ctx, id, 'fault', title, 'No temperature, pressure, position, humidity or CO2 point: not judged', keys);
    if (!bad.length) return result(ctx, id, 'fault', 'ok', title, 'Every value was possible.', { limitText: limitText(keys) });
    bad.sort(function (a, b) {
      return b.count - a.count;
    });
    return result(ctx, id, 'fault', 'check', title,
      bad.map(function (b) {
        return b.point.name + ' read ' + num(b.worst, 1) + ' in ' + num(b.count) + ' samples (the limit is ' + b.rule.text + ')';
      }).join('; ') + '.',
      {
        numbers: makeNumbers(bad.map(function (b) {
          return [b.point.name + ': samples not possible', num(b.count), ''];
        })),
        formula: 'Samples outside ' + bad.map(function (b) {
          return b.point.name + ' ' + b.rule.low + ' to ' + b.rule.high;
        }).join('; ') + '; at least 3 samples',
        hours: bad.reduce(function (a, b) {
          return Math.max(a, b.hours);
        }, 0),
        periodStart: bad[0].from,
        periodEnd: bad[0].to,
        showFrom: Math.max(ctx.first, bad[0].from - 2 * DAY),
        showTo: Math.min(ctx.last, bad[0].to + 2 * DAY),
        pointNames: bad.map(function (b) {
          return b.point.name;
        }),
        limitText: limitText(keys) + '. ' + Object.keys(POSSIBLE).map(function (k) {
          return POSSIBLE[k].text;
        }).join('; ') + '. A temperature of a plant, a boiler or a water loop is judged as a water temperature. A firing rate is not judged.',
      });
  }

  function ruleMixedRange(ctx) {
    var id = 'mixed-out-of-range';
    var title = 'Mixed air outside outdoor and return air';
    var keys = ['mixedRangeF', 'faultMinHours'];
    var fan = ctxFan(ctx);
    var outdoor = ctxOutdoor(ctx);
    if (!ctxHas(ctx, 'mixedTemp') || !ctxHas(ctx, 'returnTemp') || !outdoor)
      return noPoint(ctx, id, 'fault', title, 'No ' + (!ctxHas(ctx, 'mixedTemp') ? 'mixed air temperature' : !ctxHas(ctx, 'returnTemp') ? 'return air temperature' : 'outdoor air temperature') + ' point: not judged', keys);
    if (!fan) return noPoint(ctx, id, 'fault', title, 'No supply fan status or speed point: not judged', keys);
    var mixed = ctxGrid(ctx, 'mixedTemp');
    var ret = ctxGrid(ctx, 'returnTemp');
    var j = judged(ctx, [fan.flags, mixed, ret, outdoor.grid]);
    if (j.hours < limit('minDays') * 24 * 0.5) return result(ctx, id, 'fault', 'too-short', title, 'Too little data (' + num(j.hours) + ' hours).', { limitText: limitText(keys) });
    var flags = new Float64Array(ctx.cells);
    var worst = 0;
    for (var i = 0; i < ctx.cells; i++) {
      if (fan.flags[i] !== 1 || !isFinite(mixed[i]) || !isFinite(ret[i]) || !isFinite(outdoor.grid[i])) continue;
      var lo = Math.min(ret[i], outdoor.grid[i]) - limit('mixedRangeF');
      var hi = Math.max(ret[i], outdoor.grid[i]) + limit('mixedRangeF');
      if (mixed[i] < lo || mixed[i] > hi) {
        flags[i] = 1;
        worst = Math.max(worst, mixed[i] < lo ? lo + limit('mixedRangeF') - mixed[i] : mixed[i] - (hi - limit('mixedRangeF')));
      }
    }
    var episodes = episodeFlags(ctx, flags, HOUR, 0);
    var state = episodes.hours >= limit('faultMinHours') ? 'check' : 'ok';
    var window = worstWindow(ctx, episodes.flags);
    return result(ctx, id, 'fault', state, title,
      state === 'ok' ? 'Mixed air stayed between outdoor and return air (' + num(episodes.hours, 1) + ' hours outside).' : 'Mixed air was more than ' + limit('mixedRangeF') + '\u00B0F outside the range between outdoor and return air for ' + num(episodes.hours) + ' hours while the fan ran (largest ' + degrees(worst) + ' outside). Outdoor air from ' + outdoor.from + '.',
      {
        numbers: makeNumbers([['Hours outside the range', num(episodes.hours), 'h'], ['Largest distance outside', num(worst, 1), '\u00B0F']]),
        formula: 'Hours = cells of ' + ctx.stepMin + ' minutes with the fan on and mixed air below min(outdoor, return) - ' + limit('mixedRangeF') + '\u00B0F or above max(outdoor, return) + ' + limit('mixedRangeF') + '\u00B0F, in periods of 1 hour or more = ' + num(episodes.hours, 1) + ' h',
        hours: episodes.hours,
        periodStart: cellTime(ctx, j.from),
        periodEnd: cellTime(ctx, j.to),
        showFrom: window.from,
        showTo: window.to,
        pointNames: ctxNames(ctx, ['mixedTemp', 'returnTemp']).concat(outdoor.names),
        limitText: limitText(keys),
      });
  }

  function ruleHunting(ctx) {
    var id = 'hunting';
    var title = 'Signal hunts';
    var keys = ['huntReversals', 'huntAmplitude', 'huntHours'];
    var roles = ['heatValve', 'coolValve', 'oaDamper', 'fanSpeed'];
    var fan = ctxFan(ctx);
    var found = [];
    var judgedPoints = 0;
    roles.forEach(function (role) {
      (ctx.byRole[role] || []).forEach(function (point, index) {
        if (point.kind && point.kind.binary) return;
        judgedPoints++;
        var grid = ctxGrid(ctx, role, index);
        var amplitude = limit('huntAmplitude');
        var perHour = {};
        var direction = 0;
        var extreme = NaN;
        for (var i = 0; i < ctx.cells; i++) {
          var v = grid[i];
          if (!isFinite(v) || (fan && fan.flags[i] !== 1)) {
            direction = 0;
            extreme = NaN;
            continue;
          }
          if (!isFinite(extreme)) {
            extreme = v;
            continue;
          }
          if (direction === 0) {
            if (Math.abs(v - extreme) >= amplitude) {
              direction = v > extreme ? 1 : -1;
              extreme = v;
            }
          } else if (direction === 1) {
            if (v > extreme) extreme = v;
            else if (extreme - v >= amplitude) {
              var hourUp = Math.floor(cellTime(ctx, i) / HOUR);
              perHour[hourUp] = (perHour[hourUp] || 0) + 1;
              direction = -1;
              extreme = v;
            }
          } else {
            if (v < extreme) extreme = v;
            else if (v - extreme >= amplitude) {
              var hourDown = Math.floor(cellTime(ctx, i) / HOUR);
              perHour[hourDown] = (perHour[hourDown] || 0) + 1;
              direction = 1;
              extreme = v;
            }
          }
        }
        var hunting = Object.keys(perHour).filter(function (h) {
          return perHour[h] >= limit('huntReversals');
        });
        if (hunting.length >= limit('huntHours')) found.push({ point: point, hours: hunting.length, first: Math.min.apply(null, hunting.map(Number)) * HOUR, last: Math.max.apply(null, hunting.map(Number)) * HOUR, hunting: hunting });
      });
    });
    if (!judgedPoints) return noPoint(ctx, id, 'fault', title, 'No valve, damper or speed point: not judged', keys);
    if (!found.length) return result(ctx, id, 'fault', 'ok', title, 'No valve, damper or speed signal hunted.', { limitText: limitText(keys) });
    found.sort(function (a, b) {
      return b.hours - a.hours;
    });
    var top = found[0];
    return result(ctx, id, 'fault', 'check', title,
      top.point.name + ' changed direction ' + limit('huntReversals') + ' times an hour or more with swings of ' + limit('huntAmplitude') + ' points or more in ' + num(top.hours) + ' hours' + (found.length > 1 ? '; ' + (found.length - 1) + ' other signal(s) also' : '') + '.',
      {
        numbers: makeNumbers(found.map(function (f) {
          return [f.point.name + ': hours of hunting', num(f.hours), 'h'];
        })),
        formula: 'Hours of an hour of the clock with ' + limit('huntReversals') + ' reversals or more (each swing ' + limit('huntAmplitude') + ' points or more) of ' + top.point.name + ' while the unit runs = ' + num(top.hours) + ' h',
        hours: top.hours,
        periodStart: ctx.first,
        periodEnd: ctx.last,
        showFrom: Math.max(ctx.first, top.first - DAY),
        showTo: Math.min(ctx.last, top.first + 2 * DAY),
        pointNames: found.map(function (f) {
          return f.point.name;
        }),
        limitText: limitText(keys),
      });
  }

  // Samples missing for more than 2 days: a point that writes every few minutes or hours (a change-of-value point is not judged), and a trend that ends early.
  // On/off points, set points and stage, status and enable points write only when the value changes: a long quiet time is a state, not a gap.
  var CHANGE_ROLES = ['heatStage', 'coolStage', 'compressor', 'boilerStatus', 'chillerStatus', 'pumpStatus', 'fanStatus', 'fanEnable', 'exhaustStatus', 'occupied', 'supplySp', 'staticSp', 'zoneCoolSp', 'zoneHeatSp', 'waterSupplySp', 'minRequests'];
  function writesOnChange(point, role) {
    if (point.kind && (point.kind.binary || point.kind.setpoint)) return true;
    if (CHANGE_ROLES.indexOf(role) >= 0) return true;
    return /status|enable|stage|set ?point|\bmode\b|\bcommand\b/i.test(point.name);
  }
  function ruleGaps(ctx) {
    var id = 'samples-missing';
    var title = 'Samples missing';
    var keys = ['gapDays', 'gapPoints'];
    var found = [];
    var judgedPoints = 0;
    var end = ctx.last;
    ctx.points.forEach(function (point) {
      if (point.t.length < 20) return;
      if (writesOnChange(point, ctx.roleOf[point.name])) return;
      var step = medianStep(point.t);
      if (!step || step > 6 * HOUR) return; // a change-of-value point: a long quiet time is a state, not a gap
      judgedPoints++;
      var longest = 0;
      var at = 0;
      var total = 0;
      for (var i = 1; i < point.t.length; i++) {
        var gap = point.t[i] - point.t[i - 1];
        if (gap > limit('gapDays') * DAY) {
          total += gap;
          if (gap > longest) {
            longest = gap;
            at = point.t[i - 1];
          }
        }
      }
      var tail = end - point.t[point.t.length - 1];
      if (tail > limit('gapDays') * DAY) {
        total += tail;
        if (tail > longest) {
          longest = tail;
          at = point.t[point.t.length - 1];
        }
      }
      if (longest > 0) found.push({ point: point, longest: longest, at: at, total: total, tail: tail > limit('gapDays') * DAY });
    });
    if (!judgedPoints) return noPoint(ctx, id, 'data', title, 'No point that writes samples at a steady rate: not judged', keys);
    if (!found.length) return result(ctx, id, 'data', 'ok', title, 'No gap above ' + limit('gapDays') + ' days.', { limitText: limitText(keys) });
    found.sort(function (a, b) {
      return b.longest - a.longest;
    });
    var top = found[0];
    return result(ctx, id, 'data', 'check', title,
      num(found.length) + ' point(s) have a gap above ' + limit('gapDays') + ' days. The longest: ' + top.point.name + ', ' + num(top.longest / DAY, 1) + ' days after ' + day(top.at) + (top.tail ? ' (the trend ends there)' : '') + '.',
      {
        numbers: makeNumbers([['Points with a gap', num(found.length), ''], ['Longest gap', num(top.longest / DAY, 1), 'days']]),
        formula: 'Gap = time between two samples of a point that writes at a steady rate (median step under 6 hours), or from its last sample to the end of the unit data; listed above ' + limit('gapDays') + ' days',
        hours: top.longest / HOUR,
        periodStart: ctx.first,
        periodEnd: ctx.last,
        showFrom: Math.max(ctx.first, top.at - DAY),
        showTo: Math.min(ctx.last, top.at + top.longest + DAY),
        pointNames: found.slice(0, 12).map(function (f) {
          return f.point.name;
        }),
        limitText: limitText(keys),
      });
  }

  // ---- the VAV box: VavCheck.trendEvidence is the one owner of every box check -----------------------------------------------------------------------------
  function vavCheckApi() {
    if (root && root.VavCheck) return root.VavCheck;
    if (typeof require === 'function' && typeof module !== 'undefined' && module.exports) {
      try {
        return require('./vav-check.js');
      } catch (e) {
        return null;
      }
    }
    return null;
  }
  function boxResults(unit) {
    var api = vavCheckApi();
    var ctx = { name: unit.name, first: Infinity, last: -Infinity };
    var title = 'VAV box';
    if (!api) return [result(ctx, 'vav', 'fault', 'no-point', title, 'The VAV Check rules are not loaded: not judged', {})];
    var series = (unit.points || []).filter(function (p) {
      return p.t && p.t.length;
    });
    series.forEach(function (p) {
      ctx.first = Math.min(ctx.first, p.t[0]);
      ctx.last = Math.max(ctx.last, p.t[p.t.length - 1]);
    });
    var linkText = '';
    var judgedSeries = series;
    if (!unit.link) linkText = ' Air handler not linked: every hour is judged.';
    else if (unit.link.fan && unit.link.fan.t && unit.link.fan.t.length) {
      var fan = unit.link.fan;
      var onAt = function (time) {
        var lo = 0;
        var hi = fan.t.length - 1;
        if (time < fan.t[0]) return true; // before the air handler samples: not known, kept
        while (lo < hi) {
          var mid = (lo + hi + 1) >> 1;
          if (fan.t[mid] <= time) lo = mid;
          else hi = mid - 1;
        }
        return fan.y[lo] > 0.5;
      };
      judgedSeries = series.map(function (p) {
        var t = [];
        var y = [];
        for (var i = 0; i < p.t.length; i++) if (onAt(p.t[i])) {
          t.push(p.t[i]);
          y.push(p.y[i]);
        }
        return { name: p.name, t: t, y: y };
      });
      linkText = ' Judged only while the air handler ' + unit.link.name + ' runs.';
    } else linkText = ' The air handler ' + unit.link.name + ' has no fan samples in this browser: every hour is judged.';
    var evidence = api.trendEvidence(judgedSeries, {});
    var out = [];
    api.TREND_ORDER.forEach(function (proof) {
      var one = evidence.proofs[proof];
      var map = { PASS: 'ok', CHECK: 'check', FAIL: 'check', 'NO DATA': 'no-point', 'NOT SEEN': 'too-short', 'NOT TESTED': 'too-short', '-': 'ok' };
      var state = map[one.state] || 'too-short';
      var label = api.TREND_LABEL[proof];
      out.push(result(ctx, 'vav-' + proof, 'fault', state, 'VAV box: ' + label, (one.value || label).replace(/\.?\s*$/, '.') + (state === 'check' ? linkText : ''), {
        numbers: makeNumbers([['Samples', num(one.samples || 0), '']]),
        formula: 'The VAV Check proof "' + label + '" (VavCheck.trendEvidence) on the box samples' + (unit.link && unit.link.fan ? ' while the air handler runs' : ''),
        hours: one.from && one.to ? (one.to - one.from) / HOUR : 0,
        periodStart: evidence.first,
        periodEnd: evidence.last,
        showFrom: one.from || evidence.first,
        showTo: one.to || evidence.last,
        pointNames: series.map(function (p) {
          return p.name;
        }),
        limitText: 'The limits of the VAV Check page (app/vav-check.js, RULES)',
      }));
    });
    var ctx2 = makeContext({ name: unit.name, points: unit.points });
    out.push(ruleImpossible(ctx2));
    out.push(ruleGaps(ctx2));
    return out;
  }

  // ---- the run ------------------------------------------------------------------------------------------------------------------------------------------------
  function isBoxUnit(unit) {
    if (typeof unit.isBox === 'boolean') return unit.isBox;
    var roles = {};
    (unit.points || []).forEach(function (p) {
      var r = roleOf(p.name);
      if (r) roles[r] = true;
    });
    var names = (unit.points || []).map(function (p) {
      return cleanName(p.name);
    });
    var hasBoxPoint = names.some(function (n) {
      return n === 'damper position' || n === 'zone airflow set point' || n === 'flow input' || n === 'zone run requests';
    });
    return !!roles.zoneTemp && hasBoxPoint && !roles.fanStatus && !roles.fanSpeed;
  }
  var RULE_IDS = ['heat-cool-same-time', 'fan-no-request', 'free-cooling-unused', 'oa-share-high', 'sat-no-reset', 'static-no-reset', 'water-reset', 'heating-plant-warm', 'cooling-cold-weather', 'snow-melt-warm', 'short-cycles', 'low-delta-t', 'hours-vs-peers', 'supply-not-reached', 'zone-out-of-band', 'saturated', 'fan-status-enable', 'fan-speed-held', 'sensor-flat', 'value-impossible', 'mixed-out-of-range', 'hunting', 'samples-missing'];
  // The steps of one unit, in the order of the page: each step is small. [{ id, run(state) }]; state = { ctx, results }.
  function steps(unit) {
    var list = [];
    if (isBoxUnit(unit)) {
      list.push({ id: 'box', run: function (state) {
        state.results = state.results.concat(boxResults(unit));
      } });
      return list;
    }
    list.push({ id: 'context', run: function (state) {
      state.ctx = makeContext(unit);
      if (!state.ctx.cells) return;
      var offset = mixedOffset(state.ctx);
      if (offset) state.mixedOffset = offset;
    } });
    var ruleList = [
      ruleHeatCool, ruleFanNoRequest, ruleFreeCooling, ruleOutsideAirShare,
      function (c) {
        return ruleSetpointReset(c, 'sat-no-reset', 'Supply air temperature set point does not reset', 'supplySp', 'supplyTemp', 'resetFlatF', '\u00B0F');
      },
      function (c) {
        return ruleSetpointReset(c, 'static-no-reset', 'Duct static pressure set point does not reset', 'staticSp', 'staticPressure', 'staticFlatInWc', 'inWC');
      },
      ruleWaterReset, ruleWarmHeatingPlant, ruleColdCooling, ruleSnowMelt, ruleShortCycles, ruleLowDeltaT, rulePeers,
      ruleSupplyNotReached, ruleZoneOutOfBand, ruleSaturated, ruleFanStatusEnable, ruleFanSpeedHeld, ruleSensorFlat, ruleImpossible, ruleMixedRange, ruleHunting, ruleGaps,
    ];
    ruleList.forEach(function (rule, index) {
      list.push({ id: RULE_IDS[index] || rule.name || 'rule', run: function (state) {
        if (!state.ctx || !state.ctx.cells) return;
        var made = rule(state.ctx);
        if (!made) return;
        state.results = state.results.concat(Array.isArray(made) ? made : [made]);
      } });
    });
    return list;
  }
  function runUnit(unit) {
    var state = { ctx: null, results: [] };
    steps(unit).forEach(function (step) {
      step.run(state);
    });
    if (state.ctx && !state.ctx.cells) return [];
    return state.results;
  }

  // What the results of ONE unit mean for a list of problems (the page "Faults and energy" and the Equipment Check page both read it):
  // listed = the results to show (an opportunity or a check; a result of the group 'data', samples missing, is never listed), judged = the unit was judged
  // (the data checks and the impossible values alone do not count), gaps = the sentences of the samples that are missing, why = the words when it was not judged.
  function isListed(result) {
    return result.group !== 'data' && (result.state === 'opportunity' || result.state === 'check');
  }
  function classify(found) {
    var listed = found.filter(isListed);
    return {
      listed: listed,
      judged: found.some(function (r) {
        return r.group !== 'data' && r.id !== 'value-impossible' && (r.state === 'ok' || isListed(r));
      }),
      gaps: found.filter(function (r) {
        return r.group === 'data' && r.state === 'check';
      }).map(function (r) {
        return r.sentence;
      }),
      why: found.filter(function (r) {
        return r.state === 'no-point';
      }).map(function (r) {
        return r.sentence;
      }).slice(0, 3).join('; ') || (found[0] ? found[0].sentence : 'No points'),
    };
  }

  var api = {
    isListed: isListed,
    classify: classify,
    LIMITS: LIMITS,
    limit: limit,
    roleOf: roleOf,
    familyOf: familyOf,
    steps: steps,
    runUnit: runUnit,
    peerSummary: peerSummary,
    isBoxUnit: isBoxUnit,
    makeContext: makeContext,
    STATES: ['opportunity', 'check', 'ok', 'no-point', 'too-short'],
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TrendChecks = api;
})(typeof window !== 'undefined' ? window : this);
