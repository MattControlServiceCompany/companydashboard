// tools/test-project/bill-companies.js: the company names of the bill reader rules, read from the rule list of the site (app/energy-savings.js),
// so that a company name is written in one place. The names are printed on the fake bills; every other value of a fake bill is typed in answers-pdf.js.
'use strict';
const fs = require('fs');
const path = require('path');

const ruleSource = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'energy-savings.js'), 'utf8');
const ruleNames = Array.from(ruleSource.matchAll(/^ {4}name: '([^']+)',\r?$/gm), (match) => match[1]);
if (ruleNames.length !== 8) throw new Error('8 bill reader rules expected, ' + ruleNames.length + ' found: check the positions in bill-companies.js');

// by position in the rule list
module.exports = { ELECTRIC_COMPANY: ruleNames[0], GAS_SUPPLIER: ruleNames[2], CITY_WITH_GAS: ruleNames[4] };
