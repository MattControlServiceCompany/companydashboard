// app/audit-sequences.js - the ONE owner of the audit control sequence import (Facility Audit tab, "Import control sequences (CSV)").
//
// Input: the sequence CSV (columns library, equipment_name, control_program, sequence_id, status, description, observed, source_file).
// Output: key en_auditseq_<project id> = { rows: [{ library, equipName, id, status, source }], updated: iso }.
// The Detailed Audit Report (app/report-engine.js _a36DetSequenceIds) reads this one record. It holds NO numbers: the 'observed' column and
// the description text are not stored (a setpoint or a limit is a setting of one day). Rows may also carry row.value and row.reset, which
// other steps add (report-engine.js _a36DetResetSentences); this module never writes those two fields.
//
// The mapping of the helper ids to the canonical ids lives here (CANONICAL, RULES), in one place.
//  - Synonyms become one id (low_limit_safeties, low_limit_safety, safety_low_limit -> low_limit_safety).
//  - A few helper ids were used for two different things; RULES picks the canonical id from the description text.
//  - Status: 'enabled' stays. 'available_not_enabled' stays ONLY for ids in KEEP_AVAILABLE (a feature the client can read as "present
//    but not switched on") and only when the same unit has no enabled row of the same canonical id. Every other unchecked option is an
//    alternative to an enabled method and is dropped.
//  - Ids of equipment the report does not describe (lighting, meters, domestic hot water pumps, alarm lists) map to null and are dropped.
// Re-import is idempotent: the rows of every library that is in the CSV are replaced; the rows of other libraries stay (mergeRecord).
//
// Screen flags (2026-12-09, D1). A second CSV kind, the "flag CSV" (columns library, equipment_name, sequence_id, field, field_value, source_file),
// adds one checked or unchecked box of the WebCTRL screen to a stored row. sequence_id is the canonical id of the stored row; field is a key of
// FLAG_FIELDS; field_value is yes or no (override_point holds text). The row keeps the box as a property (FLAG_FIELDS[field].prop): active,
// point, warmupCycle, cooldownCycle, warmupFix, cooldownFix, noRange, opensHeatingValve, highLimitDryBulb, timerSettings (text). A flag that has no stored row blocks the
// import (nothing is guessed). A re-import of the sequence CSV carries the flags of a matching stored row (mergeRecord), like value and reset.
// The report (app/report-engine.js _a36DetSequenceIds) reads every property of a row, so a new flag needs an entry here and nothing else.
// CSV text is read by the site's one CSV reader (lib/csv-parser.js csvParseText); this module writes no CSV reader.

