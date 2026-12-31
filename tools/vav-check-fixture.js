'use strict';
// Synthetic WebCTRL point list report for the VAV Check tests (made-up district, building and box names; no client data).
// Used by tools/test-vav-check.js and tools/test-equipment-check-import.js, tools/test-vav-check-folder.js.
const HEADER = ['Location', 'Control Program', 'Name', 'Value', 'Type', 'Object ID', 'Device ID', 'Object Name', 'COV Increment', 'I/O Type', 'Sensor/Actuator Type', 'Min/Max', 'Locked', 'Path'];
// [name, type, value] of a healthy VAV box in heating with the valve open; the first matching entry of an override replaces it
function baseBox(over) {
  const v = Object.assign(
    {
      'Air Flow|BAV': '300.0 ',
      'Air Flow Set Point|BAV': '300.0 ',
      'Supply Temperature|BAI': '80.0 F ',
      'Air Source Supply Temp|ANI': '66.0',
      'Air Source Status|BMSV': 'Running Normal',
      'Heating Valve|BAO': '40.0 %',
      'Heating Discharge Air Setpoint|BAV': '80.0 ',
      'Setpoint / Effective Heating Setpoint|BAV': '70.0 F ',
      'Setpoint / Effective Cooling Setpoint|BAV': '74.0 F ',
      'Zone Temp / Zone Temp|BAI': '71.0 F ',
      'Zone Htg PID|BPID': '40.0 %',
      'Zone Clg PID|BPID': '0.0 %',
      'Network Point Read Error|BALM': 'Normal',
      'Point(s) Locked|BALM': 'Normal',
      'High Zone Temperature|BALM': 'Normal',
      'Air Source Mode|BMSV': 'Occupied', // the same name twice with different types
      'Air Source Mode|ANI': '2.0',
      'Occupied Heat Setpoint|ANI': '70.0',
      'Demand Level|ANI': '0.0',
      'Air Source Dehumidification Mode|BNI2': 'Off',
    },
    over || {},
  );
  return v;
}
// rows of one program. over: value overrides ('Name|Type': value, null = the point is not in the program); locked: names;
// range: the Min/Max cell of the Heating Valve (default '(100.00/0.00)'; '' = empty)
function boxRows(location, program, over, locked, range) {
  const values = baseBox();
  Object.keys(over || {}).forEach((k) => {
    if (over[k] === null) delete values[k];
    else values[k] = over[k];
  });
  return Object.keys(values).map((k) => {
    const [name, type] = k.split('|');
    return [location, program, name, values[k], type, '', 'DEV:1', '', '', '', '', k === 'Heating Valve|BAO' ? (range === undefined ? '(100.00/0.00)' : range) : '', (locked || []).indexOf(name) >= 0 ? 'x' : ' ', '#x'];
  });
}
const LOC_A = '/Test District/Test Building/Wing A';
const LOC_B = '/Test District/Test Building/Wing B';
// the file text: BOM, quoted cells, a space after the closing quote like WebCTRL, CRLF
function csvText(rows) {
  const q = (c) => '"' + String(c).replace(/"/g, '""') + '"' + (c === '' ? ' ' : '');
  return '\uFEFF' + [HEADER].concat(rows).map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';
}

module.exports = { HEADER, baseBox, boxRows, csvText, LOC_A, LOC_B };
