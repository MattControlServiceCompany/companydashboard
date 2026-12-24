// tools/test-project/known-value.js: the ONE owner of the negative control of tools/verify-test-project.js.
// TP_BREAK=1 plants wrong known answers (the site always gets the true seed). Every check of the run must then FAIL; the runner names each check that still passes,
// because such a check cannot see a wrong output. Run it for a part after a change of its checks: TP_BREAK=1 node tools/verify-test-project.js --only <part>
//   answerSeed(seed)   the seed that the known answers are made from
//   knownValue(value)  one known value of a check: a number +1, a text with one word more
//   WRONG_ANSWERS      true in such a run, for a check that needs its own planted fault (a page error, a data write, a changed file)
'use strict';
const build = require('./build.js');

const WRONG_ANSWERS = !!process.env.TP_BREAK;

function knownValue(value) {
  if (!WRONG_ANSWERS) return value;
  return typeof value === 'number' ? value + 1 : value + ' planted';
}

// the planted values: the kWh of January 2025 and January 2026 of E1, the kWh of March 2026 of E2, the area of building 1 and one month of the measure
function answerSeed(seed) {
  if (!WRONG_ANSWERS) return seed;
  const wrong = JSON.parse(JSON.stringify(seed));
  const [buildingOne, buildingTwo] = wrong['en_utility_' + build.CUSTOMER_ID].buildings;
  const billOf = (building, ym) => building.meters[0].bills.find((bill) => bill.start === ym + '-01');
  billOf(buildingOne, '2025-01').kwh += 250;
  billOf(buildingOne, '2026-01').kwh += 100;
  billOf(buildingTwo, '2026-03').kwh += 100;
  buildingOne.sqft = Number(buildingOne.sqft) + 100;
  wrong.en_projects[0].savingsData.measures[0].kwh[0] += 100;
  return wrong;
}

module.exports = { WRONG_ANSWERS, knownValue, answerSeed };