var AuditSequences = (function () {
  'use strict';

  var KEY_PREFIX = 'en_auditseq_';
  var ENABLED = 'enabled';
  var AVAILABLE = 'available_not_enabled';
  var REQUIRED_COLUMNS = ['library', 'equipment_name', 'sequence_id', 'status', 'description', 'source_file'];
  var FLAG_REQUIRED_COLUMNS = ['library', 'equipment_name', 'sequence_id', 'field', 'field_value', 'source_file'];

  // helper id -> canonical id (null = not part of a System Description)
  var CANONICAL = {
    alarms_only: null, terminal_requests: null, zone_setpoints: null, env_index: null, controller_monitoring: null,
    monitoring_only: null, meter_only: null, meter_demand_levels: null, condensing_unit_rotation: null,
    dhw_pump_schedule: null, dhw_pump_occupancy_run: null, dhw_pump_temp_enable: null,
    lighting_schedule: null, lighting_occupancy: null, lighting_occupancy_sensor: null, lighting_auto_onoff: null,
    lighting_sunrise_sunset: null, lighting_daily_off: null, lighting_high_trim: null, lighting_blinds_schedule: null,
    perimeter_fan_valve_enable: null, perimeter_heat_oa_modulate: null, radiant_heater_enable: null,
    // a note of the program, not a reading of the control points: the plant scope comes from the points (emPlantConfig)
    boiler_firing_rate_bas: null,
    // unchecked alternatives only
    hw_oa_reset: null, fan_speed_fixed: null, setpoint_relax_oa: null, dp_request_reset: null,
    // plant water temperature
    hw_request_reset: 'water_request_reset', chw_request_reset: 'water_request_reset',
    hw_oa_reset_limit: 'water_oa_limit', chw_oa_reset: 'water_oa_limit',
    hw_fixed_manual: 'water_fixed_override', chw_sp_fixed_manual: 'water_fixed_override',
    hw_fixed_unocc: 'hw_fixed_unocc', hw_sp_fixed_unocc: 'hw_fixed_unocc',
    // plant lockout, freeze protection, rotation, staging
    plant_oa_lockout: 'plant_oa_lockout', pump_freeze_run: 'pump_freeze_run', boiler_rotation: 'boiler_rotation',
    pump_rotation: 'pump_rotation', boiler_staging: 'boiler_staging', boiler_staging_temp: 'boiler_staging',
    boiler_lag_delay: 'boiler_lag_delay', pump_staging: 'pump_staging',
    chiller_enable_delay: 'plant_run_timers', chiller_staging_timers: 'plant_run_timers', pump_run_status: 'plant_run_timers',
    chiller_bypass_flow: 'chiller_bypass_flow', pump_low_limit_speed: 'pump_low_limit_speed', pump_dp_control: 'pump_dp_fixed',
    // air handling units
    sp_reset_requests: 'sp_reset_requests', sp_fixed: 'sp_fixed', fan_speed_request_reset: 'fan_speed_request_reset',
    sat_request_reset: 'sat_request_reset', colddeck_request_reset: 'colddeck_request_reset',
    hotdeck_request_reset: 'hotdeck_request_reset', sat_oa_reset: 'sat_oa_limit',
    sat_fixed_manual: 'sat_fixed_override', sat_fixed_override: 'sat_fixed_override', sat_fixed_by_mode: 'mode_fixed_setpoints',
    warmup_cooldown: 'mode_fixed_setpoints', dehum_mode: 'high_humidity_mode', high_rh_mode: 'high_humidity_mode',
    dewpoint_fixed_sp: 'dewpoint_fixed_sp', changeover_setpoints: 'changeover_setpoints',
    unocc_setback: 'unocc_start_on_requests', unocc_request_start: 'unocc_start_on_requests',
    terminal_min_airflow: 'min_airflow_by_mode', min_airflow_control: 'min_airflow_by_mode',
    building_pressure_control: 'building_pressure_control', return_fan_tracking: 'return_fan_tracking',
    econ_diff_enthalpy: 'econ_diff_enthalpy', econ_disabled: 'econ_disabled', econ_fixed_drybulb: 'econ_dry_bulb',
    econ_fixed_enthalpy: 'econ_enthalpy', econ_integration: 'econ_integration', econ_pid: 'econ_loop',
    co2_ventilation_reset: 'co2_ventilation_reset', min_oa_fixed: 'min_oa_scheduled', ventilation_enable_schedule: 'min_oa_scheduled',
    ventilation_oa_disable: 'ventilation_oa_disable', cool_oa_lockout: 'cool_oa_lockout', heat_oa_lockout: 'heat_oa_lockout',
    humidifier_oa_lockout: 'humidifier_oa_lockout', humidity_reset_oa: 'humidity_reset_oa',
    erv_run_control: 'erv_run_control', erv_bypass_oa: 'erv_bypass_oa', erv_oa_cfm_control: 'erv_oa_cfm_control',
    low_limit_safeties: 'low_limit_safety', low_limit_safety: 'low_limit_safety', safety_low_limit: 'low_limit_safety',
    occupied_fan_continuous: 'fan_continuous_occupied', unit_fan_continuous: 'fan_continuous_occupied',
    heat_request_to_plant: 'plant_requests_out', plant_request_transmit: 'plant_requests_out',
    plant_requests_out: 'plant_requests_out', terminal_heat_request: 'plant_requests_out',
    // terminals, fan coil units, heaters, exhaust fans
    optimal_start: 'optimal_start', auto_mode_select: 'fcu_auto_mode', fan_speed_auto: 'fcu_fan_auto',
    thermostat_lockout: 'thermostat_lockout', ventilation_request_allow: 'fcu_ventilation_request',
    unit_heater_control: 'unit_heater_enable', unit_heater_enable: 'unit_heater_enable', unit_heater_fan: 'unit_heater_fan',
    exhaust_schedule: 'exhaust_occupancy_run', exhaust_occupancy: 'exhaust_occupancy_run', occupancy_schedule_run: 'exhaust_occupancy_run',
  };

  // Present-but-not-switched-on features worth stating to a client.
  var KEEP_AVAILABLE = ['plant_oa_lockout', 'pump_freeze_run', 'pump_freeze_run_trip', 'boiler_rotation', 'pump_rotation', 'cool_oa_lockout', 'heat_oa_lockout'];

  var OVERRIDE_IDS = ['water_fixed_override', 'pump_dp_fixed', 'sat_fixed_override', 'sp_fixed'];
  // field of the flag CSV -> { prop: the property of the stored row, ids: the canonical ids the field belongs to, type: 'bool' (yes / no) or 'text' }
  var FLAG_FIELDS = {
    override_active: { prop: 'active', ids: OVERRIDE_IDS, type: 'bool' }, // the "Active" box next to the override on the screen
    override_point: { prop: 'point', ids: OVERRIDE_IDS, type: 'text' }, // the name of the point the override holds (the heading of its section on the screen)
    warmup_cycle_enabled: { prop: 'warmupCycle', ids: ['mode_fixed_setpoints'], type: 'bool' }, // "Initiate At Occupancy" of the warm-up cycle
    cooldown_cycle_enabled: { prop: 'cooldownCycle', ids: ['mode_fixed_setpoints'], type: 'bool' },
    warmup_fix: { prop: 'warmupFix', ids: ['mode_fixed_setpoints'], type: 'bool' }, // "During Warm-Up Cycle Fix Supply Air Set Point" box
    cooldown_fix: { prop: 'cooldownFix', ids: ['mode_fixed_setpoints'], type: 'bool' },
    co2_range_none: { prop: 'noRange', ids: ['co2_ventilation_reset'], type: 'bool' }, // the ventilation range is the same at both ends
    low_limit_opens_heating_valve: { prop: 'opensHeatingValve', ids: ['low_limit_safety'], type: 'bool' }, // a heating or preheat valve position is set for the trip
    econ_high_limit_dry_bulb: { prop: 'highLimitDryBulb', ids: ['econ_dry_bulb'], type: 'bool' }, // "Disable economizer when outside air dry bulb is above" box
    humidity_range_none: { prop: 'noRange', ids: ['humidity_reset_oa'], type: 'bool' }, // the humidity reset range is the same at both ends (Central AHU-2: 2% to 2%)
    rh_start_limit: { prop: 'rhLimit', ids: ['high_humidity_mode'], type: 'number' }, // "Initiate When ... Relative Humidity Is Above N %" (percent RH)
    humidifier_oa_limit: { prop: 'oaLimit', ids: ['humidifier_oa_lockout'], type: 'number' }, // "Enable Humidifier When the Outside Air Temperature Is Below N deg. F"
    // r4 trace 2026-12-09: the values the screens show, printed in place of a claim that the return fan "follows" the supply fan
    return_fan_offset: { prop: 'returnFanOffset', ids: ['return_fan_tracking'], type: 'number' }, // "Return Fan VFD Speed Offset N %"
    return_fan_ratio: { prop: 'returnFanRatio', ids: ['return_fan_tracking'], type: 'number' }, // the logic page multiplies the supply fan speed command by N
    hotdeck_oa_below: { prop: 'oaBelow', ids: ['hotdeck_oa_reset', 'hotdeck_oa_limit'], type: 'number' }, // "Reset Heating Supply Air Setpoint When Outside Air Temperature Is Below N deg"
    // r4 trace 2026-12-09: the timer settings of the plant that are not zero on its screen, in the words of the screen (printed in place of a list of timers the plant "has")
    plant_timer_settings: { prop: 'timerSettings', ids: ['plant_run_timers'], type: 'text' },
    rotation_hold_note: { prop: 'holdNote', ids: ['pump_rotation'], type: 'bool' }, // a note in the program says one pump is held as the lead pump (Central hot water)
  };
  var FLAG_PROPS = Object.keys(FLAG_FIELDS).map(function (field) {
    return FLAG_FIELDS[field].prop;
  });

  function rule(helperId, descriptionPattern, canonicalIds) {
    return { id: helperId, pattern: new RegExp(descriptionPattern, 'i'), out: canonicalIds };
  }

  // The first rule that matches (helper id and description text) wins; the default is CANONICAL. out: id | null | [ids]
  var RULES = [
    // a helper id used for two different things
    rule('pump_rotation', 'no lead and lag|no rotation sequence', null),
    rule('pump_rotation', 'auto-run with start delay', 'plant_run_timers'),
    rule('boiler_lag_delay', '\\bpump', 'pump_staging'),
    rule('pump_freeze_run', '(outdoor|outside|\\bOA\\b).*(low limit|air handler)|(low limit|air handler).*(outdoor|outside|\\bOA\\b)', ['pump_freeze_run', 'pump_freeze_run_trip']),
    rule('pump_freeze_run', 'low limit|air handler', 'pump_freeze_run_trip'),
    rule('pump_dp_control', 'request optimization|trims', 'pump_dp_reset'),
    rule('pump_dp_control', 'fixed', 'pump_dp_fixed'),
    rule('pump_dp_control', '.', null),
    rule('sp_fixed', 'unoccupied', null),
    rule('sp_fixed', 'differential pressure|loop', 'pump_dp_fixed'),
    rule('sp_fixed', 'water setpoint|water supply|supply water', 'water_fixed_override'),
    rule('sp_reset_requests', 'chilled water loop|differential pressure|heating water|hot water', null),
    rule('sat_fixed_override', 'chilled water setpoint', 'water_fixed_override'),
    rule('sat_oa_reset', 'hot deck.*high limit', 'hotdeck_oa_limit'),
    // r4 trace 2026-12-09 (Cedar Roe screen): a hot deck setpoint that resets below an outdoor air temperature, with no high limit on its screen
    rule('sat_oa_reset', 'hot deck', 'hotdeck_oa_reset'),
    rule('sat_oa_reset', 'cold deck', 'colddeck_oa_limit'),
    rule('sat_request_reset', 'heating and cooling requests', 'doas_sat_request_reset'),
    rule('co2_ventilation_reset', 'zone minimum airflow', 'co2_zone_airflow'),
    rule('co2_ventilation_reset', 'supply fan speed', 'co2_fan_speed'),
    rule('unocc_setback', 'vacant', 'zone_vacant_setback'),
    rule('unocc_setback', '^the plant starts|plant starts', 'plant_unocc_start'),
    rule('unocc_setback', 'fixed', 'mode_fixed_setpoints'),
    rule('unocc_request_start', 'plant starts', 'plant_unocc_start'),
    // Matt 2026-12-09 (Audit Report word-by-word check against the WebCTRL screens): a row says no more than its screen.
    rule('terminal_min_airflow', 'damper position', null), // Cedar Roe: a minimum outdoor air damper position during cooling, not a minimum airflow by mode
    rule('pump_staging', 'differential pressure', 'pump_staging_dp'), // Lenexa: the second pump stages on differential pressure AND pump speed
    rule('cool_oa_lockout', 'additional stages', 'cool_oa_lockout_stages'), // Gardner: only the stages after the first lock out; the first has hot gas bypass
    rule('econ_fixed_enthalpy', 'return air enthalpy', 'econ_enable_setpoints'), // Leawood: enable setpoints for outdoor air temperature, outdoor and return air enthalpy
  ];

  // A unit that has its own factory controller, which the building automation system only schedules, sends targets to and monitors
  // (an integration). Found by the control program name (it contains "intg") or by the description ("standalone"). Any row of the unit counts.
  var OWN_CONTROLLER_PROGRAM = /intg/i;
  var OWN_CONTROLLER_TEXT = /standalone/i;
  var OWN_CONTROLLER_ID = 'unit_own_controller';

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function text(value) {
    return value === undefined || value === null ? '' : String(value);
  }

  // Canonical ids of one CSV row: an array (empty = dropped). Throws Error('unknown sequence id: x') for an id this module does not know.
  function mapRow(helperId, description) {
    for (var i = 0; i < RULES.length; i++) {
      if (RULES[i].id === helperId && RULES[i].pattern.test(description || '')) {
        var out = RULES[i].out;
        return out === null ? [] : Array.isArray(out) ? out.slice() : [out];
      }
    }
    if (!hasOwn(CANONICAL, helperId)) throw new Error('unknown sequence id: ' + helperId);
    var canonicalId = CANONICAL[helperId];
    return canonicalId ? [canonicalId] : [];
  }

  function compareRowKeys(a, b) {
    for (var i = 0; i < 3; i++) {
      if (a[i] < b[i]) return -1;
      if (a[i] > b[i]) return 1;
    }
    return 0;
  }

  // csvRows: array of objects keyed by the CSV column names. Returns { rows, stats }; rows = [{ library, equipName, id, status, source }]
  // sorted by library, equipment name and id, without duplicates. Throws Error for an unknown sequence id or an unknown status.
  function mapRows(csvRows) {
    var stats = { rows_in: 0, rows_out: 0, ids_in: 0, ids_out: 0, dropped_id: 0, dropped_available_same_unit: 0, dropped_available_alternative: 0 };
    var seen = {}; // JSON key [library, name, id] -> { key: [library, name, id], status: { <status>: source } }
    csvRows.forEach(function (csvRow) {
      var status = text(csvRow.status).trim();
      if (status !== ENABLED && status !== AVAILABLE) throw new Error('unknown status: ' + status);
      var library = text(csvRow.library).trim();
      var name = text(csvRow.equipment_name).trim();
      var source = text(csvRow.source_file).trim();
      var ids = mapRow(text(csvRow.sequence_id).trim(), csvRow.description);
      if (OWN_CONTROLLER_PROGRAM.test(text(csvRow.control_program)) || OWN_CONTROLLER_TEXT.test(text(csvRow.description))) {
        ids = ids.concat([OWN_CONTROLLER_ID]);
      }
      if (!ids.length) stats.dropped_id++;
      ids.forEach(function (canonicalId) {
        var key = JSON.stringify([library, name, canonicalId]);
        if (!seen[key]) seen[key] = { key: [library, name, canonicalId], status: {} };
        var current = seen[key].status;
        if (!hasOwn(current, status)) current[status] = source;
        if (canonicalId === OWN_CONTROLLER_ID && status !== ENABLED && !hasOwn(current, ENABLED)) current[ENABLED] = source; // a unit that has the controller has it (the row itself is not a setting)
      });
    });
    var entries = Object.keys(seen).map(function (key) {
      return seen[key];
    });
    entries.sort(function (a, b) {
      return compareRowKeys(a.key, b.key);
    });
    var rows = [];
    entries.forEach(function (entry) {
      var library = entry.key[0];
      var name = entry.key[1];
      var canonicalId = entry.key[2];
      if (hasOwn(entry.status, ENABLED)) {
        rows.push({ library: library, equipName: name, id: canonicalId, status: ENABLED, source: entry.status[ENABLED] });
        if (hasOwn(entry.status, AVAILABLE)) stats.dropped_available_same_unit++;
      } else if (KEEP_AVAILABLE.indexOf(canonicalId) >= 0) {
        rows.push({ library: library, equipName: name, id: canonicalId, status: AVAILABLE, source: entry.status[AVAILABLE] });
      } else {
        stats.dropped_available_alternative++;
      }
    });
    var idsIn = {};
    csvRows.forEach(function (csvRow) {
      idsIn[text(csvRow.sequence_id)] = true;
    });
    var idsOut = {};
    rows.forEach(function (row) {
      idsOut[row.id] = true;
    });
    stats.rows_in = csvRows.length;
    stats.rows_out = rows.length;
    stats.ids_in = Object.keys(idsIn).length;
    stats.ids_out = Object.keys(idsOut).length;
    return { rows: rows, stats: stats };
  }

  // CSV text -> { csvRows } or { error }. Columns are found by name; csvParseText (lib/csv-parser.js) is the one reader.
  function readSequenceRows(csvText) {
    var cells = csvParseText(text(csvText));
    if (!cells.length) return { error: 'The control sequence file is empty.' };
    var header = cells[0].map(function (name) {
      return text(name).trim().toLowerCase();
    });
    var required = header.indexOf('field') >= 0 ? FLAG_REQUIRED_COLUMNS : REQUIRED_COLUMNS;
    var missing = required.filter(function (name) {
      return header.indexOf(name) < 0;
    });
    if (missing.length) return { error: 'The control sequence file needs the columns: ' + missing.join(', ') + '.' };
    var csvRows = [];
    for (var i = 1; i < cells.length; i++) {
      var csvRow = {};
      header.forEach(function (name, column) {
        if (name) csvRow[name] = cells[i][column] === undefined ? '' : cells[i][column];
      });
      csvRows.push(csvRow);
    }
    if (!csvRows.length) return { error: 'The control sequence file has no rows.' };
    return { csvRows: csvRows };
  }

  // A flag CSV: every row has the column `field` (readSequenceRows reads the flag columns when the header has `field`).
  function isFlagFile(csvRows) {
    return csvRows.length > 0 && csvRows.every(function (csvRow) {
      return hasOwn(csvRow, 'field');
    });
  }

  // The value of one flag row: true / false for 'yes' / 'no', the text for a text field. Throws Error for anything else.
  function flagValue(definition, fieldValue) {
    var value = text(fieldValue).trim();
    if (definition.type === 'text') {
      if (!value) throw new Error('empty text');
      return value;
    }
    if (definition.type === 'number') {
      // a limit read from the screen (Matt 2026-12-09: print the RH start limit, not "high relative humidity")
      if (!/^-?\d+(\.\d+)?$/.test(value)) throw new Error('value ' + value + ' is not a number');
      return Number(value);
    }
    if (value.toLowerCase() === 'yes') return true;
    if (value.toLowerCase() === 'no') return false;
    throw new Error('value ' + value + ' is not yes or no');
  }

  // The problem of one flag row against the stored rows, or '' when it fits: an unknown field, a value that does not fit, an id the field does not belong to,
  // or no stored row for the unit and id.
  function flagProblem(csvRow, existingRows) {
    var field = text(csvRow.field).trim();
    if (!hasOwn(FLAG_FIELDS, field)) return 'unknown field ' + field;
    var definition = FLAG_FIELDS[field];
    try {
      flagValue(definition, csvRow.field_value);
    } catch (e) {
      return field + ': ' + e.message;
    }
    var id = text(csvRow.sequence_id).trim();
    if (definition.ids.indexOf(id) < 0) return field + ' does not belong to ' + id;
    var matches = existingRows.some(function (row) {
      return row && row.library === text(csvRow.library).trim() && row.equipName === text(csvRow.equipment_name).trim() && row.id === id;
    });
    return matches ? '' : 'no stored row for ' + text(csvRow.equipment_name).trim() + ' / ' + id;
  }

  // The new record of a flag CSV: the stored rows, each with the flags of its matching CSV rows. Throws Error for the first problem row.
  function applyFlags(existingRecord, csvRows, nowIso) {
    var existingRows = existingRecord && Array.isArray(existingRecord.rows) ? existingRecord.rows : [];
    csvRows.forEach(function (csvRow) {
      var problem = flagProblem(csvRow, existingRows);
      if (problem) throw new Error(problem);
    });
    var rows = existingRows.map(function (row) {
      var copy = {};
      Object.keys(row).forEach(function (key) {
        copy[key] = row[key];
      });
      csvRows.forEach(function (csvRow) {
        var definition = FLAG_FIELDS[text(csvRow.field).trim()];
        if (row.library === text(csvRow.library).trim() && row.equipName === text(csvRow.equipment_name).trim() && row.id === text(csvRow.sequence_id).trim()) {
          copy[definition.prop] = flagValue(definition, csvRow.field_value);
        }
      });
      return copy;
    });
    return { rows: rows, updated: nowIso };
  }

  // The preview of a flag CSV, in the shape of preview(): rowsKept = flag rows that fit a stored row, unmappedIds = the problems.
  function previewFlags(csvRows, existingRecord) {
    var existingRows = existingRecord && Array.isArray(existingRecord.rows) ? existingRecord.rows : [];
    var byLibrary = {};
    csvRows.forEach(function (csvRow) {
      var library = text(csvRow.library).trim();
      if (!hasOwn(byLibrary, library)) byLibrary[library] = [];
      byLibrary[library].push(csvRow);
    });
    var blockers = [];
    var libraries = Object.keys(byLibrary).sort().map(function (library) {
      var problems = [];
      var kept = 0;
      byLibrary[library].forEach(function (csvRow) {
        var problem = flagProblem(csvRow, existingRows);
        if (!problem) kept++;
        else if (problems.indexOf(problem) < 0) problems.push(problem);
      });
      if (!library) blockers.push('Some rows have no library name.');
      if (problems.length) blockers.push((library || '(no library)') + ': ' + problems.join('; ') + '.');
      return { library: library, csvRows: byLibrary[library].length, rowsKept: kept, rowsDropped: byLibrary[library].length - kept, unmappedIds: problems, badStatuses: [], replacedRows: kept, lostSettings: 0 };
    });
    return { libraries: libraries, blockers: blockers, canImport: csvRows.length > 0 && blockers.length === 0 };
  }

  // What an import would do, per library, without writing. existingRecord = the stored en_auditseq_<id> value or null.
  // Returns { libraries: [{ library, csvRows, rowsKept, rowsDropped, unmappedIds, badStatuses, replacedRows, lostSettings }],
  //           blockers: [text], canImport } . canImport is false when any row is unknown (the import never guesses a mapping).
  function preview(csvRows, existingRecord) {
    if (isFlagFile(csvRows)) return previewFlags(csvRows, existingRecord);
    var existingRows = existingRecord && Array.isArray(existingRecord.rows) ? existingRecord.rows : [];
    var byLibrary = {};
    var order = [];
    csvRows.forEach(function (csvRow) {
      var library = text(csvRow.library).trim();
      if (!hasOwn(byLibrary, library)) {
        byLibrary[library] = [];
        order.push(library);
      }
      byLibrary[library].push(csvRow);
    });
    order.sort();
    var blockers = [];
    var libraries = order.map(function (library) {
      var libraryRows = byLibrary[library];
      var unmapped = [];
      var badStatuses = [];
      libraryRows.forEach(function (csvRow) {
        var status = text(csvRow.status).trim();
        if (status !== ENABLED && status !== AVAILABLE && badStatuses.indexOf(status) < 0) badStatuses.push(status);
        var helperId = text(csvRow.sequence_id).trim();
        try {
          mapRow(helperId, csvRow.description);
        } catch (e) {
          if (unmapped.indexOf(helperId) < 0) unmapped.push(helperId);
        }
      });
      unmapped.sort();
      badStatuses.sort();
      var keptRows = [];
      if (!unmapped.length && !badStatuses.length && library) keptRows = mapRows(libraryRows).rows;
      var kept = keptRows.length;
      // a library whose CSV rows all drop out writes no rows, so its stored rows stay (the libraries replaced are those of the written rows)
      var replaced = existingRows.filter(function (row) {
        return kept > 0 && row && row.library === library;
      });
      var item = {
        library: library,
        csvRows: libraryRows.length,
        rowsKept: kept,
        rowsDropped: unmapped.length || badStatuses.length || !library ? 0 : libraryRows.length - kept,
        unmappedIds: unmapped,
        badStatuses: badStatuses,
        replacedRows: replaced.length,
        // stored rows with a value or reset limits and no matching new row: the only rows whose settings are lost
        lostSettings: replaced.filter(function (row) {
          return hasSettings(row) && !keptRows.some(function (newRow) {
            return sameUnitAndId(newRow, row);
          });
        }).length,
      };
      if (!library) blockers.push('Some rows have no library name.');
      if (unmapped.length) blockers.push((library || '(no library)') + ': unmapped sequence ids ' + unmapped.join(', ') + '.');
      if (badStatuses.length) blockers.push((library || '(no library)') + ': unknown status ' + badStatuses.map(function (s) { return '"' + s + '"'; }).join(', ') + '.');
      return item;
    });
    return { libraries: libraries, blockers: blockers, canImport: csvRows.length > 0 && blockers.length === 0 };
  }

  function hasSettings(row) {
    return !!row && (row.value !== undefined || row.reset !== undefined || FLAG_PROPS.some(function (prop) { return row[prop] !== undefined; }));
  }

  function sameUnitAndId(a, b) {
    return !!a && !!b && a.library === b.library && a.equipName === b.equipName && a.id === b.id;
  }

  // The new record: the rows of the libraries in `mappedRows` replace the stored rows of those libraries; other libraries stay.
  // A new row with the same library, equipName and id as a stored row keeps that row's value, reset and screen flags (set by the set-auditseq tools and the flag CSV).
  // A new row with no stored match gets none. (The first Python tool dropped value and reset on every replaced row: this is the one difference.)
  function mergeRecord(existingRecord, mappedRows, nowIso) {
    var libraries = {};
    mappedRows.forEach(function (row) {
      libraries[row.library] = true;
    });
    var existingRows = existingRecord && Array.isArray(existingRecord.rows) ? existingRecord.rows : [];
    var keep = existingRows.filter(function (row) {
      return !hasOwn(libraries, row && row.library);
    });
    var carried = mappedRows.map(function (newRow) {
      var stored = existingRows.filter(function (row) {
        return sameUnitAndId(row, newRow) && hasSettings(row);
      })[0];
      if (!stored) return newRow;
      var merged = {};
      Object.keys(newRow).forEach(function (key) {
        merged[key] = newRow[key];
      });
      if (stored.value !== undefined) merged.value = stored.value;
      if (stored.reset !== undefined) merged.reset = stored.reset;
      FLAG_PROPS.forEach(function (prop) {
        if (stored[prop] !== undefined) merged[prop] = stored[prop];
      });
      return merged;
    });
    return { rows: keep.concat(carried), updated: nowIso };
  }

  // The libraries to replace are the libraries of the CSV rows that map to at least one row (as the first tool did).
  // Returns { record, rowsWritten } or throws like mapRows.
  function buildRecord(csvRows, existingRecord, nowIso) {
    if (isFlagFile(csvRows)) {
      var flagged = applyFlags(existingRecord, csvRows, nowIso);
      return { record: flagged, rowsWritten: flagged.rows.length, stats: { rows_in: csvRows.length } };
    }
    var mapped = mapRows(csvRows);
    var record = mergeRecord(existingRecord, mapped.rows, nowIso);
    return { record: record, rowsWritten: record.rows.length, stats: mapped.stats };
  }

  var api = {
    KEY_PREFIX: KEY_PREFIX,
    CANONICAL: CANONICAL,
    RULES: RULES,
    KEEP_AVAILABLE: KEEP_AVAILABLE,
    FLAG_FIELDS: FLAG_FIELDS,
    FLAG_PROPS: FLAG_PROPS,
    mapRow: mapRow,
    mapRows: mapRows,
    readSequenceRows: readSequenceRows,
    preview: preview,
    mergeRecord: mergeRecord,
    buildRecord: buildRecord,
    applyFlags: applyFlags,
  };
  return api;
})();

if (typeof module !== 'undefined' && module.exports) module.exports = AuditSequences;
