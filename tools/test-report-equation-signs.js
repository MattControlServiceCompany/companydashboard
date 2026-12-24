/**
 * test-report-equation-signs.js
 * A regression equation prints each term with one sign (" − 24.28", never " + -24.28"), and the Excel
 * equation of the setpoint report names its degree-day term for every model type. No browser, no data.
 * Usage: node tools/test-report-equation-signs.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const engine = fs.readFileSync(path.join(__dirname, '..', 'app', 'report-engine.js'), 'utf8').replace(/\r\n/g, '\n');
const appFolder = path.join(__dirname, '..', 'app');
const setpoint = fs.readdirSync(appFolder).filter((name) => /^report-engine-.*\.js$/.test(name)).map((name) => fs.readFileSync(path.join(appFolder, name), 'utf8').replace(/\r\n/g, '\n')).find((text) => text.includes("'Electric kWh = '")) || '';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

const start = engine.indexOf('function rptSignedTerm(');
const source = engine.slice(start, engine.indexOf('\n}\n', start) + 3);
const term = vm.runInNewContext('(' + source + ')');
ok(term(1.2, 2) === ' + 1.20', 'a positive term: ' + term(1.2, 2));
ok(term(-24.28, 2) === ' − 24.28', 'a negative term has one sign: ' + term(-24.28, 2));
ok(term(-0.001, 2) === ' + 0.00', 'a term that rounds to zero has no minus sign: ' + term(-0.001, 2));

const added = /' \+ ' \+\s*(rc4?x?)\.slope/;
ok(!added.test(setpoint), 'setpoint report: no slope is joined with a fixed plus sign');
ok(!added.test(engine), 'quarterly report: no slope is joined with a fixed plus sign');

const from = setpoint.indexOf("var equation = 'Electric kWh = '");
const block = setpoint.slice(from, setpoint.indexOf('ws2.addRow(', from));
const equationOf = (model) => vm.runInNewContext('(function (rc4x, rptSignedTerm) {' + block + '; return equation; })')(model, term);
const heating = equationOf({ type: 'hdd', intercept: 10, slope: 2.5 });
ok(heating === 'Electric kWh = 10.0000 x Days + 2.5000 x HDD', 'Excel equation, heating model: ' + heating);
const cooling = equationOf({ type: 'cdd', intercept: 10, slope: -2.5 });
ok(cooling === 'Electric kWh = 10.0000 x Days − 2.5000 x CDD', 'Excel equation, cooling model: ' + cooling);
const both = equationOf({ type: 'dual', intercept: 10, slopeHDD: 1, slopeCDD: -3 });
ok(both === 'Electric kWh = 10.0000 x Days + 1.0000 x HDD − 3.0000 x CDD', 'Excel equation, two slopes: ' + both);
process.exit(fails ? 1 : 0);
