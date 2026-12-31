// ══════════════════════════════════════════════════════
//  ENERGY SAVINGS MATRIX — per-project measure table
// ══════════════════════════════════════════════════════
// FIX(2026-07-02, item 219e6828): Shared address plausibility check.
// Extractors that fall back to a printed "ADDRESS:" stub as a bill's identity
// label (e.g. City of Baldwin, energy-savings.js:7676) have no guarantee that
// OCR produced anything address-like — badly scanned pages can yield pure
// noise ("= == ==", "Ee Eee"), boilerplate footer text that bled onto the
// same OCR line ("FOR AFTER HOURS UTILITY ASSISTANCE CALL [phone number]"), or
// a real address with unstripped date/amount garbage glued on. This function
// is the single source of truth for "does this look like a real address" —
// used both when the value is captured (energy-savings.js) and again when it
// is rendered as a UI label (bill-analysis.js _bldgName) so any future
// extractor gets the same protection without re-deriving the heuristic.
// Deliberately conservative: requires a recognized street-type word (ST, AVE,
// RD, ...) OR (digits + enough distinct letters) to pass. Numbered-street
// addresses like "512 8TH ST" / "421 6TH ST" (very common — e.g. Baldwin's
// grid) must still pass, so a low-distinct-letter-count check is only applied
// when there's NO recognized street word, not universally (a strict "few
// distinct letters" rule would wrongly reject "8TH ST" for having only T/H/S).
function _looksLikeAddress(s) {
  if (!s || typeof s !== 'string') return false;
  const str = s.trim();
  if (str.length < 4) return false;
  // Boilerplate/footer text that OCR glued onto the ADDRESS: line (phone
  // numbers, "call after hours", etc.) — never a real service address.
  if (/\d{3}[-.]?\d{3}[-.]?\d{4}/.test(str)) return false;
  if (/\b(CALL|AFTER HOURS|ASSISTANCE|CUSTOMER SERVICE)\b/i.test(str)) return false;
  // Mostly symbols/whitespace noise ("= == ==", "re cnmEEm    or   |") rather
  // than real text.
  const alnumCount = (str.match(/[A-Za-z0-9]/g) || []).length;
  if (alnumCount / str.length < 0.5) return false;
  const hasDigit = /\d/.test(str);
  const hasStreetWord =
    /\b(ST|STREET|AVE|AVENUE|RD|ROAD|DR|DRIVE|LN|LANE|BLVD|BOULEVARD|CT|COURT|PL|PLACE|WAY|HWY|HIGHWAY|PKWY|PARKWAY|CIR|CIRCLE|TER|TERRACE|TRL|TRAIL)\b/i.test(
      str,
    );
  if (hasStreetWord) return true; // "512 8TH ST", "614 DEARBORN ST"
  // No recognized street-type word — only accept if it still strongly looks
  // like real alphanumeric text (house number + enough distinct letters),
  // not repeated-character garble like "Ee Eee" or "00 Fm em".
  const letters = str.replace(/[^A-Za-z]/g, '');
  const distinctLetters = new Set(letters.toUpperCase()).size;
  return hasDigit && distinctLetters >= 6 && str.length >= 8;
}

// FIX(2026-07-02, item 219e6828): Generalized trailing-junk stripper for
// ADDRESS: captures. The prior stripper (see energy-savings.js ServiceAddress
// extraction) only cut at a well-formed date (\d{1,2}/\d{1,2}/\d{2,4}), which
// real Baldwin OCR routinely defeats with garbled dates like "as/25/2" (month
// OCR'd as letters) or "4/25/2" (1-digit year). This walks whitespace-split
// tokens, always keeps the first token (house number, even if OCR-garbled —
// dropping it would break legitimate short addresses), and stops at the
// first later token that looks numeric/decimal-ish (a bled-in date or dollar
// amount) or is purely symbolic ("|", "=="), instead of requiring a
// perfectly formed date pattern.
// A printed field label is never an address ("Statement Date", "Account Number"). One rule for every provider.
const _ADDR_LABEL_RE = /^\s*(statement\s+date|account\s+number|active\s+deposit|billing\s+date|due\s+date|service\s+address|customer\s+name|previous\s+balance|total\s+amount\s+due|rate)\b[^A-Za-z]*$/i;
function _addrIsLabel(s) {
  return typeof s === 'string' && _ADDR_LABEL_RE.test(s);
}
function _stripAddressTrailingJunk(raw) {
  if (!raw) return null;
  // Fix (2026-09-25, bill-panel-followup, case 6): WRE's
  // per-site ServiceAddress is a short building label, a bare dash, then the
  // real street address (e.g. "BofE - 101 E Sample St", "High Schl - 12701 S
  // Hillcrest"). The house-number-first logic below assumes token 0 IS the
  // house number, so on this format it kept only the label ("BofE") and then
  // broke on the real house number as if it were trailing garbage — every
  // WoodRiver site ended up with an unrecognizable one-word "address",
  // which fails _looksLikeAddress and shows as "(needs review)" on every
  // site tab even though the bill's own fields are all present. Strip a
  // "label - " prefix first so the rest of this function runs on the real
  // address.
  const dashSplit = raw.split(/\s+[-–—]\s+/);
  const body = dashSplit.length === 2 && /^\d/.test(dashSplit[1]) ? dashSplit[1] : raw;
  const tokens = body.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;
  const kept = [tokens[0]];
  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    const isNumericish = /\d/.test(tok) && (/[\/.]/.test(tok) || /^\d+$/.test(tok) || tok.length <= 2);
    const isSymbolic = /^[^A-Za-z0-9]+$/.test(tok);
    if (isNumericish || isSymbolic) break;
    kept.push(tok);
  }
  const result = kept.join(' ').trim();
  return result || null;
}

// Set ud-layout height by measuring fixed chrome above it
function _setUDLayoutHeight(viewId) {
  const appWrap = document.querySelector('.app-wrap');
  const layout = document.querySelector('#view-' + viewId + ' .ud-layout');
  if (!appWrap || !layout) return;
  layout.style.height = appWrap.clientHeight + 'px';
}

// READ: the project's savings data. A project that has none gets an empty value that is NOT attached to the project, so opening a page
// never changes stored data (191c5db9). A function that adds or removes a measure calls ensureProjSavingsData instead.
function getProjSavingsData(projId) {
  // The id comes as a number or as text (a data attribute, the Cost Estimate tab): match either.
  const p = projects.find((x) => String(x.id) === String(projId));
  if (!p || !p.savingsData) return { measures: [], blRates: {} };
  return p.savingsData;
}

// WRITE path: the same data, attached to the project when it had none, so a measure added to it is stored by the next save of en_projects.
function ensureProjSavingsData(projId) {
  const p = projects.find((x) => String(x.id) === String(projId));
  if (!p) return { measures: [], blRates: {} };
  if (!p.savingsData) p.savingsData = { measures: [], blRates: {} };
  return p.savingsData;
}

// getBldgMeasureSavingsByMo → computations/savings.js

function addSavingsMeasure(projId) {
  const sd = ensureProjSavingsData(projId);
  const bldgs = getUDBldgs(projId);
  const firstBldg = bldgs[0];
  const m = {
    id: 'm' + Date.now(),
    selected: true,
    msrNum: sd.measures.length + 1 + '',
    bldgId: firstBldg?.id || '',
    desc: '',
    notes: '',
    sqft: firstBldg ? parseFloat(firstBldg.sqft) || 0 : 0,
    costLines: [],
    kwh: Array(12).fill(0),
    kw: Array(12).fill(0),
    gas: Array(12).fill(0),
    propane: Array(12).fill(0),
    totalDollar: 0,
  };
  initMeasureRates(m, projId, m.bldgId, 'add measure');
  sd.measures.push(m);
  sset('en_projects', projects);
}

function removeSavingsMeasure(projId, msrId) {
  const sd = ensureProjSavingsData(projId);
  sd.measures = sd.measures.filter((m) => m.id !== msrId);
  // Track user-deleted measure IDs so idempotent restore blocks don't re-add them
  if (!Array.isArray(sd._userDeletedIds)) sd._userDeletedIds = [];
  if (!sd._userDeletedIds.includes(msrId)) sd._userDeletedIds.push(msrId);
  sset('en_projects', projects);
}

function updateMsrVal(projId, msrId, type, moIdx, val) {
  const sd = getProjSavingsData(projId);
  const m = sd.measures.find((x) => x.id === msrId);
  if (!m) return;
  if (!m[type]) m[type] = Array(12).fill(0);
  m[type][moIdx] = parseFloat(val) || 0;
}
function updateMsrField(projId, msrId, field, val) {
  const sd = getProjSavingsData(projId);
  const m = sd.measures.find((x) => x.id === msrId);
  if (!m) return;
  m[field] = val;
  // Auto-populate sqft and rates when building changes
  if (field === 'bldgId' && val) {
    const bldg = getUDBldg(projId, val);
    if (bldg) {
      m.sqft = parseFloat(bldg.sqft) || 0;
      if (!projHasContract(projId)) writeRateSet(m, 'rates', computeSeasonalBldgRates(projId, val), projId, val, 'measure building change'); // contract rates stay
      const sqftInp = document.querySelector(
        `#sv-msr-row-${projId}-${msrId} .sv-sqft-inp, #sv-pg-msr-row-${msrId} .sv-sqft-inp`,
      );
      if (sqftInp) sqftInp.value = m.sqft || '';
    }
  }
  sset('en_projects', projects);
}
function updateMsrSel(projId, msrId, checked) {
  const sd = getProjSavingsData(projId);
  const m = sd.measures.find((x) => x.id === msrId);
  if (!m) return;
  m.selected = checked;
  sset('en_projects', projects);
}

// ── Rate write paths: the ONE place a rate is written (rate guard) ─────────────────────────────
// Every write of a $/kWh, $/kW, $/therm or $/gallon rate to a measure, a Baseline Rates row or a
// report config goes through writeRateSet / writeRateField below. Both rely on the ONE check,
// rateGuardCheck (computations/rates.js): the building's baseline rate from computeSeasonalBldgRates
// and fixed plausibility bounds.
//   - A user types or accepts a rate: rateGuardAccept asks first (confirm popup),
//     then writeRateField / writeRateSet(..., accepted = true) save only after the user said yes.
//   - A program writes a rate (calculator apply, add measure, reset, one-time refresh): writeRateSet
//     checks it; an out-of-range rate is NOT saved. It is logged (console + window._rateGuardLog)
//     and shown in a toast.
// tools/gate-rate-write-guard.js fails when any other code writes a rate.
const RATE_WRITE_FIELDS = [
  'kwhSummer',
  'kwhWinter',
  'kwSummer',
  'kwWinter',
  'thermRate',
  'gasSummer',
  'gasWinter',
  'gallonRate',
  'kwhMonthly',
  'kwMonthly',
  'gasMonthly',
  'gallonMonthly',
];

// monthly rate array -> the flat field whose guard check each month uses
const RATE_MONTHLY_FIELD = { kwhMonthly: 'kwhSummer', kwMonthly: 'kwSummer', gasMonthly: 'thermRate', gallonMonthly: 'gallonRate' };

// rateGuardCheckSet(rates, projId, bldgId, absoluteOnly) -> array of failed checks (empty = every rate passes).
// absoluteOnly = true for rates the program took straight from the bills (the owner): only the fixed
// plausibility bounds apply, not the 0.5x-2x ratio to the annual mean (monthly gas legitimately swings).
function rateGuardCheckSet(rates, projId, bldgId, absoluteOnly) {
  const bldg = bldgId ? getUDBldg(projId, bldgId) : null;
  const base = bldg && !absoluteOnly ? computeSeasonalBldgRates(projId, bldgId) : null;
  const fails = [];
  Object.keys(rates || {}).forEach((field) => {
    if (!rateGuardKnowsField(field)) return;
    const r = rateGuardCheck(field, rates[field], base, bldg && bldg.name);
    if (!r.ok) fails.push(r);
  });
  // Monthly rate arrays (provider with no seasonal tariff): every month passes the same check as its flat field.
  Object.keys(RATE_MONTHLY_FIELD).forEach((arr) => {
    ((rates || {})[arr] || []).forEach((v) => {
      const f = RATE_MONTHLY_FIELD[arr];
      const r = rateGuardCheck(f, v, base, bldg && bldg.name);
      if (!r.ok) fails.push(r);
    });
  });
  return fails;
}

function rateGuardLog(source, fails, projId, bldgId) {
  window._rateGuardLog = window._rateGuardLog || [];
  fails.forEach((f) => {
    const entry = {
      at: new Date().toISOString(),
      source,
      projId,
      bldgId,
      field: f.field,
      value: f.value,
      baseline: f.baseline,
      min: f.min,
      max: f.max,
    };
    window._rateGuardLog.push(entry);
    console.warn('[rate-guard] write blocked', entry);
  });
}

// The failed-check message without its closing question, for a toast that has no buttons.
function _rateGuardToastText(f) {
  return f.message.replace(/ Keep this value\?$/, '');
}

// The user typed one rate. Resolves true when it passes or the user accepts the confirm popup.
async function rateGuardAccept(field, value, projId, bldgId) {
  const fails = rateGuardCheckSet({ [field]: value }, projId, bldgId);
  return fails.length ? confirmAsync(fails[0].message) : true;
}

// measureRatesFrozen(projId, m) - THE contract freeze rule for a measure. Under a signed contract (projHasContract,
// computations/savings.js) a measure that already carries projected dollars (totalDollar not 0) never changes its
// rates, rateSource, rateFlag or totalDollar by any path. A measure with totalDollar 0 is a NEW measure (every add
// path creates it with totalDollar 0): it may take its own rates and its first dollars, then it is frozen too.
// Every writer below (writeRateSet, writeRateField, writeMeasureTotal, initMeasureRates, ensureMeasureRates) calls this.
function measureRatesFrozen(projId, m) {
  return !!m && projHasContract(projId) && (parseFloat(m.totalDollar) || 0) !== 0;
}

// writeMeasureTotal(projId, m, total) - the ONE write of a measure's saved dollars from a program path. Returns true when written.
function writeMeasureTotal(projId, m, total) {
  if (measureRatesFrozen(projId, m)) return false;
  m.totalDollar = total;
  return true;
}

// writeRateSet(holder, prop, rates, projId, bldgId, source, accepted) - holder[prop] = the rate fields of
// `rates`. accepted = true only after rateGuardAccept said yes. Otherwise the rates are
// owner rates (the program took them from the bills): only the fixed bounds apply. A rate outside them is
// not saved; holder[prop] stays as it was and (for a measure) holder.rateFlag names the rate. The flag is
// logged and toasted ONCE: the same blocked rate on a later call is silent. Returns true when written.
function writeRateSet(holder, prop, rates, projId, bldgId, source, accepted) {
  if (prop === 'rates' && measureRatesFrozen(projId, holder)) return false; // signed contract: the saved rates are fixed
  if (!accepted) {
    const fails = rateGuardCheckSet(rates, projId, bldgId, true);
    if (fails.length) {
      const f = fails[0];
      const prev = prop === 'rates' ? holder.rateFlag : null;
      if (!(prev && prev.field === f.field && prev.value === f.value)) {
        if (prop === 'rates') holder.rateFlag = { field: f.field, value: f.value, source };
        rateGuardLog(source, fails, projId, bldgId);
        if (typeof showToast === 'function')
          showToast(
            (holder.desc ? 'Measure "' + holder.desc + '": ' : '') + 'rates not saved: ' + _rateGuardToastText(f),
            'error',
          );
      }
      return false;
    }
    if (prop === 'rates') delete holder.rateFlag;
  }
  const out = {};
  RATE_WRITE_FIELDS.forEach((k) => {
    if (rates[k] !== undefined) out[k] = rates[k];
  });
  holder[prop] = out;
  if (prop === 'rates') holder.rateSource = accepted ? 'manual' : 'owner';
  return true;
}

// Attributes of a locked (contract) rate input. Hover text names the reason.
const RATE_LOCK_ATTRS = 'readonly title="Contract rate - fixed by the agreement"';
// writeRateField(holder, prop, field, val) - one rate the user typed AND accepted (rateGuardAccept).
function writeRateField(holder, prop, field, val, projId) {
  if (prop === 'rates' && measureRatesFrozen(projId, holder)) return false; // signed contract: the saved rates are fixed
  if (!holder[prop]) holder[prop] = {};
  holder[prop][field] = val;
  if (prop === 'rates') holder.rateSource = 'manual';
  // A flat gas rate typed here replaces the summer / winter split, or the split would still price the gas.
  if (field === 'thermRate') {
    delete holder[prop].gasSummer;
    delete holder[prop].gasWinter;
  }
  // A typed rate also replaces the month-by-month rate of the same kind, or that array would still price.
  if (/^kwh/.test(field)) delete holder[prop].kwhMonthly;
  else if (/^kw/.test(field)) delete holder[prop].kwMonthly;
  else if (field === 'thermRate' || /^gas/.test(field)) delete holder[prop].gasMonthly;
  else if (field === 'gallonRate') delete holder[prop].gallonMonthly;
  return true;
}

// initMeasureRates(m, projId, bldgId, source) - a new measure gets the building's baseline rates
// (computeSeasonalBldgRates). Baseline rates that fail the guard are blocked and logged; the measure keeps {}.
function initMeasureRates(m, projId, bldgId, source) {
  writeRateSet(m, 'rates', {}, projId, bldgId, source, true);
  const ok = writeRateSet(m, 'rates', bldgId ? computeSeasonalBldgRates(projId, bldgId) : {}, projId, bldgId, source);
  if (!measureRatesFrozen(projId, m)) m.rateSource = 'owner'; // even when the guard blocked the write: the measure still takes the owner's rate later
  return ok;
}

// ensureMeasureRates(m, projId, source) - the rates a calculator apply prices with. The measure's own
// rates when it has any and they pass the guard; a measure with none gets the baseline rates. Returns
// false (blocked and logged) when the rates are out of range, so a bad rate never prices a calculator result.
function ensureMeasureRates(m, projId, source) {
  if (measureRatesFrozen(projId, m)) {
    if (typeof showToast === 'function') showToast('Not applied: this measure is part of the signed contract and is fixed.', 'error');
    return false;
  }
  const has = m.rates && RATE_WRITE_FIELDS.some((k) => parseFloat(m.rates[k]) > 0);
  if (!has) return initMeasureRates(m, projId, m.bldgId, source);
  const fails = rateGuardCheckSet(m.rates, projId, m.bldgId);
  if (!fails.length) return true;
  rateGuardLog(source, fails, projId, m.bldgId);
  if (typeof showToast === 'function')
    showToast('Not applied: ' + _rateGuardToastText(fails[0]) + ' Reset the measure rates first.', 'error');
  return false;
}

// Where a measure's rates came from (m.rateSource): 'owner' = written by the program from the building's
// baseline rates (computeSeasonalBldgRates), 'manual' = typed by the user (writeRateField) or accepted
// from a calculator / report form (writeRateSet with accepted = true). Code reads only rateSource === 'owner'.

// ownerMeasureRates(projId, m) - the rates a measure that follows the owner should hold now: the owner's current
// baseline rates (computeSeasonalBldgRates). null for a typed (manual) measure, a measure with no building,
// a building with no baseline rate yet (bills not loaded), or ANY measure of a contracted project. A pure read: nothing is written.
// Matt, 2026-10-27: baseline rates are never changed; only ACTUAL savings use current rates. A contracted project's
// projected savings use the rates and quantities saved with the contract. The owner-follow rule (2026-10-13: the
// old CSV import saved $/kW per bill, so imported estimates take the owner's rates) now applies only to a
// project with no contract (projHasContract, computations/savings.js).
function ownerMeasureRates(projId, m) {
  if (!m.bldgId || !m.rates || m.rateSource === 'manual' || projHasContract(projId)) return null;
  const base = computeSeasonalBldgRates(projId, m.bldgId);
  if (!RATE_WRITE_FIELDS.some((k) => base[k] > 0)) return null;
  const next = {};
  RATE_WRITE_FIELDS.forEach((k) => {
    if (base[k] !== undefined) next[k] = base[k];
  });
  return next;
}

// measureRatesNow(projId, m, fallback) - the rates to price a measure with right now, without writing: the
// owner's current rates for an owner-sourced measure (when they pass the fixed bounds), else the saved rates.
// A measure of a project with NO contract that holds no rate at all is priced at the building's blended rate (newest 12 bill months, cost / use:
// psBlendedMeasureRates, computations/project-savings.js, the one rate reader of an estimate). A saved rate, and every measure of a contracted
// project, is used as it is (Matt 2026-10-27).
function measureRatesNow(projId, m, fallback) {
  const own = ownerMeasureRates(projId, m);
  if (own && !rateGuardCheckSet(own, projId, m.bldgId, true).length) return own;
  const saved = m.rates || fallback || {};
  const hasRate = RATE_WRITE_FIELDS.some((k) => (Array.isArray(saved[k]) ? saved[k].some((v) => parseFloat(v) > 0) : parseFloat(saved[k]) > 0));
  if (!hasRate && !projHasContract(projId)) {
    const blended = psBlendedMeasureRates(projId, m.bldgId);
    if (blended) return blended;
  }
  return saved;
}

// followOwnerMeasureRates(projId, sd) - a measure whose rates came from the owner always holds the owner's
// current rates. When the baseline bills or the season rule change, its rates and saved dollars move with
// them; a typed (manual) rate is never touched. A measure whose building has no baseline rate yet keeps its
// rates. New rates outside the fixed bounds are not saved: the measure is flagged once (writeRateSet) and
// the old rates stay. Called when the matrix renders, never from a total getter. Returns true when a
// measure or its flag changed (the caller saves en_projects).
function followOwnerMeasureRates(projId, sd) {
  let changed = false;
  sd.measures.forEach((m) => {
    const next = ownerMeasureRates(projId, m);
    if (!next || JSON.stringify(next) === JSON.stringify(m.rates)) return;
    const flagBefore = JSON.stringify(m.rateFlag || null);
    if (writeRateSet(m, 'rates', next, projId, m.bldgId, 'owner rate follow')) {
      writeMeasureTotal(projId, m, calcMeasureDollars(m, measureRatesNow(projId, m)).total);
      changed = true;
    } else if (JSON.stringify(m.rateFlag || null) !== flagBefore) changed = true;
  });
  return changed;
}

// measureRateAt(rates, mo) - the ONE season rule for a savings-matrix measure: the $ per unit that
// applies in calendar month `mo` (0-11). Summer months (seasonOfMonth, from SEASON_TABLE: Jun-Sep) use the summer rate, the rest the winter
// rate. Gas uses gasSummer / gasWinter; a rate set that has neither (saved before seasonal gas) falls
// back to its flat thermRate, so existing saved measures price exactly as saved. A rate set with a
// kwhMonthly / kwMonthly / gasMonthly / gallonMonthly array (a provider with no seasonal tariff) prices each month at its own rate.
function measureRateAt(rates, mo) {
  rates = rates || {};
  const r = (k) => parseFloat(rates[k]) || 0;
  const s = seasonOfMonth(SEASON_DEFAULT_PROVIDER, mo) === 'summer';
  // A provider with no seasonal tariff carries a month-by-month rate array (computeSeasonalBldgRates); it wins.
  const monthly = (k) => (Array.isArray(rates[k]) ? parseFloat(rates[k][mo]) || 0 : 0);
  const gasSeasonal = r(s ? 'gasSummer' : 'gasWinter');
  return {
    kwh: monthly('kwhMonthly') || r(s ? 'kwhSummer' : 'kwhWinter'),
    kw: monthly('kwMonthly') || r(s ? 'kwSummer' : 'kwWinter'),
    gas: monthly('gasMonthly') || (gasSeasonal > 0 ? gasSeasonal : r('thermRate')),
    propane: monthly('gallonMonthly') || r('gallonRate'),
    summer: s,
  };
}

// calcMeasureDollars(m, rates, opts) - the ONE pricing rule for a savings-matrix measure:
// each month's quantity saved x that month's seasonal rate (measureRateAt), summed over the 12 months
// ((Baseline - Actual) x Rate, never a dollar delta). Rates come from computeSeasonalBldgRates (baseline-period summer and winter).
// Returns the annual { kwh, kw, gas, propane, total } and monthly[12] of the same fields plus `summer`.
// opts.cents: round every monthly component to the cent (half up) and build every larger figure by summing
// those rounded cents. The Baseline + BAS Savings Report prints that way, so a hand sum of its cells matches.
function calcMeasureDollars(m, rates, opts) {
  const cents = !!(opts && opts.cents);
  const rd = (x) => (cents ? (Math.sign(x) || 1) * Math.round(Math.abs(x) * 100 + 1e-9) / 100 : x);
  const monthly = [];
  let kwh = 0,
    kw = 0,
    gas = 0,
    propane = 0,
    total = 0;
  for (let mo = 0; mo < 12; mo++) {
    const rt = measureRateAt(rates, mo);
    const kwhAmt = rd((parseFloat((m.kwh || [])[mo]) || 0) * rt.kwh);
    const kwAmt = rd((parseFloat((m.kw || [])[mo]) || 0) * rt.kw);
    const gasAmt = rd((parseFloat((m.gas || [])[mo]) || 0) * rt.gas);
    const propaneAmt = rd((parseFloat((m.propane || [])[mo]) || 0) * rt.propane);
    const moTotal = rd(kwhAmt + kwAmt + gasAmt + propaneAmt);
    monthly.push({ kwh: kwhAmt, kw: kwAmt, gas: gasAmt, propane: propaneAmt, total: moTotal, summer: rt.summer });
    kwh += kwhAmt;
    kw += kwAmt;
    gas += gasAmt;
    propane += propaneAmt;
    total += cents ? moTotal : kwhAmt + kwAmt + gasAmt + propaneAmt;
  }
  return { kwh: rd(kwh), kw: rd(kw), gas: rd(gas), propane: rd(propane), total: rd(total), monthly };
}

// getProjMatrixSavingsTotal(projId) - the project's projected annual savings in dollars: the sum of
// calcMeasureDollars over the SELECTED measures. Same number the matrix footer shows.
// Returns null when no measure is selected (callers show "No savings estimate yet").
function getProjMatrixSavingsTotal(projId) {
  // Callers pass the id as a number or a string (Cost Estimate tab); match either.
  const proj = projects.find((x) => String(x.id) === String(projId));
  if (!proj) return null;
  const sd = getProjSavingsData(proj.id);
  const sel = ((sd && sd.measures) || []).filter((m) => m.selected !== false);
  if (!sel.length) return null;
  const total = projMatrixSavings(proj.id, sel).total;
  return total > 0 ? total : null;
}

// getProjMeasures(projId) - the ONE measure list of a project (2026-11-27): the hand-entered measures of the Energy Savings matrix (the selected
// ones) and the DERIVED measures of the Service Proposal estimate (tagged source 'proposal:<key>', each with its option membership
// compliance / recommended / fullScope / optional). The derived ones are computed on read from the Cost Estimate rows (_pricingDerivedMeasures,
// app/pricing-estimator.js), never stored.
function getProjMeasures(projId) {
  const sd = getProjSavingsData(projId);
  return {
    handEntered: ((sd && sd.measures) || []).filter((m) => m.selected !== false),
    derived: _pricingDerivedMeasures(projId),
  };
}

// getProjSavings(projId) - the savings of the project over that one list: { matrix, options: { compliance, recommended, fullScope, 'optional:<tier>' per optional Zone CO2 section }, derived }.
// matrix = the hand-entered measures in dollars (getProjMatrixSavingsTotal, or null); each option = psSavings (computations/project-savings.js): kWh,
// therms, dollars low / likely / high and payback, after the overlap rule. The Energy Savings tab reads this.
function getProjSavings(projId) {
  const list = getProjMeasures(projId);
  const options = {};
  PS_OPTIONS.concat((list.derived.optionalSections || []).map((sec) => sec.key)).forEach((o) => {
    options[o] = psSavings(list.derived, o);
  });
  return { matrix: getProjMatrixSavingsTotal(projId), options, derived: list.derived };
}

// ── Cost lines and payback (Phase 7, 2026-10-14). Totals and the payback formula: computations/cost-lines.js. ──
// Annual savings $ of one measure from the matrix: each month's quantity x that month's seasonal rate (calcMeasureDollars).
function msrAnnualSavings(projId, m) {
  return projMatrixSavings(projId, [m]).total;
}

// projMatrixSavings(projId, measures) - the ONE total of hand-entered Energy Savings measures (2026-11-30). Each measure is priced by
// calcMeasureDollars at measureRatesNow (saved rates; owner rates for a no-contract owner-sourced measure; the building's blRates as the fallback).
// Returns { total, kwh, kw, gas, propane (annual dollars by commodity), monthly[12] (dollars per calendar month), quarters[4], perMeasure[] (annual
// dollars of each measure, same order as `measures`) }. The matrix rows, the matrix footer and the Q1..Q4 panel, getProjMatrixSavingsTotal,
// msrAnnualSavings and projCostSummary all read this; nobody adds measures up in a loop of their own.
function projMatrixSavings(projId, measures) {
  const sd = getProjSavingsData(projId);
  const buildingBaselineRates = (sd && sd.blRates) || {};
  const result = { total: 0, kwh: 0, kw: 0, gas: 0, propane: 0, monthly: Array(12).fill(0), quarters: [0, 0, 0, 0], perMeasure: [] };
  (measures || []).forEach((m) => {
    const dollars = calcMeasureDollars(m, measureRatesNow(projId, m, buildingBaselineRates[m.bldgId]));
    result.perMeasure.push(dollars.total);
    result.total += dollars.total;
    result.kwh += dollars.kwh;
    result.kw += dollars.kw;
    result.gas += dollars.gas;
    result.propane += dollars.propane;
    dollars.monthly.forEach((moDollars, mo) => {
      result.monthly[mo] += moDollars.total;
      result.quarters[Math.floor(mo / 3)] += moDollars.total;
    });
  });
  return result;
}

// Internal labor $/hr: the pricing estimator's shared hourly rate (Cost Estimate tab, app/pricing-estimator.js). Never copied.
function msrLaborRate() {
  return _pricingGetConfig().hourlyRate;
}

// Cost, incentive, net cost, matrix savings and simple payback of one measure: { thirdParty, labor, parts, gross, incentive, laborHours, lineCount, net, annual, years }.
// Net cost and payback of the site (CQ-D1, Claude 2026-12-31: one payback): the client pays the CLIENT price of a contractor quote (quote + overhead + profit,
// quoteClientPrice through projContractorWork), so net cost and payback use it. `gross` stays our cost (the sum of the lines: what the lines table totals); `clientGross` = our
// cost with the quote lines of a measure replaced by its client price (equal to `gross` when the measure has no contractor quote). net, years and yearsBeforeIncentive come from
// simplePayback over clientGross. Only the site screens read these two summaries (Financials, Selected Measures card, the Cost Estimate cost roll-up and footer line): no client output does.
function _msrClientGross(t, row) {
  return row ? t.gross - row.quoteSum + row.client : t.gross;
}
function msrCostSummary(projId, m) {
  const t = measureCostTotals(m, msrLaborRate());
  const clientGross = _msrClientGross(t, projContractorWork(projId).rows.find((r) => r.measureId === m.id));
  return Object.assign({}, t, simplePayback(clientGross, t.incentive, msrAnnualSavings(projId, m)), { gross: t.gross, clientGross });
}

// The same for a list of measures of one project (a roll-up). The payback divides by the matrix savings of the measures that HAVE a cost
// (a measure with no cost line adds savings but no cost, which would make the project payback too short). annualAll = the matrix savings of
// every measure in the list; costedCount = the measures with a cost.
function projCostSummary(projId, measures) {
  const rate = msrLaborRate();
  const work = projContractorWork(projId).rows;
  const per = measures.map((m) => {
    const t = measureCostTotals(m, rate);
    return { m, t, clientGross: _msrClientGross(t, work.find((r) => r.measureId === m.id)) };
  });
  const t = sumCostTotals(per.map((x) => x.t));
  const clientGross = per.reduce((sum, x) => sum + x.clientGross, 0);
  const costed = per.filter((x) => x.t.gross > 0);
  const annual = projMatrixSavings(projId, costed.map((x) => x.m)).total;
  const annualAll = projMatrixSavings(projId, per.map((x) => x.m)).total;
  return Object.assign({}, t, simplePayback(clientGross, t.incentive, annual), { gross: t.gross, clientGross, annualAll, costedCount: costed.length });
}

// projQuoteItems(projId) - every contractor quote line (kind thirdParty) of the hand-entered measures of the project, with what is missing on it.
// The one reader the reports call: [{ measureId, measureName, bldgId, line, problems }]. quoteLineProblems (computations/cost-lines.js) owns the rules.
function projQuoteItems(projId, todayIso) {
  const today = todayIso || localISODate();
  const items = [];
  getProjMeasures(projId).handEntered.forEach((m) => {
    (m.costLines || []).forEach((line) => {
      if (line.kind !== 'thirdParty') return;
      items.push({ measureId: m.id, measureName: m.desc || 'Measure ' + (m.msrNum || ''), bldgId: m.bldgId, line, problems: quoteLineProblems(line, today) });
    });
  });
  return items;
}

// projContractorWork(projId, todayIso) - the Contractor Work block of the Service Proposal (CQ-D1, Matt 2026-12-30). One row for each measure that holds a
// contractor quote with a price; two quotes of the same measure (the same work) give the one with the HIGHEST client price. The client price is
// quoteClientPrice (quote + overhead, then profit) with the overhead and profit of the Cost Estimate (auditEstEffectivePct over the settings of the project).
// Payback = simplePayback(client price, incentive of the measure, matrix savings of the measure): the one payback. Never added to an option total.
// Returns { pct: { overhead, profit }, rows: [{ measureId, measureName, bldgId, bldgName, vendor, quoteNumber, quote, overhead, profit, client, incentive, annual, years,
// yearsBeforeIncentive }], problems: [{ measureId, measureName, bldgName, lineId, problems }] }. Vendor and quote number are for the site only.
function projContractorWork(projId, todayIso) {
  const pct = auditEstEffectivePct((_pricingWorkbookSettings(projId) || {}).pct);
  const items = projQuoteItems(projId, todayIso);
  const bldgName = (id) => {
    const b = typeof getUDBldg === 'function' ? getUDBldg(projId, id) : null;
    return b ? b.name || '' : '';
  };
  const out = { pct: { overhead: pct.overhead, profit: pct.profit }, rows: [], problems: [] };
  const best = {};
  const quoteSum = {}; // all quote lines of a measure: the part of our cost that the client price replaces
  items.forEach((it) => {
    if (it.problems.length) out.problems.push({ measureId: it.measureId, measureName: it.measureName, bldgName: bldgName(it.bldgId), lineId: it.line.id, problems: it.problems });
    if (it.line.source === 'solarCalculator') return; // an estimate of the Solar calculator, not a quote: no markup
    const price = quoteClientPrice(costLineAmount(it.line, 0), pct.overhead, pct.profit);
    if (!(price.client > 0)) return;
    quoteSum[it.measureId] = (quoteSum[it.measureId] || 0) + price.quote;
    if (!best[it.measureId] || price.client > best[it.measureId].price.client) best[it.measureId] = { it, price };
  });
  getProjMeasures(projId).handEntered.forEach((m) => {
    const b = best[m.id];
    if (!b) return;
    const cost = measureCostTotals(m, 0);
    const pb = simplePayback(b.price.client, cost.incentive, msrAnnualSavings(projId, m));
    out.rows.push({
      measureId: m.id,
      measureName: b.it.measureName,
      bldgId: m.bldgId,
      bldgName: bldgName(m.bldgId),
      vendor: b.it.line.vendor || '',
      quoteNumber: b.it.line.quoteNumber || '',
      quote: b.price.quote,
      quoteSum: quoteSum[m.id],
      overhead: b.price.overhead,
      profit: b.price.profit,
      client: b.price.client,
      cost: { incentive: cost.incentive },
      annual: pb.annual,
      years: pb.years,
      yearsBeforeIncentive: pb.yearsBeforeIncentive,
    });
  });
  return out;
}

// The formula of the client price of one quote line with its real values (shown in the site only; the client file prints the price alone).
function _msrClientPriceText(projId, l) {
  const price = costLineAmount(l, 0);
  if (!(price > 0) || l.source === 'solarCalculator') return '';
  const pct = auditEstEffectivePct((_pricingWorkbookSettings(projId) || {}).pct);
  const c = quoteClientPrice(price, pct.overhead, pct.profit);
  const pc = (v) => Math.round(v * 10000) / 100 + '%';
  const fm = (n) => '$' + Math.round(n).toLocaleString();
  return `Client price: quote ${fm(c.quote)} + overhead ${fm(c.overhead)} (${pc(pct.overhead)} of the quote) + profit ${fm(c.profit)} (${pc(pct.profit)} of ${fm(c.quote + c.overhead)}) = ${fm(c.client)}`;
}

function _clMoney(n) {
  return n > 0 ? '$' + Math.round(n).toLocaleString() : '—';
}

// The Financials block of one measure: cost lines (edit here), totals, net cost, matrix savings, payback.
// Drawn by both Energy Savings views; the host div is redrawn by msrCostRefresh after every edit.
function msrFinancialsHtml(projId, m) {
  return `<div class="sv-fin-host" data-proj="${_escHtml(String(projId))}" data-msr="${_escHtml(m.id)}">${_msrFinancialsInner(projId, m)}</div>`;
}

function _msrFinancialsInner(projId, m) {
  const s = msrCostSummary(projId, m);
  const rate = msrLaborRate();
  const kindLabel = (k) => (COST_LINE_KINDS.find((x) => x.key === k) || { label: k }).label;
  const call = (field) => `msrCostLineSet(this,'${field}')`;
  const rows = (m.costLines || [])
    .map((l) => {
      const isLabor = l.kind === 'labor';
      const isThird = l.kind === 'thirdParty';
      const amt = costLineAmount(l, rate);
      return `<tr data-line="${_escHtml(l.id)}">
          <td>${_escHtml(kindLabel(l.kind))}</td>
          <td><input class="fi" type="text" value="${_escHtml(l.label)}" placeholder="Description" onchange="${call('label')}"></td>
          <td><input class="fi" type="text" value="${isThird ? _escHtml(l.vendor) : ''}" placeholder="${isThird ? 'Vendor (optional)' : ''}" ${isThird ? '' : 'disabled'} onchange="${call('vendor')}"></td>
          <td class="sv-cl-num">${isLabor ? `<input class="fi" type="number" min="0" step="0.25" value="${_escHtml(l.hours == null ? '' : l.hours)}" placeholder="Hours" onchange="${call('hours')}">` : ''}</td>
          <td class="sv-cl-num">${isLabor ? `<span title="Hours x the shared hourly rate of the Cost Estimate tab">${_clMoney(amt)}<br><span class="sv-cl-hint">at $${_escHtml(rate)} per hour</span></span>` : `<input class="fi" type="number" min="0" step="1" value="${_escHtml(l.amount == null ? '' : l.amount)}" placeholder="$0" onchange="${call('amount')}">`}</td>
          <td><input class="fi" type="text" value="${_escHtml(l.note)}" placeholder="Note" onchange="${call('note')}"></td>
          <td style="text-align:center"><button class="btn-del" title="Remove this cost line" onclick="msrCostLineDel(this)">✕</button></td>
        </tr>`;
    })
    .join('');
  // The quote inputs of each contractor line and what is missing, in rows under the cost lines (a separate body: the cost line rows stay as they were).
  const quoteRows = (m.costLines || [])
    .filter((l) => l.kind === 'thirdParty')
    .map((l) => _msrQuoteRowHtml(l, call, projId))
    .join('');
  const addBtns = COST_LINE_KINDS.map(
    (k) =>
      `<button class="btn btn-ghost btn-sm" style="font-size:11px" onclick="msrCostLineAdd(this,'${k.key}')">+ ${_escHtml(k.label)}</button>`,
  ).join('');
  const stat = (lbl, val, color, tip) =>
    `<div class="sv-cl-stat"${tip ? ` title="${_escHtml(tip)}"` : ''}><span>${lbl}</span><span class="sv-intensity" style="color:var(--${color})">${val}</span></div>`;
  // Two paybacks when there is an incentive (Matt 2026-12-07), one when there is none. Each hover shows its formula with the real values.
  const yrs = (v) => (v == null ? '—' : v.toFixed(1) + ' years');
  // A measure with a contractor quote: the client pays the client price, so net cost and payback start from it (msrCostSummary); the words say so.
  const hasClient = Math.round(s.clientGross) !== Math.round(s.gross);
  const baseWord = hasClient ? 'Client cost' : 'Total cost';
  const yearsStats =
    s.incentive > 0
      ? stat('Payback before incentives', yrs(s.yearsBeforeIncentive), 'accent', baseWord + ' / yearly savings = ' + _clMoney(s.clientGross) + ' / ' + _clMoney(s.annual)) +
        stat('Payback after incentives', yrs(s.years), 'accent', 'Net cost (' + baseWord.toLowerCase() + ' - incentive) / yearly savings = ' + _clMoney(s.net) + ' / ' + _clMoney(s.annual))
      : stat('Payback', yrs(s.years), 'accent', baseWord + ' / yearly savings = ' + _clMoney(s.clientGross) + ' / ' + _clMoney(s.annual));
  return `<div style="font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">Financials: cost lines</div>
    <div class="ch-tbl-outer" style="border:1px solid var(--border);border-radius:6px;overflow:hidden"><div class="sv-cl-scroll">
      <table class="sv-cl-tbl">
        <thead><tr><th>Type</th><th>Description</th><th>Contractor or vendor</th><th>Hours</th><th>Amount</th><th>Note</th><th></th></tr></thead>
        <tbody>${rows || '<tr><td colspan="7" style="text-align:center;color:var(--text3)">No cost lines yet. Add one below.</td></tr>'}</tbody>
        ${quoteRows ? `<tbody class="sv-quote-body">${quoteRows}</tbody>` : ''}
        <tfoot><tr><td colspan="4">Total cost</td><td class="sv-cl-num">${_clMoney(s.gross)}</td><td colspan="2"></td></tr></tfoot>
      </table>
    </div></div>
    <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">${addBtns}</div>
    <div class="sv-cl-stats">
      ${stat('Total cost', _clMoney(s.gross), 'text')}
      ${hasClient ? stat('Client cost (quotes with overhead and profit)', _clMoney(s.clientGross), 'text', 'Our cost of the lines with each contractor quote replaced by its client price') : ''}
      ${stat('Incentive / rebate', _clMoney(s.incentive), 'text')}
      ${stat('Net cost', _clMoney(s.net), 'text')}
      ${stat('Matrix savings per year', _clMoney(s.annual), 'green')}
      ${yearsStats}
    </div>`;
}

// The quote inputs of a contractor line and its problems (warning color). Edits go through msrCostLineSet (the row carries data-quote-line).
function _msrQuoteRowHtml(l, call, projId) {
  const field = (label, input) => `<label style="display:flex;flex-direction:column;gap:2px;font-size:10px;font-weight:700;color:var(--text2)">${label}${input}</label>`;
  const problems = quoteLineProblems(l, localISODate());
  const problemHtml = problems.length
    ? `<div class="sv-quote-problems" style="color:var(--warn);font-size:11px;margin-top:6px">${problems.map((p) => _escHtml(p)).join('. ')}.</div>`
    : '<div class="sv-quote-problems" style="color:var(--text3);font-size:11px;margin-top:6px">Contractor quote complete.</div>';
  const title = l.label || l.vendor || 'Contractor line';
  return `<tr data-quote-line="${_escHtml(l.id)}" class="sv-quote-row"><td colspan="7" style="background:var(--s1)">
      <div style="font-size:11px;font-weight:700;color:var(--text2);margin-bottom:6px">Contractor quote: ${_escHtml(title)}</div>
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end">
        ${field('Quote number', `<input class="fi" type="text" style="width:130px;min-width:130px" value="${_escHtml(l.quoteNumber || '')}" onchange="${call('quoteNumber')}">`)}
        ${field('Quote date', `<input class="fi" type="date" style="width:140px;min-width:140px" value="${_escHtml(l.quoteDate || '')}" onchange="${call('quoteDate')}">`)}
        ${field('Valid until', `<input class="fi" type="date" style="width:140px;min-width:140px" value="${_escHtml(l.validUntil || '')}" onchange="${call('validUntil')}">`)}
        ${field('Expected life (years)', `<input class="fi" type="number" min="0" step="1" style="width:100px;min-width:100px" value="${_escHtml(l.lifeYears == null ? '' : l.lifeYears)}" onchange="${call('lifeYears')}">`)}
        ${field('Scope of work', `<input class="fi" type="text" style="width:300px;min-width:200px" value="${_escHtml(l.scope || '')}" onchange="${call('scope')}">`)}
      </div>${problemHtml}${_msrClientPriceText(projId, l) ? `<div class="sv-quote-client-price" style="font-size:11px;margin-top:6px;color:var(--text)">${_escHtml(_msrClientPriceText(projId, l))}</div>` : ''}</td></tr>`;
}

// Net cost and simple payback of the selected measures: two items of the Selected Measures card.
function _svCostItemsHtml(projId, selMsrs) {
  const cost = projCostSummary(projId, selMsrs);
  // Two paybacks with an incentive (Matt 2026-12-07), one without. Each hover shows its formula with the real values.
  const fm = (n) => '$' + Math.round(n).toLocaleString();
  const baseWord = Math.round(cost.clientGross) !== Math.round(cost.gross) ? 'Client cost' : 'Total cost';
  const yearsItems =
    cost.years == null
      ? []
      : cost.incentive > 0
        ? [
            { label: 'Payback before incentives', value: cost.yearsBeforeIncentive, tip: baseWord + ' / yearly savings = ' + fm(cost.clientGross) + ' / ' + fm(cost.annual) },
            { label: 'Payback after incentives', value: cost.years, tip: 'Net cost (' + baseWord.toLowerCase() + ' - incentive) / yearly savings = ' + fm(cost.net) + ' / ' + fm(cost.annual) },
          ]
        : [{ label: 'Payback', value: cost.years, tip: baseWord + ' / yearly savings = ' + fm(cost.clientGross) + ' / ' + fm(cost.annual) }];
  return `${cost.gross > 0 ? `<div class="bl-item"><div class="bl-lbl">Net Cost</div><div class="bl-val" style="color:var(--text)">$${Math.round(cost.net).toLocaleString()}<span class="bl-unit">${cost.incentive > 0 ? ' (' + baseWord + ' $' + Math.round(cost.clientGross).toLocaleString() + ' - incentive $' + Math.round(cost.incentive).toLocaleString() + ')' : ''}</span></div></div>` : ''}
            ${cost.years != null ? yearsItems.map((p) => `<div class="bl-item"><div class="bl-lbl">${p.label}</div><div class="bl-val" style="color:var(--accent)" title="${_escHtml(p.tip)}">${p.value.toFixed(1)}<span class="bl-unit"> years (${cost.costedCount} measure${cost.costedCount !== 1 ? 's' : ''} with cost lines)</span></div></div>`).join('') : ''}`;
}

function msrCostRefresh(projId, msrId) {
  const sd = getProjSavingsData(projId);
  const m = sd.measures.find((x) => x.id === msrId);
  if (!m) return;
  document.querySelectorAll('.sv-fin-host').forEach((h) => {
    if (h.dataset.msr === msrId) h.innerHTML = _msrFinancialsInner(projId, m);
  });
  const items = document.getElementById('sv-cost-items-' + projId);
  if (items) items.innerHTML = _svCostItemsHtml(projId, sd.measures.filter((x) => x.selected !== false));
}

// The handlers read the measure and the line from the element (data-proj, data-msr on the host, data-line on the row), so no id is put into a script string.
function _msrCostCtx(el) {
  const host = el.closest('.sv-fin-host');
  const projId = host.dataset.proj;
  const m = getProjSavingsData(projId).measures.find((x) => x.id === host.dataset.msr);
  const row = el.closest('tr');
  return { projId, m, lineId: row ? row.dataset.line || row.dataset.quoteLine : null };
}

function msrCostLineAdd(el, kind) {
  const c = _msrCostCtx(el);
  if (!c.m) return;
  if (!Array.isArray(c.m.costLines)) c.m.costLines = [];
  c.m.costLines.push(newCostLine(kind));
  sset('en_projects', projects);
  msrCostRefresh(c.projId, c.m.id);
}

function msrCostLineSet(el, field) {
  const c = _msrCostCtx(el);
  const line = c.m && (c.m.costLines || []).find((l) => l.id === c.lineId);
  if (!line) return;
  if (field === 'hours' || field === 'amount' || field === 'lifeYears') {
    const n = parseFloat(el.value);
    line[field] = Number.isFinite(n) && n >= 0 ? n : null;
  } else {
    line[field] = String(el.value);
  }
  sset('en_projects', projects);
  msrCostRefresh(c.projId, c.m.id);
}

function msrCostLineDel(el) {
  const c = _msrCostCtx(el);
  if (!c.m) return;
  c.m.costLines = (c.m.costLines || []).filter((l) => l.id !== c.lineId);
  sset('en_projects', projects);
  msrCostRefresh(c.projId, c.m.id);
}

function calcProjSavingsMatrix(projId) {
  const sd = getProjSavingsData(projId);
  // Read live DOM values back into data (check both project-tab and sidebar row IDs)
  sd.measures.forEach((m) => {
    const row =
      document.getElementById('sv-msr-row-' + projId + '-' + m.id) || document.getElementById('sv-pg-msr-row-' + m.id);
    if (!row) return;
    ['kwh-col', 'kw-col', 'gas-col', 'propane-col'].forEach((cls, ti) => {
      const type = ['kwh', 'kw', 'gas', 'propane'][ti];
      if (!m[type]) m[type] = Array(12).fill(0);
      row.querySelectorAll('input.' + cls).forEach((inp, i) => {
        m[type][i] = parseFloat(inp.value) || 0;
      });
    });
  });
  // Recalculate $ per measure using seasonal rates
  const frozen = projHasContract(projId); // contract projected dollars are frozen: shown as saved, never re-derived
  sd.measures.forEach((m) => {
    const total = frozen ? Number(m.totalDollar) || 0 : calcMeasureDollars(m, measureRatesNow(projId, m, (sd.blRates || {})[m.bldgId])).total;
    if (!frozen) m.totalDollar = total;
    const cell =
      document.getElementById('sv-msr-total-' + projId + '-' + m.id) || document.getElementById('sv-pg-total-' + m.id);
    // 2026-09-21 (SA-gate scope fix): estimated $ always displayed, no contract required.
    if (cell) cell.textContent = total > 0 ? '$' + Math.round(total).toLocaleString() : '—';
  });
  sset('en_projects', projects);
  showToast('Savings recalculated ✓');
}

function initSavingsTab(projId) {
  // Render the SAME savings view as the sidebar Energy Savings page
  const wrap = document.getElementById('ptab-savings');
  if (!wrap) return;
  _renderSavingsContent(wrap, projId);
}

// ══════════════════════════════════════════════════════
//  STANDALONE ENERGY SAVINGS PAGE  (mirrors project tab)
// ══════════════════════════════════════════════════════
let svSelProjId = null;

function renderSvProjNav() {
  const nav = document.getElementById('svNavList');
  if (!nav) return;
  if (!projects.length) {
    nav.innerHTML = '<div style="padding:16px;font-size:12px;color:var(--text2)">No projects yet.</div>';
    return;
  }
  nav.innerHTML = projects
    .map((p) => {
      const sd = getProjSavingsData(p.id);
      const mCount = sd.measures.length;
      const active = p.id === svSelProjId;
      const borderColor = active ? 'var(--accent)' : 'transparent';
      const bg = active ? 'var(--accent-dim)' : 'transparent';
      const fw = active ? '700' : '500';
      const col = active ? 'var(--text)' : 'var(--text2)';
      return `<div class="ud-nav-bldg-item${active ? ' active' : ''}" onclick="svSelectProj(${p.id})"
            style="padding:10px 14px;cursor:pointer;border-left:2px solid ${borderColor};background:${bg}">
            <div style="font-size:13px;font-weight:${fw};color:${col};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${_escHtml(p.name)}</div>
            <div style="font-size:11px;color:var(--text3);margin-top:2px">${mCount} measure${mCount !== 1 ? 's' : ''} · ${p.status || 'active'}</div>
          </div>`;
    })
    .join('');
}

function svSelectProj(projId) {
  svSelProjId = projId;
  renderSvProjNav();
  renderSvDetail();
}

function renderSvDetail() {
  const wrap = document.getElementById('svDetailWrap');
  const hdr = document.getElementById('svDetailHdr');
  const hdrTitle = document.getElementById('svDetailHdrTitle');
  const hdrSub = document.getElementById('svDetailHdrSub');
  if (!wrap) return;

  if (!svSelProjId) {
    if (hdr) hdr.style.display = 'none';
    wrap.innerHTML =
      '<div class="ud-empty"><div class="ud-empty-ico">💡</div><div>Select a project from the left<br>to view and edit energy savings</div></div>';
    return;
  }
  const p = projects.find((x) => x.id === svSelProjId);
  if (!p) {
    wrap.innerHTML = '<div class="ud-empty">Project not found</div>';
    return;
  }
  if (hdr) hdr.style.display = 'flex';
  if (hdrTitle) hdrTitle.textContent = p.name;
  if (hdrSub) {
    const hdrBldgs = getUDBldgs(svSelProjId);
    hdrSub.textContent = [
      p.client,
      p.status,
      hdrBldgs.length ? hdrBldgs.length + ' building' + (hdrBldgs.length !== 1 ? 's' : '') : null,
    ]
      .filter(Boolean)
      .join(' · ');
  }
  _renderSavingsContent(wrap, svSelProjId);
}

/* ── Collapsible column group state ── */
const _svColGroupState = {};
function svToggleColGroup(grp) {
  _svColGroupState[grp] = !_svColGroupState[grp];
  const isOpen = _svColGroupState[grp];
  document.querySelectorAll('.sv-cg-' + grp).forEach((el) => {
    el.style.display = isOpen ? '' : 'none';
  });
  const tog = document.getElementById('sv-cg-tog-' + grp);
  if (tog) tog.textContent = isOpen ? '▾' : '▸';
  const hdr = document.getElementById('sv-cg-hdr-' + grp);
  if (hdr) hdr.colSpan = isOpen ? 13 : 1;
}
function svToggleAllColGroups(expand) {
  ['kwh', 'kw', 'gas', 'propane', 'kwhCost', 'kwCost', 'gasCost', 'propaneCost'].forEach((grp) => {
    _svColGroupState[grp] = expand;
    document.querySelectorAll('.sv-cg-' + grp).forEach((el) => {
      el.style.display = expand ? '' : 'none';
    });
    const tog = document.getElementById('sv-cg-tog-' + grp);
    if (tog) tog.textContent = expand ? '▾' : '▸';
    const hdr = document.getElementById('sv-cg-hdr-' + grp);
    if (hdr) hdr.colSpan = expand ? 13 : 1;
  });
}

/* ── Shared savings renderer — used by BOTH sidebar Energy Savings page AND project tab ── */
function _renderSavingsContent(wrap, projId) {
  const p = projects.find((x) => x.id === projId);
  if (!p) {
    wrap.innerHTML = '<div class="ud-empty">Project not found</div>';
    return;
  }
  const sd = getProjSavingsData(projId);
  const bldgs = getUDBldgs(projId);
  followOwnerMeasureRates(projId, sd);
  sd.measures.forEach((m) => {
    if (!m.rates) initMeasureRates(m, projId, m.bldgId, 'matrix render'); // rates-ok: existence check, init writes through writeRateSet
    // Missing selected field (undefined → true)
    if (m.selected === undefined) m.selected = true;
  });
  // No write here: this is a render. The defaults above live in memory and are saved with the next edit a person makes.
  // Auto-sync SQFT from current building data if measure has a building assigned
  sd.measures.forEach((m) => {
    if (m.bldgId) {
      const bldg = getUDBldg(projId, m.bldgId);
      if (bldg) {
        const bldgSqft = parseFloat(bldg.sqft) || 0;
        if (bldgSqft > 0 && (m.sqft || 0) !== bldgSqft) {
          m.sqft = bldgSqft;
        }
      }
    }
  });
  const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // ── Collapsible month header helper ──
  const moHdrs = (grp) => {
    const isOpen = !!_svColGroupState[grp];
    return (
      MO.map(
        (m, i) =>
          `<th class="sv-cg-${grp}" style="display:${isOpen ? '' : 'none'};border-left:${i === 0 ? '2px' : '1px'} solid var(--border${i === 0 ? '2' : ''});font-size:10px;padding:4px 2px;width:58px;text-align:center">${m}</th>`,
      ).join('') +
      '<th style="border-left:1px solid var(--border);font-size:10px;padding:4px 2px;text-align:center;min-width:70px">Total</th>'
    );
  };

  // ── Group header builder ──
  const grpHdr = (grp, label, colspan, bg) => {
    const isOpen = !!_svColGroupState[grp];
    return `<th id="sv-cg-hdr-${grp}" colspan="${isOpen ? colspan : 1}" style="text-align:center;border-left:2px solid var(--border2);background:${bg};cursor:pointer;user-select:none" onclick="svToggleColGroup('${grp}')"><span id="sv-cg-tog-${grp}" style="font-size:10px;margin-right:3px">${isOpen ? '▾' : '▸'}</span>${label}</th>`;
  };

  // 2026-09-21 (SA-gate scope fix): estimated/projected measure-based $ display regardless of
  // Service Agreement status.

  // ── Rate functions for cost calc ──

  // ── Usage cells helper (12 monthly inputs + total) ──
  const usageCells = (arr, cls, grp, bgColor, mid) => {
    const isOpen = !!_svColGroupState[grp];
    const vals = arr || Array(12).fill(0);
    const total = vals.reduce((a, b) => a + (parseFloat(b) || 0), 0);
    const moCells = vals
      .map(
        (v, i) =>
          `<td class="sv-cg-${grp}" style="display:${isOpen ? '' : 'none'};border-left:${i === 0 ? '2px' : '1px'} solid var(--border${i === 0 ? '2' : ''});padding:2px 1px;background:${bgColor}"><input class="sv-num-inp ${cls}" type="number" step="any" value="${v || ''}" placeholder="0" style="width:54px" onchange="svUpdateMsrVal('${mid}','${cls.replace('-col', '')}',${i},this.value)" onfocusout="svAutoSave()"></td>`,
      )
      .join('');
    return (
      moCells +
      `<td style="border-left:1px solid var(--border);font-family:var(--mono);font-size:11px;font-weight:700;text-align:right;padding:4px 4px;white-space:nowrap">${total ? Math.round(total).toLocaleString() : ''}</td>`
    );
  };

  // ── Cost cells helper (12 monthly read-only + total) ──
  const costCells = (arr, grp, bgColor, r, field) => {
    const isOpen = !!_svColGroupState[grp];
    const vals = arr || Array(12).fill(0);
    let total = 0;
    const moCells = vals
      .map((v, i) => {
        const cost = (parseFloat(v) || 0) * measureRateAt(r, i)[field];
        total += cost;
        return `<td class="sv-cg-${grp}" style="display:${isOpen ? '' : 'none'};border-left:${i === 0 ? '2px' : '1px'} solid var(--border${i === 0 ? '2' : ''});padding:2px 1px;background:${bgColor};font-family:var(--mono);font-size:10px;text-align:right;color:var(--text2)">${cost ? '$' + Math.round(cost).toLocaleString() : ''}</td>`;
      })
      .join('');
    return (
      moCells +
      `<td style="border-left:1px solid var(--border);font-family:var(--mono);font-size:11px;font-weight:700;text-align:right;padding:4px 4px;white-space:nowrap">${total ? '$' + Math.round(total).toLocaleString() : ''}</td>`
    );
  };

  // ── Rate cell helper ──
  // Contract rates are fixed by the agreement: a contracted project's measure rate inputs are read-only
  // (RATE_LOCK_ATTRS, text colour var(--text2) = #fff dark / #000 light). svUpdateMsrRate and svResetMsrRates refuse too.
  const _rateLock = projHasContract(projId) ? RATE_LOCK_ATTRS : '';
  const rateCell = (mid, field, step, r) =>
    `<td><input class="sv-num-inp sv-rate-inp" type="number" step="${step}" value="${r[field] || ''}" placeholder="0" ${_rateLock} style="width:52px;font-size:10px" onchange="svUpdateMsrRate('${mid}','${field}',parseFloat(this.value)||0,this)" onfocusout="svAutoSave()"></td>`;

  // ── Measure rows ──
  const bldgOpts = bldgs.map((b) => `<option value="${b.id}">${_escHtml(b.name)}</option>`).join('');
  const hasMeasures = sd.measures.length > 0;
  const emptyStateHtml = hasMeasures
    ? ''
    : `<div style="text-align:center;color:var(--text2);padding:24px 16px;font-size:13px">
          No measures yet — click "+ Add Measure" in the header to begin.
        </div>`;
  let msrRows;
  if (!hasMeasures) {
    msrRows = '';
  } else {
    msrRows = sd.measures
      .map((m) => {
        const pid = projId,
          mid = m.id;
        const r = measureRatesNow(projId, m, {});
        if (!m.propane) m.propane = Array(12).fill(0);
        const annMsrKwh = m.kwh.reduce((a, b) => a + (parseFloat(b) || 0), 0);

        // Compute projected savings $ for this measure (estimated — always shown, no SA gate)
        const projSavings = msrAnnualSavings(projId, m);
        const _msrDollar = m.totalDollar || 0;

        const dollar = projSavings > 0 ? '$' + Math.round(projSavings).toLocaleString() : '—';
        const selOpts = bldgOpts.replace(`value="${m.bldgId}"`, `value="${m.bldgId}" selected`);
        const srcBadge = m.source
          ? `<span title="${m.source === 'solar' ? 'Quantities came from the Solar calculator' : m.source === 'bas' ? 'Quantities came from the BAS Savings calculator' : 'Source: ' + _escHtml(m.source)}" style="font-size:9px;padding:1px 5px;border-radius:4px;background:var(--accent-dim);color:var(--accent);font-weight:600;white-space:nowrap">${m.source === 'solar' ? '☀️ Solar' : m.source === 'bas' ? 'BAS calculator' : _escHtml(m.source)}</span>`
          : '';
        return `<tr id="sv-pg-msr-row-${mid}">
              <td style="text-align:center;vertical-align:top;padding-top:6px"><span class="sv-detail-toggle" id="sv-dtog-${mid}" onclick="svToggleDetail('${mid}')">▶</span></td>
              <td></td>
              <td style="text-align:center"><input type="checkbox" class="sv-sel-cb" ${m.selected ? 'checked' : ''} onchange="svUpdateMsrSel('${mid}',this.checked)"></td>
              <td><input class="sv-msr-txt" style="width:44px;text-align:center" placeholder="–" title="Measure number (optional)" value="${_escHtml(m.msrNum)}" onchange="svUpdateMsrField('${mid}','msrNum',this.value)" onfocusout="svAutoSave()"></td>
              <td><select class="sv-msr-sel" style="min-width:150px" title="${_escHtml((bldgs.find((b) => String(b.id) === String(m.bldgId)) || {}).name || '')}" onchange="svUpdateMsrField('${mid}','bldgId',this.value)">${selOpts}</select></td>
              <td><input class="sv-num-inp sv-sqft-inp" type="number" style="width:68px" placeholder="0" value="${m.sqft || ''}" onchange="svUpdateMsrField('${mid}','sqft',parseFloat(this.value)||0)" onfocusout="svAutoSave()"></td>
              <td><div style="display:flex;align-items:center;gap:4px"><input class="sv-msr-txt" style="flex:1;min-width:130px" placeholder="e.g. BAS Setpoint Optimization 74/70°F" value="${_escHtml(m.desc)}" onchange="svUpdateMsrField('${mid}','desc',this.value)" onfocusout="svAutoSave()"><button class="btn btn-ghost btn-sm" style="padding:3px 6px;font-size:11px;flex-shrink:0" onclick="openCalcForMeasure(${pid},'${mid}','${wrap.id === 'ptab-savings' ? 'ptab' : 'sv'}')" title="Open the calculation template for this measure">📐</button>${srcBadge}</div></td>
              ${rateCell(mid, 'kwhSummer', '0.0001', r)}${rateCell(mid, 'kwhWinter', '0.0001', r)}
              ${rateCell(mid, 'kwSummer', '0.01', r)}${rateCell(mid, 'kwWinter', '0.01', r)}
              ${rateCell(mid, 'thermRate', '0.001', r)}${rateCell(mid, 'gallonRate', '0.001', r)}
              ${usageCells(m.kwh, 'kwh-col', 'kwh', 'rgba(59,130,246,0.03)', mid)}
              ${usageCells(m.kw, 'kw-col', 'kw', 'rgba(245,158,11,0.03)', mid)}
              ${usageCells(m.gas, 'gas-col', 'gas', 'rgba(20,184,166,0.03)', mid)}
              ${usageCells(m.propane, 'propane-col', 'propane', 'rgba(168,85,247,0.03)', mid)}
              ${costCells(m.kwh, 'kwhCost', 'rgba(59,130,246,0.02)', r, 'kwh')}
              ${costCells(m.kw, 'kwCost', 'rgba(245,158,11,0.02)', r, 'kw')}
              ${costCells(m.gas, 'gasCost', 'rgba(20,184,166,0.02)', r, 'gas')}
              ${costCells(m.propane, 'propaneCost', 'rgba(168,85,247,0.02)', r, 'propane')}
              <td class="sv-total-cell" style="border-left:2px solid var(--border2)" id="sv-pg-total-${mid}">${dollar}</td>
              <td style="text-align:center"><button class="btn-del" onclick="svRemoveMeasure(${pid},'${mid}')">✕</button></td>
            </tr>
            <tr id="sv-detail-${mid}" class="sv-detail-row" style="display:none">
              <td colspan="200" style="padding:12px 16px">
                <div class="sv-detail-grid">
                  <div>
                    <div style="font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">Utility Rates</div>
                    <div class="sv-rate-group">
                      <div class="sv-rate-field"><label>kWh $/Summer</label><input class="fi" type="number" step="0.0001" value="${r.kwhSummer || ''}" ${_rateLock} onchange="svUpdateMsrRate('${mid}','kwhSummer',parseFloat(this.value)||0,this)"></div>
                      <div class="sv-rate-field"><label>kWh $/Winter</label><input class="fi" type="number" step="0.0001" value="${r.kwhWinter || ''}" ${_rateLock} onchange="svUpdateMsrRate('${mid}','kwhWinter',parseFloat(this.value)||0,this)"></div>
                      <div class="sv-rate-field"><label>kW $/Summer</label><input class="fi" type="number" step="0.01" value="${r.kwSummer || ''}" ${_rateLock} onchange="svUpdateMsrRate('${mid}','kwSummer',parseFloat(this.value)||0,this)"></div>
                      <div class="sv-rate-field"><label>kW $/Winter</label><input class="fi" type="number" step="0.01" value="${r.kwWinter || ''}" ${_rateLock} onchange="svUpdateMsrRate('${mid}','kwWinter',parseFloat(this.value)||0,this)"></div>
                      <div class="sv-rate-field"><label>Gas $/Therm</label><input class="fi" type="number" step="0.001" value="${r.thermRate || ''}" ${_rateLock} onchange="svUpdateMsrRate('${mid}','thermRate',parseFloat(this.value)||0,this)"></div>
                      <div class="sv-rate-field"><label>Gas $/Therm — Summer (Jun–Sep)</label><input class="fi" type="number" step="0.001" value="${r.gasSummer || ''}" ${_rateLock} placeholder="uses Gas $/Therm" onchange="svUpdateMsrRate('${mid}','gasSummer',parseFloat(this.value)||0,this)"></div>
                      <div class="sv-rate-field"><label>Gas $/Therm — Winter (Oct–May)</label><input class="fi" type="number" step="0.001" value="${r.gasWinter || ''}" ${_rateLock} placeholder="uses Gas $/Therm" onchange="svUpdateMsrRate('${mid}','gasWinter',parseFloat(this.value)||0,this)"></div>
                      <div class="sv-rate-field"><label>Propane $/Gallon</label><input class="fi" type="number" step="0.001" value="${r.gallonRate || ''}" ${_rateLock} onchange="svUpdateMsrRate('${mid}','gallonRate',parseFloat(this.value)||0,this)"></div>
                    </div>
                    <button class="btn btn-ghost btn-sm" style="margin-top:8px;font-size:11px" ${_rateLock ? 'disabled title="Contract rate - fixed by the agreement"' : ''} onclick="svResetMsrRates('${mid}')">Reset to Building Defaults</button>
                  </div>
                  <div>
                    <div style="font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">Intensity Metrics</div>
                    <div style="display:flex;flex-direction:column;gap:6px">
                      <div>Sq Ft: <span class="sv-intensity" style="color:var(--text)">${m.sqft ? Number(m.sqft).toLocaleString() : '—'}</span></div>
                      <div>kWh/sf saved: <span class="sv-intensity" style="color:var(--accent)">${m.sqft > 0 && annMsrKwh > 0 ? (annMsrKwh / m.sqft).toFixed(1) : '—'}</span></div>
                      <div>$/sf saved: <span class="sv-intensity" style="color:var(--green)">${m.sqft > 0 && _msrDollar > 0 ? '$' + (_msrDollar / m.sqft).toFixed(2) : '—'}</span></div>
                    </div>
                  </div>
                </div>
                <div style="margin-top:12px">${msrFinancialsHtml(pid, m)}</div>
                <div style="margin-top:10px">
                  <div style="font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px">Notes</div>
                  <textarea class="fi" style="width:100%;min-height:48px;resize:vertical;font-size:12px" placeholder="Measure notes..." onchange="svUpdateMsrField('${mid}','notes',this.value)" onfocusout="svAutoSave()">${_escHtml(m.notes)}</textarea>
                </div>
              </td>
            </tr>`;
      })
      .join('');
  }

  // ── Footer totals ──
  const selMsrs = sd.measures.filter((m) => m.selected !== false);
  const totKwh = Array(12).fill(0),
    totKw = Array(12).fill(0),
    totGas = Array(12).fill(0),
    totPropane = Array(12).fill(0);
  let totSqft = 0;
  selMsrs.forEach((m) => {
    totSqft += parseFloat(m.sqft) || 0;
    m.kwh.forEach((v, i) => (totKwh[i] += parseFloat(v) || 0));
    m.kw.forEach((v, i) => (totKw[i] += parseFloat(v) || 0));
    m.gas.forEach((v, i) => (totGas[i] += parseFloat(v) || 0));
    (m.propane || []).forEach((v, i) => (totPropane[i] += parseFloat(v) || 0));
  });
  const matrixSavings = projMatrixSavings(projId, selMsrs);
  const grandTotal = matrixSavings.total;
  const svQtrs = matrixSavings.quarters;
  const totKwhCost = matrixSavings.kwh,
    totKwCost = matrixSavings.kw,
    totGasCost = matrixSavings.gas,
    totPropaneCost = matrixSavings.propane;
  const fmtN = (v) => (v ? v.toLocaleString(undefined, { maximumFractionDigits: 0 }) : '');
  const fmtD = (v) => (v > 0 ? '$' + Math.round(v).toLocaleString() : '');

  // Footer usage cells (collapsible months + total)
  const footUsage = (totArr, grp, color) => {
    const isOpen = !!_svColGroupState[grp];
    const annTotal = totArr.reduce((a, b) => a + b, 0);
    return (
      totArr
        .map(
          (v, i) =>
            `<td class="sv-cg-${grp}" style="display:${isOpen ? '' : 'none'};border-left:${i === 0 ? '2px' : '1px'} solid var(--border${i === 0 ? '2' : ''});font-family:var(--mono);font-size:11px;font-weight:700;color:${color};text-align:right;padding:5px 3px">${fmtN(v)}</td>`,
        )
        .join('') +
      `<td style="border-left:1px solid var(--border);font-family:var(--mono);font-size:11px;font-weight:700;color:${color};text-align:right;padding:5px 3px">${fmtN(annTotal)}</td>`
    );
  };
  // Footer cost cells (collapsible months empty + annual total)
  const footCost = (grp, totCost) => {
    const isOpen = !!_svColGroupState[grp];
    return (
      Array(12)
        .fill(0)
        .map(
          (_, i) =>
            `<td class="sv-cg-${grp}" style="display:${isOpen ? '' : 'none'};border-left:${i === 0 ? '2px' : '1px'} solid var(--border${i === 0 ? '2' : ''});padding:5px 3px"></td>`,
        )
        .join('') +
      `<td style="border-left:1px solid var(--border);font-family:var(--mono);font-size:11px;font-weight:700;text-align:right;padding:5px 3px;color:var(--green)">${fmtD(totCost)}</td>`
    );
  };

  const footRow = `<tr class="sv-foot-row">
          <td></td><td></td><td></td><td></td>
          <td style="font-weight:700;font-size:11px;text-transform:uppercase;letter-spacing:.5px;color:var(--text2)">SELECTED TOTALS</td>
          <td style="font-family:var(--mono);font-size:11px;font-weight:700;text-align:right;padding:5px 4px">${totSqft ? totSqft.toLocaleString(undefined, { maximumFractionDigits: 0 }) : ''}</td>
          <td colspan="7"></td>
          ${footUsage(totKwh, 'kwh', 'var(--accent)')}
          ${footUsage(totKw, 'kw', 'var(--amber)')}
          ${footUsage(totGas, 'gas', 'var(--teal)')}
          ${footUsage(totPropane, 'propane', 'var(--purple,#a855f7)')}
          ${footCost('kwhCost', totKwhCost)}${footCost('kwCost', totKwCost)}${footCost('gasCost', totGasCost)}${footCost('propaneCost', totPropaneCost)}
          <td class="sv-total-cell sv-foot-total" style="border-left:2px solid var(--border2)">${grandTotal > 0 ? '$' + Math.round(grandTotal).toLocaleString() : '—'}</td>
          <td></td>
        </tr>`;

  // ── Summary card ──
  const annKwh = totKwh.reduce((a, b) => a + b, 0);
  const annKwAvg = totKw.reduce((a, b) => a + b, 0) / 12;
  const annGas = totGas.reduce((a, b) => a + b, 0);
  const annPropane = totPropane.reduce((a, b) => a + b, 0);
  const sc = selMsrs.length;
  const svQtrLabels = ['Q1 (Jan–Mar)', 'Q2 (Apr–Jun)', 'Q3 (Jul–Sep)', 'Q4 (Oct–Dec)'];
  const svQtrHtml =
    grandTotal > 0
      ? svQtrLabels
          .map(
            (lbl, i) =>
              `<div class="bl-qtr-item"><span class="bl-qtr-lbl">${lbl}</span><span class="bl-qtr-val">${svQtrs[i] > 0 ? '$' + Math.round(svQtrs[i]).toLocaleString() : '—'}</span></div>`,
          )
          .join('')
      : '';
  const summaryHtml = sc
    ? `<div class="bl-result">
          <div class="bl-title">💡 Selected Measures — ${_escHtml(p.name)} (${sc} measure${sc !== 1 ? 's' : ''}${grandTotal > 0 || annKwh || annGas || annPropane ? '' : ' — no savings entered yet'})</div>
          <div class="bl-grid">
            <div class="bl-item"><div class="bl-lbl">Annual kWh Savings</div><div class="bl-val" style="color:var(--accent)">${Math.round(annKwh).toLocaleString()}<span class="bl-unit"> kWh per year</span></div></div>
            <div class="bl-item"><div class="bl-lbl">Average kW Reduction</div><div class="bl-val" style="color:var(--amber)">${annKwAvg > 0 ? annKwAvg.toFixed(1) : '—'}<span class="bl-unit"> ${annKwAvg > 0 ? 'kW average' : 'no kW entered'}</span></div></div>
            <div class="bl-item"><div class="bl-lbl">Annual Gas Savings</div><div class="bl-val" style="color:var(--teal)">${Math.round(annGas).toLocaleString()}<span class="bl-unit"> Therms per year</span></div></div>
            <div class="bl-item"><div class="bl-lbl">Annual Propane Savings</div><div class="bl-val" style="color:var(--purple,#a855f7)">${Math.round(annPropane).toLocaleString()}<span class="bl-unit"> Gallons per year</span></div></div>
            <div class="bl-item" style="grid-column:1/-1">
              <div class="bl-lbl">Projected Savings $</div>
              <div class="bl-val" style="color:var(--green)">${grandTotal > 0 ? '$' + Math.round(grandTotal).toLocaleString() : '—'}</div>
              ${svQtrHtml ? `<div class="bl-qtrs">${svQtrHtml}</div>` : ''}
            </div>
            <div id="sv-cost-items-${projId}" style="display:contents">${_svCostItemsHtml(projId, selMsrs)}</div>
          </div>
        </div>`
    : '';

  const proposalHtml = _svProposalMeasuresHtml(projId);
  wrap.innerHTML = `<div style="padding:16px;overflow-y:auto;flex:1;min-height:0;display:flex;flex-direction:column;gap:16px">

          <div class="card" style="flex-shrink:0">
            <div class="card-hdr" style="flex-wrap:wrap;gap:8px">
              <span class="card-title">💡 Energy Savings Measures</span>
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-left:auto">
                <button class="btn btn-ghost btn-sm" style="font-size:11px" onclick="svToggleAllColGroups(true)">Expand All</button>
                <button class="btn btn-ghost btn-sm" style="font-size:11px" onclick="svToggleAllColGroups(false)">Collapse All</button>
                <button class="btn btn-ghost btn-sm" onclick="openCalcTemplates(${projId},'${wrap.id === 'ptab-savings' ? 'ptab' : 'sv'}')">📐 Calculation Templates</button>
                <button class="btn btn-ghost btn-sm" onclick="_svAddMeasureFrom(${projId})">+ Add Measure</button>
                <button class="btn btn-em btn-sm" onclick="_svRecalcFrom(${projId})">⚡ Recalculate $ Savings</button>
                ${typeof tableZoomControlHTML === 'function' ? tableZoomControlHTML('sv-matrix-wrap-' + projId, 'en_sv_matrix_zoom_' + projId, 'sv-matrix-zoom-lbl-' + projId) : ''}
              </div>
            </div>
            <div style="padding:6px 14px 8px;font-size:12px;color:var(--text2);line-height:1.4">Projected savings from the planned measures below (estimates, not measured results). Rate columns are in dollars per kWh, kW, therm or gallon. Click a column group heading to show its 12 months.</div>
            <div id="sv-matrix-wrap-${projId}" style="${hasMeasures ? 'overflow-x:auto' : 'display:none'}">
              <table class="dtbl sv-matrix-tbl">
                <thead>
                  <tr>
                    <th style="width:20px"></th><th style="width:28px"></th><th style="width:28px">✓</th><th style="width:72px" title="Measure number">Measure #</th>
                    <th style="min-width:170px">Building</th><th style="width:74px">Sq Ft</th><th style="min-width:190px">Measure Description</th>
                    <th style="width:54px;font-size:10px;text-align:center" title="kWh rate, summer ($/kWh)">Summer<br>$/kWh</th><th style="width:54px;font-size:10px;text-align:center" title="kWh rate, winter ($/kWh)">Winter<br>$/kWh</th>
                    <th style="width:54px;font-size:10px;text-align:center" title="Demand rate, summer ($/kW)">Summer<br>$/kW</th><th style="width:54px;font-size:10px;text-align:center" title="Demand rate, winter ($/kW)">Winter<br>$/kW</th>
                    <th style="width:54px;font-size:10px;text-align:center" title="Gas rate ($/therm)">$/Therm</th><th style="width:54px;font-size:10px;text-align:center" title="Propane rate ($/gallon)">$/Gallon</th>
                    ${grpHdr('kwh', '⚡ kWh Savings', 13, 'rgba(59,130,246,0.07)')}
                    ${grpHdr('kw', '⚡ kW Savings', 13, 'rgba(245,158,11,0.07)')}
                    ${grpHdr('gas', '🔥 Gas Therms', 13, 'rgba(20,184,166,0.07)')}
                    ${grpHdr('propane', '🛢️ Propane Gal', 13, 'rgba(168,85,247,0.07)')}
                    ${grpHdr('kwhCost', '💲 kWh $', 13, 'rgba(59,130,246,0.04)')}
                    ${grpHdr('kwCost', '💲 kW $', 13, 'rgba(245,158,11,0.04)')}
                    ${grpHdr('gasCost', '💲 Gas $', 13, 'rgba(20,184,166,0.04)')}
                    ${grpHdr('propaneCost', '💲 Propane $', 13, 'rgba(168,85,247,0.04)')}
                    <th style="border-left:2px solid var(--border2);text-align:center;background:rgba(34,197,94,0.07);min-width:110px">💰 Projected $</th>
                    <th style="width:32px"></th>
                  </tr>
                  <tr>
                    <th></th><th></th><th></th><th></th><th></th><th></th><th></th>
                    <th></th><th></th><th></th><th></th><th></th><th></th>
                    ${moHdrs('kwh')}${moHdrs('kw')}${moHdrs('gas')}${moHdrs('propane')}
                    ${moHdrs('kwhCost')}${moHdrs('kwCost')}${moHdrs('gasCost')}${moHdrs('propaneCost')}
                    <th style="border-left:2px solid var(--border2)"></th>
                    <th style="width:32px"></th>
                  </tr>
                </thead>
                <tbody>${msrRows}</tbody>
                ${hasMeasures ? `<tfoot>${footRow}</tfoot>` : ''}
              </table>
            </div>
            ${emptyStateHtml}
          </div>

          ${proposalHtml}
          ${summaryHtml}
        </div>`;
  // Apply persisted zoom to savings matrix table
  if (typeof setTableZoom === 'function') {
    requestAnimationFrame(function () {
      setTableZoom('sv-matrix-wrap-' + projId, null, 'en_sv_matrix_zoom_' + projId, 'sv-matrix-zoom-lbl-' + projId);
    });
  }
}

// ── Formula view of the Service Proposal measures (2026-12-08, e14dbf08). Reads what the owners already return: msEstimate (inputs, steps), psRollUp
// (overlap, totals, payback), psDollars (dollars). No number is computed here: every value is shown as the owner returned it. ──
// formula view begin
// The estimated case of every output is the 'likely' key of the owners; the person sees the word "Estimated".
const SV_LEVEL_WORDS = { trend: 'measured BAS trend', matrix: 'Equipment Matrix', estimate: 'Cost Estimate item quantity', bill: 'utility bill', default: 'stated assumption' };
const SV_USE_WORDS = { fan: 'Fans', pumpHw: 'Hot water pumps', pumpChw: 'Chilled water pumps', cool: 'Cooling', heatEl: 'Electric heating', heatGas: 'Gas heating', lightExt: 'Exterior lighting', lightInt: 'Interior lighting' };
function _svNum(v, digits) {
  if (typeof v !== 'number' || !isFinite(v)) return v === undefined || v === null ? '' : String(v);
  return Number(v.toPrecision(digits || 6)).toLocaleString('en-US', { maximumFractionDigits: 6 });
}
function _svUsd(v) {
  return '$' + Math.round(v).toLocaleString('en-US');
}
function _svUsdCents(v) {
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
// The source of one input of an estimate (level + text), and the page that holds it: the Equipment Matrix, the utility bills or the BAS trends. A stated
// assumption has no page. projId is needed for the link (null: text only).
const SV_LEVEL_TAB = { matrix: 'matrix', estimate: 'cost-estimate', bill: 'utility', trend: 'bas-trends' };
function _svSource(inp, projId) {
  const level = SV_LEVEL_WORDS[inp.level] || inp.level || '';
  const src = { text: level + (inp.source ? ': ' + String(inp.source).replace(/^default: /, '') : '') };
  if (projId && SV_LEVEL_TAB[inp.level]) src.nav = { kind: 'page', projId: projId, tab: SV_LEVEL_TAB[inp.level] };
  return src;
}
// svMeasureTrace(m, K, projId): the trace (lib/calc-trace.js) of ONE derived measure (estimated case). K = the case values of the room CO2 estimate (or null).
// m is a derived measure of getProjSavings or an item of _pricingOptionSavingsEstimate (the Cost Estimate tab uses this one too).
function svMeasureTrace(m, K, projId) {
  const est = m.ms ? m.ms.likely : null;
  const trace = { label: 'How this saving is estimated: ' + (m.label || m.key) + (m.building ? ', ' + m.building : ''), notes: [], blocks: [] };
  if (est) {
    if (m.reason) trace.notes.push(m.reason);
    trace.inputs = est.inputs.map((i) => calcInput(i.name, i.value, i.unit, _svSource(i, projId)));
    trace.steps = est.steps;
  } else if (m.co2) {
    trace.notes.push(
      'This line comes from the room CO2 estimate: the energy of the outdoor air that the sensors no longer bring in, from the hourly model of the typical year in the room use hours.' +
        (K ? ' Values used: share of design occupancy ' + Math.round(K.cases.likely.occupancy * 100) + '%; share of the saving that is new ' + Math.round(K.cases.likely.incremental * 100) + '%.' : '') +
        (m.heatFuel ? ' Heating fuel: ' + (m.heatFuel === 'gas' ? 'gas (the heating saving is in therms)' : 'electric resistance (the heating saving is in kWh)') + (m.heatFuelText ? '; ' + m.heatFuelText : '') + '.' : ''),
    );
  } else {
    trace.notes.push('No estimate for this measure: ' + (m.reason || 'the data it needs is missing') + '.');
  }
  const uc = m.unitCost;
  const rows = [
    ['Energy saved, electricity', _svNum(Math.round(m.kwh.likely)) + ' kWh per year', 'from the steps above'],
    ['Energy saved, gas', _svNum(Math.round(m.therms.likely)) + ' therms per year', 'from the steps above'],
  ];
  if (uc) {
    rows.push(['Electric rate of the building', '$' + uc.elec.toFixed(4) + ' per kWh', 'cost / use of its newest 12 complete bill months']);
    rows.push(['Gas rate of the building', '$' + uc.gas.toFixed(4) + ' per therm', 'cost / use of its newest 12 complete bill months (a building with no gas meter takes the mean gas rate of the other buildings of the project)']);
  }
  rows.push([
    'Dollars per year = kWh x electric rate + therms x gas rate',
    '<b>' + _svUsdCents(m.usd.likely) + ' per year</b>',
    (uc ? _svNum(m.kwh.likely) + ' kWh x $' + uc.elec.toFixed(4) + ' per kWh + ' + _svNum(m.therms.likely) + ' therms x $' + uc.gas.toFixed(4) + ' per therm = ' + _svUsdCents(m.usd.likely) + '; ' : '') + 'shown in the row as <b>' + _svUsd(psRound100(m.usd.likely)) + '</b> (rounded to the nearest $100).',
  ]);
  trace.blocks.push({ kind: 'heading', text: 'Result of this measure alone' }, { kind: 'table', headers: ['Value', 'Amount', 'Basis'], rows: rows, right: [1] });
  return trace;
}
// svOptionTrace(r, label): the trace of ONE option (r = psSavings result of the option, or an _pricingOptionSavingsEstimate result with members).
function svOptionTrace(r, label) {
  const t = r.total;
  const trace = { label: 'How the ' + label + ' total is estimated', notes: [], blocks: [] };
  const B = trace.blocks;
  if (!r.complete) {
    trace.notes.push('No estimate for this option: an estimate needs utility data and equipment data for every building that has a saving. ' + psMissingText(r.missing));
    return trace;
  }
  const members = r.members || [];
  B.push({ kind: 'heading', text: 'Measures in this option (each measure alone)' });
  B.push({
    kind: 'table',
    headers: ['Measure', 'Building', 'kWh per Year', 'Therms per Year', 'Estimated Savings per Year'],
    rows: members.map((m) => [_escHtml(m.label || m.key), _escHtml(m.building || ''), _svNum(Math.round(m.kwh.likely)), _svNum(Math.round(m.therms.likely)), _svUsd(psRound100(m.usd.likely))]),
    right: [2, 3, 4],
  });
  B.push({ kind: 'heading', text: 'Overlap rule' });
  B.push({
    kind: 'note',
    pad: '2px 0 4px',
    html: 'Each end use counts once. For each building and end use: share of each measure = its saving / the base use of that end use. Left after all measures = the product of (1 - share). Saved = base use x (1 - left). A measure never saves more than its base use. The hand-entered measures of the building act first and make the base use smaller.',
  });
  r.buildings.forEach((b) => {
    const ov = (b.overlap && b.overlap.likely) || [];
    if (!b.hasClaim) return;
    if (ov.length) {
      B.push({
        kind: 'table',
        headers: [_escHtml(b.building) + ': end use', 'Base use', 'Share of each measure', 'Left (share)', 'Saved'],
        rows: ov.map((o) => [
          _escHtml(SV_USE_WORDS[o.use] || o.use),
          (o.savedByHand > 0 ? _svNum(Math.round(o.base + o.savedByHand)) + ' - ' + _svNum(Math.round(o.savedByHand)) + ' (hand-entered measures) = ' : '') + _svNum(Math.round(o.base)) + ' ' + o.unit,
          o.parts.map((pt) => _escHtml(pt.label) + ': ' + _svNum(Math.round(pt.saved)) + ' ' + o.unit + ' / ' + _svNum(Math.round(o.base)) + ' ' + o.unit + ' = ' + _svNum(pt.share, 4) + ' share (1 - share = ' + _svNum(1 - pt.share, 4) + ')').join('<br>'),
          _svNum(o.remaining, 5),
          _svNum(Math.round(o.base)) + ' x (1 - ' + _svNum(o.remaining, 5) + ') = <b>' + _svNum(Math.round(o.saved)) + ' ' + o.unit + '</b>',
        ]),
        right: [3],
      });
    }
    B.push({
      kind: 'note',
      pad: '0 0 8px',
      html: `${_escHtml(b.building)}: ${_svNum(Math.round(b.kwh.likely))} kWh, ${_svNum(Math.round(b.therms.likely))} therms = <b>${_svUsdCents(b.usd.likely)}</b> a year (energy x the rate of this building${members.some((m) => m.co2 && m.building === b.building) ? '; the room CO2 line is one of the measures of the overlap' : ''}).`,
    });
  });
  B.push({ kind: 'heading', text: 'Totals, cost and payback' });
  const yearsRaw = t.years.likely;
  B.push({
    kind: 'table',
    headers: ['Value', 'Amount', 'Basis'],
    rows: [
      ['Energy per year', _svNum(Math.round(t.kwh.likely)) + ' kWh + ' + _svNum(Math.round(t.therms.likely)) + ' therms', 'sum of the buildings'],
      ['Savings per year', '<b>' + _svUsdCents(t.usd.likely) + '</b>', 'shown in the row as <b>' + _svUsd(r.display.likely) + '</b> (rounded to the nearest $100). '],
      ['Cost', t.price > 0 ? _svUsd(t.price) : 'none', 'price of the option'],
      [
        'Payback = cost / yearly savings',
        t.price > 0 && yearsRaw !== null ? _svUsd(t.price) + ' / ' + _svUsdCents(t.usd.likely) + ' = <b>' + _svNum(yearsRaw, 4) + ' years</b>' : 'none',
        t.price > 0 && yearsRaw !== null ? 'shown in the row as <b>' + r.display.years + (r.display.years === 1 ? ' year' : ' years') + '</b> (whole years, at least 1). No incentive is taken off.' : 'a payback needs a cost and a saving',
      ],
    ],
    right: [1],
  });
  return trace;
}
// ── Monthly Estimated Savings (2026-12-09, e1dfbd12): the monthly table of one option of the Service Proposal, the layout of the reference savings workbook ("Savings" sheet).
// ONE function builds it (svMonthlyEstimatedSavings -> psMonthlyTable); the Energy Savings tab, the Service Proposal pages (Download PDF and Word) and the
// Excel export (EstimateWorkbookExport.exportMonthlySavings) all read its result. svMonthlyGrid makes the rows of text every view prints. ──
const SV_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// svMonthlyEstimatedSavings(projId, est): est = the option estimate (summaryData.option[tier], the _pricingOptionSavingsEstimate result). null with no estimate
// (svMonthlyEstimate(projId, est) returns the table with its .complete and .reason, so the card can say why).
function svMonthlyEstimate(projId, est) {
  return psMonthlyTable(est, (name) => {
    const id = _pricingUtilityBuildingId(projId, name);
    return id ? buildingAnnualMonths(projId, id) : null;
  });
}
function svMonthlyEstimatedSavings(projId, est) {
  const T = svMonthlyEstimate(projId, est);
  return T.complete ? T : null;
}
// svMonthlyHvacLoad(hvac, names): the HVAC load of the named libraries by calendar month: { kwh12, therms12 }. hvac = the HVAC load of each library (the baseline of the Service Proposal,
// _pricingProposalBaseline: { building: { cool, heatEl, heatGas, fan, heatHours, coolHours } }; cooling + electric heating + supply fans in kWh, gas heating in therms; the HVAC Load
// Estimate, _pricingMeasureBuilding .base, the base the overlap rule uses). The yearly load is laid over the months with the weights the monthly savings split already uses for the same end
// uses: the heating hours and the cooling hours of the typical year in the occupied window (msOutdoorAirMonthly) for heating and cooling, the days of the month for the fans
// (fanMonthWeights). Nothing is modeled here: each month = yearly load x weight, so the 12 months add up to the yearly load. Returns null when a library has a load but no hours to
// split it (no weather), when a library has no load figure, or when no library has a load.
function svMonthlyHvacLoad(hvac, names) {
  if (!hvac || !names || !names.length) return null;
  const kwh12 = new Array(12).fill(0);
  const therms12 = new Array(12).fill(0);
  const fanWeights = fanMonthWeights();
  const weights = (hours) => {
    const total = hours ? hours.reduce((x, y) => x + y, 0) : 0;
    return total > 0 ? hours.map((h) => h / total) : null;
  };
  for (const name of names) {
    const h = hvac[name];
    if (!h) return null;
    const heat = weights(h.heatHours);
    const cool = weights(h.coolHours);
    if ((h.heatEl > 0 || h.heatGas > 0) && !heat) return null;
    if (h.cool > 0 && !cool) return null;
    for (let m = 0; m < 12; m++) {
      kwh12[m] += (h.cool > 0 ? h.cool * cool[m] : 0) + (h.heatEl > 0 ? h.heatEl * heat[m] : 0) + h.fan * fanWeights[m];
      therms12[m] += h.heatGas > 0 ? h.heatGas * heat[m] : 0;
    }
  }
  const any = kwh12.some((v) => v > 0) || therms12.some((v) => v > 0);
  return any ? { kwh12: kwh12, therms12: therms12 } : null;
}
// svMonthlyWorkedSlice(line): the kWh part of a measure line that follows the weather and saves most, for the worked month of the pages: { slice, mo (month of most hours), monthHours,
// yearHours, saved (kWh in that month), useWords }, or null when no kWh part of the line has hours (the line splits by the use of the building). Reads the line of psMonthlyTable; computes only
// the display values.
function svMonthlyWorkedSlice(line) {
  let best = null;
  ((line && line.slices) || []).forEach((s) => {
    if (s.fuel !== 'kwh' || !s.hours || !(s.qty > 0)) return;
    if (!best || s.qty > best.qty) best = s;
  });
  if (!best) return null;
  const yearHours = best.hours.reduce((x, y) => x + y, 0);
  if (!(yearHours > 0)) return null;
  const mo = best.hours.indexOf(Math.max.apply(null, best.hours));
  return { slice: best, mo: mo, monthHours: best.hours[mo], yearHours: yearHours, saved: (best.qty * best.hours[mo]) / yearHours, useWords: String(SV_USE_WORDS[best.use] || best.use).toLowerCase() };
}
const _svMoney = (v) => Math.round(v).toLocaleString('en-US');
const _svPct1 = (v) => (v === null || v === undefined ? '' : (v * 100).toFixed(1) + '%');
// svMonthlyGrid(T): { head: [text of the 18 headers], rows: [{ label, cells: [17 texts], kind: 'measure' | 'total' | 'plain' }] }. Whole dollars.
function svMonthlyGrid(T) {
  const head = ['Estimated, dollars per month'].concat(SV_MONTHS, ['Total', 'Q1', 'Q2', 'Q3', 'Q4']);
  const sum12 = (a) => a.reduce((x, y) => x + y, 0);
  const money = (a) => a.map(_svMoney).concat([_svMoney(sum12(a))], psQuarters(a).map(_svMoney));
  const rows = T.measures.map((m) => ({ label: m.label, cells: money(m.usd12), kind: 'measure' }));
  if (Math.abs(sum12(T.overlap)) >= 0.5) rows.push({ label: 'Overlap of measures (each end use counts once)', cells: money(T.overlap), kind: 'measure' });
  rows.push({ label: 'Total Estimated Savings', cells: money(T.total), kind: 'total' });
  rows.push({ label: 'Utility Cost' + (T.year ? ' (' + T.year + ' bills)' : ' (bills)'), cells: money(T.cost), kind: 'plain' });
  rows.push({ label: 'Projected Utility Cost', cells: money(T.projected), kind: 'plain' });
  const qs = psQuarters(T.total);
  const qc = psQuarters(T.cost);
  rows.push({
    label: 'Savings %',
    cells: T.share.map(_svPct1).concat([_svPct1(T.annual.share)], qs.map((v, i) => _svPct1(qc[i] > 0 ? v / qc[i] : null))),
    kind: 'plain',
  });
  return { head: head, rows: rows };
}
// svMonthlyFormulaHtml(T): the formula view of the monthly table: the rule, the inputs with their sources, the use of each building by month, the rates,
// and one worked cell with the real values. Every value is read from T (psMonthlyTable); nothing is computed here but the text.
function svMonthlyFormulaHtml(T) {
  const n0 = (v) => _svNum(Math.round(v));
  let h = `<div style="${CALC_TRACE_HEAD}">How the monthly values are made</div>`;
  h += `<div style="padding:2px 0 6px;color:var(--text2)">Each yearly saving is split over the 12 months part by part (msMonthlyQty). A part of a measure that follows the weather (the economizer, the pump resets, the heating and cooling terms of the other measures) is split by the hours of the typical year in which it works: saving of a month = yearly quantity x (hours of the month / hours of the year). Any other part (fans, lighting, the room CO2 sensors) is split by the use of the building, the method of the reference savings workbook: saving of a month = yearly quantity x (use of the month / use of the year). The month quantity x $ per kWh (or $ per therm) is the dollars of the month. The 12 months add up to the yearly estimate. Utility cost = the bills of the same 12 months. Projected utility cost = utility cost - total estimated savings. Savings % = total estimated savings / utility cost.</div>`;
  h += `<div style="${CALC_TRACE_HEAD}">Measures (each measure alone): yearly saving</div>`;
  h += _calcTable(
    ['Measure', 'Building', 'kWh per Year', 'Therms per Year', 'Estimated Savings per Year', 'Where it comes from'],
    T.lines.map((l) => [_escHtml(l.label), _escHtml(l.building), n0(l.annualKwh), n0(l.annualTherms), _svUsdCents(l.total), 'the Estimated case of the measure formula (Service Proposal Measures list)']),
    [2, 3, 4],
  );
  h += `<div style="${CALC_TRACE_HEAD}">Use of each building by month, and its rates</div>`;
  const useHead = ['Building and use'].concat(SV_MONTHS, ['Year', 'Rate']);
  const useRows = [];
  T.buildings.forEach((b) => {
    const y = (a) => a.reduce((x, z) => x + z, 0);
    useRows.push([_escHtml(b.building) + ': kWh used' + (b.monthsFrom ? ' (' + _escHtml(b.monthsFrom) + ')' : '')].concat(b.useKwh12.map(n0), [n0(y(b.useKwh12)), '$' + b.rate.elec.toFixed(4) + ' per kWh']));
    useRows.push([_escHtml(b.building) + ': therms used' + (b.thermsFrom ? ' (' + _escHtml(b.thermsFrom) + ')' : '')].concat(b.useTherms12.map(n0), [n0(y(b.useTherms12)), '$' + (b.rate.gas || 0).toFixed(4) + ' per therm']));
    useRows.push([_escHtml(b.building) + ': utility cost, $'].concat(b.cost12.map(n0), [n0(y(b.cost12)), '']));
  });
  h += _calcTable(useHead, useRows, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  const demandLines = T.lines.filter((l) => l.demand);
  if (demandLines.length) {
    const demandRows = [];
    const yearOf = (a) => a.reduce((x, z) => x + z, 0);
    demandLines.forEach((l) => {
      const name = _escHtml(l.label + ', ' + l.building);
      demandRows.push([name + ': Actual kW'].concat(l.demand.kw12.map(n0), [n0(yearOf(l.demand.kw12))]));
      demandRows.push([name + ': demand cost, $'].concat(l.demand.charge12.map(n0), [n0(yearOf(l.demand.charge12))]));
      demandRows.push([name + ': saving, $ (demand cost x ' + _svNum(l.demand.share * 100) + '%)'].concat(l.usd12.map(n0), [n0(l.total)]));
    });
    h += `<div style="${CALC_TRACE_HEAD}">Demand savings by month (no kWh or therms): demand cost of the month (Actual kW x demand rate, utility bills) x share saved</div>`;
    h += _calcTable(['Demand saving'].concat(SV_MONTHS, ['Year']), demandRows, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  }
  const l0 = T.lines.find((l) => svMonthlyWorkedSlice(l)) || T.lines.find((l) => l.annualKwh > 0);
  const b0 = l0 ? T.buildings.find((b) => b.building === l0.building) : null;
  if (l0 && b0) {
    const w0 = svMonthlyWorkedSlice(l0);
    if (w0) {
      h += `<div style="${CALC_TRACE_HEAD}">One value worked out: ${_escHtml(l0.label)}, ${_escHtml(l0.building)}, ${SV_MONTHS[w0.mo]} (${_escHtml(w0.useWords)} part)</div>`;
      h += `<div style="padding:2px 0 6px;color:var(--text2)">${n0(w0.slice.qty)} kWh x (${n0(w0.monthHours)} h / ${n0(w0.yearHours)} h) = ${_svNum(w0.saved, 6)} kWh; x $${b0.rate.elec.toFixed(4)} per kWh = <b>${_svUsdCents(w0.saved * b0.rate.elec)}</b>. The hours are the ${_escHtml(w0.slice.what)} in the occupied window of the building. The other parts of the measure are split by their own hours or by the use of the building.</div>`;
    } else {
      const mo = l0.kwh12.indexOf(Math.max.apply(null, l0.kwh12));
      const yearKwh = b0.useKwh12.reduce((x, z) => x + z, 0);
      h += `<div style="${CALC_TRACE_HEAD}">One value worked out: ${_escHtml(l0.label)}, ${_escHtml(l0.building)}, ${SV_MONTHS[mo]} (electricity part)</div>`;
      h += `<div style="padding:2px 0 6px;color:var(--text2)">${n0(l0.annualKwh)} kWh x (${n0(b0.useKwh12[mo])} kWh / ${n0(yearKwh)} kWh) = ${_svNum(l0.kwh12[mo], 6)} kWh; x $${b0.rate.elec.toFixed(4)} per kWh = <b>${_svUsdCents(l0.kwh12[mo] * b0.rate.elec)}</b>. The therms part is split the same way with the therms of the building.</div>`;
    }
  }
  h += `<div style="${CALC_TRACE_HEAD}">Total row and overlap row</div><div style="padding:2px 0 6px;color:var(--text2)">The total of each building uses the kWh and therms of that building after the overlap rule (see How the option total is estimated), split part by part in the same way (each part of a measure by its own hours or by the use of the building; the room CO2 sensors by the heating and cooling hours of the typical year, like the air handler CO2 measure) and priced with the same rates. Overlap row = total estimated savings - the measure rows. The total of the 12 months = ${_svUsdCents(T.annual.total)}; the yearly estimate of the option = ${_svUsdCents(T.annual.estimate)}.</div>`;
  return h;
}
// svMonthlyTableHtml(T, title): the table on screen (site table standard: grid lines, header depth var(--s1), a bold total row).
function svMonthlyTableHtml(T, title, formulaId) {
  const G = svMonthlyGrid(T);
  const th = 'border-right:1px solid var(--border);border-bottom:1px solid var(--border2);background:var(--s1);padding:3px 3px;text-align:right;font-weight:600;white-space:nowrap';
  const td = 'border-right:1px solid var(--border);border-bottom:1px solid var(--border);padding:3px 3px;text-align:right;white-space:nowrap';
  const lab = 'text-align:left;white-space:normal;word-break:break-word;min-width:150px';
  const head = G.head.map((t, i) => `<th style="${th}${i === 0 ? ';' + lab : ''}">${_escHtml(t)}</th>`).join('');
  const body = G.rows
    .map((r) => {
      const st = r.kind === 'total' ? ';background:var(--s1);font-weight:700;border-top:2px solid var(--border2)' : '';
      return `<tr><td style="${td};${lab}${st}">${_escHtml(r.label)}</td>${r.cells.map((c) => `<td style="${td}${st}">${c}</td>`).join('')}</tr>`;
    })
    .join('');
  return `<div style="font-weight:700;margin:4px 0 4px">${_escHtml(title)}</div><div class="ch-tbl-outer" style="border:1px solid var(--border);border-radius:6px;overflow-x:auto"><table class="dtbl sv-monthly-table" style="width:100%;table-layout:auto"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}
// formula view end
// svDownloadMonthlySavings(projId, tier): the Monthly Estimated Savings of one option as an Excel file with live formulas (EstimateWorkbookExport.exportMonthlySavings).
async function svDownloadMonthlySavings(projId, tier) {
  try {
    const sd = _pricingComputeSummaryData(projId, _pricingGetEstimate(projId));
    const optionEstimate = sd.option && sd.option[tier];
    const T = svMonthlyEstimatedSavings(projId, optionEstimate);
    if (!T || !optionEstimate.complete) {
      showToast(('No file: this option has no complete estimate. ' + psMissingText(optionEstimate && optionEstimate.missing)).trim(), 'error'); // never a file with a part of the buildings
      return;
    }
    await chLoadLib('exceljs');
    const proj = projects.find((x) => String(x.id) === String(projId));
    const name = proj ? proj.client || proj.name || 'Project' : 'Project';
    const optionName = tier === 'full-scope' ? 'Full Scope' : 'Recommended';
    const blob = await EstimateWorkbookExport.exportMonthlySavingsBlob(T, { title: 'Monthly Estimated Savings', project: name, option: optionName });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name + ' - Monthly Estimated Savings, ' + optionName + '.xlsx';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 1000);
    showToast('Exported ' + a.download, 'success');
  } catch (e) {
    showToast('Excel export failed: ' + (e && e.message ? e.message : e), 'error');
  }
}
// svToggleFormula(id): shows or hides the formula row under a measure row or an option row.
function svToggleFormula(id) {
  const row = document.getElementById(id);
  const head = document.getElementById(id + '-head');
  if (!row) return;
  const open = row.style.display === 'none';
  row.style.display = open ? '' : 'none';
  if (head) {
    head.setAttribute('aria-expanded', open ? 'true' : 'false');
    const mark = head.querySelector('.sv-fv-mark');
    if (mark) mark.textContent = open ? '\u25BE' : '\u25B8';
  }
}

// The Service Proposal measures of the project (derived measures of getProjMeasures) and the savings of each option (getProjSavings): the same
// numbers as the Cost Estimate tab and the Service Proposal. Estimates, not measured results.
// Source column (2026-12-08): dropped. It held internal keys (proposal:demandCtrl) that name the measure a second time; the Measure column already names it.
function _svProposalMeasuresHtml(projId) {
  const S = getProjSavings(projId);
  const shown = S.derived.measures.filter((m) => m.claimed && m.hasData);
  const optionalSections = S.derived.optionalSections || [];
  if (!shown.length && !optionalSections.length) return '';
  // Dollars use the one display rounding of every estimate (psRound100 / psSavings display), the same as the Cost Estimate tab and the proposal.
  const usd = (v) => '$' + Math.round(v).toLocaleString();
  const num = (v) => Math.round(v).toLocaleString();
  const tierNames = { compliance: 'Compliance', recommended: 'Recommended', 'full-scope': 'Full Scope' };
  const names = { compliance: 'Compliance', recommended: 'Recommended', fullScope: 'Full Scope' };
  optionalSections.forEach((sec) => (names[sec.key] = 'Optional: Zone CO2 Sensors (' + tierNames[sec.tier] + ')'));
  const th = 'border-right:1px solid var(--border);border-bottom:1px solid var(--border2);background:var(--s1)';
  const td = 'border-right:1px solid var(--border);border-bottom:1px solid var(--border);white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
  const right = 'text-align:right;';
  const wrap = 'white-space:normal;word-break:break-word'; // label columns wrap (ui-standards: text never overflows its cell)
  const fvCell = (cols, html) => `<td colspan="${cols}" style="border-bottom:1px solid var(--border);background:var(--s3);padding:4px 14px 6px;white-space:normal;font-size:12px">${html}</td>`;
  const caseK = typeof PRICING_ZONE_CO2_ESTIMATE !== 'undefined' ? PRICING_ZONE_CO2_ESTIMATE : null;
  const head = (id, cls) => `id="${id}-head" class="${cls}" tabindex="0" role="button" aria-expanded="false" title="Click to show how this is estimated" onclick="svToggleFormula('${id}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();svToggleFormula('${id}')}" style="cursor:pointer"`;
  const optRows = PS_OPTIONS.concat(optionalSections.map((sec) => sec.key))
    .map((o, i) => {
      const r = S.options[o];
      const t = r.total;
      const cost = t.price > 0 ? usd(t.price) : '—';
      const id = `sv-fv-opt-${projId}-${i}`;
      return `<tr ${head(id, 'sv-fv-head')}><td style="${td};${wrap}"><span class="sv-fv-mark" style="display:inline-block;width:14px;color:var(--text2)">\u25B8</span>${names[o]}</td>
          <td style="${td};${right}">${r.complete ? num(t.kwh.likely) : '—'}</td><td style="${td};${right}">${r.complete ? num(t.therms.likely) : '—'}</td>
          <td style="${td};${right};font-weight:700">${r.complete ? usd(r.display.likely) : '—'}</td>
          <td style="${td};${right}">${cost}</td>
          <td style="${td};${right}">${r.complete && r.display.years ? r.display.years + (r.display.years === 1 ? ' year' : ' years') : '—'}</td></tr>
          <tr id="${id}" style="display:none">${fvCell(6, calcTraceHtml(svOptionTrace(r, names[o])))}</tr>`;
    })
    .join('');
  // Why an option has no estimate: one line for the options with the same missing buildings.
  const missingOf = {};
  Object.keys(S.options).forEach((o) => {
    const text = S.options[o].complete ? '' : psMissingText(S.options[o].missing);
    if (text) (missingOf[text] = missingOf[text] || []).push(names[o]);
  });
  const missingHtml = Object.keys(missingOf)
    .map((text) => `<div style="margin-bottom:8px;font-size:12px;line-height:1.4;color:var(--text2)"><b style="color:var(--amber)">No estimate yet: ${_escHtml(missingOf[text].join(', '))}.</b> ${_escHtml(text)}</div>`)
    .join('');
  const flag = (m, o) => (m.options[o] ? '✓' : '');
  const measureRows = shown
    .map(
      (m, i) => {
        const measureLabel = (m.label || m.key) + (m.optionalTier ? ', ' + tierNames[m.optionalTier] + ' section' : '');
        const id = `sv-fv-msr-${projId}-${i}`;
        return `<tr ${head(id, 'sv-fv-head')}><td style="${td};${wrap}" title="${_escHtml(measureLabel)}"><span class="sv-fv-mark" style="display:inline-block;width:14px;color:var(--text2)">\u25B8</span>${_escHtml(measureLabel)}</td>
          <td style="${td};${wrap}">${_escHtml(m.building || '')}</td>
          <td style="${td};text-align:center">${flag(m, 'compliance')}</td><td style="${td};text-align:center">${flag(m, 'recommended')}</td>
          <td style="${td};text-align:center">${flag(m, 'fullScope')}</td><td style="${td};text-align:center">${flag(m, 'optional')}</td>
          <td style="${td};${right}">${num(m.kwh.likely)}</td><td style="${td};${right}">${num(m.therms.likely)}</td>
          <td style="${td};${right}">${usd(psRound100(m.usd.likely))}</td></tr>
          <tr id="${id}" style="display:none">${fvCell(9, calcTraceHtml(svMeasureTrace(m, caseK, projId)))}</tr>`;
      },
    )
    .join('');
  // Monthly Estimated Savings of Recommended and Full Scope (2026-12-09): the same table the Service Proposal prints, with its formulas and the Excel file.
  // The summary is the one getProjSavings already made (S.derived.summaryData of _pricingDerivedMeasures): computing it again took as long as the first time.
  const sdMonthly = S.derived.summaryData || null;
  const monthlyHtml = [['recommended', 'Recommended'], ['full-scope', 'Full Scope']]
    .map(([tier, name], i) => {
      const optionEstimate = sdMonthly && sdMonthly.option ? sdMonthly.option[tier] : null;
      if (!optionEstimate || !optionEstimate.claims) return '';
      const T = svMonthlyEstimate(projId, optionEstimate);
      const partOf = optionEstimate.complete ? '' : ` (${T.buildings.length} of ${T.buildings.length + optionEstimate.missing.length} buildings)`;
      if (!T.complete) return T.reason ? `<div style="margin-bottom:12px;font-size:12px;color:var(--text2)"><b>Monthly Estimated Savings: ${name}.</b> No table: ${_escHtml(T.reason)}.</div>` : '';
      const id = `sv-fv-mon-${projId}-${i}`;
      return `<div style="margin-bottom:12px">${svMonthlyTableHtml(T, 'Monthly Estimated Savings: ' + name + partOf, id)}
          <div style="margin-top:4px"><span ${head(id, 'sv-fv-head')}><span class="sv-fv-mark" style="display:inline-block;width:14px;color:var(--text2)">▸</span>How the monthly values are made</span>
          ${optionEstimate.complete ? `<button class="btn btn-sm" style="margin-left:14px" onclick="svDownloadMonthlySavings('${projId}','${tier}')">Download Monthly Estimated Savings (Excel)</button>` : ''}</div>
          <div id="${id}" style="display:none;background:var(--s3);padding:4px 14px 6px;font-size:12px;border:1px solid var(--border);border-radius:6px;margin-top:4px">${svMonthlyFormulaHtml(T)}</div></div>`;
    })
    .join('');
  const full = S.options.fullScope.total;
  const fullDone = S.options.fullScope.complete; // the same completeness check the option table uses: an incomplete scope prints a dash, never 0
  // A header may take two lines in a narrow window, and the frame scrolls: no column is cut off.
  const hdr = (t, a) => `<th style="${th};white-space:normal;${a || ''}">${t}</th>`;
  // The header style writes capitals; the letters of a unit keep their case (kWh, not KWH).
  const savingsHeaders = `${hdr('<span style="text-transform:none">kWh</span> per Year', right)}${hdr('Therms per Year', right)}${hdr('Estimated Savings per Year', right)}`;
  const ft = `${td};background:var(--s1);font-weight:700;border-top:2px solid var(--border2)`;
  return `<div class="card" style="flex-shrink:0" id="sv-proposal-measures-${projId}">
          <div class="card-hdr"><span class="card-title">📋 Service Proposal Measures</span></div>
          <div style="padding:6px 14px 8px;font-size:12px;color:var(--text2);line-height:1.4">Estimated savings of the Service Proposal measures, from each building's newest 12 months of utility bills and its equipment (estimates, not measured results). The option totals take each end use once (a saving never exceeds what the building uses), so the measures do not add up to a total. Hand-entered measures above are a separate figure. Click a row to see its formulas, inputs and sources.</div>
          <div style="padding:0 14px 12px">
            <div class="ch-tbl-outer" style="border:1px solid var(--border);border-radius:6px;overflow-x:auto;margin-bottom:12px">
              <table class="dtbl" id="sv-proposal-options-${projId}"><thead><tr>${hdr('Option')}${savingsHeaders}${hdr('Cost', right)}${hdr('Payback', right)}</tr></thead>
              <tbody>${optRows}</tbody></table>
            </div>
            ${missingHtml}
            ${monthlyHtml}
            <div class="ch-tbl-outer" style="border:1px solid var(--border);border-radius:6px;overflow-x:auto">
              <table class="dtbl" id="sv-proposal-list-${projId}"><thead><tr>${hdr('Measure')}${hdr('Building')}${hdr('Compliance', 'text-align:center')}${hdr('Recommended', 'text-align:center')}${hdr('Full Scope', 'text-align:center')}${hdr('Optional', 'text-align:center')}${savingsHeaders}</tr></thead>
              <tbody>${measureRows}</tbody>
              <tfoot><tr><td colspan="6" style="${ft}">Total, Full Scope (each end use once)</td>
                <td style="${ft};${right}">${fullDone ? num(full.kwh.likely) : '—'}</td><td style="${ft};${right}">${fullDone ? num(full.therms.likely) : '—'}</td>
                <td style="${ft};${right}">${fullDone ? usd(psRound100(full.usd.likely)) : '—'}</td></tr></tfoot></table>
            </div>
          </div>
        </div>`;
}

// ── Savings page action handlers ──
function _svAddMeasureFrom(pid) {
  addSavingsMeasure(pid);
  // Re-render whichever view is active
  if (document.getElementById('ptab-savings')?.offsetParent !== null) initSavingsTab(pid);
  else {
    renderSvProjNav();
    renderSvDetail();
  }
}

function _svRecalcFrom(pid) {
  calcProjSavingsMatrix(pid);
  if (document.getElementById('ptab-savings')?.offsetParent !== null) initSavingsTab(pid);
  else renderSvDetail();
}

function svRemoveMeasure(projId, msrId) {
  const pid = projId || svSelProjId;
  if (!pid) return;
  removeSavingsMeasure(pid, msrId);
  if (document.getElementById('ptab-savings')?.offsetParent !== null) {
    initSavingsTab(pid);
  } else {
    renderSvProjNav();
    renderSvDetail();
  }
}

// The measure table edit handlers act on the project open in the project Energy Savings tab (window._activeProjId), the same
// way svRemoveMeasure and svResetMsrRates do. svSelProjId is set only by the old sidebar list, which no page shows any more.
function svUpdateMsrVal(msrId, type, moIdx, val) {
  const pid = svSelProjId || window._activeProjId;
  if (pid) updateMsrVal(pid, msrId, type, moIdx, val);
}
function svUpdateMsrField(msrId, field, val) {
  const pid = svSelProjId || window._activeProjId;
  if (!pid) return;
  updateMsrField(pid, msrId, field, val);
  renderSvProjNav();
}
function svUpdateMsrSel(msrId, checked) {
  const pid = svSelProjId || window._activeProjId;
  if (!pid) return;
  updateMsrSel(pid, msrId, checked);
  renderSvDetail();
}
function svAutoSave() {
  if (svSelProjId || window._activeProjId) sset('en_projects', projects);
}

function svToggleDetail(msrId) {
  const row = document.getElementById('sv-detail-' + msrId);
  const tog = document.getElementById('sv-dtog-' + msrId);
  if (!row) return;
  const open = row.style.display !== 'none';
  row.style.display = open ? 'none' : 'table-row';
  if (tog) tog.classList.toggle('open', !open);
}

// A rate typed into a measure's rate cell. `el` is the input: when the rate fails the check and the user
// says no in the confirm popup, nothing is saved and the input shows the saved value again.
async function svUpdateMsrRate(msrId, field, val, el) {
  const pid = svSelProjId || window._activeProjId;
  if (!pid) return;
  const sd = getProjSavingsData(pid);
  const m = sd.measures.find((x) => x.id === msrId);
  if (!m) return;
  if (projHasContract(pid)) {
    if (el) el.value = (m.rates && m.rates[field]) || ''; // rates-ok: shows the saved contract value
    return; // contract rates are fixed by the agreement
  }
  if (!(await rateGuardAccept(field, val, pid, m.bldgId))) {
    if (el) el.value = (m.rates && m.rates[field]) || ''; // rates-ok: shows the typed field value
    return;
  }
  writeRateField(m, 'rates', field, val, pid);
  sset('en_projects', projects);
}

function svResetMsrRates(msrId) {
  const pid = svSelProjId || window._activeProjId;
  if (!pid) return;
  const sd = getProjSavingsData(pid);
  const m = sd.measures.find((x) => x.id === msrId);
  if (!m) return;
  if (projHasContract(pid)) return; // contract rates are fixed by the agreement
  if (!writeRateSet(m, 'rates', computeSeasonalBldgRates(pid, m.bldgId), pid, m.bldgId, 'reset rates')) return;
  sset('en_projects', projects);
  if (document.getElementById('ptab-savings')?.offsetParent !== null) initSavingsTab(pid);
  else renderSvDetail();
  showToast('Rates reset to building defaults ✓');
}

// ── Contracts per project ──
let _projContractTemplate = {};
function loadDefaultTemplatForProj(projId) {
  const p = projects.find((x) => x.id === projId);
  _projContractTemplate[projId] = DEFAULT_CONTRACT;
  const el = document.getElementById('tmplStatus-' + projId);
  if (el)
    el.innerHTML =
      '<div style="font-size:13px;color:var(--em)">✓ Using generic controls/energy services template</div>';
  renderContractVarsForProj(projId, CONTRACT_VARS, p);
}
function renderContractVarsForProj(projId, vars, p) {
  const card = document.getElementById('contractVarsCard-' + projId);
  const el = document.getElementById('contractVars-' + projId);
  if (!el || !card) return;
  card.style.display = 'block';
  // Pre-fill known values from project
  const prefill = {
    COMPANY_NAME: 'Control Service Company',
    CLIENT_NAME: p?.client || '',
    PROJECT_NAME: p?.name || '',
    PROJECT_ADDRESS: p?.addr || '',
    PM_NAME: p?.pm || '',
    CONTRACT_VALUE: p?.contract ? Number(p.contract).toLocaleString() : '', // the template prints the dollar sign
  };
  el.innerHTML = vars
    .map(
      (v) => `
          <div class="cv-row">
            <div class="cv-key">[${v}]</div>
            <input class="cv-inp" id="cv-proj-${projId}-${v}" placeholder="Enter ${v.replace(/_/g, ' ').toLowerCase()}..." value="${_escHtml(prefill[v] || '')}">
          </div>`,
    )
    .join('');
}
// Fills the contract template with the values of the Contract Variables card. A variable with no value keeps its [NAME] in the text, and the message names it.
function generateProjContract(projId) {
  const out = document.getElementById('contractOut-' + projId);
  if (!out) return;
  const empty = [];
  out.textContent = (_projContractTemplate[projId] || DEFAULT_CONTRACT).replace(/\[([A-Z_]+)\]/g, (placeholder, name) => {
    const input = document.getElementById('cv-proj-' + projId + '-' + name);
    let value = input ? input.value.trim() : '';
    if (name === 'CONTRACT_VALUE') value = value.replace(/^\$\s*/, '');
    if (value) return value;
    empty.push(name.replace(/_/g, ' ').toLowerCase());
    return placeholder;
  });
  showToast(empty.length ? 'Contract made. Still empty: ' + empty.join(', ') : 'Contract generated ✓', empty.length ? 'info' : undefined);
}

function autoSaveNotes(id, valOverride) {
  const p = projects.find((p) => p.id === id);
  if (p) {
    // valOverride is passed from the merged-dashboard textarea (fix 35571527).
    // Fall back to the standalone notes tab textarea if present.
    if (valOverride !== undefined) {
      p.notes = valOverride;
    } else {
      const el = document.getElementById('proj-notes-ta');
      if (el) p.notes = el.value;
    }
    // Sync both textareas so they stay in agreement
    const ta1 = document.getElementById('proj-notes-ta');
    const ta2 = document.getElementById('proj-notes-ta-dash-' + id);
    if (ta1) ta1.value = p.notes;
    if (ta2) ta2.value = p.notes;
    // One write after the typing pauses (and one when the box loses focus), not one per key.
    clearTimeout(window._notesSaveTimer);
    window._notesSaveTimer = setTimeout(flushNotesSave, 800);
  }
}
function flushNotesSave() {
  if (!window._notesSaveTimer) return;
  clearTimeout(window._notesSaveTimer);
  window._notesSaveTimer = null;
  sset('en_projects', projects);
}
async function deleteProj(id) {
  if (window.CH_AUTH && !CH_AUTH.requireOwner('Delete a project')) return; // UR-D1: owners only
  if (!(await confirmAsync('Delete this project?'))) return;
  // Before removing the project, unassign any saved bills that reference it.
  // This prevents orphaned source records (projId set to a non-existent project)
  // that become invisible to all UI filters and unreachable by any delete path.
  const _projBills = sget('en_pdf_bills', []) || [];
  let _billsChanged = false;
  _projBills.forEach((b) => {
    if (b.projId === id) {
      b.projId = null;
      _billsChanged = true;
    }
  });
  if (_billsChanged) sset('en_pdf_bills', _projBills);
  projects = projects.filter((p) => p.id !== id);
  sset('en_projects', projects);
  renderProjTable();
  renderSidebarFolders();
  showList();
  updateHomeStats();
  showToast('Project deleted');
}

/* ── PROJECTS: MODAL ── */
// Customer/Multi-Project picker (2026-09-24). BLOCKER D fix: the Customer dropdown
// resolves/creates the customer IMMEDIATELY on interaction, not deferred to Save — a
// brand-new project has no id until saveProject() runs, but getCustomerBuildings()
// only ever needs customerId, never a project id.
let _mpSelectedCustomerId = null;
let _mpPendingCustomerName = ''; // typed "+ New customer" name, not yet saved
let _mpBuildingsChecklistState = { buildingIds: [], meterExcludeIds: [] };

function refreshCustomerDropdown(selectedId) {
  const sel = document.getElementById('mp-customer');
  if (!sel) return;
  const customers = sget('en_customers', []) || [];
  sel.innerHTML =
    '<option value="">— Select or create a customer —</option>' +
    customers
      .map(
        (c) =>
          '<option value="' +
          c.id +
          '"' +
          (c.id === selectedId ? ' selected' : '') +
          '>' +
          _escHtml(c.name) +
          '</option>',
      )
      .join('') +
    '<option value="__new__">+ New customer…</option>';
}
function onCustomerDropdownChange() {
  const sel = document.getElementById('mp-customer');
  const newInput = document.getElementById('mp-customer-new');
  if (!sel) return;
  if (sel.value === '__new__') {
    if (newInput) {
      newInput.style.display = '';
      newInput.value = '';
      newInput.focus();
    }
    _mpSelectedCustomerId = null;
    _mpPendingCustomerName = '';
    _mpBuildingsChecklistState = { buildingIds: [], meterExcludeIds: [] };
    renderMpBuildingsChecklist();
    return;
  }
  if (newInput) newInput.style.display = 'none';
  _mpPendingCustomerName = '';
  _mpSelectedCustomerId = sel.value || null;
  _mpBuildingsChecklistState = { buildingIds: [], meterExcludeIds: [] };
  renderMpBuildingsChecklist();
}

function onNewCustomerNameInput() {
  // The typed name is held in dialog state only. The en_customers row is created in
  // saveProject (Save/Create), never per keystroke, so Cancel leaves nothing behind.
  const newInput = document.getElementById('mp-customer-new');
  _mpPendingCustomerName = (newInput?.value || '').trim();
  _mpSelectedCustomerId = null;
  renderMpBuildingsChecklist();
}

function renderMpBuildingsChecklist() {
  const section = document.getElementById('mp-buildings-section');
  const box = document.getElementById('mp-buildings-checklist');
  if (!box || !section) return;
  if (!_mpSelectedCustomerId) {
    section.style.display = 'none';
    box.innerHTML = '';
    return;
  }
  section.style.display = '';
  // The picker always shows the customer's FULL building list, unfiltered by any one
  // project's scope (BLOCKER A fix point 3 / BLOCKER D fix) — works even for a brand-new
  // customer (correctly empty) since it never needs a project id.
  const bldgs = (typeof getCustomerBuildings === 'function' ? getCustomerBuildings(_mpSelectedCustomerId) : []) || [];
  if (!bldgs.length) {
    box.innerHTML = '<div style="color:var(--text3);padding:4px 0">No buildings yet for this customer.</div>';
    return;
  }
  const checkedBldgs = new Set(_mpBuildingsChecklistState.buildingIds || []);
  const excludedMeters = new Set(_mpBuildingsChecklistState.meterExcludeIds || []);
  box.innerHTML = bldgs
    .map((b) => {
      const bChecked = checkedBldgs.has(b.id);
      const meters = b.meters || [];
      const meterRows = meters
        .map((m) => {
          const mExcluded = excludedMeters.has(m.id);
          return (
            '<label style="display:flex;align-items:center;gap:6px;padding:2px 0 2px 20px;font-size:11px;color:var(--text2)">' +
            '<input type="checkbox" class="mp-bldg-meter-cb" data-bldg="' +
            b.id +
            '" data-meter="' +
            m.id +
            '"' +
            (mExcluded ? '' : ' checked') +
            ' onchange="_mpChecklistChanged()">' +
            _escHtml((m.commodity || 'Meter') + (m.account ? ' · ' + m.account : '')) +
            ' <span style="color:var(--text3)">(baseline included when checked)</span></label>'
          );
        })
        .join('');
      return (
        '<div style="margin-bottom:4px">' +
        '<label style="display:flex;align-items:center;gap:6px;font-weight:600">' +
        '<input type="checkbox" class="mp-bldg-cb" data-bldg="' +
        b.id +
        '"' +
        (bChecked ? ' checked' : '') +
        ' onchange="_mpChecklistChanged()">' +
        _escHtml(b.name || 'Building') +
        '</label>' +
        (bChecked ? meterRows : '') +
        '</div>'
      );
    })
    .join('');
}

// Reads the checklist DOM back into _mpBuildingsChecklistState on every change, and
// re-renders so a newly-checked building reveals its meter sub-checkboxes.
function _mpChecklistChanged() {
  const box = document.getElementById('mp-buildings-checklist');
  if (!box) return;
  const buildingIds = Array.from(box.querySelectorAll('.mp-bldg-cb:checked')).map((cb) => cb.getAttribute('data-bldg'));
  // meterExcludeIds = every meter checkbox that is UNCHECKED — the successor to the
  // retired per-meter include flag; unchecked means excluded from this project's baseline.
  const meterExcludeIds = Array.from(box.querySelectorAll('.mp-bldg-meter-cb:not(:checked)')).map((cb) =>
    cb.getAttribute('data-meter'),
  );
  _mpBuildingsChecklistState = { buildingIds, meterExcludeIds };
  renderMpBuildingsChecklist();
}

// Fill From Another Project (2026-09-25): lets the user copy values from an existing
// project into the New/Edit Project modal before Save. Every fill is optional -- a
// checkbox per field, checked by default, unchecked by the user to skip that one field.
// Nothing here writes to `projects`/storage; it only sets the modal's own form inputs
// (the same inputs saveProject() reads), so Save Project remains the one and only write.
// Covers every visible modal field except Project Name (per request). Excludes the
// hidden legacy inputs (sqft/coolType/coolEff/coolEffUnit/heatType/heatEff/heatEffUnit/
// contact/phone/email) -- those moved to the Building level and are not shown in this
// modal at all, so there is nothing on screen for the user to consent to filling.
const MP_AUTOFILL_FIELDS = [
  { key: 'customer', label: 'Customer', kind: 'customer' },
  { key: 'buildings', label: 'Buildings and Meters', kind: 'buildings' },
  { key: 'addr', label: 'Project Address', elId: 'mp-addr', kind: 'text' },
  { key: 'zip', label: 'Default Weather ZIP', elId: 'mp-zip', kind: 'text' },
  { key: 'type', label: 'Project Type', elId: 'mp-type', kind: 'select' },
  { key: 'status', label: 'Status', elId: 'mp-status', kind: 'select' },
  { key: 'phase', label: 'Phase', elId: 'mp-phase', kind: 'select' },
  { key: 'pm', label: 'Project Manager', elId: 'mp-pm', kind: 'text' },
  { key: 'tech', label: 'Field Technician', elId: 'mp-tech', kind: 'text' },
  { key: 'sa', label: 'Service Agreement Number', elId: 'mp-sa', kind: 'text' },
  { key: 'contract', label: 'Contract Value $', elId: 'mp-contract', kind: 'number', zeroIsEmpty: true },
  {
    key: 'savings',
    label: 'Estimated Savings Per Year $',
    elId: 'mp-savings',
    kind: 'number',
    zeroIsEmpty: true,
  },
  {
    key: 'baselineComparison',
    label: 'Baseline Comparison',
    elId: 'mp-baselineComparison',
    kind: 'select',
    afterApply: 'updateBaselineDesc',
  },
  { key: 'escalation', label: 'Utility Escalation Percent Per Year', elId: 'mp-escalation', kind: 'number' },
  {
    key: 'cscCompensation',
    label: 'CSC Compensation Percent',
    elId: 'mp-cscCompensation',
    kind: 'number',
    zeroIsEmpty: true,
  },
  { key: 'start', label: 'Start Date', elId: 'mp-start', kind: 'text' },
  { key: 'end', label: 'Target End Date', elId: 'mp-end', kind: 'text' },
  { key: 'progress', label: 'Progress Percent', elId: 'mp-progress', kind: 'number', zeroIsEmpty: true },
  { key: 'priority', label: 'Priority', elId: 'mp-priority', kind: 'select' },
  { key: 'notes', label: 'Project Description', elId: 'mp-notes-editor', kind: 'notes' },
  { key: 'tags', label: 'Tags', elId: 'mp-tags', kind: 'text' },
];

// The CSC share applies to shared savings only. Other contract types turn the field off.
function mpContractTypeChanged() {
  const sel = document.getElementById('mp-contractType');
  const pct = document.getElementById('mp-cscCompensation');
  if (!sel || !pct) return;
  pct.disabled = sel.value !== 'sharedSavings';
}

function _mpAutofillIsEmpty(field, val) {
  if (val === undefined || val === null) return true;
  if (typeof val === 'string') return val.trim() === '';
  if (typeof val === 'number') {
    if (Number.isNaN(val)) return true;
    return field.zeroIsEmpty ? val === 0 : false;
  }
  return false;
}

function _mpAutofillBuildingsInfo(srcProj) {
  if (!srcProj || typeof getUDBldgs !== 'function') return { count: 0, meterCount: 0 };
  const bldgs = getUDBldgs(srcProj.id) || [];
  let meterCount = 0;
  bldgs.forEach((b) => (meterCount += (b.meters || []).length));
  return { count: bldgs.length, meterCount: meterCount };
}

function _mpAutofillPreview(field, val) {
  if (field.key === 'buildings') {
    return (
      val.count +
      ' building' +
      (val.count === 1 ? '' : 's') +
      ', ' +
      val.meterCount +
      ' meter' +
      (val.meterCount === 1 ? '' : 's')
    );
  }
  if (field.key === 'notes') {
    const tmp = document.createElement('div');
    tmp.innerHTML = val;
    const text = (tmp.textContent || '').trim();
    return text.length > 140 ? text.slice(0, 140) + '…' : text;
  }
  if (field.kind === 'select') {
    const selEl = document.getElementById(field.elId);
    if (selEl) {
      const match = Array.from(selEl.options).find((o) => o.value === String(val));
      if (match) return match.textContent;
    }
    return String(val);
  }
  if (field.key === 'contract' || field.key === 'savings') return '$' + Number(val).toLocaleString();
  if (field.key === 'cscCompensation' || field.key === 'escalation' || field.key === 'progress') return val + '%';
  return String(val);
}

// Populates the "Fill From Another Project" dropdown with every OTHER project (never the
// project currently open in this modal), and resets any previously-shown field list.
function _mpAutofillPopulateSourceDropdown(excludeId) {
  const sel = document.getElementById('mp-autofill-source');
  if (!sel) return;
  const list = (projects || [])
    .filter((p) => String(p.id) !== String(excludeId || ''))
    .slice()
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  sel.innerHTML =
    '<option value="">— Select a project to fill from —</option>' +
    list.map((p) => '<option value="' + p.id + '">' + _escHtml(p.name) + '</option>').join('');
  sel.value = '';
  const wrap = document.getElementById('mp-autofill-list');
  const box = document.getElementById('mp-autofill-fields');
  if (wrap) wrap.style.display = 'none';
  if (box) box.innerHTML = '';
}

// Builds the field checklist for the chosen source project -- one row per field that has
// a non-empty value there (every field checked by default), skipping Buildings and Meters
// (with a one-line reason shown instead) unless the source project's customer matches the
// customer already picked in THIS modal.
function _mpAutofillSourceChanged() {
  const sel = document.getElementById('mp-autofill-source');
  const wrap = document.getElementById('mp-autofill-list');
  const box = document.getElementById('mp-autofill-fields');
  if (!sel || !wrap || !box) return;
  const srcId = sel.value;
  if (!srcId) {
    wrap.style.display = 'none';
    box.innerHTML = '';
    return;
  }
  const srcProj = (projects || []).find((p) => String(p.id) === String(srcId));
  if (!srcProj) {
    wrap.style.display = 'none';
    box.innerHTML = '';
    return;
  }
  const rows = [];
  let buildingsNote = '';
  MP_AUTOFILL_FIELDS.forEach((f) => {
    if (f.key === 'buildings') {
      const info = _mpAutofillBuildingsInfo(srcProj);
      if (info.count === 0) return; // source project has nothing to offer here
      const sameCustomer = !!_mpSelectedCustomerId && srcProj.customerId === _mpSelectedCustomerId;
      if (!sameCustomer) {
        buildingsNote = _mpSelectedCustomerId
          ? 'Buildings and Meters not offered. This project belongs to a different customer.'
          : 'Buildings and Meters not offered. Pick a customer for this project first.';
        return;
      }
      rows.push({ field: f, preview: _mpAutofillPreview(f, info) });
      return;
    }
    const val = f.key === 'customer' ? srcProj.client || '' : srcProj[f.key];
    if (_mpAutofillIsEmpty(f, val)) return;
    rows.push({ field: f, preview: _mpAutofillPreview(f, val) });
  });
  if (!rows.length) {
    box.innerHTML =
      '<div style="color:var(--text3);padding:4px 0">' +
      _escHtml(buildingsNote || 'This project has no values to fill.') +
      '</div>';
    wrap.style.display = '';
    return;
  }
  box.innerHTML =
    (buildingsNote
      ? '<div style="color:var(--text3);padding:2px 0 8px;font-size:11px">' + _escHtml(buildingsNote) + '</div>'
      : '') +
    rows
      .map(
        (r) =>
          '<label style="display:flex;align-items:flex-start;gap:8px;padding:5px 0;border-bottom:1px solid var(--border)">' +
          '<input type="checkbox" class="mp-autofill-cb" data-key="' +
          r.field.key +
          '" checked style="margin-top:2px">' +
          '<span style="flex:1"><span style="font-weight:600">' +
          _escHtml(r.field.label) +
          '</span><span style="display:block;color:var(--text3)">' +
          _escHtml(r.preview) +
          '</span></span></label>',
      )
      .join('');
  wrap.style.display = '';
}

// Copies only the CHECKED fields from the chosen source project into this modal's own
// form inputs. Nothing is written to storage here -- Save Project (saveProject()) is
// still the only place that persists anything, and it reads these same input elements.
// A field the user already typed a value into is overwritten only because its checkbox
// is checked -- the checkbox IS the user's consent to overwrite.
function _mpApplyAutofill() {
  const sel = document.getElementById('mp-autofill-source');
  const box = document.getElementById('mp-autofill-fields');
  if (!sel || !box) return;
  const srcProj = (projects || []).find((p) => String(p.id) === String(sel.value));
  if (!srcProj) return;
  const checked = new Set(
    Array.from(box.querySelectorAll('.mp-autofill-cb:checked')).map((cb) => cb.getAttribute('data-key')),
  );
  if (!checked.size) {
    showToast('No fields selected to fill');
    return;
  }
  let filled = 0;
  if (checked.has('customer')) {
    _mpSelectedCustomerId = srcProj.customerId || null;
    _mpBuildingsChecklistState = { buildingIds: [], meterExcludeIds: [] };
    refreshCustomerDropdown(_mpSelectedCustomerId);
    const newInput = document.getElementById('mp-customer-new');
    if (newInput) {
      newInput.style.display = 'none';
      newInput.value = '';
    }
    filled++;
  }
  if (checked.has('buildings')) {
    _mpBuildingsChecklistState = {
      buildingIds: ((srcProj.scope && srcProj.scope.buildingIds) || []).slice(),
      meterExcludeIds: ((srcProj.scope && srcProj.scope.meterExcludeIds) || []).slice(),
    };
  }
  renderMpBuildingsChecklist();
  MP_AUTOFILL_FIELDS.forEach((f) => {
    if (f.key === 'customer' || f.key === 'buildings' || !checked.has(f.key)) return;
    if (f.key === 'notes') {
      const val = srcProj.notes || '';
      if (typeof initQuillEditor === 'function' && window._mpNotesQuill) {
        window._mpNotesQuill.setContents([]);
        if (val) window._mpNotesQuill.clipboard.dangerouslyPasteHTML(val);
      } else {
        const el = document.getElementById(f.elId);
        if (el) el.textContent = val;
      }
      filled++;
      return;
    }
    const el = document.getElementById(f.elId);
    if (!el) return;
    el.value = srcProj[f.key] == null ? '' : srcProj[f.key];
    if (f.afterApply === 'updateBaselineDesc' && typeof updateBaselineDesc === 'function') updateBaselineDesc();
    filled++;
  });
  showToast(filled + ' field' + (filled === 1 ? '' : 's') + ' filled -- review and click Save Project');
}

// Edit Project: what the form showed on open. Save writes only the fields the user changed (backlog 191c5db9,
// same rule as the v415 Edit Billing Period save). null for a new project: it saves every field as before.
let _mpInitial = null;
const _MP_FIELD_KEYS = [
  'name', 'addr', 'zip', 'type', 'sqft', 'coolType', 'coolEff', 'coolEffUnit', 'heatType', 'heatEff', 'heatEffUnit',
  'status', 'phase', 'pm', 'tech', 'sa', 'contract', 'savings', 'baselineComparison', 'escalation', 'contractType',
  'cscCompensation', 'start', 'end', 'progress', 'priority', 'tags',
];
const _MP_NUMERIC_KEYS = ['sqft', 'coolEff', 'heatEff', 'contract', 'savings', 'escalation', 'cscCompensation', 'progress'];
function _mpNotesNow() {
  return typeof getQuillHTML === 'function' && window._mpNotesQuill
    ? getQuillHTML(window._mpNotesQuill)
    : document.getElementById('mp-notes-editor')
      ? document.getElementById('mp-notes-editor').textContent
      : '';
}
function _mpRecordInitial(editId) {
  const ids = {};
  _MP_FIELD_KEYS.forEach((k) => {
    const e = document.getElementById('mp-' + k);
    if (e) ids[k] = e.value;
  });
  _mpInitial = {
    editId,
    ids,
    customerId: _mpSelectedCustomerId,
    scope: JSON.stringify(_mpBuildingsChecklistState),
    contacts: JSON.stringify(_modalContacts),
    notes: _mpNotesNow(),
  };
}
// True when the user changed this input since the modal opened. A number is compared as a number;
// text is compared trimmed at the ends only.
function _mpInputChanged(key) {
  const e = document.getElementById('mp-' + key);
  if (!e || !_mpInitial) return false;
  const a = String(_mpInitial.ids[key] == null ? '' : _mpInitial.ids[key]).trim();
  const b = String(e.value == null ? '' : e.value).trim();
  if (_MP_NUMERIC_KEYS.indexOf(key) >= 0) {
    const na = parseFloat(a);
    const nb = parseFloat(b);
    if (isNaN(na) && isNaN(nb)) return false;
    return isNaN(na) || isNaN(nb) || na !== nb;
  }
  return a !== b;
}
// The subset of the rebuilt project fields the user changed. Only fields in this subset are written.
function _mpChangedFields(fields, custId) {
  const customerChanged = custId !== _mpInitial.customerId;
  const scopeChanged = JSON.stringify(_mpBuildingsChecklistState) !== _mpInitial.scope;
  const contactsChanged = JSON.stringify(_modalContacts) !== _mpInitial.contacts;
  const notesChanged = _mpNotesNow() !== _mpInitial.notes;
  const out = {};
  Object.keys(fields).forEach((k) => {
    let changed;
    if (k === 'customerId' || k === 'client') changed = customerChanged;
    else if (k === 'scope') changed = scopeChanged;
    else if (k === 'contacts' || k === 'contact' || k === 'phone' || k === 'email') changed = contactsChanged;
    else if (k === 'notes') changed = notesChanged;
    else changed = _mpInputChanged(k);
    if (changed) out[k] = fields[k];
  });
  return out;
}

// UR-D1: the contract fields of an existing project are changed by an owner only (a new project: each user types them).
const MP_CONTRACT_FIELDS = ['contract', 'contractType', 'escalation', 'cscCompensation', 'start', 'end'];
function _mpApplyContractOwnerLock(editing) {
  MP_CONTRACT_FIELDS.forEach((k) => {
    const el = document.getElementById('mp-' + k);
    if (!el) return;
    if (editing) el.setAttribute('data-owner-only', '1');
    else {
      el.removeAttribute('data-owner-only');
      if (/^Only an owner/.test(el.title || '')) {
        el.disabled = false;
        el.removeAttribute('title');
      }
    }
  });
  if (window.CH_AUTH) CH_AUTH.applyOwnerUi();
}
function openProjModal() {
  _mpInitial = null;
  document.getElementById('projModalTitle').textContent = '+ New Energy Project';
  document.getElementById('mp-edit-id').value = '';
  _mpAutofillPopulateSourceDropdown(null);
  [
    'mp-name',
    'mp-client',
    'mp-addr',
    'mp-zip',
    'mp-sqft',
    'mp-pm',
    'mp-tech',
    'mp-sa',
    'mp-contract',
    'mp-savings',
    'mp-start',
    'mp-end',
    'mp-tags',
    'mp-escalation',
    'mp-cscCompensation',
    'mp-contractType',
  ].forEach((id) => {
    const e = document.getElementById(id);
    if (e) e.value = '';
  });
  if (window._mpNotesQuill) window._mpNotesQuill.setContents([]);
  document.getElementById('mp-status').value = 'planning';
  document.getElementById('mp-phase').value = '';
  document.getElementById('mp-priority').value = 'normal';
  document.getElementById('mp-progress').value = '0';
  _modalContacts = [];
  renderModalContacts();
  // Customer/Multi-Project: new project starts with no customer picked and an empty
  // (correctly empty, not an error) buildings checklist — see BLOCKER A fix point 6.
  _mpSelectedCustomerId = null;
  _mpPendingCustomerName = '';
  _mpBuildingsChecklistState = { buildingIds: [], meterExcludeIds: [] };
  refreshCustomerDropdown(null);
  const newInput = document.getElementById('mp-customer-new');
  if (newInput) {
    newInput.style.display = 'none';
    newInput.value = '';
  }
  renderMpBuildingsChecklist();
  _mpApplyContractOwnerLock(false);
  document.getElementById('projModal').classList.add('open');
}
function editProj(id) {
  const p = projects.find((p) => p.id === id);
  if (!p) return;
  document.getElementById('projModalTitle').textContent = '✏️ Edit Project';
  document.getElementById('mp-edit-id').value = id;
  _mpAutofillPopulateSourceDropdown(id);
  const fv = {
    name: p.name,
    client: p.client,
    addr: p.addr,
    zip: p.zip,
    sqft: p.sqft,
    pm: p.pm,
    tech: p.tech,
    sa: p.sa,
    contract: p.contract,
    savings: p.savings,
    start: p.start,
    end: p.end,
    progress: projectProgress(p),
    notes: p.notes,
    tags: p.tags,
    escalation: p.escalation,
    cscCompensation: p.cscCompensation,
    contractType: getProjectContract(p).type || '',
  };
  Object.entries(fv).forEach(([k, v]) => {
    if (k === 'notes') return; // handled separately via Quill
    const e = document.getElementById('mp-' + k);
    if (e) e.value = k === 'escalation' && v === 0 ? '0' : v || '';
  });
  mpContractTypeChanged();
  // Customer/Multi-Project: existing project always has a customerId (self-heal seeds it
  // for every pre-existing project). Pre-check the buildings/meters this project already
  // has scoped.
  _mpSelectedCustomerId = p.customerId || null;
  const newInput = document.getElementById('mp-customer-new');
  if (newInput) {
    newInput.style.display = 'none';
    newInput.value = '';
  }
  refreshCustomerDropdown(_mpSelectedCustomerId);
  _mpBuildingsChecklistState = {
    buildingIds: (p.scope && p.scope.buildingIds) || [],
    meterExcludeIds: (p.scope && p.scope.meterExcludeIds) || [],
  };
  renderMpBuildingsChecklist();
  if (typeof initQuillEditor === 'function') {
    if (!window._mpNotesQuill) {
      window._mpNotesQuill = initQuillEditor('mp-notes-editor', p.notes || '');
    } else {
      window._mpNotesQuill.setContents([]);
      if (p.notes) window._mpNotesQuill.clipboard.dangerouslyPasteHTML(p.notes);
    }
  } else {
    var mpEl = document.getElementById('mp-notes-editor');
    if (mpEl) mpEl.textContent = p.notes || '';
  }
  document.getElementById('mp-type').value = p.type || 'K-12 School';
  document.getElementById('mp-coolType').value = p.coolType || '';
  document.getElementById('mp-heatType').value = p.heatType || '';
  document.getElementById('mp-coolEff').value = p.coolEff || '';
  document.getElementById('mp-coolEffUnit').value = p.coolEffUnit || 'kW/Ton';
  document.getElementById('mp-heatEff').value = p.heatEff || '';
  document.getElementById('mp-heatEffUnit').value = p.heatEffUnit || 'AFUE';
  document.getElementById('mp-status').value = p.status || 'planning';
  document.getElementById('mp-baselineComparison').value = p.baselineComparison || 'normalized';
  updateBaselineDesc();
  // Legacy migration (2026-07-26): the "Commissioning" phase option was renamed to
  // "Start-Up & Testing" (wording cleanup, no service-scope change). Map any project saved
  // with the old value so the dropdown still shows the equivalent selection instead of going
  // blank -- a blank select would silently wipe the field back to '' on the next Save Project.
  document.getElementById('mp-phase').value = p.phase === 'Commissioning' ? 'Start-Up & Testing' : p.phase || '';
  document.getElementById('mp-priority').value = p.priority || 'normal';
  // Load contacts — support legacy single-contact projects too
  if (p.contacts && p.contacts.length) {
    _modalContacts = p.contacts.map((c) => ({ ...c }));
  } else if (p.contact) {
    _modalContacts = [
      { id: 'c' + Date.now(), title: '', first: p.contact, last: '', phone: p.phone || '', email: p.email || '' },
    ];
  } else {
    _modalContacts = [];
  }
  renderModalContacts();
  _mpRecordInitial(id);
  _mpApplyContractOwnerLock(true);
  document.getElementById('projModal').classList.add('open');
}
const baselineDescs = {
  normalized:
    'Adjusts for weather using heating/cooling degree days (ASHRAE Guideline 14). Shows whether savings come from real efficiency improvements, not just milder weather.',
  actual: 'Compares current bills against the baseline using raw costs and usage as they appear on the bill.',
};
function updateBaselineDesc() {
  const val = document.getElementById('mp-baselineComparison').value;
  const el = document.getElementById('mp-baselineDesc');
  if (el) el.textContent = baselineDescs[val] || '';
}

function confirmAsync(msg) {
  if (window._confirmResolve) {
    window._confirmResolve(false);
  }
  return new Promise((resolve) => {
    const modal = document.getElementById('confirmModal');
    document.getElementById('confirmModalMsg').textContent = msg;
    modal.classList.add('open');
    window._confirmResolve = (val) => {
      modal.classList.remove('open');
      window._confirmResolve = null;
      resolve(val);
    };
  });
}

function closeProjModal() {
  _mpPendingCustomerName = '';
  document.getElementById('projModal').classList.remove('open');
}
function saveProject() {
  const name = document.getElementById('mp-name').value.trim();
  if (!name) {
    showToast('Enter a project name');
    return;
  }
  // Customer/Multi-Project: a customer must be picked, or a new name typed, before Save.
  // A typed new name becomes an en_customers row only below, once Save is certain.
  if (!_mpSelectedCustomerId && !_mpPendingCustomerName) {
    showToast('Select or create a Customer');
    return;
  }
  const customers = sget('en_customers', []) || [];
  const editId = document.getElementById('mp-edit-id').value;
  if (!editId && projects.some((p) => p.name === name)) {
    showToast(name + ' already exists');
    return;
  }
  let _custId = _mpSelectedCustomerId;
  if (!_custId) {
    const same = customers.find((c) => (c.name || '').trim().toLowerCase() === _mpPendingCustomerName.toLowerCase());
    if (same) _custId = same.id;
    else {
      _custId = 'cust_new_' + Date.now();
      customers.push({ id: _custId, name: _mpPendingCustomerName });
      sset('en_customers', customers);
    }
  }
  const _mpCustomer = customers.find((c) => c.id === _custId);
  // Set legacy fields from first contact for backwards compat
  const fc = _modalContacts[0];
  const fields = {
    name,
    customerId: _custId,
    // SHOULD FIX 5: client is an auto-synced denormalized cache of the customer's name —
    // never hand-typed, written here whenever customerId is set (the one write site).
    client: (_mpCustomer && _mpCustomer.name) || '',
    scope: {
      buildingIds: (_mpBuildingsChecklistState.buildingIds || []).slice(),
      meterExcludeIds: (_mpBuildingsChecklistState.meterExcludeIds || []).slice(),
    },
    addr: document.getElementById('mp-addr').value,
    zip: (document.getElementById('mp-zip')?.value || '').trim(),
    type: document.getElementById('mp-type').value,
    sqft: parseInt(document.getElementById('mp-sqft').value) || 0,
    coolType: document.getElementById('mp-coolType').value,
    heatType: document.getElementById('mp-heatType').value,
    coolEff: parseFloat(document.getElementById('mp-coolEff').value) || 0,
    coolEffUnit: document.getElementById('mp-coolEffUnit').value,
    heatEff: parseFloat(document.getElementById('mp-heatEff').value) || 0,
    heatEffUnit: document.getElementById('mp-heatEffUnit').value,
    status: document.getElementById('mp-status').value,
    phase: document.getElementById('mp-phase').value,
    pm: document.getElementById('mp-pm').value,
    tech: document.getElementById('mp-tech').value,
    sa: document.getElementById('mp-sa').value.trim(),
    contacts: [..._modalContacts],
    contact: fc ? (fc.first + ' ' + fc.last).trim() : '',
    phone: fc ? fc.phone : '',
    email: fc ? fc.email : '',
    contract: parseFloat(document.getElementById('mp-contract').value) || 0,
    savings: parseFloat(document.getElementById('mp-savings').value) || 0,
    baselineComparison: document.getElementById('mp-baselineComparison').value || 'normalized',
    escalation:
      document.getElementById('mp-escalation').value.trim() === ''
        ? null
        : parseFloat(document.getElementById('mp-escalation').value) || 0,
    contractType: document.getElementById('mp-contractType').value || undefined,
    cscCompensation: parseFloat(document.getElementById('mp-cscCompensation').value) || 0,
    start: document.getElementById('mp-start').value,
    end: document.getElementById('mp-end').value,
    progress: Math.max(0, Math.min(100, parseInt(document.getElementById('mp-progress').value) || 0)),
    priority: document.getElementById('mp-priority').value,
    notes: _mpNotesNow(),
    tags: document.getElementById('mp-tags').value,
  };
  // Editing an existing project writes only the fields the user changed (the rest keep their stored value and type).
  const _mpEditTracked = !!(editId && _mpInitial && String(_mpInitial.editId) === String(editId));
  const changedFields = _mpEditTracked ? _mpChangedFields(fields, _custId) : fields;
  // UR-D1: a change of a contract field of an existing project is for owners only. Nothing is saved when the user is not an owner.
  if (editId && MP_CONTRACT_FIELDS.some((k) => k in changedFields) && window.CH_AUTH && !CH_AUTH.requireOwner('Change a contract field')) return;
  if (editId) {
    const idx = projects.findIndex((p) => p.id == editId);
    if (idx > -1) projects[idx] = { ...projects[idx], ...changedFields };
    showToast(name + ' updated ✓');
    const p = projects.find((p) => p.id == editId);
    if (p && document.getElementById('projDetailView').style.display !== 'none') renderDetail(p);
  } else {
    projects.push({ id: Date.now(), ...fields });
    showToast(name + ' created ✓');
  }
  sset('en_projects', projects);

  // Propagate project-level escalation to buildings without a custom override (only when the user changed it)
  if (fields.escalation != null && 'escalation' in changedFields) {
    const projId = editId ? parseInt(editId) : projects[projects.length - 1].id;
    const bldgs = getUDBldgs(projId) || [];
    bldgs.forEach((b) => {
      const bpKey = 'bldgperf_cfg_' + (b.id || b.name);
      const bspKey = 'bldgsavproj_cfg_' + (b.id || b.name);
      try {
        const bpCfg = DB.get(bpKey, {});
        if (!bpCfg._customEsc) {
          bpCfg.escPct = fields.escalation;
          DB.set(bpKey, bpCfg);
        }
      } catch (e) {}
      try {
        const bspCfg = DB.get(bspKey, {});
        if (!bspCfg._customEsc) {
          bspCfg.escPct = fields.escalation;
          DB.set(bspKey, bspCfg);
        }
      } catch (e) {}
    });
  }

  closeProjModal();
  renderProjTable();
  renderSidebarFolders();
  refreshProjDropdowns();
  updateHomeStats();
}

/* ── SIDEBAR FOLDERS ── */
function getFacilityIcon(type) {
  const t = (type || '').toLowerCase();
  if (
    t.includes('k-12') ||
    t.includes('school') ||
    t.includes('district') ||
    t.includes('education') ||
    t.includes('elementary') ||
    t.includes('middle') ||
    t.includes('high school')
  )
    return '🏫';
  if (t.includes('college') || t.includes('university')) return '🎓';
  if (t.includes('hospital') || t.includes('health')) return '🏥';
  if (t.includes('office')) return '🏢';
  if (t.includes('warehouse') || t.includes('industrial')) return '🏭';
  if (t.includes('retail')) return '🏪';
  if (t.includes('municipal') || t.includes('government')) return '🏛️';
  if (t.includes('data center')) return '🖥️';
  if (t.includes('apartment') || t.includes('residential')) return '🏘️';
  if (t.includes('hotel') || t.includes('hospitality')) return '🏨';
  if (t.includes('lab') || t.includes('laboratory')) return '🔬';
  if (t.includes('airport') || t.includes('transit')) return '✈️';
  return '🏢';
}
function toggleProjSection(e) {
  if (e) e.stopPropagation();
  projSectionOpen = !projSectionOpen;
  const sec = document.getElementById('sidebarProjFolders');
  const btn = document.getElementById('projCollapseBtn');
  if (sec) sec.classList.toggle('collapsed', !projSectionOpen);
  if (btn) btn.classList.toggle('collapsed', !projSectionOpen);
}
function renderSidebarFolders() {
  // Also refresh utility project list if it's loaded
  if (document.getElementById('udNavList')) renderUDProjList();
  const c = document.getElementById('sidebarProjFolders');
  if (!c) return;
  if (!projects.length) {
    c.innerHTML = '';
    return;
  }
  c.innerHTML = projects
    .map((p) => {
      const pt = tasks.filter((t) => t.projId === p.id && !t.done).length;
      const nm = p.name.length > 22 ? p.name.slice(0, 22) + '…' : p.name;
      const icon = getFacilityIcon(p.type);
      // Flagged BILLS in this project: the ONE shared flag function (computations/bill-flags.js).
      // The orange .spfi-badge is the open task count; this amber warning badge is a different thing.
      const fl = computeProjectFlagSummary(getUDBldgs(p.id), (m) => isBaselineExcluded(p.id, m.id));
      const flagBadge = udFlagBadgeHtml(
        fl,
        fl.firstFlagged && { pid: p.id, bldgId: fl.firstFlagged.bldgId, meterId: fl.firstFlagged.meterId, embed: true },
      );
      const act = String(window._activeProjId) === String(p.id) && document.getElementById('projDetailView')?.style.display === 'flex' ? ' active' : '';
      return `<button class="spfi${act}" data-pid="${p.id}" onclick="openDetail(${p.id})">
            <span class="spfi-icon">${icon}</span>
            <span class="spfi-name" title="${_escHtml(p.name)}">${_escHtml(nm)}</span>
            ${flagBadge}
            ${window.sactBadgeHtml ? window.sactBadgeHtml(p.id, 'sidebar') : ''}
            ${pt > 0 ? `<span class="spfi-badge" title="${pt} open task${pt === 1 ? '' : 's'}">${pt}</span>` : ''}
          </button>`;
    })
    .join('');
}

/* ── DROPDOWNS ── */
function refreshProjDropdowns() {
  ['mt-proj', 'pdfProjSel'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    const cur = el.value;
    el.innerHTML =
      '<option value="">— General —</option>' +
      projects.map((p) => `<option value="${p.id}">${_escHtml(p.name)}</option>`).join('');
    el.value = cur;
  });
}

/* ── PDF OCR — LOCAL EXTRACTION ENGINE ──
         Utility bills: 100% local rule-based extraction.
         1) PDF.js extracts raw text in-browser
         2) Regex rules match known utility formats
         3) If matched → extract and display
         4) If unrecognized → prompt user to share sample
      ── */
// ── Utility E Billing Details — expected charge line ordering ──
// Reference: Utility E bills always list charges in this order after "Billing Details":
//  1. Customer Charge — always line 1
//  2. Facilities Charge — always line 2, per kW
//  3. Demand Charge — always line 3 (may split onto 2 lines during summer/winter changeover
//     if billing period includes changeover dates: Kansas uses 5/30 and 9/30, Missouri uses 5/15 and 9/15)
//  4. Energy charges — format depends on bill date:
//     BEFORE 12/21/2023 (Kansas): 3-tier Energy Charges
//       - First 180 hours of usage
//       - Next 180 hours of usage
//       - Anything over 360 hours of usage
//     AFTER 12/21/2023 (Kansas): On/Off Peak Energy Charges
//       - Energy Chg On Pk (summer: "Sum", winter: "Win")
//       - Energy Chg Off Pk (summer: "Sum", winter: "Win")
//  5. Energy Charge Off Peak — next after On Peak (shifted down if Demand split)
//  6. RkVA Charge — below Energy Charges
//  7. Tax Exempt Delivery — below Energy or RkVA
//  8. ECA Charge
//  9. EER Charge
// 10. PTS Charge
// 11. TDC Charge
// 12. Bill Offset
// 13. Subtotal
// 14. Tax / Fee (Franchise Fee)
// 15. Current Charges — always last line
// Utility E OCR repair: a reading whose decimal point was dropped ("475.5360" -> "4755360").
// Works on the extractor result in place. Values that still show printed decimals are never changed.
function _evergyRepairDroppedDecimals(result) {
  // ── OCR DECIMAL RECOVERY: kW fields should be ###.#### (~3 digits + 4 decimals) ──
  // If OCR dropped the decimal, "475.5360" becomes "4755360.0000" (7-digit integer part).
  // Fix: if integer part has 5+ digits, reinsert decimal 4 places from the right of the
  // raw digit string to recover the original ###.#### format.
  for (const k of ['FacilitiesKW', 'BilledKW', 'ActualKW', 'ActualRKVA', 'TDCkW']) {
    if (!result[k]) continue;
    const n = parseBillNumber(result[k]);
    if (n === null || n <= 10000) continue;
    // A real reading has printed decimals (12,345.6789 kW). Only a value padded from an integer
    // ("4755360.0000") lost its decimal point in OCR. Never rewrite a value with decimals.
    if (/\.\d*[1-9]/.test(String(result[k]))) continue;
    const raw = String(result[k]).replace(/,/g, '').replace(/\..*/, '');
    if (raw.length >= 5) {
      const fixed = parseFloat(raw.slice(0, raw.length - 4) + '.' + raw.slice(raw.length - 4));
      if (fixed > 0 && fixed < 10000) {
        result['_ocr_decimal_fix_' + k] = { original: result[k], corrected: fixed.toFixed(4) };
        result[k] = fixed.toFixed(4);
      }
    }
  }
  // Same logic for kWh: should be ###,###.#### (~6 digits + 4 decimals).
  // If integer part has 8+ digits, OCR likely dropped the decimal.
  if (result.kWhConsumed) {
    const kwhN = parseBillNumber(result.kWhConsumed);
    if (kwhN !== null && kwhN > 2000000 && !/\.\d*[1-9]/.test(String(result.kWhConsumed))) {
      const raw = String(result.kWhConsumed).replace(/,/g, '').replace(/\..*/, '');
      if (raw.length >= 8) {
        const fixed = parseFloat(raw.slice(0, raw.length - 4) + '.' + raw.slice(raw.length - 4));
        if (fixed > 0 && fixed < 2000000) {
          result['_ocr_decimal_fix_kWhConsumed'] = { original: result.kWhConsumed, corrected: fixed.toFixed(4) };
          result.kWhConsumed = fixed.toFixed(4);
        }
      }
    }
  }
}
// Utility E page-1 Account Summary prints "Previously Billed......... $X" = the TOTAL of the bill
// before this one (paid on this bill's Payment Received line). Returns "16674.53" style text, or
// null when absent. "Estimate missing period" reads it from the bill AFTER a gap as the gap
// period's actual total (Matt 2026-09-29).
function parseEvergyPreviouslyBilled(t) {
  const m = String(t || '').match(/Previously\s+Billed[.\s\u00b7\u2026]*\$?\s*([\d,]+\.\d{2})\b/i);
  return m ? m[1].replace(/,/g, '') : null;
}
// The ONE reader for dollar amounts on a Utility E charge line (used by getAmt and the
// missing-charge scan of the Utility E extractor). Returns the charge amounts on the line in order and
// skips per-unit rates: a "$" amount that follows "at" (OCR also gives "al"), or is followed by
// "per kW", or is under $1 with 3 or more decimals ("$0.03888"). The pattern takes ALL the
// decimals (2 or more) so a rate is never cut to 2 decimals and read as a charge ("$0.03"); a
// 1-decimal figure in bill prose ("$32.9 million") is not a charge.
function _evgChargeAmounts(line) {
  const out = [];
  for (const m of String(line).matchAll(/\$([\d,]+)\.(\d{2,})/g)) {
    const before = line.slice(Math.max(0, m.index - 4), m.index);
    const after = line.slice(m.index + m[0].length, m.index + m[0].length + 10);
    if (/(?:at|(?:^|[^A-Za-z])al)\s*$/.test(before)) continue; // rate: "kWh at $0.06407" / OCR "kWh al $0.03888"
    if (/\s*[Pp][eo]r\s+k/i.test(after)) continue; // rate: "$2.577 per kW" / OCR "Por kW"
    const whole = m[1].replace(/,/g, '');
    if (parseFloat(whole) === 0 && m[2].length >= 3) continue; // rate under $1, e.g. $0.03288, $0.00085
    out.push(parseFloat(whole + '.' + m[2].slice(0, 2)));
  }
  return out;
}
// fdc85759: Tesseract reads the digit 3 as 8 or 9 inside the printed per-kWh rate, and sometimes adds a
// digit. Returns the repaired rate when changing ONE digit of the read rate (8 or 9 to 3) or dropping ONE
// digit makes qty x rate equal the line's own charge (cent tolerance plus the 5-decimal rate rounding),
// else null. Only the one reconciling repair is taken; two reconciling repairs mean "do not guess".
// 2026-10-15: also any ONE misread digit of a rate with up to 5 decimals (0.01817 read for 0.01917), and ECA
// lines with more than one part (the caller repairs each bad part). That second rule needs the whole bill to
// agree: charge / qty rounded to 5 decimals differs from the read rate in exactly one digit, qty x repaired rate
// equals the printed charge to the cent. The caller also checks the charges sum to the printed Current Charges.
// Only the RATE is repaired; the printed charge and qty are never changed.
function _evgRateOneDigitRepair(rate, qty, charge) {
  if (!(rate > 0) || !(qty > 0) || !(charge > 0)) return null;
  const read = rate.toFixed(5);
  const derived = (charge / qty).toFixed(5);
  if (read.length !== derived.length) return null;
  let diffs = 0;
  for (let i = 0; i < read.length; i++) if (read[i] !== derived[i]) diffs++;
  if (diffs !== 1) return null;
  const fixed = parseFloat(derived);
  return Math.round(qty * fixed * 100) / 100 === Math.round(charge * 100) / 100 ? fixed : null;
}
function _evgRateDigitRepair(rate, qty, charge) {
  const str = String(rate);
  const dot = str.indexOf('.');
  if (dot < 0 || !(qty > 0) || !(charge > 0)) return null;
  const tol = 0.05 + qty * 0.00001;
  if (Math.abs(qty * rate - charge) <= tol) return null; // the read rate already reconciles
  const found = new Set();
  const tryCand = (cand) => {
    const v = parseFloat(cand);
    if (v > 0 && v !== rate && Math.abs(qty * v - charge) <= tol) found.add(v);
  };
  for (let i = dot + 1; i < str.length; i++) {
    if (str[i] === '8' || str[i] === '9') tryCand(str.slice(0, i) + '3' + str.slice(i + 1));
    tryCand(str.slice(0, i) + str.slice(i + 1));
  }
  return found.size === 1 ? [...found][0] : null;
}
// True when the extracted charges sum to the printed Current Charges within a cent. The gate for the
// any-digit repair: a rate is repaired only on a bill whose printed charges all agree. One sum function
// (sumElectricComponentCharges, computations/rates.js).
function _evgChargesReconcile(result) {
  const total = parseBillNumberOrZero(result.TotalCurrentCharges);
  return total > 0 && Math.abs(sumElectricComponentCharges(result) - total) <= 0.01;
}
// The ONE reader of a charge line's printed amount: the amount on line i, else the first amount on the next 5 lines
// that do not start another charge (nextChgLine) and are not stopped by stopLine(line). Used by xChg and by
// _evgTouRawLines. Returns { charge, last } (charge null when none; last = the line it was read from, else i).
function _evgChargeScan(lines, i, nextChgLine, getAmt, stopLine) {
  const a = getAmt(lines[i]);
  if (a !== null) return { charge: a, last: i };
  for (let j = i + 1; j < Math.min(i + 6, lines.length); j++) {
    if (nextChgLine.test(lines[j]) || (stopLine && stopLine(lines[j]))) break;
    const ja = getAmt(lines[j]);
    if (ja !== null) return { charge: ja, last: j };
  }
  return { charge: null, last: i };
}
// Seasonal energy lines of the page text, as raw lines for touResolveLines (computations/rates.js). A labeled line
// ("Energy Chg On Pk Sum 8,713.7520 kWh at $0.07852 per kWh $684.20") gives the side, the printed Sum / Win word or
// date range, the quantity text, the rate and the charge. A line whose label OCR lost but that still shows
// "Sum|Win <qty with 4 decimals>" and its own charge is returned with kind null; touResolveLines places it.
// kw = the extractor's label patterns; nextChgLine, getAmt = the extractor's stop rule and amount reader.
function _evgTouRawLines(tc, kw, nextChgLine, getAmt) {
  const lines = String(tc).split('\n');
  const onRe = new RegExp(kw.EnergyOnPeakCharge, 'i');
  const offRe = new RegExp(kw.EnergyOffPeakCharge, 'i');
  const WORD = /(?:^|[^A-Za-z])(Sum|Win)(?![A-Za-z])/i;
  const DEC = /[.,:]\s*\d{4}(?!\d)/;
  const DATES = /(\d{2})-(\d{2})-(\d{4})-(\d{2})-(\d{2})-(\d{4})/;
  const used = new Set();
  const raws = [];
  const read = (i, after, kind) => {
    const scan = _evgChargeScan(lines, i, nextChgLine, getAmt, (l) => WORD.test(l) && DEC.test(l) && getAmt(l) !== null);
    const charge = scan.charge;
    let block = after;
    used.add(i);
    for (let j = i + 1; j <= scan.last; j++) {
      block += '\n' + lines[j];
      used.add(j);
    }
    const wm = after.match(WORD);
    const dm = after.match(DATES);
    const cut = after.search(/k[Ww]h|\bat\b|\$|\bper\b/i);
    let seg = (cut >= 0 ? after.slice(0, cut) : after).replace(WORD, ' ');
    if (dm) seg = seg.replace(DATES, ' ');
    let qtyRaw = seg.trim();
    const decs = qtyRaw.match(new RegExp(DEC.source, 'g'));
    let qty = null;
    if (decs) {
      const last = decs[decs.length - 1];
      // The quantity is the number that ends at the 4 decimals: groups of 3 digits behind a 1-3 digit head ("49,451",
      // "1 769"). Digits further left, behind letters or behind a group that is not 3 digits wide, are chart noise
      // ("50 pi Maddog 49,451.4720") and are not part of it.
      const tm = qtyRaw.slice(0, qtyRaw.lastIndexOf(last)).match(/(\d{1,3}(?:\s*[,.:]?\s*\d{3})*)\s*$/);
      const head = tm ? tm[1].replace(/\D/g, '') : '';
      qty = head ? parseFloat(head + '.' + last.match(/(\d{4})/)[1]) : null;
      if (tm) qtyRaw = tm[1] + last;
    }
    const rm = block.match(/\$?\s*(\d*\.\d{4,5})\s*(?:[A-Za-z]\s+)?p\s*[aeo]\s*r\b/i); // OCR reads "per" as "por" or "par", and may put one stray letter before it
    const rate = rm ? parseFloat(rm[1]) : null;
    raws.push({
      kind,
      word: wm ? wm[1][0].toUpperCase() + wm[1].slice(1).toLowerCase() : null,
      from: dm ? dm[3] + '-' + dm[1] + '-' + dm[2] : null,
      to: dm ? dm[6] + '-' + dm[4] + '-' + dm[5] : null,
      qty,
      qtyRaw,
      rate: rate > 0 && rate < 1 ? rate : null,
      charge,
    });
  };
  for (let i = 0; i < lines.length; i++) {
    if (used.has(i)) continue;
    const mOn = lines[i].match(onRe);
    const mOff = mOn ? null : lines[i].match(offRe);
    const m = mOn || mOff;
    if (m) {
      read(i, lines[i].slice(m.index + m[0].length), mOn ? 'on' : 'off');
    } else if (!nextChgLine.test(lines[i]) && WORD.test(lines[i]) && DEC.test(lines[i]) && getAmt(lines[i]) !== null) {
      read(i, lines[i], null);
    }
  }
  return raws;
}
// The seasonal energy lines of a bill from its page text, resolved: { res (touResolveLines result), sums } or null
// when this bill is not read this way (no On and Off lines, a line without a charge, a line that cannot be placed).
function _evgTouFromText(tc, kwhConsumed, svc, kw, nextChgLine, getAmt) {
  const raws = _evgTouRawLines(tc, kw, nextChgLine, getAmt);
  if (!raws.some((r) => r.kind === 'on') || !raws.some((r) => r.kind === 'off')) return null;
  const used = parseBillNumber(kwhConsumed);
  const dp = (String(kwhConsumed || '').split('.')[1] || '').length;
  const sm = svc && svc.start ? String(svc.start).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/) : null;
  const res = touResolveLines(raws, used > 0 ? used : null, {
    provider: SEASON_DEFAULT_PROVIDER,
    periodStartIso: sm ? sm[3] + '-' + sm[1].padStart(2, '0') + '-' + sm[2].padStart(2, '0') : null,
    kwhTol: dp >= 1 ? 0.0051 : 1,
  });
  if (!res) return null;
  const side = (k) => {
    const l = res.lines.filter((x) => x.kind === k);
    return l.length ? (Math.round(l.reduce((s, x) => s + x.charge, 0) * 100) / 100).toFixed(2) : null;
  };
  return { res, sums: { on: side('on'), off: side('off') } };
}
// Writes the resolved seasonal lines onto the extracted bill: the per-line fields and totals (touApplyToBill), the
// _rates entries the other readers use (each part carries its season), and drops the older partial-read notes.
function _evgApplyTou(result, tou) {
  const lines = tou.res.lines;
  // A printed per-kWh rate with ONE digit read wrong (3 read as 8): the line's own printed charge and kWh decide. Same
  // repair as the single-part rate check (_evgRateDigitRepair): only a unique one-digit change that makes kWh x rate
  // equal the printed charge. The charge and the kWh are never changed.
  lines.forEach((l) => {
    if (!(l.kwh > 0 && l.rate > 0 && l.charge > 0)) return;
    const fixedRate = _evgRateDigitRepair(l.rate, l.kwh, l.charge);
    if (fixedRate === null) return;
    result['_tou_rate_repair_' + l.prefix] = { ocrRate: l.rate, repairedRate: fixedRate, kwh: l.kwh, charge: l.charge };
    l.rate = fixedRate;
  });
  touApplyToBill(result, lines);
  result._touTol = tou.res.tol;
  result._touLines = {
    count: lines.length,
    reconciled: tou.res.reconciled,
    recovered: lines.filter((l) => l.how && l.how !== 'read').map((l) => l.prefix + ':' + l.how),
    labelRecovered: tou.res.labelRecovered,
  };
  result._onOffPeakLocked = true;
  result._rates = result._rates || {};
  for (const [kind, key] of [['on', 'EnergyOnPeakCharge'], ['off', 'EnergyOffPeakCharge']]) {
    const e = touRatesEntry(lines, kind);
    if (e) result._rates[key] = e;
    else delete result._rates[key];
    delete result['_part_mismatches_' + key];
    delete result['_corroborated_corrected_' + key];
    delete result['_auto_corrected_' + key];
    delete result['_auto_recovered_' + key];
    delete result['_rate_repair_' + key];
    delete result['_rate_mismatch_' + key];
    if (result._xChgParts) delete result._xChgParts[key];
  }
  for (const f of ['OnPeakKWh', 'OffPeakKWh', 'OnPeakRate', 'OffPeakRate']) {
    delete result['_rate_filled_' + f];
    delete result['_auto_recovered_' + f];
    delete result['_auto_corrected_' + f];
    delete result['_auto_derived_' + f];
  }
  delete result._kwh_identity_mismatch;
}
// (c) Detached amount column reader. On a scanned page OCR can split the two columns: every charge label with its
// "qty kW/kWh at $rate" on one side and the dollar amounts as a block of lines elsewhere. xChg finds no amount
// for those labels. This reader matches each block amount to a charge line only by qty x rate (x the printed
// day proration) equal to the cent, one-to-one; a charge is stored only when every one of its lines matched
// and the page shows no more label lines than parts. kWh tiers must also add up to kWhConsumed (ECA/EER/PTS
// segments on their own; On Pk + Off Pk together), so a label glued to another line's qty is never taken.
// The one negative amount of the block is the Bill offset and its positive twin the Tax exempt delivery, only
// when both labels are on the page without an amount. The Customer charge, which has no qty x rate, is the
// first amount only when the block has exactly one amount per label and every other amount was matched.
// Everything else stays null; the bill is then held by the usual missing-field and _proposed_ gates.
function _evgReadDetachedAmounts(t, result, rates, xChgParts, kw, h) {
  const lines = String(t).split('\n');
  const amtRe = /^\s*(-)?\$\s?([\d,]+\.\d{2})\s*$/;
  let best = [];
  let cur = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(amtRe);
    if (m) cur.push({ val: parseFloat(m[2].replace(/,/g, '')) * (m[1] ? -1 : 1), line: i });
    else if (lines[i].trim() !== '') {
      if (cur.length > best.length) best = cur;
      cur = [];
    }
  }
  if (cur.length > best.length) best = cur;
  if (best.length < 3) return;
  const total = parseBillNumber(result.kWhConsumed);
  const labelCount = (f) => {
    const re = new RegExp(kw[f], 'i');
    return lines.filter((l) => re.test(l)).length;
  };
  const FIELDS = [
    'FacilitiesCharge',
    'BilledKWCharge',
    'EnergyOnPeakCharge',
    'EnergyOffPeakCharge',
    'ECACharge',
    'EERCharge',
    'PTSCharge',
    'TDCCharge',
    'RkVACharge',
  ];
  const SEGMENTED = ['ECACharge', 'EERCharge', 'PTSCharge'];
  const partsQty = (f) =>
    rates[f] && rates[f].parts && rates[f].parts.every((p) => p.qty > 0)
      ? rates[f].parts.reduce((s, p) => s + p.qty, 0)
      : null;
  // Amounts already read for some other charge are not in play.
  const taken = new Set();
  for (const f of FIELDS.concat(['CustomerCharge', 'TaxExemptDelivery', 'BillOffset', 'FranchiseFee'])) {
    const v = parseBillNumber(result[f]);
    if (v) taken.add(Math.abs(v).toFixed(2));
  }
  const open = best.filter((a) => a.val > 0 && !taken.has(a.val.toFixed(2)));
  const cands = [];
  for (const f of FIELDS) {
    if (parseBillNumber(result[f]) > 0) continue;
    const r = rates[f];
    if (!r || !r.parts || !r.parts.length) continue;
    if (!r.parts.every((p) => p.qty > 0 && p.rate > 0)) continue;
    if (labelCount(f) !== r.parts.length) continue;
    if (SEGMENTED.includes(f) && !(total > 0 && Math.abs(partsQty(f) - total) <= 0.01)) continue;
    r.parts.forEach((p, idx) => {
      const ratio = p.prorationNum && p.prorationDen ? p.prorationNum / p.prorationDen : 1;
      cands.push({ f, idx, p, expected: Math.round(p.qty * p.rate * ratio * 100) / 100 });
    });
  }
  const hit = (c, a) => Math.abs(c.expected - a.val) < 0.005;
  const matched = []; // { cand, amt }
  for (const a of open) {
    const cs = cands.filter((c) => hit(c, a));
    if (cs.length !== 1) continue;
    const as = open.filter((b) => hit(cs[0], b));
    if (as.length !== 1) continue;
    matched.push({ cand: cs[0], amt: a });
  }
  const assigned = new Set();
  const complete = (f) =>
    !!rates[f] && rates[f].parts.length > 0 && rates[f].parts.every((p, idx) => matched.some((m) => m.cand.f === f && m.cand.idx === idx));
  const onOffOk = () => {
    const onQ = partsQty('EnergyOnPeakCharge');
    const offQ = partsQty('EnergyOffPeakCharge');
    return onQ > 0 && offQ > 0 && total > 0 && Math.abs(onQ + offQ - total) <= 0.01;
  };
  for (const f of FIELDS) {
    if (!complete(f) || parseBillNumber(result[f]) > 0) continue;
    if (f === 'EnergyOnPeakCharge' || f === 'EnergyOffPeakCharge') {
      const other = f === 'EnergyOnPeakCharge' ? 'EnergyOffPeakCharge' : 'EnergyOnPeakCharge';
      if (!onOffOk()) continue;
      if (!(parseBillNumber(result[other]) > 0 || complete(other))) continue;
    }
    const ms = matched.filter((m) => m.cand.f === f);
    const amounts = ms.map((m) => m.amt.val);
    ms.forEach((m) => {
      m.cand.p.ocrCharge = m.amt.val;
      m.amt.used = true;
    });
    result[f] = amounts.reduce((s, v) => s + v, 0).toFixed(2);
    result['_detached_amount_' + f] = {
      amounts,
      parts: ms.map((m) => ({ qty: m.cand.p.qty, rate: m.cand.p.rate, expected: m.cand.expected })),
    };
    if (amounts.length > 1) xChgParts[f] = amounts;
    assigned.add(f);
  }
  // Bill offset and its Tax exempt twin: both labels on the page without an amount, one negative in the block.
  const labelNoAmt = (re) => lines.some((l) => re.test(l) && h.getAmt(l) === null);
  const negs = best.filter((a) => a.val < 0);
  if (
    negs.length === 1 &&
    !parseBillNumber(result.BillOffset) &&
    !parseBillNumber(result.TaxExemptDelivery) &&
    labelNoAmt(/Bill\s+[0O]ff/i) &&
    labelNoAmt(h.taxExemptRe)
  ) {
    const twins = open.filter((a) => !a.used && Math.abs(a.val + negs[0].val) < 0.005);
    if (twins.length === 1) {
      result.BillOffset = negs[0].val.toFixed(2);
      result.TaxExemptDelivery = twins[0].val.toFixed(2);
      twins[0].used = true;
      negs[0].used = true;
      result._detached_amount_BillOffset = { amounts: [negs[0].val] };
      result._detached_amount_TaxExemptDelivery = { amounts: [twins[0].val] };
    }
  }
  // Customer charge: the first amount, only when the block has one amount per label and all others matched.
  if (h.customerLabel && !parseBillNumber(result.CustomerCharge) && labelNoAmt(new RegExp(kw.CustomerCharge, 'i'))) {
    const labels =
      Object.keys(kw).reduce((s, f) => s + labelCount(f), 0) +
      lines.filter((l) => /Bill\s+[0O]ff/i.test(l)).length +
      lines.filter((l) => h.taxExemptRe.test(l)).length;
    const first = best[0];
    const othersUsed = best.slice(1).every((a) => a.used || taken.has(Math.abs(a.val).toFixed(2)));
    if (labels === best.length && first.val > 0 && !first.used && othersUsed) {
      result.CustomerCharge = first.val.toFixed(2);
      first.used = true;
      result._detached_amount_CustomerCharge = { amounts: [first.val] };
    }
  }
}
// Utility E per-section extractor
// The printed day fraction on a Utility E kW charge line, "(for N of Y days)". The ONE reader. OCR may drop the space
// before "days" ("9 of 33days") or cut the whole word and the Y ("for2 of 3M AAYS"): then den is null and
// _evgResolveProrationDen sets it. Returns null when the line has no fraction or N is not a day count.
function _evgReadProration(block) {
  const m = String(block).match(/for\s*(\d{1,3})\s*of\s*(?:(\d{1,3})\s*d)?/i);
  if (!m) return null;
  const num = parseInt(m[1], 10);
  const den = m[2] ? parseInt(m[2], 10) : null;
  // N may be larger than Y: a meter read period of 39 days on a 30-day bill prints "(for 39 of 30 days)" (2026-12-31).
  if (!(num > 0) || num > 366 || (den !== null && !(den > 0 && den <= 366))) return null;
  return { num, den };
}
// The ONE rule for a part's day fraction when the printed Y was misread or cut. The parts of one charge share one
// period, so Y is the sum of their N (23 + 6 = 29) or the Y a sibling line shows. A candidate is used only when the
// part's PRINTED charge equals qty x rate x N / Y to the cent and the Y read does not; a wrong charge matches no
// candidate and stays a mismatch. Sets prorationDen (or a misread prorationNum) and computed on the part.
function _evgResolveProrationDen(parts) {
  // A date range on a kW line with no printed fraction (TDC split at a rate change): range days / bill days. A CHECK
  // candidate only. Used when the printed charge equals qty x rate x N / Y to the cent and plain qty x rate does not;
  // the part then holds the fraction like a printed one, so the check passes. A charge matching neither stays a
  // mismatch, and no corrected value is ever built from the fraction (_rateFormulaOf needs qty x rate = charge).
  const rg = parts.filter((p) => p.rangeNum);
  const sumRange = rg.reduce((a, p) => a + p.rangeNum, 0);
  for (const p of rg) {
    if (p.ocrCharge != null && Math.abs(Math.round(p.qty * p.rate * 100) / 100 - p.ocrCharge) > 0.05) {
      for (const y of [p.rangeDen, rg.length > 1 ? sumRange : null]) {
        if (!y || y < p.rangeNum) continue;
        const c = Math.round(p.qty * p.rate * (p.rangeNum / y) * 100) / 100;
        if (Math.abs(c - p.ocrCharge) <= 0.05) {
          p.prorationNum = p.rangeNum;
          p.prorationDen = y;
          p.computed = c;
          break;
        }
      }
    }
    delete p.rangeNum;
    delete p.rangeDen;
  }
  const pr = parts.filter((p) => p.prorationNum);
  if (!pr.length) return;
  const cands = [];
  const sumN = pr.reduce((a, p) => a + p.prorationNum, 0);
  if (pr.length > 1) cands.push(sumN);
  pr.forEach((p) => p.prorationDen && cands.push(p.prorationDen));
  const frac = (p, y) => Math.round(p.qty * p.rate * (p.prorationNum / y) * 100) / 100;
  for (const p of pr) {
    if (p.ocrCharge == null) continue;
    if (p.prorationDen && Math.abs(frac(p, p.prorationDen) - p.ocrCharge) <= 0.05) continue;
    const y = cands.find((c) => c >= p.prorationNum && c <= 366 && Math.abs(frac(p, c) - p.ocrCharge) <= 0.05);
    if (y) {
      p.prorationDen = y;
      p.computed = frac(p, y);
    }
  }
  // A misread N: the N of all parts add up to Y (29 + 2 = 31). When the other parts agree on Y, this part's N is
  // Y minus theirs, used only when its printed charge equals qty x rate x N / Y to the cent.
  for (const p of pr) {
    if (p.ocrCharge == null || !p.prorationDen) continue;
    if (Math.abs(frac(p, p.prorationDen) - p.ocrCharge) <= 0.05) continue;
    const others = pr.filter((q) => q !== p);
    if (!others.length || !others.every((q) => q.prorationDen === p.prorationDen)) continue;
    const n = p.prorationDen - others.reduce((a, q) => a + q.prorationNum, 0);
    if (n > 0 && n <= p.prorationDen && Math.abs(Math.round(p.qty * p.rate * (n / p.prorationDen) * 100) / 100 - p.ocrCharge) <= 0.05) {
      p.prorationNum = n;
      p.computed = frac(p, p.prorationDen);
    }
  }
  // A part whose Y is still unknown is not prorated (same as a line with no fraction).
  for (const p of pr) {
    if (!p.prorationDen) {
      delete p.prorationNum;
      delete p.prorationDen;
    }
  }
}

function _extractEvergy(t, acctOverride, addrOverride) {
  // ── OCR digit cleanup: replace 'o'/'O' with '0' in numeric contexts ──
  t = t.replace(/(\d)o/gi, '$10').replace(/o(\d)/gi, '0$1');

  // ── Multi-bill scoping: if text has multiple Billing Details sections, scope to target account ──
  if (acctOverride) {
    const bdMarkers = [];
    const bdRe = /Billing\s+Details\s*[-\u2013]\s*service\s+from/gi;
    let m;
    while ((m = bdRe.exec(t)) !== null) bdMarkers.push(m.index);
    // Only scope if markers belong to DIFFERENT bills. Historically that
    // only meant "different dates" (rate-changeover same-bill sections
    // share dates and must NOT be scoped apart). cf3f0b8d Fix B
    // (defense-in-depth): also scope when dates MATCH but the ACCOUNT
    // NUMBER differs \u2014 two different buildings whose billing periods
    // happen to coincide can still end up concatenated into one section
    // by an upstream page-partition mistake that the primary boundary
    // guard (page-partition content check, ~line 4579) didn't catch (e.g.
    // a different OCR account-line garble than the one that guard knows
    // about). Without this, every xChg()/.match() call below would keep
    // summing/matching across both buildings' charge lines. Same-date,
    // same-or-unresolvable-account markers are still treated as one bill
    // (unchanged behavior for the legitimate rate-changeover case).
    const _sf = _EVG_SERVICE_FROM;
    const bdDates = bdMarkers.map((idx) => {
      const dm = _evgServicePeriodFrom(t.slice(idx, idx + 200).match(_sf));
      return dm ? dm.start + '|' + dm.end : null;
    });
    const uniqueDates = new Set(bdDates.filter(Boolean));
    const secStarts = bdMarkers.map((idx) => {
      const before = t.slice(Math.max(0, idx - 500), idx);
      // Find LAST "Customer Name" before this Billing Details (closest to it)
      let cnIdx = -1;
      const cnRe = /Customer\s*Name/gi;
      let cm;
      while ((cm = cnRe.exec(before)) !== null) cnIdx = cm.index;
      return cnIdx >= 0 ? Math.max(0, idx - 500) + cnIdx : Math.max(0, idx - 200);
    });
    const _acctHeaderRe = /[Aa]ccount\s+(?:N[ou]mber\s*)?[:\s\u00a9\u00ae=]\s*[(\[\u00a9]?(\d[\d ]{4,18}\d)/;
    const bdAccts = bdMarkers.map((idx, s) => {
      const header = t.slice(secStarts[s], idx);
      const am = header.match(_acctHeaderRe);
      return am ? am[1].replace(/\s/g, '') : null;
    });
    const uniqueAccts = new Set(bdAccts.filter(Boolean));
    if (bdMarkers.length > 1 && (uniqueDates.size > 1 || uniqueAccts.size > 1)) {
      for (let s = 0; s < bdMarkers.length; s++) {
        const header = t.slice(secStarts[s], bdMarkers[s]);
        if (header.includes(acctOverride)) {
          const start = secStarts[s];
          const end = s + 1 < secStarts.length ? secStarts[s + 1] : t.length;
          t = t.slice(start, end);
          break;
        }
      }
    }
  }

  // ── Position read (computations/bill-layout.js, template utility-e-bd) ──
  // app/bill-analysis.js appends to each OCR'd page the rows the engine read by position, behind
  // BILL_LAYOUT.MARK ("%%POSITION_READ%% template=utility-e-bd ..." to "%%POSITION_READ_END%%"): one line per
  // printed charge line ("Customer Chg $102.86", "Energy Chg On Pk Win 7,283.8800 kWh at $0.04146 per kWh
  // $301.99", "Bill offset -$863.35"), then "Subtotal $..." and "Current Charges $..." when their printed
  // boxes were read. The kind at the start of each line is the engine's (the label slot sets the label:
  // "CUSIOMET CRG" on the page arrives as "Customer Chg"); a value the engine could not prove by the page's
  // own identities has no amount on its line and one "%%POSITION_HELD%% <field>:: <reason>" line before
  // the block. When the block is present (_readMode 'position') the charge-line readers below (xChg, xRate,
  // the kWh tier readers, Tax exempt, Bill offset, Parallel Generation Credit, Franchise Fee, Sales Tax,
  // Subtotal, Current Charges, the Off Pk Sum label repair, the detached-amount reader, the Customer Chg
  // cents repair) read the block lines (tc) and nothing else; the meter table, dates, account, address and
  // the front-page lines still come from the page text (t). TotalCurrentCharges then comes ONLY from the
  // block's "Current Charges" line: when the engine did not read that box the total is null and held with
  // the reason (never the Subtotal, never a sum). A held field is null and the bill is held with the
  // engine's reason. Without a block the page text is read as before (_readMode 'text') and the engine's
  // fallback reason is kept.
  const _posBlocks = [...t.matchAll(/%%POSITION_READ%% template=utility-e-bd[^\n]*\n([\s\S]*?)\n%%POSITION_READ_END%%/g)].map((m) => m[1]);
  const _posHeld = {};
  for (const _hm of t.matchAll(/%%POSITION_HELD%%\s*([^:\n]+)::\s*([^\n]*)/g)) _posHeld[_hm[1].trim()] = _hm[2].trim();
  const _posFallbacks = [...t.matchAll(/%%POSITION_READ_FALLBACK%%\s*([^\n]*)/g)].map((m) => m[1].trim());
  t = t
    .replace(/%%POSITION_READ%%[^\n]*\n[\s\S]*?\n%%POSITION_READ_END%%\n?/g, '')
    .replace(/%%POSITION_READ_FALLBACK%%[^\n]*\n?/g, '')
    .replace(/%%POSITION_HELD%%[^\n]*\n?/g, '');
  const _posRows = _posBlocks.length ? _posBlocks.join('\n') : null;
  const _readMode = _posRows != null ? 'position' : 'text';
  const _readFallbackReason =
    _posRows != null
      ? null
      : _posFallbacks.find((r) => /utility-e-bd/.test(r)) ||
        _posFallbacks[0] ||
        'no position read for this page (text layer, or OCR before the position reader)';
  // tc: the text the charge-line readers parse (the block lines in position mode, the page text otherwise).
  let tc = _posRows != null ? _posRows : t;

  // ── Charge extractor ──────────────────────────────────────────────────────────
  // PDF.js merges left-column chart text with right-column charge lines at the same
  // y-coordinate, so end-of-line anchors break. This function handles all layouts:
  //   • "Customer Chg ..... $105.97"              (dollar on keyword line)
  //   • "210000 Demand Chg ... $3,105.46"          (chart number prefix)
  //   • "Energy Chg ... kWh at $0.06407\n140000 per kWh ... $5,512.40"  (2-line)
  //   • "ECA Chg ... for\nJul Aug ... kWh ... $158.97"  (chart label injected mid)
  //   • "$2,027.18 Period kWh Days..."            (chart cols appended after dollar)
  //   • "CUSIOMET CNG ..... $105.97"              (OCR garbled keyword)
  //   • "Facilities Ghg ... $1,394.55"            (OCR letter swap)
  // Strategy: for each keyword line, take the last $X.XX that is NOT a rate.
  // Uses very loose OCR-tolerant patterns that handle common letter swaps.
  // OCR-tolerant charge keywords: very loose matching for OCR garble
  // "Chg" can become: CNG, CHG, Ghg, Ch9, Cha, Chq, etc.
  const C = '(?:Ch[gaq9]|C[HhNnRr][Gg]|Gh[gq9])[.:]?';
  // Separator between the charge name and "Chg". OCR frequently inserts a stray
  // period instead of a space (e.g. "TDC.Chg", "ECA.Chg"), so we allow either
  // whitespace or a period here. Must match at least one character so keywords
  // like "Customer Chg" vs "CustomerChg" don't collide (none of these legitimately
  // run together, but we want to fail closed on the unseparated case).
  const SEP = '[ \\t\\n\\r.]+';
  // The one list of charge-label patterns. xChg (dollar amount), xRate (qty and rate), NEXT_CHG_LINE (the stop
  // rule of every next-line amount search), the label count of the detached-amount reader and the Off Pk Sum
  // label repair all read the same pattern per field.
  const _EVG_KW = {
    // Customer: "Customer Chg" or OCR garble like "CUSIOMET CNG", "Customar Chg", "CUSIOMER CNG"
    CustomerCharge: 'C[ua][s5][t1iI][o0][mM][eao][r1tT]' + SEP + C,
    FacilitiesCharge: 'Fac[^ \\t\\n\\r]*' + SEP + C,
    BilledKWCharge: 'Demand' + SEP + C,
    EnergyOnPeakCharge: 'Energy' + SEP + C + '[ \\t\\n\\r]+On[ \\t\\n\\r]+P[kK]',
    EnergyOffPeakCharge: 'Energy' + SEP + C + '[ \\t\\n\\r]+Off[ \\t\\n\\r]+P[kK]',
    // E[CG]A tolerates Tesseract's C↔G confusion — e.g. the second ECA
    // part on Site K Elementary's Oct 2025 bill prints as "EGA Chg", which
    // a strict `ECA` match silently skipped so the $121.10 part was lost.
    ECACharge: 'E[CG]A' + SEP + C,
    EERCharge: 'EER' + SEP + C,
    PTSCharge: 'PTS' + SEP + C,
    TDCCharge: 'TD[CG]' + SEP + C,
    RkVACharge: 'R[kK]VA' + SEP + C,
  };
  const CHG_STOP = new RegExp(
    '(?:Cust|Fac\\S|Demand|Energy\\s+C|\\bECA|\\bEER|\\bPTS|\\bTD[CG]|\\bRkVA|' + _EVG_SUBTOTAL_LABEL_SRC + '|Current\\s+Charges)',
    'i',
  );
  // Line-anchored variant of CHG_STOP — matches when a new charge starts the line
  // (after optional chart-column numbers / leading whitespace). Used to stop block
  // building without being fooled by continuation lines that merely contain "per kW".
  // The full CHG_STOP plus a "per kW" exemption previously let RkVA Chg lines be
  // absorbed into the preceding Energy Off Pk block, corrupting the rate match.
  // NEXT_CHG_LINE detects when a line belongs to a DIFFERENT charge, so we stop
  // building the block. OCR often prepends garbage (chart Y-axis numbers, stray
  // letters) before the actual charge keyword, so we check if the charge keyword
  // pattern appears ANYWHERE in the line, not just at the start.
  // Built from _EVG_KW (2026-10-19): the old private list required "Fac " or "Facilities " and did not stop at an
  // OCR "Facilties Chg" line, so a Customer Chg line whose amount OCR lost ("$48}") took the Facilities $165.17.
  // Plus the tiered "Energy Chg" label, Subtotal and Current Charges.
  const NEXT_CHG_LINE = new RegExp(
    Object.values(_EVG_KW).join('|') + '|(?:Energy|' + _EVG_SUBTOTAL_LABEL_SRC + '|Current\\s+Charges)' + SEP + C,
    'i',
  );
  const getAmt = (line) => {
    const amts = _evgChargeAmounts(line);
    return amts.length ? amts[amts.length - 1] : null;
  };
  const _xChgParts = {};
  const xChg = (keyword, excludeRe, _partsKey) => {
    const lines = tc.split('\n');
    let total = 0,
      found = false;
    const parts = [];
    for (let i = 0; i < lines.length; i++) {
      if (!new RegExp(keyword, 'i').test(lines[i])) continue;
      if (excludeRe && excludeRe.test(lines[i])) continue;
      const a = _evgChargeScan(lines, i, NEXT_CHG_LINE, getAmt).charge;
      if (a !== null) {
        total += a;
        parts.push(a);
        found = true;
      }
    }
    if (_partsKey && parts.length > 1) _xChgParts[_partsKey] = parts;
    return found ? total.toFixed(2) : null;
  };
  // ── Table-bleed strip, opt-in only (see `enableTableBleedFix` param below) ──
  // Utility E prints a "Comparative Usage Information" graphic (title / Period
  // header row / Current row / Previous row / Last Year row = 5 lines) as a
  // sidebar box. On some page layouts PDF text extraction merges this box's
  // text into the SAME visual rows as a charge's continuation lines,
  // injecting 60-150+ chars of column-padding text between the qty and the
  // "kWh/kW at $rate" text -- far beyond the 40-char GAP budget below --
  // even though both the qty and the rate are correctly OCR'd elsewhere in
  // the same 5-line window (confirmed on the EER line of the Utility E Maint
  // Bldg bill, account <REDACTED-ACCT>, April 2026 -- see dashboardlogic entry).
  //
  // "Comparative Usage Information" itself is a STABLE, verbatim marker
  // (unmangled by OCR across every sample bill), unlike the row labels
  // "Current"/"Previous"/"Last Year" which OCR mangles differently every
  // time (e.g. "Curent", "purrent", or the unrecognizable "tyes:" for "Last
  // Year"). So instead of pattern-matching the fragile row-label words, this
  // uses the stable title to POSITIONALLY identify exactly which 5 lines
  // belong to the table (title + 4 rows) and only touches text inside that
  // bounded window.
  //
  // Within the window, each line is reduced to whatever sits at/after its
  // own "resume trigger": a qty tightly bound to "kWh/kW at $" (the
  // strongest signal -- rejects an unrelated decimal, like a garbled
  // "kWh/day" column value, that isn't actually adjacent to "at $"), a bare
  // "kWh/kW at $" (for header rows where the qty lives on a different
  // line), or a new charge keyword. A window line with neither a resume
  // trigger nor a "$" amount is pure noise (a label+cell row with nothing
  // usable) and is dropped entirely. This never deletes a qty or rate that
  // was actually present -- it only removes text that was already
  // unusable/ignored -- so it cannot manufacture a wrong number, unlike a
  // blanket GAP increase or a blanket whitespace collapse (both tried and
  // rejected during investigation of item 5129e92f: a blanket collapse
  // shrank the gap around an UNRELATED decimal on the Last Year row of a
  // sibling bill enough to falsely match it as the qty, dropping that
  // bill's correct EER match entirely).
  //
  // NOT enabled for every caller: a field with an existing `_rates[field]`
  // entry is treated as fully verified downstream (bill-analysis.js
  // Strategy C, `_postExtractionVerify`), even if that entry only captured
  // ONE of several rate tiers. On this bill ECA's first tier is completely
  // invisible to OCR (a separate bar-chart-label bleed with zero "ECA" text
  // -- xChg can't even find it), so populating `_rates.ECACharge` from the
  // second tier alone would make ECACharge look "verified" and block
  // Strategy C's total-residual recovery of the missing first tier. Confirmed
  // empirically: enabling this for ECA drops Strategy C's `unverified` list
  // to length 0 (gate requires exactly 1) and the Sum Mismatch is never
  // corrected. Enabling it ONLY for EER (a single-tier charge on this rate
  // schedule) leaves `unverified === ['ECACharge']`, so Strategy C fires and
  // resolves the mismatch via the total-residual formula. See
  // dashboardlogic.md for the full writeup. Only opt in a charge type here
  // after confirming (via a Strategy C simulation, not just "does it parse")
  // that doing so won't suppress a residual-based correction elsewhere.
  // "Comparative Usage Information" is sometimes OCR'd too badly to match its
  // own phrase (e.g. "Qomparthve UsEgainormation" — Client A acct 1000001
  // BALLFIELDS 06/01-06/29/2026), which silently skips the whole table-bleed
  // cleanup window even for charge lines that opted into it. "Days ... Avg
  // Temp" is the same comparative-usage-table's column header row and reads
  // far more reliably (short common words survive OCR); it's specific enough
  // to this table to be a safe additional trigger.
  const TABLE_MARKER = /Comparative\s+Usage\s+Information|Days\s+.{0,20}Avg\s+Temp/i;
  const TABLE_RESUME_RE = new RegExp(
    '(?:[0-9,]+[.:][0-9]{2,}\\s*k[Ww]h?\\s+at\\s+\\$)' + // qty tightly bound to "kWh/kW at $"
      '|(?:k[Ww]h?\\s+at\\s+\\$)' + // bare "kWh/kW at $" (qty lives elsewhere in the block)
      '|(?:(?:ECA|EER|PTS|TD[CG]|R[kK]VA|Cust(?:omer)?|Fac(?:ilities)?|Demand|Energy)[\\s.]+' +
      '(?:Ch[gaq9]|C[HhNn][Gg]|Gh[gq9]))', // a new charge keyword starting on this line
    'i',
  );
  const _cleanTableWindowLine = (line) => {
    const rm = line.match(TABLE_RESUME_RE);
    if (rm) return line.slice(rm.index);
    if (!/\$/.test(line)) return ''; // pure table-noise row -- nothing usable, drop it
    return line; // has a $ but no recognized resume trigger -- leave untouched (fail safe)
  };
  // ── Blended-rate helper for multi-segment (ECA changeover / on-peak+tiered) charges ──
  // A charge with 2+ parts (rate-changeover mid-bill, or on-peak/tiered merge) must report
  // a single representative rate that's consistent with aggComputed/aggQty -- NOT the first
  // segment's rate. Fixes TDCRate/FacilitiesRate/DemandRate/RkVARate/ECARate/OnPeakRate/
  // OffPeakRate shipping the wrong (first-segment-only) rate on changeover bills.
  // - kWh charges: parts SUM to the period total, so qty-weighted avg = aggComputed/aggQty
  //   (same math _wavg does downstream -- this makes xRate's own .rate agree with it).
  // - kW charges: parts are NOT additive (each segment reports the same peak kW at a
  //   different rate for part of the billing period), so blend by DAYS using each part's
  //   prorationNum/prorationDen fraction. Falls back to computed/qty if proration data
  //   is missing on any part.
  const _blendRate = (parts, isKwh, aggQty, aggComputed) => {
    if (!parts.length) return null;
    // Single-part charge (the overwhelming majority of bills — no rate changeover):
    // return the EXACT parsed rate untouched. computed/qty would reintroduce the
    // cents-level rounding baked into `computed` (Math.round(...*100)/100) as noise
    // on the rate itself (e.g. 0.01521 -> 0.015209511...) even though there's only
    // one segment to "blend." Single-segment bills must be byte-identical pre/post fix.
    if (parts.length === 1) return parts[0].rate;
    if (isKwh) {
      return aggQty > 0 ? aggComputed / aggQty : parts[0].rate;
    }
    const hasProration = parts.every((p) => p.prorationNum != null && p.prorationDen);
    if (hasProration) {
      let wSum = 0,
        wRateSum = 0;
      for (const p of parts) {
        const w = p.prorationNum / p.prorationDen;
        wSum += w;
        wRateSum += p.rate * w;
      }
      return wSum > 0 ? wRateSum / wSum : parts[0].rate;
    }
    return aggQty > 0 ? aggComputed / aggQty : parts[0].rate;
  };
  // ── Rate extraction: captures rate, quantity, AND OCR'd charge from each charge line ──
  // Utility E charge lines: "[keyword] [qty] kW/kWh at $[rate] per kW/kWh ... $[charge]"
  // Returns {qty, rate, unit, computed, parts[]} or null
  // Each part: {qty, rate, unit, computed, ocrCharge}
  const xRate = (keyword, excludeRe, enableTableBleedFix) => {
    let lines = tc.split('\n');
    if (enableTableBleedFix) {
      lines = lines.slice();
      for (let li = 0; li < lines.length; li++) {
        if (TABLE_MARKER.test(lines[li])) {
          for (let w = li; w < Math.min(li + 5, lines.length); w++) {
            lines[w] = _cleanTableWindowLine(lines[w]);
          }
        }
      }
    }
    const results = [];
    for (let i = 0; i < lines.length; i++) {
      if (!new RegExp(keyword, 'i').test(lines[i])) continue;
      if (excludeRe && excludeRe.test(lines[i])) continue;
      // Look for "qty kW/kWh at $rate" pattern on this line and next few lines
      // Allow stray OCR characters (single digits, punctuation) between qty and unit
      // e.g. "578.7840 3\nKW at $2.68601" → block becomes "578.7840 3 KW at $2.68601"
      // Also handle chart Y-axis numbers between "at" and the actual rate:
      // e.g. "27,170.0880 kWh at 140000 — $0.07299 per kWh" → skip 140000, use $0.07299
      // IMPORTANT: Stop block when the NEXT line starts a new charge (RkVA/TDC/etc).
      // NEXT_CHG_LINE is line-anchored — a continuation line containing "$0.03288 per
      // kWh" won't match (it starts with chart numbers or garbage, not a charge name),
      // but a line that starts with "RkVA Chg ..." or "TDC Chg ..." will match and
      // stop the block so off-peak rate extraction can't bleed into it.
      const blockLines = [lines[i]];
      for (let bi = i + 1; bi < Math.min(i + 4, lines.length); bi++) {
        const chgMatch = lines[bi].match(NEXT_CHG_LINE);
        if (chgMatch) {
          // Line contains a new charge keyword. Include content BEFORE the keyword
          // (e.g., "$3,547.44 RkVA Chg..." → keep "$3,547.44 " for previous charge)
          const prefixEnd = lines[bi].indexOf(chgMatch[0]);
          if (prefixEnd > 0) {
            blockLines.push(lines[bi].substring(0, prefixEnd));
          }
          break;
        }
        blockLines.push(lines[bi]);
      }
      const block = blockLines.join(' ');
      // Qty pattern: accept either `.` or `:` as the decimal separator. Tesseract
      // occasionally misreads `113,763.4729` as `113,763:4729` when the dot pixel
      // is near a tall character above it, and before this fallback the regex
      // silently dropped the entire rate part (e.g. the second tier of a seasonal
      // ECA charge), leaving `_rates.ECACharge` missing half the total.
      const QTY_RE = '([0-9,]+[.:][0-9]{2,}|[0-9]{1,3}(?:,[0-9]{3})+,[0-9]{4,})';
      // Gap between qty and unit: allow up to ~40 chars of OCR garbage (stray letters,
      // chart Y-axis numbers, padded whitespace, line-break artifacts). Real data has
      // just whitespace, but degraded OCR injects characters like
      // "475.5360                        i\nKW at $2.68601" (24 spaces + stray 'i' +
      // newline-as-space = 26 chars). 40 leaves headroom for worse cases without
      // risking a cross-charge match, since xRate's block is already bounded to 4 lines
      // and stops on NEXT_CHG_LINE.
      const GAP = '[\\u0000-\\uFFFF]{0,40}?';
      // Pattern priority: try kWh patterns first to avoid cross-charge aliasing.
      // When Off-Peak kWh rate has junk between "at" and "$", the direct pattern
      // can match a kW rate from RkVA/TDC that got included in the block. By
      // trying kWh-specific patterns first, we correctly match the kWh charge.
      let rateM = null;
      // 1. kWh with junk + "per kWh" confirmation (most reliable for Energy charges)
      rateM = block.match(
        new RegExp(
          QTY_RE + GAP + 'k([Ww]h)[ \\t]+at[ \\t]+[\\u0000-\\uFFFF]*?[$]([0-9,.]+)[ \\t]*p[eo]r[ \\t]+k[Ww]h',
          'i',
        ),
      );
      // 2. kWh direct (no junk between at and $)
      if (!rateM) {
        rateM = block.match(new RegExp(QTY_RE + GAP + 'k([Ww]h)[ \\t]+at[ \\t]+[$]([0-9,.]+)', 'i'));
      }
      // 3. kW with junk + "per kW" confirmation (for demand charges)
      if (!rateM) {
        rateM = block.match(
          new RegExp(
            QTY_RE + GAP + 'k([Ww])[ \\t]+at[ \\t]+[\\u0000-\\uFFFF]*?[$]([0-9,.]+)[ \\t]*p[eo]r[ \\t]+k[Ww]',
            'i',
          ),
        );
      }
      // 4. kW direct (no junk)
      if (!rateM) {
        rateM = block.match(new RegExp(QTY_RE + GAP + 'k([Ww])[ \\t]+at[ \\t]+[$]([0-9,.]+)', 'i'));
      }
      // 5. Last resort: any unit with junk (no "per" required)
      if (!rateM) {
        rateM = block.match(new RegExp(QTY_RE + GAP + 'k([Ww]h?)[ \\t]+at[\\u0000-\\uFFFF]*?[$]([0-9,.]+)', 'i'));
      }
      if (rateM) {
        // Normalize `:` → `.` so `113,763:4729` parses as `113763.4729`.
        // Also fix OCR misread decimal-as-comma: `107,890,4880` → `107890.4880`
        // Only apply when there's NO real decimal point already in the string —
        // if a period exists, all commas are thousands separators.
        let qtyStr = rateM[1].replace(':', '.');
        const hasDot = qtyStr.includes('.');
        const lastSep = qtyStr.lastIndexOf(',');
        if (!hasDot && lastSep >= 0 && qtyStr.length - lastSep - 1 >= 4) {
          qtyStr = qtyStr.slice(0, lastSep).replace(/,/g, '') + '.' + qtyStr.slice(lastSep + 1);
        } else {
          qtyStr = qtyStr.replace(/,/g, '');
        }
        const qty = parseFloat(qtyStr);
        const rate = parseFloat(rateM[3].replace(/,/g, ''));
        const unit = 'k' + rateM[2];
        // Sanity: Utility E rates are < $100/kW and < $1/kWh. Values like 70000 or 140000
        // are chart Y-axis numbers merged into charge lines by PDF text extraction.
        const isKwh = unit.toLowerCase().includes('h');
        const maxRate = isKwh ? 1 : 100; // kWh < $1, kW < $100
        // Tight qty ceiling: kW almost never exceeds 9,999.9999; kWh almost never exceeds 999,999.9999
        // for a single charge line on a monthly bill. Anything larger is OCR garble or chart Y-axis.
        const maxQty = isKwh ? 1000000 : 10000;
        let adjRate = rate;
        // Fix OCR-dropped decimal: $2079 → $2.079, $3069 → $3.069
        if (adjRate >= maxRate && !isKwh) {
          // Try inserting decimal after first digit
          const rStr = rateM[3].replace(/,/g, '');
          const fixed = rStr[0] + '.' + rStr.slice(1);
          const fixedRate = parseFloat(fixed);
          if (fixedRate > 0 && fixedRate < maxRate) adjRate = fixedRate;
        }
        // Sanity: qty × rate should be in the ballpark of the OCR charge.
        // If computed is < 1% of the OCR charge, the qty was likely garbled
        // (e.g. 15.06 instead of 15,060 — parsed comma as decimal).
        // Use the same per-line getAmt() lookup as the ocrCharge capture below
        // (not a block-final `$...$` scrape) so this compares against THIS
        // charge's own dollar amount. The block can absorb a following non-"Chg"
        // adjustment line (e.g. "Tax exempt delivery cost from bill ... $2,271.15")
        // that doesn't trip NEXT_CHG_LINE; a block-final regex would grab that much
        // larger unrelated amount instead of the target charge's own (e.g. RkVA's
        // $74.35), fail the ratio, and discard an otherwise-correct rate parse.
        let _lineOcrCharge = getAmt(lines[i]);
        if (_lineOcrCharge === null) {
          // Check next few lines for the charge amount (this is the ocrCharge of the part below). A next
          // line that starts another charge (CHG_STOP) is never this charge's amount: only the text before
          // that label may carry it ("$3,547.44 RkVA Chg ..." merged by the text layer). 2026-10-19: the
          // amount was taken before the stop test, so an On Pk Win line whose amount OCR lost took the
          // $38.35 of the Off Pk Sum line under it and the two-part sum wrote 49.58 for 17.72.
          for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
            const _stop = lines[j].match(CHG_STOP);
            _lineOcrCharge = getAmt(_stop ? lines[j].slice(0, _stop.index) : lines[j]);
            if (_lineOcrCharge !== null || _stop) break;
          }
        }
        const _ocrChargeVal = _lineOcrCharge || 0;
        const _computedCheck = qty * adjRate;
        const _qtyChargeRatioOk = !_ocrChargeVal || _ocrChargeVal < 1 || _computedCheck / _ocrChargeVal > 0.01;
        if (
          !isNaN(qty) &&
          !isNaN(adjRate) &&
          adjRate >= 0 &&
          adjRate < maxRate &&
          qty > 0 &&
          qty < maxQty &&
          _qtyChargeRatioOk
        ) {
          // Detect proration: "(for N of Y days)" applies a fraction to the computed charge.
          // Example: 304.2 kW × $11.683 × (29/31) = $3,324.68. Parens may be garbled by OCR.
          // STRICTLY kW-only — same rationale as the date-range proration gate below.
          // On Utility E LGS tiered-kWh bills (ECA, EER, PTS, EnergyOn/OffPeak), each part's
          // qty is ALREADY the segment's kWh used, NOT the whole-period kWh. Applying an
          // N/Y day ratio to a segment whose qty was already proportional to the segment's
          // days double-deflates computed (9530.679 × 0.01668 × (2/32) = 9.94 instead of
          // the correct 158.97 for Bill 1 ECA part 0). The Update 77 hotfix gated the
          // date-range branch but missed this "for N of Y days" branch — same fix applies.
          let prorationRatio = 1;
          let prorationNum = null;
          let prorationDen = null;
          // _evgReadProration is the ONE reader of the printed "(for N of Y days)" (OCR gaps and a cut Y tolerated).
          const prRead = isKwh ? null : _evgReadProration(block);
          if (prRead) {
            prorationNum = prRead.num;
            prorationDen = prRead.den; // null when OCR cut the Y: _evgResolveProrationDen sets it from the printed charge
            if (prRead.den) prorationRatio = prRead.num / prRead.den;
          }
          // A date range on a line only names the part-period; it is never a day fraction (Matt, 2026-10-20):
          // every line is its own printed qty x its own printed rate. Only the printed "(for N of Y days)" above is read.
          // OCR'd dollar charge from this line — same value already looked up
          // above for the ratio-sanity check; reuse it instead of re-deriving.
          const ocrCharge = _lineOcrCharge;
          const entry = {
            qty,
            rate: adjRate,
            unit,
            computed: Math.round(qty * adjRate * prorationRatio * 100) / 100,
            ocrCharge,
          };
          if (prorationNum !== null) {
            entry.prorationNum = prorationNum;
            entry.prorationDen = prorationDen;
          }
          // The line's own printed date range (MM-DD-YYYY-MM-DD-YYYY), kept as ISO: the label that sets the
          // line's season on a bill that crosses a season edge (_billSeasonRates, computations/rates.js).
          const lineRangeM = block.match(/\b(\d{2})-(\d{2})-(\d{4})-(\d{2})-(\d{2})-(\d{4})\b/);
          if (lineRangeM) {
            entry.from = lineRangeM[3] + '-' + lineRangeM[1] + '-' + lineRangeM[2];
            entry.to = lineRangeM[6] + '-' + lineRangeM[4] + '-' + lineRangeM[5];
          }
          // A kW line with a date range and no printed fraction: range days / bill days is a CHECK candidate only.
          // _evgResolveProrationDen uses it when the printed charge equals qty x rate x N / Y to the cent and plain
          // qty x rate does not. It is never a source of a corrected value (Matt, 2026-10-21).
          if (lineRangeM && !isKwh && !prRead && numDays > 0) {
            const _rd = calcDays(new Date(entry.from + 'T12:00:00'), new Date(entry.to + 'T12:00:00'), true);
            if (_rd > 0 && _rd <= numDays + 1) {
              entry.rangeNum = _rd;
              entry.rangeDen = numDays;
            }
          }
          results.push(entry);
        }
      }
    }
    if (!results.length) return null;
    _evgResolveProrationDen(results);
    // Aggregate the parts array into a single rate info object.
    // kWh charges: parts represent portions of the same total period (seasonal split,
    // prorated days) and SUM to the full-month kWh.
    // kW charges: parts can represent DIFFERENT per-period kW values on rate changeover or
    // meter change bills. They are NOT additive — each is charged separately at its own
    // rate. The representative "bill period peak" is MAX of parts.
    const aggIsKwh = (results[0].unit || '').toLowerCase().includes('h');
    const aggQty = aggIsKwh ? results.reduce((s, r) => s + r.qty, 0) : Math.max(...results.map((r) => r.qty));
    const aggComputed = results.reduce((s, r) => s + r.computed, 0);
    return {
      qty: aggQty,
      rate: _blendRate(results, aggIsKwh, aggQty, aggComputed),
      unit: results[0].unit,
      computed: aggComputed,
      parts: results,
    };
  };
  // ─────────────────────────────────────────────────────────────────────────────

  // ── Billing period (OCR-tolerant) ── one reader: _evgServicePeriod (a cut end year is completed there)
  const _svc = _evgServicePeriod(t);
  // NumberOfDays is set below from the meter read dates (_evgNumberOfDays), once the meter row is read.
  let numDays = null;

  // ── Meter read table (supports multi-row: meter changes and solar net metering) ──
  // Format: StartDate EndDate Days EndRead(-) StartRead(=) Diff (x)Mult (=)kWhUsed KWUsed RKVAUsed
  // Groups: [1]StartDate [2]EndDate [3]Days [4]EndRead [5]StartRead [6]Difference [7]Mult [8]kWhUsed [9]KWUsed [10]RKVAUsed
  // Pre-normalize OCR junk to spaces (1:1 char replacement, preserves length) and colons→commas.
  // The separator is [^\S\n]+ (whitespace EXCLUDING newline) so a single meter row must live on
  // one line — prevents the regex from chaining numeric tokens across lines and matching things
  // like the barcode digits at the bottom of each bill page. Unambiguous quantifiers also avoid
  // Firefox "too much recursion" from catastrophic backtracking.
  const _meterT = _evgRepairMeterDecimals(t.replace(/[^\d\s+\-./,:\n]/g, ' ').replace(/:/g, ','));
  // Date pattern supports MM/DD (with optional slash) and 3-5 digit OCR garble like "12001" → "12/01"
  // PER-COLUMN TOLERANCE (cef419c0): groups 4-10 (EndRead, StartRead, Difference, Mult, kWhUsed,
  // KWUsed, RKVAUsed) each use `(?:(CLEAN_NUMBER)|\S+)` instead of a bare mandatory numeric group.
  // Previously every data column was a single hard-required capture chained in one sequential
  // match, so ONE OCR-garbled token anywhere in the row (a stray char surviving the pre-normalize
  // pass, e.g. a stray '/' or extra '.') made the ENTIRE row fail to match — nulling every column
  // on that line, including on a second/third row of a multi-meter (meter change / solar) bill.
  // Now each column independently captures a clean number when the token parses, or silently
  // yields undefined (→ null downstream) for ONLY that column when it doesn't — the token is still
  // consumed positionally (via \S+) so later columns on the same row stay aligned.
  // Group 3 (Days) uses a BOUNDED per-column tolerance (fix, was a bare mandatory `(\d+)`): a bill
  // can OCR-garble Days into a non-numeric token (e.g. "ES") while every other column on the line is
  // perfectly legible. Days was previously part of the "row anchor" along with the two dates, so a
  // garbled Days token failed the anchor match and nulled the ENTIRE row — the exact per-column-
  // isolation failure the cef419c0 rewrite was meant to prevent, just one column earlier than
  // intended. Days is never read out of meterRow downstream for Utility E (NumberOfDays is computed
  // separately from the billing-period dates above), so tolerating a garbled token here is safe.
  // Unlike groups 4-10, Days' fallback is bounded to `\S{1,4}` (not unbounded `\S+`) and the whole
  // group is optional (trailing `?`): the pre-normalize pass (`_meterT` above) replaces every OCR
  // letter with a SPACE, so a fully-alphabetic garble like "ES" doesn't survive as a token at all —
  // it collapses into the surrounding whitespace, leaving NOTHING between the second date and
  // EndRead. An unbounded `\S+` fallback would then greedily consume the real EndRead token itself
  // (it's the next non-whitespace run) as if it were Days, shifting every remaining column left by
  // one — reproducing the exact "one garbled token nulls its neighbors" failure this whole per-
  // column design exists to prevent, just via a different mechanism. Bounding the fallback to 4
  // chars means it can never reach far enough to swallow a real value token (meter reads are always
  // 6+ chars with the decimal point), so when Days has genuinely vanished, both alternatives fail at
  // every length and the optional group correctly matches zero-width, leaving EndRead's own pattern
  // to match starting at the right position. The two dates (groups 1-2) remain the strict/required
  // anchor.
  const _meterRe =
    /(?<![\d/.,])(\d{1,2}\/?\d{1,3})[^\S\n]+(\d{1,2}\/?\d{1,3})[^\S\n]+(?:(\d+)|\S{1,4})?[^\S\n]+[-+]?[^\S\n]*(?:([\d,]+(?:\.\d+)?)|\S+)[^\S\n]+[-+]?[^\S\n]*(?:([\d,]+(?:\.\d+)?)|\S+)[^\S\n]+[-+]?[^\S\n]*(?:([\d,]+(?:\.\d+)?)|\S+)[^\S\n]+[-+]?[^\S\n]*(?:([\d,.]+)|\S+)[^\S\n]+[-+]?[^\S\n]*(?:([\d,]+(?:\.\d+)?)|\S+)[^\S\n]+(?:([\d,.]+)|\S+)(?:[^\S\n]+(?:([\d,.]+)|\S+))?/g;
  // ── TABLE-BLEED GUARD (perf fix, 020084cb) ──
  // _meterRe chains 7 consecutive `(?:(NUM)|\S+)` alternations to parse one clean meter-
  // read row. On some bills (confirmed: LHS acct 1000001 09/28-10/27/2025; bes-mb-
  // field-house acct 1000002 04/08-05/07/2026) the "Comparative Usage Information"
  // table's OCR-garbled bar-chart/legend text survives the letter-strip pre-normalize
  // above and superficially resembles a partial meter row (short digit/dash/degree-
  // symbol tokens), sending the regex into catastrophic backtracking (measured up to
  // 275s on a single bill — see dashboardlogic.md for the CPU profile). Reuses the SAME
  // TABLE_MARKER + 5-line-window pattern already proven safe for xRate's table-bleed
  // fix above (line 2056/2109-2119) instead of inventing a new heuristic: space-fill
  // (never remove — length must stay 1:1 char-aligned with `t`, see the comment at
  // _meterT above and at the page-marker/address lookup ~line 2950 that depends on it)
  // every line within 5 lines of a "Comparative Usage Information" / "Days ... Avg
  // Temp" marker in a SEPARATE scan-only copy of _meterT, so _meterRe never attempts a
  // match starting inside that table's text at all. In every fixture checked (see
  // dashboardlogic.md for the full-corpus zero-diff sweep) the real "Start/End Read
  // Date" meter-row table sits 12+ lines away from this marker — well outside the
  // blanked window — so no genuine meter row is ever touched. `_meterT` itself
  // (unblanked) is deliberately left untouched and still used by the zero-row fallback
  // below (line ~2508), which was measured NOT to be part of the pathological backtrack
  // and already has its own independent bounds (8KB length cap, 300-attempt cap,
  // arithmetic-checksum acceptance).
  const _meterTScanLines = _meterT.split('\n');
  const _origLinesForGuard = t.split('\n');
  for (let _gli = 0; _gli < _origLinesForGuard.length; _gli++) {
    if (TABLE_MARKER.test(_origLinesForGuard[_gli])) {
      for (let _gw = _gli; _gw < Math.min(_gli + 5, _meterTScanLines.length); _gw++) {
        _meterTScanLines[_gw] = ' '.repeat(_meterTScanLines[_gw].length);
      }
    }
  }
  const _meterTScan = _meterTScanLines.join('\n');
  const _meterRowsRaw = [];
  let _mm;
  while ((_mm = _meterRe.exec(_meterTScan)) !== null) _meterRowsRaw.push(_mm);

  // Normalize meter row date fields (groups 1 & 2) to MM/DD format
  // OCR commonly reads "/" as "0", so 12/01 → 12001, 9/28 → 9028
  const _normMeterDate = (s) => {
    if (!s) return s;
    if (s.includes('/')) {
      // Already has slash — just pad: "1/28" → "01/28"
      const [m, d] = s.split('/');
      return m.padStart(2, '0') + '/' + d.padStart(2, '0');
    }
    // No slash — OCR read the "/" as "0" or dropped it entirely
    // Try all valid MM/DD splits and pick the one with valid month+day
    const len = s.length;
    const candidates = [];
    if (len === 5) {
      // Most common: "12001" = 12 + garbled_slash + 01
      candidates.push([s.slice(0, 2), s.slice(3)]); // MM + 0 + DD (slash→0)
      candidates.push([s.slice(0, 1), s.slice(2)]); // M + 0 + DD  (e.g. 9028 won't hit here, handled by len===4)
    }
    if (len === 4) {
      // "1028" = 10/28 (slash dropped) OR "9028" = 9 + 0(garbled/) + 28
      candidates.push([s.slice(0, 2), s.slice(2)]); // MM/DD slash dropped
      candidates.push([s.slice(0, 1), s.slice(2)]); // M + 0(garbled/) + DD
    }
    if (len === 3) {
      // "128" = 1/28 (slash dropped)
      candidates.push([s.slice(0, 1), s.slice(1)]);
    }
    for (const [mStr, dStr] of candidates) {
      const mo = parseInt(mStr, 10),
        dy = parseInt(dStr, 10);
      if (mo >= 1 && mo <= 12 && dy >= 1 && dy <= 31) {
        return String(mo).padStart(2, '0') + '/' + String(dy).padStart(2, '0');
      }
    }
    return s; // can't parse, leave as-is
  };
  const _isValidMeterDate = (s) => /^\d{2}\/\d{2}$/.test(_normMeterDate(s));
  const _meterRows = [];
  for (const row of _meterRowsRaw) {
    if (_isValidMeterDate(row[1]) && _isValidMeterDate(row[2])) {
      row[1] = _normMeterDate(row[1]);
      row[2] = _normMeterDate(row[2]);
      _meterRows.push(row);
    } else {
      const retryStart = row.index + row[1].length;
      _meterRe.lastIndex = retryStart;
      let _retry;
      while ((_retry = _meterRe.exec(_meterTScan)) !== null) {
        if (_retry.index >= row.index + row[0].length) break;
        if (_isValidMeterDate(_retry[1]) && _isValidMeterDate(_retry[2])) {
          _retry[1] = _normMeterDate(_retry[1]);
          _retry[2] = _normMeterDate(_retry[2]);
          _meterRows.push(_retry);
          break;
        }
        _meterRe.lastIndex = _retry.index + _retry[1].length;
      }
    }
  }

  // ── ZERO-ROW FALLBACK: recover a meter row whose BOTH date columns are unrecoverable ──
  // The primary _meterRe above intentionally keeps the two leading date columns as a strict,
  // non-optional anchor (see the comment above _meterRe) — loosening them directly would risk
  // matching unrelated numeric content elsewhere in the bill (e.g. a charge-breakdown table),
  // since groups 4-10 already tolerate almost any token via their \S+ fallback; the dates are
  // what actually protects against a false-positive row match today. But a bill can garble
  // BOTH date tokens past any digit-substitution recovery (e.g. "40s"/"oss" for "04/09"/
  // "05/08" — Field House, April 2026 electric bill, acct 1000003) while every remaining
  // column — Days, EndRead, StartRead, Difference, Multiplier, kWhUsed, KWUsed, RKVAUsed —
  // reads perfectly. The strict primary regex correctly refuses to match that line at all, so
  // those numeric reads are silently lost. Recover them here, but ONLY when the primary pass
  // found ZERO rows anywhere in the bill — this fallback can never fire on, and therefore can
  // never regress, any bill that already has at least one strictly-anchored row (every bill in
  // the existing 37-file reference corpus and every harness fixture). Because there is no date
  // anchor to rely on for false-positive protection here, a candidate line is additionally
  // REQUIRED to satisfy the row's own arithmetic identity — EndRead-StartRead≈Difference
  // (tolerating the same missing-decimal insertion the recovery pass below applies) or
  // Difference×Multiplier≈kWhUsed — before it is accepted. An unrelated line (a barcode digit
  // run, a charge-breakdown row) has no reason to satisfy that identity; that check is what
  // actually protects against false positives here, not the date shape.
  // Bounded to a single bill/page's worth of text (~8KB — real single-bill OCR pages in the
  // reference corpus run 2-4KB; this is called once per already-isolated bill section, never
  // on a whole multi-page combined document, but the length guard is kept as a hard backstop
  // regardless) and to at most 300 candidate-line attempts, so a worst-case document can never
  // turn this into a multi-second scan — measured against the 47-bill and 33-bill harness
  // fixtures after adding this guard (see dashboardlogic entry for this fix).
  if (_meterRows.length === 0 && _meterT.length < 8000) {
    // Leading-token budget widened 2 -> 3 (Client A digit-repair Group 3, account
    // 1000005, 01/29-03/02/2026 bill): a badly garbled date pair ("© ois0 os03") can
    // fragment into FOUR stray tokens after the letter-strip pre-normalize (e.g. "0",
    // "03", "00", "32") before the real EndRead/StartRead/.../RKVAUsed run of clean
    // numbers begins — one more than the previous budget (2 generic + 1 optional Days
    // digit-group = 3) tolerated. Still fully protected by the arithmetic-identity
    // requirement below (readsChecksum/kwhChecksum) — widening the leading-token
    // tolerance cannot by itself manufacture a false-positive row match.
    const _meterReLoose =
      /^[^\S\n]*(?:\S{1,6}[^\S\n]+){0,3}(?:\d{1,3}[^\S\n]+)?([\d,]+(?:\.\d+)?)[^\S\n]+([\d,]+(?:\.\d+)?)[^\S\n]+([\d,]+(?:\.\d+)?)[^\S\n]+([\d,]+(?:\.\d+)?)[^\S\n]+([\d,]+(?:\.\d+)?)(?:[^\S\n]+([\d,.]+))?(?:[^\S\n]+([\d,.]+))?(?:[^\S\n]+\S{1,4})?[^\S\n]*$/gm;
    // One short stray token may follow the RKVA column (a scan reads a mark printed right of the table as "5%" or "[24");
    // the arithmetic checks below still gate the row.
    let _lm;
    let _looseAttempts = 0;
    while ((_lm = _meterReLoose.exec(_meterT)) !== null && _looseAttempts < 300) {
      _looseAttempts++;
      const _insertDecimal4L = (s) => {
        if (!s || s.includes('.')) return s;
        const digits = s.replace(/,/g, '');
        if (!/^\d+$/.test(digits) || digits.length < 7 || digits.length > 9) return s;
        return digits.slice(0, -4) + '.' + digits.slice(-4);
      };
      const endL = parseBillNumber(_insertDecimal4L(_lm[1]));
      const startL = parseBillNumber(_insertDecimal4L(_lm[2]));
      const diffL = parseBillNumber(_lm[3]);
      const multL = parseBillNumber(_lm[4]);
      const kwhL = parseBillNumber(_lm[5]);
      if (endL <= 0 || startL <= 0 || diffL <= 0 || multL <= 0) continue;
      const readsChecksum = Math.abs(endL - startL - diffL) < 0.5;
      const kwhChecksum = kwhL > 0 && Math.abs(diffL * multL - kwhL) < 1;
      if (!readsChecksum && !kwhChecksum) continue; // no evidence this is a real meter row — skip
      const fakeRow = [
        _lm[0],
        null,
        null,
        null,
        _lm[1],
        _lm[2],
        _lm[3],
        _lm[4],
        _lm[5],
        _lm[6] || null,
        _lm[7] || null,
      ];
      fakeRow.index = _lm.index;
      _meterRows.push(fakeRow);
    }
  }

  // ── OCR DIGIT CORRECTION ENGINE ──
  // Tesseract frequently confuses 0↔6↔8↔3 (round digits) and occasionally 1↔7, 5↔6.
  // The meter table has built-in checksums: EndRead - StartRead = Difference, Diff × Mult = kWhUsed.
  // When these don't match, try single-digit substitutions on the reads to find a value that satisfies.
  // Full confusable digit map — OCR confuses round digits (0,3,6,8,9) and stroke digits (1,4,5,7)
  const _CONFUSABLE = {
    0: ['6', '8', '3', '9'],
    1: ['7', '4', '9'],
    2: ['7', '3'],
    3: ['8', '0', '6', '5'],
    4: ['1', '9'],
    5: ['6', '3', '8'],
    6: ['0', '8', '5', '9'],
    7: ['1', '2'],
    8: ['0', '6', '3', '9', '5'],
    9: ['8', '0', '4', '6'],
  };
  function _reconcileNumber(ocrStr, targetVal, maxPositions) {
    // Generalizes single-digit substitution to up to `maxPositions` simultaneous confusable-digit
    // substitutions. A single OCR-garbled column can have more than one misread digit (e.g. two
    // stray strokes in "0800" that should read "9590") — the original single-digit-only version of
    // this function couldn't recover those, silently leaving the field wrong. Still format-strict:
    // only accepts a fix when the corrected value has the EXACT same digit count/decimal-place
    // layout as the OCR'd string (no digit insertion/deletion — that's a different failure mode,
    // not a misread) AND every differing digit position is a plausible OCR confusion per
    // _CONFUSABLE (guards against blindly overwriting a correctly-read value with the arithmetic
    // target). Returns the corrected string (comma-stripped, matching the old _tryDigitFix
    // contract) or null if no plausible fix was found.
    if (ocrStr == null || !isFinite(targetVal)) return null;
    const digitsOnly = ocrStr.replace(/,/g, '');
    const dotIdx = digitsOnly.indexOf('.');
    const decimals = dotIdx === -1 ? 0 : digitsOnly.length - dotIdx - 1;
    let targetStr = decimals > 0 ? targetVal.toFixed(decimals) : String(Math.round(targetVal));
    // FIX (2026-08-24, Client A visual audit bug #5/#8): this used to left-pad a shorter
    // arithmetic target with a leading zero so a "stray leading digit" could be treated as a
    // plausible single-digit substitution. That is unsound: the digit-count MISMATCH this
    // branch exists to paper over is exactly as likely to mean "the arithmetic TARGET is wrong
    // because a SIBLING column (EndRead/StartRead/Difference/kWh) was itself OCR-garbled" as it
    // is to mean "this OCR string genuinely has a spurious extra leading digit." On the
    // Maintenance Bldg April 2026 bill (account 1000002) it was the former: EndRead's raw
    // OCR ("B4,784.6376") lost its leading 8 to a letter-for-digit misread earlier in the
    // pipeline, which made the row's own checksum target one digit short — and this padding
    // branch then rewrote the ALREADY-CORRECT StartRead ("84,385.0790", matching the printed
    // bill exactly) down to "04385.0790" to chase that corrupted target. Enforcing the EXACT
    // digit-count match this function's own header comment already promises ("no digit
    // insertion/deletion — that's a different failure mode, not a misread") means a length
    // mismatch is now always rejected here, never silently patched over. A genuinely missing
    // leading digit is instead recovered structurally, with its own explicit evidence
    // (sibling-column digit-count comparison), by the MISSING-LEADING-DIGIT RECOVERY pass below.
    if (targetStr.length !== digitsOnly.length) return null; // digit count mismatch — not a simple misread
    const diffPositions = [];
    for (let i = 0; i < digitsOnly.length; i++) {
      if (digitsOnly[i] === targetStr[i]) continue;
      if (digitsOnly[i] === '.' || targetStr[i] === '.') return null; // decimal point moved — reject
      const orig = digitsOnly[i],
        want = targetStr[i];
      const plausible = (_CONFUSABLE[orig] || []).includes(want) || (_CONFUSABLE[want] || []).includes(orig);
      if (!plausible) return null;
      diffPositions.push(i);
    }
    if (diffPositions.length === 0 || diffPositions.length > maxPositions) return null;
    // Rebuild the corrected string against the ORIGINAL (comma-containing) string so the
    // substitution lands on the right character even though positions above were computed
    // against the comma-stripped digit string.
    let digitIdx = 0;
    let fixed = '';
    for (let j = 0; j < ocrStr.length; j++) {
      if (ocrStr[j] === ',') continue; // comma has no slot in digitsOnly — skip without advancing digitIdx
      fixed += diffPositions.includes(digitIdx) ? targetStr[digitIdx] : ocrStr[j];
      digitIdx++;
    }
    return fixed;
  }
  // Number of digit positions where the OCR string differs from a target number written with the
  // same decimals. Returns Infinity when the digit counts differ (not a plain digit misread).
  function _digitsDiffering(ocrStr, targetVal) {
    if (ocrStr == null || !isFinite(targetVal)) return Infinity;
    const digitsOnly = String(ocrStr).replace(/,/g, '');
    const dotIdx = digitsOnly.indexOf('.');
    const decimals = dotIdx === -1 ? 0 : digitsOnly.length - dotIdx - 1;
    const targetStr = decimals > 0 ? targetVal.toFixed(decimals) : String(Math.round(targetVal));
    if (targetStr.length !== digitsOnly.length) return Infinity;
    let n = 0;
    for (let i = 0; i < digitsOnly.length; i++) if (digitsOnly[i] !== targetStr[i]) n++;
    return n;
  }
  // Enumerates every SINGLE plausible confusable-digit substitution of `ocrStr` (added
  // 2026-08-24, Client A visual audit bug #8, for the joint EndRead/StartRead recovery tier
  // below). Unlike _reconcileNumber, this does not test against one arithmetic target — it
  // returns the whole candidate set (comma stripped from output, matching _reconcileNumber's
  // contract) so a caller can search for a pairing that satisfies an identity spanning two
  // independently-garbled columns. Bounded: at most (digit count) x (confusable alternatives
  // per digit, typically 2-5) candidates, so a 10-character read produces well under 50.
  function _singleDigitCandidates(ocrStr) {
    if (!ocrStr) return [];
    const digitsOnly = ocrStr.replace(/,/g, '');
    const out = [];
    for (let i = 0; i < digitsOnly.length; i++) {
      const ch = digitsOnly[i];
      if (ch === '.') continue;
      const opts = new Set(_CONFUSABLE[ch] || []);
      for (const k of Object.keys(_CONFUSABLE)) {
        if (_CONFUSABLE[k].includes(ch)) opts.add(k);
      }
      opts.delete(ch);
      for (const rep of opts) {
        let digitIdx = 0;
        let rebuilt = '';
        for (let j = 0; j < ocrStr.length; j++) {
          if (ocrStr[j] === ',') continue;
          rebuilt += digitIdx === i ? rep : ocrStr[j];
          digitIdx++;
        }
        const val = parseFloat(rebuilt);
        if (isFinite(val)) out.push({ str: rebuilt, val });
      }
    }
    return out;
  }
  // Normalize OCR artifacts in meter row numeric fields (colons → commas, strip non-numeric junk)
  for (const row of _meterRows) {
    for (let gi = 4; gi <= 10; gi++) {
      if (row[gi]) row[gi] = row[gi].replace(/:/g, ',');
    }
    // MISSING-DECIMAL RECOVERY for the KW, RKVA, Difference and kWh columns (backlog 10fc8706,
    // 22db073c). Every value in this table prints with 4 decimals, so a bare run of digits means
    // OCR lost the point (and any comma) and the last 4 digits are the decimals. KW and RKVA
    // have no checksum, so a bare run of 5 to 7 digits is repaired by this rule alone.
    // Difference and kWh have one: Difference x Multiplier = kWh. Their repairs are adopted
    // together, and only when the repaired pair satisfies that product, so a wrong repair cannot
    // pass. (Reads are repaired by the structural recovery below.)
    const _lostPoint = (s, min, max) =>
      /^\d+$/.test(s || '') && s.length >= min && s.length <= max ? s.slice(0, -4) + '.' + s.slice(-4) : null;
    for (const gi of [9, 10]) {
      const fixed = _lostPoint(row[gi], 5, 7);
      if (fixed) row[gi] = fixed;
    }
    // A bill with no RKVA column ends its meter row at KW Used; a stray mark after it ("[3") is read as a RKVA of 3. Every
    // RKVA Used value prints as ###.#### (a lost point leaves 5 or more digits, repaired above), so 1 to 4 bare digits are noise.
    if (row[10] && /^\d{1,4}$/.test(row[10])) row[10] = undefined;
    const _diffFixed = _lostPoint(row[6], 5, 8);
    const _kwhFixed = _lostPoint(row[8], 5, 9);
    if (_diffFixed || _kwhFixed) {
      const dNum = parseBillNumber(_diffFixed || row[6]);
      const kNum = parseBillNumber(_kwhFixed || row[8]);
      if (Math.abs(dNum * parseBillNumber(row[7]) - kNum) < 0.01) {
        if (_diffFixed) {
          row._differenceOriginal = row[6];
          row._fixedDifference = _diffFixed;
          row[6] = _diffFixed;
        }
        if (_kwhFixed) {
          row._kwhUsedOriginal = row[8];
          row[8] = _kwhFixed;
        }
      }
    }
  }
  // ── MISSING-DECIMAL RECOVERY (groups 4/5: EndRead/StartRead) ──
  // Same repair pattern already used for kWhUsed's "Candidate 1b" fallback (~line 2731,
  // "1053648000" -> "105,364.8000"): occasionally the printed decimal point in a meter read
  // OCRs to nothing at all rather than to a misread digit — the token still parses as a
  // clean number (passes the CLEAN_NUMBER branch of _meterRe) but comes back as a bare
  // integer with the decimal simply absent, which is not one of the confusable-digit
  // misreads _reconcileNumber below can fix (that function requires identical digit counts).
  // Every real EndRead/StartRead in the reference corpus prints with exactly 4 decimal digits
  // (see the per-column comment above _meterRe), so a 7-9 digit integer-looking token is a
  // candidate for "insert a decimal 4 digits from the right". Only adopted when it is a
  // STRICT improvement to this row's own EndRead-StartRead=Difference checksum versus
  // leaving the token as a bare integer — protects any bill that legitimately reads as a
  // whole number (that checksum is already near 0 for a real integer read, so inserting a
  // decimal would only make the gap worse and the guard correctly rejects it). Sets the
  // same row._fixedEndRead/_fixedStartRead + *_Original fields Tier 1 below already sets on
  // a digit-substitution fix, so every downstream consumer (StartRead/EndRead result
  // fields, Meter1_/Meter2_, the kWh candidate list, _digitCorrections diagnostics) picks
  // this up with no additional wiring.
  for (const row of _meterRows) {
    const _insertDecimal4 = (s, minDigits = 7) => {
      if (!s || s.includes('.')) return null;
      const digits = s.replace(/,/g, '');
      if (!/^\d+$/.test(digits) || digits.length < minDigits || digits.length > 9) return null;
      return digits.slice(0, -4) + '.' + digits.slice(-4);
    };
    // Difference is End-Start, so its integer part is almost always 1-4 digits (vs
    // EndRead/StartRead's full meter-register length) — same "decimal point OCR'd to
    // nothing" mechanism, narrower length gate (5-8 digits total: 1-4 integer + 4
    // decimal). Client A digit-repair Group 3 (account 1000003, 06/08-07/08/2026):
    // Difference printed as "163577" instead of "16.3577".
    const _insertDecimal4Diff = (s) => {
      if (!s || s.includes('.')) return null;
      const digits = s.replace(/,/g, '');
      if (!/^\d+$/.test(digits) || digits.length < 5 || digits.length > 8) return null;
      return digits.slice(0, -4) + '.' + digits.slice(-4);
    };
    const endCand = _insertDecimal4(row[4]);
    // A StartRead that is a bare 5 or 6 digit run next to an EndRead that lost its point has a
    // short integer part (a new meter reads a single digit before the point). Only the gap check below can adopt it.
    const startCand = _insertDecimal4(row[5], endCand ? 5 : 7);
    const diffCand = _insertDecimal4Diff(row[6]);
    if (!endCand && !startCand) continue;
    const rawEnd = parseBillNumber(row[4]),
      rawStart = parseBillNumber(row[5]),
      rawDiffCol = parseBillNumber(row[6]);
    const candEnd = endCand ? parseFloat(endCand) : rawEnd;
    const candStart = startCand ? parseFloat(startCand) : rawStart;
    // When Difference ALSO lost its decimal point via the same OCR mechanism, the RAW
    // (undecimaled) End/Start/Difference numbers can satisfy End-Start=Difference by
    // pure scale coincidence (all three shifted by the same power of 10 cancels out of
    // the subtraction), which made a strict-improvement check against the raw,
    // still-undecimaled Difference reject the correct decimal insertion outright (rawGap
    // was already 0). Compare against the decimal-corrected Difference candidate when
    // one exists; fall back to the raw column only when Difference already had a real
    // decimal point (nothing to fix there).
    const candDiffCol = diffCand ? parseFloat(diffCand) : rawDiffCol;
    const rawGap = Math.abs(rawEnd - rawStart - rawDiffCol);
    const candGap = Math.abs(candEnd - candStart - candDiffCol);
    // <= (not strict <), with a small float-noise epsilon: the scale-coincidence case
    // above produces candGap === rawGap === 0 in EXACT arithmetic (both are the same
    // true identity at different decimal scales), but floating-point subtraction of the
    // decimal-valued candidates lands a few ULPs off zero (e.g. 2.13e-14) even though the
    // integer-valued raw comparison is exactly 0 — a bare `<=` would still reject the tie
    // on that noise. 1e-6 is far below any real single-cent/single-kWh OCR discrepancy.
    if (candGap <= rawGap + 1e-6) {
      if (endCand) {
        row._fixedEndRead = endCand;
        row._endReadOriginal = row[4].replace(/,/g, '');
      }
      if (startCand) {
        row._fixedStartRead = startCand;
        row._startReadOriginal = row[5].replace(/,/g, '');
      }
      if (diffCand && candDiffCol !== rawDiffCol) {
        row._fixedDifference = diffCand;
        row._differenceOriginal = row[6].replace(/,/g, '');
      }
    }
  }
  // ── MISSING-LEADING-DIGIT RECOVERY (groups 4/5: EndRead/StartRead) ──
  // Added 2026-08-24 (Client A visual audit bug #5/#8) alongside removing the unsound
  // leading-digit-pad branch from _reconcileNumber above. A meter's EndRead and StartRead are
  // the same physical register, read on nearly the same date, so they always share the same
  // integer-digit count (or EndRead has exactly one MORE digit than StartRead, on a genuine
  // meter rollover — never fewer). When OCR drops a leading digit from one of them (e.g. an "8"
  // misread as a letter that a later normalize pass blanks to whitespace — confirmed root cause
  // on the Maint Bldg April 2026 bill, account 1000002: "84,784.6376" OCR'd as "B4,784.6376"
  // then normalized to " 4,784.6376", losing the 8 entirely), that digit-count mismatch against
  // its sibling column IS the missing evidence — restoring the sibling's leading digit(s) is a
  // structural repair (same category as the missing-decimal recovery above), not a digit GUESS,
  // so it does not go through the confusable-digit plausibility gate at all. Like the
  // missing-decimal recovery above, only adopted when it is a STRICT improvement to this row's
  // own EndRead-StartRead≈Difference checksum, so it can never fire on (and never regress) a
  // row where both columns already agree.
  for (const row of _meterRows) {
    if (row._fixedEndRead || row._fixedStartRead) continue; // already structurally repaired above
    const endDigits = (row[4] || '').replace(/,/g, '').split('.')[0];
    const startDigits = (row[5] || '').replace(/,/g, '').split('.')[0];
    if (!endDigits || !startDigits || !/^\d+$/.test(endDigits) || !/^\d+$/.test(startDigits)) continue;
    const rawEnd = parseBillNumber(row[4]),
      rawStart = parseBillNumber(row[5]),
      rawDiffCol = parseBillNumber(row[6]);
    if (rawEnd <= 0 || rawStart <= 0) continue;
    const rawGap = Math.abs(rawEnd - rawStart - rawDiffCol);
    let candEndStr = null,
      candStartStr = null,
      candVal = null;
    if (startDigits.length - endDigits.length === 1) {
      // EndRead is short exactly one leading digit — borrow StartRead's leading digit.
      candEndStr = startDigits[0] + row[4];
      candVal = parseFloat(candEndStr.replace(/,/g, ''));
    } else if (endDigits.length - startDigits.length === 1) {
      // StartRead is short exactly one leading digit — borrow EndRead's leading digit.
      candStartStr = endDigits[0] + row[5];
      candVal = parseFloat(candStartStr.replace(/,/g, ''));
    } else {
      continue; // not a single-digit sibling mismatch — outside this recovery's evidence
    }
    const candEnd = candEndStr ? candVal : rawEnd;
    const candStart = candStartStr ? candVal : rawStart;
    const candGap = Math.abs(candEnd - candStart - rawDiffCol);
    if (candGap < rawGap) {
      if (candEndStr) {
        row._fixedEndRead = candEndStr;
        row._endReadOriginal = row[4].replace(/,/g, '');
      }
      if (candStartStr) {
        row._fixedStartRead = candStartStr;
        row._startReadOriginal = row[5].replace(/,/g, '');
      }
    }
  }
  // Apply checksum-driven reconciliation to meter rows. Two identities hold on a clean row:
  //   (1) EndRead - StartRead = Difference
  //   (2) Difference × Multiplier = kWh Used
  // Tier 1 (restores the pre-regression engine, generalized to multi-digit fixes): when (1)
  // fails but (2) corroborates the raw Difference column, trust Difference and try correcting
  // EndRead or StartRead toward it.
  // Tier 2 (NEW — the actual regression fix): Tier 1 alone assumed Difference itself was always
  // clean, which is not true on this branch's per-column-tolerant regex — Difference is now just
  // as capable of being individually OCR-garbled as any other column. When Tier 1 can't find a
  // plausible EndRead/StartRead fix, try correcting Difference toward kWh÷Multiplier instead, then
  // re-run Tier 1 once more with the corrected Difference as the trusted checksum.
  for (const row of _meterRows) {
    const endR = parseBillNumber(row._fixedEndRead || row[4]),
      startR = parseBillNumber(row._fixedStartRead || row[5]);
    let diff = parseBillNumber(row[6]);
    const mult = parseBillNumber(row[7]),
      kwhUsed = parseBillNumber(row[8]);
    if (endR <= 0 || startR <= 0 || diff <= 0 || mult <= 0) continue;
    // Skip OCR correction for rollover rows — when endR < startR and near a boundary,
    // the "wrong" diff sign is expected; do not attempt digit substitution on these.
    if (endR < startR) {
      const _rvBoundaries = [99999, 999999, 9999999];
      const _isRolloverRow = _rvBoundaries.some((b) => startR > b * 0.9 && endR < b * 0.1);
      if (_isRolloverRow) continue;
    }
    const calcDiff0 = parseFloat((endR - startR).toFixed(4));
    // Self-consistent means within the 0.0005 that every read fix below uses. A gap of 0.001 (one misread digit in the
    // third decimal) is NOT consistent: a difference that is 0.001 in the decimal text is 0.00099999... in floating point, which a "< 0.001" test counted as equal.
    if (Math.abs(calcDiff0 - diff) < 0.0005 + 1e-9) continue; // already self-consistent, nothing to fix

    const _tryFixReads = (trustedDiff) => {
      const diffTimesM = parseFloat((trustedDiff * mult).toFixed(4));
      // TOLERANCE (fix, 2026-08-24, Client A visual audit bug #8): Difference x Multiplier =
      // kWh Used is an EXACT restatement on an Utility E meter-read row, not a rounded rate calc —
      // the bill prints the same number twice (once as "Read Difference", again as "kWh Used")
      // whenever Multiplier is 1.0000, which is the common case. The old `< 1` tolerance was
      // loose enough to accept an OCR-garbled Difference (Maint Bldg Meter 2, raw "558.8080"
      // vs true/kWh-corroborated "558.9090", off by 0.101) as "confirmed," which then let this
      // function corrupt an EndRead that was only one digit off from correct into one that was
      // three digits off. Tightened to match the columns' own 4-decimal precision so a
      // genuinely-wrong Difference is rejected here and left for the kWh-derived correction
      // (Tier 2 below) instead of being trusted to rewrite the reads.
      const kwhMatch = kwhUsed > 0 && Math.abs(diffTimesM - kwhUsed) < 0.01;
      if (!kwhMatch) return false; // can't trust this Difference value, don't touch the reads
      const expectedEnd = parseFloat((startR + trustedDiff).toFixed(4));
      const expectedStart = parseFloat((endR - trustedDiff).toFixed(4));
      let fixedSomething = false;
      if (!row._fixedEndRead && Math.abs(endR - expectedEnd) > 0.0005) {
        const fixedEnd = _reconcileNumber(row[4], expectedEnd, 3);
        if (fixedEnd) {
          row._fixedEndRead = fixedEnd;
          row._endReadOriginal = row[4].replace(/,/g, '');
          fixedSomething = true;
        }
      }
      if (!row._fixedStartRead && Math.abs(startR - expectedStart) > 0.0005) {
        const fixedStart = _reconcileNumber(row[5], expectedStart, 3);
        if (fixedStart) {
          row._fixedStartRead = fixedStart;
          row._startReadOriginal = row[5].replace(/,/g, '');
          fixedSomething = true;
        }
      }
      return fixedSomething;
    };

    const tier1Fixed = _tryFixReads(diff);

    if (!tier1Fixed && kwhUsed > 0) {
      const diffFromKwh = parseFloat((kwhUsed / mult).toFixed(4));
      // Ambiguity guard (backlog 3c56032b). Difference and kWh/Multiplier disagree, so one of the
      // two is misread. Replacing Difference with the kWh value, and then rewriting a read to
      // match it, is only safe when the opposite explanation is NOT also plausible. The opposite
      // explanation: Difference is right, kWh is misread, and one read is misread. It is plausible
      // when kWh differs from Difference x Multiplier in one digit and one read differs from the
      // value Difference implies in one digit. Both explanations then need the same number of
      // one-digit misreads and no column proves which one is true. A read OCR printed correctly
      // must not be rewritten on a guess, so the row stays as printed.
      const _oppositePlausible =
        _digitsDiffering(row[8], parseFloat((diff * mult).toFixed(4))) === 1 &&
        (_digitsDiffering(row[4], parseFloat((startR + diff).toFixed(4))) === 1 ||
          _digitsDiffering(row[5], parseFloat((endR - diff).toFixed(4))) === 1);
      if (Math.abs(diff - diffFromKwh) > 0.0005 && !_oppositePlausible) {
        const fixedDiff = _reconcileNumber(row[6], diffFromKwh, 3);
        if (fixedDiff) {
          row._fixedDifference = fixedDiff;
          row._differenceOriginal = row[6].replace(/,/g, '');
          diff = parseFloat(fixedDiff);
          _tryFixReads(diff);
        }
      }
    }

    // Tier 3: neither the raw Difference nor the kWh-derived Difference reconciled the
    // reads (Tier 1/2 both gave up above). If EndRead/StartRead themselves needed no
    // digit-substitution fix here — either they were already self-consistent going in, or
    // the missing-decimal recovery above already corrected them via a structural (not
    // digit-guess) repair — trust them directly and correct the Difference column toward
    // their own subtraction instead. This only runs after Tier 1/2 have already failed to
    // find a plausible fix in the other two directions, so it never overrides a Difference
    // correction the kWh identity already corroborated (Tier 2), and never fires on a row
    // where the reads themselves are still in question (Tier 1 would have claimed it).
    if (!tier1Fixed && !row._fixedDifference) {
      const trustedDiff2 = parseFloat((endR - startR).toFixed(4));
      if (trustedDiff2 > 0 && Math.abs(diff - trustedDiff2) > 0.0005) {
        const fixedDiff2 = _reconcileNumber(row[6], trustedDiff2, 3);
        if (fixedDiff2) {
          row._fixedDifference = fixedDiff2;
          row._differenceOriginal = row[6].replace(/,/g, '');
        }
      }
    }

    // Tier 4 (added 2026-08-24, Client A visual audit bug #8): EndRead AND StartRead are
    // BOTH individually OCR-garbled by one digit each. Tiers 1-3 only ever hold ONE side fixed
    // (at its raw, possibly-wrong value) while solving for the other, so they never find a fix
    // when both sides need correcting at once — confirmed on Maint Bldg Meter 2 (account
    // 1000002, April 2026): raw EndRead "58,674.0800" (true "58,674.0600") and raw StartRead
    // "58,116.1510" (true "58,115.1510") each need exactly one plausible digit swap, but neither
    // swap alone reconciles against the OTHER column's still-raw value. Only reached once the
    // Difference column is trusted (either it already agreed, or Tier 2/3 already corrected it)
    // and both reads are still untouched — i.e., there is no simpler single-column explanation
    // left. Searches EndRead's single-digit-substitution candidates (bounded, see
    // _singleDigitCandidates) and asks _reconcileNumber to find a single-digit StartRead that
    // pairs with each one to satisfy the trusted Difference exactly; a fix is only adopted when
    // that search returns EXACTLY ONE candidate pair, so an ambiguous row (multiple equally
    // plausible pairings) is left alone rather than guessed.
    if (!row._fixedEndRead && !row._fixedStartRead) {
      const trustedDiffFinal = row._fixedDifference ? parseFloat(row._fixedDifference) : diff;
      const stillOff = trustedDiffFinal > 0 && Math.abs(endR - startR - trustedDiffFinal) > 0.001;
      // Simpler-explanation guard (backlog 3c56032b): if ONE read alone differs from the value the
      // other read and the trusted Difference imply, in one digit (any digit, not only a known OCR
      // confusion), that single misread explains the row with fewer assumptions than two
      // separate misreads. Searching for a pair would then rewrite a read that OCR printed
      // correctly (for example EndRead, to chase a StartRead whose digit swap is not a known
      // confusion). Leave the row as printed.
      const _singleReadExplains =
        stillOff &&
        (_digitsDiffering(row[4], parseFloat((startR + trustedDiffFinal).toFixed(4))) === 1 ||
          _digitsDiffering(row[5], parseFloat((endR - trustedDiffFinal).toFixed(4))) === 1);
      if (stillOff && !_singleReadExplains) {
        const endCands = _singleDigitCandidates(row[4]);
        const pairMatches = [];
        for (const ec of endCands) {
          const neededStart = parseFloat((ec.val - trustedDiffFinal).toFixed(4));
          const fixedStartTry = _reconcileNumber(row[5], neededStart, 1);
          if (fixedStartTry) pairMatches.push({ end: ec.str, start: fixedStartTry });
        }
        if (pairMatches.length === 1) {
          row._fixedEndRead = pairMatches[0].end;
          row._endReadOriginal = row[4].replace(/,/g, '');
          row._fixedStartRead = pairMatches[0].start;
          row._startReadOriginal = row[5].replace(/,/g, '');
        }
      }
      // One read explains the row. Repair it only when it is a known OCR confusion AND the other
      // read could not be repaired the same way. If both could, or neither, the row is ambiguous
      // and stays as printed (a StartRead that differs by a non-confusable digit is left alone).
      if (stillOff && _singleReadExplains) {
        const fixE = _reconcileNumber(row[4], parseFloat((startR + trustedDiffFinal).toFixed(4)), 1);
        const fixS = _reconcileNumber(row[5], parseFloat((endR - trustedDiffFinal).toFixed(4)), 1);
        if (fixE && !fixS) {
          row._fixedEndRead = fixE;
          row._endReadOriginal = row[4].replace(/,/g, '');
        } else if (fixS && !fixE) {
          row._fixedStartRead = fixS;
          row._startReadOriginal = row[5].replace(/,/g, '');
        }
      }
    }
  }
  // MULTIPLIER REPAIR. A meter multiplier is a whole number (1, 40, 160 ...) and the table prints it with the
  // kWh Used column: Difference x Multiplier = kWh Used. When the printed multiplier does not give the printed kWh
  // Used, but kWh Used / Difference is a whole number, that whole number is the multiplier the bill used. It repairs
  // the multiplier only when it differs from the scanned one by ONE confusable digit (6 and 8, 3 and 8 ...) and
  // the kWh Used column then differs from Difference x that multiplier by at most one confusable digit (or not at
  // all). The kWh Used column is then the product. Reads are NOT touched here: the read-chain step decides them.
  for (const row of _meterRows) {
    if (row._fixedMultiplier) continue;
    const diff = parseBillNumber(row._fixedDifference || row[6]);
    const mult = parseBillNumber(row[7]);
    const kwh = parseBillNumber(row[8]);
    if (!(diff > 0 && mult > 0 && kwh > 0) || !row[7] || !row[8]) continue;
    if (Math.abs(parseFloat((diff * mult).toFixed(4)) - kwh) < 0.01) continue; // the printed multiplier already works
    const whole = Math.round(kwh / diff);
    if (!(whole >= 1) || whole === mult || Math.abs(kwh / diff - whole) > 0.001) continue; // not a whole number
    const product = parseFloat((diff * whole).toFixed(4));
    const multTxt = whole.toFixed(4);
    const multFix = _reconcileNumber(row[7], whole, 1);
    if (!multFix || parseFloat(multFix) !== whole) continue;
    const kwhExact = Math.abs(product - kwh) < 0.01;
    if (!kwhExact && !_reconcileNumber(row[8], product, 1)) continue;
    row._multiplierOriginal = row[7].replace(/,/g, '');
    row._fixedMultiplier = multTxt;
    row[7] = multTxt;
    if (!kwhExact) {
      row._kwhUsedOriginal = row[8];
      row[8] = product.toFixed(4);
    }
  }
  // kWh Used for one meter row, for the multi-meter sum and the per-meter fields. The kWh Used
  // column is used as printed unless Difference x Multiplier differs from it by a plausible digit
  // misread. Then the column is replaced by the product only when the row proves it:
  //  - EndRead - StartRead agrees with Difference (two independent witnesses), or
  //  - a read is misprinted, but one confusable-digit repair of a read explains Difference and no
  //    such repair explains the kWh column (the reads then back Difference, not the column).
  // Any other case keeps the column as printed. Single-meter bills do not use this: they keep the
  // column and the existing witness comparison decides.
  const _rowKwhUsed = (r) => {
    const kwh = parseBillNumber(r[8]);
    const endTxt = r._fixedEndRead || r[4];
    const startTxt = r._fixedStartRead || r[5];
    const end = parseBillNumber(endTxt);
    const start = parseBillNumber(startTxt);
    const diff = parseBillNumber(r._fixedDifference || r[6]);
    const mult = parseBillNumber(r[7]);
    if (!(kwh > 0 && end > 0 && start > 0 && diff > 0 && mult > 0)) return kwh;
    const product = parseFloat((diff * mult).toFixed(4));
    // Print tolerance: half a unit of the kWh digit plus half a unit of the difference's digit times the multiplier (a
    // multiplier is a whole number on these bills). A flat 0.01 let a kWh column misread in the third decimal pass.
    if (Math.abs(product - kwh) <= 0.00005 + 0.00005 * mult + 1e-6) return kwh;
    if (!_reconcileNumber(r[8], product, 3)) return kwh;
    if (Math.abs(parseFloat((end - start).toFixed(4)) - diff) < 0.001) return product;
    const readsExplain = (d) =>
      _reconcileNumber(startTxt, parseFloat((end - d).toFixed(4)), 1) !== null ||
      _reconcileNumber(endTxt, parseFloat((start + d).toFixed(4)), 1) !== null;
    return readsExplain(diff) && !readsExplain(parseFloat((kwh / mult).toFixed(4))) ? product : kwh;
  };
  // True when the row's kWh is not the column as printed: a lost decimal point was restored, or
  // the product replaced a misread column. A bill-level sum that includes such a row is derived,
  // so the bill-level step prefers a self-verified printed charge-line total that agrees with it.
  const _rowKwhRepaired = (r) => !!r._kwhUsedOriginal || _rowKwhUsed(r) !== parseBillNumber(r[8]);
  const _rowKwhUsedText = (r) => {
    const v = _rowKwhUsed(r);
    return v === parseBillNumber(r[8]) ? (r[8] || '').replace(/,/g, '') : v.toFixed(4);
  };
  // Check for Delivered/Received labels near meter table (solar net metering indicator)
  // Also accept "Net Meter" label (used by Utility E parallel-generation 2LGAEP bills).
  // "Net Meter" appears on the page continuation note after the table — use a wider
  // forward window (1200 chars) than the Delivered/Received check (600 chars).
  const _hasSolarLabels = (() => {
    const tableIdx = _meterRows.length ? _meterRows[0].index : t.length;
    const region = t.slice(Math.max(0, tableIdx - 300), tableIdx + 600);
    const regionWide = t.slice(Math.max(0, tableIdx - 300), tableIdx + 1200);
    // Classic Delivered/Received format (labels appear in column headers near the table)
    if (/\bDeliver/i.test(t) && /\bRece[iv]/i.test(t) && /\bDeliver/i.test(region) && /\bRece[iv]/i.test(region))
      return true;
    // Utility E parallel-generation: "Net Meter" label on the page following the meter table.
    // Use (?!ing) to avoid false match on "Net Metering program" (marketing text in standard bills).
    if (/Net\s+Meter(?!ing)/i.test(regionWide)) return true;
    return false;
  })();
  // Combine meter rows into a single effective meter reading
  const meterRow = _meterRows.length ? _meterRows[0] : null;
  // ── Same-meter guard (item 0d47ad08 subtask 5) ──
  // The meter_change sum below used to combine 2+ meter rows purely on count, with
  // no identity check — two DIFFERENT meters that merely share an account/page range
  // (e.g. a multi-account PDF whose account digits collide, or a mis-scoped page
  // range) would get summed into one bogus bill. Derive each row's service address
  // (bounded by the nearest preceding %%PAGE_N%% marker — _meterT is 1:1 char-length-
  // identical to t, per the comment above the regex, so row.index is a valid offset
  // into t) and group rows with row[0] (the anchor) only when the address matches.
  // When address text is missing or didn't match on either side, fall back to
  // comparing MeterMultiplier — a real mid-cycle meter swap keeps the same address
  // AND multiplier; a foreign/contaminating row differs on both. Computed once here
  // and reused by both the meter_change sum and the Meter1_/Meter2_ result fields
  // below — never inline-copied.
  const _meterPageMarkerIdxs = [...t.matchAll(/%%PAGE_(\d+)%%/g)].map((m) => m.index);
  const _meterRowAddr = (row) => {
    let markerIdx = 0;
    for (const idx of _meterPageMarkerIdxs) {
      if (idx <= row.index) markerIdx = idx;
      else break;
    }
    const m = t.slice(markerIdx, row.index).match(_EVG_ADDR);
    return m ? _evgAddrNorm(m[1]) : null;
  };
  for (const row of _meterRows) row._addr = _meterRowAddr(row);
  // A meter table whose header has a KW Used column and no RKVA Used column (a bill of a meter that is not read for
  // reactive power) has no RKVA value: a number after KW Used is text of the page that follows the table, not a reading.
  // The whole bill is searched for RKVA: a misread header alone never drops a reading of a bill that prints an RkVA charge.
  if (_meterRows.length) {
    const beforeTable = t.slice(Math.max(0, _meterRows[0].index - 500), _meterRows[0].index);
    const headerStart = beforeTable.search(/Read\s+Dat/i); // the first column title of the table
    const headerText = headerStart >= 0 ? beforeTable.slice(headerStart) : '';
    if (/K\s*W\.?\s*Used/i.test(headerText) && !/R\s*K\s*V\s*A/i.test(t)) for (const row of _meterRows) row[10] = undefined;
  }
  // KW Used is always printed with 4 decimals ("5.2345"). A KW Used that has digits only ("52345") lost its decimal
  // point in the scan: the point goes back before the last 4 digits when the result is a demand the meter's own kWh can
  // carry (not below the average demand kWh / hours of the read period). Any other value stays as read, and the bill
  // checks (the Demand Chg line, the clamp to the billed kW) judge it.
  for (const row of _meterRows) {
    const printedKw = (row[9] || '').replace(/,/g, '');
    if (!/^\d{5,}$/.test(printedKw)) continue;
    const restored = printedKw.slice(0, -4) + '.' + printedKw.slice(-4);
    const rowDays = /^\d{1,3}$/.test(String(row[3] || '').trim()) ? parseInt(row[3], 10) : null;
    const rowKwh = parseBillNumber(row[8]);
    const averageKw = rowDays && rowKwh > 0 ? rowKwh / (rowDays * 24) : 0;
    if (parseFloat(restored) < averageKw) continue;
    row._kwOriginal = row[9];
    row[9] = restored;
  }
  const _meterGroupAll = _meterRows.length
    ? _meterRows.filter((row) => {
        if (row === _meterRows[0]) return true;
        if (row._addr && _meterRows[0]._addr) return _evgAddrKey(row._addr) === _evgAddrKey(_meterRows[0]._addr);
        const rowMult = (row[7] || '').replace(/,/g, '').trim();
        const anchorMult = (_meterRows[0][7] || '').replace(/,/g, '').trim();
        return rowMult === anchorMult;
      })
    : [];
  // A row printed two times in the page text (same dates, reads, difference, multiplier, kWh and KW Used) is one row: it
  // is not summed twice. Two different meters cannot print the same non-zero reads. Two equal rows whose reads are all
  // zero or unreadable cannot be told from two meters that read zero: both stay and the bill is held (_meterRepeatsUnproven).
  const _meterRowKey = (row) => [1, 2, 3, 4, 5, 6, 7, 8, 9].map((col) => (row[col] || '').replace(/,/g, '').trim()).join('|');
  const _meterRepeats = [];
  const _meterRepeatsUnproven = [];
  const _meterGroup = _meterGroupAll.filter((row, rowIdx) => {
    const firstEqual = _meterGroupAll.findIndex((other) => _meterRowKey(other) === _meterRowKey(row));
    if (firstEqual === rowIdx) return true;
    const readsProved = [row[4], row[5]].some((read) => parseBillNumber(read) !== null && parseBillNumber(read) !== 0);
    if (readsProved) {
      _meterRepeats.push(row);
      return false;
    }
    _meterRepeatsUnproven.push(row);
    return true;
  });
  const _meterGroupExcluded = _meterRows.filter((row) => !_meterGroup.includes(row) && !_meterRepeats.includes(row));
  // ── Read dates of one meter group (one owner, rows of one bill) ──
  // The rows of one account print one read date. When two rows differ by one day or less and the other
  // column agrees (start date + printed Days = end date) with exactly one of the two values, every row takes
  // that value. The original text stays on the row (_readDateOriginal) and the result carries it as
  // _auto_corrected_Meter<N>_Read<Start|End>. Nothing agrees: both values stay and the bill is flagged.
  // A meter read date "MM/DD" moved by a number of days (Date.UTC carries the month and the year end), as "MM/DD".
  const _meterShiftDay = (s, days) => {
    const m = /^(\d{2})\/(\d{2})$/.exec(s || '');
    if (!m) return null;
    const d = new Date(Date.UTC(2000, parseInt(m[1], 10) - 1, parseInt(m[2], 10) + days));
    return String(d.getUTCMonth() + 1).padStart(2, '0') + '/' + String(d.getUTCDate()).padStart(2, '0');
  };
  const _settleMeterReadDates = (rows) => {
    const conflicts = [];
    if (!rows || rows.length < 2) return conflicts;
    // Each field is settled against the other: the end date from start + Days, the start date from end - Days.
    for (const fld of [{ col: 2, other: 1, sign: 1, key: 'ReadEnd' }, { col: 1, other: 2, sign: -1, key: 'ReadStart' }]) {
      const distinct = [...new Set(rows.map((r) => r[fld.col]).filter((v) => _meterShiftDay(v, 0) != null))];
      if (distinct.length !== 2) continue;
      if (_meterShiftDay(distinct[1], 1) !== distinct[0] && _meterShiftDay(distinct[1], -1) !== distinct[0]) continue; // only a one-day difference
      const implied = new Set();
      for (const r of rows) {
        const days = /^\d{1,3}$/.test(String(r[3] || '').trim()) ? parseInt(r[3], 10) : null;
        const shifted = days != null ? _meterShiftDay(r[fld.other], fld.sign * days) : null;
        if (shifted != null) implied.add(shifted);
      }
      const agreed = distinct.filter((v) => implied.has(v));
      if (agreed.length !== 1) {
        conflicts.push({ field: fld.key, values: distinct.slice() });
        continue;
      }
      for (const r of rows) {
        if (r[fld.col] === agreed[0]) continue;
        r._readDateOriginal = Object.assign(r._readDateOriginal || {}, { [fld.key]: r[fld.col] });
        r[fld.col] = agreed[0];
      }
    }
    return conflicts;
  };
  const _meterDateConflicts = _meterGroup.length >= 2 ? _settleMeterReadDates(_meterGroup) : [];
  const _meterCombined = (() => {
    if (_meterRows.length <= 1) return null; // single row handled by meterRow directly
    if (_hasSolarLabels) {
      // Solar net metering: identify consumption vs generation by KW Used.
      // The generation meter has KW Used = 0 (no demand charge); consumption meter has KW > 0.
      // Fall back to sorting by kWh descending if all rows have KW=0.
      const byKw = _meterRows.filter((r) => parseBillNumber(r[9]) > 0);
      const byKwZero = _meterRows.filter((r) => parseBillNumberOrZero(r[9]) === 0);
      let consumptionRow, generationRow;
      if (byKw.length >= 1 && byKwZero.length >= 1) {
        consumptionRow = byKw[0];
        generationRow = byKwZero[0];
      } else {
        // Fallback: larger kWh = consumption
        const sorted = [..._meterRows].sort((a, b) => parseBillNumber(b[8]) - parseBillNumber(a[8]));
        consumptionRow = sorted[0];
        generationRow = sorted[1];
      }
      return { type: 'solar', rows: _meterRows.length, delivered: consumptionRow, received: generationRow };
    }
    // Meter change / multi-meter bill: sum kWh, RKVA (max), ReadDifference (sum);
    // take max KW; use overall start/end dates.
    // NOTE: StartRead/EndRead are intentionally NOT combined here. When 2+ meter
    // rows are present (either a mid-cycle meter swap or two simultaneously-active
    // meters on one account), the rows belong to physically different meters —
    // "last row's EndRead minus first row's StartRead" is not a valid reading and
    // must never be presented as one (see Meter1_/Meter2_ fields below for the
    // real per-meter values). ReadDifference IS combined (sum of each row's own
    // difference) because that's what genuinely represents total consumption.
    // Same-meter guard: sum ONLY the primary group (_meterGroup, computed above) —
    // rows that share row[0]'s derived service address (or MeterMultiplier as
    // fallback). If nothing else survives, fall through to the already-verified
    // single-meter path (meterRow = the anchor row, _meterRows[0]).
    if (_meterGroup.length <= 1) return null;
    const first = _meterGroup[0],
      last = _meterGroup[_meterGroup.length - 1];
    let totalKwh = 0,
      totalDiff = 0,
      maxRkva = 0,
      hasRkva = false;
    // KW Used (one rule): rows that print the SAME read dates are meters that run side by side on one account, and the
    // utility bills the SUM of their KW Used (one Demand Chg line). Rows one after the other (a meter change, the two
    // parts of a split period) never ran together: the larger KW Used counts.
    const kwByDates = new Map();
    for (const r of _meterGroup) {
      totalKwh += _rowKwhUsed(r);
      totalDiff += parseBillNumber(r._fixedDifference || r[6]);
      const kwUsed = parseBillNumber(r[9]);
      if (kwUsed !== null) {
        const sameDates = r[1] + '|' + r[2];
        const part = kwByDates.get(sameDates) || { sum: 0, rows: 0 };
        part.sum += kwUsed;
        part.rows++;
        kwByDates.set(sameDates, part);
      }
      if (r[10] != null && String(r[10]).trim() !== '') {
        hasRkva = true;
        maxRkva = Math.max(maxRkva, parseBillNumber(r[10]));
      }
    }
    return {
      type: 'meter_change',
      rows: _meterGroup.length,
      startDate: first[1],
      endDate: last[2],
      startRead: null,
      endRead: null,
      readDifference: parseFloat(totalDiff.toFixed(4)),
      multiplier: first[7]?.replace(/,/g, ''),
      kwh: parseFloat(totalKwh.toFixed(4)),
      kwhRowDerived: _meterGroup.some(_rowKwhRepaired),
      kw: Math.max(0, ...[...kwByDates.values()].map((part) => part.sum)).toFixed(4),
      kwSummed: [...kwByDates.values()].some((part) => part.rows > 1),
      // Only emit an RKVA figure when at least one meter row actually printed
      // one — an MGA-schedule bill with no RKVA column on any row is a
      // genuinely absent field, not a real 0.0000 reading (Client A acct
      // 1000002).
      rkva: hasRkva ? maxRkva.toFixed(4) : null,
    };
  })();

  // ── Multi-line labeled meter table (fallback for PDF.js text layout) ──
  // Some PDFs produce each meter field on its own labeled line:
  //   Start Read Date\n12/31\n...\nEnd Read (-)\n45,215.1026\n...
  const _mlMeter = (() => {
    if (meterRow) return null;
    const startDateM = t.match(/Start\s+Read\s+Date\s*\n\s*(\d{2}\/\d{2})/i);
    const endDateM = t.match(/End\s+Read\s+Date\s*\n\s*(\d{2}\/\d{2})/i);
    const endReadM = t.match(/End\s+Read\s*\([^)]*\)\s*\n\s*([\d,]+\.\d+)/i);
    const startReadM = t.match(/Start\s+Read\s*\([^)]*\)\s*\n\s*([\d,]+\.\d+)/i);
    const multM = t.match(/Meter\s+Multiplier\s*\([^)]*\)\s*\n\s*([\d,]+\.\d+)/i);
    const kwUsedM = t.match(/KW\s+Used\s+([\d,]+\.\d+)/i);
    const rkvaUsedM = t.match(/RKVA\s+Used\s+([\d,]+\.\d+)/i);
    if (startDateM || endDateM || endReadM || startReadM) {
      return {
        startDate: startDateM?.[1] || null,
        endDate: endDateM?.[1] || null,
        endRead: endReadM?.[1]?.replace(/,/g, '') || null,
        startRead: startReadM?.[1]?.replace(/,/g, '') || null,
        multiplier: multM?.[1]?.replace(/,/g, '') || null,
        kwUsed: kwUsedM?.[1]?.replace(/,/g, '') || null,
        rkvaUsed: rkvaUsedM?.[1]?.replace(/,/g, '') || null,
      };
    }
    return null;
  })();

  // ── kWh Consumed: multi-source with cross-validation ──
  // Source 1: Meter read table — (EndRead - StartRead) × Multiplier (most reliable)
  // Source 2: ECA/EER/PTS charge line kWh quantities (full billing period total)
  // Source 3: Sum of Energy Chg tier kWh quantities
  // Validation: Utility E values always have a decimal point; values without decimals are OCR errors
  const _validKwh = (v) => {
    // All Utility E numeric values have decimals — a whole number > 10000 without decimal is suspicious
    if (v > 10000 && v === Math.floor(v)) return false;
    // Sanity: kWh should be between 100 and 2,000,000 for commercial
    return v > 0 && v < 2000000;
  };

  // Source 1: meter read calculation (handles multi-row meter changes)
  const meterKwh = (() => {
    // Multi-meter: combined kWh already calculated (meter change = summed, solar = delivered only)
    if (_meterCombined) {
      if (_meterCombined.type === 'meter_change' && _validKwh(_meterCombined.kwh)) return _meterCombined.kwh;
      if (_meterCombined.type === 'solar') {
        const deliveredKwh = parseBillNumber(_meterCombined.delivered[8]);
        if (_validKwh(deliveredKwh)) return deliveredKwh;
      }
    }
    // Single meter row — gather all kWh candidates and pick the best
    if (!meterRow) return null;
    const candidates = [];
    // Candidate 1: Direct kWh Used column
    const directKwhRaw = (meterRow[8] || '').replace(/,/g, '');
    const directKwh = parseFloat(directKwhRaw);
    if (_validKwh(directKwh)) candidates.push({ val: directKwh, src: 'direct' });
    // Candidate 1b: Repair garbled kWh (e.g. "1053648000" = "105,364.8000" with stripped punctuation)
    if (!_validKwh(directKwh) && directKwhRaw.length >= 8 && !directKwhRaw.includes('.')) {
      const repaired = directKwhRaw.slice(0, -4) + '.' + directKwhRaw.slice(-4);
      const repairedVal = parseFloat(repaired);
      if (_validKwh(repairedVal)) candidates.push({ val: repairedVal, src: 'repaired' });
    }
    // Candidate 2: Difference × Multiplier (fewer digits = less OCR error risk)
    const diffVal = parseFloat((meterRow._fixedDifference || meterRow[6] || '').replace(/,/g, ''));
    const multVal = parseFloat((meterRow[7] || '').replace(/,/g, ''));
    if (diffVal > 0 && multVal > 0) {
      const diffTimesM = parseFloat((diffVal * multVal).toFixed(4));
      if (_validKwh(diffTimesM)) candidates.push({ val: diffTimesM, src: 'diff×mult' });
    }
    // Candidate 3: (EndRead - StartRead) × Multiplier
    const endR = parseFloat((meterRow._fixedEndRead || meterRow[4] || '').replace(/,/g, ''));
    const startR = parseFloat((meterRow._fixedStartRead || meterRow[5] || '').replace(/,/g, ''));
    const mult = parseFloat((meterRow[7] || '').replace(/,/g, ''));
    if (endR > 0 && startR > 0 && mult > 0) {
      const calc = parseFloat(((endR - startR) * mult).toFixed(4));
      if (_validKwh(calc)) candidates.push({ val: calc, src: 'read×mult' });
    }
    if (!candidates.length) return null;
    if (candidates.length === 1) return candidates[0].val;
    // Multiple candidates: find consensus — if 2+ agree within 1%, use that value.
    // Difference x Multiplier and (End - Start) x Multiplier share the multiplier, so a misread multiplier
    // moves both the same way. They are ONE vote, not two: a pair made of those two never forms a consensus.
    const _sharesMultiplier = (x, y) =>
      (x.src === 'diff×mult' && y.src === 'read×mult') || (x.src === 'read×mult' && y.src === 'diff×mult');
    for (let a = 0; a < candidates.length; a++) {
      for (let b = a + 1; b < candidates.length; b++) {
        if (_sharesMultiplier(candidates[a], candidates[b])) continue;
        const ratio = candidates[a].val / candidates[b].val;
        if (ratio > 0.99 && ratio < 1.01) return candidates[a].val;
      }
    }
    // No consensus — prefer diff×mult (fewest digits, least OCR error), then direct, then read calc
    const prefer = ['diff×mult', 'repaired', 'direct', 'read×mult'];
    for (const src of prefer) {
      const c = candidates.find((x) => x.src === src);
      if (c) return c.val;
    }
    return candidates[0].val;
  })();

  // Source 2: ECA/EER/PTS line kWh (only trust values with decimals)
  const fromAdj = [
    ...tc.matchAll(/(?:ECA|EER|PTS)\s+(?:Ch[gaq9]|C[HhNn][Gg]|Gh[gq9])[\s\S]*?(?:for\s+)?([\d,]+\.\d+)\s*kWh/gi),
  ]
    .map((m) => parseFloat(m[1].replace(/,/g, '')))
    .filter((v) => _validKwh(v));
  const adjKwhVal = fromAdj.length ? Math.max(...fromAdj) : null;

  // Source 3: Energy tier sum
  const fromEnergy = [
    ...tc.matchAll(
      /Energy\s+(?:Ch[gaq9]|C[HhNn][Gg]|Gh[gq9])\s+(?:On\s+Pk\s+\w+\s+|Off\s+Pk\s+\w+\s+)?([\d,]+\.\d+)\s*kWh/gi,
    ),
  ]
    .map((m) => parseFloat(m[1].replace(/,/g, '')))
    .filter((v) => v > 0);
  const tierKwh = fromEnergy.length ? parseFloat(fromEnergy.reduce((a, b) => a + b, 0).toFixed(4)) : null;

  // Pick best source: prefer meter read calc, then adj lines, then tier sum
  const adjKwh = (() => {
    if (meterKwh && adjKwhVal) {
      const ratio = meterKwh / adjKwhVal;
      if (ratio > 0.99 && ratio < 1.01) return String(meterKwh);
      if (ratio > 0.5 && ratio < 2.0) return String(meterKwh);
      // Wildly different (>2x) — meter regex likely garbled, trust charge lines
      return String(adjKwhVal);
    }
    if (meterKwh && _validKwh(meterKwh)) return String(meterKwh);
    if (adjKwhVal) return String(adjKwhVal);
    if (tierKwh && _validKwh(tierKwh)) return String(tierKwh);
    // Last resort
    const fallback =
      t.match(/kWh\s+(?:Used|Consumed)[^\d]*([\d,]+\.\d+)/i) || t.match(/([\d,]+\.\d+)\s*kWh\s+(?:Used|Consumed)/i);
    if (fallback) {
      const v = parseFloat(fallback[1].replace(/,/g, ''));
      if (_validKwh(v)) return String(v);
    }
    return null;
  })();

  // ── Rate schedule ──
  // Rate schedule: code appears just before 'Billing Details' (possibly on previous line after y-split)
  // Fallback: rate schedule is always under the service address on page 2/3
  // (e) "Billing De Details" is an OCR double-read of the header; the rate code before it is still the
  // page's own code, so the header is read with that one optional stutter word.
  const rateMatch =
    t.match(/[-\u2013]\s*([\dA-Z]{3,10})[^\n]*?\n?[^\n]*?Billing\s+(?:De[a-z]*\s+)?Details/i) ||
    t.match(/[-\u2013]\s*([\dA-Z]{3,10})\s+Billing\s+(?:De[a-z]*\s+)?Details/i) ||
    t.match(/LGS[^\n]*[-\u2013]\s*([\dA-Z]{3,10})\s*$/im) ||
    t.match(/Rate\s*(?:Schedule|Code)?[\s:]*([A-Z0-9\-]{2,12})/i) ||
    (() => {
      // Structural fallback: find the rate code near the address on page 2/3
      // Pattern: address line (with state abbrev), then rate code on a nearby line before "Billing Details"
      const lines = t.split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (/Billing\s+Details/i.test(lines[i])) {
          // Look up to 8 lines before Billing Details for a standalone rate code
          for (let j = Math.max(0, i - 8); j < i; j++) {
            const line = lines[j].trim();
            // Rate codes are typically short alphanumeric like "LGS", "MGS-T", "SGS", "LPS" etc.
            const rm = line.match(/^([A-Z]{2,5}(?:-[A-Z0-9]{1,3})?)$/);
            if (rm) return rm;
            // Also match "LGS - 28M" style (code - modifier) on its own line or after address
            const rm2 = line.match(/\b([A-Z]{2,5})\s*[-\u2013]\s*([A-Z0-9]{1,5})\s*$/);
            if (rm2) return [null, rm2[1] + '-' + rm2[2]];
          }
          break;
        }
      }
      return null;
    })();

  // ── Charges ── (the label patterns C, SEP and _EVG_KW are defined above NEXT_CHG_LINE)
  const custChg = xChg(_EVG_KW.CustomerCharge, null, 'CustomerCharge');
  // A split period (a rate or meter change inside the bill) prints one Facilities Chg and one Demand Chg line for each
  // part of the period. The kW of the bill is the highest printed line, not the first (_evgHighestLineKw).
  const facKW = _evgHighestLineKw(tc, _EVG_KW.FacilitiesCharge);
  const facChg = xChg(_EVG_KW.FacilitiesCharge, null, 'FacilitiesCharge');
  const demKW = _evgHighestLineKw(tc, _EVG_KW.BilledKWCharge);
  const demChg = xChg(_EVG_KW.BilledKWCharge, null, 'BilledKWCharge');
  // ── Energy charges: date-aware On/Off Peak vs 3-tier ──
  // Kansas Utility E switched from 3-tier to On/Off Peak on 12/21/2023.
  // Before that date: 3 tiers (First 180h, Next 180h, Over 360h).
  // After: On Pk Sum/Win + Off Pk Sum/Win.
  // Always extract both formats — changeover bills (spanning 12/21/2023) have both.
  // tieredChg excludes On/Off Pk lines so there's no double-counting.
  const tieredChg = xChg('Energy' + SEP + C, /On\s+P[kK]|Off\s+P[kK]/i);
  // The seasonal lines (On Pk Sum / Win, Off Pk Sum / Win) are read, recovered and added up ONCE here
  // (touResolveLines); the On and Off charges are the sums of those lines. A bill with tiered energy keeps the
  // older readers.
  const _tou =
    tieredChg === null ? _evgTouFromText(tc, adjKwh, _svc, _EVG_KW, NEXT_CHG_LINE, getAmt) : null;
  const onPkChg = _tou ? _tou.sums.on : xChg(_EVG_KW.EnergyOnPeakCharge, null, 'EnergyOnPeakCharge');
  const offPkChg = _tou ? _tou.sums.off : xChg(_EVG_KW.EnergyOffPeakCharge, null, 'EnergyOffPeakCharge');
  const ecaChg = xChg(_EVG_KW.ECACharge, null, 'ECACharge');
  const eerChg = xChg(_EVG_KW.EERCharge, null, 'EERCharge');
  const ptsChg = xChg(_EVG_KW.PTSCharge, null, 'PTSCharge');
  // TDC kW qty lives on the charge line as "for <qty>" (OCR frequently splits
  // this across two lines with "KW at $rate" on the next line, and leaves stray
  // garbage characters like trailing 'i' or '(2' before the newline). Anchor the
  // qty capture off the "for" keyword instead of off "kW at" so we don't depend
  // on the garbage characters between qty and the kW token.
  // 2026-12-31: the number is a kW only when the unit that follows it is kW. A rate schedule that bills TDC per kWh prints
  // "TDC Chg ... for 497.3878 kWh at $0.01013 per kWh": that number is a kWh quantity, TDCkW stays null. Characters
  // of OCR garbage between the number and its unit stay allowed; an unreadable unit keeps the number (as before).
  const _tdcQtyM = tc.match(
    new RegExp(_EVG_KW.TDCCharge + '[\\u0000-\\uFFFF]{0,150}?for[ \\t\\n\\r]+([0-9,]+\\.[0-9]{2,})([\\u0000-\\uFFFF]{0,60})', 'i'),
  );
  const _tdcUnitM = _tdcQtyM ? _tdcQtyM[2].match(/k\s?w(h?)(?![a-z])/i) : null;
  const tdcKW = _tdcQtyM && !(_tdcUnitM && _tdcUnitM[1]) ? _tdcQtyM[1].replace(/,/g, '') || null : null;
  const tdcChg = xChg(_EVG_KW.TDCCharge, null, 'TDCCharge');
  // RkVA charge (reactive power)
  // The kVAR qty on the bill is the OVERAGE above 50% of billing kW demand, not total reactive.
  // E.g. 500 kW demand → 250 kVAR free; if reactive = 300, bill shows 50 kVAR × $0.663 = $33.15
  // The meter table RKVA Used is the full value; the charge line qty is only the excess.
  const rkvaChg = xChg(_EVG_KW.RkVACharge, null, 'RkVACharge');
  // Broadened: handle OCR variants "Tox exempt", "lax exempt", wrapped
  // lines, and stray punctuation like the smart quote in "Tax ‘exempt
  // delivery cost from bill" that Tesseract inserts on degraded scans.
  // `SEP_T` allows whitespace, straight/curly quotes/apostrophes, or
  // backticks between "Tax" and "exempt".
  const SEP_T = "[ \\t\\n\\r'`\\u2018\\u2019\\u201C\\u201D]+";
  const _taxExemptParts = [];
  const _taxExemptRe = new RegExp('[TIl][a@o0]x' + SEP_T + 'e?xempt', 'i');
  const _franchiseRe = /Franch[il1]?[is5]?[e3]?\s+F[e3]{1,2}/i;
  const _salesTaxRe = /Sales\s*Tax/i;
  // The one stop rule for the three readers of a label line that carries no quantity (Tax exempt delivery,
  // Franchise Fee, Sales Tax). Their amount may wrap to the next line, but a next line that holds a quantity
  // ("kWh at", "kW at", "for <qty>") or any charge label belongs to a DIFFERENT charge: its amount is never
  // taken. (2026-10-15: a Tax exempt line whose amount OCR printed as "§274.23" took the $143.12 of the ECA line
  // under it.) The "§" for "$" fix applies on the Tax exempt
  // line itself only (see below).
  const _EVG_QTY_LINE = /\bk[Ww]h?\s+a[tl]\b|\bfor\s+[0-9,]*[0-9][.:][0-9]{2,}/i;
  const _evgOtherChargeLine = (line) =>
    _EVG_QTY_LINE.test(line) ||
    NEXT_CHG_LINE.test(line) ||
    _taxExemptRe.test(line) ||
    _franchiseRe.test(line) ||
    _salesTaxRe.test(line) ||
    /Bill\s+[0O]ff|Current\s+Charges|Utility/i.test(line) ||
    _EVG_SUBTOTAL_LABEL.test(line);
  const taxExempt = (() => {
    const lines = tc.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (!_taxExemptRe.test(lines[i])) continue;
      // _evgChargeAmounts is the one amount reader: a rate on the next line ("14,397.6017 kWh at $0.07852
      // per kWh") is never cut to "$0.07" and taken as the charge.
      // OCR reads the "$" of this line's own amount as "§" ("§274.23"): accepted at the END of the Tax exempt
      // line only, never from another line.
      const sameLine = _evgChargeAmounts(lines[i].replace(/§(?=\s*[\d,]+\.\d{2}\s*$)/, '$'));
      if (sameLine.length) {
        _taxExemptParts.push(sameLine[0]);
        continue;
      }
      for (let j = i + 1; j < Math.min(i + 3, lines.length); j++) {
        if (_evgOtherChargeLine(lines[j])) break;
        const nextLine = _evgChargeAmounts(lines[j]);
        if (nextLine.length) {
          _taxExemptParts.push(nextLine[0]);
          break;
        }
      }
    }
    if (!_taxExemptParts.length) return null;
    return _taxExemptParts.reduce((a, b) => a + b, 0).toFixed(2);
  })();
  // Parallel Generation Credit (Utility E 2LGAEP solar bills) — must extract BEFORE billOffset
  // so the fallback scan does not misidentify this credit as a Bill Offset.
  const parallelGenCredit = (() => {
    // Label and negative amount may be on the same line or split across two lines
    const m1 = tc.match(/Parallel\s+Generation\s+Credit[^\n]*?-\$?([\d,]+\.\d{2})/i);
    if (m1) return '-' + m1[1].replace(/,/g, '');
    const m2 = tc.match(/Parallel\s+Generation\s+Credit[^\n]*\n\s*-?\$?([\d,]+\.\d{2})/i);
    if (m2) return '-' + m2[1].replace(/,/g, '');
    return null;
  })();
  // Bill offset / credit: match "Bill offset" or any line with a negative dollar amount before Subtotal
  const billOffset = (() => {
    const m1 = tc.match(/Bill\s+[0O]ff\w*[^\n]*?(-?\$[\d,]+\.\d{2}|-[\d,]+\.\d{2}|\$[\d,]+\.\d{2})/im);
    if (m1) return m1[1].replace(/\$/g, '');
    // OCR fallback: find negative dollar amount on a standalone line near Subtotal
    // Guard: skip lines that contain "Parallel" — those are captured as parallelGenCredit above
    const lines = tc.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (_EVG_SUBTOTAL_LABEL.test(lines[i])) {
        // Check up to 3 lines before Subtotal for a negative amount
        for (let j = Math.max(0, i - 3); j < i; j++) {
          const neg = lines[j].match(/-\$?([\d,]+\.\d{2})/);
          if (neg && !/Payment|Previously|Late|Parallel/i.test(lines[j])) return '-' + neg[1].replace(/,/g, '');
        }
        break;
      }
    }
    return null;
  })();
  // Broadened: allow OCR garbles in "Franchise Fee" and accept franchise lines with
  // the amount on the next line too (PDF column wrap). Sums ALL matches for changeover
  // bills that have two prorated Franchise Fee lines.
  const _franchiseParts = [];
  const franchise = (() => {
    const lines = tc.split('\n');
    let inAdjustments = false;
    for (let i = 0; i < lines.length; i++) {
      if (/^\s*Adjustments\s*$/i.test(lines[i])) inAdjustments = true;
      if (!_franchiseRe.test(lines[i])) continue;
      if (inAdjustments) continue;
      if (/[-–]\s*\$/.test(lines[i])) continue;
      const sameLine = _evgChargeAmounts(lines[i]);
      if (sameLine.length) {
        _franchiseParts.push(sameLine[0]);
        continue;
      }
      for (let j = i + 1; j < Math.min(i + 3, lines.length); j++) {
        if (_evgOtherChargeLine(lines[j])) break;
        const nextLine = _evgChargeAmounts(lines[j]);
        if (nextLine.length) {
          _franchiseParts.push(nextLine[0]);
          break;
        }
      }
    }
    if (!_franchiseParts.length) return null;
    return _franchiseParts.reduce((a, b) => a + b, 0).toFixed(2);
  })();
  // Sales tax capture (backlog #13, 2026-08-26). Municipally-taxed Utility E
  // accounts print one line per taxing jurisdiction below Subtotal, e.g.
  // "Kansas State Sales Tax @ 6.5% ... $22.57" / "Miami County Sales Tax @
  // 1.5% ... $5.21" / "Client A City Sales Tax @ 1.5% ... $5.21" (Client A
  // Ballfields acct 1000001, 04/22-05/31/2026 bill — verified against the
  // rendered PDF). No field previously captured these lines, so
  // _recompSum below fell short of TotalCurrentCharges by exactly the tax
  // total, and the gap-inference block fabricated the residual into
  // BilledKWCharge (a phantom demand charge — 2SGSE has none). Sum ALL
  // matching lines (state + any number of local jurisdictions), same
  // sum-all shape as _franchiseParts above.
  const _salesTaxParts = [];
  let salesTax = (() => {
    const lines = tc.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const taxM = lines[i].match(_salesTaxRe);
      if (!taxM) continue;
      const afterTax = lines[i].slice(taxM.index + taxM[0].length);
      const sameLine = afterTax.match(/\$[\d,]+\.\d{2}/);
      const sameLineAmts = _evgChargeAmounts(afterTax);
      if (sameLine) {
        // A genuine tax CHARGE line always carries a "@ <rate>%" marker between
        // the "Sales Tax" phrase and its dollar amount (e.g. "Kansas State Sales
        // Tax @ 6.5% ... $22.57"). Tax-exempt accounts instead print a
        // boilerplate disclaimer sentence ("...no longer subject to sales tax
        // per Kansas Statute...") that pdfjs sometimes merges onto the same
        // text line as an unrelated dollar total (e.g. "Current Charges
        // (details on back) ... $7,990.74", backlog de949cd8) — that merged
        // total is NOT a tax amount. Require the "%" marker between the
        // phrase and the dollar amount to accept a same-line capture; reject
        // (skip this line entirely, do not fall through to next-line search)
        // otherwise.
        const pctIdx = afterTax.indexOf('%');
        if (pctIdx >= 0 && pctIdx < sameLine.index && sameLineAmts.length) {
          _salesTaxParts.push(sameLineAmts[0]);
        }
        continue;
      }
      // No dollar amount on the tax-phrase line itself — check the next
      // couple of lines, but stop at a line that belongs to a different charge
      // (_evgOtherChargeLine); that means we've drifted off the tax line.
      for (let j = i + 1; j < Math.min(i + 3, lines.length); j++) {
        if (_evgOtherChargeLine(lines[j])) break;
        const nextLine = _evgChargeAmounts(lines[j]);
        if (nextLine.length) {
          _salesTaxParts.push(nextLine[0]);
          break;
        }
      }
    }
    if (!_salesTaxParts.length) return null;
    return _salesTaxParts.reduce((a, b) => a + b, 0).toFixed(2);
  })();
  // Subtotal is the second independent total the bill prints (alongside
  // "Current Charges"). For Utility E tax-exempt accounts these two values
  // are always identical, so extracting both gives _postExtractionVerify
  // a ground-truth pair: when Subtotal and ocrTotal agree, compSum must
  // not be allowed to override them (a disagreement means a per-charge
  // extraction is wrong, not the total).
  const subtotalAmount = (() => {
    const _bdLast = (() => {
      const re = /Billing\s+Details/gi;
      let last = -1,
        _m;
      while ((_m = re.exec(tc)) !== null) last = _m.index;
      return last;
    })();
    // The amount is on the Subtotal line itself (the dot leader can OCR as up to 80 letters: "SUBLOLA
    // irrreeveerresseoneses ersten essere     $2,185.53"), or within 30 characters when it wraps.
    const _stRe = new RegExp(_EVG_SUBTOTAL_LABEL_SRC + '(?:[^\\n$]{0,80}|[\\s\\S]{0,30}?)\\$\\s*([\\d,]+\\.\\d{2})', 'gi');
    let _stLastM = null,
      _stM;
    while ((_stM = _stRe.exec(tc)) !== null) {
      if (_bdLast >= 0 && _stM.index < _bdLast) continue;
      _stLastM = _stM;
    }
    return _stLastM ? _stLastM[1].replace(/,/g, '') : null;
  })();
  // Miscellaneous / Adjustments line (item f71c0013). The pre-mid-2025 4-page Utility E
  // template's front account-summary page prints three consecutive lines:
  //   Current Charges (details on back) ............................. $17,224.57
  //   Utility .............................................................. $16,912.24
  //   Miscellaneous.................................................. $312.33
  // "Utility" is the SAME dollar figure as the back Billing-Details page's own
  // Subtotal/"Current Charges" line (what the SECTION-BLEED GUARD in totalDue below
  // correctly selects). "Miscellaneous" (sign-preserved — a late-payment charge is
  // positive, a one-time merger credit is negative) is a real front-page-only amount
  // the back page never includes. Confirmed present (grep=0 on unaffected bills) only
  // when this line is actually printed — 2025-format bills without it are unaffected.
  const miscCharge = (() => {
    const m = t.match(/Miscellaneous\.{2,}\s*(-)?\$?\s*([\d,]+\.\d{2})/i);
    if (!m) return null;
    return (m[1] ? '-' : '') + m[2].replace(/,/g, '');
  })();
  // (b) A total that is only the sum of the read charges is never stored; it is proposed and the bill is held.
  let _proposedTotal = null;
  // Position mode: the reason the printed Current Charges box gave no total (the engine's held line, or
  // the box was not read at all). The total is then null; never the Subtotal, never a sum.
  let _heldTotalReason = null;
  let _totalIsSubtotal = false; // the total is the printed Subtotal: no Current Charges line is on the pages read
  const totalDue = (() => {
    // Prefer "Current Charges" in the billing detail section (page 2/3, near Subtotal)
    // Page 1 "Current Charges" may be a summary total that differs from the utility detail total.
    // Strategy: find ALL "Current Charges" lines, prefer the one after "Billing Details" or "Subtotal".
    const lines = tc.split('\n');
    let bestVal = null,
      bestDist = Infinity;
    let subtotalIdx = -1,
      bdIdx = -1,
      lastBdIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (_EVG_SUBTOTAL_LABEL.test(lines[i])) subtotalIdx = i;
      if (/Billing\s+Details/i.test(lines[i])) {
        if (bdIdx < 0) bdIdx = i;
        lastBdIdx = i;
      }
    }
    // SECTION-BLEED GUARD: a section may contain TRAILING text from the previous bill
    // (e.g. Bill 24 LHS page 52 inheriting Bill 23's "Current Charges $13,507.55" from
    // the end of page 51 via midpoint slicing). The ONLY Current Charges line that
    // belongs to THIS bill is one that appears at or after the LAST "Billing Details"
    // header in the section — anything before lastBdIdx is contamination.
    // Also check for "Utility" line under page 1 Current Charges (matches detail page total)
    for (let i = 0; i < lines.length; i++) {
      if (/Current\s+Charges/i.test(lines[i])) {
        // Reject Current Charges that appear BEFORE the last Billing Details header.
        if (lastBdIdx >= 0 && i < lastBdIdx) continue;
        const amt = getAmt(lines[i]);
        if (amt !== null) {
          // Distance from Subtotal line — closer = better (detail page)
          // When no Subtotal found, use line index as tiebreaker (prefer LAST match = detail page)
          const dist = subtotalIdx >= 0 ? Math.abs(i - subtotalIdx) : lines.length - i;
          if (dist < bestDist) {
            bestDist = dist;
            bestVal = amt;
          }
        }
        // Check next line for "Utility" sub-line (page 1 format: Current Charges / Utility: $X)
        if (i + 1 < lines.length && /Utilit/i.test(lines[i + 1])) {
          const uAmt = getAmt(lines[i + 1]);
          if (uAmt !== null) {
            const dist = subtotalIdx >= 0 ? Math.abs(i + 1 - subtotalIdx) : lines.length - i - 1;
            if (dist < bestDist) {
              bestDist = dist;
              bestVal = uAmt;
            }
          }
        }
      }
    }
    if (bestVal !== null) {
      // The printed Current Charges is the total. It is never replaced by the sum of the read charges: a sum
      // that falls short means a charge was not read, and checkElectricPrintedTotals holds the bill for that.
      // MiscellaneousCharge stays its own field; it is never added to the total.
      return bestVal.toFixed(2);
    }
    if (_posRows != null) {
      // Position mode: the printed Current Charges box was not read (its label was lost, or its amount
      // could not be proved). The total stays null and the bill is held with the engine's reason.
      _heldTotalReason =
        _posHeld['Current Charges'] || 'the printed Current Charges box was not read on the page; the total is never the Subtotal or a sum';
      return null;
    }
    // Try Subtotal — but only the LAST one in the section, and only if it appears
    // after the last "Billing Details" header (same section-bleed guard as above).
    const _bdLastCharIdx = (() => {
      const re = /Billing\s+Details/gi;
      let last = -1,
        _m;
      while ((_m = re.exec(t)) !== null) last = _m.index;
      return last;
    })();
    const _stRe = new RegExp(_EVG_SUBTOTAL_LABEL_SRC + '[\\s\\S]*?\\$\\s*([\\d,]+\\.\\d{2})', 'gi');
    let _stLastM = null;
    let _stM;
    while ((_stM = _stRe.exec(t)) !== null) {
      if (_bdLastCharIdx >= 0 && _stM.index < _bdLastCharIdx) continue;
      _stLastM = _stM;
    }
    if (_stLastM) {
      _totalIsSubtotal = true;
      return _stLastM[1].replace(/,/g, '');
    }
    // No printed Subtotal or Current Charges on the page: the sum of the read charges is NOT the printed
    // total, so it is not stored. It goes to _proposed_TotalCurrentCharges (with the fields that were not
    // read) and the bill is held for review.
    const _readParts = {
      CustomerCharge: custChg,
      FacilitiesCharge: facChg,
      BilledKWCharge: demChg,
      EnergyOnPeakCharge: onPkChg,
      EnergyTiered: tieredChg,
      EnergyOffPeakCharge: offPkChg,
      RkVACharge: rkvaChg,
      ECACharge: ecaChg,
      EERCharge: eerChg,
      PTSCharge: ptsChg,
      TDCCharge: tdcChg,
      TaxExemptDelivery: taxExempt,
      BillOffset: billOffset,
      FranchiseFee: franchise,
    };
    const sum = Object.values(_readParts).reduce((s, v) => s + parseBillNumber(v), 0);
    if (sum > 0) {
      _proposedTotal = {
        value: sum.toFixed(2),
        reason: 'no printed Subtotal or Current Charges was read; the sum of the read charges is',
        summed: Object.keys(_readParts).filter((k) => parseBillNumber(_readParts[k]) !== 0),
        notRead: Object.keys(_readParts).filter((k) => _readParts[k] === null),
      };
    }
    return null;
  })();

  // Defensive backstop (backlog de949cd8): a genuine tax line can never
  // equal or exceed the bill's own total. If a SalesTax capture still slips
  // through at or above TotalCurrentCharges, it is a mis-attributed total,
  // not a tax amount — discard it rather than propagate a fabricated figure.
  // Also reset _salesTaxParts (the multi-jurisdiction sum-parts array feeding
  // _rates.SalesTax below) so a stale part can never leak that total into
  // the UI either — self-evidently correct rather than relying on "no
  // fixture triggers the dual condition."
  if (salesTax !== null && totalDue !== null && parseFloat(salesTax) >= parseFloat(totalDue)) {
    salesTax = null;
    _salesTaxParts.length = 0;
  }

  // Post-clean helper for CustomerName: Utility E bills often print other
  // columns (Page X of Y, the `£` OCR artifact, stray column-separator
  // characters) on the same line as the customer name. The regexes match
  // greedily enough to occasionally pull those in. Strip:
  //   1. `£` and anything after (known OCR artifact).
  //   2. Anything after 3+ consecutive whitespace chars (OCR column gap —
  //      e.g. "USD #416                R           -" → "USD #416").
  //   3. Trailing single non-letter stray chars (dashes, bullets, pipes)
  //      with or without leading whitespace.
  //   4. Trailing single isolated letter (e.g. "District A R" → "District A")
  //      — safer than stripping 2-char tails which could be legit
  //      abbreviations (HS / MS / ES / HQ).
  const _cleanCustomerName = (s) => {
    if (s == null) return null;
    return String(s)
      .replace(/\s*£.*$/, '')
      .replace(/\s{3,}.*$/, '')
      .replace(/[\s\-·•|]+$/, '')
      .replace(/\s+[A-Za-z]$/, '')
      .trim();
  };
  // Multi-meter bill: 2+ meter rows combined under type 'meter_change' (covers both a
  // mid-cycle physical meter swap and two simultaneously-active meters on one account).
  const _isMultiMeterChange = !!(_meterCombined && _meterCombined.type === 'meter_change');
  const _readStart = _meterCombined?.startDate || meterRow?.[1] || _mlMeter?.startDate || null;
  const _readEnd = _meterCombined?.endDate || meterRow?.[2] || _mlMeter?.endDate || null;
  // NumberOfDays (one rule: _evgNumberOfDays): a first value here feeds the kW-charge proration in xRate; the final
  // value is written by _evgSetNumberOfDays at the end, after the read dates are validated. The printed Days column
  // of the meter row is a check, never the source (OCR read "2" for 29 on one bill).
  const _billDate = t.match(/Bill(?:ing)?\s*Date[\s:]*(\d{1,2}\/\d{1,2}\/\d{4})/i)?.[1] || null;
  const _printedDays = meterRow?.[3] || null;
  numDays = _evgNumberOfDays(_readStart, _readEnd, _svc?.start || null, _svc?.end || null, _billDate, _printedDays)?.days || null;
  const result = {
    UtilityCompany: 'Evergy',
    // b8123c92: Utility E bills only electric service. Set here, once, so every consumer (Gate C log,
    // synthetic recovery, matching) sees the commodity; no caller adds its own 'Electric' default.
    Commodity: 'Electric',
    CustomerName:
      // Relaxed: allow mixed-case letters so OCR producing "Site G Elem" or
      // "CIRCLE GROVE" both match. The strict uppercase-only pattern missed bills
      // where Tesseract returned proper case.
      _cleanCustomerName(
        t.match(/Customer\s*Name[^A-Za-z\n]*([A-Za-z][A-Za-z0-9 .&'#\-]{2,}?)(?=\s+(?:Account|Page)|\n)/im)?.[1],
      ) ||
      _cleanCustomerName(
        t.match(
          /Customer\s*Name\s*:?\s*\n\s*(?:Account[^\n]*\n\s*)?([A-Za-z][A-Za-z0-9 .&'#\-]{2,}?)(?=\s+Page|\s*$)/im,
        )?.[1],
      ) ||
      _cleanCustomerName(
        t.match(/Customer\s*Name\s*:?\s*([A-Za-z][A-Za-z0-9 .&'#\-]{2,}?)(?=\s+(?:Page|Account)|\s*$)/im)?.[1],
      ) ||
      null,
    AccountNumber:
      acctOverride ||
      // FIX (2026-08-24, Client A visual audit bug #6): `\s+` -> `\s*`
      // between "Account" and "Number" (see `_evgAccountsIn`/`_acctForIdx`
      // comments for the confirmed real-bill glued-OCR example this covers).
      t.match(/Account\s*(?:Number\s*)?[:\s©®=]+\s*(\d[\d ]{4,18}\d)/im)?.[1]?.replace(/\s/g, '') ||
      null,
    ServiceAddress: addrOverride || t.match(_EVG_ADDR)?.[1]?.trim() || null,
    RateSchedule: rateMatch?.[1] || null,
    BillingPeriodStart: _svc?.start || null,
    BillingPeriodEnd: _svc?.end || null,
    NumberOfDays: numDays,
    MeterReadStart: _readStart,
    MeterReadEnd: _readEnd,
    // Multi-meter (type: 'meter_change', 2+ rows): a single StartRead/EndRead spanning
    // different physical meters is not a real reading — leave null rather than mixing
    // rows into a false identity. Per-meter values live in Meter1_/Meter2_ fields below.
    StartRead: _isMultiMeterChange
      ? null
      : _meterCombined?.startRead ||
        meterRow?._fixedStartRead ||
        meterRow?.[5]?.replace(/,/g, '') ||
        _mlMeter?.startRead ||
        null,
    EndRead: _isMultiMeterChange
      ? null
      : _meterCombined?.endRead ||
        meterRow?._fixedEndRead ||
        meterRow?.[4]?.replace(/,/g, '') ||
        _mlMeter?.endRead ||
        null,
    // Multi-meter: ReadDifference is intentionally NOT combined here even though
    // _meterCombined sums it. It's the sum of two independently-OCR'd "difference"
    // columns, separate from kWhConsumed's sum of the "kWh used" column — the two sums
    // will never quite agree (e.g. 958.3596 vs 958.4766), which reads as an unexplained
    // mismatch to the user. Same treatment as StartRead/EndRead above: not a single valid
    // physical reading, so leave null. Per-meter values live in Meter1_/Meter2_ fields.
    ReadDifference: _isMultiMeterChange ? null : meterRow?._fixedDifference || meterRow?.[6]?.replace(/,/g, '') || null,
    MeterMultiplier: _meterCombined?.multiplier || meterRow?.[7]?.replace(/,/g, '') || _mlMeter?.multiplier || null,
    kWhConsumed: adjKwh,
    ActualKW: billValueOrNull(_meterCombined?.kw, meterRow?.[9], _mlMeter?.kwUsed),
    ActualRKVA: _meterCombined?.rkva || meterRow?.[10] || _mlMeter?.rkvaUsed || null,
    CustomerCharge: custChg,
    FacilitiesKW: facKW,
    FacilitiesCharge: facChg,
    BilledKW: demKW,
    BilledKWCharge: demChg,
    EnergyOnPeakCharge: (() => {
      const s = parseBillNumberOrZero(onPkChg) + parseBillNumberOrZero(tieredChg);
      return s > 0 ? s.toFixed(2) : null;
    })(),
    EnergyOffPeakCharge: offPkChg,
    ECACharge: ecaChg,
    EERCharge: eerChg,
    PTSCharge: ptsChg,
    TDCkW: tdcKW,
    TDCCharge: tdcChg,
    RkVACharge: rkvaChg,
    TaxExemptDelivery: taxExempt,
    BillOffset: billOffset,
    SolarCredit: parallelGenCredit,
    FranchiseFee: franchise,
    SalesTax: salesTax,
    MiscellaneousCharge: miscCharge,
    TotalCurrentCharges: totalDue,
    PreviouslyBilled: parseEvergyPreviouslyBilled(t),
    MeterNumber: null,
    _subtotal: subtotalAmount,
  };
  if (_proposedTotal) {
    result._proposed_TotalCurrentCharges = _proposedTotal;
    // RC6 (backlog 2ec9cb32): the total is not stored and the bill is shown held. The reason names the pages: the bill
    // prints "Page N of M", and the pages that carry the Subtotal, Current Charges and the meter table are not in the
    // text of this bill. The sum of the read charges is named as worked out from the lines, not verified.
    const { absent: _absent, pagesOf: _of, text: _absentText } = _evgAbsentPages(t);
    if (_absent.length && !result._manualReview) {
      result._manualReview = true;
      result._manualReviewLabel =
        'No printed Subtotal or Current Charges on the pages read (' + _absentText + '). The charge lines add up to $' + _proposedTotal.value + ' (worked out from the lines, not verified)';
    }
  }
  // The total is the printed Subtotal, but the bill prints "Page N of M" and a later page is not in the text: the franchise
  // fee and the Current Charges box stand on that page, so the Subtotal is not proved to be the total. Held, named.
  if (_totalIsSubtotal && !_proposedTotal && !result._manualReview) {
    const lastPageRead = Math.max(0, ...[...t.matchAll(/Page\s+(\d{1,2})\s+of\s+(\d{1,2})\b/gi)].map((m) => parseInt(m[1], 10)));
    const missing = _evgAbsentPages(t);
    if (missing.absent.some((page) => page > lastPageRead)) {
      result._manualReview = true;
      result._manualReviewLabel =
        'The total is the printed Subtotal of $' + result.TotalCurrentCharges + '. The Current Charges and any franchise fee are on a later page (' + missing.text + '), so the total is not verified';
    }
  }
  // A cut end year ("to 09/02/20.") was completed from the start year: recorded in the one change history.
  if (_svc && _svc.endYearFilled) {
    result._auto_corrected_BillingPeriodEnd = {
      original: _svc.endRead,
      corrected: _svc.end,
      reason: 'the end year was cut off on the page; taken from the start year (a bill covers one month)',
      derived: true,
    };
  }
  if (_billDate) result._billDate = _billDate;
  // Customer Chg whose cents OCR lost ("Customer Chg ..... $48}"): the dollars are read from the line; the cents
  // come ONLY from the printed Subtotal minus the other printed lines above it, and only when that result starts
  // with the read dollars. Never from another charge line. Recorded as derived in the one change history.
  const _custPartial = (() => {
    if (custChg !== null) return null;
    const re = new RegExp(_EVG_KW.CustomerCharge, 'i');
    for (const line of tc.split('\n')) {
      if (!re.test(line)) continue;
      if (_evgChargeAmounts(line).length) return null;
      const m = line.match(/\$\s*(\d{1,3})(?:[.,](\d)?)?(?![\d,])/);
      if (m) return { read: '$' + m[1] + (m[2] ? '.' + m[2] : ''), prefix: m[1] + '.' + (m[2] || '') };
    }
    return null;
  })();
  if (_custPartial && subtotalAmount !== null) {
    const _others = sumElectricSubtotalCharges(result);
    const _derived = Math.round((parseBillNumber(subtotalAmount) - _others) * 100) / 100;
    if (_derived > 0 && _derived.toFixed(2).indexOf(_custPartial.prefix) === 0) {
      result.CustomerCharge = _derived.toFixed(2);
      result._auto_corrected_CustomerCharge = {
        original: null,
        corrected: result.CustomerCharge,
        reason:
          'Customer Chg read as "' +
          _custPartial.read +
          '" (cents unreadable); Subtotal $' +
          parseBillNumber(subtotalAmount).toFixed(2) +
          ' minus the other printed lines $' +
          _others.toFixed(2) +
          ' = $' +
          result.CustomerCharge,
        derived: true,
      };
    } else {
      result._customerChargePartial = {
        read: _custPartial.read,
        prefix: _custPartial.prefix,
        subtotal: subtotalAmount,
        othersSum: _others,
      };
    }
  } else if (_custPartial) {
    result._customerChargePartial = { read: _custPartial.read, prefix: _custPartial.prefix, subtotal: null, othersSum: null };
  }
  // How the charge lines were read (position block or page text) and why no block was there. A field the
  // engine held (its line carries no amount and a %%POSITION_HELD%% reason) is null and never derived; the
  // bill is held with the engine's reason through the one hold path (_gateReasons / _manualReview), as a
  // City bill is. A total the printed Current Charges box did not give is held the same way.
  result._readMode = _readMode;
  result._readFallbackReason = _readFallbackReason;
  if (_posRows != null) {
    const _heldReasons = [];
    for (const _k of Object.keys(_posHeld)) {
      if (Object.prototype.hasOwnProperty.call(result, _k) && !/^_/.test(_k)) result[_k] = null;
      _heldReasons.push(_k + ': ' + _posHeld[_k]);
    }
    if (_heldTotalReason && !_posHeld['Current Charges']) _heldReasons.push('TotalCurrentCharges: ' + _heldTotalReason);
    if (_heldReasons.length) {
      result._positionHeld = _heldReasons.slice();
      result._gateTripped = true;
      result._gateReasons = (result._gateReasons || []).concat(_heldReasons);
      if (!result._manualReview) {
        result._manualReview = true;
        result._manualReviewLabel = _heldReasons[0];
      }
    }
  }

  // Flag multi-meter bills for transparency in debug output
  if (_meterCombined) {
    result._meterInfo = { type: _meterCombined.type, rows: _meterCombined.rows };
    if (_meterCombined.type === 'meter_change') {
      result._meterInfo.note = 'Meter change: ' + _meterCombined.rows + ' meter lines summed for kWh, ' + (_meterCombined.kwSummed ? 'KW of meters with the same read dates added, ' : '') + 'max KW/RKVA used';
      if (_meterCombined.kwhRowDerived) result._meterInfo.kwhRowDerived = true;
      // Read dates settled or in conflict (_settleMeterReadDates): history for the changed dates, a review flag
      // when the rows disagree and nothing settles it.
      _meterGroup.forEach((row, rowIdx) => {
        for (const key of Object.keys(row._readDateOriginal || {})) {
          const corrected = row[key === 'ReadEnd' ? 2 : 1];
          const reason =
            'The meter rows of one account print one read date; start date plus printed Days (' + row[3] + ') gives ' + corrected + '.';
          if (rowIdx < 2) result['_auto_corrected_Meter' + (rowIdx + 1) + '_' + key] = { original: row._readDateOriginal[key], corrected, reason };
          if (key === 'ReadEnd' && rowIdx === _meterGroup.length - 1)
            result._auto_corrected_MeterReadEnd = { original: row._readDateOriginal[key], corrected, reason };
          if (key === 'ReadStart' && rowIdx === 0)
            result._auto_corrected_MeterReadStart = { original: row._readDateOriginal[key], corrected, reason };
        }
      });
      if (_meterRepeatsUnproven.length) {
        const repeatReason =
          'Two meter rows print the same dates and reads, all zero or unreadable: the page does not show whether they are two meters or one row printed two times';
        result._gateTripped = true;
        result._gateReasons = (result._gateReasons || []).concat([repeatReason]);
        if (!result._manualReview) {
          result._manualReview = true;
          result._manualReviewLabel = repeatReason;
        }
      }
      if (_meterDateConflicts.length) {
        const dateReason =
          'Meter read dates differ: ' + _meterDateConflicts.map((c) => c.field + ' ' + c.values.join(' / ')).join('; ');
        result._gateTripped = true;
        result._gateReasons = (result._gateReasons || []).concat([dateReason]);
        if (!result._manualReview) {
          result._manualReview = true;
          result._manualReviewLabel = dateReason;
        }
      }
      // The added KW Used of side-by-side meters can never be above the billed demand (the Demand Chg line is the
      // larger of the metered demand and a minimum). Above it: the rows or the line are misread, so the bill is held.
      const _kwSum = parseBillNumber(_meterCombined.kw);
      const _kwBilled = parseBillNumber(demKW);
      if (_meterCombined.kwSummed && _kwSum !== null && _kwBilled !== null && _kwSum > _kwBilled + 0.0005) {
        const kwReason = 'KW Used of the meter rows adds to ' + _kwSum.toFixed(4) + ', above the Demand Chg line ' + _kwBilled.toFixed(4);
        result._gateTripped = true;
        result._gateReasons = (result._gateReasons || []).concat([kwReason]);
        if (!result._manualReview) {
          result._manualReview = true;
          result._manualReviewLabel = kwReason;
        }
      }
      const _mrClean = (s) => (s || '').replace(/,/g, '');
      if (_meterGroup.length >= 2) {
        const m1 = _meterGroup[0],
          m2 = _meterGroup[1];
        result.Meter1_ReadStart = m1[1] || null;
        result.Meter1_ReadEnd = m1[2] || null;
        result.Meter1_StartRead = m1._fixedStartRead || _mrClean(m1[5]) || null;
        result.Meter1_EndRead = m1._fixedEndRead || _mrClean(m1[4]) || null;
        result.Meter1_ReadDiff = m1._fixedDifference || _mrClean(m1[6]) || null;
        result.Meter1_Multiplier = _mrClean(m1[7]) || null;
        result.Meter1_kWh = _rowKwhUsedText(m1) || null;
        result.Meter1_KW = _mrClean(m1[9]) || null;
        result.Meter1_RKVA = _mrClean(m1[10]) || null;
        result.Meter2_ReadStart = m2[1] || null;
        result.Meter2_ReadEnd = m2[2] || null;
        result.Meter2_StartRead = m2._fixedStartRead || _mrClean(m2[5]) || null;
        result.Meter2_EndRead = m2._fixedEndRead || _mrClean(m2[4]) || null;
        result.Meter2_ReadDiff = m2._fixedDifference || _mrClean(m2[6]) || null;
        result.Meter2_Multiplier = _mrClean(m2[7]) || null;
        result.Meter2_kWh = _rowKwhUsedText(m2) || null;
        result.Meter2_KW = _mrClean(m2[9]) || null;
        result.Meter2_RKVA = _mrClean(m2[10]) || null;
      }
    } else if (_meterCombined.type === 'solar') {
      result._meterInfo.note = 'Solar net meter: using Delivered row only for consumption';
      // Capture generation kWh from the generation (KW=0) meter row
      const _genRow = _meterCombined.received;
      if (_genRow) {
        const _genKwh = parseFloat((_genRow[8] || '').replace(/,/g, ''));
        if (_genKwh > 0) result.GenerationKwh = _genKwh.toFixed(4);
      }
    }
  }

  // Diagnostic only (item 0d47ad08 subtask 5) — never silent: rows excluded from the
  // meter_change sum because their derived service address (or, as fallback,
  // MeterMultiplier) didn't match row[0]'s (_meterGroup above). Not gated on
  // _meterCombined being truthy, since a group that shrinks to 1 row makes
  // _meterCombined null (falls through to the single-meter path) — the exclusion
  // still needs to be surfaced. Skipped for solar bills: _meterGroup is not used by
  // the solar branch, so an address mismatch there (if any) excludes nothing real.
  if (!_hasSolarLabels && _meterGroupExcluded.length) {
    result._meterRowsExcluded = _meterGroupExcluded.map((row) => ({
      address: row._addr || null,
      multiplier: (row[7] || '').replace(/,/g, '') || null,
      kWh: (row[8] || '').replace(/,/g, '') || null,
    }));
  }

  // Flag OCR digit corrections applied to meter reads
  const _digitFixes = [];
  for (const row of _meterRows) {
    if (row._fixedEndRead)
      _digitFixes.push({ field: 'EndRead', original: row._endReadOriginal, corrected: row._fixedEndRead });
    if (row._fixedStartRead)
      _digitFixes.push({ field: 'StartRead', original: row._startReadOriginal, corrected: row._fixedStartRead });
    if (row._fixedDifference)
      _digitFixes.push({ field: 'Difference', original: row._differenceOriginal, corrected: row._fixedDifference });
    if (row._kwhUsedOriginal) _digitFixes.push({ field: 'KwhUsed', original: row._kwhUsedOriginal, corrected: row[8] });
    if (row._fixedMultiplier)
      _digitFixes.push({ field: 'Multiplier', original: row._multiplierOriginal, corrected: row._fixedMultiplier });
  }
  if (_digitFixes.length) {
    result._digitCorrections = _digitFixes;
  }
  if (meterRow && meterRow._fixedMultiplier && !_isMultiMeterChange) {
    result._auto_corrected_MeterMultiplier = {
      original: meterRow._multiplierOriginal,
      corrected: meterRow._fixedMultiplier,
      reason:
        'kWh Used / Read Difference is the whole number ' +
        parseFloat(meterRow._fixedMultiplier) +
        ', one confusable digit from the scanned multiplier.',
    };
    if (meterRow._kwhUsedOriginal)
      result._auto_corrected_kWhConsumed = {
        original: meterRow._kwhUsedOriginal.replace(/,/g, ''),
        corrected: meterRow[8],
        reason: 'Read Difference x the repaired multiplier (' + meterRow._fixedMultiplier + ').',
      };
  }

  // ── Rate info for cross-validation (rate × qty vs OCR'd charge) ──
  const _rates = {};
  const _rFac = xRate(_EVG_KW.FacilitiesCharge);
  const _rDem = xRate(_EVG_KW.BilledKWCharge);
  const _rOnPk = xRate(_EVG_KW.EnergyOnPeakCharge);
  const _rOffPk = xRate(_EVG_KW.EnergyOffPeakCharge);
  const _rTiered = xRate('Energy' + SEP + C, /On\s+P[kK]|Off\s+P[kK]/i);
  let _rEca = xRate(_EVG_KW.ECACharge);
  // ── ECA changeover segment-2 recovery (item eca-segment-split, 2026-08-27) ──
  // The base scan above deliberately leaves the table-bleed fix OFF for ECA (see the
  // enableTableBleedFix comment below, item 5129e92f) because blanket-enabling it can
  // turn a PARTIAL match into something that looks "verified" and blocks Strategy C's
  // total-residual recovery for a bill where ECA's first tier has ZERO "ECA" text at
  // all (a separate bar-chart bleed, not this table).
  //
  // But on a rate-CHANGEOVER bill where "ECA" text IS present for every segment (e.g.
  // Client A Field House acct 1000006, 04/08-05/07/2026: ECA seg1 04-09..04-30 @
  // $0.01763/kWh, seg2 05-01..05-07 @ $0.01521/kWh), the base scan finds segment 1 fine
  // but segment 2's qty/rate text sits inside the same Comparative-Usage-Information
  // table-bleed window that regressed EER/PTS, so segment 2 silently drops its qty/rate
  // (only its dollar amount survives, via xChg's more tolerant per-line $ scan) and
  // renders blank in the UI.
  //
  // Re-run xRate WITH the table-bleed fix ONLY to look for MORE segments than the base
  // scan found, and accept the result ONLY if every segment the base scan already
  // anchored is reproduced byte-for-byte (qty AND rate) in the table-bleed result. That
  // equality gate is what keeps this from regressing 5129e92f's bill: there, the base
  // scan returns null (ECA's first tier has no "ECA" text for xRate's keyword match to
  // even find), so `if (_rEca)` below is false and this block never runs --
  // `_rates.ECACharge` stays unset exactly as before, still on Strategy C's
  // `unverified` list, still recovered by the total-residual formula. This can only ADD
  // a segment the base scan already anchored; it can never replace a base segment's
  // numbers or manufacture "verified" status from a single table-bled part the way
  // blanket-enabling the fix for ECA did.
  if (_rEca) {
    const _rEcaBled = xRate(_EVG_KW.ECACharge, null, true);
    if (_rEcaBled && _rEcaBled.parts.length > _rEca.parts.length) {
      // Consume one distinct bled part per base part (not a plain .some, which would let a
      // single bled part satisfy multiple base parts) so whatever remains in the pool is the
      // real "added" set beyond the base count.
      const _bledPool = _rEcaBled.parts.slice();
      const _baseCovered = _rEca.parts.every((bp) => {
        const idx = _bledPool.findIndex(
          (tp) => Math.abs(tp.qty - bp.qty) < 0.0001 && Math.abs(tp.rate - bp.rate) < 0.000001,
        );
        if (idx === -1) return false;
        _bledPool.splice(idx, 1);
        return true;
      });
      // xRate's block-scan loop (~L2109-2351) does not de-dupe: two nearby lines matching
      // the charge keyword can push the same segment twice. Require every part left in the
      // pool after consuming the base matches to be genuinely NEW -- distinct from every base
      // segment -- so a duplicate of an already-counted segment can never be adopted as an
      // "extra" segment and inflate the summed ECACharge.
      const _addedAreDistinct =
        _baseCovered &&
        _bledPool.length > 0 &&
        _bledPool.every(
          (ap) =>
            !_rEca.parts.some((bp) => Math.abs(ap.qty - bp.qty) < 0.0001 && Math.abs(ap.rate - bp.rate) < 0.000001),
        );
      if (_baseCovered && _addedAreDistinct) _rEca = _rEcaBled;
    }
  }
  // 3rd arg `true` opts EER into the Comparative-Usage-Information table-bleed
  // strip (see xRate's TABLE_MARKER/_cleanTableWindowLine comment above for
  // why ECA deliberately does NOT opt in). Item 5129e92f, 2026-06-30.
  const _rEer = xRate(_EVG_KW.EERCharge, null, true);
  // PTS sits immediately after EER in print order and is bled into by the
  // same Comparative-Usage-Information table on the same bills (Client A
  // acct 1000001 BALLFIELDS 06/01-06/29/2026) — opt in for the same
  // reason EER did above.
  const _rPts = xRate(_EVG_KW.PTSCharge, null, true);
  const _rTdc = xRate(_EVG_KW.TDCCharge);
  const _rRkva = xRate(_EVG_KW.RkVACharge);
  // ── UNIT-TYPE VALIDATION ──
  // xRate's GAP tolerance (40 chars including newlines) can occasionally match qty/rate
  // from the NEXT charge line when the current line's qty/rate was OCR-garbled. On
  // Bill 30 LHS page 58, xRate for EnergyOffPeakCharge captured RkVA Chg's
  // {qty: 116.04, rate: 0.663, unit: 'kW'} because the Off-Peak line's own qty was
  // unreadable. Reject any kWh-based charge that came back with unit='kW' — it's
  // definitely cross-field aliasing.
  const _unitIsKwh = (r) => r && r.unit && r.unit.toLowerCase().includes('h');
  const _unitIsKw = (r) => r && r.unit && !r.unit.toLowerCase().includes('h');
  const _kwhCharges = [_rOnPk, _rTiered, _rOffPk, _rEca, _rEer, _rPts];
  for (let _i = 0; _i < _kwhCharges.length; _i++) {
    if (_kwhCharges[_i] && _unitIsKw(_kwhCharges[_i])) {
      _kwhCharges[_i] = null;
    }
  }
  const [_rOnPkOk, _rTieredOk, _rOffPkOk, _rEcaOk, _rEerOk, _rPtsOk] = _kwhCharges;
  // Facilities/Demand/TDC/RkVA are kW-based — same check in reverse.
  const _rFacOk = _unitIsKw(_rFac) ? _rFac : null;
  const _rDemOk = _unitIsKw(_rDem) ? _rDem : null;
  const _rTdcOk = _unitIsKw(_rTdc) ? _rTdc : null;
  const _rRkvaOk = _unitIsKw(_rRkva) ? _rRkva : null;

  if (_rFacOk) _rates.FacilitiesCharge = _rFacOk;
  if (_rDemOk) _rates.BilledKWCharge = _rDemOk;
  if (_rOnPkOk || _rTieredOk) {
    // Combine on-peak and tiered (changeover bills have both)
    // Flatten inner parts from both sources so each individual charge line is preserved
    const allParts = [_rOnPkOk, _rTieredOk].filter(Boolean).flatMap((r) => r.parts || [r]);
    const _allPartsQty = allParts.reduce((s, r) => s + r.qty, 0);
    const _allPartsComputed = allParts.reduce((s, r) => s + r.computed, 0);
    _rates.EnergyOnPeakCharge = {
      qty: _allPartsQty,
      rate: _blendRate(allParts, true, _allPartsQty, _allPartsComputed),
      unit: allParts[0].unit,
      computed: _allPartsComputed,
      parts: allParts,
    };
  }
  if (_rOffPkOk) _rates.EnergyOffPeakCharge = _rOffPkOk;
  // Flag energy format: 'on_off_peak' if On-Peak found, 'tiered' if only tiered, 'changeover' if both
  if (_rOnPkOk && _rTieredOk) result._energyFormat = 'changeover';
  else if (_rOnPkOk || _rOffPkOk) result._energyFormat = 'on_off_peak';
  else if (_rTieredOk) result._energyFormat = 'tiered';
  if (_rEcaOk) _rates.ECACharge = _rEcaOk;
  if (_rEerOk) _rates.EERCharge = _rEerOk;
  if (_rPtsOk) _rates.PTSCharge = _rPtsOk;
  if (_rTdcOk) _rates.TDCCharge = _rTdcOk;
  if (_rRkvaOk) _rates.RkVACharge = _rRkvaOk;
  if (_taxExemptParts.length > 1) {
    _rates.TaxExemptDelivery = {
      qty: null,
      rate: null,
      unit: null,
      computed: _taxExemptParts.reduce((a, b) => a + b, 0),
      parts: _taxExemptParts.map((v) => ({ qty: null, rate: null, unit: null, computed: v, ocrCharge: v })),
    };
  }
  if (_franchiseParts.length > 1) {
    _rates.FranchiseFee = {
      qty: null,
      rate: null,
      unit: null,
      computed: _franchiseParts.reduce((a, b) => a + b, 0),
      parts: _franchiseParts.map((v) => ({ qty: null, rate: null, unit: null, computed: v, ocrCharge: v })),
    };
  }
  if (_salesTaxParts.length > 1) {
    _rates.SalesTax = {
      qty: null,
      rate: null,
      unit: null,
      computed: _salesTaxParts.reduce((a, b) => a + b, 0),
      parts: _salesTaxParts.map((v) => ({ qty: null, rate: null, unit: null, computed: v, ocrCharge: v })),
    };
  }
  for (const [chargeKey, partAmounts] of Object.entries(_xChgParts)) {
    if (!_rates[chargeKey]) {
      _rates[chargeKey] = {
        qty: null,
        rate: null,
        unit: null,
        computed: partAmounts.reduce((a, b) => a + b, 0),
        parts: partAmounts.map((v) => ({ qty: null, rate: null, unit: null, computed: v, ocrCharge: v })),
      };
    } else if (partAmounts.length > (_rates[chargeKey].parts || []).length) {
      const existingParts = _rates[chargeKey].parts || [];
      const existingAmounts = existingParts.map((p) => p.ocrCharge ?? p.computed);
      for (const amt of partAmounts) {
        const matchIdx = existingAmounts.indexOf(amt);
        if (matchIdx >= 0) {
          existingAmounts.splice(matchIdx, 1);
          continue;
        }
        existingParts.push({
          qty: null,
          rate: null,
          unit: existingParts[0]?.unit || null,
          computed: amt,
          ocrCharge: amt,
        });
      }
      _rates[chargeKey].parts = existingParts;
      // 2026-07-08 (client-a-8f39b3ee): a part xRate fully parsed (has BOTH qty and
      // rate) already carries a trustworthy rate-derived `computed` — prefer it over
      // `ocrCharge`, which can be a garbled OCR digit misread (e.g. Site G May
      // bill: printed "$82.08" vs. the true 5455.7967 kWh x $0.01521 = $82.98 — a
      // genuine $0.90 OCR error the per-part validator, energy-savings.js ~3450-3465,
      // already flags but this recompute was silently erasing at the field level).
      // Only fall back to ocrCharge/computed for parts xChg supplied that xRate could
      // not parse at all (qty AND rate both null) — those have no rate-derived value
      // to prefer in the first place.
      _rates[chargeKey].computed = existingParts.reduce(
        (s, p) => s + (p.qty != null && p.rate != null ? p.computed : (p.ocrCharge ?? p.computed)),
        0,
      );
    }
  }
  // (c) Detached amount column: labels with qty x rate on one side, the dollar amounts as a block elsewhere.
  _evgReadDetachedAmounts(tc, result, _rates, _xChgParts, _EVG_KW, {
    getAmt,
    taxExemptRe: _taxExemptRe,
    customerLabel: custChg === null,
  });
  if (Object.keys(_rates).length) result._rates = _rates;
  if (Object.keys(_xChgParts).length) result._xChgParts = _xChgParts;

  // Extract individual per-unit rates and compute totals for bill storage
  const _gr = (k) => (_rates[k] && _rates[k].rate > 0 ? _rates[k].rate : 0);
  const _wavg = (k) => {
    const ri = _rates[k];
    if (!ri) return 0;
    if (ri.parts && ri.parts.length > 1) {
      const totalQty = ri.parts.reduce((s, p) => s + (p.qty || 0), 0);
      if (totalQty > 0) {
        return ri.parts.reduce((s, p) => s + (p.qty || 0) * (p.rate || 0), 0) / totalQty;
      }
    }
    return ri.rate || 0;
  };
  const _getQty = (k) => {
    const ri = _rates[k];
    if (!ri) return 0;
    if (ri.parts && ri.parts.length > 1) return ri.parts.reduce((s, p) => s + (p.qty || 0), 0);
    return ri.qty || 0;
  };
  // 2026-08-26 (fix/rate-falsy-zero) — `_gr`/`_wavg` both return the number 0
  // for two different reasons: (a) the charge line was found and its real
  // rate is $0.00, or (b) the charge line was never found on the bill at
  // all (no entry in `_rates[k]`). The old `|| null` pattern could not tell
  // these apart and collapsed BOTH to null, which broke ground-truth checks
  // for bills with a genuine $0.00 rate (e.g. Client C EER). Presence in
  // `_rates[k]` is set only when `xRate()` actually matched that charge line
  // (see `if (_rXxxOk) _rates.XxxCharge = _rXxxOk;` above) — use THAT as the
  // gate instead of the numeric result, so a real 0 is preserved and an
  // absent charge still emits null (never a fabricated 0).
  const _rateOrNull = (chargeKey, rawVal) => (_rates[chargeKey] ? rawVal : null);
  result.FacilitiesRate = _rateOrNull('FacilitiesCharge', _gr('FacilitiesCharge'));
  result.DemandRate = _rateOrNull('BilledKWCharge', _gr('BilledKWCharge'));
  result.TDCRate = _rateOrNull('TDCCharge', _gr('TDCCharge'));
  result.RkVARate = _rateOrNull('RkVACharge', _gr('RkVACharge'));
  result.OnPeakRate = _rateOrNull('EnergyOnPeakCharge', _gr('EnergyOnPeakCharge'));
  result.OffPeakRate = _rateOrNull('EnergyOffPeakCharge', _gr('EnergyOffPeakCharge'));
  result.ECARate = _rateOrNull('ECACharge', _wavg('ECACharge'));
  result.EERRate = _rateOrNull('EERCharge', _wavg('EERCharge'));
  result.PTSRate = _rateOrNull('PTSCharge', _wavg('PTSCharge'));
  // Total rates: total charges / total quantity (effective rate)
  // Canonical 5-charge sum (computations/rates.js sumElectricEnergyCharges), loaded before this file.
  const _kwhChargeSum = sumElectricEnergyCharges(result);
  const _totalKwh = parseBillNumber(result.kWhConsumed);
  result.TotalKWhRate = _totalKwh > 0 && _kwhChargeSum > 0 ? _kwhChargeSum / _totalKwh : null;
  const _kwChargeSum =
    parseBillNumber(result.FacilitiesCharge) +
    parseBillNumber(result.BilledKWCharge) +
    parseBillNumber(result.TDCCharge);
  const _totalKw =
    parseBillNumber(result.BilledKW) || parseBillNumber(result.ActualKW) || parseBillNumber(result.FacilitiesKW);
  result.TotalKWRate = _totalKw > 0 && _kwChargeSum > 0 ? _kwChargeSum / _totalKw : null;

  // Reconcile xChg totals with xRate computed totals: when xRate found
  // multi-part charges that xChg missed (e.g. EER Part 2 has no OCR dollar
  // amount so xChg only captured Part 1's $0.00), use the xRate computed sum.
  // 2026-10-15: the sum is stored only when every part has its printed amount (a sum of ink). A sum that needs
  // qty x rate for any part is proposed (_proposed_<field>) and the bill is held with that reason.
  for (const [chargeField, ri] of Object.entries(_rates)) {
    if (!ri || !ri.parts || ri.parts.length < 2) continue;
    const computedTotal = ri.parts.reduce((s, p) => s + (p.ocrCharge != null ? p.ocrCharge : p.computed), 0);
    const currentVal = parseBillNumberOrZero(result[chargeField]);
    if (computedTotal > currentVal + 0.01) {
      if (ri.parts.every((p) => p.ocrCharge != null)) {
        result[chargeField] = computedTotal.toFixed(2);
      } else {
        result['_proposed_' + chargeField] = {
          value: computedTotal.toFixed(2),
          reason:
            'not read from the page; ' +
            ri.parts.map((p) => (p.ocrCharge != null ? '$' + p.ocrCharge : p.qty + ' ' + (p.unit || '') + ' x $' + p.rate)).join(' + ') +
            ' gives',
          parts: ri.parts.map((p) => ({ qty: p.qty, rate: p.rate, unit: p.unit, computed: p.computed, ocrCharge: p.ocrCharge })),
        };
      }
    }
  }

  // Utility E business rule: Bill Offset and Tax Exempt Delivery are always
  // mirror opposites — same absolute amount, opposite signs. If either
  // is present but the other is missing, derive the missing one.
  // Previously only ran one direction (TaxExempt → BillOffset), so a
  // bill where the TaxExempt line was OCR-garbled (e.g. Site K Elementary
  // Oct 2025 where "Tax ‘exempt" broke the regex) lost the $790.51
  // value even though BillOffset captured "-$790.51".
  // Guard: do NOT apply mirror rule on parallel-generation bills (SolarCredit present).
  // On those bills the credit is a Parallel Generation Credit, NOT a TaxExemptDelivery mirror.
  // 2026-10-15: the two lines cancel, so the mirror changes no cost; the filled side is marked
  // _mirror_filled_<field> (shown on hover, no hold). Real-data sweep: OCR drops the "Bill offset" line on
  // about 1 bill in 6; a hold there would warn where no usage, kW or cost changes.
  const _teVal = parseBillNumber(result.TaxExemptDelivery);
  const _boVal = parseBillNumber(result.BillOffset);
  if (result.SolarCredit) {
    // Parallel-gen bill: suppress mirror derivation entirely
  } else if (_teVal && !_boVal) {
    result.BillOffset = '-' + Math.abs(_teVal).toFixed(2);
    result._mirror_filled_BillOffset = { from: 'TaxExemptDelivery', value: result.BillOffset };
  } else if (_boVal && !_teVal) {
    // BillOffset is negative; TaxExemptDelivery is the positive mirror.
    result.TaxExemptDelivery = Math.abs(_boVal).toFixed(2);
    result._mirror_filled_TaxExemptDelivery = { from: 'BillOffset', value: result.TaxExemptDelivery };
  } else if (_teVal && _boVal) {
    // Both extracted. The Utility E bill often prints the Bill Offset line
    // without an explicit minus sign (e.g. Bill 29 "Bill offset voices, $629.18"),
    // so OCR captures it as positive and the sign gets lost. Enforce the
    // mirror rule: TaxExempt positive, BillOffset negative, equal magnitude.
    const teAbs = Math.abs(_teVal);
    const boAbs = Math.abs(_boVal);
    // Always enforce mirror rule — TaxExemptDelivery and BillOffset must
    // cancel out. OCR often misreads one digit (e.g. 1556 vs 1566).
    // Use whichever value is closer to matching other bill arithmetic.
    // The page prints TaxExemptDelivery = -BillOffset (125 of 125 real pages and bills). Two reads that differ
    // are recorded (hover); the shown pair keeps the Tax Exempt read, as before.
    if (Math.abs(teAbs - boAbs) > 0.005) result._mirror_conflict = { taxExempt: teAbs, billOffset: boAbs };
    const avg = (teAbs + boAbs) / 2;
    result.TaxExemptDelivery = teAbs.toFixed(2);
    result.BillOffset = '-' + teAbs.toFixed(2);
  }

  // ── STRUCTURAL POSITION FALLBACK: use the printed order of the charges to recover missing values ──
  // See charge ordering constant defined above _extractUtility E.
  if (!result.CustomerCharge) {
    // Customer Charge is always the FIRST dollar amount after "Billing Details - service from"
    const lines = t.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (
        /Billing\s+Details|B[il1]{2}[il1]ng\s+D[ec]t[ao][il1]/i.test(lines[i]) &&
        /service\s+from|serv[il1]ce\s+from[:\s]/i.test(lines[i])
      ) {
        // First charge line is Customer Charge — scan next few lines for first dollar amount
        for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
          // Skip lines that are clearly Facilities or Demand (they come later)
          if (/Fac\S|Demand|Energy/i.test(lines[j])) break;
          const amt = getAmt(lines[j]);
          if (amt !== null && amt > 10 && amt < 500) {
            result.CustomerCharge = amt.toFixed(2);
            break;
          }
        }
        break;
      }
    }
  }

  // ── METER NUMBER EXTRACTION ──
  if (!result.MeterNumber) {
    const meterNumMatch =
      t.match(/Meter\s*(?:Number|No|#|Num)[^A-Za-z0-9\n]*(\d[\d\-A-Z]{3,20})/im) ||
      t.match(/Meter\s*:\s*(\d[\d\-A-Z]{3,20})/im);
    if (meterNumMatch) result.MeterNumber = meterNumMatch[1].trim();
  }

  // ── SMART FALLBACKS: infer missing meter/usage fields from available data ──

  // 1. ActualKW fallback from BilledKW/TDCkW. Two trigger conditions:
  //    a) BilledKW is not a whole number → it's the real metered demand, not a floor
  //    b) BilledKW === TDCkW → the same demand drove both charge lines, so it's the
  //       real reading (the LGS Secondary 200 kW floor would diverge these values).
  if (!result.ActualKW && result.BilledKW) {
    const bkw = parseBillNumberOrZero(result.BilledKW);
    const tkw = parseBillNumberOrZero(result.TDCkW);
    if (bkw > 0) {
      const nonWhole = bkw % 1 !== 0;
      const matchesTDC = tkw > 0 && Math.abs(bkw - tkw) < 0.01;
      if (nonWhole || matchesTDC) result.ActualKW = result.BilledKW;
    }
  }

  // 2. kWhConsumed fallback from largest kWh value in billing details
  if (!result.kWhConsumed) {
    const allKwh = [...t.matchAll(/([\d,]+\.\d+)\s*kWh/gi)]
      .map((m) => parseFloat(m[1].replace(/,/g, '')))
      .filter((v) => v > 100 && v < 2000000);
    if (allKwh.length) result.kWhConsumed = String(Math.max(...allKwh));
  }

  // 3. MeterReadStart/End: validate as date (MM/DD) and close to BillingPeriod dates
  // Meter read dates should always be within ~5 days of the billing period start/end
  const _validateMeterDate = (meterDateStr, billingDateStr) => {
    if (!meterDateStr) return null;
    // Must look like a date: 1-2 digit month / 1-2 digit day
    const dm = String(meterDateStr).match(/^(\d{1,2})\/?(\d{1,2})$/);
    if (!dm) return null;
    const mo = parseInt(dm[1], 10),
      dy = parseInt(dm[2], 10);
    if (mo < 1 || mo > 12 || dy < 1 || dy > 31) return null;
    // If we have a billing period date, check proximity (within 5 days)
    if (billingDateStr) {
      try {
        const bp = (parseLocalISODate(billingDateStr) || new Date(billingDateStr));
        if (!isNaN(bp)) {
          // Build a full date using billing period's year
          const mrd = new Date(bp.getFullYear(), mo - 1, dy);
          // Handle year boundary (Dec billing → Jan meter read or vice versa)
          if (Math.abs(mrd - bp) > 180 * 86400000) {
            mrd.setFullYear(mrd.getFullYear() + (mrd < bp ? 1 : -1));
          }
          const daysDiff = Math.abs(mrd - bp) / 86400000;
          if (daysDiff > 5) return null; // too far from billing period — likely OCR garbage
        }
      } catch (e) {}
    }
    return String(mo).padStart(2, '0') + '/' + String(dy).padStart(2, '0');
  };
  // Validate existing MeterReadStart/End values
  result.MeterReadStart = _validateMeterDate(result.MeterReadStart, result.BillingPeriodStart);
  result.MeterReadEnd = _validateMeterDate(result.MeterReadEnd, result.BillingPeriodEnd);
  // Fallback from billing period dates (meter read = billing +1 day)
  if (!result.MeterReadStart && result.BillingPeriodStart) {
    try {
      const d = (parseLocalISODate(result.BillingPeriodStart) || new Date(result.BillingPeriodStart));
      d.setDate(d.getDate() + 1);
      result.MeterReadStart = String(d.getMonth() + 1).padStart(2, '0') + '/' + String(d.getDate()).padStart(2, '0');
    } catch (e) {}
  }
  if (!result.MeterReadEnd && result.BillingPeriodEnd) {
    try {
      const d = (parseLocalISODate(result.BillingPeriodEnd) || new Date(result.BillingPeriodEnd));
      d.setDate(d.getDate() + 1);
      result.MeterReadEnd = String(d.getMonth() + 1).padStart(2, '0') + '/' + String(d.getDate()).padStart(2, '0');
    } catch (e) {}
  }
  // NumberOfDays from the validated read dates (one rule), with the printed Days column as the check.
  _evgSetNumberOfDays(result, _printedDays, _billDate);

  // 4. ActualRKVA comes only from the meter table (RKVA Used). The "RkVA Chg N kW" quantity is the billed RkVA, a different number
  // (a scanned 2026-11 bill: 6.4320 billed, 157.2480 used): no fallback to it; an unread column stays blank.

  // 5. THREE-WAY VERIFICATION: qty × rate = charge
  // For each charge line, if we have any 2 of {qty, rate, charge}, compute and verify the 3rd.
  // Also recover missing kW/kWh values from charge/rate, and missing charges from qty×rate.
  if (result._rates) {
    // Map charge fields to their quantity fields
    const QTY_MAP = {
      FacilitiesCharge: 'FacilitiesKW',
      BilledKWCharge: 'BilledKW',
      TDCCharge: 'TDCkW',
      RkVACharge: null, // RkVA qty is in rate info but not a separate field
      EnergyOnPeakCharge: null,
      EnergyOffPeakCharge: null, // kWh qty from rate info
      ECACharge: null,
      EERCharge: null,
      PTSCharge: null,
    };
    // Map charge fields to the stored per-unit rate field on `result` (bug
    // ade32899). result.<X>Rate is read from result._rates[chargeField].rate
    // ABOVE this loop (~line 4231, via `_gr`/`_wavg`) — a one-time snapshot
    // taken before this three-way verification runs. When the
    // SINGLE-PART RATE AUTO-CORRECTION below replaces the stored rate in
    // result._rates, that snapshot is stale unless this map is used to push
    // the corrected value into the top-level field too.
    const RATE_FIELD_MAP = {
      FacilitiesCharge: 'FacilitiesRate',
      BilledKWCharge: 'DemandRate',
      TDCCharge: 'TDCRate',
      RkVACharge: 'RkVARate',
      EnergyOnPeakCharge: 'OnPeakRate',
      EnergyOffPeakCharge: 'OffPeakRate',
      ECACharge: 'ECARate',
      EERCharge: 'EERRate',
      PTSCharge: 'PTSRate',
    };
    for (const [chargeField, ri] of Object.entries(result._rates)) {
      if (!ri || ri.rate <= 0) continue;
      const qtyField = QTY_MAP[chargeField];
      const chargeVal = parseBillNumberOrZero(result[chargeField]);
      const parts = ri.parts || [ri];

      // ── PER-PART VALIDATION ──
      // Every charge line gets the same validation: qty × rate × (prorationRatio) ≈ ocrCharge.
      // For multi-line charges (split demand, split ECA, etc.), each line is checked independently.
      // If the line has "(for N of Y days)" proration, the expected charge is prorated too —
      // otherwise prorated charges falsely appear as big mismatches.
      const partDetails = [];
      for (const part of parts) {
        const ratio = part.prorationNum && part.prorationDen ? part.prorationNum / part.prorationDen : 1;
        const expected = Math.round(part.qty * part.rate * ratio * 100) / 100;
        const actual = part.ocrCharge ?? part.computed;
        const diff = Math.abs(expected - actual);
        partDetails.push({
          qty: part.qty,
          rate: part.rate,
          unit: part.unit,
          computed: expected,
          ocrCharge: actual,
          diff,
          valid: diff <= 0.05,
        });
      }

      // Verify the sum of per-line charges matches the extracted total charge
      const computedTotal = Math.round(parts.reduce((s, p) => s + p.computed, 0) * 100) / 100;
      const ocrTotal = parts.reduce((s, p) => s + (p.ocrCharge ?? p.computed), 0);
      const totalDiff = Math.abs(ocrTotal - chargeVal);

      if (totalDiff > 0.1 && chargeVal > 0) {
        result['_rate_mismatch_' + chargeField] = {
          splitCharge: parts.length > 1,
          parts: partDetails,
          computedTotal,
          ocrTotal: Math.round(ocrTotal * 100) / 100,
          actualCharge: chargeVal,
          diff: totalDiff,
        };
      }

      // Flag any individual parts where qty × rate ≠ ocrCharge
      const badParts = partDetails.filter((p) => !p.valid);
      if (badParts.length > 0) {
        result['_part_mismatches_' + chargeField] = badParts;
      }

      // ── SINGLE-PART RATE AUTO-CORRECTION (Bug aa94a957, fixed for ade32899) ──
      // When OCR reads a rate that doesn't match charge ÷ qty (e.g. $0.08266 instead
      // of $0.03266), derive the correct rate as charge / qty and replace it in _rates.
      // Only applies when: exactly one part, charge is known (>0), qty is known (>0),
      // and the mismatch exceeds 5% of the RATE. This avoids touching valid small
      // rounding errors while catching OCR digit-substitution errors like the above.
      //
      // ade32899: the tolerance used to be `diff / chargeVal` — dollars-per-kW
      // divided by dollars, a unit mismatch that made the gate near-impossible
      // to trip on small charges. Client A Site H RkVA: ocr rate 0.883 vs
      // derived 0.663 (33% off) on an $11.79 charge computed to 1.9% under the
      // old formula and never corrected. Comparing the diff to the derived rate
      // itself (a true percentage of the rate) is what the other rate cross-checks
      // in this file compare against (see RATE_FROM_CHARGE_QTY's sanity ceiling).
      if (parts.length === 1 && chargeVal > 0 && parts[0].qty > 0 && badParts.length > 0) {
        const _ocr_rate = parts[0].rate;
        const _derived_rate = chargeVal / parts[0].qty;
        const _pctDiff = _derived_rate > 0 ? Math.abs(_ocr_rate - _derived_rate) / _derived_rate : Infinity;
        // fdc85759: a digit-3 misread can sit inside the 5% band (printed 0.03723 read as 0.038723 is
        // 4% off), so the % test alone leaves the wrong rate on the bill. There the charge is NOT
        // assumed to be right: the rate is changed only if a one-digit repair of the printed rate
        // (8 or 9 read for 3, or one extra digit) makes qty x rate equal the line's own charge.
        const _pr = parts[0];
        const _prorated = !!(_pr.prorationNum && _pr.prorationDen);
        const _repairedRate =
          _pctDiff > 0.05 || _prorated
            ? null
            : _evgRateDigitRepair(_ocr_rate, _pr.qty, chargeVal) ||
              (_evgChargesReconcile(result) ? _evgRateOneDigitRepair(_ocr_rate, _pr.qty, chargeVal) : null);
        if (_pctDiff > 0.05 || _repairedRate !== null) {
          const _newRate = _repairedRate !== null ? _repairedRate : _derived_rate;
          // Replace the stale rate in _rates so downstream consumers use the correct value
          // computed is the part's charge too: the old value (qty x the misread rate) stayed on the record, so
          // the record's qty x rate no longer gave its computed (1999.9006 x 0.05734 shown with 115.67).
          result._rates[chargeField] = Object.assign({}, ri, {
            rate: _newRate,
            computed: chargeVal,
            parts: [Object.assign({}, parts[0], { rate: _newRate, computed: chargeVal })],
          });
          result['_rate_repair_' + chargeField] = {
            ocrRate: _ocr_rate,
            derivedRate: _newRate,
            charge: chargeVal,
            qty: parts[0].qty,
            prorationNum: _pr.prorationNum || null,
            prorationDen: _pr.prorationDen || null,
            reason: _repairedRate !== null ? 'digit_repair' : 'charge_div_qty',
          };
          // ade32899: the top-level result.<X>Rate field was already snapshotted
          // from the pre-correction _rates entry earlier in this function (~line
          // 4231) — push the corrected value there too, or it silently keeps
          // feeding the OCR-misread rate into saved bills and downstream math.
          const _rateField = RATE_FIELD_MAP[chargeField];
          if (_rateField) result[_rateField] = _newRate;
          // Clear the mismatch flags — the correction resolves them
          delete result['_rate_mismatch_' + chargeField];
          delete result['_part_mismatches_' + chargeField];
        } else if (!_prorated && Math.abs(_pr.qty * _pr.rate - chargeVal) > 0.05 + _pr.qty * 0.00001) {
          // One line, no proration: quantity x printed rate must give the printed charge (within the rounding of a 5
          // digit rate). It does not, no one-digit repair is proved, and the rate is within 5% of charge / quantity, so
          // the quantity, the rate or the charge is misread and the page cannot say which. Held, never guessed.
          const lineReason =
            chargeField + ': ' + _pr.qty + ' ' + (_pr.unit || '') + ' x $' + _pr.rate + ' gives $' + (_pr.qty * _pr.rate).toFixed(2) + ' but the printed charge is $' + chargeVal.toFixed(2) + '. Check the PDF.';
          result._gateTripped = true;
          result._gateReasons = (result._gateReasons || []).concat([lineReason]);
          result._gateReasonFields = (result._gateReasons || []).map((r, i) => (result._gateReasonFields && result._gateReasonFields[i]) || null);
        }
      } else if (parts.length > 1 && badParts.length > 0 && _evgChargesReconcile(result)) {
        // 2026-10-15: MULTI-PART one-digit rate repair (ECA split at a rate change: 2 kWh lines). Each bad
        // line is repaired from its OWN printed charge and qty (_evgRateOneDigitRepair); every bad line must
        // repair, lines must not be prorated, and the qty must differ per line (kWh lines add up). The
        // printed charges and quantities are never changed; only the read rate of the bad line is.
        const _qtyDiffers = parts.some((p) => Math.abs(p.qty - parts[0].qty) >= 0.01);
        const _fixedParts = parts.map((p) => {
          const ok = p.prorationNum && p.prorationDen ? false : partDetails[parts.indexOf(p)].valid;
          if (ok) return p;
          if (p.prorationNum && p.prorationDen) return null;
          const nr = p.ocrCharge != null ? _evgRateOneDigitRepair(p.rate, p.qty, p.ocrCharge) : null;
          return nr === null ? null : Object.assign({}, p, { rate: nr, computed: p.ocrCharge });
        });
        if (_qtyDiffers && _fixedParts.every((p) => p)) {
          const _totQty = _fixedParts.reduce((s, p) => s + p.qty, 0);
          const _newRate = _fixedParts.reduce((s, p) => s + p.qty * p.rate, 0) / _totQty;
          result._rates[chargeField] = Object.assign({}, ri, {
            rate: _newRate,
            qty: _totQty,
            computed: _fixedParts.reduce((s, p) => s + p.computed, 0),
            parts: _fixedParts,
          });
          result['_rate_repair_' + chargeField] = {
            ocrRate: ri.rate,
            derivedRate: _newRate,
            charge: chargeVal,
            qty: _totQty,
            reason: 'digit_repair',
          };
          const _rateField = RATE_FIELD_MAP[chargeField];
          if (_rateField) result[_rateField] = _newRate;
          delete result['_rate_mismatch_' + chargeField];
          delete result['_part_mismatches_' + chargeField];
        }
      } else if (parts.length === 1 && badParts.length > 0) {
        // ade32899: single-part mismatch detected but charge or qty is missing,
        // so the rate can't be derived and re-checked. Don't leave the
        // known-bad OCR rate on the record for downstream math to trust —
        // clear the top-level rate field and leave the mismatch flag in place
        // so the bill still surfaces for review, the same as an undeliverable
        // charge/qty elsewhere in this reconciliation.
        const _rateField = RATE_FIELD_MAP[chargeField];
        if (_rateField) result[_rateField] = null;
      }

      // For kW charges with a qty field: validate the extracted kW against the parts
      if (qtyField) {
        const qtyVal = parseBillNumber(result[qtyField]);
        if (qtyVal > 0) {
          // For split kW charges, all parts use the same kW — don't sum them
          const partKW = parts[0].qty;
          const allSameKW = parts.every((p) => Math.abs(p.qty - partKW) < 0.01);
          if (allSameKW && Math.abs(qtyVal - partKW) < 0.01) {
            // Extracted kW matches the charge lines — all good
          } else if (!allSameKW) {
            // Different kW values across parts (unusual) — leave as-is
          }
        } else if (parts.length > 0 && !/h/i.test(String(parts[0].unit || ''))) {
          // Missing kW — recover from the first part (a quantity printed in kWh is never a kW: 2026-12-31)
          result[qtyField] = parts[0].qty.toFixed(4);
          result['_rate_filled_' + qtyField] = true;
        }
      }

      // Missing charge: qty x rate is not a value printed on the page, so it is never stored (2026-10-15).
      // It is proposed with its parts and the bill is held with that reason.
      if (chargeVal <= 0 && computedTotal > 0) {
        result['_proposed_' + chargeField] = {
          value: computedTotal.toFixed(2),
          reason:
            'not read from the page; ' +
            parts.map((p) => p.qty + ' ' + (p.unit || '') + ' x $' + p.rate).join(' + ') +
            ' gives',
          parts: parts.map((p) => ({ qty: p.qty, rate: p.rate, unit: p.unit, computed: p.computed })),
        };
      }
      // ── MULTI-PART CHARGE RECOVERY ──
      // When xChg captured only the FIRST part of a kW-charge that was split across a
      // rate change (e.g. Bill 23 TDC Chg on LHS pages 50-51), chargeVal is
      // significantly less than the parts sum. Replace with computedTotal which now
      // respects the date-range proration added above.
      //
      // GATED on "all parts share the same qty" — that's the structural signature of
      // rate-change proration (same peak kW, different rate tiers). kWh charges with
      // tiered rates have DIFFERENT qty per part (kWh consumed in each tier) and must
      // NOT be touched by recovery — their xChg sum is already correct.
      else if (parts.length > 1 && computedTotal > 0 && chargeVal > 0) {
        // ── OCR GROUND-TRUTH DEFENSE ──
        // If the sum of the per-part OCR'd charges reconciles with the top-level OCR
        // charge within $0.02, the bill's own arithmetic is self-consistent — trust it
        // and do NOT substitute computedTotal, which can be wrong (proration bugs, rate
        // misreads, tier-boundary misattribution). computed is math; ocrCharge is ink.
        // Bill 1 ECA on LHS.pdf: ocrCharges 158.97 + 2027.18 = 2186.15 exactly matches
        // result.ECACharge=2186.15; computedTotal came back as 1910.42 due to proration
        // bugs. Without this gate, recovery clobbered the correct OCR value with wrong math.
        const ocrReconciles = Math.abs(ocrTotal - chargeVal) <= 0.02;
        if (!ocrReconciles) {
          const firstQty = parts[0].qty;
          const allSameQty = parts.every((p) => Math.abs(p.qty - firstQty) < 0.01);
          if (allSameQty) {
            const diff = Math.abs(chargeVal - computedTotal);
            const rel = diff / computedTotal;
            if (diff > 0.5 && rel > 0.1) {
              result[chargeField] = computedTotal.toFixed(2);
              result['_multi_part_recovered_' + chargeField] = {
                original: chargeVal.toFixed(2),
                corrected: computedTotal.toFixed(2),
                partsCount: parts.length,
              };
            }
          }
        }
      }
      // ── SINGLE-PART CHARGE RECOVERY (Update 85) ──
      // When a charge line has exactly one part, that part's OCR charge column
      // came back null (meaning it was garbled/truncated on the line), and the
      // top-level chargeVal differs materially from qty × rate, trust the math.
      // Classic case: LHS.pdf page 58 Bill 30 — EER charge column was OCR'd as
      // just "06" (column cutoff) so parts[0].ocrCharge = null, and the top-level
      // EER regex reached forward and captured PTS's $86.61. qty × rate = 57.06
      // is ground truth here because the rate was successfully parsed from the
      // same line (via "$0.00056 per kWh") and qty matches kWhConsumed.
      else if (parts.length === 1 && parts[0].ocrCharge == null && computedTotal > 0 && chargeVal > 0) {
        const diff = Math.abs(chargeVal - computedTotal);
        if (diff > 0.5) {
          result[chargeField] = computedTotal.toFixed(2);
          result['_single_part_recovered_' + chargeField] = {
            original: chargeVal.toFixed(2),
            corrected: computedTotal.toFixed(2),
            reason: 'ocr_null_charge_bleed',
          };
          // The mismatch that triggered recovery is now resolved — clear the stale
          // flags so _postExtractionVerify's final decision doesn't treat them as
          // unresolved contamination and block trusting compSum.
          delete result['_rate_mismatch_' + chargeField];
          delete result['_part_mismatches_' + chargeField];
        }
      }

      // ── MULTI-PART NULL-OCR FLAG CLEANUP ──
      // For kWh charges (ECA, EER, PTS) where all parts have ocrCharge == null,
      // per-part validation flags are false alarms — the parts were garbled but
      // the total charge was correct or recovered. Clear the stale flag.
      if (parts.length > 1 && result['_part_mismatches_' + chargeField]) {
        const allPartsOcrNull = parts.every((p) => p.ocrCharge == null);
        if (allPartsOcrNull) {
          delete result['_part_mismatches_' + chargeField];
        }
      }

      // ── POPULATE TOP-LEVEL kWh QTY FIELDS FOR SAVE PATH ──
      // The save paths (_saveSinglePDFBill, _applyDupUpdate, _saveBillToMatchedMeter)
      // read result.OnPeakKWh / result.OffPeakKWh when building the Utility Data row.
      // Without this, onPeakKwh / offPeakKwh stay null in the saved row even though
      // onPeakCost / offPeakCost populate from the charge dollars. The kWh qty lives
      // in _rates.EnergyOn(Off)PeakCharge.qty — mirror it to the top-level result.
      const KWH_QTY_MAP = {
        EnergyOnPeakCharge: 'OnPeakKWh',
        EnergyOffPeakCharge: 'OffPeakKWh',
      };
      // Only a leg whose dollar charge was read from the page gives its qty (2026-10-15): a qty read from a
      // block that reached into another line (no charge of its own) is not this leg's quantity.
      const kwhField = KWH_QTY_MAP[chargeField];
      if (kwhField && ri.qty > 0 && ri.unit && ri.unit.toLowerCase().includes('h') && chargeVal > 0) {
        const existing = parseBillNumber(result[kwhField]);
        if (existing <= 0) {
          result[kwhField] = ri.qty.toFixed(4);
          result['_rate_filled_' + kwhField] = true;
        }
      }
    }
    // Also try to recover TDCkW from TDCCharge/rate when xRate didn't capture the TDC rate
    // but we can derive it from the charge and a known TDC rate from the raw text
    if (!result._rates.TDCCharge && result.TDCCharge) {
      // Look for TDC rate directly in the text
      const tdcRateM = t.match(/TD[CG]\s+(?:Ch[gaq9]|C[HhNnRr][Gg]|Gh[gq9])[\s\S]{0,100}?\$?([\d.]+)\s*per\s+k[Ww](?![hH])/i);
      if (tdcRateM) {
        const tdcRate = parseFloat(tdcRateM[1]);
        const tdcCharge = parseBillNumber(result.TDCCharge);
        if (tdcRate > 0 && tdcCharge > 0) {
          const tdcQty = parseFloat((tdcCharge / tdcRate).toFixed(4));
          if (tdcQty > 0 && tdcQty < 5e6) {
            if (!result.TDCkW || result.TDCkW === null) {
              result.TDCkW = tdcQty.toFixed(4);
              result['_rate_filled_TDCkW'] = true;
            }
            // Store rate info for debug
            result._rates.TDCCharge = {
              qty: tdcQty,
              rate: tdcRate,
              unit: 'kW',
              computed: Math.round(tdcQty * tdcRate * 100) / 100,
            };
          }
        }
      }
    }
  }

  // ── On-Peak recovery from kWh identity: OnPeak + OffPeak ≈ kWhConsumed ──
  if (!result.EnergyOnPeakCharge && result.EnergyOffPeakCharge && result.kWhConsumed && _rates.EnergyOffPeakCharge) {
    const totalKwh = parseBillNumberOrZero(result.kWhConsumed);
    const offPkKwh = _rates.EnergyOffPeakCharge.qty || 0;
    const onPkKwh = totalKwh - offPkKwh;
    if (onPkKwh > 0) {
      const _coreSum =
        parseBillNumber(result.CustomerCharge) +
        parseBillNumber(result.FacilitiesCharge) +
        parseBillNumber(result.BilledKWCharge) +
        parseBillNumber(result.EnergyOffPeakCharge) +
        parseBillNumber(result.ECACharge) +
        parseBillNumber(result.EERCharge) +
        parseBillNumber(result.PTSCharge) +
        parseBillNumber(result.TDCCharge) +
        parseBillNumber(result.RkVACharge) +
        parseBillNumber(result.TaxExemptDelivery) +
        parseBillNumber(result.BillOffset) +
        parseBillNumber(result.FranchiseFee) +
        parseBillNumber(result.SalesTax) +
        parseBillNumber(result.MiscellaneousCharge);
      const _coreTotal = parseBillNumber(result.TotalCurrentCharges);
      const _onPkCharge = Math.round((_coreTotal - _coreSum) * 100) / 100;
      if (_onPkCharge > 0) {
        result.EnergyOnPeakCharge = _onPkCharge.toFixed(2);
        result.OnPeakKWh = onPkKwh.toFixed(4);
        result['_auto_recovered_EnergyOnPeakCharge'] = {
          original: null,
          corrected: _onPkCharge.toFixed(2),
          reason:
            'Sum gap $' +
            _onPkCharge.toFixed(2) +
            '; kWh identity: ' +
            totalKwh.toFixed(2) +
            ' - ' +
            offPkKwh.toFixed(2) +
            ' off-peak = ' +
            onPkKwh.toFixed(2) +
            ' on-peak kWh',
        };
      }
    }
  }

  // Off-Peak kWh recovery from identity: OffPeakKWh = kWhConsumed - OnPeakKWh
  // Run this whenever OffPeakKWh is missing but we have the data to derive it
  if (!result.OffPeakKWh && result.kWhConsumed && _rates.EnergyOnPeakCharge && result.OnPeakKWh) {
    const totalKwh = parseBillNumberOrZero(result.kWhConsumed);
    const onPkKwh = parseBillNumberOrZero(result.OnPeakKWh);
    const offPkKwh = totalKwh - onPkKwh;
    if (offPkKwh > 0) {
      result.OffPeakKWh = offPkKwh.toFixed(4);
      result['_auto_recovered_OffPeakKWh'] = {
        original: null,
        corrected: offPkKwh.toFixed(4),
        reason:
          'kWh identity: ' +
          totalKwh.toFixed(2) +
          ' total - ' +
          onPkKwh.toFixed(2) +
          ' on-peak = ' +
          offPkKwh.toFixed(2) +
          ' off-peak',
      };
    }
  }

  // Off-Peak charge recovery from sum gap when charge is missing
  if (result.EnergyOnPeakCharge && !result.EnergyOffPeakCharge && result.kWhConsumed && _rates.EnergyOnPeakCharge) {
    const totalKwh = parseBillNumberOrZero(result.kWhConsumed);
    const onPkKwh = _rates.EnergyOnPeakCharge.qty || 0;
    const offPkKwh = totalKwh - onPkKwh;
    if (offPkKwh > 0) {
      const _coreSum =
        parseBillNumber(result.CustomerCharge) +
        parseBillNumber(result.FacilitiesCharge) +
        parseBillNumber(result.BilledKWCharge) +
        parseBillNumber(result.EnergyOnPeakCharge) +
        parseBillNumber(result.ECACharge) +
        parseBillNumber(result.EERCharge) +
        parseBillNumber(result.PTSCharge) +
        parseBillNumber(result.TDCCharge) +
        parseBillNumber(result.RkVACharge) +
        parseBillNumber(result.TaxExemptDelivery) +
        parseBillNumber(result.BillOffset) +
        parseBillNumber(result.FranchiseFee) +
        parseBillNumber(result.SalesTax) +
        parseBillNumber(result.MiscellaneousCharge);
      const _coreTotal = parseBillNumber(result.TotalCurrentCharges);
      const _offPkCharge = Math.round((_coreTotal - _coreSum) * 100) / 100;
      if (_offPkCharge > 0) {
        result.EnergyOffPeakCharge = _offPkCharge.toFixed(2);
        if (!result.OffPeakKWh) result.OffPeakKWh = offPkKwh.toFixed(4);
        result['_auto_recovered_EnergyOffPeakCharge'] = {
          original: null,
          corrected: _offPkCharge.toFixed(2),
          reason:
            'Sum gap $' +
            _offPkCharge.toFixed(2) +
            '; kWh identity: ' +
            totalKwh.toFixed(2) +
            ' total - ' +
            onPkKwh.toFixed(2) +
            ' on-peak = ' +
            offPkKwh.toFixed(2) +
            ' off-peak',
        };
      }
    }
  }

  // Invariant check + auto-correct: OnPeakKWh + OffPeakKWh should equal kWhConsumed
  if (result.OnPeakKWh && result.OffPeakKWh && result.kWhConsumed) {
    const onPk = parseBillNumberOrZero(result.OnPeakKWh);
    const offPk = parseBillNumberOrZero(result.OffPeakKWh);
    const total = parseBillNumberOrZero(result.kWhConsumed);
    const diff = Math.abs(onPk + offPk - total);
    if (diff > 1) {
      let corrected = false;
      const onRi = _rates.EnergyOnPeakCharge;
      const offRi = _rates.EnergyOffPeakCharge;
      if (onRi && onRi.rate > 0 && parseBillNumber(result.EnergyOnPeakCharge) > 0) {
        const derivedOn = parseBillNumberOrZero(result.EnergyOnPeakCharge) / onRi.rate;
        if (derivedOn > 0 && Math.abs(derivedOn + offPk - total) < 1) {
          result['_auto_corrected_OnPeakKWh'] = {
            original: result.OnPeakKWh,
            corrected: derivedOn.toFixed(4),
            reason:
              'Derived from charge ($' +
              parseBillNumberOrZero(result.EnergyOnPeakCharge).toFixed(2) +
              ') / rate ($' +
              onRi.rate.toFixed(5) +
              ') = ' +
              derivedOn.toFixed(4) +
              ' kWh. Fixes identity: ' +
              derivedOn.toFixed(2) +
              ' + ' +
              offPk.toFixed(2) +
              ' = ' +
              total.toFixed(2),
          };
          result.OnPeakKWh = derivedOn.toFixed(4);
          if (onRi.qty) onRi.qty = derivedOn;
          corrected = true;
        }
      }
      if (!corrected && offRi && offRi.rate > 0 && parseBillNumber(result.EnergyOffPeakCharge) > 0) {
        const derivedOff = parseBillNumberOrZero(result.EnergyOffPeakCharge) / offRi.rate;
        if (derivedOff > 0 && Math.abs(onPk + derivedOff - total) < 1) {
          result['_auto_corrected_OffPeakKWh'] = {
            original: result.OffPeakKWh,
            corrected: derivedOff.toFixed(4),
            reason:
              'Derived from charge ($' +
              parseBillNumberOrZero(result.EnergyOffPeakCharge).toFixed(2) +
              ') / rate ($' +
              offRi.rate.toFixed(5) +
              ') = ' +
              derivedOff.toFixed(4) +
              ' kWh. Fixes identity: ' +
              onPk.toFixed(2) +
              ' + ' +
              derivedOff.toFixed(2) +
              ' = ' +
              total.toFixed(2),
          };
          result.OffPeakKWh = derivedOff.toFixed(4);
          if (offRi.qty) offRi.qty = derivedOff;
          corrected = true;
        }
      }
      if (!corrected) {
        const derivedOn = total - offPk;
        if (derivedOn > 0) {
          result['_auto_corrected_OnPeakKWh'] = {
            original: result.OnPeakKWh,
            corrected: derivedOn.toFixed(4),
            reason:
              'kWhConsumed (' +
              total.toFixed(2) +
              ') - OffPeakKWh (' +
              offPk.toFixed(2) +
              ') = ' +
              derivedOn.toFixed(4),
          };
          result.OnPeakKWh = derivedOn.toFixed(4);
          corrected = true;
        }
      }
      if (!corrected) {
        result['_kwh_identity_mismatch'] = {
          onPeakKwh: onPk,
          offPeakKwh: offPk,
          total: total,
          diff: diff,
        };
      }
    }
  }

  // Derive missing qty from charge/rate when possible
  const CHARGE_TO_QTY = {
    EnergyOnPeakCharge: { qtyField: 'OnPeakKWh', rateKey: 'EnergyOnPeakCharge' },
    EnergyOffPeakCharge: { qtyField: 'OffPeakKWh', rateKey: 'EnergyOffPeakCharge' },
  };
  Object.entries(CHARGE_TO_QTY).forEach(([chargeField, { qtyField, rateKey }]) => {
    if (parseBillNumber(result[chargeField]) > 0 && !result[qtyField]) {
      const ri = _rates[rateKey];
      if (ri && ri.rate > 0) {
        const derivedQty = parseBillNumberOrZero(result[chargeField]) / ri.rate;
        if (derivedQty > 0 && derivedQty < 1e7) {
          result[qtyField] = derivedQty.toFixed(4);
          result['_auto_derived_' + qtyField] = {
            from: chargeField + ' / rate',
            charge: result[chargeField],
            rate: ri.rate,
            qty: derivedQty.toFixed(4),
          };
        }
      }
    }
  });

  // ── Bug 3 (2026-09-04): derive a missing per-unit rate from charge ÷ qty ──
  // xChg() and xRate() are two INDEPENDENT OCR passes over the same charge line
  // (see the header comment above `xRate`'s definition). xChg() only needs to find
  // a keyword + a trailing "$X.XX" and is tolerant of OCR noise in between, so it
  // regularly succeeds even when xRate()'s much more specific "<qty> kWh at
  // $<rate> per kWh" phrase fails to match at all (root-caused on the Client A
  // Site G Elementary acct 1000004 May 05/05-06/04/2026 bill, Off-Peak
  // line: OCR degraded "at $0.04960 per kWh" past all 5 of xRate's fallback
  // patterns). When that happens, `_rates[chargeField]` is never populated (xRate
  // found nothing at all for that charge), so `OnPeakRate`/`OffPeakRate` come back
  // permanently null via `_rateOrNull` above (~line 4046) even though the dollar
  // charge (from xChg, captured into `result[chargeField]`) is present, and by
  // this point in the function `result[qtyField]` is also usually known -- either
  // read directly from the meter table, mirrored from the charge line by the
  // KWH_QTY_MAP block above (only when xRate succeeded), or recovered by the
  // kWh-identity blocks above (`OnPeakKWh = kWhConsumed - OffPeakKWh` or the
  // reverse, ~line 4465-4530), which do NOT require xRate to have parsed the rate
  // for THIS charge -- only for its paired peak. Derive the rate directly from
  // charge / qty rather than leaving it permanently blank. Only fires when the
  // rate is genuinely absent (never overwrites a rate xRate actually read, even a
  // suspect one -- that's the separate SINGLE-PART RATE AUTO-CORRECTION path
  // above, which requires xRate to have matched in the first place).
  const RATE_FROM_CHARGE_QTY = {
    OnPeakRate: { chargeField: 'EnergyOnPeakCharge', qtyField: 'OnPeakKWh' },
    OffPeakRate: { chargeField: 'EnergyOffPeakCharge', qtyField: 'OffPeakKWh' },
  };
  Object.entries(RATE_FROM_CHARGE_QTY).forEach(([rateField, { chargeField, qtyField }]) => {
    if (!result[rateField]) {
      const charge = parseBillNumber(result[chargeField]);
      const qty = parseBillNumber(result[qtyField]);
      if (charge > 0 && qty > 0) {
        const derivedRate = charge / qty;
        // Same sanity ceiling xRate itself uses for kWh rates (~line 2216): Utility E
        // on/off-peak energy rates are always well under $1/kWh.
        if (derivedRate > 0 && derivedRate < 1) {
          result[rateField] = derivedRate;
          result['_auto_derived_' + rateField] = {
            from: chargeField + ' / ' + qtyField,
            charge: result[chargeField],
            qty: result[qtyField],
            rate: derivedRate,
          };
        }
      }
    }
  });
  // NOTE: TotalKWhRate (computed above, ~line 4064) is derived from the dollar
  // charges and kWhConsumed only -- never from OnPeakRate/OffPeakRate directly --
  // so it is already correct at this point regardless of whether xRate parsed the
  // per-unit rate text; nothing to recompute here.

  // ── CHARGE RECONCILIATION: if sum doesn't match total, try to recover missing charges ──
  const _compSum = sumElectricComponentCharges(result);
  const _total = parseBillNumber(result.TotalCurrentCharges);
  if (_total > 0 && Math.abs(_compSum - _total) > 1) {
    // Try to find missing charges by scanning ALL dollar amounts between "Billing Details" and "Subtotal"
    const bdIdx = t.search(/Billing\s+Details/i);
    const stIdx = t.search(_EVG_SUBTOTAL_LABEL);
    if (bdIdx >= 0 && stIdx > bdIdx) {
      const section = t.substring(bdIdx, stIdx);
      const allAmts = [];
      const lines2 = section.split('\n');
      for (const line of lines2) {
        for (const val of _evgChargeAmounts(line)) allAmts.push({ val, line: line.trim() });
      }
      // Find amounts not already captured
      const capturedVals = Object.values(result)
        .filter((v) => v !== null && v !== '')
        .map((v) => parseBillNumber(v))
        .filter((v) => v > 0);
      const uncaptured = allAmts.filter(
        (a) => !capturedVals.some((c) => Math.abs(c - a.val) < 0.01) && Math.abs(a.val) > 0.5,
      );
      // Try to assign uncaptured amounts to missing fields
      for (const uc of uncaptured) {
        const lcLine = uc.line.toLowerCase();
        if (!result.CustomerCharge && /cust|custo/i.test(lcLine)) result.CustomerCharge = uc.val.toFixed(2);
        else if (!result.FacilitiesCharge && /fac/i.test(lcLine)) result.FacilitiesCharge = uc.val.toFixed(2);
        else if (!result.RkVACharge && /rkva|rkv/i.test(lcLine)) result.RkVACharge = uc.val.toFixed(2);
        else if (!result.EnergyOnPeakCharge && /energy.*on\s*p|on\s*peak/i.test(lcLine))
          result.EnergyOnPeakCharge = uc.val.toFixed(2);
        else if (!result.FranchiseFee && /franch/i.test(lcLine)) result.FranchiseFee = uc.val.toFixed(2);
        else if (!result.TaxExemptDelivery && /tax.*exempt/i.test(lcLine)) result.TaxExemptDelivery = uc.val.toFixed(2);
        else if (!result.BillOffset && /bill.*offset|offset/i.test(lcLine)) result.BillOffset = (-uc.val).toFixed(2);
        if (!result.FacilitiesKW && /fac/i.test(lcLine)) {
          const kwM = uc.line.match(/([\d,.]+)\s*[kK][Ww]/);
          if (kwM) result.FacilitiesKW = kwM[1].replace(/,/g, '');
        }
      }
    }
  }
  // Gap inference: core charges are fields that appear on virtually every
  // bill. Optional fields (RkVA, TaxExempt, BillOffset, FranchiseFee) are
  // legitimately null on most bills and should not block gap recovery.
  const _coreChargeFields = [
    'CustomerCharge',
    'FacilitiesCharge',
    'BilledKWCharge',
    'EnergyOnPeakCharge',
    'EnergyOffPeakCharge',
    'ECACharge',
    'EERCharge',
    'PTSCharge',
    'TDCCharge',
  ];
  // The sum is the one component list (computations/rates.js); a private copy of it lived here until 2026-10-19.
  const _recompSum = sumElectricComponentCharges(result);
  const _recompTotal = parseBillNumberOrZero(result.TotalCurrentCharges);
  const _recompGap = _recompTotal - _recompSum;
  if (_recompTotal > 0 && _recompGap > 0.5) {
    const nullCore = _coreChargeFields.filter((f) => result[f] === null || result[f] === undefined);
    let target = nullCore.length === 1 ? nullCore[0] : null;
    // A Customer Chg whose dollars were read but not its cents ("$48}"): the gap may fill it only when the gap
    // starts with the read dollars and no printed Subtotal contradicts the printed Current Charges.
    if (target === 'CustomerCharge' && result._customerChargePartial) {
      const _pc = checkElectricPrintedTotals(result);
      if (_recompGap.toFixed(2).indexOf(result._customerChargePartial.prefix) !== 0 || _pc.subtotalPlusFeesMatchTotal === false) {
        target = null;
      }
    }
    // GUARD (backlog #13, 2026-08-26): a demand charge is meaningless
    // without a demand quantity — never let gap-inference fabricate
    // BilledKWCharge when BilledKW (the qty field, populated from the
    // "Demand Chg <qty> kW at" line) is null/zero/absent. Universally true
    // (not 2SGSE-specific): belt to the sales-tax-capture fix's suspenders
    // above — even if some other line is ever left uncaptured on some other
    // bill, a phantom demand charge still can't be fabricated without a kW
    // quantity to go with it.
    if (target === 'BilledKWCharge' && !parseBillNumber(result.BilledKW)) target = null;
    if (target) {
      result[target] = _recompGap.toFixed(2);
      result['_auto_recovered_' + target] = {
        original: null,
        corrected: _recompGap.toFixed(2),
        reason: 'Inferred from sum gap: total $' + _recompTotal.toFixed(2) + ' - charges $' + _recompSum.toFixed(2),
      };
    }
  }

  // ── RKVA DECIMAL FIX: ActualRKVA should have same decimal places as ActualKW ──
  // OCR often drops the decimal from RKVA (e.g. "538100" should be "53.8100")
  if (result.ActualRKVA && result.ActualKW) {
    const rkvaStr = String(result.ActualRKVA).replace(/,/g, '');
    const kwStr = String(result.ActualKW).replace(/,/g, '');
    const kwVal = parseFloat(kwStr);
    const rkvaVal = parseFloat(rkvaStr);
    // If RKVA has no decimal but KW does, or RKVA is way too large relative to KW
    if (kwVal > 0 && rkvaVal > 0 && !rkvaStr.includes('.') && kwStr.includes('.')) {
      // Insert decimal at same position as KW's decimal
      const kwDecPos = kwStr.indexOf('.');
      const kwIntDigits = kwStr.split('.')[0].length;
      const kwDecDigits = kwStr.split('.')[1]?.length || 0;
      // RKVA should have similar magnitude — try inserting decimal to give same decimal places
      if (rkvaStr.length > kwDecDigits) {
        const fixed =
          rkvaStr.slice(0, rkvaStr.length - kwDecDigits) + '.' + rkvaStr.slice(rkvaStr.length - kwDecDigits);
        const fixedVal = parseFloat(fixed);
        // Sanity: RKVA is typically 0-500, similar order of magnitude as KW
        if (fixedVal > 0 && fixedVal < kwVal * 5) {
          result.ActualRKVA = fixed;
        }
      }
    }
  }

  // ── RKVA DIGIT CHECK: the RkVA charge quantity is the RKVA above 50% of the KW (see the RkVA charge note above), so
  // printed qty = RKVA Used - 0.5 x KW Used. When it does not hold and one confusable digit of the RKVA read makes it exact,
  // the RKVA was misread (a scan read 157.2480 as 167.2480). No change when no one-digit fix matches (billing demand can
  // differ from KW Used).
  if (result.ActualRKVA && result.ActualKW) {
    const qtyM = t.match(/R[kK]VA\s+(?:Ch[gaq9]|C[HhNn][Gg]|Gh[gq9])[.:]?\s+([\d,]+\.\d+)\s*[kK][Ww]/i);
    const qty = qtyM ? parseBillNumber(qtyM[1]) : NaN;
    const kw = parseBillNumber(result.ActualKW);
    const rkva = parseBillNumber(result.ActualRKVA);
    if (qty > 0 && kw > 0 && rkva > 0) {
      const expected = parseFloat((qty + 0.5 * kw).toFixed(4));
      if (Math.abs(rkva - expected) >= 0.001) {
        const fixed = _reconcileNumber(String(result.ActualRKVA), expected, 1);
        if (fixed !== null) result.ActualRKVA = fixed;
      }
    }
  }

  // ── DECIMAL FORMAT ENFORCEMENT (per Utility E Billing Details rules) ──
  // kW = #,###.#### (4 dp), kWh = #,###.#### (4 dp), charges = $#,###.## (2 dp)
  // StartRead/EndRead = ##,###.#### (4 dp), MeterMultiplier = ##.#### (4 dp)
  const _pad4 = (v) => {
    if (!v) return v;
    const n = parseBillNumber(v);
    return n === null ? v : n.toFixed(4);
  };
  for (const k of ['FacilitiesKW', 'BilledKW', 'ActualKW', 'ActualRKVA', 'TDCkW']) {
    if (result[k]) result[k] = _pad4(result[k]);
  }
  _evergyRepairDroppedDecimals(result);
  if (result.StartRead) result.StartRead = _pad4(result.StartRead);
  if (result.EndRead) result.EndRead = _pad4(result.EndRead);
  if (result.ReadDifference) result.ReadDifference = _pad4(result.ReadDifference);
  if (result.MeterMultiplier) result.MeterMultiplier = _pad4(result.MeterMultiplier);
  if (result.kWhConsumed) result.kWhConsumed = _pad4(result.kWhConsumed);

  // ── METER ROLLOVER DETECTION (Feature 0de6c188) ──
  // When EndRead < StartRead it may be a legitimate odometer rollover rather than
  // an OCR error. Check if StartRead was near a rollover boundary (5-, 6-, or 7-digit
  // maximum) AND EndRead is relatively small (< 10% of the boundary). If so, compute
  // the correct usage as: boundary + 1 - StartRead + EndRead and flag the result.
  const _detectRollover = (endR, startR) => {
    if (endR <= 0 || startR <= 0 || endR >= startR) return null; // only applies when endR < startR
    const boundaries = [99999, 999999, 9999999]; // 5-, 6-, 7-digit odometer limits
    for (const boundary of boundaries) {
      const threshold = boundary * 0.9; // "near boundary" = last 10% of range
      const maxSmall = boundary * 0.1; // "small" endR = first 10% of new cycle
      if (startR > threshold && endR < maxSmall) {
        const rolloverUsage = boundary + 1 - startR + endR;
        return { boundary, rolloverUsage };
      }
    }
    return null;
  };
  if (result.EndRead && result.StartRead) {
    const _erR = parseBillNumberOrZero(result.EndRead);
    const _srR = parseBillNumberOrZero(result.StartRead);
    if (_erR > 0 && _srR > 0 && _erR < _srR) {
      const rv = _detectRollover(_erR, _srR);
      if (rv) {
        result._meterRollover = {
          boundary: rv.boundary,
          startRead: _srR,
          endRead: _erR,
          rolloverUsage: rv.rolloverUsage,
          reason:
            'Meter rollover detected: StartRead ' +
            _srR +
            ' near boundary ' +
            rv.boundary +
            ', EndRead ' +
            _erR +
            ' is start of new cycle. Usage = ' +
            rv.boundary +
            '+1−' +
            _srR +
            '+' +
            _erR +
            ' = ' +
            rv.rolloverUsage,
        };
        // Rollover ReadDifference is the wrap-around usage, not a simple subtraction
        result.ReadDifference = rv.rolloverUsage.toFixed(4);
      }
    }
  }

  // ── SANITY CHECK: EndRead and StartRead should be similar magnitude ──
  // OCR garble like "512252699" (should be "51,225.2699") — missing decimal/comma.
  // Check 1: If one value has a decimal and the other doesn't, the one without is likely garbled.
  // Check 2: If values differ by more than 10x, the larger one is garbled.
  // Check 3: Meter reads typically range 1,000–999,999. Values over 10M are suspect.
  if (result.EndRead && result.StartRead) {
    const erStr = String(result.EndRead),
      srStr = String(result.StartRead);
    const er = parseFloat(erStr),
      sr = parseFloat(srStr);
    if (er > 0 && sr > 0) {
      // Skip sanity checks for confirmed rollovers — the small EndRead is legitimate. The same
      // holds when the printed ReadDifference agrees with EndRead - StartRead: a new meter starts
      // near zero (a one-digit read to a four-digit read), and the difference column proves both reads.
      const _printedDiff = parseFloat(result.ReadDifference);
      const _readsProveDiff = _printedDiff > 0 && Math.abs(er - sr - _printedDiff) < 0.01;
      const _isRollover = !!result._meterRollover || _readsProveDiff;
      // Check for missing decimal (one has it, the other doesn't)
      const erDec = erStr.includes('.'),
        srDec = srStr.includes('.');
      if (!_isRollover && erDec !== srDec && Math.max(er, sr) / Math.min(er, sr) > 100) {
        if (!erDec) result.EndRead = null;
        else result.StartRead = null;
      }
      // Absolute magnitude check — reads over 10M are almost certainly garbled
      if (result.EndRead && er > 10000000) result.EndRead = null;
      if (result.StartRead && sr > 10000000) result.StartRead = null;
      // Ratio check — skip for confirmed rollovers (ratio will be very small but valid)
      if (!_isRollover && result.EndRead && result.StartRead) {
        const ratio = parseFloat(result.EndRead) / parseFloat(result.StartRead);
        if (ratio > 10) result.EndRead = null;
        else if (ratio < 0.1) result.StartRead = null;
      }
    }
  }

  // ── CROSS-VALIDATION: meter read calc vs kWhConsumed ──
  // For multi-meter (meter change): calculate per-row and sum. For single-meter: one calc.
  const _cvMeterCalc = (() => {
    if (_meterCombined && _meterCombined.type === 'meter_change') {
      // Sum (EndRead - StartRead) × Multiplier for each row
      let total = 0;
      for (const r of _meterRows) {
        const er = parseBillNumber(r._fixedEndRead || r[4]),
          sr = parseBillNumber(r._fixedStartRead || r[5]),
          mm = parseBillNumber(r[7]);
        if (er > 0 && sr > 0 && mm > 0) total += parseFloat(((er - sr) * mm).toFixed(4));
      }
      return total > 0 ? total : null;
    }
    // Single meter row
    if (result.EndRead && result.StartRead && result.MeterMultiplier) {
      const er = parseBillNumber(result.EndRead),
        sr = parseBillNumber(result.StartRead),
        mm = parseBillNumber(result.MeterMultiplier);
      if (er > 0 && sr > 0 && mm > 0) {
        // For rollover bills, use the pre-computed rolloverUsage instead of er - sr
        if (result._meterRollover) {
          const rolloverDiff = result._meterRollover.rolloverUsage;
          return parseFloat((rolloverDiff * mm).toFixed(4));
        }
        return parseFloat(((er - sr) * mm).toFixed(4));
      }
    }
    return null;
  })();
  if (_cvMeterCalc !== null) {
    const extractedKwh = parseBillNumberOrZero(result.kWhConsumed);
    if (extractedKwh > 0 && _cvMeterCalc > 0) {
      const diff = Math.abs(_cvMeterCalc - extractedKwh);
      const tolerance = Math.max(1, extractedKwh * 0.01);
      if (diff > tolerance) {
        // Flag the discrepancy but do NOT override — the kWh Used column from the bill
        // is more reliable than (EndRead - StartRead) × Multiplier when reads have OCR errors.
        // The cross-validation serves as a warning, not an auto-correction for kWh.
        result._kwhCrossCheck = { extracted: extractedKwh, calculated: _cvMeterCalc, diff };
      }
    } else if (!extractedKwh && _validKwh(_cvMeterCalc)) {
      result.kWhConsumed = _cvMeterCalc.toFixed(4);
    }
  }

  // The seasonal lines are the last word on the On / Off charges and kWh: written again from the lines, after every
  // older step that may have touched those fields.
  if (_tou) {
    touConfirmDerivedRates(_tou.res.lines, _priorTouRatesOf(result));
    _evgApplyTou(result, _tou);
  }
  // A proposal is for a field that stayed empty. A field a later printed-value rule filled (gap closed to the
  // cent against the printed total, detached amount) drops its proposal.
  for (const k of Object.keys(result)) {
    if (k.startsWith('_proposed_') && parseBillNumber(result[k.slice('_proposed_'.length)]) > 0) delete result[k];
  }
  // Position holds that the final values resolve are dropped (one function, also used by the autofix).
  _evgRecheckPositionHolds(result);
  // The printed totals, checked to the cent: lines above the Subtotal = Subtotal; Subtotal + the lines below it =
  // Current Charges (one rule: checkElectricPrintedTotals). TotalCurrentCharges stays the printed amount.
  result._printedTotalCheck = checkElectricPrintedTotals(result);
  return result;
}

// The pages of an electric bill text that its own "Page N of M" marks say exist and that are not in the text:
// { absent: [page numbers], pagesOf: M, text: 'Page 3 of 4 is missing' }. No mark: nothing is absent.
function _evgAbsentPages(text) {
  const marks = [...text.matchAll(/Page\s+(\d{1,2})\s+of\s+(\d{1,2})\b/gi)].map((m) => [parseInt(m[1], 10), parseInt(m[2], 10)]);
  const pagesOf = marks.length ? marks[0][1] : 0;
  const have = new Set(marks.map((m) => m[0]));
  const absent = [];
  for (let page = 1; page <= pagesOf; page++) if (!have.has(page)) absent.push(page);
  const wording = absent.length === 1 ? 'Page ' + absent[0] + ' of ' + pagesOf + ' is missing' : 'Pages ' + absent.join(', ') + ' of ' + pagesOf + ' are missing';
  return { absent, pagesOf, text: wording };
}

// The kW of a "Facilities Chg" or "Demand Chg" line, as printed. A bill with a split period prints one such line for
// each part of the period: the highest quantity is the kW of the bill. No line: null. Text without thousands commas.
function _evgHighestLineKw(text, labelPattern) {
  const re = new RegExp(labelPattern + '[ \\t\\n\\r]+([0-9,.]+)[ \\t\\n\\r]*[kK][Ww]', 'gi');
  let best = null;
  for (const m of text.matchAll(re)) {
    const value = parseBillNumber(m[1]);
    if (value !== null && (best === null || value > best.value)) best = { value, text: m[1].replace(/,/g, '') };
  }
  return best ? best.text : null;
}

// OCR-tolerant patterns for Utility E bills
// Common OCR misreads: g→q/9, l→1/I, D→O, a→o, s→5, i→l, e→c
const _EVG_BILLING_DETAILS = /B[il1]{2}[il1]ng\s+D[ec]t[ao][il1]{1,2}[s5]?\s*[-\u2013\—]\s*[s5]erv[il1]ce\s+from/i;
// ONE source for the "service from <date> to <date>" pair. OCR can read a "|" or ":" before a date. The end year
// can be cut by the scan ("to 09/02/20." for 09/02/2026), so 2 to 4 digits are accepted there; _evgServicePeriodFrom
// completes it. Every reader of the pair goes through _evgServicePeriod / _evgServicePeriodFrom.
const _EVG_SERVICE_FROM_SRC =
  '[s5]erv[il1]ce\\s+from[:\\s|]+(\\d{2}\\/\\d{2}\\/\\d{4})\\s+to[:\\s|]+(\\d{2}\\/\\d{2}\\/\\d{2,4})';
const _EVG_SERVICE_FROM = new RegExp(_EVG_SERVICE_FROM_SRC, 'i');
// The service period from one _EVG_SERVICE_FROM match. A cut end year is taken from the start year (+1 when the
// end month is before the start month): a Utility E bill covers about one month. endYearFilled marks the fill.
function _evgServicePeriodFrom(m) {
  if (!m) return null;
  const start = m[1];
  const endRead = m[2];
  const ep = endRead.split('/');
  if (ep[2].length === 4) return { start, end: endRead, endRead, endYearFilled: false };
  const sp = start.split('/');
  let year = parseInt(sp[2], 10);
  if (parseInt(ep[0], 10) < parseInt(sp[0], 10)) year += 1;
  return { start, end: ep[0] + '/' + ep[1] + '/' + year, endRead, endYearFilled: true };
}
function _evgServicePeriod(text) {
  return _evgServicePeriodFrom(String(text || '').match(_EVG_SERVICE_FROM));
}
// ONE label pattern for the Subtotal line ("Subtotal", OCR "Sublotal", "Subtota1", "SUBLOLA").
const _EVG_SUBTOTAL_LABEL_SRC = 'Sub[tl]?[o0][tl][ao][l1]?';
const _EVG_SUBTOTAL_LABEL = new RegExp(_EVG_SUBTOTAL_LABEL_SRC, 'i');
// ONE source of NumberOfDays for a Utility E bill: the meter read dates (Start Read Date to End Read Date), read to
// read (calcDays exclusive, like the printed Days column). The read dates print without a year: the year comes from
// the billing period, else from the bill date (+1 when the end month is before the start month).
// Matt's rule: Number of Days is based on the meter read dates, not the billing period dates. The read-date count
// wins. The billing-period count is used only when a valid printed Days value (an integer 1-45) contradicts the
// read-date count AND equals the billing-period count (a misread read date); the disagreement is recorded. No printed
// Days, or an implausible one, means the read dates. Without read dates the billing period is used. Returns
// { days, source, readStart, readEnd, readDays, periodDays, printedDays, printedDaysAgree } or null.
function _evgNumberOfDays(readStart, readEnd, periodStart, periodEnd, billDate, printedDays) {
  const mmdd = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/;
  const rs = mmdd.exec(String(readStart || '').trim());
  const re = mmdd.exec(String(readEnd || '').trim());
  const yearOf = (d) => {
    const m = /^(\d{1,2})\/\d{1,2}\/(\d{4})$/.exec(String(d || '').trim());
    return m ? { month: parseInt(m[1], 10), year: parseInt(m[2], 10) } : null;
  };
  const inRange = (d) => d !== '' && !isNaN(d) && d > 0 && d < 120;
  let readDays = null,
    s = null,
    e = null;
  if (rs && re) {
    const sm = parseInt(rs[1], 10);
    const em = parseInt(re[1], 10);
    const wraps = em < sm;
    let sy = rs[3] ? parseInt(rs[3], 10) : null;
    let ey = re[3] ? parseInt(re[3], 10) : null;
    if (sy === null && ey === null) {
      const ps = yearOf(periodStart);
      const pe = yearOf(periodEnd);
      const bd = yearOf(billDate);
      if (ps) sy = ps.year;
      else if (pe) ey = pe.year;
      else if (bd) ey = em > bd.month ? bd.year - 1 : bd.year;
    }
    if (sy === null && ey !== null) sy = wraps ? ey - 1 : ey;
    if (ey === null && sy !== null) ey = wraps ? sy + 1 : sy;
    if (sy !== null) {
      const d = calcDays(rs[1] + '/' + rs[2] + '/' + sy, re[1] + '/' + re[2] + '/' + ey, false);
      if (inRange(d)) {
        readDays = d;
        s = rs[1] + '/' + rs[2] + '/' + sy;
        e = re[1] + '/' + re[2] + '/' + ey;
      }
    }
  }
  let periodDays = null;
  if (periodStart && periodEnd) {
    const d = calcDays(periodStart, periodEnd, false);
    if (inRange(d)) periodDays = d;
  }
  const printedN = /^\d{1,3}$/.test(String(printedDays || '').trim()) ? parseInt(printedDays, 10) : null;
  const printed = printedN !== null && printedN >= 1 && printedN <= 45 ? printedN : null;
  let days = null,
    source = null;
  if (readDays !== null && printed !== null && printed !== readDays && periodDays !== null && printed === periodDays) {
    days = periodDays;
    source = 'billing period (the read dates give ' + readDays + ' days; the printed Days column equals the billing period)';
  } else if (readDays !== null) {
    days = readDays;
    source = 'meter read dates';
  } else if (periodDays !== null) {
    days = periodDays;
    source = 'billing period';
  }
  if (days === null) return null;
  return {
    days: String(days),
    source,
    readStart: s,
    readEnd: e,
    readDays,
    periodDays,
    printedDays: printedDays || null,
    printedDaysAgree: printed === null ? null : printed === days,
  };
}
// The one writer of NumberOfDays and its check on a Utility E bill (the extract function at its end, and extractAll
// after it stamps the winning service dates on a bill).
function _evgSetNumberOfDays(result, printedDays, billDate) {
  const n = _evgNumberOfDays(
    result.MeterReadStart,
    result.MeterReadEnd,
    result.BillingPeriodStart,
    result.BillingPeriodEnd,
    billDate,
    printedDays,
  );
  result.NumberOfDays = n ? n.days : null;
  if (n) result._numberOfDaysCheck = n;
  else delete result._numberOfDaysCheck;
  return n;
}
// Drops position holds from a Utility E bill (result._positionHeld / _gateReasons / _manualReview): the one place.
function _evgDropHolds(result, dropped) {
  if (!dropped.length) return;
  const keep = (result._positionHeld || []).filter((r) => dropped.indexOf(r) < 0);
  if (keep.length) result._positionHeld = keep;
  else delete result._positionHeld;
  result._gateReasons = (result._gateReasons || []).filter((r) => dropped.indexOf(r) < 0);
  if (!result._gateReasons.length) {
    delete result._gateReasons;
    delete result._gateTripped;
    if (result._manualReview && dropped.indexOf(result._manualReviewLabel) >= 0) {
      delete result._manualReview;
      delete result._manualReviewLabel;
    }
  } else if (dropped.indexOf(result._manualReviewLabel) >= 0) {
    result._manualReviewLabel = result._gateReasons[0];
  }
}
// FINAL RE-CHECK of the position engine's holds against the FINAL values (2026-10-20). A hold is the engine's
// statement about a value at the time it read it; a later step (the sum-gap fill of a Customer Chg whose
// dollars were read, the autofix of a cell) can fill the field. When the final charge lines add up to the printed
// Subtotal to the cent (the Subtotal read on the page, else the printed Current Charges minus the printed lines
// below the Subtotal) and Subtotal + those lines = the printed Current Charges to the cent, with no negative
// charge other than the credits, the holds that these values resolve are dropped: the Subtotal "not read" hold
// and every held field that now has a value. A field still empty keeps its hold. TotalCurrentCharges is never
// set here.
function _evgRecheckPositionHolds(result) {
  if (!(result._positionHeld && result._positionHeld.length)) return;
  const _fin = checkElectricPrintedTotals(result);
  const _finSub = _fin.subtotal != null ? _fin.subtotal : _fin.total != null ? Math.round((_fin.total - _fin.belowSubtotal) * 100) / 100 : null;
  const _finProbe = _finSub > 0 ? checkElectricPrintedTotals(Object.assign({}, result, { _subtotal: _finSub })) : null;
  const _noNegative = UTILITY_E_COMPONENT_CHARGE_FIELDS.every((f) => f === 'BillOffset' || f === 'SolarCredit' || !(parseBillNumber(result[f]) < 0));
  if (!(_finProbe && _finProbe.linesMatchSubtotal === true && _finProbe.subtotalPlusFeesMatchTotal === true && _noNegative)) return;
  _evgDropHolds(
    result,
    result._positionHeld.filter((r) => {
      const k = r.split(':')[0].trim();
      if (k === 'Subtotal') return true;
      return Object.prototype.hasOwnProperty.call(result, k) && !/^_/.test(k) && parseBillNumber(result[k]) > 0;
    }),
  );
}
// FIX (2026-08-24, Client A visual audit bug #6): `\s+` -> `\s*` between
// "Account" and "Number" — real OCR glues them into one token on some pages
// ("AccountNumber", no space) even though the printed digits are legible.
// See the matching fix + comment on `_acctForIdx` further below for the
// confirmed real-bill example.
// ONE shared rule for reading Utility E account numbers from text (a page or the
// whole document). Every call site uses _evgAccountsIn / _evgPickAccount.
// OCR can damage the FIRST digit of an "Account Number :" line ("1000007"
// read as "§000007"). The tolerant separator accepts the damaged line, and
// a first-match rule returned a 9-digit account. A lost digit only makes a
// candidate SHORTER, so _evgAccountsIn keeps only the candidates of the longest
// digit length found (all real accounts on the text, damaged ones dropped).
// A candidate ends at the end of the digit token: Utility E prints the account as one
// unbroken digit string, so a separate digit group after a space is not merged.
const _EVG_ACCT_G = /[Aa]ccount\s*(?:N[ou]mber\s*)?[^0-9A-Za-z\n]{0,6}\s*[(\[\u00a9]?(\d{6,20})/gm;
function _evgAccountsIn(text) {
  const all = [...String(text || '').matchAll(_EVG_ACCT_G)].map((m) => m[1].replace(/\s/g, ''));
  const maxLen = Math.max(0, ...all.map((a) => a.length));
  return all.filter((a) => a.length === maxLen);
}
function _evgPickAccount(accts) {
  return accts.length ? accts[0] : null;
}
// An address is ONE printed line: spaces inside it are never a line break (a street number alone on a
// line must not join the next line's text). OCR can join the house number and the street word ("105E5S ST"): no space
// is needed when a LETTER follows the number (a digit run alone is not an address).
const _EVG_ADDR =
  /^(\d+(?:[^\S\n]+\w|[A-Za-z])(?:[\w,.]|[^\S\n]){3,50}(?:KS|MO|KY|OK|NE|IA|AR|TX|CO|IL|IN|OH|MI|PA|NY|NJ|CT|MA|VA|NC|SC|GA|FL|TN|MS|AL|LA|NM|AZ|UT|ID|OR|WA|MT|WY|ND|SD|MN|WI|NV|CA))[^\w\n]*$/m;

// ONE address normalizer. _evgAddrNorm is the readable form (shown, stored). _evgAddrKey is the compare form:
// OCR splits or joins words and swaps "," "." and space, so equal addresses must ignore spaces, commas and periods.
// Meter-table rows print every read column with exactly 4 decimals. OCR damages that decimal
// point in two ways. This is the ONE place that repairs both. Each repair swaps one character
// for one character, so the text keeps its length (row.index offsets stay valid).
//  (1) The point becomes a comma ("27,0460" for "27.0460"). A thousands group has 3 digits, so
//      a final group of exactly 4 digits after a comma can only be a decimal point. Only the
//      Multiplier, kWh, KW and RKVA columns are repaired here. EndRead, StartRead and
//      Difference have their own structural repair (MISSING-DECIMAL RECOVERY), which also marks
//      them as repaired so the digit-guessing tiers leave them alone.
//  (2) The point becomes a space ("21,506 4170" for "21,506.4170"). That splits one column into
//      two tokens and shifts every later column one place right (Difference lands in
//      Multiplier, kWh in KW Used, and so on). Rule: after an optional Days token, if exactly
//      one adjacent pair is (digits without a decimal, 4 digits) and every other value token
//      has 4 decimals, and removing the split leaves 6 or 7 value tokens, join the pair.
// A meter row is a line with two date tokens. The text before the first date (the meter id) is
// never touched.
function _evgRepairMeterDecimals(text) {
  const rowStart = /(?<![\d/.,])\d{1,2}\/?\d{1,3}[^\S\n]+\d{1,2}\/?\d{1,3}(?=[^\S\n])/;
  const tokensAfter = (line, from) => {
    const toks = [];
    const re = /\S+/g;
    re.lastIndex = from;
    let m;
    while ((m = re.exec(line)) !== null) toks.push({ s: m[0], i: m.index });
    if (toks.length && /^\d{1,3}$/.test(toks[0].s)) toks.shift(); // Days column
    return toks;
  };
  return text
    .split('\n')
    .map((line0) => {
      const head = rowStart.exec(line0);
      if (!head) return line0;
      const from = head.index + head[0].length;
      let line = line0;
      // (2) split decimal point
      const toks = tokensAfter(line, from);
      const pairs = [];
      for (let k = 0; k + 1 < toks.length; k++) {
        const a = toks[k];
        const b = toks[k + 1];
        if (/^[\d,]*\d$/.test(a.s) && /^\d{4}$/.test(b.s) && b.i - (a.i + a.s.length) === 1) pairs.push(k);
      }
      if (pairs.length === 1) {
        const k = pairs[0];
        const rest = toks.filter((_, j) => j !== k && j !== k + 1);
        const isDec4 = (x) => /^[\d,]*\.\d{4}$/.test(x);
        if (rest.length + 1 >= 6 && rest.length + 1 <= 7 && rest.every((x) => isDec4(x.s))) {
          const at = toks[k].i + toks[k].s.length;
          line = line.slice(0, at) + '.' + line.slice(at + 1);
        }
      }
      // (1) comma used as decimal point, columns 4 and later
      const vt = tokensAfter(line, from);
      if (vt.length < 6 || vt.length > 7) return line;
      for (const t of vt.slice(3)) {
        if (/^\d{1,3}(?:,\d{3})*,\d{4}$/.test(t.s)) {
          const at = t.i + t.s.length - 5;
          line = line.slice(0, at) + '.' + line.slice(at + 1);
        }
      }
      return line;
    })
    .join('\n');
}
const _evgAddrNorm = (a) => (a || '').replace(/\s+/g, ' ').trim().toUpperCase();
const _evgAddrKey = (a) => _evgAddrNorm(a).replace(/[\s,.]+/g, '');

// Shared helpers for the City of Client A + Propane rules below.
function _lbg_splitPages(t) {
  const markers = [...t.matchAll(/%%PAGE_(\d+)%%/g)];
  if (!markers.length) return [t];
  const pages = [];
  for (let i = 0; i < markers.length; i++) {
    const s = markers[i].index;
    const e = i + 1 < markers.length ? markers[i + 1].index : t.length;
    pages.push(t.slice(s, e));
  }
  return pages;
}
// OCR-noise-tolerant cents parser: "1460-87" → 1460.87, "2333" → 23.33.
// A comma before the last 2 digits is the decimal point ("4,00" = 4.00, "$2,584,70" = 2584.70); a comma
// before 3 digits ("1,254") is a thousands mark and is NOT touched. Returns the text with the point
// restored (thousands commas kept), or null when the text does not have that shape.
function _lbg_commaCents(text) {
  const m = String(text).trim().match(/^(-?\d{1,3}(?:,\d{3})*),(\d{2})$/);
  return m ? m[1] + '.' + m[2] : null;
}
// ONE rule for adding a second metered line of the same commodity into the running total. Both the
// old-format and new-format City readers use it: a multi-meter page prints one line per meter.
function _lbg_mergeMetered(acc, p) {
  if (acc === null) return p;
  return {
    usage: (acc.usage || 0) + (p.usage || 0),
    charge: acc.charge != null ? Math.round((acc.charge + (p.charge || 0)) * 100) / 100 : p.charge,
    // C5 (2026-12-30): two meters have two pairs of reads. The reads of one meter are never shown as the reads of the
    // sum: StartRead and EndRead stay empty and each meter keeps its own reads in `meters` (bill._meterReads).
    prevRead: null,
    currRead: null,
    lines: _lbg_lineAmounts(acc).concat(_lbg_lineAmounts(p)),
    meters: _lbg_meterReadsOf(acc).concat(_lbg_meterReadsOf(p)),
    // A line whose reads do not prove its usage keeps its hold when a second line of the same commodity is added to it.
    readsUnproved: acc.readsUnproved || p.readsUnproved || null,
    readsBand: acc.readsBand || p.readsBand || null,
  };
}
// The reads and usage of each meter line behind one merged commodity: [{ start, end, usage }]. The merge adds
// the usage of every line, but StartRead / EndRead keep the first line only, so the per-meter reads are kept
// here for the plausibility check (computeBillPlausibility: usage = end - start per meter, and the bill usage
// is the sum of its meters).
function _lbg_meterReadsOf(x) {
  return x.meters || [{ start: x.prevRead != null ? x.prevRead : null, end: x.currRead != null ? x.currRead : null, usage: x.usage != null ? x.usage : null }];
}
// bill._meterReads for a bill that has two or more meter lines: { _meterReads: [...] }, else {}.
function _lbg_meterReadsProp(x) {
  const m = x && x.meters;
  return m && m.length > 1 ? { _meterReads: m } : {};
}
// The amount of each printed line behind one merged charge (the merge adds them into one number).
function _lbg_lineAmounts(x) {
  return x.lines || (x.charge != null ? [x.charge] : []);
}
// bill._chargeLines for a bill: { chargeField: [ { charge } ] } for each charge printed on two or more lines, so the
// review shows every line as its own row. { } when no charge has more than one line. map: { chargeField: merged line, or the array of line amounts }.
function _lbg_chargeLinesProp(map) {
  const out = {};
  Object.keys(map).forEach((k) => {
    const l = Array.isArray(map[k]) ? map[k] : map[k] && map[k].lines;
    if (l && l.length > 1) out[k] = l.map((c) => ({ charge: c }));
  });
  return Object.keys(out).length ? { _chargeLines: out } : {};
}
function _lbg_cleanCents(raw) {
  if (raw == null) return null;
  let s = String(raw).trim();
  s = _lbg_commaCents(s) || s;
  s = s.replace(/^(-?[\d,]+)-(\d{2})$/, '$1.$2');
  // Bare digits with no comma and no point: the cents were printed without the point.
  // A value with a thousands comma ("1,234") is a real amount and is NOT re-read as cents.
  if (/^-?\d{4,}$/.test(s)) {
    const neg = s.startsWith('-');
    const abs = neg ? s.slice(1) : s;
    s = (neg ? '-' : '') + abs.slice(0, -2) + '.' + abs.slice(-2);
  }
  return parseBillNumber(s);
}
// ONE reader for a labeled dollar amount on a Client A page ("Total Amount Due", "Current Bill").
// Exact label + clean cents first; then a loose pass that tolerates OCR putting a colon for the
// decimal point ("4,014:28" -> 4014.28) and stray marks between the label and the figure.
// Returns the amount as a string with no thousands commas, or null.
function _lbg_labeledAmount(text, labelRe, sameLineOnly) {
  if (!text) return null;
  const src = labelRe.source;
  const exact = text.match(new RegExp(src + '\\s*\\$?\\s*([\\d,]+\\.\\d{2})', 'i'));
  if (exact) return exact[1].replace(/,/g, '');
  // The loose pass of Total Amount Due may reach the next line (the page header prints the label
  // above the figure). Current Bill must not: with no legible figure of its own it would borrow the
  // Total Amount Due below it, which also holds any balance carried forward.
  const gap = sameLineOnly ? '[ \\t]*' : '\\s*';
  const loose = text.match(new RegExp(src + gap + '[^$\\n]*?\\$?\\s*([\\d,]+[.:]\\d{2})', 'i'));
  if (loose) return loose[1].replace(/,/g, '').replace(':', '.');
  // Last pass: OCR read the decimal point as a comma ("$2,584,70" -> 2584.70). Only a figure whose
  // LAST comma is followed by exactly 2 digits is re-read this way ("$45,00" reads 45.00; "$2,584"
  // has 3 digits after its comma, so it is a thousands figure and stays unread here).
  const comma = text.match(new RegExp(src + gap + '[^$\\n]*?\\$?\\s*(\\d{1,3}(?:,\\d{3})*,\\d{2})(?![\\d,])', 'i'));
  if (comma) return _lbg_commaCents(comma[1]).replace(/,/g, '');
  return null;
}
// ONE reader for a signed balance line ("Payments: ($2,541.03)", "Adjustments: $0.00"). Parentheses
// or a minus right after the label make the amount negative. Same line only.
function _lbg_balanceLine(page, labelRe) {
  const raw = _lbg_labeledAmount(page, labelRe, true);
  if (raw == null) return null;
  const v = parseFloat(raw);
  const neg = new RegExp(labelRe.source + '[ \\t]*(?:\\(|-)', 'i').test(page);
  return neg ? -v : v;
}
// Current Bill from the printed balance lines when its own figure is not legible:
// Current Bill = Total Amount Due - (Previous Balance - Payments + Adjustments + Penalty).
// Every term must be printed and read; otherwise null (never a partial sum).
// ONE reader of the carried balance on a Client A new-format page: Previous Balance - Payments +
// Adjustments + Penalty, each on its own labeled line. null when any of the four was not read.
function _lbg_balanceCarry(page) {
  const prev = _lbg_balanceLine(page, /Previous\s*Balance\s*:/i);
  const pay = _lbg_balanceLine(page, /Payments\s*:/i);
  const adj = _lbg_balanceLine(page, /Adjustments\s*:/i);
  const pen = _lbg_balanceLine(page, /Penalty\s*:/i);
  if (prev == null || pay == null || adj == null || pen == null) return null;
  return Math.round((prev - Math.abs(pay) + adj + pen) * 100) / 100;
}
function _lbg_currentBillFromBalance(page, totalAmountDue) {
  if (totalAmountDue == null) return null;
  const carry = _lbg_balanceCarry(page);
  if (carry == null) return null;
  return Math.round((totalAmountDue - carry) * 100) / 100;
}
// ONE check of the printed Total Amount Due: it is the printed Current Bill plus the carried balance.
// A Total Amount Due that contradicts them is an OCR digit error ("$1,620.88" read for a printed
// $1,629.88, Sep 29 2026 scan p2) and is held, never stored. Returns null when the check cannot run
// (a total not read, the Current Bill derived, a balance line not read), else { ok, expected }.
function _lbg_totalDueCheck(totalAmountDue, currentBill, currentBillDerived, page) {
  if (totalAmountDue == null || currentBill == null || currentBillDerived) return null;
  const carry = _lbg_balanceCarry(page);
  if (carry == null) return null;
  // The four balance lines are trusted only when they add up to the printed Account Balance line
  // (the page's own proof of them); a misread balance line must never hold a good total.
  const acct = _lbg_balanceLine(page, /Account\s*Balance\b:?/i);
  if (acct == null || Math.abs(acct - carry) > _LBG_PAGE_TOTAL_TOLERANCE + 1e-9) return null;
  const expected = Math.round((currentBill + carry) * 100) / 100;
  return { ok: Math.abs(expected - totalAmountDue) <= _LBG_PAGE_TOTAL_TOLERANCE + 1e-9, expected, read: totalAmountDue, carry };
}
// ONE reader for the 5-date period row on a Client A new-format bill. The row prints, left to
// right: Service From, Service To, Bill Date, then the Due and Penalty dates. It is read BY COLUMN:
// a token OCR garbled stays in its own column and never shifts the others (backlog d178c906).
// A slash that OCR read as the digit 1 ("711512026" for 7/15/2026) is repaired only when exactly
// one split gives a real calendar date and the row order holds (start < end <= bill date).
// With only 4 date-like tokens a column is assigned only when its place is proven (see below).
// Returns null when the line is not a date row (fewer than 4 date-like tokens), else
// { start, end, bill, note } with null for a column that could not be read. note is a plain-words
// reason when a column was repaired or left unread, else null.
function _lbg_readDateRow(raw) {
  const toks = String(raw).split(/\s+/).filter(Boolean);
  const dateLike = toks.filter((t) => /^[\d/]{8,10}$/.test(t) && /\d{4}/.test(t));
  if (dateLike.length < 4) return null;
  const mk = (m, d, y) => {
    const dt = new Date(+y, +m - 1, +d);
    return dt.getFullYear() === +y && dt.getMonth() === +m - 1 && dt.getDate() === +d && +y >= 2000 && +y <= 2099
      ? dt
      : null;
  };
  const fmt = (dt) => dt.getMonth() + 1 + '/' + dt.getDate() + '/' + dt.getFullYear();
  const parseTok = (t) => {
    const p = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (p) return { dt: mk(p[1], p[2], p[3]), cands: [] };
    // slash-as-1: M1DD1YYYY, MM1DD1YYYY and the 1-digit-day forms; keep every calendar-valid split
    const cands = [];
    for (let ml = 1; ml <= 2; ml++)
      for (let dl = 1; dl <= 2; dl++) {
        if (ml + dl + 2 + 4 !== t.length || t[ml] !== '1' || t[ml + 1 + dl] !== '1') continue;
        const dt = mk(t.slice(0, ml), t.slice(ml + 1, ml + 1 + dl), t.slice(ml + 2 + dl));
        if (dt) cands.push(dt);
      }
    return { dt: null, cands };
  };
  let cols = dateLike.slice(0, 5).map(parseTok);
  // Only 4 date-like tokens: one column has no readable date. A column is assigned only when its
  // place is PROVEN: the 5 raw tokens from the first to the last date hold exactly one unreadable
  // token, and that token's place is the missing column. Otherwise (a column vanished or the missing
  // one is at an edge) the position is unknown, so all three columns stay unread - never guessed.
  let unprovable = false;
  if (dateLike.length === 4) {
    const first = toks.indexOf(dateLike[0]);
    const last = toks.lastIndexOf(dateLike[3]);
    const span = toks.slice(first, last + 1);
    const gap = span.findIndex((t) => !dateLike.includes(t));
    if (span.length === 5 && span.filter((t) => !dateLike.includes(t)).length === 1) {
      const parsed = dateLike.map(parseTok);
      cols = [0, 1, 2, 3, 4].map((i) => (i === gap ? { dt: null, cands: [] } : parsed[i < gap ? i : i - 1]));
    } else unprovable = true;
  }
  const notes = [];
  for (let i = 0; i < 3 && i < cols.length; i++) {
    const c = cols[i];
    if (c.dt || !c.cands.length) continue;
    const prev = i > 0 ? cols[i - 1].dt : null;
    const next = cols.slice(i + 1, 3).find((x) => x.dt);
    const fit = c.cands.filter((d) => (!prev || d > prev) && (!next || (i === 1 ? d <= next.dt : d < next.dt)));
    if (fit.length === 1) {
      c.dt = fit[0];
      notes.push('column ' + (i + 1) + ' repaired from OCR slash misread');
    }
  }
  const out = [0, 1, 2].map((i) => (cols[i] && cols[i].dt ? fmt(cols[i].dt) : null));
  if (unprovable) out[0] = out[1] = out[2] = null;
  const unread = ['Service From', 'Service To', 'Bill Date'].filter((n, i) => !out[i]);
  if (unread.length) notes.push(unread.join(', ') + ' could not be read from the date row');
  // The "# of Days" cell sits between Service To and Bill Date. Its printed count is a second fact of the row: a whole
  // number alone between the 2nd and 3rd date token (column marks "|" "[" are not tokens). Read only from a row of 5 dates.
  let days = null;
  if (dateLike.length >= 5 && !unprovable) {
    const between = toks
      .slice(toks.indexOf(dateLike[1]) + 1, toks.indexOf(dateLike[2]))
      .filter((t) => !/^[|\[\]!]+$/.test(t));
    if (between.length === 1 && /^\d{1,4}$/.test(between[0])) days = parseInt(between[0], 10);
  }
  return { start: out[0], end: out[1], bill: out[2], days, note: notes.length ? notes.join('; ') : null };
}
// Label shapes for the two page totals. The Current Bill label is matched fuzzily because ink
// marks and scan noise turn "Bill" into "Bin", "Bil" or "Bi1"; the label must end at a word edge so
// "Current Billing" never matches.
const _LBG_TOTAL_AMOUNT_DUE_LABEL = /Total\s*Amount\s*Due/i;
const _LBG_CURRENT_BILL_LABEL = /Cur+ent\s*B[i1l|!][lnm1i]{1,2}(?![a-z])/i;
// ONE label for the WATER line on a new-format page. Tolerates a dropped or garbled first letter
// ("ATER", "MWATER", "/WAIER"), a letter pair read as "AV" ("AVATER") and an R read as "!", "1" or
// "I" ("WATE!"). Each position allows only the confusable OCR gives for it, so no other word fits.
// Callers still exclude a WATER PROTECTION line themselves (see _extractNew).
const _LBG_WATER_LABEL = /\b(?:M?W?|AV)[A4][TI][E3F](?:[RB1I]\b|!|(?![A-Za-z]))/i;
// ONE label for the FUEL ADJUSTMENT line. "ADJ" is also accepted as "ADR" (J read as R on a scan).
const _LBG_FUEL_ADJ_LABEL = /(?:FUEL\s*ADJUST|[FE][UO][EL][LA]\s*AD[JR])/i;
// Label followed by its printed amount: "-$385.93", "-385.93", "30.15-" (trailing minus; the caller
// reads the sign), "($385.93)". No digit may sit between the label and the amount.
const _LBG_FUEL_ADJ_AMOUNT_RE = new RegExp(_LBG_FUEL_ADJ_LABEL.source + '[^\\d\\n-]*(-?\\$?-?[\\d,]+\\.\\d{2})\\s*-?', 'i');
// ONE pick of the charge token among the numeric tokens printed after a commodity label.
// 1. The last token with a cents marker (".dd", ":dd" or "-dd"): the charge column always prints
//    cents, and any bare number before it is a read or scan noise. A cents token that does not start
//    with a digit (",254.80") is a broken read of the charge: the charge is then unreadable (null),
//    never the bare number beside it.
// 2. Else the last bare run of 4+ digits: the point was lost ("99233" is 992.33, see _lbg_cleanCents).
// 3. Else the first token (kept for the degraded lines read that way before), or null when
//    firstIfNone is false (a Fuel Adjustment line, where a lone small integer is pen noise).
// A money amount has 2 decimals. A token with exactly 3 ("23.337") carries one stray digit after the
// cents (a mark on the scan): the cents are kept. The Gas line check and the page sum still prove it.
function _lbg_pickChargeToken(toks, firstIfNone) {
  toks = toks.map((t) => {
    const m = /^(-?\d[\d,]*\.\d{2})\d$/.exec(t);
    return m ? m[1] : t;
  });
  for (let i = toks.length - 1; i >= 0; i--) {
    if (/(?:[.:]|-)\d{2}$/.test(toks[i])) return /^-?\d[\d,]*(?:[.:]\d{2}|-\d{2})$/.test(toks[i]) ? toks[i] : null;
  }
  for (let i = toks.length - 1; i >= 0; i--) {
    if (/^-?\d{4,}$/.test(toks[i])) return toks[i];
  }
  return firstIfNone === false ? null : toks[0] || null;
}
// A charge token that lost its leading digits (",254.80" after a bare "12": printed 1,254.80). The
// lost part cannot be read from the text, so this only LISTS the values the text allows (the lead
// digit group as read, or its first digit alone). The caller keeps one only when it makes the page
// lines add up to the printed Current Bill to the cent (see the Water repair in _extractNew).
function _lbg_brokenThousandsCandidates(toks) {
  for (let i = toks.length - 1; i >= 1; i--) {
    if (!/(?:[.:]|-)\d{2}$/.test(toks[i])) continue;
    if (!/^,\d{3}[.:]\d{2}$/.test(toks[i]) || !/^\d{1,2}$/.test(toks[i - 1])) return [];
    const lead = toks[i - 1];
    const out = [];
    for (const l of lead.length > 1 ? [lead, lead[0]] : [lead]) {
      const v = parseBillNumber(l + toks[i].replace(':', '.'));
      if (v != null && !out.includes(v)) out.push(v);
    }
    return out;
  }
  return [];
}
// ONE reader of the Fuel Adjustment line on a new-format page. Returns the signed amount, or null
// when the line is absent or its amount cannot be read. The sign comes from a leading or trailing
// minus or from parentheses; a positive read is checked against the page total by the caller.
function _lbg_readFuelAdj(page) {
  const m = page.match(_LBG_FUEL_ADJ_AMOUNT_RE);
  if (m) {
    let v = parseFloat(m[1].replace(/[\$,]/g, ''));
    const trailingMinus = new RegExp(_LBG_FUEL_ADJ_LABEL.source + '[^\\n]*[\\d,]+\\.\\d{2}\\s*-', 'i').test(page);
    const parens = new RegExp(_LBG_FUEL_ADJ_LABEL.source + '[^\\n]*\\(\\s*\\$?[\\d,]+\\.\\d{2}\\s*\\)', 'i').test(page);
    // "¢" between the label and the amount is the printed minus sign read as a cent sign (real scan,
    // "FUEL ADR ¢ 53.42" for a printed -53.42).
    const centSign = new RegExp(_LBG_FUEL_ADJ_LABEL.source + '[^\\d\\n]*¢', 'i').test(page);
    if (v > 0 && (trailingMinus || parens || centSign)) v = -v;
    return v;
  }
  // A digit run sits between the label and the amount (pen noise "At 28 -0.05"), or the point was
  // lost ("4032" for 40.32). Tokenize the rest of the line and pick as parseMetered does.
  const line = page.match(new RegExp(_LBG_FUEL_ADJ_LABEL.source + '([^\\n]*)', 'i'));
  if (!line) return null;
  const toks = [...line[1].matchAll(/-?[\d,]+(?:[.:]\d+|-\d{2})?-?/g)].map((x) => x[0]);
  const tok = _lbg_pickChargeToken(toks.map((t) => t.replace(/-$/, '')), false);
  if (tok == null) return null;
  let v = _lbg_cleanCents(tok.replace(':', '.'));
  if (v == null) return null;
  if (v > 0 && toks.some((t) => t.replace(/-$/, '') === tok && t.endsWith('-'))) v = -v;
  return v;
}
// ONE sum of the printed line items on a Client A page. Used by the sign guard and by the final
// page-total check, so both ask the same question: do the lines add up to the printed Current Bill?
// gasWithFuelAdj is the Gas line (including the customer charge) plus the Fuel Adjustment, or null
// when the Gas line is held or absent. Cents are rounded so the compare is exact to the cent.
function _lbg_pageLineSum(p) {
  const n = (v) => (v == null || isNaN(v) ? 0 : +v);
  return Math.round((n(p.gasWithFuelAdj) + n(p.water) + n(p.wpf) + n(p.sewer) + n(p.storm)) * 100) / 100;
}
// ONE sign rule for a City gas Fuel Adjustment (backlog 166ee5bf; Matt, 2026-10-19: "When has a Fuel
// Adjustment ever been positive on this bill?"). It is a credit. A value read WITHOUT a minus sign
// is negative, unless the page proves the positive: the page lines add up to the printed Current Bill
// with it positive and do NOT add up with it negative. A value already negative (a printed minus, a
// trailing minus, parentheses) is returned as read. ctx = { currentBill, gas, water, wpf, sewer, storm }
// (the Gas line is the printed line incl. the customer charge); with no ctx the rule is the default only.
function _lbg_fuelAdjSign(v, ctx) {
  if (v == null || !(v > 0)) return v;
  if (ctx && ctx.currentBill != null) {
    const fits = (fa) =>
      Math.abs(
        _lbg_pageLineSum({
          gasWithFuelAdj: (ctx.gas || 0) + fa,
          water: ctx.water,
          wpf: ctx.wpf,
          sewer: ctx.sewer,
          storm: ctx.storm,
        }) - ctx.currentBill,
      ) <= _LBG_PAGE_TOTAL_TOLERANCE + 1e-9;
    if (fits(v) && !fits(-v)) return v;
  }
  return -v;
}
// Tolerance for the page-total check: one cent. The printed lines add up to the printed Current
// Bill to the cent (checked on the saved scans), and a wider band would let a one-digit cents
// error through (a Stormwater "4.06" for "4.00" is only $0.06).
const _LBG_PAGE_TOTAL_TOLERANCE = 0.01;
// Holds every bill split from a page whose printed lines do not add up to the printed Current
// Bill. A commodity line that OCR dropped or misread is then flagged, never silently omitted
// (backlogs 90ec94e3, 166ee5bf). The reason names the dollar gap and its direction.
function _lbg_flagPageTotalMismatch(bills, check) {
  const gap = Math.abs(check.diff).toFixed(2);
  const reason =
    'Lines on this page add up to $' +
    check.summed.toFixed(2) +
    (check.derived
      ? ', but the Current Bill (Total Amount Due less the balance carried forward) is $'
      : ', but the printed Current Bill is $') +
    check.printed.toFixed(2) +
    (check.diff < 0
      ? ' - a charge line worth $' + gap + ' may be missing or misread.'
      : ' - a charge is $' + gap + ' too high or a credit was missed.') +
    ' Verify against the bill.';
  for (const b of bills) {
    b._pageTotalMismatch = { printed: check.printed, summed: check.summed, diff: check.diff };
    b._gateTripped = true;
    b._gateReasons = (b._gateReasons || []).concat([reason]);
    if (!b._manualReview) {
      b._manualReview = true;
      b._manualReviewLabel = 'Page lines do not add up to the printed Current Bill - held for manual confirmation';
    }
  }
}
// Holds every bill of a page with one named reason (a value cell the position engine could not prove,
// a Total Amount Due that contradicts the page). The reason is added once per bill.
function _lbg_flagHeld(bills, reason, label) {
  for (const b of bills) {
    if ((b._gateReasons || []).includes(reason)) continue;
    b._gateTripped = true;
    b._gateReasons = (b._gateReasons || []).concat([reason]);
    if (!b._manualReview) {
      b._manualReview = true;
      b._manualReviewLabel = label;
    }
  }
}
// Compares the line sum with the printed Current Bill. Returns null when the page cannot be
// checked (no printed total, or the Gas line is held), else { printed, summed, diff, ok }.
function _lbg_pageTotalCheck(currentBillTotal, parts) {
  if (currentBillTotal == null || parts.gasHeld) return null;
  const summed = _lbg_pageLineSum(parts);
  const diff = Math.round((summed - currentBillTotal) * 100) / 100;
  return { printed: currentBillTotal, summed, diff, ok: Math.abs(diff) <= _LBG_PAGE_TOTAL_TOLERANCE };
}
// Flat fees (Stormwater) print the same amount on every account and month. When one page reads a
// different amount, the other pages in the same file are a witness. Returns the amount that most
// Stormwater bills agree on (at least 3 bills and more than half), else null.
// _lbg_commoditiesByAccount lists, per account number, the commodities any page of the file
// printed for it.
function _lbg_commoditiesByAccount(bills) {
  const out = {};
  for (const b of bills) {
    if (!b.AccountNumber || !b.Commodity) continue;
    (out[b.AccountNumber] = out[b.AccountNumber] || new Set()).add(b.Commodity);
  }
  return out;
}
function _lbg_peerStormCharge(bills) {
  const counts = {};
  let total = 0;
  for (const b of bills) {
    if (b.Commodity !== 'Stormwater' || b.StormWaterCharge == null) continue;
    total++;
    counts[b.StormWaterCharge] = (counts[b.StormWaterCharge] || 0) + 1;
  }
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return top && top[1] >= 3 && top[1] * 2 > total ? parseFloat(top[0]) : null;
}
// The rate check: a printed Gas charge and usage x rate must agree within this many dollars.
const _LBG_GAS_RATE_CHECK_TOL = 1.0;
// Candidate numbers from one lost, extra or misread character of a scanned figure ("2.5" -> 52.5, "11Z7.90" ->
// 1107.90 ... 1197.90). Used only by _lbg_autofix. With a field format (computations/bill-layout.js
// fieldFormat: decimals, digits) a repair that breaks the format is dropped ("2.5" -> 52.5 is not a
// 2-decimal amount).
function _lbg_fitsFormat(text, fmt) {
  if (!fmt) return true;
  const m = String(text).match(/^(\d+)(?:\.(\d+))?$/);
  if (!m) return false;
  const span = (v) => (Array.isArray(v) ? v : [v, v]);
  if (fmt.decimals != null) {
    const [lo, hi] = span(fmt.decimals);
    const n = m[2] ? m[2].length : 0;
    if (n < lo || n > hi) return false;
  }
  if (fmt.digits != null) {
    const [lo, hi] = span(fmt.digits);
    if (m[1].length < lo || m[1].length > hi) return false;
  }
  return true;
}
// The format of one reader field in one layout (computations/bill-layout.js LAYOUT_FACTS), or null.
function _lbg_fieldFormat(layoutId, field) {
  return typeof BILL_LAYOUT !== 'undefined' && BILL_LAYOUT.fieldFormat ? BILL_LAYOUT.fieldFormat(layoutId, field) : null;
}
function _lbg_digitRepairs(scan, fmt) {
  const s = String(scan);
  const out = new Set();
  const digits = '0123456789';
  for (let i = 0; i <= s.length; i++) {
    for (const d of digits) out.add(s.slice(0, i) + d + s.slice(i)); // one lost digit
  }
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '.') continue;
    out.add(s.slice(0, i) + s.slice(i + 1)); // one extra character
    for (const d of digits) out.add(s.slice(0, i) + d + s.slice(i + 1)); // one misread character
  }
  out.delete(s);
  return [...out]
    .filter((x) => /^\d+(\.\d+)?$/.test(x) && _lbg_fitsFormat(x, fmt))
    .map(Number)
    .filter((n) => n > 0 && n !== Number(s));
}
// THE autofix rule for a value whose read failed its check (Matt, 2026-10-20). Every field of every utility
// calls this one function; it is the only place that decides "fill or hold".
//   field    the name of the value (for the hover and the missing-source text)
//   sources  the independent ways to get the value. A source is one of:
//              { label, values: [n...], eps, says }   it proposes values (reads x multiplier, totals - lines, date counts)
//              { label, test: (v) => bool, says }     it only checks a value (charge fits quantity x rate to the cent)
//              { scan: 'text', eps, says }            the scanned text; its one-digit repairs confirm a value, and
//                                                     propose values only when no other source does
//            eps is the tolerance of that source (the rounding of the bill itself).
//   veto     (v) => bool, a value that must not be filled whatever the sources say
//   history  (v) => reason | null, the account's saved bills (_lbg_historyCheck). It only rejects a candidate; it
//            never proposes one and never counts as a source.
//   scanRead optional text for the hover: what the scan gave
//   format   optional { decimals, digits, credit } of the field (_lbg_fieldFormat): the scan's one-digit repairs
//            that break it are dropped, and a field that never prints negative takes no negative candidate
// A value is filled only when 2 or more sources agree on it and no other value has as much support. The
// scan's one-digit repairs are used only when the scan itself is not already a proposed value. Returns
// { value, labels, reason } when it fills, else { value: null, labels: [], reason } where reason names the
// exact missing second source (or the sources that disagree). The caller keeps the hold and shows that reason.
function _lbg_autofix(a) {
  const near = (x, y, e) => Math.abs(x - y) <= e;
  const srcs = [];
  for (const s of a.sources || []) {
    if (!s) continue;
    if (s.scan != null) {
      const clean = String(s.scan).replace(/[$,\s]/g, '');
      if (!clean) continue;
      srcs.push({
        label: s.label || 'scan',
        weak: true,
        eps: s.eps,
        says: s.says || 'one digit repair of the scan (' + clean + ')',
        exact: /^\d+(\.\d+)?$/.test(clean) ? Number(clean) : null,
        values: _lbg_digitRepairs(clean, a.format),
        scan: clean,
      });
    } else srcs.push(s);
  }
  const E = (s) => (s.eps != null ? s.eps : 0.0005);
  const cands = [];
  const propose = (list) => {
    for (const s of list) for (const v of s.values || []) if (!cands.some((c) => near(c, v, E(s)))) cands.push(v);
  };
  propose(srcs.filter((s) => !s.weak));
  if (!cands.length) propose(srcs.filter((s) => s.weak));
  const supports = (s, c) => {
    if (s.scan != null) {
      if (s.exact != null && near(s.exact, c, E(s))) return true;
      if (s.exact != null && cands.some((p) => near(p, s.exact, 1e-9))) return false; // the scan is itself a proposed value
      return s.values.some((v) => near(v, c, E(s)));
    }
    return (!!s.values && s.values.some((v) => near(v, c, E(s)))) || (!!s.test && !!s.test(c));
  };
  let best = [];
  let bestN = 0;
  const rejected = [];
  let alone = null; // the best candidate with one source only
  for (const c of cands) {
    if (a.veto && a.veto(c)) continue;
    if (a.format && a.format.credit === 'never' && c < 0) continue;
    const sup = srcs.filter((s) => supports(s, c));
    if (sup.length < 2) {
      if (sup.length === 1 && (!alone || alone.c === c)) alone = { c, sup };
      continue;
    }
    const why = a.history ? a.history(c) : null;
    if (why) {
      rejected.push(why);
      continue;
    }
    if (sup.length > bestN) {
      best = [{ c, sup }];
      bestN = sup.length;
    } else if (sup.length === bestN) best.push({ c, sup });
  }
  if (best.length !== 1) {
    const f = a.field || 'value';
    const named = srcs.map((s) => s.says || s.label || 'scan');
    let why;
    if (best.length > 1)
      why = 'the sources disagree: ' + best.map((h) => h.c + ' (' + h.sup.map((s) => s.label).join(' + ') + ')').join(' and ');
    else if (rejected.length) why = rejected[0];
    else if (alone)
      why =
        'second source missing for ' + f + ' ' + alone.c + ': only ' + (alone.sup[0].says || alone.sup[0].label) +
        ' gives it; ' + (srcs.length < 2 ? 'no other source is available' : 'the other sources give no matching value');
    else why = 'no source gives a value for ' + f + (named.length ? ' (tried ' + named.length + ')' : '');
    return { value: null, labels: [], reason: why };
  }
  const hit = best[0];
  return {
    value: hit.c,
    labels: hit.sup.map((s) => s.label),
    reason:
      'Filled with ' + hit.c + ' because ' + hit.sup.map((s) => s.says || s.label).join(' and ') +
      (a.scanRead != null ? '; the scan read ' + a.scanRead : '') + '.',
  };
}
// The multiplier (usage per read difference) of one meter, from its other bills. It is the value most bills
// share (within 0.1%); one odd bill is ignored. Returns null unless more than half of the bills share it.
// peers: [{ StartRead, EndRead, Usage }]
function _lbg_meterFactor(peers) {
  const fs = [];
  for (const b of peers) {
    const d = Number(b.EndRead) - Number(b.StartRead);
    const u = Number(b.Usage);
    if (d > 0 && u > 0) fs.push(u / d);
  }
  let best = [];
  for (const f of fs) {
    const group = fs.filter((g) => Math.abs(g - f) / f <= 0.001);
    if (group.length > best.length) best = group;
  }
  return best.length && best.length * 2 > fs.length ? best[0] : null;
}
// The factor of one account from the bills of one commodity already saved (utilityData meters), or null.
// Saved row fields: accountNumber, commodity, startRead, endRead, kwh (gas therms or electric kWh).
function _lbg_storedMeterFactor(acct, commodity) {
  if (!acct || typeof utilityData === 'undefined') return null;
  const peers = [];
  for (const cust of Object.values(utilityData || {})) {
    for (const bl of (cust && cust.buildings) || []) {
      for (const m of bl.meters || []) {
        for (const sb of m.bills || []) {
          if (sb.accountNumber !== acct || (sb.commodity && sb.commodity !== commodity)) continue;
          peers.push({ StartRead: parseBillNumber(sb.startRead), EndRead: parseBillNumber(sb.endRead), Usage: parseBillNumber(sb.kwh) });
        }
      }
    }
  }
  return _lbg_meterFactor(peers);
}
// The saved bills of the extracted bill's meter: same account number, same commodity, same meter number when both bills
// carry one, not estimated. ONE reader of the saved bills for _priorSavedBillOf and _priorTouRatesOf.
function _savedBillsOfMeter(extracted) {
  if (!extracted || typeof utilityData === 'undefined') return [];
  const acct = String(extracted.AccountNumber || '').replace(/[\s\-]/g, '');
  const commodity = extracted.Commodity;
  if (!acct || !commodity || !extracted.BillingPeriodStart) return [];
  const meterNo = String(extracted.MeterNumber || '');
  const out = [];
  for (const cust of Object.values(utilityData || {})) {
    for (const bl of (cust && cust.buildings) || []) {
      for (const m of bl.meters || []) {
        for (const sb of m.bills || []) {
          if (String(sb.accountNumber || '').replace(/[\s\-]/g, '') !== acct) continue;
          if ((sb.commodity || commodity) !== commodity || !sb.end || sb.estimated) continue;
          if (meterNo && sb.meterNumber && String(sb.meterNumber) !== meterNo) continue;
          out.push(sb);
        }
      }
    }
  }
  return out;
}
// The saved bill that comes just before an extracted bill, in the shape of an extracted bill (so the read-chain
// rules treat it as the previous bill). ONE reader of the saved bills for "the meter's last saved reads": the
// electric read chain and the gas read repair both call it. Match: same account number, same commodity, same meter
// number when both bills carry one. The saved bill is the one with the latest end date on or before the extracted
// bill's start date. Null when nothing is saved, or when two saved bills end the same day with different end reads
// (two meters on one account: no way to tell which one this bill follows).
function _priorSavedBillOf(extracted) {
  if (!extracted || typeof utilityData === 'undefined') return null;
  const commodity = extracted.Commodity;
  let best = null;
  let tie = false;
  for (const sb of _savedBillsOfMeter(extracted)) {
    const gap = calcDays(sb.end, extracted.BillingPeriodStart, false);
    if (gap === '' || isNaN(gap) || gap < 0) continue;
    if (!best || gap < best.gap) {
      best = { gap, sb };
      tie = false;
    } else if (gap === best.gap && String(sb.endRead) !== String(best.sb.endRead)) tie = true;
  }
  if (!best || tie || parseBillNumber(best.sb.endRead) === null) return null;
  const sb = best.sb;
  return {
    AccountNumber: extracted.AccountNumber,
    Commodity: commodity,
    MeterNumber: sb.meterNumber || extracted.MeterNumber,
    BillingPeriodStart: sb.start,
    BillingPeriodEnd: sb.end,
    StartRead: sb.startRead,
    EndRead: sb.endRead,
    ReadDifference: sb.readDifference,
    MeterMultiplier: sb.meterMultiplier,
    kWhConsumed: commodity === 'Electric' ? sb.kwh : undefined,
    NaturalGasTherms: commodity === 'Gas' ? sb.kwh : undefined,
    _fromSavedBill: true,
  };
}
// The rate of each seasonal slot on the meter's earlier saved bills, { <TOU_SLOTS prefix>: rate }: the independent
// source touConfirmDerivedRates compares a rate worked out from a charge with. Uses the latest saved bill (ending on or
// before the extracted bill's start) whose whole period lies in the slot's season, so its one On or Off rate is that
// season's rate. Same saved-bill match as _priorSavedBillOf (_savedBillsOfMeter).
function _priorTouRatesOf(extracted) {
  const out = {};
  const saved = _savedBillsOfMeter(extracted)
    .filter((sb) => {
      const gap = calcDays(sb.end, extracted.BillingPeriodStart, false);
      return sb.start && gap !== '' && !isNaN(gap) && gap >= 0;
    })
    .sort((a, b) => (a.end < b.end ? 1 : -1));
  for (const slot of TOU_SLOTS) {
    const want = slot.season === 'Sum' ? 'summer' : 'winter';
    for (const sb of saved) {
      if (seasonOfDate(SEASON_DEFAULT_PROVIDER, sb.start) !== want || seasonOfDate(SEASON_DEFAULT_PROVIDER, sb.end) !== want) continue;
      const r = parseBillNumber(slot.kind === 'on' ? sb.onPeakRate : sb.offPeakRate);
      if (r > 0) {
        out[slot.prefix] = r;
        break;
      }
    }
  }
  return out;
}
// ── R7: the account's saved bills as a plausibility check (rejects only) ──
// One value, one reader of the saved bills: _lbg_accountHistory. One rule: _lbg_historyRejectReason. Every
// utility and account with saved bills uses them: usage, demand, charges and totals. History never proposes a
// value and never counts as a source of _lbg_autofix; it only removes a candidate that is 10 or more times the
// account's largest saved value or a tenth of its smallest. A true value moves with the season by less than
// that on the totals; a charge line can swing more (a gas line in summer against winter), so a line is checked
// only when the saved bills cover all 12 calendar months. Fewer than 3 saved values: no check.
const _LBG_HISTORY_FACTOR = 10;
const _LBG_HISTORY_MIN_VALUES = 3;
const _LBG_HISTORY_LINE_MONTHS = 12;
// reader label -> how the same value is saved. total: always checked; a line only with 12 months of history.
// 'statement' = the sum of the commodity totals of one printed statement (billDate), the City Current Bill.
// when(sb): which saved bills the label belongs to (one account number can carry several commodities).
// The companies are the names of their reading rules (UTILITY_RULES), read when a bill is checked.
const _lbg_ruleCompany = (test) => (sb) => {
  const r = UTILITY_RULES.find(test);
  const key = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return !!r && key(sb.utilityCompany) === key(r.name);
};
const _lbg_isUtilityE = (sb) => _lbg_ruleCompany((r) => r === UTILITY_RULES[0])(sb);
const _lbg_isCity = (sb) => _lbg_ruleCompany((r) => r.fileFirst)(sb) && /^(Gas|Water|Sewer|Stormwater)$/.test(sb.commodity || '');
const _LBG_HISTORY_FIELDS = {
  'Current Bill': { statement: true, total: true, when: _lbg_isCity },
  'Total Amount Due': { statement: true, total: true, when: _lbg_isCity },
  WATER: { key: 'waterCharge', when: _lbg_isCity },
  'WATER PROTECTION': { key: 'waterProtectionFee', when: _lbg_isCity },
  SEWER: { key: 'sewerCharge', when: _lbg_isCity },
  STORMWATER: { key: 'stormWaterCharge', when: _lbg_isCity },
  'FUEL ADJUSTMENT': { key: 'fuelAdjustment', when: _lbg_isCity },
  GAS: { gasLine: true, when: _lbg_isCity },
  CustomerCharge: { key: 'customerCharge', when: _lbg_isUtilityE },
  FacilitiesCharge: { key: 'facilitiesCharge', when: _lbg_isUtilityE },
  BilledKWCharge: { key: 'demandCharge', when: _lbg_isUtilityE },
  EnergyOnPeakCharge: { key: 'onPeakCost', when: _lbg_isUtilityE },
  EnergyOffPeakCharge: { key: 'offPeakCost', when: _lbg_isUtilityE },
  RkVACharge: { key: 'rkvaCharge', when: _lbg_isUtilityE },
  TaxExemptDelivery: { key: 'taxExemptDelivery', when: _lbg_isUtilityE },
  ECACharge: { key: 'ecaCharge', when: _lbg_isUtilityE },
  EERCharge: { key: 'eerCharge', when: _lbg_isUtilityE },
  PTSCharge: { key: 'ptsCharge', when: _lbg_isUtilityE },
  TDCCharge: { key: 'tdcCharge', when: _lbg_isUtilityE },
  FranchiseFee: { key: 'franchiseFee', when: _lbg_isUtilityE },
  'Current Charges': { key: 'totalCost', total: true, when: _lbg_isUtilityE },
  kWhConsumed: { key: 'kwh', when: _lbg_isUtilityE },
  BilledKW: { key: 'billedKW', when: _lbg_isUtilityE },
  // every other utility (gas, propane, water suppliers): the bill total and the usage
  Total: { key: 'totalCost', total: true, when: (sb) => !_lbg_isUtilityE(sb) && !_lbg_isCity(sb) },
  NaturalGasTherms: { key: 'naturalGasTherms', when: (sb) => sb.commodity === 'Gas' },
};
// { values: [|n| > 0 ...], months: distinct calendar months covered } of one reader label for one account.
// except(sb) -> true leaves a saved bill out (the leave-one-out check of tools/detect-history-rejects.js).
function _lbg_accountHistory(acct, label, except) {
  const spec = _LBG_HISTORY_FIELDS[label];
  const out = { values: [], months: 0, total: !!(spec && spec.total) };
  if (!spec || !acct || typeof utilityData === 'undefined') return out;
  const months = new Set();
  const groups = {};
  const num = (x) => {
    const n = parseBillNumber(x);
    return n != null && isFinite(n) ? n : null;
  };
  for (const cust of Object.values(utilityData || {})) {
    for (const bl of (cust && cust.buildings) || []) {
      for (const m of bl.meters || []) {
        for (const sb of m.bills || []) {
          if ((except && except(sb)) || sb.accountNumber !== acct || !spec.when(sb)) continue;
          const mo = billMonth(sb, m.bills) || '';
          if (spec.statement) {
            const t = num(sb.totalCost);
            if (t == null || !sb.billDate) continue;
            const g = (groups[sb.billDate] = groups[sb.billDate] || { sum: 0, n: 0 });
            g.sum += t;
            g.n++;
            if (mo) months.add(mo);
            continue;
          }
          const v = spec.gasLine ? (num(sb.gasCharge) != null ? num(sb.gasCharge) + (num(sb.customerCharge) || 0) : null) : num(sb[spec.key]);
          if (v == null || v === 0) continue;
          out.values.push(Math.abs(v));
          if (mo) months.add(mo);
        }
      }
    }
  }
  if (spec.statement) {
    // only COMPLETE statements: a statement with fewer commodities than the account usually prints is a
    // partial save, not a Current Bill
    const counts = {};
    for (const g of Object.values(groups)) counts[g.n] = (counts[g.n] || 0) + 1;
    const usual = Math.max(...Object.keys(counts).map(Number), 0);
    for (const g of Object.values(groups)) if (g.n === usual && g.sum !== 0) out.values.push(Math.abs(g.sum));
  }
  out.months = new Set([...months].map((x) => x.slice(5, 7))).size;
  return out;
}
// The rule: null (keep the candidate) or the reason it is rejected.
function _lbg_historyRejectReason(hist, label, v) {
  if (!hist || hist.values.length < _LBG_HISTORY_MIN_VALUES) return null;
  if (!hist.total && hist.months < _LBG_HISTORY_LINE_MONTHS) return null;
  const x = Math.abs(v);
  if (!(x > 0)) return null;
  const hi = Math.max(...hist.values);
  const lo = Math.min(...hist.values);
  const f = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (x > _LBG_HISTORY_FACTOR * hi)
    return f(v) + ' rejected: ' + Math.round(x / hi) + 'x the largest ' + label + ' saved for this account (' + f(hi) + ').';
  if (x < lo / _LBG_HISTORY_FACTOR)
    return f(v) + ' rejected: under a tenth of the smallest ' + label + ' saved for this account (' + f(lo) + ').';
  return null;
}
// (value) => reason | null for one account and label; null when the account has no saved bills here.
function _lbg_historyCheck(acct, label) {
  if (!_LBG_HISTORY_FIELDS[label] || !acct) return null;
  const hist = _lbg_accountHistory(acct, label);
  return (v) => _lbg_historyRejectReason(hist, label, v);
}
// ── Account number: a value fills only when 2 sources agree ──
// Sources of an account number: each place the bill prints it (stub, header) and the account numbers already
// saved for that utility. One printed read alone never fills (an OCR digit error would become the key of the
// bill). History never fills alone: it only confirms a printed read (the read is a saved number) . Returns
// { value, held, missing }: value when 2 sources agree, else value null and held names the missing source.
function _lbg_savedAccounts(isCompany) {
  const out = new Set();
  if (typeof utilityData === 'undefined') return out;
  for (const cust of Object.values(utilityData || {})) {
    for (const bl of (cust && cust.buildings) || []) {
      for (const m of bl.meters || []) {
        for (const sb of m.bills || []) if (sb.accountNumber && isCompany(sb)) out.add(String(sb.accountNumber));
      }
    }
  }
  return out;
}
function _lbg_decideAccount(printedReads, saved) {
  const reads = (printedReads || []).filter(Boolean);
  const uniq = [...new Set(reads)];
  if (reads.length >= 2 && uniq.length < reads.length) return { value: uniq.find((u) => reads.filter((r) => r === u).length >= 2), held: null };
  const hit = uniq.filter((u) => saved && saved.has(u));
  if (hit.length === 1) return { value: hit[0], held: null };
  if (!uniq.length) return { value: null, held: 'no printed read of the account number' };
  return {
    value: null,
    held: uniq.length > 1
      ? 'the printed reads disagree and no saved account number matches one of them'
      : 'second source missing: the bill prints the account number once and it is not a saved account number of this utility',
  };
}
// The page's account number from its text (City "NN-NNNNNN-NN", else "Account Number : ...").
function _lbg_pageAccount(text) {
  const t = String(text || '');
  let m = t.match(/\b\d{2}-\d{6}-\d{2}\b/);
  if (m) return m[0];
  m = t.match(/Account\s*Number\s*:?\s*([0-9][0-9-]{3,})/i);
  return m ? m[1] : null;
}
// What the position engine (computations/bill-layout.js readPage) calls for every candidate amount.
function _lbg_pageHistoryReject(label, v, pageText) {
  const chk = _lbg_historyCheck(_lbg_pageAccount(pageText), label);
  return chk ? chk(v) : null;
}
// The second source of a residual cell (computations/bill-layout.js readPage, opts.confirmResidual). A cell the scan gave no
// reading for is the value the page identity leaves; that is one source. It is confirmed when the account's saved bills show a
// flat fee for the line (the same amount to the cent on every saved bill, at least _LBG_HISTORY_MIN_VALUES of them, as the
// Stormwater line) and the residual is that amount. A line whose saved amounts vary is never confirmed.
function _lbg_pageResidualConfirm(label, v, pageText) {
  if (typeof v !== 'number' || !isFinite(v)) return false;
  const spec = _LBG_HISTORY_FIELDS[label];
  if (!spec || spec.when !== _lbg_isCity) return false; // City lines only: the electric utility is not a flat-fee page
  const hist = _lbg_accountHistory(_lbg_pageAccount(pageText), label);
  if (hist.total || hist.values.length < _LBG_HISTORY_MIN_VALUES) return false;
  const cents = (n) => Math.round(Math.abs(n) * 100);
  return hist.values.every((h) => cents(h) === cents(v));
}
// What the position engine (computations/bill-layout.js readPage, opts.alternates) asks for a cell it could not read: other
// printed readings of the same cell. Only Current Bill has one: Total Amount Due - the carried balance (the ONE identity of
// _lbg_currentBillFromBalance). A pen circle often covers the Current Bill box and leaves Total Amount Due legible. The value is
// only a candidate: the engine takes it when the page lines add up to it to the cent, so two sources agree. The balance lines
// count only when they add up to the printed Account Balance (the same proof as _lbg_totalDueCheck).
function _lbg_pageAlternates(label, read) {
  if (label !== 'Current Bill' || !read) return [];
  // Total Amount Due: its own box when that read, else the printed figure in the page text (the page header prints it too).
  // A pen circle often covers both boxes of the totals.
  const tadCell = (read.totals || []).filter((t) => t.label === 'Total Amount Due')[0];
  const tadBox = tadCell && tadCell.value && tadCell.value.ok ? parseBillNumber(tadCell.value.text) : null;
  const texts = (read.pageTexts && read.pageTexts.length ? read.pageTexts : [read.pageText]).filter(Boolean);
  const out = [];
  for (const text of texts) {
    const tadText = tadBox == null ? _lbg_labeledAmount(text, /Total\s*Amount\s*Due/i) : null;
    const tad = tadBox != null ? tadBox : tadText != null ? parseBillNumber(tadText) : null;
    if (tad == null || isNaN(tad)) continue;
    const carry = _lbg_balanceCarry(text);
    const acct = _lbg_balanceLine(text, /Account\s*Balance\b:?/i);
    if (carry == null || acct == null || Math.abs(acct - carry) > _LBG_PAGE_TOTAL_TOLERANCE + 1e-9) continue;
    const v = _lbg_currentBillFromBalance(text, tad);
    if (v != null && v >= 0 && out.indexOf(v) < 0) out.push(v);
  }
  return out;
}
// The usage cell of the Gas row as the page's TEXT LAYER prints it, read as a decimal ("1.214.164" = 1,214.164:
// the separators are points or commas, the last group is the decimals, 2 or 3 digits). A second reading of the
// same cell, independent of the position read. Returns { value, text } or null. The position block is not text layer.
// A lone I or l glued in front of a thousands group is a 1 ("I,214.164" is 1,214.164). ONE rule for the text layer
// readers of the Gas row (the usage cell and the meter reads).
function _lbg_leadingOne(s) {
  return String(s).replace(/(^|[^A-Za-z0-9.,])[Il](?=[.,]\d{3}(?!\d))/g, (m, pre) => pre + '1');
}
// The Gas row as the page's TEXT LAYER prints it (the first line with a GAS label that is not a chart header, the
// Fuel Adjustment or the Previous Balance), or null. The position block is not text layer.
function _lbg_textLayerGasLine(page) {
  const t = String(page || '');
  const end = t.indexOf('%%POSITION_READ%%');
  for (const ln of (end >= 0 ? t.slice(0, end) : t).split(/\r?\n/)) {
    if (/^\s*\d{3}\s*-/.test(ln) || /FUEL|ADJUSTMENT|Previous\s*Balance/i.test(ln)) continue;
    if (/\bG[A4]S\b/i.test(ln)) return ln;
  }
  return null;
}
function _lbg_textLayerGasUsage(page) {
  const t = String(page || '');
  const end = t.indexOf('%%POSITION_READ%%');
  for (const ln0 of (end >= 0 ? t.slice(0, end) : t).split(/\r?\n/)) {
    if (/^\s*\d{3}\s*-/.test(ln0) || /FUEL|ADJUSTMENT|Previous\s*Balance/i.test(ln0)) continue;
    const ln = _lbg_leadingOne(ln0);
    const m = ln.match(/\bG[A4]S\b/i);
    if (!m) continue;
    const toks = [...ln.slice(0, m.index).matchAll(/\d[\d.,]*\d|\d/g)].map((x) => x[0]);
    if (toks.length < 3) continue;
    const tok = toks[toks.length - 1];
    const g = tok.match(/^(\d{1,3}(?:[.,]\d{3})*)[.,](\d{2,3})$/);
    if (!g) continue;
    return { value: Number(g[1].replace(/[.,]/g, '') + g[2]) / Math.pow(10, g[2].length), text: tok };
  }
  return null;
}
// Proof of a gas usage by the meter factor: usage / (end - start) has at most 4 significant digits
// (real gas factors seen: 1.0170 and 1.0510; the bill prints 3 decimals).
function _lbg_factorProves(v, diff) {
  if (!(diff > 0) || !(v > 0)) return false;
  const f4 = Number((v / diff).toPrecision(4));
  return Math.abs(Math.round(f4 * diff * 1000) / 1000 - v) < 0.0005;
}
// True when the reads can be used as a check (factor between 0.5 and 2, as in BILL_PLAUSIBILITY) and the usage
// does not fit a 4-digit factor. Reads outside that band are not a check here (the plausibility flags report them).
function _lbg_factorUnproved(v, diff) {
  const ratio = diff > 0 ? v / diff : 0;
  return ratio >= 0.5 && ratio <= 2 && !_lbg_factorProves(v, diff);
}
// The one usage that the factor proof allows near a damaged printed value (within 0.1) and that fits the charge.
function _lbg_gasFactorCandidate(base, diff, variable, rate) {
  if (!(diff > 0) || !(base > 0)) return null;
  const f0 = Number((base / diff).toPrecision(4));
  const step = Math.pow(10, Math.floor(Math.log10(f0)) - 3);
  const found = [];
  for (const k of [-1, 0, 1]) {
    const f = Math.round((f0 + k * step) / step) * step;
    const v = Math.round(diff * f * 1000) / 1000;
    if (Math.abs(v - base) < 0.1 && Math.abs(variable - v * rate) <= _LBG_GAS_RATE_CHECK_TOL && !found.some((x) => x.value === v))
      found.push({ value: v, factor: Number(f.toPrecision(4)) });
  }
  return found.length === 1 ? found[0] : null;
}
// Reader post-pass over a file's bills: autofix every gas bill held only for unproven therms,
// using the therm factor of the same account's other bills in the file (or priorFactor(acct)).
function _lbg_applyGasUsageAutofix(bills, priorFactor) {
  for (const b of bills) {
    const pend = b._correction_pending_NaturalGasTherms;
    if (b.Commodity !== 'Gas' || !pend || b.PrintedGasLine == null) continue;
    const peers = bills
      .filter((o) => o !== b && o.Commodity === 'Gas' && o.AccountNumber === b.AccountNumber && !o._correction_pending_NaturalGasTherms)
      .map((o) => ({ StartRead: o.StartRead, EndRead: o.EndRead, Usage: o.NaturalGasTherms }));
    const factor = _lbg_meterFactor(peers) || (priorFactor ? priorFactor(b.AccountNumber) : null);
    const r = _lbg_gasRate(b.BillDate);
    const variable = Math.max(0, b.PrintedGasLine - r.baseCharge);
    if (!(variable > 0) || !(r.rate > 0)) continue;
    const diff = b.EndRead != null && b.StartRead != null ? b.EndRead - b.StartRead : 0;
    const reads = diff > 0 && factor > 0 ? Math.round(diff * factor * 1000) / 1000 : null;
    // with meter reads the printed charge may differ by the rate-check dollars; without them, to the cent
    const tl = pend.textLayerUsage || null;
    const tol = reads != null || tl ? _LBG_GAS_RATE_CHECK_TOL : 0.005;
    const fits = (t) => Math.abs(variable - t * r.rate) <= tol;
    const fix = _lbg_autofix({
      sources: [
        reads != null && { label: 'reads', values: [reads], says: 'meter reads ' + diff + ' x ' + Math.round(factor * 10000) / 10000 + ' = ' + reads },
        { label: 'charge', test: fits, says: 'the printed Gas charge fits (' + variable.toFixed(2) + ' / ' + r.rate + ' per therm)' },
        tl && { label: 'text layer', values: [tl.value], says: 'the printed usage cell reads ' + tl.text + ' = ' + tl.value },
        // the raw read difference is not a scan of the usage cell: it is no source
        pend.original !== diff && { scan: pend.original },
      ],
      history: _lbg_historyCheck(b.AccountNumber, 'NaturalGasTherms'),
      format: _lbg_fieldFormat('city-new', 'NaturalGasTherms'),
      veto: (v) => !fits(v),
      scanRead: pend.original !== diff ? pend.original : null,
    });
    if (!fix || fix.value == null) continue;
    // A usage that no printed usage cell and no meter read proves is a value derived from charges: never stored
    // silently. A damaged printed cell is first repaired with the one 4-digit meter factor that fits it.
    if (diff > 0 && fix.labels.indexOf('reads') < 0 && _lbg_factorUnproved(fix.value, diff)) {
      const prov = _lbg_gasFactorCandidate(tl ? tl.value : fix.value, diff, variable, r.rate);
      if (prov) {
        fix.value = prov.value;
        fix.reason =
          'Gas therms ' + prov.value + ' = meter read difference ' + diff + ' x factor ' + prov.factor +
          (tl ? '; the printed usage cell reads ' + tl.text + ' (a digit is damaged)' : '') +
          '; the printed Gas charge fits.';
      } else {
        const hold = 'Check (usage): usage not read from the bill; derived value ' + fix.value + ' from charges - confirm against the bill';
        b._gateReasons = (b._gateReasons || []).filter((x) => x !== pend.reason && x !== hold).concat(hold);
        pend.reason = hold;
        continue;
      }
    }
    b.NaturalGasTherms = billValueOrNull(fix.value);
    b._auto_corrected_NaturalGasTherms = { original: pend.original, corrected: fix.value, reason: fix.reason };
    delete b._correction_pending_NaturalGasTherms;
    b._gateReasons = (b._gateReasons || []).filter((x) => x !== pend.reason);
    if (!b._gateReasons.length) {
      b._gateTripped = false;
      b._manualReview = false;
      delete b._manualReviewLabel;
    }
  }
}
// ── Utility E (electric) autofix: the same rule (_lbg_autofix), electric sources ──
const _EVG_NO_AUTOFIX_CELLS = ['BillOffset', 'SolarCredit']; // credits: the scan loses the sign
const _evgRound = (v, d) => Math.round(v * Math.pow(10, d)) / Math.pow(10, d);
// Total kWh. Runs when the read-times-multiplier check failed (_kwhCrossCheck). Sources: (End - Start read) x
// multiplier (printed, else the one the meter's other bills share), the one-digit repairs of the scanned kWh,
// and the energy charge / printed rate where the bill prints one energy rate (cent-exact).
function _evgAutofixKwh(b, getFactor) {
  const chk = b._kwhCrossCheck;
  if (!chk || b._meterRollover || b._meterInfo) return;
  const er = parseBillNumber(b.EndRead);
  const sr = parseBillNumber(b.StartRead);
  if (!(sr > 0) || !(er > sr)) return;
  const diff = _evgRound(er - sr, 4);
  const printed = parseBillNumber(b.MeterMultiplier);
  const mult = printed > 0 ? printed : getFactor();
  const ri = b._rates && b._rates.EnergyOnPeakCharge;
  const charge = parseBillNumber(b.EnergyOnPeakCharge);
  const oneRate = ri && ri.rate > 0 && ri.parts && ri.parts.length === 1 && charge > 0 && !(parseBillNumber(b.EnergyOffPeakCharge) > 0);
  const reads = mult > 0 ? _evgRound(diff * mult, 4) : null;
  const fix = _lbg_autofix({
    sources: [
      reads != null && { label: 'reads', values: [reads], says: 'meter reads ' + diff + ' x ' + mult + ' = ' + reads },
      oneRate && { label: 'charge', test: (v) => Math.abs(_evgRound(v * ri.rate, 2) - charge) < 0.005, says: 'the energy charge $' + charge.toFixed(2) + ' / $' + ri.rate + ' per kWh' },
      { scan: String(chk.extracted) },
    ],
    format: _lbg_fieldFormat('utility-e-bd', 'kWhConsumed'),
    scanRead: chk.extracted,
  });
  if (!fix || fix.value == null) return;
  b.kWhConsumed = fix.value.toFixed(4);
  b._auto_corrected_kWhConsumed = { original: String(chk.extracted), corrected: b.kWhConsumed, reason: fix.reason };
  delete b._kwhCrossCheck;
}
// Billed kW demand. Runs when the demand quantity did not fit its charge (rate mismatch, or the rate was changed
// to charge / quantity). Sources: the one-digit repairs of the scanned kW and the printed demand charge / printed
// demand rate (cent-exact). The printed rate is kept; the prior bill is not a source.
function _evgAutofixKw(b) {
  const ri = b._rates && b._rates.BilledKWCharge;
  const ac = b._rate_repair_BilledKWCharge;
  const mm = b._rate_mismatch_BilledKWCharge;
  const charge = parseBillNumber(b.BilledKWCharge);
  if (!ri || !ri.parts || ri.parts.length !== 1 || !(charge > 0) || !(ac || mm)) return;
  if (ac && ac.reason !== 'charge_div_qty') return;
  const rate = ac ? ac.ocrRate : ri.rate;
  const qty = ri.parts[0].qty;
  if (!(rate > 0) || !(qty > 0)) return;
  const fix = _lbg_autofix({
    sources: [
      { label: 'charge', test: (v) => Math.abs(_evgRound(v * rate, 2) - charge) < 0.005, says: 'the demand charge $' + charge.toFixed(2) + ' / $' + rate + ' per kW' },
      { scan: String(qty) },
    ],
    format: _lbg_fieldFormat('utility-e-bd', 'BilledKW'),
    scanRead: qty,
  });
  if (!fix || fix.value == null) return;
  b.BilledKW = fix.value.toFixed(4);
  b._rates.BilledKWCharge = Object.assign({}, ri, {
    qty: fix.value,
    rate,
    computed: charge,
    parts: [Object.assign({}, ri.parts[0], { qty: fix.value, rate, computed: charge })],
  });
  if (b.DemandRate != null) b.DemandRate = rate;
  delete b._rate_repair_BilledKWCharge;
  delete b._rate_mismatch_BilledKWCharge;
  delete b._part_mismatches_BilledKWCharge;
  b._auto_corrected_BilledKW = { original: String(qty), corrected: b.BilledKW, reason: fix.reason };
}
// Number of days. Runs when the read dates, the billing period and the printed Days column do not all agree
// (_numberOfDaysCheck). Sources: the day count of the meter read dates, the day count of the billing period, and
// the days from the first read date to the printed Billing Date (the bill is printed on the last read date), and
// the scanned Days digits. Where the sources tie, the day count stays as the reader gave it.
function _evgAutofixDays(b) {
  const n = b._numberOfDaysCheck;
  if (!n || n.readDays == null || n.periodDays == null) return;
  if (n.readDays === n.periodDays && n.printedDaysAgree !== false) return;
  // the bill is printed on the last meter read date: read start to the printed Billing Date
  const _bd = b._billDate && n.readStart ? calcDays(n.readStart, b._billDate, false) : null;
  const fix = _lbg_autofix({
    sources: [
      { label: 'reads', values: [n.readDays], says: 'the meter read dates ' + n.readStart + ' to ' + n.readEnd + ' give ' + n.readDays + ' days' },
      { label: 'period', values: [n.periodDays], says: 'the billing period ' + b.BillingPeriodStart + ' to ' + b.BillingPeriodEnd + ' gives ' + n.periodDays + ' days' },
      _bd > 0 && _bd < 120 && { label: 'billdate', values: [_bd], says: 'the Billing Date ' + b._billDate + ' gives ' + _bd + ' days from the first read date' },
      n.printedDays ? { scan: n.printedDays, says: 'the printed Days ' + n.printedDays + ' (one digit repair)' } : null,
    ],
    format: _lbg_fieldFormat('utility-e-bd', 'NumberOfDays'),
    scanRead: n.printedDays,
  });
  if (!fix || fix.value == null || String(fix.value) === String(b.NumberOfDays)) return;
  const original = b.NumberOfDays;
  b.NumberOfDays = String(fix.value);
  b._numberOfDaysCheck = Object.assign({}, n, { days: String(fix.value), source: 'autofix', printedDaysAgree: n.printedDays ? String(fix.value) === String(n.printedDays) : null });
  b._auto_corrected_NumberOfDays = { original, corrected: b.NumberOfDays, reason: fix.reason };
}
// One charge cell the position engine held (no value). Sources: the printed Subtotal (else the printed Current
// Charges minus the lines below the Subtotal) minus the other lines, and the one-digit repairs of the scanned cell
// (the text the engine quotes in its reason). Cent-exact; the printed totals must agree with each other. Fills
// only when exactly one charge cell is empty.
function _evgAutofixChargeCell(b) {
  const held = b._positionHeld;
  if (!held || !held.length) return;
  const heldCells = held.map((r) => r.split(':')[0].trim()).filter((k) => UTILITY_E_COMPONENT_CHARGE_FIELDS.indexOf(k) >= 0);
  if (heldCells.length !== 1) return;
  const cell = heldCells[0];
  if (_EVG_NO_AUTOFIX_CELLS.indexOf(cell) >= 0 || b[cell] != null && String(b[cell]).trim() !== '') return;
  if (held.some((r) => { const k = r.split(':')[0].trim(); return k !== cell && k !== 'Subtotal' && !(b[k] != null && String(b[k]).trim() !== ''); })) return;
  const quoted = held.filter((r) => r.split(':')[0].trim() === cell).map((r) => /box read "([^"]*)"/.exec(r)).find((m) => m);
  if (!quoted) return;
  const chk = checkElectricPrintedTotals(b);
  const total = chk.total;
  const printedSub = chk.subtotal;
  const below = UTILITY_E_BELOW_SUBTOTAL_FIELDS.indexOf(cell) >= 0;
  let want = null;
  if (below) {
    if (printedSub == null || total == null) return;
    want = _evgRound(total - printedSub - chk.belowSubtotal, 2);
  } else {
    const sub = printedSub != null ? printedSub : total != null ? _evgRound(total - chk.belowSubtotal, 2) : null;
    if (sub == null) return;
    want = _evgRound(sub - chk.linesSum, 2);
  }
  if (!(want > 0)) return;
  // both printed totals, when the page has both, must agree with each other (cells below the Subtotal need both anyway)
  const totalsAgree = printedSub == null || total == null || Math.abs(_evgRound(printedSub + chk.belowSubtotal, 2) - total) <= 0.01 || below;
  const fix = _lbg_autofix({
    sources: [
      { label: 'totals', values: [want], eps: 0.005, says: 'the printed ' + (printedSub != null ? 'Subtotal' : 'Current Charges') + ' minus the other lines is ' + want.toFixed(2) },
      { scan: quoted[1], eps: 0.005 },
    ],
    veto: () => !totalsAgree,
    format: _lbg_fieldFormat('utility-e-bd', cell),
    scanRead: quoted[1],
  });
  if (!fix || fix.value == null) return;
  b[cell] = fix.value.toFixed(2);
  b['_auto_corrected_' + cell] = { original: null, corrected: b[cell], reason: fix.reason };
  _evgDropHolds(b, held.filter((r) => r.split(':')[0].trim() === cell));
  _evgRecheckPositionHolds(b);
}
// The post-pass of the Utility E reader (extractAll and extract): every autofix above, bill by bill.
// Multiplier sources: the printed one, else the one the same account's other bills in the file share, else the
// one its saved bills share (utilityData rows: accountNumber, startRead, endRead, kwh).
function _evgApplyAutofix(bills) {
  for (const b of bills) {
    if (!b || (b.Commodity && b.Commodity !== 'Electric') || !Object.prototype.hasOwnProperty.call(b, 'MeterMultiplier')) continue;
    const getFactor = () => {
      const peers = bills
        .filter((o) => o !== b && o && o.AccountNumber === b.AccountNumber && !o._kwhCrossCheck && !o._meterRollover && !o._meterInfo)
        .map((o) => ({ StartRead: parseBillNumber(o.StartRead), EndRead: parseBillNumber(o.EndRead), Usage: parseBillNumber(o.kWhConsumed) }));
      return _lbg_meterFactor(peers) || _lbg_storedMeterFactor(b.AccountNumber, 'Electric');
    };
    _evgAutofixKwh(b, getFactor);
    _evgAutofixKw(b);
    _evgAutofixDays(b);
    _evgAutofixChargeCell(b);
  }
  return bills;
}
// ── Page identities as autofix sources (the gas utility rule's gas-layout path, the second city rule, the gas supplier rule) ──
// Each identity below was checked to the cent on 3 or more real pages (2026-10-20 ground-truth check). Each
// feeds the one fill-or-hold rule _lbg_autofix; the field formats come from the layout facts
// (computations/bill-layout.js). A value is filled only when 2 or more sources agree.
// Therms of a KGS bill: Billed Mcf x 10 (1 Mcf = 1 Dth). Billed Mcf already includes the meter constant. The one place this is computed.
function _kgsThermsOf(mcfText) {
  const mcf = parseBillNumber(mcfText);
  // A printed 0.000 Mcf is a real zero (usage 0), not a blank (RC3, backlog 2ec9cb32); a blank or unreadable Mcf is null.
  if (mcf === 0) return '0';
  return mcf > 0 ? String(Math.round(convertUnit(mcf, 'DTh', 'Therms') * 100) / 100) : null;
}
// KGS Mcf billed. Runs when a source contradicts the printed Mcf. Sources: (present - previous read) / 10 x meter
// constant; WNA = Mcf x WNA per Mcf and Cost of Gas = Mcf x Cost of Gas per Mcf, each to the cent (they only test).
function _kgsAutofixMcf(b) {
  const mcf = parseBillNumber(b.McfBilled);
  const prev = parseBillNumber(b.MeterReadPrevious);
  const cur = parseBillNumber(b.MeterReadCurrent);
  const constant = parseBillNumber(b.MeterMultiplier) || 1;
  const rolled = prev != null && cur != null && cur < prev;
  const reads = prev != null && cur != null && cur >= prev ? _evgRound(((cur - prev) / 10) * constant, 3) : null;
  const rated = [
    ['WeatherNormalization', 'WNAPerMcf', 'Weather Normalization'],
    ['GasCharge', 'CostOfGasPerMcf', 'Cost of Gas'],
  ]
    .map(([cf, rf, name]) => {
      const charge = parseBillNumber(b[cf]);
      const rate = parseBillNumber(b[rf]);
      return charge != null && rate > 0 ? { charge, rate, name } : null;
    })
    .filter(Boolean);
  const fits = (v, r) => Math.abs(_evgRound(v * r.rate, 2) - r.charge) < 0.005;
  const readsAgree = reads == null || (mcf != null && Math.abs(mcf - reads) <= 0.0005);
  const ratesAgree = mcf != null && rated.every((r) => fits(mcf, r));
  if (readsAgree && ratesAgree && !(rolled && !rated.length)) return;
  if (mcf == null && reads == null) return; // no meter row was read: nothing to check against
  const fix = _lbg_autofix({
    field: 'Mcf billed',
    sources: [
      reads != null && { label: 'reads', values: [reads], eps: 0.0005, says: 'meter reads ' + cur + ' - ' + prev + ' = ' + (cur - prev) + ', / 10 x ' + constant + ' = ' + reads },
      ...rated.map((r) => ({ label: r.name, test: (v) => fits(v, r), says: r.name + ' $' + r.charge.toFixed(2) + ' = Mcf x $' + r.rate + ' per Mcf' })),
      b.McfBilled != null && { scan: String(b.McfBilled), eps: 0.0005 },
    ],
    format: _lbg_fieldFormat('kgs', 'McfBilled'),
    scanRead: b.McfBilled,
  });
  if (fix.value != null && (mcf == null || Math.abs(fix.value - mcf) > 0.0005)) {
    const original = b.McfBilled;
    b.McfBilled = fix.value.toFixed(3);
    b.NaturalGasTherms = _kgsThermsOf(b.McfBilled);
    b._auto_corrected_McfBilled = { original, corrected: b.McfBilled, reason: fix.reason };
  } else if (fix.value == null) {
    const why = (rolled ? 'The meter dial rolled over (' + prev + ' to ' + cur + '), so the printed Mcf cannot be proved from the reads. ' : '') + fix.reason;
    _lbg_flagHeld([b], 'Mcf billed ' + (b.McfBilled != null ? b.McfBilled : '(missing)') + ': ' + why, 'Mcf billed does not match the page - held for manual confirmation');
  }
}
// KGS balance chain: Previous Balance - Payments Received + Total Current Charges = Total Amount Due. Sources: that
// chain, and the one-digit repairs of the scanned Total Amount Due. Runs when a printed Total Amount Due breaks it.
function _kgsAutofixTotalDue(b) {
  const prev = parseBillNumber(b.PreviousBalance);
  const pay = b.PaymentsReceived != null ? parseBillNumber(b.PaymentsReceived) : prev === 0 ? 0 : null;
  const tcc = parseBillNumber(b.TotalCurrentCharges);
  const tad = parseBillNumber(b.TotalAmountDue);
  if (prev == null || pay == null || tcc == null || tad == null) return;
  const expected = _evgRound(prev - pay + tcc, 2);
  if (Math.abs(tad - expected) < 0.005) return;
  const fix = _lbg_autofix({
    field: 'Total Amount Due',
    sources: [
      { label: 'balance', values: [expected], eps: 0.005, says: 'Previous Balance ' + prev.toFixed(2) + ' - Payments ' + pay.toFixed(2) + ' + Total Current Charges ' + tcc.toFixed(2) + ' = ' + expected.toFixed(2) },
      { scan: String(b.TotalAmountDue), eps: 0.005 },
    ],
    history: _lbg_historyCheck(b.AccountNumber, 'Total'),
    format: _lbg_fieldFormat('kgs', 'TotalAmountDue'),
    scanRead: b.TotalAmountDue,
  });
  if (fix.value != null) {
    const original = b.TotalAmountDue;
    b.TotalAmountDue = fix.value.toFixed(2);
    b._auto_corrected_TotalAmountDue = { original, corrected: b.TotalAmountDue, reason: fix.reason };
  } else {
    _lbg_flagHeld([b], 'Total Amount Due ' + tad.toFixed(2) + ' does not match the balance chain (' + expected.toFixed(2) + '): ' + fix.reason, 'Total Amount Due does not match the page - held for manual confirmation');
  }
}
// KGS Franchise Fee line. The page prints every charge line (Service ... Franchise Fee, Winter Event Securitized Cost,
// the second Franchise Fee) and their sum is Total Current Charges, to the cent. Runs only when that sum breaks.
// For one franchise line, sources: Total Current Charges minus every other line, and the one-digit repairs of the
// scanned line. Fills only when the two agree (a lost "1" read as "4" on 0.31 -> 0.34). When more than one line
// would fill, or the page has another unread line, nothing is changed here.
function _kgsAutofixFranchise(b) {
  const items = b.FranchiseFeeItems;
  const tcc = parseBillNumber(b.TotalCurrentCharges);
  if (!items || !items.length || tcc == null) return;
  if ((b._kgsSuspectLines || []).some((x) => x.field !== 'FranchiseFee')) return;
  const nums = items.map(parseBillNumber);
  if (nums.some((n) => n == null)) return;
  // The other lines come from the one KGS line-sum (sumKgsComponentCharges, computations/rates.js), Franchise Fee left out.
  if (KGS_COMPONENT_CHARGE_FIELDS.some((f) => f !== 'FranchiseFee' && b[f] != null && parseBillNumber(b[f]) == null)) return;
  const others = sumKgsComponentCharges(Object.assign({}, b, { FranchiseFee: null }));
  const sum = _evgRound(others + nums.reduce((s, n) => s + n, 0), 2);
  if (Math.abs(sum - tcc) < 0.005) return;
  const fills = [];
  items.forEach((raw, i) => {
    const rest = _evgRound(sum - nums[i], 2);
    const want = _evgRound(tcc - rest, 2);
    if (want <= 0) return;
    const fix = _lbg_autofix({
      field: 'Franchise Fee line ' + (i + 1),
      sources: [
        { label: 'charges', values: [want], eps: 0.005, says: 'Total Current Charges ' + tcc.toFixed(2) + ' minus the other lines ' + rest.toFixed(2) + ' = ' + want.toFixed(2) },
        { scan: String(raw), eps: 0.005 },
      ],
      format: _lbg_fieldFormat('kgs', 'FranchiseFee'),
      scanRead: raw,
    });
    if (fix.value != null && Math.abs(fix.value - nums[i]) > 0.005) fills.push({ i, fix });
  });
  if (fills.length !== 1) return;
  const { i, fix } = fills[0];
  const original = items[i];
  b.FranchiseFeeItems = items.map((x, k) => (k === i ? fix.value.toFixed(2) : x));
  Object.assign(b, _kgsFranchiseTotals(b.FranchiseFeeItems));
  b._auto_corrected_FranchiseFee = { original, corrected: fix.value.toFixed(2), reason: fix.reason };
}
// ── Kansas Gas Service transport statement (backlog 2ec9cb32, round 4) ─────────────────────────────────────────────
// A transport statement is a cover page (the summary: Statement Date, one line per charge group, Total Current Charges)
// and detail pages of up to five site blocks. A block prints: the site name, the rate, the meter number, Service From
// and To, days, previous and present read, METERED (CCF or MCF), the billing constant, MCF BILLED, then the charge
// lines and Current Charges (printed twice). Each block is one gas bill. The cover is never a bill (_notABill).
// Nothing is made up: a value is kept only when a second printed number proves it, else the block is held with the reason.
const _KGS_TRANSPORT_RATE_LINE = /\bRate\b[^\n]{0,8}Small\s*Transpo\w*\s+[A-Z0-9]{3,5}\b/i;
function _kgsIsTransportText(t) {
  return _KGS_TRANSPORT_RATE_LINE.test(t);
}
const _kgsMoney = (s) => {
  const n = parseBillNumber(s);
  return n === null ? null : Math.round(n * 100) / 100;
};
const _kgsFmtMoney = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// A printed date MM-DD-YY; the scan can lose a hyphen ("0501-25"), which is put back.
const _kgsDateText = (s) => {
  const m = /^(\d\d)-?(\d\d)-?(\d\d)$/.exec(s || '');
  return m ? m[1] + '-' + m[2] + '-' + m[3] : null;
};

// The cover page of one statement: { date, account, total, lines: [{ label, mcf, amount }] }. A cover has "Page 1 of N" and Total Current Charges.
function _kgsTransportCover(pageText) {
  // The cover has Total Current Charges and Balance Forward and no site rate line ("Page" can lose its first letter in the scan).
  if (!/Total\s+Current\s+Charges/i.test(pageText) || !/Balance\s+Forward/i.test(pageText) || _KGS_TRANSPORT_RATE_LINE.test(pageText)) return null;
  const date = (/Statement\s+Dat\w*\s+(\d\d-\d\d-\d\d)/i.exec(pageText) || [])[1] || null;
  const account = ((/Account\s+Number[\s:]*([0-9 ]{10,30})/i.exec(pageText) || [])[1] || '').replace(/\s+/g, ' ').trim() || null;
  const totalM = /Total\s+Current\s+Charges[^\n\d]*([\d,]+\.\d\d)/i.exec(pageText);
  const lines = [];
  const body = pageText.split(/Balance\s+Forward[^\n]*\n/i)[1] || '';
  for (const ln of body.split('\n')) {
    if (/Total\s+Current\s+Charges/i.test(ln)) break;
    const m = /^\s*([A-Za-z][A-Za-z .\/&-]{3,60}?)\s{2,}(?:(\d[\d,]*)\s*([A-Za-z]{3})\s+)?\$?(-?[\d,]*\d\.\d\d)\s*(CR)?\s*$/.exec(ln);
    if (m) lines.push({ label: m[1].trim(), mcf: m[2] ? parseBillNumber(m[2]) : null, amount: _kgsMoney(m[4]) * (m[5] ? -1 : 1) });
  }
  return { date, account, total: totalM ? _kgsMoney(totalM[1]) : null, lines };
}
// The site blocks of one detail page. A block starts at the line above its "Rate: Small Transport" line (the site name).
function _kgsTransportPageBlocks(pageText) {
  const lines = pageText.split('\n');
  const starts = [];
  lines.forEach((ln, i) => {
    if (!_KGS_TRANSPORT_RATE_LINE.test(ln)) return;
    let j = i - 1;
    while (j > 0 && !lines[j].trim()) j--;
    starts.push({ rateLine: i, nameLine: Math.max(j, 0) });
  });
  return starts.map((s, k) => {
    const end = k + 1 < starts.length ? starts[k + 1].nameLine : lines.length;
    const name = lines[s.nameLine]
      .replace(/^[^A-Za-z0-9]+/, '')
      .split(/\s{3,}|\|/)[0]
      .replace(/\s*Per\s*MCF.*$/i, '')
      .replace(/[\s)|]+$/, '')
      .replace(/\s+/g, ' ')
      .trim();
    return { name, text: lines.slice(s.nameLine, end).join('\n') };
  });
}
// One block -> the values the page prints (read only; the verdict is the statement pass below).
function _kgsTransportReadBlock(block) {
  const text = block.text;
  const read = { name: block.name, problems: [], text };
  // The meter row: meter number, Service From, Service To, days (may be lost), previous read, present read. A row with the same
  // From and To is a closed earlier line of the same meter (0 days) and is not the period.
  const rows = [...text.matchAll(/\b([0-9]{4}[0-9A-Z][0-9]{5})\b[^\d\n]{0,40}?(\d\d-?\d\d-?\d\d)[^\d\n]{0,40}?(\d\d-?\d\d-?\d\d)([^\n]*)/g)].filter((m) => m[2] !== m[3]);
  if (rows.length !== 1) read.problems.push(rows.length ? 'The block prints more than one meter row' : 'The meter row (meter number, service dates, reads) was not read');
  else {
    const m = rows[0];
    read.meter = m[1];
    read.from = _kgsDateText(m[2]);
    read.to = _kgsDateText(m[3]);
    const nums = [...m[4].matchAll(/\d[\d,]*/g)].map((x) => parseBillNumber(x[0]));
    const span = calcDays(read.from, read.to, false); // the one day count (app/utility-data.js), read to read
    if (nums.length >= 3) {
      read.days = nums[0];
      read.prev = nums[1];
      read.present = nums[2];
      if (read.days !== span) read.problems.push('The printed ' + read.days + ' days do not match the service dates (' + span + ' days)');
    } else if (nums.length === 2) {
      read.days = span; // the printed days were not read; the service dates give them
      read.prev = nums[0];
      read.present = nums[1];
    } else read.problems.push('The previous and present read were not read from the meter row');
  }
  // METERED unit (when its header was read), metered use, billing constant, MCF BILLED.
  const unitM = /METERED\s+(CCF|MCF)/i.exec(text);
  if (unitM) read.unit = unitM[1].toUpperCase();
  const useM = /(?:^|[ \t|\[(])(\d[\d,]*)[ \t|]+(\d[.,]\d{4})[ \t|]+(\d{1,3}(?:,\d{3})*[.,]\d{3})(?!\d)/m.exec(text);
  // The metered number can be lost while the constant and the MCF billed are read: the judge then proves it from the reads (MCF meters).
  const constantBilledM = useM ? null : /(?:^|[ \t|\[(])(\d[.,]\d{4})[ \t|]+(\d{1,3}(?:,\d{3})*[.,]\d{3})(?!\d)/m.exec(text);
  if (!useM && constantBilledM) {
    read.constantText = constantBilledM[1].replace(',', '.');
    read.billedText = constantBilledM[2].replace(/,(\d{3})$/, '.$1');
    read.billed = parseBillNumber(read.billedText);
    read.metered = null;
  } else if (!useM) read.problems.push('The metered use, the billing constant and the MCF billed were not read');
  else {
    read.metered = parseBillNumber(useM[1]);
    read.constantText = useM[2].replace(',', '.');
    read.billedText = useM[3].replace(/,(\d{3})$/, '.$1');
    read.billed = parseBillNumber(read.billedText);
  }
  // Rates and amounts that print on the charge lines. Each can be lost by the scan; none is trusted alone.
  const delM = /Delivery\s*Charge[^\d\n]*(\d\.?\d{4})\b[^\d\n]*?\$?\s*([\d,]+\.\d\d)/i.exec(text);
  const delRate = /Delivery\s*Charge[^\d\n]*(\d)\.?(\d{4})\b/i.exec(text);
  if (delRate) read.rateDelivery = parseFloat(delRate[1] + '.' + delRate[2]);
  if (delM) read.deliveryPrinted = _kgsMoney(delM[2]);
  const wnaRate = /Normali\w*[^\d\n]*?(?<![\d.])\.?(\d{4})(?!\d)/i.exec(text);
  if (wnaRate) read.rateWeather = parseFloat('0.' + wnaRate[1]);
  const wnaM = /Normali\w*[^\d\n]*?\.?\d{4}\s+(-?)\$?\s*([\d,]+\.\d\d)\s*(CR)?/i.exec(text);
  if (wnaM) read.weatherPrinted = _kgsMoney(wnaM[2]) * (wnaM[1] || wnaM[3] ? -1 : 1);
  const adRate = /Jurisdiction:?\s*\d{4}[^\n]*?(?<![\d.])\.?(\d{4})(?!\d)/i.exec(text);
  if (adRate) read.rateAdValorem = parseFloat('0.' + adRate[1]);
  // Current Charges prints twice (block and stub). All amounts that can be it: those on its line, and any dollar amount of the block.
  const curLine = /Current\s*Charges[^\n]*/i.exec(text);
  read.currentLine = curLine ? [...new Set([...curLine[0].matchAll(/(\d[\d,]*\.\d\d)/g)].map((x) => _kgsMoney(x[1])))] : [];
  read.currentAny = [...new Set([...text.matchAll(/\$\s?(\d[\d,]*\.\d\d)/g)].map((x) => _kgsMoney(x[1])))];
  return read;
}
const _kgsModeOf = (values) => {
  const counts = {};
  values.forEach((v) => v != null && (counts[v] = (counts[v] || 0) + 1));
  const top = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
  return top !== undefined && counts[top] >= 2 ? top : null; // the value that two or more blocks print, as text
};
const _kgsModeNumber = (values) => {
  const top = _kgsModeOf(values);
  return top === null ? null : parseFloat(top);
};
const _kgsCents = (n) => Math.round(n * 100);
// The verdict for the blocks of one statement. A block is proved when ALL of these hold: the reads give the metered use, the metered use
// and the constant give the MCF billed, the lines that print are billed MCF x the printed rate, and the Current Charges that prints
// equals delivery + ad valorem + weather normalization (each billed MCF x the rate printed on the statement) + the fixed lines that
// the other sites of the statement print in the same amount. Lines the scan lost are then worked out from billed MCF x rate and marked.
function _kgsTransportJudge(reads, statement) {
  const rateD = _kgsModeNumber(reads.map((r) => r.rateDelivery));
  const rateW = _kgsModeNumber(reads.map((r) => r.rateWeather));
  const rateA = _kgsModeNumber(reads.map((r) => r.rateAdValorem));
  // Every site of a statement has the same service period; the dates most sites agree on prove each block's own dates.
  const periodFrom = _kgsModeOf(reads.map((r) => r.from));
  const periodTo = _kgsModeOf(reads.map((r) => r.to));
  const rest = (r, current) =>
    r.billed != null && rateD != null && rateA != null && rateW != null
      ? _kgsCents(current) - _kgsCents(r.billed * rateD) - _kgsCents(r.billed * rateA) - _kgsCents(r.billed * rateW)
      : null;
  // The fixed part (service charge and the other fixed lines) that two or more blocks print in the same amount.
  const fixedCounts = {};
  reads.forEach((r) => {
    if (r.currentLine.length === 1) {
      const f = rest(r, r.currentLine[0]);
      if (f != null) fixedCounts[f] = (fixedCounts[f] || 0) + 1;
    }
  });
  const agreed = (f) => fixedCounts[f] >= 2;
  for (const r of reads) {
    const problems = r.problems;
    if (rateD == null || rateA == null || rateW == null) problems.push('The rates of the statement (delivery, ad valorem, weather normalization) were not read from two or more sites');
    if (r.from && periodFrom !== null && r.from !== periodFrom) problems.push('The service from date ' + r.from + ' differs from ' + periodFrom + ' on the other sites of the statement');
    if (r.to && periodTo !== null && r.to !== periodTo) problems.push('The service to date ' + r.to + ' differs from ' + periodTo + ' on the other sites of the statement');
    if (r.billed != null && r.metered == null && r.prev != null && r.present != null) {
      // The metered number was lost by the scan. On an MCF meter the MCF billed is the read difference x the constant to the last
      // printed decimal; two numbers that the page prints agree exactly, which the scan cannot do by accident.
      const diffRead = r.present - r.prev;
      if (r.unit !== 'CCF' && Math.abs(diffRead * parseFloat(r.constantText) - r.billed) < 0.0006) {
        r.metered = diffRead;
        r.unit = 'MCF';
        r.meteredDerived = true;
      } else problems.push('The metered use was not read and the reads ' + r.prev + ' and ' + r.present + ' do not give the MCF billed ' + r.billedText + ' exactly');
    }
    if (r.billed != null && r.metered != null) {
      const constant = parseFloat(r.constantText);
      const ccfOk = Math.abs((r.metered * constant) / 10 - r.billed) <= 1;
      const mcfOk = Math.abs(r.metered * constant - r.billed) <= 1;
      if (r.unit && !(r.unit === 'CCF' ? ccfOk : mcfOk)) problems.push('The metered use ' + r.metered + ' ' + r.unit + ' x the constant ' + r.constantText + ' does not give the MCF billed ' + r.billedText);
      else if (!r.unit) {
        if (ccfOk && !mcfOk) r.unit = 'CCF';
        else if (mcfOk && !ccfOk) r.unit = 'MCF';
        else if (!(r.metered === 0 && r.billed === 0)) problems.push('The unit of the metered use (CCF or MCF) was not read and the numbers do not show it');
      }
      if (r.prev != null && r.present != null) {
        const diff = r.present - r.prev;
        const digits = String(r.prev).length;
        if (diff !== r.metered) {
          if (diff < 0 && r.metered === diff + Math.pow(10, digits) && r.prev >= 0.9 * Math.pow(10, digits)) r.rollover = true; // the dial passed its last digit: the previous read is in the top tenth of the dial, a lost leading digit of the present read is not a rollover
          else problems.push('The reads ' + r.prev + ' and ' + r.present + ' give ' + diff + ' but the page prints the metered use ' + r.metered);
        }
      }
    }
    if (r.billed != null && rateD != null) {
      if (r.deliveryPrinted != null && Math.abs(r.billed * rateD - r.deliveryPrinted) > 0.0051) problems.push('The Delivery Charge ' + _kgsFmtMoney(r.deliveryPrinted) + ' is not the MCF billed ' + r.billedText + ' x the rate ' + rateD);
      if (r.weatherPrinted != null && rateW != null && Math.abs(r.billed * rateW - Math.abs(r.weatherPrinted)) > 0.0051) problems.push('The Weather Normalization ' + _kgsFmtMoney(r.weatherPrinted) + ' is not the MCF billed ' + r.billedText + ' x the rate ' + rateW);
    }
    // Current Charges: the printed value must be the one that fits delivery + ad valorem + weather + an agreed fixed part.
    if (!problems.length) {
      const fits = (list) => [...new Set(list)].filter((c) => agreed(rest(r, c)));
      let candidates = fits(r.currentLine);
      if (r.currentLine.length === 1 && candidates.length === 1) r.current = r.currentLine[0];
      else {
        if (!candidates.length) candidates = fits(r.currentAny.concat(r.currentLine));
        if (candidates.length === 1) r.current = candidates[0];
        else problems.push(candidates.length ? 'Current Charges has more than one amount that fits the lines' : 'No printed amount of the block equals the delivery, ad valorem, weather normalization and the fixed lines of the other sites');
      }
    }
  }
  reads.forEach((r) => Object.assign(r, { rateD, rateW, rateA }));
}
// All bills of a transport file: per statement one cover row (never saved) and one row per site block.
function _kgsTransportExtract(t) {
  const pages = t.split(/(?=%%PAGE_\d+%%)/).filter((p) => /%%PAGE_\d+%%/.test(p)).map((p) => ({ n: parseInt(/%%PAGE_(\d+)%%/.exec(p)[1], 10), text: p }));
  const statements = [];
  for (const page of pages) {
    const cover = _kgsTransportCover(page.text);
    if (cover) statements.push({ ...cover, pages: [page], coverPage: page.n });
    else if (statements.length) statements[statements.length - 1].pages.push(page);
    else statements.push({ date: null, account: null, total: null, lines: [], pages: [page], coverPage: null });
  }
  const result = [];
  for (const st of statements) {
    const reads = [];
    const unreadPages = [];
    for (const page of st.pages) {
      if (page.n === st.coverPage) continue;
      if (!st.date) st.date = (/Bill\s*Detail\s+(\d\d-\d\d-\d\d)/i.exec(page.text) || [])[1] || null;
      if (!st.account) st.account = ((/Account\s+([0-9 ]{10,30})/i.exec(page.text) || [])[1] || '').replace(/\s+/g, ' ').trim() || null;
      const blocks = _kgsTransportPageBlocks(page.text);
      if (!blocks.length && !/DAILY\s+ACCOUNT\s+SUMMARY|MONTHLY\s+USAGE\s+HISTORY/i.test(page.text)) unreadPages.push({ n: page.n, reason: 'No site block was read from this page of the statement' }); // the daily summary and the EFM meter history are information pages of the statement
      // Every site block prints a "Rate Jurisdiction" line. More of them than blocks read means a block lost its rate line.
      const lostBlocks = (page.text.match(/Rate\s*Jurisdiction/gi) || []).length - blocks.length;
      if (blocks.length && lostBlocks > 0) unreadPages.push({ n: page.n, reason: lostBlocks + ' site block' + (lostBlocks === 1 ? '' : 's') + ' of this page could not be read (the rate line of the block is lost)' });
      for (const block of blocks) {
        const read = _kgsTransportReadBlock(block);
        read.page = page.n;
        reads.push(read);
      }
    }
    _kgsTransportJudge(reads, st);
    const blockBills = reads.map((r) => {
      const bill = {
        UtilityCompany: 'Kansas Gas Service',
        Commodity: 'Gas',
        commodity: 'gas',
        _utilityName: 'Kansas Gas Service',
        AccountNumber: st.account,
        StatementDate: st.date,
        ServiceAddress: r.name || null,
        RateSchedule: 'Small Transport',
        _transportSite: true, // one site block of a many-site account (the address vote of the file skips it)
        MeterNumber: r.meter || null,
        BillingPeriodStart: r.from || null,
        BillingPeriodEnd: r.to || null,
        NumberOfDays: r.days != null ? String(r.days) : null,
        _pageStart: r.page,
        _pageEnd: r.page,
      };
      if (r.prev != null && r.present != null) {
        bill.MeterReadPrevious = String(r.prev);
        bill.MeterReadCurrent = String(r.present);
        bill.StartRead = String(r.prev);
        bill.EndRead = String(r.present);
        bill.ReadDifference = String(r.metered != null && r.rollover ? r.metered : r.present - r.prev);
      }
      if (r.rollover) bill._meterRollover = true;
      if (r.unit === 'MCF') bill._readsInMcf = true; // the reads are printed in MCF: one read unit is 10 therms
      if (r.billed != null) {
        bill.MeterMultiplier = r.constantText;
        bill.McfBilled = r.billedText;
        bill.NaturalGasTherms = _kgsThermsOf(r.billedText);
        bill.MeteredUnit = r.unit || null;
        bill.MeteredUse = String(r.metered);
        bill.NaturalGasCCF = r.unit === 'CCF' ? String(r.metered) : null;
      }
      if (r.current != null) {
        // The values are the printed ones where the scan kept them; a line the scan lost is worked out as billed MCF x the printed rate.
        // The Current Charges equals their sum plus the fixed part, so each is proved; the worked-out lines say so in their review note.
        const delivery = r.billed > 0 ? _kgsCents(r.billed * r.rateD) / 100 : 0;
        const adValorem = r.billed > 0 ? _kgsCents(r.billed * r.rateA) / 100 : 0;
        const weather = r.billed > 0 ? _kgsCents(r.billed * r.rateW) / 100 : 0;
        const fixedPart = (_kgsCents(r.current) - _kgsCents(delivery) - _kgsCents(adValorem) - _kgsCents(weather)) / 100;
        bill.TotalCurrentCharges = r.current.toFixed(2);
        const worked = (field, value, what) => {
          bill[field] = value.toFixed(2);
          return { original: null, corrected: value.toFixed(2), reason: what + ' Confirmed: the lines add up to the printed Current Charges ' + _kgsFmtMoney(r.current) + '.' };
        };
        if (r.billed > 0) {
          const d = worked('DeliveryCharge', delivery, 'MCF billed ' + r.billedText + ' x the printed rate ' + r.rateD + '.');
          const w = worked('WeatherNormalization', weather, 'MCF billed ' + r.billedText + ' x the printed rate ' + r.rateW + '.');
          if (r.deliveryPrinted == null) bill._auto_corrected_DeliveryCharge = d;
          if (r.weatherPrinted == null) bill._auto_corrected_WeatherNormalization = w;
        }
        const o = worked('MiscellaneousCharge', adValorem + fixedPart, 'Ad valorem surcharge (MCF billed x ' + r.rateA + '), service charge and the other fixed lines of the page; not read line by line.');
        bill._auto_corrected_MiscellaneousCharge = o;
      }
      if (r.problems.length) {
        bill._gateTripped = true;
        bill._gateReasons = r.problems.slice();
        bill._manualReview = true;
        bill._manualReviewLabel = 'Transport statement site not proved - held for manual confirmation';
      }
      return bill;
    });
    // The cover: a summary, never saved. It tells the user when the sites do not add to its total (for example an equipment charge).
    const coverBill = {
      UtilityCompany: 'Kansas Gas Service',
      Commodity: 'Gas',
      commodity: 'gas',
      _utilityName: 'Kansas Gas Service',
      AccountNumber: st.account,
      StatementDate: st.date,
      TotalCurrentCharges: st.total != null ? st.total.toFixed(2) : null,
      TotalAmountDue: st.total != null ? st.total.toFixed(2) : null,
      _manualReview: true,
      _manualReviewLabel: 'Summary page, not a bill',
      _gateTripped: true,
      _gateReasons: ['Summary page, not a bill'],
      _notABill: true,
      _transportSite: true,
    };
    if (st.coverPage != null) {
      coverBill._pageStart = st.coverPage;
      coverBill._pageEnd = st.coverPage;
      const allCurrent = reads.length > 0 && reads.every((r) => r.current != null);
      const blockSum = reads.reduce((sum, r) => sum + (r.current || 0), 0);
      // A charge line of the cover that is not a transport line (for example an equipment charge) is in no site block.
      const extraLines = st.lines.filter((l) => !/Transport/i.test(l.label));
      extraLines.forEach((l) => coverBill._gateReasons.push('The cover prints ' + l.label + ' ' + _kgsFmtMoney(l.amount) + '. This charge is in no site block and is not saved as a bill.'));
      if (st.total != null && allCurrent && Math.abs(blockSum - st.total) > 0.005) {
        const unplaced = Math.round((st.total - blockSum) * 100) / 100;
        coverBill._gateReasons.push(
          'The sites of the statement add up to ' + _kgsFmtMoney(blockSum) + '. The statement prints Total Current Charges ' + _kgsFmtMoney(st.total) + '. ' + _kgsFmtMoney(unplaced) + ' is in no site block' + (extraLines.length && Math.abs(unplaced - extraLines.reduce((sum, l) => sum + l.amount, 0)) < 0.005 ? ' (the cover line above)' : '') + '.',
        );
      } else if (st.total != null && !allCurrent) coverBill._gateReasons.push('Not every site of the statement is proved, so the sites are not checked against the total ' + _kgsFmtMoney(st.total) + '.');
      const coverMcf = st.lines.filter((l) => /Transport/i.test(l.label) && l.mcf != null).reduce((sum, l) => sum + l.mcf, 0);
      const billedSum = reads.reduce((sum, r) => sum + (r.billed || 0), 0);
      if (coverMcf && reads.every((r) => r.billed != null) && Math.abs(coverMcf - billedSum) > 1 + reads.length * 0.5)
        coverBill._gateReasons.push('The sites print ' + billedSum + ' MCF billed in total. The statement prints ' + coverMcf + ' MCF.');
      result.push(coverBill);
    }
    unreadPages.forEach((u) => result.push({ UtilityCompany: 'Kansas Gas Service', Commodity: 'Gas', _utilityName: 'Kansas Gas Service', AccountNumber: st.account, StatementDate: st.date, _transportSite: true, _pageStart: u.n, _pageEnd: u.n, _gateTripped: true, _gateReasons: [u.reason], _manualReview: true, _manualReviewLabel: 'Page not read - held for manual confirmation' }));
    result.push(...blockBills);
  }
  return result;
}
// ── end Kansas Gas Service transport statement ──────────────────────────────────────────────────────────────────────
function _kgsApplyIdentities(bills) {
  for (const b of bills) {
    if (!b || b._skipRecord || b.UtilityCompany !== 'Kansas Gas Service') continue;
    _kgsAutofixFranchise(b);
    _kgsAutofixMcf(b);
    _kgsAutofixTotalDue(b);
  }
  return bills;
}
// Second city rule: one Water or Sewer row printed its reads and usage, but its charge column was lost. Sources: the
// page lines add up to Amount Due Now; the franchise fee of that service is 6% of the line (Water: plus the Meter
// Debt line) within a cent. Returns the autofix result, or null when the page cannot be checked.
function _baldwinAutofixCharge(mc, p) {
  const isWater = mc.commodity === 'Water';
  const ff = isWater ? p.waFranchiseFee : p.swFranchiseFee;
  const debt = isWater ? p.waDebtPmt || 0 : 0;
  const total = p.totalAmountDue != null ? parseBillNumber(p.totalAmountDue) : null;
  if (total == null) return null;
  const want = _evgRound(total - p.othersSum, 2);
  return _lbg_autofix({
    field: mc.commodity + ' charge',
    sources: [
      { label: 'amount due', values: [want], eps: 0.005, says: 'Amount Due Now ' + total.toFixed(2) + ' minus the other lines ' + p.othersSum.toFixed(2) + ' = ' + want.toFixed(2) },
      ff != null && { label: 'franchise fee', test: (v) => Math.abs(_evgRound((v + debt) * 0.06, 2) - ff) < 0.005, says: 'the franchise fee ' + ff.toFixed(2) + ' is 6% of the line' },
    ],
    format: _lbg_fieldFormat('baldwin', isWater ? 'WaterCharge' : 'SewerCharge'),
  });
}
// Baldwin franchise fee of Water or Sewer: 6% of the service line (Water: plus the Meter Debt lines), to the cent
// (7 of 7 real lines). When the printed fee breaks it, the fee fills only when the one-digit repair of the scanned fee
// is the 6% figure (a lost "1" read as "2": 30.21 read 30.22). Returns the autofix result, or null when it holds.
function _baldwinAutofixFranchise(commodity, charge, debt, ff) {
  if (ff == null || charge == null || charge <= 0) return null;
  const want = _evgRound((charge + (debt || 0)) * 0.06, 2);
  if (Math.abs(ff - want) < 0.005) return null;
  return _lbg_autofix({
    field: commodity + ' franchise fee',
    sources: [
      { label: '6% of the lines', values: [want], eps: 0.005, says: '6% of the ' + commodity + ' lines ' + _evgRound(charge + (debt || 0), 2).toFixed(2) + ' = ' + want.toFixed(2) },
      { scan: ff.toFixed(2), eps: 0.005 },
    ],
    format: _lbg_fieldFormat('baldwin', commodity === 'Water' ? 'WaterFranchiseFee' : 'SewerFranchiseFee'),
    scanRead: ff.toFixed(2),
  });
}
// Gas supplier site lines. A charge line is (Mmbtu + Fuel) x rate, to the cent; the site Sub-Total is Trigger +
// Index (+ Special Weather) to the cent. For each of the Trigger and Index lines, sources: the printed line, its own
// (Mmbtu + Fuel) x rate, and the printed Sub-Total minus the other lines. Fills a missing or contradicted line only
// when 2 sources agree; the printed line is kept when it agrees with the Sub-Total.
function _wreAutofixLines(r) {
  const sub = r.GasCharge != null ? parseBillNumber(r.GasCharge) : null;
  const swe = r._wreSWECharge != null ? parseBillNumber(r._wreSWECharge) : null;
  const comps = ['Trigger', 'Index'].map((k) => {
    const m = parseBillNumber(r['_wre' + k + 'MMbtu']);
    const f = parseBillNumber(r['_wre' + k + 'FuelMMbtu']);
    const rate = parseBillNumber(r['_wre' + k + 'Rate']);
    const read = parseBillNumber(r['_wre' + k + 'Charge']);
    const qr = m != null && f != null && rate > 0 ? _evgRound((m + f) * rate, 2) : null;
    return { k, m, f, rate, read, qr };
  });
  for (const c of comps) {
    const other = comps.find((o) => o !== c);
    const otherAbsent = other.read == null && other.m == null;
    const sweKnown = swe != null || (r._wreSWEMMbtu == null && r._wreSWECharge == null);
    const resid = sub != null && sweKnown && (other.read != null || otherAbsent) ? _evgRound(sub - (other.read || 0) - (swe || 0), 2) : null;
    const agrees = c.read != null && (c.qr == null || Math.abs(c.read - c.qr) <= 0.005) && (resid == null || Math.abs(c.read - resid) <= 0.005);
    if (agrees || (c.read == null && c.qr == null && resid == null)) continue;
    const fix = _lbg_autofix({
      field: c.k + ' line',
      sources: [
        c.read != null && { label: 'printed', values: [c.read], eps: 0.005, says: 'the printed ' + c.k + ' amount ' + c.read.toFixed(2) },
        c.qr != null && { label: 'quantity x rate', values: [c.qr], eps: 0.005, says: '(' + c.m + ' + ' + c.f + ') x $' + c.rate + ' = ' + c.qr.toFixed(2) },
        resid != null && { label: 'sub-total', values: [resid], eps: 0.005, says: 'the Sub-Total ' + sub.toFixed(2) + ' minus the other lines = ' + resid.toFixed(2) },
      ],
      format: _lbg_fieldFormat('wre', '_wre' + c.k + 'Charge'),
    });
    if (fix.value == null || (c.read != null && Math.abs(fix.value - c.read) <= 0.005)) continue;
    r['_wre' + c.k + 'Charge'] = fix.value.toFixed(2);
    r['_auto_corrected__wre' + c.k + 'Charge'] = { original: c.read, corrected: r['_wre' + c.k + 'Charge'], reason: fix.reason };
  }
}
const _LBG_GAS_RATES = [{ effectiveDate: '2000-01-01', rate: 0.798062, baseCharge: 23.33 }];
function _lbg_gasRate(billDate) {
  let rate = _LBG_GAS_RATES[0];
  if (billDate) {
    const p = String(billDate).split('/');
    const iso =
      p.length === 3
        ? (p[2].length === 2 ? '20' + p[2] : p[2]) + '-' + p[0].padStart(2, '0') + '-' + p[1].padStart(2, '0')
        : '';
    for (const r of _LBG_GAS_RATES) {
      if (iso >= r.effectiveDate) rate = r;
    }
  }
  return rate;
}
// Resolves the printed Client A GAS line into GasCharge. A printed value
// ALWAYS wins over a computed one (Matt rule): GasCharge = printed GAS line -
// customer charge, never usage x rate. Usage x rate is only a CHECK
// (|printed variable - usage x rate| < $1). When the check fails, the printed
// Current Bill is tried (_lbg_reconcileGasFromCurrentBill, itself rate
// validated and made only of printed numbers). If that cannot prove a
// different printed GAS value, the result is { held: true, reason } and the
// caller holds the bill for review. The computed number is never substituted.
// Returns { skip: true } for a sub-base charge with no usage (nothing to
// report), else { usage, printedGasLine, gasVariable, gasTotal, confident,
// reconciledReason } (confident=false and reconciledReason set when the
// Current Bill supplied the printed value).
function _lbg_resolveGasLine(
  printedGasLine,
  usage,
  billDate,
  currentBillTotal,
  otherCommoditySum,
  signedFuelAdj,
  usageLeadGarble,
) {
  const r = _lbg_gasRate(billDate);
  const variable = Math.round(Math.max(0, printedGasLine - r.baseCharge) * 100) / 100;
  if ((!usage || usage === 0) && variable > 0 && r.rate > 0) {
    // a usage that is not printed is never made up from the charge: the bill is held with the derived value shown
    return {
      held: true,
      usage: null,
      reason:
        'Check (usage): usage not read from the bill; derived value ' + Math.round(variable / r.rate) + ' from charges - confirm against the bill',
    };
  }
  if (!(usage > 0)) {
    if (printedGasLine < r.baseCharge) return { skip: true };
    return {
      usage,
      printedGasLine,
      gasVariable: variable,
      gasTotal: printedGasLine,
      confident: true,
      reconciledReason: null,
    };
  }
  const expected = Math.round(usage * r.rate * 100) / 100;
  if (Math.abs(variable - expected) < _LBG_GAS_RATE_CHECK_TOL) {
    return {
      usage,
      printedGasLine,
      gasVariable: variable,
      gasTotal: printedGasLine,
      confident: true,
      reconciledReason: null,
      // 2026-12-31: the printed usage x the gas rate of the period equals the printed GAS line (the page proves the usage).
      rateProved: true,
    };
  }
  const recon = _lbg_reconcileGasFromCurrentBill(currentBillTotal, otherCommoditySum, usage, signedFuelAdj, billDate);
  if (recon.corrected) {
    return {
      usage,
      printedGasLine: recon.total,
      gasVariable: recon.variable,
      gasTotal: recon.total,
      confident: false,
      reconciledReason: recon.reason,
    };
  }
  // The page proves the printed GAS line to the cent (Current Bill - other lines - Fuel Adjustment
  // = printed GAS) although the therms failed the rate check: the therms were misread, not the
  // charge. The charge is kept; the therms are NOT replaced by charge / rate - they stay null and
  // the caller flags them (a value that is not printed stays null).
  if (currentBillTotal != null && signedFuelAdj != null && variable > 0) {
    const fromPage = Math.round((currentBillTotal - otherCommoditySum - signedFuelAdj) * 100) / 100;
    if (Math.abs(fromPage - printedGasLine) < 0.005) {
      return {
        usage: null,
        printedGasLine,
        gasVariable: variable,
        gasTotal: printedGasLine,
        confident: true,
        reconciledReason: null,
        usageUnproven: {
          original: usage,
          reason:
            'Gas therms read as ' +
            usage +
            ', which does not match the printed Gas charge ($' +
            printedGasLine.toFixed(2) +
            ' = $' +
            (expected + r.baseCharge).toFixed(2) +
            ' expected). The charge is proven by the page total (Current Bill $' +
            currentBillTotal.toFixed(2) +
            ' - other lines $' +
            otherCommoditySum.toFixed(2) +
            ' - Fuel Adjustment $' +
            signedFuelAdj.toFixed(2) +
            '); the therms are not - read them from the bill.',
        },
      };
    }
  }
  return {
    held: true,
    usage,
    reason:
      'Gas charge on the bill ($' +
      printedGasLine.toFixed(2) +
      ') does not match usage x rate ($' +
      (expected + r.baseCharge).toFixed(2) +
      ') - verify. ' +
      recon.reason +
      (usageLeadGarble
        ? ' The therms figure (' +
          usage +
          ') sits right against a stray mark on the scan, so its first digit may be missing - check the printed therms.'
        : ''),
  };
}

// Bill held for manual review because the Gas charge cannot be verified.
function _lbg_heldGasBill(base, reason, originalCharge) {
  return {
    ...base,
    GasCharge: null,
    TotalCurrentCharges: null,
    TotalAmountDue: null,
    _gateTripped: true,
    _gateReasons: [reason],
    _manualReview: true,
    _manualReviewLabel: 'Gas charge could not be verified — held for manual confirmation',
    _correction_pending_GasCharge: { original: originalCharge, reason },
  };
}

// Reconciles a garbled or missing Client A Gas charge against the page's
// Current Bill total (this period's Water + Gas + Sewer + Stormwater sum)
// minus the OTHER three commodities, which _extractNew already parsed
// independently (backlog 5884be3d, 37f76621). Only ever called when the raw
// Gas charge already failed a plausibility check — never overrides a clean
// value. Returns { total, variable, corrected: true, reason } when the
// derived value independently rate-validates (within $1 of usage × rate —
// the same tolerance _lbg_resolveGasLine uses), or
// { corrected: false, reason } when it does not uniquely determine a value.
// Callers MUST NOT apply an unvalidated derived value — hold for manual
// confirmation instead. Never guesses.
function _lbg_reconcileGasFromCurrentBill(currentBillTotal, otherCommoditySum, gasUsage, fuelAdj, billDate) {
  if (currentBillTotal == null) {
    return { corrected: false, reason: 'No Current Bill total was printed/legible on this page to reconcile against.' };
  }
  if (!(gasUsage > 0)) {
    return { corrected: false, reason: 'Gas usage is unknown — cannot rate-validate a derived charge.' };
  }
  const r = _lbg_gasRate(billDate);
  const derivedTotalWithFA = Math.round((currentBillTotal - otherCommoditySum) * 100) / 100;
  const derivedTotal = Math.round((derivedTotalWithFA - (fuelAdj || 0)) * 100) / 100;
  const derivedVariable = Math.round((derivedTotal - r.baseCharge) * 100) / 100;
  const expected = Math.round(gasUsage * r.rate * 100) / 100;
  if (derivedTotal > 0 && Math.abs(derivedVariable - expected) < 1.0) {
    return {
      total: derivedTotal,
      variable: derivedVariable,
      corrected: true,
      reason:
        'Derived from Current Bill ($' +
        currentBillTotal.toFixed(2) +
        ') - other commodities ($' +
        otherCommoditySum.toFixed(2) +
        ') — matches ' +
        gasUsage +
        ' therms × $' +
        r.rate +
        '/therm.',
    };
  }
  return {
    corrected: false,
    reason:
      'Current Bill ($' +
      currentBillTotal.toFixed(2) +
      ') minus other commodities ($' +
      otherCommoditySum.toFixed(2) +
      ') = $' +
      derivedTotal.toFixed(2) +
      ', which does not match ' +
      gasUsage +
      ' therms × $' +
      r.rate +
      '/therm (expected $' +
      expected.toFixed(2) +
      ') — not uniquely determined.',
  };
}

// Resolves a null FuelAdjustment when its own printed label OCR'd to noise
// (e.g. real bill text "kus apustvnt...") that _faRe's regex tolerance can
// never safely match without risking a false hit on unrelated text (backlog
// 37d5fb0e-fueladj, 2026-09-13). Derives the value as the reconciling
// residual ONLY when every other commodity charge on the page independently
// extracted with confidence AND the printed Current Bill total is known —
// otherwise refuses, so the caller holds the bill for manual review instead
// of guessing. Mirrors _lbg_reconcileGasFromCurrentBill's "never guess"
// contract; the two differ only in which single field is being solved for.
function _lbg_resolveFuelAdj(
  preAdjustmentGasTotal,
  otherCommoditySum,
  currentBillTotal,
  otherCommoditiesConfident,
  gasTotalConfident,
) {
  if (!otherCommoditiesConfident) {
    return {
      resolved: false,
      reason:
        'One or more other commodity charges on this page could not be read, so the residual would not isolate Fuel Adjustment alone.',
    };
  }
  // FIX (2026-09-13, backlog 37d5fb0e-fueladj, review follow-up): when the
  // Gas charge itself was ALSO unreadable and had to be reconciled via
  // _lbg_reconcileGasFromCurrentBill, that reconciliation already solved
  // `preAdjustmentGasTotal = currentBillTotal - otherCommoditySum` treating
  // FuelAdjustment as 0 (it has no other anchor). Feeding that same value
  // back in here makes the residual `currentBillTotal - otherCommoditySum -
  // preAdjustmentGasTotal` collapse to 0 ALWAYS — a circular derivation that
  // fabricates a confident-looking $0 Fuel Adjustment instead of holding.
  // Never derive when the Gas total wasn't independently, directly parsed.
  if (!gasTotalConfident) {
    return {
      resolved: false,
      reason:
        'Gas charge itself was also reconciled/derived (not directly read), so a Fuel Adjustment residual would be circular — it would always compute to $0 rather than the true value.',
    };
  }
  if (currentBillTotal == null) {
    return { resolved: false, reason: 'No Current Bill total was printed/legible on this page to reconcile against.' };
  }
  const derived = Math.round((currentBillTotal - otherCommoditySum - preAdjustmentGasTotal) * 100) / 100;
  // Plausibility ceiling: a fuel adjustment should never exceed the Gas
  // charge it's adjusting. Guards against a subtly-wrong "confident" charge
  // elsewhere on the page still producing an in-range-looking but bogus
  // residual (the reconciliation math alone can't tell the difference).
  if (Math.abs(derived) > Math.abs(preAdjustmentGasTotal)) {
    return {
      resolved: false,
      reason:
        'Derived Fuel Adjustment ($' +
        derived.toFixed(2) +
        ') exceeds the Gas charge itself ($' +
        preAdjustmentGasTotal.toFixed(2) +
        ') — not plausible, not applied.',
    };
  }
  return {
    resolved: true,
    value: derived,
    reason:
      'Derived from Current Bill ($' +
      currentBillTotal.toFixed(2) +
      ') − other commodities ($' +
      otherCommoditySum.toFixed(2) +
      ') − Gas charge ($' +
      preAdjustmentGasTotal.toFixed(2) +
      ') = $' +
      derived.toFixed(2) +
      '.',
  };
}

// Builds the split "Gas" bill for a Client A new-format page, or null when
// there's genuinely no Gas commodity on the page. Centralizes the garbled-
// charge (rate exceeds $2.00/therm ceiling) and missing-charge (label
// matched, no charge token parsed) recovery paths so both go through the
// same reconcile-or-hold logic (backlog 5884be3d, 37f76621) — never a
// silent guess, never a silent drop.
// `fuelAdjMeta` ({ lineSeen, otherCommoditiesConfident, unresolvedCommodities })
// drives the FuelAdjustment derive-or-hold guard (backlog 37d5fb0e-fueladj) —
// see _lbg_resolveFuelAdj above. Optional; a bill built without it behaves
// exactly as before (null FuelAdjustment still contributes 0, unchanged).
function _lbg_buildGasBill(
  shared,
  gas,
  gasLineSeen,
  otherCommoditySum,
  currentBillTotal,
  signedFuelAdj,
  billDate,
  fuelAdjMeta,
  textLayerUsage,
) {
  fuelAdjMeta = fuelAdjMeta || { lineSeen: false, otherCommoditiesConfident: true, unresolvedCommodities: [] };
  const r = _lbg_gasRate(billDate);
  const base = {
    ...shared,
    Commodity: 'Gas',
    StartRead: gas.prevRead || null,
    EndRead: gas.currRead || null,
    NaturalGasTherms: billValueOrNull(gas.usage),
    CustomerCharge: r.baseCharge,
    FuelAdjustment: signedFuelAdj,
  };
  const heldBill = (reason, originalCharge) => _lbg_heldGasBill(base, reason, originalCharge);
  // FIX (2026-09-13, backlog 37d5fb0e-fueladj): a held bill built when
  // FuelAdjustment (not GasCharge) is the unresolved field — preserves the
  // already-confident GasCharge instead of nulling it out, and labels the
  // actual unreadable field(s) by name.
  const heldBillFuelAdj = (reason, unresolvedNames, gasChargeValue) => ({
    ...base,
    GasCharge: gasChargeValue,
    TotalCurrentCharges: null,
    TotalAmountDue: null,
    _gateTripped: true,
    _gateReasons: [reason],
    _manualReview: true,
    _manualReviewLabel: unresolvedNames.join(' and ') + ' unreadable — verify',
    _correction_pending_FuelAdjustment: { original: null, reason },
  });
  // A null FuelAdjustment that reached this function is NEVER treated as $0
  // once its printed line is known to exist (fuelAdjMeta.lineSeen) — that
  // silently shipped the pre-adjustment total as final on a real bill (HS,
  // acct NN-NNNNNN-00, 7/15/2026: shipped $540.33 instead of the true
  // $507.96, printed Fuel Adjustment -$32.37). Resolve once, up front, using
  // the pre-adjustment Gas total each branch below already computes for
  // itself as `preAdjGasTotal`.
  const resolveFuelAdjOrHold = (preAdjGasTotal, gasChargeValue, gasTotalConfident) => {
    if (signedFuelAdj != null || !fuelAdjMeta.lineSeen) {
      return { value: signedFuelAdj, held: null };
    }
    // The position engine re-read the FUEL ADJUSTMENT cell and could not prove it: held with its
    // reason, never derived from the page total.
    if (fuelAdjMeta.heldReason) {
      return { value: null, held: heldBillFuelAdj('Fuel Adjustment unreadable — verify. ' + fuelAdjMeta.heldReason, ['Fuel Adjustment'], gasChargeValue) };
    }
    // No Fuel Adjustment label anywhere on the page and the page lines already add up to the printed
    // Current Bill without one: nothing is printed and nothing is missing, so the value stays null
    // (Matt, 2026-10-15: never fill a value that is not printed). A non-zero residual (the label
    // lost to noise, a real line with a gap the page sum proves to the cent) still goes below.
    if (!fuelAdjMeta.faLabelSeen) {
      const noLine = _lbg_resolveFuelAdj(
        preAdjGasTotal,
        otherCommoditySum,
        currentBillTotal,
        fuelAdjMeta.otherCommoditiesConfident,
        gasTotalConfident,
      );
      if (noLine.resolved && noLine.value === 0) return { value: null, held: null };
      // The residual cannot be a Fuel Adjustment (a credit larger than the Gas line, or another line
      // is unread) and no label is printed: nothing is derived. The gap is a misread Water, Sewer,
      // Stormwater or Gas amount; the page-total check holds the bill and names the gap.
      if (!noLine.resolved && currentBillTotal != null && gasTotalConfident && fuelAdjMeta.otherCommoditiesConfident) return { value: null, held: null };
    }
    const faResolve = _lbg_resolveFuelAdj(
      preAdjGasTotal,
      otherCommoditySum,
      currentBillTotal,
      fuelAdjMeta.otherCommoditiesConfident,
      gasTotalConfident,
    );
    if (faResolve.resolved) {
      return { value: faResolve.value, held: null, derivedReason: faResolve.reason };
    }
    const unresolvedNames = ['Fuel Adjustment'].concat(fuelAdjMeta.unresolvedCommodities || []);
    return {
      value: null,
      held: heldBillFuelAdj(
        unresolvedNames.join(' and ') + ' unreadable — verify. ' + faResolve.reason,
        unresolvedNames,
        gasChargeValue,
      ),
    };
  };

  // A $0 charge beside real usage is a misread cell, not "no gas": it takes the same
  // reconcile-or-hold path as a missing charge (backlog 584491c2).
  if (gas.charge == null || (gas.charge === 0 && gas.usage > 0)) {
    if (!gasLineSeen) return null; // no Gas section on this page — nothing to report
    // The position engine re-read the GAS cell and could not prove it: held with its reason, never
    // reconciled from the Current Bill.
    if (gas.held) return heldBill('Gas charge could not be read. ' + gas.held, null);
    // Gas label matched but OCR dropped/reordered the charge token so none
    // could be parsed after it. Never silently drop the commodity.
    const recon = _lbg_reconcileGasFromCurrentBill(
      currentBillTotal,
      otherCommoditySum,
      gas.usage,
      signedFuelAdj,
      billDate,
    );
    if (!recon.corrected) {
      return heldBill('Gas charge could not be parsed. ' + recon.reason, null);
    }
    // gasTotalConfident=false: this branch only runs when GasCharge itself
    // was unreadable and had to be reconciled from the Current Bill total
    // (which treats FuelAdjustment as 0, having no other anchor) — deriving
    // FuelAdjustment from that same reconciled total would be circular
    // (always computes to $0). Never derive here; hold instead if unresolved.
    const _fa1 = resolveFuelAdjOrHold(recon.total, recon.variable, false);
    if (_fa1.held) return _fa1.held;
    const resolvedFuelAdj1 = _fa1.value;
    const gasTotal = recon.total + (resolvedFuelAdj1 || 0);
    const result1 = {
      ...base,
      FuelAdjustment: resolvedFuelAdj1,
      GasCharge: recon.variable,
      PrintedGasLine: recon.total,
      TotalCurrentCharges: gasTotal.toFixed(2),
      TotalAmountDue: gasTotal.toFixed(2),
      _auto_corrected_GasCharge: { original: null, corrected: recon.variable, reason: recon.reason },
    };
    if (_fa1.derivedReason) {
      result1._auto_derived_FuelAdjustment = {
        original: null,
        corrected: resolvedFuelAdj1,
        reason: _fa1.derivedReason,
      };
    }
    return result1;
  }
  if (gas.charge === 0) return null; // no charge printed for this commodity

  // The usage cell as the text layer prints it is read before the usage x rate check: when the position
  // read of the cell is lost or wrong (the position row can drop it) and the text-layer cell fits the
  // printed charge, it is the usage. The position read is kept when it fits.
  let gasUsage = gas.usage;
  let tlUsageNote = null;
  let tlProof = '';
  let tlHold = null;
  if (textLayerUsage && gas.charge > 0) {
    const variableTl = Math.max(0, gas.charge - r.baseCharge);
    const fitsRate = (u) => u > 0 && Math.abs(variableTl - u * r.rate) < _LBG_GAS_RATE_CHECK_TOL;
    if (!fitsRate(gas.usage) && fitsRate(textLayerUsage.value)) {
      gasUsage = textLayerUsage.value;
      const readDiff = Number(String(gas.currRead).replace(/,/g, '')) - Number(String(gas.prevRead).replace(/,/g, ''));
      if (readDiff > 0 && _lbg_factorUnproved(gasUsage, readDiff)) {
        // the printed cell has a damaged digit: only the one usage that the meter factor proves is accepted
        const prov = _lbg_gasFactorCandidate(gasUsage, readDiff, variableTl, r.rate);
        if (prov) {
          gasUsage = prov.value;
          tlProof =
            ' Meter factor proof: ' + readDiff + ' x ' + prov.factor + ' = ' + prov.value + ' (the printed cell reads ' + textLayerUsage.text + ', a digit is damaged).';
        } else {
          tlHold = {
            original: gas.usage,
            textLayerUsage,
            reason:
              'Check (usage): usage not read from the bill; derived value ' + gasUsage + ' from charges - confirm against the bill',
          };
        }
      }
      tlUsageNote = {
        original: gas.usage,
        corrected: gasUsage,
        reason:
          'Gas therms taken from the printed usage cell ' +
          textLayerUsage.text +
          ' = ' +
          textLayerUsage.value +
          '; the printed Gas charge fits (' +
          variableTl.toFixed(2) +
          ' / ' +
          r.rate +
          ' per therm). The position read ' +
          (gas.usage == null ? 'had no usage cell' : 'was ' + gas.usage) +
          '.' +
          tlProof,
      };
    }
  }
  // A decimal usage read straight from the position cell must also fit the meter factor (the bill prints 3
  // decimals and the scan can damage one digit): a near value with a proved factor replaces it, else the bill is held.
  if (!tlUsageNote && !tlHold && gasUsage > 0 && !Number.isInteger(gasUsage)) {
    const readDiff2 = Number(String(gas.currRead).replace(/,/g, '')) - Number(String(gas.prevRead).replace(/,/g, ''));
    if (readDiff2 > 0 && _lbg_factorUnproved(gasUsage, readDiff2)) {
      const prov2 = _lbg_gasFactorCandidate(gasUsage, readDiff2, Math.max(0, gas.charge - r.baseCharge), r.rate);
      if (prov2) {
        tlUsageNote = {
          original: gasUsage,
          corrected: prov2.value,
          reason: 'Gas therms ' + prov2.value + ' = meter read difference ' + readDiff2 + ' x factor ' + prov2.factor + '; the printed cell read ' + gasUsage + ' (a digit is damaged).',
        };
        gasUsage = prov2.value;
      } else {
        tlHold = {
          original: gasUsage,
          reason: 'Check (usage): usage not proved by the meter reads (' + readDiff2 + ' x a 4-digit factor); read ' + gasUsage + ' from the bill - confirm against the bill',
        };
      }
    }
  }
  // Printed GAS line wins; usage x rate is only a check (_lbg_resolveGasLine).
  const gasLine = _lbg_resolveGasLine(
    gas.charge,
    gasUsage,
    billDate,
    currentBillTotal,
    otherCommoditySum,
    signedFuelAdj,
    gas.usageLeadGarble,
  );
  if (gasLine.skip) {
    console.warn(
      '[Louisburg] Skipping suspicious gas bill: charge $' +
        gas.charge.toFixed(2) +
        ' < base $' +
        r.baseCharge +
        ' with 0 usage',
    );
    return null;
  }
  if (gasLine.held) return heldBill(gasLine.reason, gas.charge);
  base.NaturalGasTherms = billValueOrNull(gasLine.usage);
  if (gasLine.rateProved) base._gasUsageRateProved = true;
  if (tlUsageNote && gasLine.usage === gasUsage) base._auto_corrected_NaturalGasTherms = tlUsageNote;
  let gasTotal = gasLine.gasTotal;
  const gasVariable = gasLine.gasVariable;
  // False when the value came from the Current Bill reconciliation, which
  // treats FuelAdjustment as 0 internally - deriving FuelAdjustment from it
  // afterward would be circular (backlog 37d5fb0e-fueladj, review follow-up).
  const gasTotalConfident = gasLine.confident;
  // FIX (2026-09-13, backlog 37d5fb0e-fueladj): this used to be
  // `gasTotal = gasTotal + (signedFuelAdj || 0)` unconditionally — a null
  // signedFuelAdj (garbled label, never regex-matched) silently fell
  // through the `|| 0` and shipped `gasTotal` (the PRE-adjustment total) as
  // final. Real bill: HS, acct NN-NNNNNN-00, 7/15/2026 — printed Gas
  // $540.33, Fuel Adjustment -$32.37, true Gas total $507.96; the old code
  // shipped $540.33. Resolve-or-hold before ever touching gasTotal.
  const _fa2 = resolveFuelAdjOrHold(gasTotal, gasVariable, gasTotalConfident);
  if (_fa2.held) return _fa2.held;
  const resolvedFuelAdj2 = _fa2.value;
  gasTotal = gasTotal + (resolvedFuelAdj2 || 0);
  const gasBill = {
    ...base,
    FuelAdjustment: resolvedFuelAdj2,
    GasCharge: gasVariable,
    PrintedGasLine: gasLine.printedGasLine,
    TotalCurrentCharges: gasTotal.toFixed(2),
    TotalAmountDue: gasTotal.toFixed(2),
  };
  if (gasLine.reconciledReason) {
    gasBill._auto_corrected_GasCharge = {
      original: gas.charge,
      corrected: gasVariable,
      reason: gasLine.reconciledReason,
    };
  }
  if (_fa2.derivedReason) {
    gasBill._auto_derived_FuelAdjustment = { original: null, corrected: resolvedFuelAdj2, reason: _fa2.derivedReason };
  }
  // Charge proven by the page, therms not (see _lbg_resolveGasLine): the dollar fields stand, the
  // therms are null and the bill waits for the printed figure.
  if (tlHold && !gasLine.usageUnproven) {
    delete gasBill._auto_corrected_NaturalGasTherms;
    gasBill.NaturalGasTherms = null;
    gasBill._gateTripped = true;
    gasBill._gateReasons = [tlHold.reason];
    gasBill._manualReview = true;
    gasBill._manualReviewLabel = 'Gas therms not read from the bill - verify';
    gasBill._correction_pending_NaturalGasTherms = tlHold;
  } else if (gasLine.usageUnproven) {
    gasBill._gateTripped = true;
    gasBill._gateReasons = [gasLine.usageUnproven.reason];
    gasBill._manualReview = true;
    gasBill._manualReviewLabel = 'Gas therms could not be read — verify';
    gasBill._correction_pending_NaturalGasTherms = gasLine.usageUnproven;
  }
  return gasBill;
}

function formatRateWarning(rr, label, unitLabel) {
  const rateStr = '$' + rr.implied.toFixed(4) + unitLabel;
  if (rr.severity === 'error') {
    return (
      label +
      ' ' +
      rateStr +
      ' — outside expected range ($' +
      rr.min.toFixed(2) +
      '–$' +
      rr.max.toFixed(2) +
      unitLabel +
      ')'
    );
  }
  const direction = rr.implied < rr.typical ? 'lower' : 'higher';
  return label + ' ' + rateStr + ' — ' + direction + ' than typical ($' + rr.typical.toFixed(4) + unitLabel + ')';
}

function _lbg_tokens(line) {
  if (!line) return [];
  return [...line.matchAll(/-?\.\d+|-?[\d,]+\.\d+|-?[\d,]+-\d{2}|-?[\d,]+/g)]
    .map((m) => m[0])
    .map((s) => (/^-?\d+-\d{2}$/.test(s) ? s.replace('-', '.') : s))
    .map((s) => parseFloat(s.replace(/,/g, '')))
    .filter((n) => !isNaN(n));
}
// Holds one bill for the user (_lbg_flagHeld): every save path stops until the user confirms it. An earlier review label stays shown with the new reason.
function _holdBillForReview(bill, reason) {
  const earlierLabel = bill._manualReviewLabel;
  if (earlierLabel) _lbg_flagHeld([bill], earlierLabel, earlierLabel);
  _lbg_flagHeld([bill], reason, reason);
  if (earlierLabel) bill._manualReviewLabel = earlierLabel + '. ' + reason;
}
// A meter read that rolled over its dial (backlog 2ec9cb32, RC1): the current read is smaller than the previous
// read, both have the same number of digits, and the printed usage is 10^digits - previous + current (within 1).
// Only a printed usage that proves it counts; a read that merely goes backwards is not a rollover. digitsText = the
// printed token of a read (a leading zero counts: "0238655" has 7 digits).
function _lbg_meterRolledOver(current, previous, printedUsage, digitsText) {
  if (![current, previous, printedUsage].every((n) => typeof n === 'number' && isFinite(n)) || current >= previous) return false;
  const digits = String(digitsText || '').replace(/[^\d]/g, '').length || String(Math.trunc(previous)).length;
  const dial = Math.pow(10, Math.max(digits, String(Math.trunc(previous)).length));
  return Math.abs(dial - previous + current - printedUsage) <= 1;
}
// The last number of a line is a meter read or a usage cell, never a charge (RC1): two bare digit runs of 6 or more
// digits and the same length (current and previous read), or a bare run equal to the difference of the two bare
// runs before it (the Used cell). A charge always prints cents (_lbg_pickChargeToken). Returns true for such a line end.
function _lbg_lineEndsInReadCell(rawTokens) {
  const bare = (t) => /^\d{4,}$/.test(t || '');
  const n = rawTokens.length;
  if (n < 2 || !bare(rawTokens[n - 1])) return false;
  const last = rawTokens[n - 1];
  const before = rawTokens[n - 2];
  if (last.length >= 6 && before.length === last.length && bare(before)) return true;
  if (n >= 3 && bare(before) && bare(rawTokens[n - 3]))
    return Math.abs(Math.abs(Number(rawTokens[n - 3]) - Number(before)) - Number(last)) <= 1;
  return false;
}
// Customer-specific account → facility name map is user-populated via
// DB key `en_client-a_facility_map` (JSON object {acct:"NAME"}).
// Nothing ships in source — the file stays free of customer data.
function _lbg_facilityLookup(acct) {
  if (!acct) return null;
  try {
    const m = DB.get('en_louisburg_facility_map', {});
    return m[acct] || m[String(acct).replace(/-/g, '')] || null;
  } catch (e) {
    return null;
  }
}

// Constellation Customer ID normalizer: THE one place that decides what an account id is
// (item 62a38985). The id parse, the unreadable-id fallback and the dedup key all call it.
// OCR reads "RG-233583" as "RG.233583", "RG43506046" or with a one-digit slip ("RG.233887").
// Known ids = read in clean hyphen form 3+ times in the same file, each with the service address
// printed just before it. An unknown id snaps to a known id ONLY when it is exactly one digit away
// AND the bill's service address matches that known id's address. Otherwise the id stays as read
// (digits kept). Returns 'RG<digits>' or null (not an RG id).
const _CONST_CUST_ID_RE = /Customer\s+I\S?\s*[:;]\s*(RG[^\d\s]?\d+)/gi;
// The street line printed before position idx (last address match in the window before it), or null.
// Also gives the bill's ServiceAddress (one address rule for both uses).
const _constAddrBefore = (text, idx, win) => {
  let w = text.slice(Math.max(0, idx - (win || 800)), idx);
  // Stop at the previous site's block: only text after its last "Total Current Site Charges" or
  // "Customer ID:" line can hold this bill's address.
  let cut = 0;
  for (const s of w.matchAll(/^.*(?:Total\s+Current\s+Site\s+Charges|Customer\s+I\S?\s*[:;]).*$/gim))
    cut = s.index + s[0].length;
  w = w.slice(cut);
  // Street line may carry extra comma segments (facility name) before the city: "605 6th St, Mabee Gym, Baldwin City, KS".
  const bald = [...w.matchAll(/^[$ ]*(\d+\s+[A-Za-z0-9 .#]+(?:,[^,\n]+)*?,\s*Baldwin\s*City[^\n]*)/gim)];
  const gen = [
    ...w.matchAll(
      /^[$ ]*(\d+\s+[A-Za-z0-9 .#]+(?:,[^,\n]+)*?,\s*[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?,\s*[A-Z]{2}\s*\d{5}(?:-\d{4})?)/gm,
    ),
  ];
  const m = bald.length > 0 ? bald[bald.length - 1] : gen.length > 0 ? gen[gen.length - 1] : null;
  return m ? m[1].trim() : null;
};
// Address match key: house number + street name word ("718 dearborn"); null if no address.
const _constAddrKey = (addr) => {
  const m = /^(\d+)\s+([A-Za-z0-9]+)/.exec(addr || '');
  return m ? (m[1] + ' ' + m[2]).toLowerCase() : null;
};
// Known ids: Map digits -> Set of address keys seen with clean hyphen reads of that id.
const _constKnownCustIds = (t, minReads) => {
  const n = {};
  const addrs = {};
  for (const m of t.matchAll(_CONST_CUST_ID_RE)) {
    const h = /^RG-(\d+)$/i.exec(m[1]);
    if (!h) continue;
    n[h[1]] = (n[h[1]] || 0) + 1;
    const k = _constAddrKey(_constAddrBefore(t, m.index));
    if (k) (addrs[h[1]] = addrs[h[1]] || new Set()).add(k);
  }
  const known = new Map();
  for (const id of Object.keys(n)) if (n[id] >= (minReads || 3)) known.set(id, addrs[id] || new Set());
  return known;
};
const _constNormCustId = (raw, known, addr) => {
  const m = /^\s*RG[^\d\s]?(\d+)\s*$/i.exec(raw || '');
  if (!m) return null;
  const digits = m[1];
  if (!known || known.has(digits)) return 'RG' + digits;
  const key = _constAddrKey(addr);
  const near = key
    ? [...known.keys()].filter(
        (k) =>
          k.length === digits.length && [...k].filter((c, i) => c !== digits[i]).length === 1 && known.get(k).has(key),
      )
    : [];
  return 'RG' + (near.length === 1 ? near[0] : digits);
};

// ── KGS charge-line helpers (shared by the Gas Utility rule here and the KGS sum check in bill-analysis.js) ──
// A printed charge line is "suspect" when its label printed but OCR gave no number (null) or a bare
// digit string. KGS prints every dollar amount with 2 decimals, so a bare digit string lost its point.
// How many labelled lines have no readable number after them? Counts only short, number-free line
// tails (for example "fad"), so running text that mentions the label is not counted.
function _kgsUnreadableLabelCount(text, labelRe) {
  let n = 0;
  for (const m of text.matchAll(labelRe)) {
    const rest = (text.slice(m.index + m[0].length).split('\n')[0] || '').trim();
    if (rest.length <= 6 && !/\d/.test(rest)) n++;
  }
  return n;
}
// Suspect lines for the single-value charge fields. specs = [{ field, label, raw }], raw = captured text or null.
function _kgsSuspectLines(text, specs) {
  const out = [];
  for (const sp of specs) {
    if (sp.raw === null) {
      if (_kgsUnreadableLabelCount(text, sp.label) > 0) out.push({ field: sp.field, raw: null });
    } else if (!/[.:]/.test(sp.raw)) {
      out.push({ field: sp.field, raw: sp.raw });
    }
  }
  return out;
}
// Franchise Fee total and the two display values from the list of line items. One unreadable line
// (null) makes the total unknown (null), never a smaller sum. Single source for extractor and recovery.
function _kgsFranchiseTotals(items) {
  if (!items || !items.length) return { FranchiseFee: null, FranchiseFee1: null, FranchiseFee2: null };
  const nums = items.map(parseBillNumber);
  const FranchiseFee = nums.every((n) => n !== null) ? String(nums.reduce((sum, n) => sum + n, 0).toFixed(2)) : null;
  return { FranchiseFee, FranchiseFee1: items[0] || null, FranchiseFee2: items[1] || null };
}

// ONE list of the gas-utility brands. The Gas Utility rule's detect, its page-claim test and the
// OCR provider scoring (bill-analysis.js `_detectProvider`) all read this list. "Spire" needs a word
// edge so "expire" or "inspire" in any bill text does not count as a gas brand.
const _GAS_BRAND_RE =
  /\bspire(?:\s*energy)?\b|\blaclede\b|kansas\s+gas\s+service|atmos\s+energy|black\s+hills\s+energy/i;
const UTILITY_RULES = [
  {
    name: 'Evergy',
    detect: (t) =>
      _EVG_BILLING_DETAILS.test(t) ||
      /Billing\s+Details\s*[-\u2013]\s*service\s+from/i.test(t) ||
      (/Fac\S*\s+(?:Ch[gaq9]|C[HhNn][Gg]|Gh[gq9])/i.test(t) &&
        /Demand\s+Ch[gaq9]/i.test(t) &&
        /TDC\s+Ch[gaq9]/i.test(t)) ||
      (/Customer\s+Ch[gaq9]/i.test(t) && /ECA\s+Ch[gaq9]/i.test(t)) ||
      (/Current\s+Charges/i.test(t) && /Evergy|evergy/i.test(t)),
    extractAll: (t) => {
      const acct = _evgPickAccount(_evgAccountsIn(t));
      const addrM = t.match(_EVG_ADDR);
      // The first address in the document is a safe fallback only when the document has ONE distinct address.
      const _docAddrs = new Set([...t.matchAll(new RegExp(_EVG_ADDR.source, 'gm'))].map((m) => _evgAddrKey(m[1])));
      const _docHasOneAddr = _docAddrs.size <= 1;
      // ── Multi-bill split (rewritten) ──
      // The earlier split relied on matching "Billing Details - service from"
      // headers directly, and when Tesseract OCR garbled even ONE header past
      // what the fuzzy regex tolerated, the merge logic dropped that bill's
      // text into the PREVIOUS section — silently combining multiple bills
      // into one section. Result: extractAll returned N-1, N-2, or fewer
      // results than actual billing periods, and every downstream step
      // (page ranges, overwrite, dup detection) was off.
      //
      // New strategy: anchor on the "service from MM/DD/YYYY to MM/DD/YYYY"
      // date pair itself. Dates are the most OCR-stable part of the bill
      // (digits + slashes) so this catches every bill even on degraded scans.
      // Each bill mentions its date pair TWICE (cover + billing-details
      // header), so we dedupe by date pair and keep the LAST occurrence
      // (which is the billing-details section, where the charge lines live).
      const sfRe = new RegExp(_EVG_SERVICE_FROM_SRC, 'gi');
      const sfMatches = [];
      let sfM;
      while ((sfM = sfRe.exec(t)) !== null) {
        const _sp = _evgServicePeriodFrom(sfM); // a cut end year is completed here, so cover and detail pages agree
        sfMatches.push({ idx: sfM.index, start: _sp.start, end: _sp.end, length: sfM[0].length });
      }
      // For each service-from match, find the account number on the SAME
      // PAGE only (bounded by %%PAGE_N%% markers). Crossing page boundaries
      // picks up the wrong account when a multi-account PDF has identical
      // service dates. The regex tolerates OCR artifacts like ( or [ before
      // digits (e.g. "(<REDACTED-ACCT>" seen in scanned bills).
      const _pageBreakIdxs = [...t.matchAll(/%%PAGE_(\d+)%%/g)].map((m) => m.index);
      const _pageTextForIdx = (idx) => {
        let pageStart = 0;
        let pageEnd = t.length;
        for (let i = 0; i < _pageBreakIdxs.length; i++) {
          if (_pageBreakIdxs[i] <= idx) {
            pageStart = _pageBreakIdxs[i];
            pageEnd = i + 1 < _pageBreakIdxs.length ? _pageBreakIdxs[i + 1] : t.length;
          } else break;
        }
        return t.slice(pageStart, pageEnd);
      };
      const _acctForIdx = (idx) => {
        const pageText = _pageTextForIdx(idx);
        // FIX (2026-08-24, Client A visual audit bug #6): "Account" and
        // "Number" tolerated `\s+` (one-or-more) between them, requiring a
        // space. Real OCR on the New HS bill (100 Sample Dr, acct
        // 1000001, Dec 2025) read the header as one glued token
        // "AccountNumber" with zero space — confirmed against the rendered
        // page, where the printed number itself is sharp/unambiguous.
        // `\s+` -> `\s*` tolerates the glued form while still matching every
        // spaced form exactly as before (strict superset).
        return _evgPickAccount(_evgAccountsIn(pageText));
      };
      const _addrForIdx = (idx) => {
        const pageText = _pageTextForIdx(idx);
        const addrMatch = pageText.match(_EVG_ADDR);
        return addrMatch ? addrMatch[1].trim() : null;
      };
      // Facility disambiguator (backlog acc68bdb) — a single Utility E account
      // can legitimately cover TWO distinct facilities for the same billing
      // period (e.g. New HS "2LGSF" and Ballfields "2MGSE", both on account
      // 1000001 at 100 Sample Dr). Read the rate/meter-class code that
      // prints immediately before that page's own "Billing Details" header
      // (the same signal already used for the RateSchedule field) so the
      // dedup key below can tell the two apart instead of collapsing them.
      // Deliberately narrow: only the tight "<code> ... Billing Details"
      // form (the code prints immediately before that page's OWN Billing
      // Details header) is trusted here. The generic "Rate: <code>" fallback
      // used elsewhere for the RateSchedule field is NOT reused — applied
      // to a whole page (rather than an already-isolated bill section) it
      // false-positives on ordinary prose (e.g. "...Utility E's rate review."
      // on an LHS cover page matched as rate code "review", which then
      // wrongly conflicted with the real "2LGSF" and split one bill in
      // two). Returning null on anything less certain is the safe default
      // — null is treated as "unknown" (compatible), never a false split.
      const _rateForIdx = (idx) => {
        const pageText = _pageTextForIdx(idx);
        return pageText.match(/[-–]\s*([\dA-Z]{3,10})\s+Billing\s+Details/i)?.[1] || null;
      };
      for (const m of sfMatches) {
        m._acct = _acctForIdx(m.idx);
        m._addr = _addrForIdx(m.idx);
        m._rate = _rateForIdx(m.idx);
      }
      // Two entries are the SAME bill (cover + billing-details repeat, or a
      // genuine reprint) only when neither the rate/meter-class signal nor
      // the service address CONTRADICTS the other — an unresolved (null)
      // signal on either side is treated as unknown/compatible, never as
      // grounds to force a split, mirroring the agree-or-unknown discipline
      // used by `_sameAcct`/`_provenSameAcct` below. A resolved signal that
      // genuinely disagrees (e.g. "2LGSF" vs "2MGSE", or two different
      // service addresses) means two DISTINCT facilities share this
      // account+period and must NOT collapse into one hybrid record.
      const _facilityConflict = (a, b) => {
        if (a._rate && b._rate && a._rate !== b._rate) return true;
        const na = _evgAddrKey(a._addr);
        const nb = _evgAddrKey(b._addr);
        if (na && nb && na !== nb) return true;
        return false;
      };
      // Dedupe by account+date pair — keep the LAST occurrence so section
      // boundaries line up with the billing-details page, not the cover.
      // Account number prevents merging different accounts that share dates;
      // the facility conflict check above prevents merging different
      // facilities that share BOTH an account and a period.
      const byPair = new Map();
      for (const m of sfMatches) {
        const acctKey = m._acct || '_';
        const pairKey = acctKey + '|' + m.start + '|' + m.end;
        const bucket = byPair.get(pairKey);
        if (!bucket) {
          byPair.set(pairKey, [m]);
          continue;
        }
        let mergedInto = null;
        for (const cand of bucket) {
          if (!_facilityConflict(cand, m)) {
            mergedInto = cand;
            break;
          }
        }
        if (mergedInto) {
          const bi = bucket.indexOf(mergedInto);
          if (!m._rate) m._rate = mergedInto._rate;
          if (!m._addr) m._addr = mergedInto._addr;
          m._dupIdxs = (mergedInto._dupIdxs || [mergedInto.idx]).concat([m.idx]);
          bucket[bi] = m;
        } else {
          bucket.push(m);
        }
      }
      let uniqueBills = Array.from(byPair.values())
        .flat()
        .sort((a, b) => a.idx - b.idx);

      // ── FUZZY DATE-PAIR MERGE ──
      // OCR can read the SAME bill's start date differently on two pages
      // (e.g. "01/28/2026" on the cover, "01/29/2026" on the billing-details
      // page). The exact-key dedup above leaves both as separate entries,
      // producing a phantom "extra bill" with overlapping page ranges. Walk
      // adjacent entries (sorted by idx) and merge when the end dates match
      // AND start dates are within ±2 days — Utility E bills are ~30 days so
      // legit adjacent bills never share an end date, so this is safe.
      // Prefer the entry that has a "Billing Details" header within 40 chars
      // before its idx (that's the charge-line page — richer section).
      const _parseMDY = (s) => {
        const mm = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
        if (!mm) return null;
        return new Date(parseInt(mm[3]), parseInt(mm[1]) - 1, parseInt(mm[2]));
      };
      const _dayDelta = (a, b) => {
        const da = _parseMDY(a);
        const db = _parseMDY(b);
        if (!da || !db) return Infinity;
        return Math.abs((da - db) / 86400000);
      };
      const _hasBdBefore = (m) => {
        const before = t.slice(Math.max(0, m.idx - 40), m.idx);
        return /Billing\s+Details/i.test(before);
      };
      // Each surviving entry tracks _groupIdxs = [...all idxs in its merge
      // group...] so that section-boundary computation below uses the
      // EARLIEST and LATEST idxs of the group, not just the winner's idx.
      // Without this, dropping a phantom entry widens the PREVIOUS bill's
      // section onto the phantom's territory, absorbing cover-page text
      // from the next bill (regression observed in ocr-debug(79).txt:
      // Bill 31 picked up meter-change data from the Feb bill's cover).
      const _merged = [];
      let _fuzzyMerges = 0;
      for (const m of uniqueBills) {
        const prev = _merged.length ? _merged[_merged.length - 1] : null;
        const _sameAcct = !prev || !prev._acct || !m._acct || prev._acct === m._acct;
        // A legitimate cover+detail merge always has exactly ONE side with its
        // own "Billing Details" header immediately before it. If BOTH sides
        // independently satisfy _hasBdBefore, they are two DIFFERENT bills
        // (different buildings) that happen to share an end date and a
        // near-start-date — not a cover/detail pair of the same bill. Block
        // the merge in that case unless we have positive proof (both accounts
        // resolved and equal) that they really are the same bill. See
        // backlog 866c3e3b — without this guard a same-period collision
        // between two buildings silently drops one of them.
        const prevIsBd = prev ? _hasBdBefore(prev) : false;
        const curIsBd = _hasBdBefore(m);
        const _provenSameAcct = !!(prev && prev._acct && m._acct && prev._acct === m._acct);
        // Even when the account IS proven equal, a resolved facility signal
        // that disagrees (backlog acc68bdb — New HS "2LGSF" vs Ballfields
        // "2MGSE", both account 1000001) still means these are two
        // distinct bills sharing one account, not a cover/detail repeat.
        const _distinctBillsCollision =
          prevIsBd && curIsBd && (!_provenSameAcct || (prev && _facilityConflict(prev, m)));
        if (
          prev &&
          _sameAcct &&
          !_distinctBillsCollision &&
          prev.end === m.end &&
          _dayDelta(prev.start, m.start) <= 2
        ) {
          _fuzzyMerges++;
          let winner;
          if (curIsBd && !prevIsBd) winner = m;
          else if (prevIsBd && !curIsBd) winner = prev;
          else winner = m.idx > prev.idx ? m : prev;
          // Preserve merge-group idxs on the winner for boundary calc.
          const groupIdxs = (prev._groupIdxs || [prev.idx]).concat(m._groupIdxs || [m.idx]);
          winner._groupIdxs = groupIdxs;
          const loser = winner === m ? prev : m;
          if (!winner._acct) winner._acct = loser._acct;
          if (!winner._addr) winner._addr = loser._addr;
          _merged[_merged.length - 1] = winner;
          continue;
        }
        m._groupIdxs = m._dupIdxs || [m.idx];
        _merged.push(m);
      }
      uniqueBills = _merged;

      // ── CHAIN CONTINUITY NORMALIZATION ──
      // Consecutive Utility E bills always share a meter-read date
      // (prev.end === cur.start). When OCR misreads a digit in one of the
      // two date instances, the merged winner may still have a slightly
      // wrong start date. Walk adjacent pairs and snap cur.start to
      // prev.end whenever the gap is ≤2 days. This authoritatively fixes
      // labels like "01/28 → 03/02" → "01/29 → 03/02" when Bill 31 ends
      // on 01/29/2026.
      for (let _i = 1; _i < uniqueBills.length; _i++) {
        const _p = uniqueBills[_i - 1];
        const _c = uniqueBills[_i];
        if (_p.end && _c.start && _p.end !== _c.start && _dayDelta(_p.end, _c.start) <= 2) {
          _c.start = _p.end;
        }
      }

      // ── PAGE-FIRST SECTION RESOLUTION (Update 80b) ──
      // Resolve each bill's page range BEFORE section building by anchoring
      // on the page containing each bill's "service from" winning idx —
      // which is the bill's Billing Details page by construction of the
      // dedup+fuzzy-merge logic above (Update 75 preferred bd-anchored
      // idxs when merging). Concatenate cover + billing-details pages
      // into the section text. No per-page header reading — the 80a
      // attempt used Billing Date + Account Number grouping which was
      // strictly more fragile than the OCR guarantees, and a single
      // garbled page tripped the gate for the whole batch. uniqueBills
      // already has N entries by construction, so idx→page gives N
      // page ranges with no 1:1-gate to fail.
      const _pfPageMarkers = [...t.matchAll(/%%PAGE_(\d+)%%/g)].map((m) => ({
        page: parseInt(m[1]),
        idx: m.index,
      }));
      const _pfPageForIdx = (idx) => {
        let pg = 1;
        for (const pm of _pfPageMarkers) {
          if (pm.idx <= idx) pg = pm.page;
          else break;
        }
        return pg;
      };
      const _pfMaxPage = _pfPageMarkers.length ? _pfPageMarkers[_pfPageMarkers.length - 1].page : 1;
      const _pfPageTextMap = {};
      for (let _pi = 0; _pi < _pfPageMarkers.length; _pi++) {
        const _pg = _pfPageMarkers[_pi].page;
        const _pStart = _pfPageMarkers[_pi].idx;
        const _pEnd = _pi + 1 < _pfPageMarkers.length ? _pfPageMarkers[_pi + 1].idx : t.length;
        _pfPageTextMap[_pg] = t.slice(_pStart, _pEnd);
      }
      // For each bill, pick the best "billing-details anchor idx" from
      // the merged group: prefer an idx that has "Billing Details" within
      // 40 chars before it (that's definitively the billing-details page,
      // matching Update 75 Fix A's _hasBdBefore logic). Fall back to the
      // largest idx in the group (LAST occurrence of service-from is
      // typically on the billing-details page because extractAll dedup
      // keeps the last match). Compute bdPage from that idx.
      let _pageFirstOk = uniqueBills.length > 0 && _pfPageMarkers.length > 0;
      const _pfBdPages = [];
      const _pfBdPagesMax = [];
      const _pfBdIdxs = [];
      for (const b of uniqueBills) {
        const idxs = b._groupIdxs || [b.idx];
        let bdIdx = null,
          bdIdxMax = null;
        for (const ix of [...idxs].sort((a, c) => a - c)) {
          const before = t.slice(Math.max(0, ix - 40), ix);
          if (/Billing\s+Details/i.test(before)) {
            if (bdIdx === null) bdIdx = ix;
            bdIdxMax = ix;
          }
        }
        if (bdIdx === null) {
          bdIdx = Math.max(...idxs);
          bdIdxMax = bdIdx;
        }
        _pfBdIdxs.push(bdIdx);
        _pfBdPages.push(_pfPageForIdx(bdIdx));
        _pfBdPagesMax.push(_pfPageForIdx(bdIdxMax));
      }
      // Partition pages across bills so each bill ALWAYS owns its own
      // billing-details page, plus a cover page when there is room before
      // the previous bill's bd. The previous Update 80b formula used
      // `pageEnd = max(pageStart, nextBdPage - 2)` which excluded the
      // bill's OWN bdPage when adjacent bills had bdPages only 1 apart
      // (e.g. Bill 32 bd=61, Bill 33 bd=62: pageEnd = max(60, 60) = 60,
      // so Bill 32 lost page 61 and Bill 33 stole it). Corrected rule:
      //   pageStart[0]   = 1                            // first bill gets preamble
      //   pageStart[i]   = bdPage[i] - 1                // cover, if bdPage[i] - 1 > bdPage[i-1]
      //                  = bdPage[i]                    // else no cover room (adjacent bills)
      //   pageEnd[i]     = bdPage[i]                    // always own bdPage (non-last)
      //   pageEnd[last]  = maxPage                      // last bill extends to EOF
      // Net effect: each bill owns exactly its own bdPage plus (when
      // available) a cover page immediately before it. No bill ever
      // reaches into a neighbor's bdPage.
      //
      // CONTENT-AWARE COVER-PAGE GUARD (cf3f0b8d fix, Fix A) — the formula
      // above only checks whether there is numeric "room" before the
      // previous bill's own bdPage; it never inspects what the candidate
      // cover page (bdPage - 1) actually contains. When a bill's OWN
      // billing-details account line is OCR-garbled past what
      // `_acctForIdx` tolerates (e.g. "Account Number =: <REDACTED-ACCT>"),
      // `_sameAcct` (line ~4471) treats the null account as a wildcard and
      // fuzzy-merges that bill into an unrelated PREVIOUS building's entry
      // with a matching billing period. The merge loser's bdPage is then
      // never claimed by anyone (bdPage resolution picks the FIRST
      // Billing-Details idx in the merge group, not the winner's own), so
      // that page is "orphaned" — and this partition formula silently
      // annexes it as the NEXT real bill's cover page, gluing an entirely
      // different building's charge lines onto the next bill's section
      // (root cause of cf3f0b8d: Site H's BilledKWCharge/FacilitiesKW
      // absorbing New HS's page 42). Guard: before granting `bdPage - 1` as
      // cover, confirm that page does not itself carry a "Billing Details -
      // service from" occurrence resolved to a DIFFERENT, non-null account
      // than the bill being built. If it does, that page belongs to
      // another bill and must not be silently absorbed — fall back to no
      // cover room (`pageStart = bdPage`) for this bill instead.
      // CONTINUATION-PAGE GUARD (backlog 0d47ad08, item A) — a "(Continued)"
      // page (e.g. the meter-read row printed on its own page after the
      // charge-detail page) repeats "Account Number <n> ... (Continued)"
      // but has NO "Billing Details - service from" header at all, so the
      // sfMatches-only check above never sees it and treats it as free
      // "cover room" for the NEXT bill — annexing that meter row (and its
      // kWh) onto the wrong building. Extend the foreign-page check to also
      // scan the candidate page's plain account-number text (same regex as
      // `_acctForIdx`) for an account that differs from the bill being
      // built; a "(Continued)" page always carries its OWNER's account
      // number in that form even without a Billing-Details header.
      const _pageOwnAccts = (page) => {
        const pageText = _pfPageTextMap[page];
        if (!pageText) return [];
        return _evgAccountsIn(pageText);
      };
      const _pageHasForeignBd = (page, ownAcct) => {
        if (!ownAcct) return false;
        for (const m of sfMatches) {
          if (_pfPageForIdx(m.idx) !== page) continue;
          if (!_hasBdBefore(m)) continue;
          if (m._acct && m._acct !== ownAcct) return true;
        }
        for (const foundAcct of _pageOwnAccts(page)) {
          if (foundAcct !== ownAcct) return true;
        }
        return false;
      };
      // CONTINUATION ABSORPTION — the flip side of the guard above. A page
      // has to belong to SOMEONE: once `_pageHasForeignBd` stops a
      // "(Continued)" page from being claimed as the next bill's cover, it
      // must instead extend the PREVIOUS bill's own page range so that
      // bill keeps its meter-read row. A page qualifies as bill i's
      // continuation only when it carries bill i's own account number and
      // does not itself open a new bill (no "Billing Details - service
      // from" header) — that keeps a real next-bill cover page, which may
      // legitimately mention a prior account in passing, from being
      // swallowed.
      const _pageIsContinuationOf = (page, ownAcct) => {
        if (!ownAcct) return false;
        const pageText = _pfPageTextMap[page];
        if (!pageText) return false;
        if (_EVG_BILLING_DETAILS.test(pageText)) return false;
        const foundAccts = _pageOwnAccts(page);
        if (foundAccts.length === 0) return false;
        return foundAccts.every((a) => a === ownAcct);
      };
      const _pfPageStarts = [];
      if (_pageFirstOk) {
        for (let i = 0; i < uniqueBills.length; i++) {
          const bdPage = _pfBdPages[i];
          const prevBd = i > 0 ? _pfBdPagesMax[i - 1] : 0;
          let pageStart;
          if (i === 0) {
            pageStart = 1;
          } else {
            const _candidatePage = bdPage - 1;
            const _ownAcct = uniqueBills[i]._acct || acct;
            const _hasRoom = _candidatePage > prevBd;
            const _foreignBd = _hasRoom && _pageHasForeignBd(_candidatePage, _ownAcct);
            pageStart = _hasRoom && !_foreignBd ? _candidatePage : bdPage;
          }
          _pfPageStarts.push(pageStart);
        }
        for (let i = 0; i < uniqueBills.length; i++) {
          const bdPage = _pfBdPages[i];
          let pageEnd = i + 1 < uniqueBills.length ? _pfBdPagesMax[i] : _pfMaxPage;
          if (i + 1 < uniqueBills.length) {
            const _ownAcct = uniqueBills[i]._acct || acct;
            const _limit = _pfPageStarts[i + 1] - 1;
            for (let p = pageEnd + 1; p <= _limit; p++) {
              if (!_pageIsContinuationOf(p, _ownAcct)) break;
              pageEnd = p;
            }
          }
          // SHARED PAGE: a bill runs from its own address header to the next
          // bill's address header, inclusive. When the next bill's header page
          // opens with this bill's "(Continued)" meter-read row (same account),
          // that page belongs to BOTH bills. This bill's range ends on it and its
          // text gets only the part above the next bill's header. Ranges overlap
          // on that one page.
          if (i + 1 < uniqueBills.length) {
            const _nxtPage = _pfBdPages[i + 1];
            const _nxtText = _pfPageTextMap[_nxtPage] || '';
            const _nxtMarker = _pfPageMarkers.filter((pm) => pm.page === _nxtPage)[0];
            const _hdr = _nxtMarker ? _pfBdIdxs[i + 1] - _nxtMarker.idx : -1;
            if (_nxtPage === pageEnd + 1 && _pfPageStarts[i + 1] === _nxtPage && _hdr > 0) {
              const _pre = _nxtText.slice(0, _hdr);
              const _preAccts = _evgAccountsIn(_pre);
              const _ownAcct2 = uniqueBills[i]._acct || acct;
              if (/\(\s*Continued\s*\)/i.test(_pre) && _preAccts.length > 0 && _preAccts.every((a) => a === _ownAcct2)) {
                // Drop the next bill's address and rate lines (the last two lines above its header).
                const _lines = _pre.split('\n');
                uniqueBills[i]._pfSharedTail = _lines.slice(0, Math.max(0, _lines.length - 2)).join('\n') + '\n';
                pageEnd = _nxtPage;
              }
            }
          }
          const pageStart = _pfPageStarts[i];
          // Guard against corrupt ranges.
          if (pageEnd < pageStart || pageStart < 1 || pageEnd > _pfMaxPage) {
            _pageFirstOk = false;
            break;
          }
          const pages = [];
          for (let p = pageStart; p <= pageEnd; p++) pages.push(p);
          uniqueBills[i]._pfPageGroup = pages;
          uniqueBills[i]._pfPageStart = pageStart;
          uniqueBills[i]._pfPageEnd = pageEnd;
        }
      }
      // Defense: bdPages must be strictly ascending (monotonic page order
      // across bills). If not, something is structurally wrong (e.g. fuzzy
      // merge produced an out-of-order idx) and we fall back.
      if (_pageFirstOk) {
        for (let i = 1; i < _pfBdPages.length; i++) {
          if (_pfBdPages[i] < _pfBdPages[i - 1]) {
            _pageFirstOk = false;
            break;
          }
        }
      }
      if (_pageFirstOk) {
        console.log(
          '[Evergy page-first] OK · bills:',
          uniqueBills.length,
          '· bdPages:',
          _pfBdPages.join(','),
          '· maxPage:',
          _pfMaxPage,
        );
      } else {
        console.warn(
          '[Evergy page-first] FALLBACK to midpoint slicing · bills:',
          uniqueBills.length,
          '· pageMarkers:',
          _pfPageMarkers.length,
          '· bdPages:',
          _pfBdPages.join(','),
          '· maxPage:',
          _pfMaxPage,
          '· reason: either no page markers, empty uniqueBills, non-ascending bdPages, or corrupt computed range',
        );
      }

      // Build sections. When page-first grouping succeeded, each section is
      // the concatenation of the bill's page texts in page order — no
      // midpoints, no bleed from adjacent bills. When it failed, fall back
      // to the original midpoint-of-_groupIdxs slicing.
      //
      // First section (fallback only) starts at 0 to capture any preamble/
      // account header. Last section extends to t.length.
      let validSections;
      if (uniqueBills.length > 0) {
        validSections = uniqueBills.map((b, i) => {
          if (_pageFirstOk && b._pfPageGroup) {
            const _own = b._pfPageGroup.filter((pg) => !b._pfSharedTail || pg < b._pfPageEnd);
            return _own.map((pg) => _pfPageTextMap[pg]).join('') + (b._pfSharedTail || '');
          }
          // Fallback: midpoint-of-_groupIdxs slicing (pre-Update 80 behavior).
          const groupIdxs = b._groupIdxs || [b.idx];
          const curEarliest = Math.min(...groupIdxs);
          const curLatest = Math.max(...groupIdxs);
          const prevLatest = i > 0 ? Math.max(...(uniqueBills[i - 1]._groupIdxs || [uniqueBills[i - 1].idx])) : null;
          const nextEarliest =
            i + 1 < uniqueBills.length
              ? Math.min(...(uniqueBills[i + 1]._groupIdxs || [uniqueBills[i + 1].idx]))
              : null;
          const start = prevLatest !== null ? Math.floor((prevLatest + curEarliest) / 2) : 0;
          const end = nextEarliest !== null ? Math.floor((curLatest + nextEarliest) / 2) : t.length;
          return t.slice(start, end);
        });
      } else {
        // Fall back to the old split approach when no service-from dates
        // were found at all (truly unrecognizable OCR).
        const splitRe = new RegExp(
          '(?=(?:' +
            _EVG_BILLING_DETAILS.source +
            '|Billing[ \\t\\n\\r]+Details[ \\t\\n\\r]*[-\\u2013\\-][ \\t\\n\\r]*service[ \\t\\n\\r]+from))',
          'gi',
        );
        const raw = t.split(splitRe);
        const getDatePair = (s) => {
          const m = _evgServicePeriod(s);
          return m ? m.start + '|' + m.end : null;
        };
        const sections = [];
        for (const frag of raw) {
          const dates = getDatePair(frag);
          const isBillingHeader = _EVG_BILLING_DETAILS.test(frag.trim()) || /^Billing\s+Details/i.test(frag.trim());
          if (!isBillingHeader || !dates) {
            if (sections.length) sections[sections.length - 1] += frag;
            else sections.push(frag);
          } else if (sections.length && getDatePair(sections[sections.length - 1]) === dates) {
            sections[sections.length - 1] += frag;
          } else {
            sections.push(frag);
          }
        }
        validSections = sections.filter((s) => _EVG_SERVICE_FROM.test(s));
      }
      // C4 (2026-12-30): a front summary page ("Current Charges (details on back)") holds no usage, no meter row and no charge lines.
      // It is not a bill: it is listed as an unread page (the same _unmatchedPages list the other readers use), never made into a bill.
      const _summaryOnlyPages = [];
      validSections = validSections.filter((s) => {
        if (!/details\s+on\s+back/i.test(s) || /Billing\s+Details\s*[-\u2013]/i.test(s) || /Multiplier/i.test(s)) return true;
        _summaryOnlyPages.push({ pageNums: [...s.matchAll(/%%PAGE_(\d+)%%/g)].map((m) => parseInt(m[1])), preview: 'Summary page: the details are on the back, which this file does not hold. ' + s.trim().slice(0, 120) });
        return false;
      });
      if (_summaryOnlyPages.length && !validSections.length) {
        const none = [];
        none._unmatchedPages = _summaryOnlyPages;
        return none;
      }
      if (!validSections.length) return _evgApplyAutofix([_extractEvergy(t, acct, addrM?.[1]?.trim() || null)]);
      // Extract CustomerName and RateSchedule from full text — per-section extraction
      // often misses these because the header block (Customer Name, Account, Address, Rate)
      // appears BEFORE "Billing Details" and gets split into the previous section.
      const fullCustName =
        t
          .match(/Customer\s*Name[^A-Za-z\n]*([A-Z][A-Z0-9 #]+?)(?=\s+(?:Account|Page)|\n)/im)?.[1]
          ?.replace(/\s*£.*$/, '')
          .trim() || null;
      const fullRate =
        t.match(/[-\u2013]\s*([\dA-Z]{3,10})\s+Billing\s+Details/i)?.[1] ||
        t.match(/Rate\s*(?:Schedule|Code)?[\s:]*([A-Z0-9\-]{2,12})/i)?.[1] ||
        null;
      // Only fall back to the whole-document `acct` (first account number
      // found anywhere in the PDF) when this is genuinely a single-building
      // document — every resolved uniqueBills entry shares one account. In a
      // multi-building batch, a bill whose own per-page account failed to
      // resolve must NOT inherit an unrelated building's account number —
      // that silently mislabels it. Fall back to null (surfaces as "needs
      // review") instead. See backlog 866c3e3b.
      // Counting distinct accounts via a naive string Set is fooled by a
      // single OCR digit-garble of an otherwise-correct, page-anchored
      // account number (e.g. "<REDACTED-ACCT-1>" vs the real "<REDACTED-ACCT-2>" on the
      // SAME building's own billing-details page — not a second building).
      // That wrongly flips _isMultiAcctBatch to true in an otherwise
      // single-building document, which then blocks the whole-doc `acct`
      // fallback below for OTHER bills whose own account line failed to
      // resolve at all — turning a correct label into a false "needs
      // review" null. Fix (866c3e3b regression): cluster resolved accounts
      // that are the same length and differ by exactly one digit (a single
      // OCR substitution) as the SAME account for this count. Verified
      // against every fixture in the regression corpus that genuinely
      // distinct accounts in real multi-building batches never happen to
      // differ by only one digit at the same length, so this does not mask
      // a true multi-building batch.
      const _acctsAreOcrVariant = (a, b) => {
        if (a === b) return true;
        if (a.length !== b.length) return false;
        let diff = 0;
        for (let _ci = 0; _ci < a.length; _ci++) {
          if (a[_ci] !== b[_ci]) {
            diff++;
            if (diff > 1) return false;
          }
        }
        return diff === 1;
      };
      const _acctClusters = [];
      for (const _a of uniqueBills.map((b) => b._acct).filter(Boolean)) {
        const _existing = _acctClusters.find((cluster) => cluster.some((x) => _acctsAreOcrVariant(x, _a)));
        if (_existing) _existing.push(_a);
        else _acctClusters.push([_a]);
      }
      const _isMultiAcctBatch = _acctClusters.length > 1;
      const results = validSections.map((s, i) => {
        const billAcct = (uniqueBills[i] && uniqueBills[i]._acct) || (_isMultiAcctBatch ? null : acct);
        // Address of this bill: its own page, else the only address that account shows on other bills,
        // else (single-account or single-address document) the first address. Never another building's.
        const _acctAddrBills = uniqueBills.filter(
          (b) => b._addr && b._acct && billAcct && _acctsAreOcrVariant(b._acct, billAcct),
        );
        const _acctAddrs = new Set(_acctAddrBills.map((b) => _evgAddrKey(b._addr)));
        const billAddr =
          (uniqueBills[i] && uniqueBills[i]._addr) ||
          (billAcct && _acctAddrs.size === 1 ? _acctAddrBills[0]._addr : null) ||
          (_isMultiAcctBatch && !_docHasOneAddr ? null : addrM?.[1]?.trim()) ||
          null;
        const r = _extractEvergy(s, billAcct, billAddr);
        if (!r.CustomerName && fullCustName) r.CustomerName = fullCustName;
        if (!r.RateSchedule && fullRate) r.RateSchedule = fullRate;
        // Override BillingPeriodStart/End with the winning uniqueBills
        // entry's date pair. The section text may still contain BOTH the
        // dropped phantom match and the winning match (midpoint slicing
        // doesn't physically remove text), and _extractUtility E picks the
        // FIRST occurrence of service-from it finds — which may be the
        // phantom one. The uniqueBills entry has already been chain-
        // normalized (snapping to the prior bill's end date) so it's the
        // authoritative label for this bill.
        const winner = uniqueBills[i];
        if (winner && winner.start && winner.end) {
          r.BillingPeriodStart = winner.start;
          r.BillingPeriodEnd = winner.end;
          // NumberOfDays from the read dates with the winning period (the one rule and writer).
          _evgSetNumberOfDays(r, r._numberOfDaysCheck ? r._numberOfDaysCheck.printedDays : null, r._billDate || null);
        }
        return r;
      });

      // ── PAGE-FIRST STAMPING (Update 80) ──
      // When page-first grouping succeeded above, stamp each result with
      // the page range resolved from its (acct, billingDate) group. This
      // short-circuits the full fallback cascade below — the cascade
      // still runs as a safety net when _pageFirstOk is false.
      const _sharedPageWithNext = new Set(); // bills whose range ends on the page the next bill starts on
      if (_pageFirstOk) {
        for (let i = 0; i < results.length; i++) {
          const ub = uniqueBills[i];
          if (ub && ub._pfPageGroup) {
            results[i]._pageStart = ub._pfPageStart;
            results[i]._pageEnd = ub._pfPageEnd;
            results[i]._pageRangeSource = 'page-first';
            if (ub._pfSharedTail) _sharedPageWithNext.add(i);
          }
        }
      }

      // ── PAGE RANGE POST-PROCESSING (fallback when page-first fails) ──
      // This cascade only runs when the Update 80 page-first stamping
      // above couldn't establish a 1:1 bill→page-group match (e.g. OCR
      // garbled every Billing Date header on one page). When page-first
      // succeeded, every result already has _pageStart/_pageEnd set, so
      // this cascade is a no-op defense; gating it saves work AND
      // prevents a fallback strategy from overwriting a correct page-
      // first range with a degraded one.
      if (!_pageFirstOk) {
        // The earlier cover-page anchoring approach relied on matching
        // "For service from MM/DD/YYYY to MM/DD/YYYY" on each bill's cover, which
        // is unreliable because Tesseract OCR frequently garbles the cover page
        // text. When the regex missed, the chain-fallback produced overlapping /
        // duplicate ranges across bills.
        //
        // New approach: anchor on the "Billing Details - service from" header
        // position, which is (a) always present (extractAll already splits on it),
        // (b) more OCR-tolerant (the _EVG_BILLING_DETAILS regex has character-class
        // fuzzing), and (c) aligns 1:1 with the results[] entries because they
        // were produced by splitting on exactly this regex. For each bill:
        //   _pageStart = (billing-details page) - 1   // cover page sits right before
        //   _pageEnd   = (next bill's billing-details page) - 2  // one before next cover
        // Last bill gets _pageEnd = _pfMaxPage (page markers and last page are read once, above). Every result gets a range, no chain
        // fallback required, no duplicate-neighbor bug.

        // ── STRATEGY 1: Billing Date + Account Number per-page grouping ──
        // Each Utility E page has a "Billing Date: MM/DD/YYYY" and "Account Number :
        // XXX" printed in its header. Every page of the SAME bill shares the same
        // (account, billingDate) pair, so grouping pages by that pair gives the
        // exact page range for each bill — more reliable than any regex anchor
        // because the header text is in a consistent layout that OCR handles well
        // and the digits of the date are OCR-stable.
        const _pageTextMap = {};
        for (let _pi = 0; _pi < _pfPageMarkers.length; _pi++) {
          const _pg = _pfPageMarkers[_pi].page;
          const _pStart = _pfPageMarkers[_pi].idx;
          const _pEnd = _pi + 1 < _pfPageMarkers.length ? _pfPageMarkers[_pi + 1].idx : t.length;
          _pageTextMap[_pg] = t.slice(_pStart, _pEnd);
        }
        const _bdKeyRe = /Billing\s*Date\s*[:\s]+(\d{2}\/\d{2}\/\d{4})/i;
        const _acctKeyRe = /Account\s*(?:Number)?\s*[^0-9A-Za-z\n]{0,6}(\d[\d\s\-]{4,18}\d)/i;
        const _billsByKey = {}; // 'acct|date' → [page numbers]
        for (const [_pgStr, _pgText] of Object.entries(_pageTextMap)) {
          const _pg = parseInt(_pgStr);
          const _bdM = _pgText.match(_bdKeyRe);
          if (!_bdM) continue;
          const _acctM = _pgText.match(_acctKeyRe);
          const _acct = _acctM ? _acctM[1].replace(/[\s\-]/g, '') : '';
          const _key = _acct + '|' + _bdM[1];
          if (!_billsByKey[_key]) _billsByKey[_key] = [];
          _billsByKey[_key].push(_pg);
        }
        // Order unique keys by their FIRST page so they match results[] order.
        const _orderedKeys = [];
        const _seenKeys = new Set();
        for (let _pg = 1; _pg <= _pfMaxPage; _pg++) {
          const _pgText = _pageTextMap[_pg];
          if (!_pgText) continue;
          const _bdM = _pgText.match(_bdKeyRe);
          if (!_bdM) continue;
          const _acctM = _pgText.match(_acctKeyRe);
          const _acct = _acctM ? _acctM[1].replace(/[\s\-]/g, '') : '';
          const _key = _acct + '|' + _bdM[1];
          if (_seenKeys.has(_key)) continue;
          _seenKeys.add(_key);
          _orderedKeys.push(_key);
        }
        console.log(
          '[Evergy page-anchor] results:',
          results.length,
          '· unique billing-date keys:',
          _orderedKeys.length,
        );
        let _billingDateAnchorOk = false;
        if (_orderedKeys.length === results.length && _orderedKeys.length > 0) {
          for (let i = 0; i < results.length; i++) {
            const _pages = _billsByKey[_orderedKeys[i]] || [];
            if (_pages.length > 0) {
              results[i]._pageStart = Math.min(..._pages);
              results[i]._pageEnd = Math.max(..._pages);
              results[i]._pageRangeSource = 'billing-date';
            }
          }
          _billingDateAnchorOk = results.every((r) => r._pageStart && r._pageEnd);
          console.log('[Evergy page-anchor] billing-date strategy OK:', _billingDateAnchorOk);
        }

        // Find every Billing Details header position in the full text. Used as
        // fallback when billing-date anchoring can't establish a 1:1 mapping.
        const _bdFindRe = new RegExp(
          '(?:' +
            _EVG_BILLING_DETAILS.source +
            '|Billing[ \\t\\n\\r]+Details[ \\t\\n\\r]*[-\\u2013\\-][ \\t\\n\\r]*service[ \\t\\n\\r]+from)',
          'gi',
        );
        const bdPositions = [];
        let _bdM;
        while ((_bdM = _bdFindRe.exec(t)) !== null) bdPositions.push(_bdM.index);

        if (_billingDateAnchorOk) {
          // Primary strategy already populated every result — skip fallbacks.
        } else if (bdPositions.length === results.length) {
          // Clean 1:1 mapping — most common case.
          for (let i = 0; i < results.length; i++) {
            const r = results[i];
            const bdPage = _pfPageForIdx(bdPositions[i]);
            // Cover is the page right before Billing Details. Clamp to 1 minimum.
            r._pageStart = Math.max(1, bdPage - 1);
            if (i + 1 < results.length) {
              const nextBdPage = _pfPageForIdx(bdPositions[i + 1]);
              // Next cover is (nextBdPage - 1), so this bill ends one page before
              // the next cover: nextBdPage - 2. Guard against negative deltas on
              // same-page bills (nextBdPage === bdPage is a split issue, treat it
              // as a same-page range).
              r._pageEnd = Math.max(r._pageStart, nextBdPage - 2);
            } else {
              r._pageEnd = _pfMaxPage;
            }
            r._pageRangeSource = 'bd-header';
          }
        } else {
          // Mismatch — fall back to the original cover-anchoring approach. This
          // should be rare but can happen if extractAll merged duplicate-date
          // sections or the regex over-matched on OCR noise.
          const coverStarts = [];
          for (const r of results) {
            if (!r.BillingPeriodStart || !r.BillingPeriodEnd) {
              coverStarts.push(null);
              continue;
            }
            const datePatt = new RegExp(
              'For[ \\t\\n\\r]+service[ \\t\\n\\r]+from[ \\t\\n\\r]+' +
                r.BillingPeriodStart.replace(/[./\\]/g, '[./]') +
                '[ \\t\\n\\r]+to[ \\t\\n\\r]+' +
                r.BillingPeriodEnd.replace(/[./\\]/g, '[./]'),
              'gi',
            );
            let coverIdx = -1;
            let mm;
            while ((mm = datePatt.exec(t)) !== null) {
              const before = t.slice(Math.max(0, mm.index - 40), mm.index);
              if (/Billing\s+Details/i.test(before)) continue;
              coverIdx = mm.index;
              break;
            }
            coverStarts.push(coverIdx >= 0 ? _pfPageForIdx(coverIdx) : null);
          }
          for (let i = 0; i < results.length; i++) {
            const r = results[i];
            const start = coverStarts[i];
            if (start) {
              r._pageStart = start;
              let nextStart = null;
              for (let j = i + 1; j < coverStarts.length; j++) {
                if (coverStarts[j] && coverStarts[j] > start) {
                  nextStart = coverStarts[j];
                  break;
                }
              }
              r._pageEnd = nextStart ? nextStart - 1 : _pfMaxPage;
              r._pageRangeSource = 'cover-anchor';
            } else {
              const s = validSections[i] || '';
              const pm = [...s.matchAll(/%%PAGE_(\d+)%%/g)].map((m) => parseInt(m[1]));
              if (pm.length) {
                r._pageStart = Math.min(...pm);
                r._pageEnd = Math.max(...pm);
                r._pageRangeSource = 'section-scan';
              }
            }
          }
        }
      } // end if (!_pageFirstOk) — fallback cascade
      // Final safety net: any result still missing a range gets the chain
      // fallback (previous bill's end + 1 → next bill's start - 1 or _pfMaxPage).
      // Runs in both modes: no-op when every result already has a page
      // range (the common case under page-first), populates missing
      // ranges when the cascade above left some bills unresolved.
      for (let i = 0; i < results.length; i++) {
        const r = results[i];
        if (r._pageStart && r._pageEnd) continue;
        let prevEnd = 0;
        for (let j = i - 1; j >= 0; j--) {
          if (results[j]._pageEnd) {
            prevEnd = results[j]._pageEnd;
            break;
          }
        }
        let nextStart = null;
        for (let j = i + 1; j < results.length; j++) {
          if (results[j]._pageStart) {
            nextStart = results[j]._pageStart;
            break;
          }
        }
        const fallbackStart = prevEnd + 1;
        const fallbackEnd = nextStart ? nextStart - 1 : _pfMaxPage;
        if (fallbackStart <= fallbackEnd && fallbackStart >= 1 && fallbackEnd <= _pfMaxPage) {
          if (!r._pageStart) r._pageStart = fallbackStart;
          if (!r._pageEnd) r._pageEnd = fallbackEnd;
          r._pageRangeSource = (r._pageRangeSource || '') + ' chain-fallback';
        }
      }
      // ── OVERLAP CLAMP ──
      // After all fallback strategies run, different bills may have computed
      // their ranges using different strategies (billing-date / bd-header /
      // cover-anchor / section-scan / chain-fallback), producing overlapping
      // ranges where one bill greedily spans pages that rightfully belong to
      // later bills. This was the root cause of Bill 23 in ocr-debug(77).txt
      // covering pages 50-59 while Bills 24-31 collapsed to single pages
      // 52-59 *inside* Bill 23's range — Bill 23 then extracted fields from
      // 10 pages of mixed OCR text and dragged neighbor-bill data into its
      // own output. Walk results in order and clamp each bill's _pageEnd to
      // never exceed (next bill's _pageStart - 1).
      for (let i = 0; i < results.length - 1; i++) {
        const r = results[i];
        const nxt = results[i + 1];
        if (!r._pageEnd || !nxt._pageStart) continue;
        if (_sharedPageWithNext.has(i) && r._pageEnd === nxt._pageStart) continue; // the one shared page (see SHARED PAGE)
        if (r._pageEnd >= nxt._pageStart) {
          const origEnd = r._pageEnd;
          r._pageEnd = Math.max(r._pageStart || 1, nxt._pageStart - 1);
          if (r._pageEnd < origEnd) {
            r._pageRangeSource = (r._pageRangeSource || '') + ' clamped';
          }
        }
      }
      // ── NEIGHBOR-BILL FALLBACK (extractAll) ──
      const _NBR_FIELDS = ['UtilityCompany', 'CustomerName', 'ServiceAddress', 'RateSchedule', 'CustomerCharge'];
      const _acctNorm = (s) => (s || '').replace(/[\s\-]/g, '').toLowerCase();
      for (let i = 0; i < results.length; i++) {
        const b = results[i];
        if (!b.AccountNumber) continue;
        const needsFill = _NBR_FIELDS.some((f) => b[f] === null || b[f] === undefined || b[f] === '');
        if (!needsFill) continue;
        const prev = i > 0 ? results[i - 1] : null;
        const next = i < results.length - 1 ? results[i + 1] : null;
        const isNbr = (n) => {
          if (!n || !n.AccountNumber) return false;
          if (_acctNorm(n.AccountNumber) !== _acctNorm(b.AccountNumber)) return false;
          if (b.MeterNumber && n.MeterNumber && b.MeterNumber !== n.MeterNumber) return false;
          return true;
        };
        const donors = [];
        if (isNbr(prev)) donors.push(prev);
        if (isNbr(next)) donors.push(next);
        for (const f of _NBR_FIELDS) {
          if (b[f] !== null && b[f] !== undefined && b[f] !== '') continue;
          for (const donor of donors) {
            if (donor[f] !== null && donor[f] !== undefined && donor[f] !== '') {
              b[f] = donor[f];
              b['_neighbor_filled_' + f] = true;
              break;
            }
          }
        }
      }
      const _evgOut = _evgApplyAutofix(results);
      if (_summaryOnlyPages.length) _evgOut._unmatchedPages = _summaryOnlyPages;
      return _evgOut;
    },
    extract: (t) => {
      const acct = _evgPickAccount(_evgAccountsIn(t));
      const addrM = t.match(_EVG_ADDR);
      return _evgApplyAutofix([_extractEvergy(t, acct, addrM?.[1]?.trim() || null)])[0];
    },
  },
  // ── Constellation NewEnergy (Gas Supplier) ─────────────────────────────
  // Handles consolidated multi-account / multi-site Constellation invoices.
  // Must appear BEFORE the Gas Utility rule because Constellation invoices
  // contain "MMBtu", "Invoice", and natural gas keywords that would otherwise
  // trip the Gas Utility broadened detector.
  {
    name: 'Constellation NewEnergy (Gas Supplier)',
    detect: (t) => /constellation/i.test(t) || /account\s*id:\s*bg-\d+/i.test(t),
    extractAll: function (t) {
      // ── Level 1: identify unique invoice boundaries by Invoice Number ──
      // Root-cause fix (2026-06-02): the previous approach split on every
      // "Invoice Date:" occurrence, which fires on every page header (173 times
      // for a 166-page PDF) and breaks each site block mid-way across its two
      // physical pages. Result: TotalCurrentCharges from page N+1 landed in the
      // wrong (previous) site's chunk, causing 355 duplicate bills with wrong
      // totals and wrong account numbers.
      //
      // New strategy: find the FIRST occurrence of each unique Invoice Number.
      // Every Constellation monthly invoice has a distinct Invoice Number, so
      // this creates exactly one chunk per monthly invoice regardless of how
      // many times the page header repeats "Invoice Date:".
      const _invNumRe = /Invoice\s+Number:\s*(\d+)/gi;
      const _invBoundaries = []; // [{invoiceNum, startIdx}] sorted by startIdx
      const _seenInvoiceNums = new Set();
      let _im;
      while ((_im = _invNumRe.exec(t)) !== null) {
        const invNum = _im[1];
        if (!_seenInvoiceNums.has(invNum)) {
          _seenInvoiceNums.add(invNum);
          // Walk back to the "Invoice Date:" that precedes this Invoice Number
          // (within 500 chars). If not found, use the Invoice Number position itself.
          const searchBack = Math.max(0, _im.index - 500);
          const prefix = t.slice(searchBack, _im.index);
          const _allDates = [...prefix.matchAll(/Invoice\s+Date:\s*\d{2}\/\d{2}\/\d{2}/gi)];
          const _lastDate = _allDates.length ? _allDates[_allDates.length - 1] : null;
          const startIdx = _lastDate ? searchBack + _lastDate.index : _im.index;
          _invBoundaries.push({ invoiceNum: invNum, startIdx });
        }
      }
      // Fallback: if no Invoice Number markers found, treat entire text as one invoice
      if (_invBoundaries.length === 0) _invBoundaries.push({ invoiceNum: '', startIdx: 0 });
      _invBoundaries.sort((a, b) => a.startIdx - b.startIdx);

      // Slice the full text into per-invoice chunks using the identified boundaries
      const invoices = _invBoundaries.map((b, i) => {
        const end = i + 1 < _invBoundaries.length ? _invBoundaries[i + 1].startIdx : t.length;
        return t.slice(b.startIdx, end);
      });
      // Prepend any preamble text (before the first invoice boundary) to the first invoice
      if (_invBoundaries[0].startIdx > 0) {
        invoices[0] = t.slice(0, _invBoundaries[0].startIdx) + invoices[0];
      }

      const results = [];
      const _knownIds = _constKnownCustIds(t);
      for (const invText of invoices) {
        if (!invText.trim()) continue;

        // ── Level 2: split each invoice into per-site blocks ──
        // Each site starts with "Service for Mon-YYYY" line.
        const siteChunks = invText.split(/(?=Service\s+for\s+[A-Z][a-z]{2,}-\d{4})/i);
        // Guard: if the invoice text has no "Service for" at all, try extracting
        // it as a single site block (may be an invoice header-only chunk).
        if (siteChunks.length <= 1) {
          const bill = this.extract(invText);
          if (bill && !bill._skipRecord) results.push(bill);
          continue;
        }

        // The first chunk may be invoice-level header text before any site block.
        // Carry the invoice header forward into each site chunk so extract() can
        // read InvoiceDate, AccountID, etc. from the per-site context.
        const invoiceHeader = siteChunks[0];
        // Architecture note: In Constellation PDFs each site block spans two physical
        // pages. The Customer ID and LDC Account for site N appear at the END of the
        // text before site N's "Service for" line — i.e., at the END of siteChunks[N-1].
        // Prepending invoiceHeader (which has site 1's Customer ID) to all chunks
        // causes extract() to always return site 1's Customer ID for sites 2-14.
        // Fix: for each chunk i, the identity window runs from the end of the last
        // "Total Current Site Charges" line before chunk i up to the start of chunk i.
        // A normal invoice has one section per site, so this is the previous site's tail.
        // A correction invoice has many sections per site and one id header before them all,
        // so a fixed 600-char tail missed it (15 bills read ID-UNREAD, 2026-10-08).
        // The previous site's Total line still bounds the window, so a site with no id of
        // its own stays unread and never borrows the previous site's id (item 62a38985).
        let _prefixLen = 0; // chars of invText before chunk i
        for (let i = 1; i < siteChunks.length; i++) {
          _prefixLen += siteChunks[i - 1].length;
          const prefix = invText.slice(0, _prefixLen);
          let blockStart = 0;
          for (const s of prefix.matchAll(/Total\s+Current\s+Site\s+Charges[^\n]*/gi))
            blockStart = s.index + s[0].length;
          // The window starts inside the invoice header only for the first block; later blocks
          // get the header prepended (Invoice Date / BG Account) and the id search skips it.
          const inHeader = blockStart < invoiceHeader.length;
          const identityPortion = inHeader ? prefix.slice(blockStart) : invoiceHeader + '\n' + prefix.slice(blockStart);
          const idFrom = inHeader ? 0 : invoiceHeader.length + 1;
          const siteText = identityPortion + '\n' + siteChunks[i];
          const bill = this.extract(siteText, identityPortion.length, {
            knownIds: _knownIds,
            idFrom,
            siteNo: i,
          });
          if (bill && !bill._skipRecord) results.push(bill);
        }
      }
      // C3 fix: deduplicate amendment/reversal pages.
      // A correction invoice (e.g. June 2025, 46 pages) repeats "Service for Mon-YYYY"
      // for prior months, producing duplicate (AccountNumber, BillingPeriodStart) pairs.
      // Keep the LAST occurrence — the correction supersedes the original.
      const dedupedResults = [];
      if (results.length > 0) {
        const seenKey = new Map(); // key → index in dedupedResults
        for (const bill of results) {
          // Unreadable-id rows get their own key (never collide with, or overwrite, another site).
          // Readable ids go through the one normalizer.
          const key = bill._acctIdUnread
            ? 'UNREAD|' + bill.AccountNumber + '|' + (bill.BillingPeriodStart || '')
            : (_constNormCustId(bill.AccountNumber) || bill.AccountNumber || '') +
              '|' +
              (bill.BillingPeriodStart || '');
          if (seenKey.has(key)) {
            // Replace the earlier duplicate with this later one
            dedupedResults[seenKey.get(key)] = bill;
          } else {
            seenKey.set(key, dedupedResults.length);
            dedupedResults.push(bill);
          }
        }
      }
      return dedupedResults.length > 0 ? dedupedResults : [this.extract(t)];
    },
    extract: function (t, identityBoundary, idOpts) {
      idOpts = idOpts || {};
      // ── Number cleaning helper ──
      // Remove commas, handle "$" prefix, handle bare ":" misread as "." in OCR.
      const fixNum = (s) => {
        if (!s) return null;
        return s.replace(/,/g, '').replace(/(\d):(\d)/, '$1.$2');
      };

      // ── Identity search window (2026-09-16 fix, item 62a38985) ──
      // identityBoundary (when passed by extractAll) marks the end of
      // invoiceHeader+prevTail — the ONLY region that can legitimately hold
      // THIS site's own Customer ID / LDC Account / address. siteChunks[i]
      // (everything after the boundary) holds this site's own charges PLUS
      // the NEXT site's leaked trailing identity header, so identity fields
      // must never search past the boundary. Money fields (Total/usage,
      // below) search ONLY this site's own text (everything after the
      // boundary). prevTail holds the PREVIOUS site's "Total Current Site
      // Charges" and MMBtu lines, so a first-match over the full text pairs
      // this site's account with the previous site's money (item 62a38985,
      // failed verification 2026-10-05 on real OCR).
      const _identityText =
        typeof identityBoundary === 'number' && identityBoundary >= 0 && identityBoundary <= t.length
          ? t.slice(0, identityBoundary)
          : t;
      const _siteOwnText =
        typeof identityBoundary === 'number' && identityBoundary >= 0 && identityBoundary <= t.length
          ? t.slice(identityBoundary)
          : t;

      // ── AccountNumber ──
      // Priority: Customer ID (unique per building) > LDC Account (shared across
      // all Client E campus buildings) > BG Account ID (invoice-level only).
      //
      // C2 fix: Use Customer ID (RG-XXXXXX) as the per-building unique key.
      // All 14 Client E buildings share the same LDC Account (<REDACTED-ACCT-SEG1> <REDACTED-ACCT-SEG2> <REDACTED-ACCT-SEG3>),
      // so LDC Account alone cannot distinguish buildings. Customer ID is unique per
      // building and appears in every site block. Format varies: "RG-<REDACTED-ACCT>" (with
      // dash) or "RG<REDACTED-ACCT>" (no dash, OCR misread on some pages) — normalize by
      // keeping the raw match and stripping non-alphanumeric chars after "RG".
      //
      // IMPORTANT: the siteText passed to extract() is structured as:
      //   invoiceHeader (has site 1's Customer ID) + prevTail (has THIS site's Customer ID) + site charges
      // We must use the LAST Customer ID found in the text, not the first.
      const _idText = _identityText.slice(idOpts.idFrom || 0);
      const _custIdAll = [..._idText.matchAll(_CONST_CUST_ID_RE)];
      const custIdM = _custIdAll.length > 0 ? _custIdAll[_custIdAll.length - 1] : null;
      // Site split with no readable id in this site's own window: never use the header's id
      // (it is site 1's) and never the shared LDC account. Mark the bill (_acctIdUnread) so it
      // stays out of dedup collisions and the bill review flags it.
      const _idUnread = typeof identityBoundary === 'number' && !custIdM;
      // C1 fix: capture full multi-segment LDC Account (e.g. "<REDACTED-ACCT-SEG1> <REDACTED-ACCT-SEG2> <REDACTED-ACCT-SEG3>").
      // Old regex ([0-9]+) stopped at first space, capturing only "<REDACTED-ACCT-SEG1>".
      // New pattern allows digits + spaces up to 30 chars, then trim trailing spaces.
      // Similarly use the LAST match to get the per-site LDC Account (not the header's).
      const _ldcAll = [..._identityText.matchAll(/LDC\s*Account:\s*([0-9][0-9 ]{5,30})/gi)];
      const ldcM = _ldcAll.length > 0 ? _ldcAll[_ldcAll.length - 1] : null;
      const bgM = t.match(/Account\s*ID:\s*(BG-\d+)/i);
      const AccountNumber = _idUnread
        ? 'ID-UNREAD-site' + (idOpts.siteNo || 0)
        : (custIdM ? _constNormCustId(custIdM[1], idOpts.knownIds, _constAddrBefore(_idText, custIdM.index)) : null) ||
          (ldcM ? ldcM[1].trim() : null) ||
          (bgM ? bgM[1] : null);

      // Guard: no usable account number means we can't identify this block.
      if (!AccountNumber) {
        return {
          UtilityCompany: 'Constellation',
          Commodity: 'Gas',
          _skipRecord: true,
          _lowConfidence: true,
          _reason: 'No AccountNumber found (no LDC Account or Account ID)',
          commodity: 'gas',
          _utilityName: 'Constellation',
        };
      }

      // ── ServiceAddress ──
      // Constellation site blocks look like:
      //   "Example Customer - 00000X0000"
      //   "123 Main St, Baldwin City, KS 66006-0000"
      // Capture the street line that follows the "Name - SiteID" line.
      //
      // C4 fix: siteText = invoiceHeader + prevTail + siteChunks[i]. The invoiceHeader
      // contains the invoice-level billing address (e.g. "<REDACTED-ADDR>") which appears
      // before the current site's own address. Searching the full siteText with /im
      // always matched the header's address, giving all 14 sites the same address.
      //
      // 2026-09-16 fix (item 62a38985): address search is now restricted to
      // _identityText (invoiceHeader + prevTail, never siteChunks[i] — see note above
      // AccountNumber). Within that window, take the LAST match (closest to the
      // boundary) so an invoice-level billing address earlier in the header does not
      // win over the current site's own address sitting at the end of prevTail.
      // Same rule and same anchor as the id path: the address printed just before THIS bill's own
      // Customer ID line (the window cut must not include that line, so anchor at its start).
      const ServiceAddress = _constAddrBefore(_idText, custIdM ? custIdM.index : _idText.length);

      // ── BillingPeriod ──
      // "Service for Dec-2024 - Actual" → month name + 4-digit year
      const svcM = _siteOwnText.match(/Service\s+for\s+([A-Z][a-z]{2,})-(\d{4})/i);
      let BillingPeriodStart = null;
      let BillingPeriodEnd = null;
      if (svcM) {
        const MONTH_MAP = {
          jan: 0,
          feb: 1,
          mar: 2,
          apr: 3,
          may: 4,
          jun: 5,
          jul: 6,
          aug: 7,
          sep: 8,
          oct: 9,
          nov: 10,
          dec: 11,
        };
        const monthName = svcM[1].toLowerCase().slice(0, 3);
        const year = parseInt(svcM[2], 10);
        const mo = MONTH_MAP[monthName];
        if (mo !== undefined && !isNaN(year)) {
          // Start = first day of month
          const startD = new Date(year, mo, 1);
          // End = last day of month (day 0 of next month)
          const endD = new Date(year, mo + 1, 0);
          const pad = (n) => String(n).padStart(2, '0');
          BillingPeriodStart = pad(startD.getMonth() + 1) + '/' + pad(startD.getDate()) + '/' + startD.getFullYear();
          BillingPeriodEnd = pad(endD.getMonth() + 1) + '/' + pad(endD.getDate()) + '/' + endD.getFullYear();
        }
      }

      // ── NaturalGasTherms ──
      // Constellation invoices report usage in MMBtu. 1 MMBtu = 10 therms exactly.
      //
      // BUG FIX (2026-06-09): The previous code did matchAll(/([\d.]+)\s*MMBtu/gi)
      // and SUMMED every occurrence. On a Constellation bill, the same quantity
      // appears on 3 lines (e.g. 65 MMBtu each):
      //   - Incremental Costs     65.00 MMBtu  $4.08070  $265.25   ← actual usage
      //   - Subtotal Gas Supply   65.00 MMBtu             $265.25   ← restatement
      //   - CRM Charge            65.00 MMBtu  $0.00720    $0.47   ← restatement
      // Summing gave 195 MMBtu = 1,950 therms instead of 650.
      //
      // Fix: read usage from ONE authoritative line using a priority cascade:
      //   1. "Incremental Costs" line — carries a $/MMBtu rate; this is the actual
      //      supply charge and is always present on real Constellation invoices.
      //   2. "Subtotal Gas Supply Charges" line — fallback if OCR missed IC line.
      // Never fall back to summing all MMBtu occurrences (that is the root-cause bug).
      let NaturalGasTherms = null;
      const _icM = _siteOwnText.match(/Incremental\s+Costs[^\n]{0,90}?([\d,]+\.?\d*)\s*MMBt[uUyY]/i);
      const _subtotalM = _siteOwnText.match(
        /Subtotal\s+Gas\s+Supply\s+Charges[^\n]{0,90}?([\d,]+\.?\d*)\s*MMBt[uUyY]/i,
      );
      const _mmBtuRaw = _icM ? _icM[1] : _subtotalM ? _subtotalM[1] : null;
      if (_mmBtuRaw) {
        const mmBtuVal = parseFloat(_mmBtuRaw.replace(/,/g, ''));
        if (!isNaN(mmBtuVal) && mmBtuVal > 0) {
          // Round to 2 decimal places to avoid floating-point noise.
          NaturalGasTherms = String(Math.round(convertUnit(mmBtuVal, 'MMBtu', 'Therms', 'Gas') * 100) / 100);
        }
      }

      // ── TotalCurrentCharges ──
      // Prefer per-site "Total Current Site Charges $NNN.NN".
      // Fallback: invoice-level "Total New Charges $NNN.NN" or "Total Amount Due $NNN.NN".
      const siteChargeM = _siteOwnText.match(/Total\s+Current\s+Site\s+Charges\s*\$?([\d,]+\.\d{2})/i);
      // Invoice-level totals are a fallback ONLY for a single-block extract. In a
      // multi-site split (identityBoundary given) they are the whole invoice's total
      // (repeated in every page header), so stamping one on a site with no printed
      // site total gives that site the invoice's dollars.
      const _isSiteSplit = typeof identityBoundary === 'number';
      const newChargeM = _isSiteSplit ? null : _siteOwnText.match(/Total\s+New\s+Charges\s*\$?([\d,]+\.\d{2})/i);
      const amtDueM = _isSiteSplit ? null : _siteOwnText.match(/Total\s+Amount\s+Due\s*\$?([\d,]+\.\d{2})/i);
      const rawTotal = siteChargeM ? siteChargeM[1] : newChargeM ? newChargeM[1] : amtDueM ? amtDueM[1] : null;
      const TotalCurrentCharges = fixNum(rawTotal);
      const TotalAmountDue = TotalCurrentCharges;

      // ── GasCharge ──
      // Printed "Subtotal Gas Supply Charges ... $NNN.NN" (supply line only;
      // delivery/other charges are separate lines, see item abb69e07).
      const _gasChargeM = _siteOwnText.match(/Subtotal\s+Gas\s+Supply\s+Charges[^\n]*?\$\s*([\d,]+\.\d{2})/i);
      const GasCharge = _gasChargeM ? fixNum(_gasChargeM[1]) : null;

      // ── StatementDate ──
      // "Invoice Date: 01/16/25" — two-digit year
      const invDateM = t.match(/Invoice\s+Date:\s*(\d{2}\/\d{2}\/\d{2})/i);
      let StatementDate = null;
      if (invDateM) {
        // Normalize two-digit year to four-digit (20YY).
        const parts = invDateM[1].split('/');
        StatementDate = parts[0] + '/' + parts[1] + '/20' + parts[2];
      }

      // ── Validity guard ──
      // A bill is valid if it has AccountNumber + a billing period + a total.
      const hasMinFields = AccountNumber && (BillingPeriodStart || BillingPeriodEnd) && TotalCurrentCharges;
      if (!hasMinFields) {
        return {
          UtilityCompany: 'Constellation',
          Commodity: 'Gas',
          AccountNumber,
          BillingPeriodStart,
          BillingPeriodEnd,
          TotalCurrentCharges,
          TotalAmountDue,
          StatementDate,
          ServiceAddress,
          NaturalGasTherms,
          _skipRecord: true,
          _lowConfidence: true,
          _reason: 'Missing required fields (AccountNumber + period + total)',
          commodity: 'gas',
          _utilityName: 'Constellation',
          _acctIdUnread: _idUnread,
        };
      }

      return {
        UtilityCompany: 'Constellation',
        Commodity: 'Gas',
        AccountNumber,
        ServiceAddress,
        BillingPeriodStart,
        BillingPeriodEnd,
        StatementDate,
        NaturalGasTherms,
        NaturalGasCCF: null,
        GasCharge,
        CustomerCharge: null,
        TotalCurrentCharges,
        TotalAmountDue,
        commodity: 'gas',
        _utilityName: 'Constellation',
        _acctIdUnread: _idUnread,
      };
    },
    _hasKeyField: function (extracted) {
      return !!(
        extracted.AccountNumber &&
        (extracted.BillingPeriodStart || extracted.BillingPeriodEnd) &&
        extracted.TotalCurrentCharges
      );
    },
  },
  // ── End Constellation NewEnergy ─────────────────────────────────────────
  // ── WRE (Gas Supplier — multi-site district account) ───────
  // One consolidated invoice covers 10 service addresses.
  // extractAll() splits into per-building records; aggregate totals are
  // cross-checked but not saved as a separate record.
  // Usage unit: MMbtu (NOT Therms). Rate: $/MMbtu.
  // Billing period: derived from "Production Month" (calendar month).
  // Must appear BEFORE the Gas Utility (Spire/KGS/Atmos) rule because
  // that rule's broadened detector matches "Natural Gas Invoice" + "invoice".
  {
    name: 'Wood River Energy',
    detect: (t) =>
      /woodriverenergy\.com/i.test(t) ||
      /ar@woodriverenergy/i.test(t) ||
      (/WoodRiver\s*Energy/i.test(t) && /Natural\s+Gas\s+Invoice/i.test(t)) ||
      (/Production\s+Month/i.test(t) &&
        /Acct\/Meter/i.test(t) &&
        /Sub-?Total/i.test(t) &&
        /Total\s+Current\s+Charges/i.test(t)),
    extractAll: function (t) {
      // ── Invoice-level header fields ──
      const invNumM = t.match(/Invoice\s*#[\s:]*(\d{5,7})/i);
      const InvoiceNumber = invNumM ? invNumM[1] : null;
      const custNumM = t.match(/Customer\s*#[\s:]*(\d+)/i);
      const CustomerNumber = custNumM ? custNumM[1] : null;
      const billDateM = t.match(/Bill\s*Date[\s:]*(\d{2}\/\d{2}\/\d{4})/i);
      const BillDate = billDateM ? billDateM[1] : null;

      // Fix (fix/wre-building-name-match, 2026-09-15): CustomerName — the
      // district/customer display name ("Client C ISD 230") that WRE
      // prints on the line right after "Customer #: <number>", used ONLY by
      // findMeterMatch's building-name fallback (bill-analysis.js) to scope
      // its candidate buildings to the invoice's own district and avoid a
      // cross-district name collision (e.g. Client A USD #416 also has its
      // own "High School"/"Middle School" buildings). Never used for
      // anything else — no existing consumer reads CustomerName from a WRE
      // bill, so this is purely additive. The name and the "Invoice #:"
      // label are OCR'd onto the SAME line in this two-column pdftotext
      // dump, separated by the wide gap pdftotext uses for column
      // positioning ("Client C ISD 230 <lots of spaces> Ioice #: ..."),
      // so the name is captured as the text before the first 2+-space gap
      // on the line immediately following the "Customer #:" label line.
      let CustomerName = null;
      {
        const _lines = t.split(/\r?\n/);
        for (let _i = 0; _i < _lines.length; _i++) {
          if (!/Customer\s*#/i.test(_lines[_i])) continue;
          for (let _j = _i + 1; _j < Math.min(_i + 3, _lines.length); _j++) {
            const _line = _lines[_j];
            if (!_line || !_line.trim()) continue;
            const _m = _line.match(/^\s*([A-Za-z][A-Za-z0-9.,'&#-]*(?:\s[A-Za-z0-9.,'&#-]+)*?)\s{2,}/);
            if (_m && _m[1] && _m[1].trim().length >= 3) {
              CustomerName = _m[1].trim();
              break;
            }
            // Fix (companion to 8ad232c1/b0b40258/15da4714 cluster,
            // 2026-09-17): one sampled OCR pass (Inv C) joined the two
            // columns with a SINGLE space instead of the usual wide gap
            // ("Client C District A Invoice #: 478203"), so the 2+-space
            // rule above never matches and CustomerName stays null for the
            // whole invoice. Fall back to cutting at the "Invoice #:" /
            // "Ioice #:" label text itself (present, if garbled, on every
            // sampled fixture) instead of requiring a wide gap. Verified
            // against all 4 real sampled WRE fixtures (still captures the 3
            // that already worked, now also captures 478203) and against
            // real non-WRE fixtures (MFA propane, Utility E, City of
            // Client A gas) with zero false captures — moot in practice
            // since this whole extractor only runs after the WRE-specific
            // `detect()` gate, but checked directly regardless.
            const _m2 = _line.match(
              /^\s*([A-Za-z][A-Za-z0-9.,'&#-]*(?:\s[A-Za-z0-9.,'&#-]+)*?)\s+(?:Invoice|Ioice)\b/i,
            );
            if (_m2 && _m2[1] && _m2[1].trim().length >= 3) {
              CustomerName = _m2[1].trim();
              break;
            }
          }
          break;
        }
      }

      // ProductionMonth: the label and value appear on SEPARATE lines in pdftotext.
      // Label line: "Customer #: Invoice #: Production Month: Acct Rep: Bill Date: Pmt Due Date:"
      // Value line: customer number, invoice number, month and year, account rep name, bill date, due date
      // Strategy: look for the data line that contains a month name + 4-digit year,
      // which appears on the line immediately after the label line (or within 3 lines).
      let ProductionMonth = null;
      {
        const _lines = t.split(/\r?\n/);
        // Fix (2026-09-06, WRE billing-period false-null bug): the inline regex used to
        // accept ANY alphabetic token before the year (e.g. OCR-garbled "Mary 2025" on
        // Inv B's page-1 pass), which then failed the WRE_MONTH_MAP lookup below and
        // left BillingPeriodStart/End null for all 10 sites. monthRe (restricted to real
        // month names) is now defined up front and used to VALIDATE the inline capture —
        // an invalid token is rejected and we fall through to the line scan below, which
        // can recover a clean month name elsewhere in the OCR text (WRE repeats the
        // "Production Month" header on every invoice page; a later page's OCR pass — e.g.
        // page 2's "Production Month: May 2025" — can read it correctly even when an
        // earlier page's pass garbled it).
        const monthRe =
          /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})\b/i;
        // First try: inline match (some OCR may join label+value on one line)
        const pmInlineM = t.match(/Production\s+Month[\s:]*([A-Za-z]+\s+\d{4})/i);
        if (pmInlineM && monthRe.test(pmInlineM[1])) {
          ProductionMonth = pmInlineM[1];
        } else {
          // Line scan: find each "Production Month" label line, then check that line
          // ITSELF first (OCR commonly joins label+value on one line, as above) and then
          // the next few lines (pdftotext commonly puts label+value on separate lines)
          // for a real month name followed by a 4-digit year. Keeps trying subsequent
          // "Production Month" occurrences (multi-page invoices repeat the header) until
          // a valid month is found.
          for (let _i = 0; _i < _lines.length && !ProductionMonth; _i++) {
            if (/Production\s+Month/i.test(_lines[_i])) {
              for (let _j = _i; _j < Math.min(_i + 5, _lines.length); _j++) {
                const _mM = _lines[_j].match(monthRe);
                if (_mM) {
                  ProductionMonth = _mM[1] + ' ' + _mM[2];
                  break;
                }
              }
            }
          }
        }
      }

      // ── Billing period from Production Month ──
      // "November 2025" → BillingPeriodStart = 11/01/2025, BillingPeriodEnd = 11/30/2025
      let BillingPeriodStart = null;
      let BillingPeriodEnd = null;
      if (ProductionMonth) {
        const WRE_MONTH_MAP = {
          january: 0,
          february: 1,
          march: 2,
          april: 3,
          may: 4,
          june: 5,
          july: 6,
          august: 7,
          september: 8,
          october: 9,
          november: 10,
          december: 11,
          jan: 0,
          feb: 1,
          mar: 2,
          apr: 3,
          jun: 5,
          jul: 6,
          aug: 7,
          sep: 8,
          oct: 9,
          nov: 10,
          dec: 11,
        };
        const parts = ProductionMonth.trim().split(/\s+/);
        const monthKey = (parts[0] || '').toLowerCase();
        const year = parseInt(parts[1], 10);
        const mo = WRE_MONTH_MAP[monthKey];
        if (mo !== undefined && !isNaN(year)) {
          const pad = (n) => String(n).padStart(2, '0');
          const startD = new Date(year, mo, 1);
          const endD = new Date(year, mo + 1, 0); // day 0 = last day of month
          BillingPeriodStart = pad(startD.getMonth() + 1) + '/' + pad(startD.getDate()) + '/' + startD.getFullYear();
          BillingPeriodEnd = pad(endD.getMonth() + 1) + '/' + pad(endD.getDate()) + '/' + endD.getFullYear();
        }
      }

      // ── OCR dollar restoration helper ──
      // Tesseract reads "$6,474.51" as "$6.474.51" (comma→period corruption).
      // Detect the double-period thousands pattern (\d{1,3}.\d{3}.\d{2}) and
      // restore the first period to a comma.  Apply ONLY to dollar strings, never MMbtu.
      function _wreFixOcrDollar(raw) {
        if (!raw) return raw;
        return raw.replace(/^(\d{1,3})\.(\d{3})\.(\d{2})$/, '$1,$2.$3');
      }

      // ── Invoice-level summary totals (page 2) ──
      // In pdftotext output the label line and value lines are SEPARATE:
      //   Label: "Total Natural Gas: Total Fees: Total Tax: Total Current Charges:"
      //   MMbtu value line: "Mmbtu 1,308.52"
      //   Summary $ line: "$5,475.06 $0.00 $0.00"   followed by "$5,475.06"
      // Strategy: find the label line, then scan the next few lines for values.
      // Fallback: try inline match (works for OCR that may join label+value).
      // Fix 3: OCR invoices produce "$25.410.37" for "$25,410.37" — restore via
      // _wreFixOcrDollar before storing summaryTotalCC.
      let summaryMMbtu = null;
      let summaryTotalCC = null;
      {
        const _sumLines = t.split(/\r?\n/);
        // Inline fallback first — match the longest plausible dollar string
        // (allow up to 2 periods so we can capture the OCR-corrupted form too)
        // Fix (2026-09-18, WRE usage-capture sweep, TASK 6): the old `[\s:]*`
        // gate between the label and the value tolerated whitespace/colon ONLY —
        // verified failure: "Total Natural Gas:    TEE    1223    $3,657.31"
        // (a garbled token, "TEE", sits between the label and the number on this
        // OCR pass). Tolerate one short (2-6 letter) garbled word before the
        // digit group; a direct label->digits shape (no garbled word) still
        // matches unchanged since the group is optional.
        const inlineMMbtu = t.match(/Total\s+Natural\s+Gas\s*:?\s*(?:[A-Za-z]{2,6}\s+)?([\d,]+\.?\d*)/i);
        if (inlineMMbtu && /\d/.test(inlineMMbtu[1])) {
          summaryMMbtu = parseFloat(inlineMMbtu[1].replace(/,/g, ''));
        }
        // Capture up to "D.DDD.DD" (OCR-corrupted) or "D,DDD.DD" (clean)
        const inlineCC = t.match(/Total\s+Current\s+Charges[\s:$]*([\d,]+\.[\d.]{4,7})/i);
        if (inlineCC)
          summaryTotalCC = _wreFixOcrDollar(
            inlineCC[1].replace(/,/g, '').replace(/^(\d+)\.(\d{3})\.(\d{2})$/, '$1,$2.$3'),
          );

        // Two-line extraction: find the totals label line and look ahead
        for (let _i = 0; _i < _sumLines.length; _i++) {
          if (/Total\s+Natural\s+Gas/i.test(_sumLines[_i])) {
            for (let _j = _i + 1; _j < Math.min(_i + 8, _sumLines.length); _j++) {
              const _ln = _sumLines[_j].trim();
              // "Mmbtu 1,308.52" or "1,308.52" pattern
              if (!summaryMMbtu) {
                const _mM = _ln.match(/(?:Mmbtu\s+)?([\d,]+\.\d+)/i);
                if (_mM && !/^\s*Fuel/i.test(_ln) && !/^\s*\$/.test(_ln)) {
                  const _v = parseFloat(_mM[1].replace(/,/g, ''));
                  if (_v > 100) {
                    summaryMMbtu = _v;
                  } // sanity: total MMbtu > 100
                }
              }
              // "$5,475.06 $0.00 $0.00" — first dollar value is total CC
              if (!summaryTotalCC) {
                const _dM = _ln.match(/^\s*\$([\d,.]+\.\d{2})\s+\$0\.00/);
                if (_dM) {
                  summaryTotalCC = _wreFixOcrDollar(_dM[1].replace(/,/g, ''));
                }
              }
              // Standalone "$5,475.06" line (repeated total line)
              if (!summaryTotalCC) {
                const _sM = _ln.match(/^\s*\$([\d,.]+\.\d{2})\s*$/);
                if (_sM) {
                  summaryTotalCC = _wreFixOcrDollar(_sM[1].replace(/,/g, ''));
                }
              }
            }
            // Fix (2026-09-18, WRE usage-capture sweep, TASK 6, third fallback
            // tier): on some OCR passes the label AND both values land on the
            // SAME line (e.g. "Total Natural Gas:    TEE    1223    $3,657.31"),
            // which the two-line scan above never looks at (it only scans lines
            // AFTER the label) and the line-initial `^\s*\$` patterns above don't
            // match (the dollar value is mid-line, not line-initial). Search the
            // label line itself for a dollar value, non-line-anchored, as a last
            // resort. This is the field that actually matters here — the summary
            // MMbtu is informational/cross-check-only (see doc comment above),
            // but recovering the dollar total lets the existing per-site-sum-vs-
            // invoice-total cross-check run instead of comparing against null.
            if (!summaryTotalCC) {
              const _sameLineCCs = _sumLines[_i].match(/\$([\d,]+\.\d{2})/g);
              if (_sameLineCCs && _sameLineCCs.length) {
                summaryTotalCC = _wreFixOcrDollar(
                  _sameLineCCs[_sameLineCCs.length - 1].replace(/^\$/, '').replace(/,/g, ''),
                );
              }
            }
            break;
          }
        }
        // Item 985847a7: the first pattern above needs 4 or more characters after the
        // decimal point, so a clean total with the usual 2 decimals ("$5,475.06") never matched
        // it. Last resort, after the two-line scan: when nothing else found the total, take the
        // plain 2-decimal value after the label (never replaces a value already found).
        if (!summaryTotalCC) {
          const plainCC = t.match(/Total\s+Current\s+Charges[\s:$£]*([\d,]+\.\d{2})(?!\d)/i);
          if (plainCC) summaryTotalCC = plainCC[1].replace(/,/g, '');
        }
      }

      // ── Block-based per-site extraction ──
      // Both embedded-text and OCR invoices place the Service Address label,
      // building name, and Acct/Meter value on the SAME line:
      //   "Service Address: BofE - <REDACTED-ADDR> Acct/Meter: <REDACTED-METER>"
      // Each site ends with a Sub-Total line:
      //   "Sub-Total:   13.49   0.13   $56.45"
      // The first number after "Sub-Total:" is the MMbtu; the last dollar value
      // is the site charge.  OCR invoices may corrupt thousands commas to periods
      // in dollar amounts (e.g. $1.058.61 → should be $1,058.61) — restored below.
      //
      // The Pine Run site straddles a page break: its "Service Address:" line
      // is the last line of page 1, and the city line + item rows + Sub-Total all
      // appear on page 2.  Because we key off "Service Address:" to OPEN a block
      // and off "Sub-Total:" to CLOSE it, the page break is transparent.
      //
      // Stop at "Total Natural Gas:" to avoid collecting the summary sub-total.

      // ── 5. Special Weather Event detection ──
      const hasSWEGlobal = /Special\s+Weather\s+Event/i.test(t);

      // ── Block parser ──
      // Fix (2026-07-22, WRE per-site OCR consensus): factored the parsing
      // loop into a function of `text` (was inline against `t` only) so it can be
      // re-run against ALTERNATE OCR passes below to recover sites the PRIMARY
      // (highest-scoring) pass garbled. See the consensus merge step after
      // `siteBlocks` is built. Behavior against `t` alone is unchanged.
      // Fix (2026-10-08, WRE scanned-invoice sites): scanned invoices (Sep/Oct 2025) lose
      // the right-hand $ columns, so a site has Mmbtu + Fuel but no charge. WRE prints its
      // own formula: charge = (Mmbtu + Fuel) x Rate (verified on the Jan 2026 invoice, see
      // the Trigger-line comments). The Index rate is one price for the whole invoice, so
      // the most common Index rate across the sites (at least 2 agree) is used - one
      // misread rate ("$3.1800" for 3.19) cannot change a site. Only sites with Index and
      // no Trigger/Special Weather row are rebuilt, only from a Mmbtu and Fuel pair (Sub-Total
      // row first, then Index row) where Fuel is 0.5% to 4% of Mmbtu (a misread digit fails this). Marked
      // _chargeRebuilt so it is never shown as a printed value.
      function _wreRebuildMissingCharges(blocks) {
        const _cnt = {};
        for (const b of blocks) {
          const r = b.indexRate != null ? parseFloat(b.indexRate) : NaN;
          if (r > 0 && r < 100) _cnt[r.toFixed(4)] = (_cnt[r.toFixed(4)] || 0) + 1;
        }
        const _top = Object.entries(_cnt).sort((a, b) => b[1] - a[1])[0];
        if (!_top || _top[1] < 2) return;
        const _rate = parseFloat(_top[0]);
        for (const b of blocks) {
          if (b.dollar != null || b.indexCharge != null) continue;
          if (b.triggerCharge != null || b.triggerMMbtu != null || b.sweCharge != null || b.sweMMbtu != null) continue;
          let m = null;
          let f = null;
          for (const _m of [b.mmbtu, b.indexMMbtu]) {
            for (const _f of [b.subFuel, b.indexFuelMMbtu]) {
              if (m == null && _m != null && _f != null && _m > 0 && _f >= _m * 0.005 && _f <= _m * 0.04) {
                m = _m;
                f = _f;
              }
            }
          }
          if (m == null) continue;
          // The Index row and the Sub-Total row print the same Mmbtu. If both were read and
          // they disagree (other than a dropped decimal point), one is a misread digit and
          // nothing here says which: leave the site to the existing manual-review checks.
          // (A printed Mmbtu always has 2 decimals; an Index value with 3 is a misread, ignored.)
          const _idxPrinted =
            b.indexMMbtu != null && Math.abs(b.indexMMbtu * 100 - Math.round(b.indexMMbtu * 100)) < 1e-6;
          if (_idxPrinted && Math.abs(b.indexMMbtu - m) > 0.005 && Math.abs(b.indexMMbtu - m * 100) > 0.5) continue;
          b.indexMMbtu = m;
          b.indexFuelMMbtu = f;
          b.indexRate = _top[0];
          b.indexCharge = Math.round((m + f) * _rate * 100) / 100;
          b._chargeRebuilt = true;
        }
      }

      function _parseWRESiteBlocks(text) {
        const _lines = text.split(/\r?\n/);
        const blocks = []; // [{ServiceAddress, AccountNumber, MeterNumber, mmbtu, dollar}]
        // Item 5a5973d4: a site block is opened by its "Service Address:" line. When that
        // line is missing from the OCR text (page-1 footer, garbled), the site's component and
        // Sub-Total lines would otherwise be written INTO THE PREVIOUS site's block, which
        // overwrites its values and shifts every later site by one. A component or Sub-Total
        // line that arrives while the open block already has its Sub-Total belongs to a new
        // site: open an empty block for it (no address, no account, nothing guessed) so every
        // later site keeps its position.
        const _newBlock = (addr, acct, meter) => ({
          ServiceAddress: addr,
          AccountNumber: acct,
          MeterNumber: meter,
          mmbtu: null,
          dollar: null,
          triggerCharge: null,
          indexCharge: null,
          sweCharge: null,
          triggerMMbtu: null,
          indexMMbtu: null,
          sweMMbtu: null,
          // Fix (2026-09-23, WRE invoice-fields fix): "Fuel" column volumes,
          // captured alongside triggerMMbtu/indexMMbtu above (see the Trigger/
          // Index line parsers) so charge = (Mmbtu+Fuel) x Rate can be checked
          // using WRE's own printed formula instead of Mmbtu alone.
          triggerFuelMMbtu: null,
          indexFuelMMbtu: null,
          triggerRate: null,
          indexRate: null,
        });
        let _cur = null; // the currently-open site block object
        const _openStubIfClosed = () => {
          if (_cur && (_cur.mmbtu != null || _cur.dollar != null)) {
            _cur = _newBlock(null, null, null);
            _cur._stubBlock = true;
            blocks.push(_cur);
          }
        };
        let _inSites = false; // true once we pass the header section

        for (let i = 0; i < _lines.length; i++) {
          const ln = _lines[i];

          // Stop at invoice summary line
          if (/Total\s+Natural\s+Gas/i.test(ln)) break;
          // A charge row whose label printed marks its site: if its charge is never read, the Sub-Total is not
          // rebuilt from the other rows (the sum would leave a printed row out).
          if (_inSites && _cur && /^\s*Index\b/i.test(ln)) _cur._indexLineSeen = true;
          if (_inSites && _cur && /^\s*Trigger\b/i.test(ln)) _cur._trigLineSeen = true;

          // Detect "Service Address:" line — opens a new site block.
          // The building name and Acct/Meter appear on the SAME line in all formats.
          // Fix (2026-07-22, WRE May/Sep/Oct 2025 legibility): same punctuation-
          // corruption tolerance as the Sub-Total fix above — OCR misread this line's
          // colon as a period on Inv B's High Schl site ("Service Address.  High
          // Schl..."), which with the old strict-colon regex meant that site's block
          // never opened at all (not even a stub), silently shrinking the whole
          // downstream site array by one and shifting every later site's position.
          // Fix (f631c1f8, 2026-09-16): OCR also misreads the word "Address" itself
          // on real Client C invoices (verified on Inv A/452084: "Service
          // Addiness:" for 3 of that invoice's 10 sites) — the old literal-"Address"
          // anchor meant those sites' blocks never opened at all, so there was no
          // record for their AccountNumber to ever attach to. "Add\w*" keeps matching
          // clean "Address" (unchanged) while also accepting the corrupted variant.
          if (/Service\s+Add\w*\s*[:;,.]?/i.test(ln)) {
            _inSites = true;
            // Extract building name (text between "Service Address:" and "Acct/Meter:")
            // Fix (2026-07-28, gas-bill-ocr-extraction): the "Acct/Meter" LABEL's slash is
            // frequently misread by OCR — verified on Inv A (Apr 2025): "AcctUMeter",
            // "AcctMeter" (slash dropped entirely). The old regex required a literal "/" in
            // the label, so every site on that invoice silently lost its AccountNumber AND
            // MeterNumber even though the VALUE side ("NNNNNN/XNNNNNNX") read back fine —
            // only the label's punctuation was corrupted. Tolerate 0-2 stray characters
            // (U/1/l/I/|/./space/etc, OCR's common misreads of "/") between "Acct" and
            // "Meter" in the LABEL only; the VALUE separator below is unchanged.
            // Fix (f631c1f8, 2026-09-16): the "Acct" word itself is also frequently
            // misread beyond this tolerance — verified: "Aeocu Meter", "Accu Meter",
            // "Acti Meter", "Acc Meter" (real Client C Apr/May 2025 invoices). The
            // literal "Acct" requirement meant the LABEL never matched on any of these,
            // so AccountNumber capture failed even when the value itself was legible.
            // "Meter" is the one word that reads correctly in every sample seen, so
            // anchor on it and widen the preceding label to any short (2-8 letter)
            // garbled word instead of requiring literal "Acct".
            const _saM = ln.match(
              /Service\s+Add\w*\s*[:;,.]?\s*(.+?)\s+[A-Za-z]{2,8}[\s\/\\|Uu1IlL.,;:]{0,4}Meter\s*[:;,.]?\s*([\w\d][\w\d\-]{2,11})\/([\w\d\-]{3,15})/i,
            );
            let _addr, _acct, _meter;
            if (_saM) {
              _addr = _saM[1].trim();
              _acct = _saM[2].trim();
              _meter = _saM[3].trim();
            } else {
              // Fallback: primary acct/meter regex didn't match on this line (illegible
              // scan or non-slash-separated value). Fix (2026-09-06, WRE ServiceAddress
              // garbage bug): the old fallback captured `.+` to END OF LINE, which
              // swallowed the garbled "Acct/Meter: ..." tail INTO ServiceAddress (e.g.
              // "BofE - 101 E Sample St                    AcctMeter:  SE0TOMGO0T E1340"),
              // breaking the downstream address-based meter matcher (findMeterMatch,
              // bill-analysis.js). Bound the capture to stop before the "Acct...Meter"
              // label — same boundary the primary regex above already respects — via a
              // lookahead, so ServiceAddress holds only the clean site name/address even
              // when the account/meter VALUE is unreadable. Falls through to end-of-line
              // when no Acct/Meter label is present at all (unchanged from before).
              // Fix (f631c1f8, 2026-09-16): lookahead widened to the same "any short
              // word + Meter" label tolerance as the primary regex above, so a garbled
              // "Aeocu Meter:" label still stops ServiceAddress at the right boundary
              // instead of swallowing the whole illegible tail into the address field.
              const _saOnly = ln.match(
                /Service\s+Add\w*\s*[:;,.]?\s*(.+?)(?=\s+[A-Za-z]{2,8}[\s\/\\|Uu1IlL.,;:]{0,4}Meter\b|$)/i,
              );
              _addr = _saOnly ? _saOnly[1].trim() : null;
              _acct = null;
              _meter = null;
              // Fix (f631c1f8, 2026-09-16): the primary regex above requires a literal
              // "/" between the account and meter VALUES, but real garbled invoices
              // (e.g. "Aeocu Meter: S601 RTS ToC") drop that separator along with the
              // label punctuation — the value is still THERE in the OCR text, just not
              // splittable into distinct account/meter tokens. Capture the raw token(s)
              // after the "...Meter:" label as a best-effort AccountNumber rather than
              // leaving this site permanently null/unidentifiable. This is the same OCR
              // text already on the page, not invented data — it only ever helps
              // findMeterMatch's identity routing (bill-analysis.js) when it happens to
              // align with a stored meter's account/alias, and is harmless when it does
              // not (falls through to the existing address-based fallback there).
              const _rawAcctM = ln.match(/[A-Za-z]{2,8}[\s\/\\|Uu1IlL.,;:]{0,4}Meter\s*[:;,.]?\s*(.+)\s*$/i);
              if (_rawAcctM) {
                const _rawAcct = _rawAcctM[1].replace(/\s+/g, ' ').trim();
                if (_rawAcct.length >= 3) _acct = _rawAcct.slice(0, 30);
              }
            }
            // Fix (2026-07-22, per-site OCR consensus): push the block IMMEDIATELY on
            // open rather than only when a Sub-Total line later closes it. This keeps
            // every site's POSITION in `blocks` stable (the Nth "Service Address:" is
            // always blocks[N]) even when a site's Sub-Total/Index line is too OCR-
            // garbled to parse — previously such a site was silently omitted from
            // `blocks` entirely, which (a) shifted every later site's array index
            // (breaking any positional cross-pass comparison) and (b) meant the site's
            // charge was just gone with no trace, rather than present-but-null and
            // recoverable via the fallbacks below / the consensus merge that follows.
            _cur = _newBlock(_addr, _acct, _meter);
            blocks.push(_cur);
            continue;
          }

          // Inline Acct/Meter on a line after Service Address (safety fallback)
          // Fix (2026-07-28, gas-bill-ocr-extraction): same label-slash OCR tolerance as
          // the primary Service Address match above.
          // Fix (f631c1f8, 2026-09-16): same "Acct" word widened to any short garbled
          // label anchored on "Meter", plus a raw-value fallback when no "/" separator
          // is present — same reasoning as the primary Service Address match above.
          if (
            _inSites &&
            _cur &&
            !_cur.AccountNumber &&
            /[A-Za-z]{2,8}[\s\/\\|Uu1IlL.,;:]{0,4}Meter\s*[:;,.]?/i.test(ln)
          ) {
            const _amM = ln.match(
              /[A-Za-z]{2,8}[\s\/\\|Uu1IlL.,;:]{0,4}Meter\s*[:;,.]?\s*([\w\d][\w\d\-]{2,11})\/([\w\d\-]{3,15})/i,
            );
            if (_amM) {
              _cur.AccountNumber = _amM[1].trim();
              _cur.MeterNumber = _amM[2].trim();
            } else {
              const _rawAmM = ln.match(/[A-Za-z]{2,8}[\s\/\\|Uu1IlL.,;:]{0,4}Meter\s*[:;,.]?\s*(.+)\s*$/i);
              if (_rawAmM) {
                const _rawAcct = _rawAmM[1].replace(/\s+/g, ' ').trim();
                if (_rawAcct.length >= 3) _cur.AccountNumber = _rawAcct.slice(0, 30);
              }
            }
            continue;
          }

          // Trigger - Fixed charge component line.
          // Format: "Trigger - Fixed   6.24   0.07   $5.2650   $33.22"
          // First number after label = per-component MMBtu; last dollar amount = charge.
          // Rate column ($5.2650) appears between fuel column and the final $ charge.
          if (_inSites && _cur && /Trigger\s*-?\s*Fixed/i.test(ln)) {
            _openStubIfClosed();
            // Fix (2026-07-22): accept OCR comma→period corrupted form ($1.337.90) the
            // same way the Sub-Total line already does, and restore it via _wreFixOcrDollar.
            // Without this, any Trigger charge >= $1,000 silently parsed as null, causing
            // _wreTriggerCharge to stay null and the per-site Sum Mismatch banner to fire
            // even though GasCharge/TotalCurrentCharges themselves were correct.
            // Fix (2026-09-15, WRE OCR-tolerance sweep): OCR misread "$" as "£" on a
            // real, legible High School charge (Inv A, site #3) — verified the
            // amount itself (90.68) was correct, only the currency glyph was wrong.
            // Widen the currency anchor to accept "£" too; the amount shape
            // (\d+\.\d{2}) is unchanged so this can't start matching non-currency
            // numbers.
            // Fix (2026-09-18, WRE usage-capture sweep): OCR also misreads "$" as a
            // capital "S" (verified: "S47850", "S356" on real invoices) — same class
            // as the £ fix above, add it to the glyph set. Shape guard unchanged
            // (digit immediately follows), so a stray unrelated "S" elsewhere on the
            // line still can't start a match.
            const _trigDollarM = ln.match(/[$£S](\d{1,3}\.\d{3}\.\d{2})\s*$/) || ln.match(/[$£S]([\d,]+\.\d{2})\s*$/);
            if (_trigDollarM) _cur.triggerCharge = parseFloat(_wreFixOcrDollar(_trigDollarM[1]).replace(/,/g, ''));
            const _trigMmbtuM = ln.match(/Trigger\s*-?\s*Fixed\s+([\d,]+\.?\d*)/i);
            if (_trigMmbtuM) _cur.triggerMMbtu = parseFloat(_trigMmbtuM[1].replace(/,/g, ''));
            // Fix (2026-09-23, WRE invoice-fields fix): capture the "Fuel" column too
            // (the second usage number on the line, e.g. "0.08" in "8.88  0.08
            // $5.1700  $46.32") — WRE's own printed formula is charge = (Mmbtu+Fuel)
            // x Rate (verified against the real Jan 2026 invoice pixels: 508.49+4.83
            // = 513.32 x $5.11 = $2,623.07). Not captured previously, so the rate
            // cross-check below always compared charge against Mmbtu ALONE, a
            // systematic ~1-2% under-count. Independent capture (separate regex,
            // anchored on the Rate column's $/£/S sign) so a missing/garbled Fuel
            // reading can never affect the already-reliable Mmbtu capture above.
            const _trigFuelM = ln.match(/Trigger\s*-?\s*Fixed\s+[\d,]+\.?\d*\s+(-?[\d,]+\.?\d*)\s*(?=[$£S])/i);
            if (_trigFuelM) _cur.triggerFuelMMbtu = parseFloat(_trigFuelM[1].replace(/,/g, ''));
            // Capture printed rate — second-to-last $ value on the line (Rate column)
            // Fix (2026-09-18): same S-for-$ tolerance as the charge capture above.
            const _trigRateMs = ln.match(/[$£S]([\d,]+\.\d{4})/g);
            if (_trigRateMs && _trigRateMs.length >= 1) {
              _cur.triggerRate = _trigRateMs[_trigRateMs.length - 1].replace(/^[$£S]/, '');
            }
            continue;
          }

          // Index (FOM) charge component line.
          // Format: "Index (FOM)   3.34   0.04   $5.0550   $17.09"
          // OCR variants: "IndexbOM)  60.03  0.67  $5.0550  $306.84" — tolerate garbled parens/O vs 0
          // First number after label = per-component MMBtu; last dollar amount = charge.
          // Rate column ($5.0550) appears between fuel column and the final $ charge.
          if (_inSites && _cur && /Index[\s(b]*(?:FOM|0M|OM)/i.test(ln)) {
            _openStubIfClosed();
            // Fix (2026-07-22): same OCR comma→period corruption fix as the Trigger line
            // above — Index charges are frequently >= $1,000 (e.g. "$1,337.90" misread as
            // "$1.337.90"), which the old plain-comma regex silently failed to match.
            // Fix (2026-09-15, WRE OCR-tolerance sweep): same £-for-$ OCR-misread
            // tolerance as the Trigger charge above.
            // Fix (2026-09-18, WRE usage-capture sweep): add "S" to the currency
            // glyph set (same S-for-$ misread as the Trigger fix above; verified:
            // "S47850").
            const _idxDollarM = ln.match(/[$£S](\d{1,3}\.\d{3}\.\d{2})\s*$/) || ln.match(/[$£S]([\d,]+\.\d{2})\s*$/);
            if (_idxDollarM) _cur.indexCharge = parseFloat(_wreFixOcrDollar(_idxDollarM[1]).replace(/,/g, ''));
            // Fix (2026-09-18, WRE usage-capture sweep): the old `[)\s]+` gate
            // required a paren/whitespace character IMMEDIATELY after "FOM" before
            // digits could start matching — verified failure: "(FOMY 00000" (a
            // stray OCR'd "Y" sits between "FOM" and the digits, e.g. Pine Run
            // on Inv A). Insert a short (0-2 letter) stray-character
            // tolerance BETWEEN two `[)\s]*` runs rather than replacing them —
            // `[)\s]*` must stay unbounded (`*`, not a capped count) because real
            // OCR passes pad this column with dozens of spaces (verified: Inv
            // 447604's Alpha Crk site has ~70 spaces between "FOM)" and its
            // digits) — a capped skip recovers the stray-letter case but silently
            // breaks the far more common wide-padding case, which is a real
            // regression caught by testing against real debug files, not a
            // hypothetical.
            const _idxMmbtuM = ln.match(/Index[\s\S]{0,10}?(?:FOM|0M|OM)[)\s]*[A-Za-z]{0,2}[)\s]*([\d,]+\.?\d*)/i);
            if (_idxMmbtuM) _cur.indexMMbtu = parseFloat(_idxMmbtuM[1].replace(/,/g, ''));
            // Fix (2026-09-23, WRE invoice-fields fix): capture the "Fuel" column
            // (same reasoning as the Trigger line above) — independent regex anchored
            // on the Rate column's $/£/S sign so a missing/garbled Fuel reading can't
            // affect the already-reliable Mmbtu capture above.
            const _idxFuelM = ln.match(
              /Index[\s\S]{0,10}?(?:FOM|0M|OM)[)\s]*[A-Za-z]{0,2}[)\s]*[\d,]+\.?\d*\s+(-?[\d,]+\.?\d*)\s*(?=[$£S])/i,
            );
            if (_idxFuelM) _cur.indexFuelMMbtu = parseFloat(_idxFuelM[1].replace(/,/g, ''));
            // Capture printed rate — last 4-decimal $ value before the 2-decimal charge
            // Fix (2026-09-18): same S-for-$ tolerance as the charge capture above.
            const _idxRateMs = ln.match(/[$£S]([\d,]+\.\d{4})/g);
            if (_idxRateMs && _idxRateMs.length >= 1) {
              _cur.indexRate = _idxRateMs[_idxRateMs.length - 1].replace(/^[$£S]/, '');
            }
            continue;
          }

          // Special Weather Event charge component line (present only on some invoices).
          // Format: "Special Weather Event  -2.98  -0.03  $-20.8065  $62.63"
          // The dollar charge is POSITIVE (surcharge), despite negative MMbtu/rate columns.
          if (_inSites && _cur && /Special\s+Weather\s+Event/i.test(ln)) {
            _openStubIfClosed();
            // Fix (2026-07-22): same OCR comma→period corruption fix as Trigger/Index above,
            // applied here too since SWE surcharges can also exceed $1,000 (e.g. JAN 26 invoice).
            // Fix (2026-09-15, WRE OCR-tolerance sweep): same £-for-$ OCR-misread
            // tolerance as the Trigger/Index charges above.
            // Fix (2026-09-21, WRE SWE-omitted-from-validation fix): the SWE dollar
            // figure can itself print NEGATIVE (verified: Inv D/Jan 2026 site
            // #10 prints "$-293.47", not a positive surcharge like every other site
            // on the same invoice) — allow an optional leading "-" inside the
            // captured group so parseFloat carries the sign through.
            const _sweDollarM = ln.match(/[$£](-?\d{1,3}\.\d{3}\.\d{2})\s*$/) || ln.match(/[$£](-?[\d,]+\.\d{2})\s*$/);
            if (_sweDollarM) _cur.sweCharge = parseFloat(_wreFixOcrDollar(_sweDollarM[1]).replace(/,/g, ''));
            // Fix (2026-09-21, WRE SWE-omitted-from-validation fix): capture the SWE
            // MMbtu quantity the same way Trigger/Index do — the first number after
            // the label. Prints negative (e.g. "-56.89"); parseFloat handles the
            // sign. Without this, _wreComponentSumMismatch/_subTotalMismatch below
            // never see the SWE component and false-flag an otherwise-correct
            // Sub-Total (the real SWE MMbtu is a real, negative, printed quantity —
            // not invented).
            const _sweMmbtuM = ln.match(/Special\s+Weather\s+Event\s+(-?[\d,]+\.?\d*)/i);
            if (_sweMmbtuM) _cur.sweMMbtu = parseFloat(_sweMmbtuM[1].replace(/,/g, ''));
            continue;
          }

          // Fix (2026-09-15, WRE OCR-tolerance sweep): tolerant fallback for a
          // component-charge line whose LABEL is too OCR-garbled to match Trigger/
          // Index/SWE above (verified: "Mcker (FIM)" for "Trigger (FIM)" on Inv
          // 447604 site #6; "Inher (FOR)" for "Index (FOR)" on site #7) but whose
          // NUMBER columns are still legible. Fires ONLY when nothing has already
          // claimed a component charge for this block (so it can only ever fill an
          // otherwise-empty site, never override a value the stricter label-matched
          // branches already read) and the line carries a rate-shaped token
          // (\d{1,3}\.\d{4}, tolerating one stray leading digit from a "$"→digit
          // misread, e.g. "34.7550") that signals this is a real charge/rate row.
          if (
            _inSites &&
            _cur &&
            _cur.indexCharge == null &&
            _cur.triggerCharge == null &&
            !/^\s*Sub[\s.\-]{0,2}Total/i.test(ln) &&
            /\d{1,3}\.\d{4}/.test(ln)
          ) {
            // Charge: try the standard $/£-anchored patterns first (Fix 1's widened
            // currency class) — covers a clean "$417.16" (site #6). If none match,
            // fall back to a last-resort split-number pattern anchored to end-of-
            // line (no currency sign, no decimal point at all) — covers site #7's
            // "3082 38" -> "3082.38". The (?<![.\d]) guard is required: without it
            // this matched digits carved out of the MIDDLE of an unrelated rate
            // token (verified misfire: "34.7550             47" on Inv A site
            // #10 matched "7550"+"47" as a fake $7,550.47 charge) — the guard
            // forces group 1 to start at a real token boundary, not mid-decimal.
            const _tolDollarM =
              ln.match(/[$£](\d{1,3}\.\d{3}\.\d{2})\s*$/) ||
              ln.match(/[$£]([\d,]+\.\d{2})\s*$/) ||
              ln.match(/(?<![.\d])(\d{3,5})\s+(\d{2})\s*$/);
            if (_tolDollarM) {
              const _tolLowConfidence = _tolDollarM.length === 3; // last-resort split match fired
              const _tolRaw = _tolLowConfidence ? _tolDollarM[1] + '.' + _tolDollarM[2] : _tolDollarM[1];
              _cur.indexCharge = parseFloat(_wreFixOcrDollar(_tolRaw).replace(/,/g, ''));
              // MMbtu: first plain number on the line. Only trusted alongside a
              // captured charge — never invent a usage number from a line where
              // even the charge couldn't be recovered.
              const _tolMmbtuM = ln.match(/(\d{1,4}(?:,\d{3})*\.?\d*)/);
              if (_tolMmbtuM) {
                _cur.indexMMbtu = parseFloat(_tolMmbtuM[1].replace(/,/g, ''));
                // Low-confidence path (charge had no currency sign/decimal at all —
                // site #7): there is no printed rate or Sub-Total on this invoice to
                // cross-check the usage against, so don't silently trust it. Reuse
                // the existing _mmbtuRateMismatch manual-review flag (below, near
                // TASK 3's rate cross-check) rather than inventing a second
                // mechanism.
                if (_tolLowConfidence) _cur._tolUnverifiedMMbtu = true;
              }
              // Fix (2026-09-18, WRE usage-capture sweep, highest leverage): this
              // fallback previously captured charge + MMbtu but NEVER a rate, which
              // meant the real math-based cross-check (_wreRateMismatch, below) could
              // never run for any site whose label was too garbled to hit the
              // PRIMARY Trigger/Index branches — on real invoices that's most sites.
              // Capture the same trailing 4-decimal $-anchored rate token the
              // primary branches already capture (same S/£ currency tolerance as
              // Fix 2 above), so a silently-wrong usage number (e.g. site #6's 6.34
              // vs a rate-implied ~88) gets flagged for manual review instead of
              // passing through with no check at all.
              const _tolRateMs = ln.match(/[$£S]([\d,]+\.\d{4})/g);
              if (_tolRateMs && _tolRateMs.length >= 1) {
                _cur.indexRate = _tolRateMs[_tolRateMs.length - 1].replace(/^[$£S]/, '');
              }
            }
            continue;
          }

          // Sub-Total line — closes the current site block.
          // Format: "Sub-Total:   13.49   0.13   $56.45"  (embedded)
          //         "Sub-Total:                                   9.58   0.11   $50.31" (OCR with wide spaces)
          // Fix 3: dollar value may have OCR comma→period corruption.
          // Fix (2026-07-22, WRE May/Sep/Oct 2025 legibility): the closing colon
          // after "Sub-Total" is frequently misread by OCR as a period, semicolon, or
          // comma ("Sub-Total.", "Sub-Total;", "Sub Total,"), and the dash between the
          // words is sometimes dropped entirely ("Sub Total:"). Requiring a literal
          // colon (and only a single optional dash) silently dropped ~70% of a real
          // invoice's per-site totals even after the render-quality fix above — verified
          // against Inv B (May 2025): only 3/10 Sub-Total lines matched the old
          // strict pattern, 8/10 matched once punctuation was tolerated. Widened to accept
          // any of :;,. as the closing punctuation (or none) and 0-2 chars (space/dash/
          // period) between "Sub" and "Total".
          // Fix (2026-10-08, WRE scanned-invoice sites): on low-quality scans the Sub-Total
          // LABEL is often unreadable ("b-Total:", "Sas Teal:", "E  -", a lone "3") while
          // its two number columns (Mmbtu, Fuel) are intact. A line that is ONLY a short
          // junk prefix + "n.nn  n.nn" (+ optional "$charge") inside an open block that has
          // no Sub-Total yet is that same row. Same figures, label garbled; nothing invented.
          const _wreUnlabeledSub =
            _inSites && _cur && _cur.mmbtu == null && _cur.dollar == null && !/^\s*Sub[\s.\-]{0,2}Total/i.test(ln)
              ? ln.match(
                  /^\s*(?:\d\s+)?[^\d]{0,60}?\s*(\d[\d,]*\.\d{2})\s+(\d+\.\d{2}|\d{3})(?:\s+[^\s$£]{1,8})?(?:\s+(?:[$£S]\s?(\d[\d,]*\.\d{2})\S?|\S{1,8}))?\s*$/,
                )
              : null;
          // Same row with the decimal point of the MMbtu lost: a bare 5-digit run, a 3-digit Fuel
          // run and up to two stray tokens ("20332  138  S002 30"). Kept as its own pattern so the
          // looser tail cannot match a Trigger/Index component line.
          const _wreUnlabeledBare =
            !_wreUnlabeledSub && _inSites && _cur && _cur.mmbtu == null && _cur.dollar == null
              ? ln.match(/^\s*(?:\d\s+)?[^\d]{0,60}?\s*(\d{5})\s+(\d{3})(?:\s+\S{1,8}){0,2}\s*$/)
              : null;
          if (_wreUnlabeledSub || _wreUnlabeledBare) {
            const _wreU = _wreUnlabeledSub || _wreUnlabeledBare;
            _cur.mmbtu = parseFloat(_wreU[1].replace(/,/g, ''));
            // A bare 5-digit run lost its decimal point: same unverified state as a labelled one.
            if (_wreU[1].indexOf('.') < 0) _cur._mmbtuNoDecimalUnverified = true;
            _cur.subFuel = parseFloat(
              _wreU[2].indexOf('.') < 0 ? _wreU[2][0] + '.' + _wreU[2].slice(1) : _wreU[2],
            );
            if (_wreU[3]) _cur.dollar = _wreFixOcrDollar(_wreU[3]);
            continue;
          }
          if (_cur && /^\s*Sub[\s.\-]{0,2}Total\s*[:;,.]?/i.test(ln)) {
            _openStubIfClosed();
            // First number after the colon = MMbtu
            // Fix (2026-09-18, WRE usage-capture sweep): the old pattern required the
            // digit group to start IMMEDIATELY after the label — verified failure:
            // "Sub Total:  H366  103 ... $307.60" (an OCR'd leading "H" sits right
            // before the real digits). The sibling dollar capture below is already
            // tolerant of leading garbage because it's anchored to end-of-line; give
            // the MMbtu capture the same tolerance via a short, lazy, non-digit skip
            // (0-3 chars) so it can step over one stray glyph without being loose
            // enough to jump ahead to an unrelated later number.
            // Fix (2026-10-08): a stray glyph can sit AFTER the spaces that follow the
            // colon ("Sub-Total: _      17.40"); allow it before the digits.
            const _mmbtuM = ln.match(/Sub[\s.\-]{0,2}Total\s*[:;,.]?\s*(?:[^\d\s]{1,3}\s*)?([\d,]+\.?\d*)/i);
            // Last dollar value on the line = site charge.
            // Accept both clean form ($1,425.42) and OCR-corrupted form ($1.425.42).
            // Fix (2026-09-15, WRE OCR-tolerance sweep): same £-for-$ OCR-misread
            // tolerance as the component-charge patterns above (verified: Inv A
            // site #3's Sub-Total prints "£90.68").
            const _dollarM = ln.match(/[$£](\d{1,3}\.\d{3}\.\d{2})\s*$/) || ln.match(/[$£]([\d,]+\.\d{2})\s*$/);
            if (_mmbtuM) _cur.mmbtu = parseFloat(_mmbtuM[1].replace(/,/g, ''));
            if (_dollarM) _cur.dollar = _wreFixOcrDollar(_dollarM[1]);
            // Fix (2026-10-08): Fuel column of the Sub-Total row (second number), used to
            // rebuild a charge the scan cut off (see _wreRebuildMissingCharges).
            if (_mmbtuM) {
              const _fuelM = ln.slice(_mmbtuM.index + _mmbtuM[0].length).match(/^\s+(\d+\.\d+|\d{3})(?=\s|$)/);
              if (_fuelM)
                _cur.subFuel = parseFloat(
                  _fuelM[1].indexOf('.') < 0 ? _fuelM[1][0] + '.' + _fuelM[1].slice(1) : _fuelM[1],
                );
            }
            // Fix (2026-09-18, WRE usage-capture sweep, TASK 5): a Sub-Total MMbtu
            // captured as a bare digit run with NO decimal point at all (e.g.
            // "14614") is a well-documented Tesseract failure mode (the decimal
            // point character itself dropped), not a genuine 5-digit monthly
            // reading — every legible Sub-Total on file prints exactly 2 decimals
            // (e.g. "13.49"). Only repair it when re-inserting a 2-decimal point
            // produces a value that independently checks out against THIS site's
            // own printed rate/charge (mmbtu ≈ charge / rate) — never guess without
            // that math confirming it. When the math can't confirm it (no rate
            // captured on this block, or the repaired value doesn't line up), flag
            // for manual review instead of silently keeping the implausible
            // 5-digit reading as fact.
            if (_mmbtuM && _cur.mmbtu != null && !/\./.test(_mmbtuM[1]) && _cur.mmbtu >= 100) {
              const _digits = _mmbtuM[1].replace(/[^\d]/g, '');
              let _repaired = null;
              if (_digits.length > 2) {
                _repaired = parseFloat(_digits.slice(0, -2) + '.' + _digits.slice(-2));
              }
              // Track WHICH rate (index or trigger) is used to confirm the repair —
              // needed below so sibling-field propagation only ever touches the
              // one component the confirming rate actually came from (see
              // 2026-09-18 review follow-up comment further down).
              const _rateSource = _cur.indexRate != null ? 'index' : _cur.triggerRate != null ? 'trigger' : null;
              const _rate =
                _rateSource === 'index'
                  ? parseFloat(_cur.indexRate)
                  : _rateSource === 'trigger'
                    ? parseFloat(_cur.triggerRate)
                    : null;
              // Fix (2026-09-18): the Sub-Total line's OWN dollar figure can fail
              // to parse on the SAME line whose MMbtu just failed (verified: Inv
              // 452084 "Sub-Total; 1158 018 £4510" — no decimal point printed in
              // the charge either) — that's exactly the case the post-loop
              // component-sum fallback (below, after this function returns) is
              // built to recover from, but this check runs too early to see it.
              // Fall back to the same already-legible component charge(s) here so
              // the repair math isn't blocked by a charge that will be filled in
              // moments later anyway.
              const _chargeFallback =
                _cur.dollar != null
                  ? parseFloat(_cur.dollar)
                  : [_cur.triggerCharge, _cur.indexCharge, _cur.sweCharge].some((v) => v != null)
                    ? [_cur.triggerCharge, _cur.indexCharge, _cur.sweCharge]
                        .filter((v) => v != null)
                        .reduce((s, v) => s + v, 0)
                    : null;
              const _charge = _chargeFallback;
              let _repairConfirmed = false;
              if (_repaired != null && _rate && _charge) {
                const _implied = _charge / _rate;
                if (_implied > 0 && Math.abs(_repaired - _implied) / _implied < 0.1) {
                  _cur.mmbtu = _repaired;
                  _cur._mmbtuDecimalRepaired = true;
                  _repairConfirmed = true;
                  // The Sub-Total's OCR corruption (a dropped decimal point) is a
                  // whole-line OCR failure, not specific to this one column — the
                  // component line whose rate/charge just CONFIRMED this repair
                  // (verified: Inv B site "Elem-Exampler", Index line read
                  // "2671" for a true 26.71) typically carries the exact same
                  // corrupted bare-digit reading. Apply the identical repair to
                  // THAT SAME sibling field only; otherwise the independent rate-
                  // mismatch check below compares the rate/charge against the
                  // STILL-corrupted component number and wrongly flags a value
                  // this math check just confirmed is correct.
                  // Fix (2026-09-18, review follow-up, Priority 3c): scope this to
                  // ONLY the component whose rate actually confirmed the repair
                  // (`_rateSource`) — previously both index and trigger fields were
                  // repaired unconditionally whenever EITHER rate confirmed it, so
                  // a site with both components present could get a wrong-
                  // direction repair applied to the sibling whose rate did NOT do
                  // the confirming (no real case observed in the 14-invoice
                  // corpus, but not a proven-safe assumption either).
                  if (
                    _rateSource === 'index' &&
                    _cur.indexMMbtu != null &&
                    Number.isInteger(_cur.indexMMbtu) &&
                    _cur.indexMMbtu > 999
                  ) {
                    const _idxDigits = String(_cur.indexMMbtu);
                    _cur.indexMMbtu = parseFloat(_idxDigits.slice(0, -2) + '.' + _idxDigits.slice(-2));
                  } else if (
                    _rateSource === 'trigger' &&
                    _cur.triggerMMbtu != null &&
                    Number.isInteger(_cur.triggerMMbtu) &&
                    _cur.triggerMMbtu > 999
                  ) {
                    const _trigDigits = String(_cur.triggerMMbtu);
                    _cur.triggerMMbtu = parseFloat(_trigDigits.slice(0, -2) + '.' + _trigDigits.slice(-2));
                  }
                }
              }
              if (!_repairConfirmed) _cur._mmbtuNoDecimalUnverified = true;
            }
            // Do NOT clear _cur here — a stray non-closing line before the next
            // "Service Address:" should not lose the block; the next open replaces it.
            continue;
          }
        }

        // Fix (2026-07-22): fallback when the Sub-Total line's OWN dollar figure never
        // parses (that specific line's OCR corruption goes beyond punctuation — e.g. the
        // "$" sign itself is dropped), but a component charge line for the SAME site
        // (Index/Trigger/SWE) DID capture a valid "$"-anchored dollar. Sub-Total is
        // defined as the sum of the component charge lines printed directly above it on
        // every invoice on file — this is not a guessed value, it's the same figure
        // already correctly read from a different row of the same site block.
        _wreRebuildMissingCharges(blocks);
        for (const b of blocks) {
          if (b.dollar == null) {
            const parts = [b.triggerCharge, b.indexCharge, b.sweCharge].filter((v) => v != null);
            const rowLost = (b._indexLineSeen && b.indexCharge == null) || (b._trigLineSeen && b.triggerCharge == null);
            if (rowLost) b._chargeRowLost = true;
            if (parts.length > 0 && !rowLost) {
              b.dollar = parts.reduce((s, v) => s + v, 0).toFixed(2);
              b._dollarFromComponents = true;
            }
          }
          if (b.mmbtu == null) {
            // Fix (2026-09-21, WRE SWE-omitted-from-validation fix): symmetric with
            // the dollar fallback above (which already includes b.sweCharge) — the
            // MMbtu fallback was missing its SWE half.
            const mparts = [b.triggerMMbtu, b.indexMMbtu, b.sweMMbtu].filter((v) => v != null);
            if (mparts.length > 0) {
              b.mmbtu = mparts.reduce((s, v) => s + v, 0);
              // Fix (2026-09-18, WRE usage-capture sweep, TASK 4): mark that this
              // block's mmbtu was ITSELF derived from summing the same
              // triggerMMbtu/indexMMbtu component values, so the downstream
              // Sub-Total-vs-components identity check (_wreComponentSumMismatch)
              // can recognize it would otherwise be comparing this value to
              // itself (circular/tautological — verified: Inv A site #6,
              // where Sub-Total's own line never parsed, so its "Sub-Total MMbtu"
              // was silently just the same wrong Index-line reading it's meant to
              // be checked against).
              b._mmbtuFromComponentFallback = true;
            }
          }
        }

        return blocks;
      }

      const siteBlocks = _parseWRESiteBlocks(t);
      console.log('[WRE] Block parser: siteBlocks=' + siteBlocks.length);

      // ── Per-site OCR consensus recovery (2026-07-22) ──
      // `t` is ONE whole-page OCR pass chosen by keyword score — but that single
      // pass can still garble an individual site's Sub-Total line badly enough that
      // NO site block gets produced for it at all (verified: WRE Inv B May 2025
      // — the "High Schl" site's Index/Sub-Total row was dropped or lost its "$" in
      // every one of the 9 render scale/PSM combinations tried for the winning page).
      // window._pdfOcrPasses already holds every OCR pass's full text (computed during
      // extractPDFText — zero extra OCR cost to reuse here). Each pass reads the same
      // physical page top-to-bottom, so the Nth "Service Address:" block lines up
      // positionally across passes even when one pass drops a row. For any site whose
      // dollar total didn't come through in the primary parse, try every other pass's
      // parse of the SAME page at the SAME position and take the first one that has a
      // valid (still "$"-anchored, never guessed) dollar figure.
      if (typeof window !== 'undefined' && window._pdfOcrPasses && siteBlocks.some((b) => b.dollar == null)) {
        const _altTexts = [];
        for (const _passes of Object.values(window._pdfOcrPasses)) {
          for (const _p of _passes) {
            if (_p.text && _p.text !== t && !_altTexts.includes(_p.text)) _altTexts.push(_p.text);
          }
        }
        if (_altTexts.length > 0) {
          // Fix (2026-07-22): positional (index) matching across passes is only safe
          // once confirmed the two blocks are actually the SAME site — a different
          // pass can drop/add a block elsewhere on the page, shifting every later
          // index, and blindly trusting position silently copies the WRONG site's
          // dollar onto this one (confirmed by testing: an early version of this merge
          // with no address check pulled a later site's $390.99 onto an earlier site
          // that should have read $2.63). Requiring the alt pass to have the exact same
          // total block count turned out too strict — most alt passes differ by 1-2
          // blocks due to unrelated OCR noise elsewhere on the page, so almost nothing
          // ever qualified. The address check below is the real safety net and does not
          // depend on matching array lengths, so the count requirement is dropped.
          // Addresses must match: normalize each to an alphanumeric-only lowercase key
          // and require it to be non-empty and identical (or one a prefix of the other)
          // on BOTH sides — if EITHER side's address is too garbled to produce a usable
          // key, skip that pairing rather than guess.
          const _addrKey = (s) =>
            (s || '')
              .toLowerCase()
              .replace(/[^a-z0-9]/g, '')
              .slice(0, 8);
          const _altBlocksList = [];
          for (const _altText of _altTexts) {
            try {
              _altBlocksList.push(_parseWRESiteBlocks(_altText));
            } catch (_e) {
              /* alt pass parse failed — skip it */
            }
          }
          for (let _idx = 0; _idx < siteBlocks.length; _idx++) {
            if (siteBlocks[_idx].dollar != null) continue; // already have a real value
            const _primaryKey = _addrKey(siteBlocks[_idx].ServiceAddress);
            if (_primaryKey.length < 4) continue; // primary address too garbled to verify against — skip
            for (const _altBlocks of _altBlocksList) {
              // Fix (2026-07-22): EXACT index only — no positional window search.
              // This invoice format can legitimately repeat the SAME building name at
              // multiple site blocks (e.g. "Elem - 300 S Example St" appears twice, once
              // per meter) — the only thing that distinguishes those entries is the
              // meter number, which OCR corrupts too unreliably to use as a key. A
              // window search (tried and reverted) matched on address text alone and
              // pulled site N+1's value onto site N in exactly this repeated-name case.
              // Exact-index + address-still-must-match is the safe combination: it only
              // ever accepts a value from the position that ACTUALLY reads top-to-bottom
              // as "the same site" in an alt pass with compatible block ordering.
              const _cand = _altBlocks[_idx];
              if (_cand && _cand.dollar != null) {
                const _candKey = _addrKey(_cand.ServiceAddress);
                if (_candKey.length < 4 || _candKey !== _primaryKey) continue;
              } else {
                continue;
              }
              if (!_cand) continue;
              siteBlocks[_idx].dollar = _cand.dollar;
              siteBlocks[_idx]._consensusRecovered = true;
              // Item 29ecdb43: a value taken from another pass must meet the SAME checks as a
              // primary-pass value. The checks read the rate, the component lines and the review
              // flags of the block, so those travel with the value. Fields the primary pass read
              // are never replaced.
              if (siteBlocks[_idx].mmbtu == null && _cand.mmbtu != null) {
                siteBlocks[_idx].mmbtu = _cand.mmbtu;
                for (const _flag of [
                  '_mmbtuDecimalRepaired',
                  '_mmbtuNoDecimalUnverified',
                  '_tolUnverifiedMMbtu',
                  '_mmbtuFromComponentFallback',
                ]) {
                  if (_cand[_flag]) siteBlocks[_idx][_flag] = _cand[_flag];
                }
              }
              for (const _fld of [
                'triggerRate',
                'indexRate',
                'triggerMMbtu',
                'indexMMbtu',
                'sweMMbtu',
                'triggerFuelMMbtu',
                'indexFuelMMbtu',
                'subFuel',
              ]) {
                if (siteBlocks[_idx][_fld] == null && _cand[_fld] != null) siteBlocks[_idx][_fld] = _cand[_fld];
              }
              if (siteBlocks[_idx].indexCharge == null) siteBlocks[_idx].indexCharge = _cand.indexCharge;
              if (siteBlocks[_idx].triggerCharge == null) siteBlocks[_idx].triggerCharge = _cand.triggerCharge;
              if (siteBlocks[_idx].sweCharge == null) siteBlocks[_idx].sweCharge = _cand.sweCharge;
              if (!siteBlocks[_idx].ServiceAddress) siteBlocks[_idx].ServiceAddress = _cand.ServiceAddress;
              break;
            }
          }
          console.log(
            '[WRE] Consensus recovery: ' +
              siteBlocks.filter((b) => b._consensusRecovered).length +
              ' site(s) recovered from alternate OCR passes',
          );
        }
      }

      // Shared checks (hoisted out of the per-site loop so every path uses ONE copy).
      // Fix (2026-07-28, gas-bill-ocr-extraction TASK 3): rate-based sanity cross-
      // check. Tesseract can misread a digit in MMbtu (real 4.74 read as 174) or in
      // an account number, but the DOLLAR charge on this invoice format extracts
      // correctly even on the worst real bill tested (verified exact on Inv A:
      // $22.92/$182.02/$417.16/$604.41). Each per-site block prints its own MMbtu,
      // rate, AND resulting charge for both the Trigger and Index components, so
      // MMbtu*rate can be checked against the printed charge without any external
      // data. Tolerance chosen from real observed data, not a guess: probed all 10
      // sites' Trigger AND Index components (20 checks) on Inv C (Nov 2025) —
      // the one Client C invoice with a real digital text layer (no OCR involved,
      // so every discrepancy here is legitimate bill-rounding, not misread digits).
      // Every single check came back within -0.89% to -0.97% of the printed charge
      // (the bill's printed MMbtu/rate are rounded to fewer decimals than its own
      // internal billing math) — a tight, consistent band under 1%. 5% is >5x that
      // natural rounding floor, so it will never false-flag a correctly-read site,
      // while a genuine digit misread (e.g. 174 vs 4.74 MMbtu is a ~3570% swing)
      // blows past it by orders of magnitude. The $1 floor (AND, not OR) additionally
      // guards the smallest real sites (e.g. a $0.47 total bill) from being flagged
      // purely on cents-level rounding noise inflating a % check at tiny scale.
      const _wreRateMismatch = (mmbtu, rate, charge) => {
        if (mmbtu == null || rate == null || charge == null || charge === 0) return false;
        const computed = mmbtu * rate;
        const deltaPct = (Math.abs(computed - charge) / Math.abs(charge)) * 100;
        const deltaDollar = Math.abs(computed - charge);
        return deltaPct > 5 && deltaDollar > 1;
      };
      // Second, rate-INDEPENDENT identity check: the Sub-Total line's own printed
      // MMbtu must equal Trigger MMbtu + Index MMbtu — they are literally the same
      // number, printed twice on the same invoice (once as two line items, once as
      // their sum). Needed because the rate-based check above goes blind whenever
      // the RATE column itself is OCR-unreadable (confirmed on Inv A site #1:
      // Sub-Total read as 174 MMbtu, but Index alone read as 424 MMbtu with the rate
      // column unreadable — the rate check had nothing to compare, but 424 MMbtu
      // from ONE component can never fit inside a 174 MMbtu total, which this check
      // catches without needing any rate at all). Empirically verified on the same
      // 478203 clean-text sample used above: Sub-Total MMbtu equals
      // TriggerMMbtu+IndexMMbtu on 10/10 sites, within 0.01 MMbtu (2-decimal
      // print-rounding). Tolerance set to max(0.1 MMbtu, 3% of the sub-total) — 10x
      // that observed 0.01 rounding floor — so it won't false-flag a clean bill.
      // Fix (2026-09-21, WRE SWE-omitted-from-validation fix): accept a third,
      // optional sweMmbtu param and fold it into the sum. The Special Weather
      // Event line is a real third component (verified negative on the Jan 2026
      // invoice: -56.89 MMbtu) that used to be silently excluded from this
      // identity check, so a site WITH an SWE line always failed here even
      // though Trigger+Index+SWE == Sub-Total exactly (169.55 + 508.49 +
      // (-56.89) = 621.15 ≈ Sub-Total 621.14).
      // Tolerance of the Sub-Total identity: the one definition, used by the
      // mismatch check and by the decimal repair below.
      const _wreSumTolerance = (subTotal) => Math.max(0.1, subTotal * 0.03);
      const _wreComponentSumMismatch = (subTotal, trigMmbtu, idxMmbtu, sweMmbtu) => {
        if (subTotal == null || (trigMmbtu == null && idxMmbtu == null)) return false;
        const sum =
          (trigMmbtu != null ? trigMmbtu : 0) + (idxMmbtu != null ? idxMmbtu : 0) + (sweMmbtu != null ? sweMmbtu : 0);
        const tolerance = _wreSumTolerance(subTotal);
        if (trigMmbtu != null && idxMmbtu != null) {
          return Math.abs(sum - subTotal) > tolerance;
        }
        // Only one component legible: a non-negative component can never exceed the total.
        // (A component whose decimal point was lost, "6557" for "65.57", is repaired by
        // _wreRepairComponentDecimals BEFORE this check runs, so it never reaches here.)
        return sum > subTotal + tolerance;
      };
      // Item 971c60d2: OCR can drop the decimal point of a component line ("6003" for
      // "60.03", "10474" for "104.74"). Every printed component has 2 decimals, so a
      // whole-number reading of 100 or more that does not fit the printed Sub-Total, but
      // does fit it when divided by 100, is that known shape. The repair is confirmed by
      // the Sub-Total (a second, independent printed number) and by nothing else, so it
      // is applied only when the Sub-Total line itself was read (not rebuilt from the
      // components). The component is changed in place so the rate checks, the sum check
      // and the shipped _wreIndexMMbtu/_wreTriggerMMbtu all see the same value.
      const _wreRepairComponentDecimals = (blk) => {
        if (blk.mmbtu == null || blk._mmbtuFromComponentFallback) return;
        for (const key of ['triggerMMbtu', 'indexMMbtu']) {
          const v = blk[key];
          if (v == null || !Number.isInteger(v) || v < 100) continue;
          const others = (key === 'triggerMMbtu' ? blk.indexMMbtu : blk.triggerMMbtu) || 0;
          const fits = (x) => Math.abs(x + others + (blk.sweMMbtu || 0) - blk.mmbtu) <= _wreSumTolerance(blk.mmbtu);
          if (!fits(v) && fits(v / 100)) {
            blk[key] = v / 100;
            blk._wreComponentDecimalRepaired = key;
          }
        }
      };
      // Item 3f7873d6: the Sub-Total MMbtu is confirmed when the printed Sub-Total charge
      // divided by (Sub-Total MMbtu + Fuel) falls inside the band of printed rates
      // (5% each side; the same 5% the component rate check uses). It is a rate check that
      // needs no component line, so a garbled Trigger/Index line cannot discredit a
      // Sub-Total that reads cleanly. Not used for a site with a Special Weather Event line
      // (its charge is not rate x quantity), for a Sub-Total rebuilt from the components
      // (circular), or for one whose decimal point was repaired without math.
      // The band test itself (charge / (MMbtu + Fuel) inside the printed rates, 5% each side)
      // is the one definition; the confirm check below and the no-decimal repair both use it.
      const _wreBlendedInBand = (blk, invoiceRates) => {
        if (blk.mmbtu == null || blk.dollar == null) return false;
        if (blk.sweCharge != null || blk.sweMMbtu != null) return false;
        const charge = parseBillNumber(blk.dollar);
        // A site whose own rate column was not readable uses the rate(s) the other sites
        // of the SAME invoice print (one invoice, one price per component).
        const own = [blk.triggerRate, blk.indexRate].filter((r) => r != null);
        const rates = (own.length ? own : invoiceRates)
          .map((r) => parseFloat(r))
          .filter((r) => r > 0);
        const qty = blk.mmbtu + (blk.subFuel || 0);
        if (!charge || !rates.length || qty <= 0) return false;
        const blended = charge / qty;
        return blended >= Math.min(...rates) * 0.95 && blended <= Math.max(...rates) * 1.05;
      };
      const _wreSubTotalConfirmed = (blk, invoiceRates) => {
        if (blk._mmbtuFromComponentFallback || blk._mmbtuNoDecimalUnverified || blk._tolUnverifiedMMbtu) return false;
        return _wreBlendedInBand(blk, invoiceRates);
      };
      // Item 899011fd: when the Sub-Total MMbtu cannot be confirmed, the usage can still
      // be rebuilt from the component lines IF every component present has its own rate
      // and charge, each passes the rate check, and the component charges add up to the
      // printed Sub-Total charge (so no component line is missing). Returns the usage or null.
      const _wreComponentsUsage = (blk) => {
        const comps = [
          [blk.triggerMMbtu, blk.triggerFuelMMbtu, blk.triggerRate, blk.triggerCharge],
          [blk.indexMMbtu, blk.indexFuelMMbtu, blk.indexRate, blk.indexCharge],
        ].filter((c) => c[0] != null || c[2] != null || c[3] != null);
        if (!comps.length || blk.dollar == null) return null;
        for (const [m, f, r, c] of comps) {
          if (m == null || r == null || c == null) return null;
          if (_wreRateMismatch(m + (f || 0), parseFloat(r), c)) return null;
        }
        const chargeSum = comps.reduce((acc, c) => acc + c[3], 0) + (blk.sweCharge || 0);
        if (Math.abs(chargeSum - parseBillNumber(blk.dollar)) > 0.05) return null;
        const usage = comps.reduce((acc, c) => acc + c[0], 0) + (blk.sweMMbtu || 0);
        return Math.round(usage * 100) / 100;
      };
      // The Trigger and Index rates this invoice prints: a rate that at least two sites agree on.
      const _wreInvoiceRates = ['triggerRate', 'indexRate']
        .map((key) => {
          const counts = {};
          for (const b of siteBlocks) if (b[key] != null) counts[b[key]] = (counts[b[key]] || 0) + 1;
          const best = Object.keys(counts).sort((x, y) => counts[y] - counts[x])[0];
          return best != null && counts[best] >= 2 ? best : null;
        })
        .filter((r) => r != null);
      const results = [];
      const _wreNetRows = [];
      for (let i = 0; i < siteBlocks.length; i++) {
        const blk = siteBlocks[i];
        // Fix (2026-07-28, gas-bill-ocr-extraction): a site block that has NEITHER an
        // AccountNumber NOR a usable mmbtu was previously `continue`d — silently dropped
        // with zero trace. Verified on Inv A (Apr 2025, low-DPI scan): 8 of this
        // invoice's 10 known sites (per spring-hill.md's 10-site WRE format) vanished
        // this way with no warning, no manual-review row, nothing — the app showed 2 bills
        // and gave no indication 8 more existed on the page. Same class of defect as
        // b5951068 (per-page parse errors) but at the per-SITE level within one page. Surface
        // it the same way: a flagged manual-review record carrying whatever was legible
        // (ServiceAddress fragment, dollar-from-components fallback if any) so the user sees
        // every site the invoice lists, even ones OCR couldn't fully read.
        // Fix (2026-09-15, extraction-review-sweep): the gate below only
        // checked usage (mmbtu), not charge (dollar) — a site with a real
        // charge but no account/usage was discarded to manual-review even
        // though a captured charge is real, savable data. Fire this gate
        // only when NEITHER usage NOR charge exists; a missing AccountNumber
        // alone is surfaced as a non-blocking warning via the existing
        // validateBillData "important field" check (AccountNumber is in
        // WRE's `important` list, EXPECTED_FIELDS['WRE'] —
        // bill-analysis.js), not as a parseError/manual-review block.
        if (!blk.AccountNumber && blk.mmbtu == null && blk.dollar == null) {
          if (!blk.ServiceAddress && blk.dollar == null) continue; // truly nothing legible — not even a stub worth showing
          results.push({
            UtilityCompany: 'Wood River Energy',
            Commodity: 'Gas',
            _utilityName: 'Wood River Energy',
            InvoiceNumber,
            CustomerNumber,
            CustomerName,
            AccountNumber: null,
            MeterNumber: null,
            ServiceAddress: blk.ServiceAddress || null,
            BillingPeriodStart,
            BillingPeriodEnd,
            BillDate,
            ProductionMonth,
            NaturalGasMMbtu: null,
            TotalCurrentCharges: parseBillNumber(blk.dollar),
            TotalAmountDue: parseBillNumber(blk.dollar),
            parseError: true,
            _manualReview: true,
            _manualReviewLabel:
              'Parse error — site block unreadable (site #' +
              (i + 1) +
              (blk.ServiceAddress ? ': ' + blk.ServiceAddress : '') +
              ' — OCR could not read account/meter or usage; re-run extraction or enter manually)',
          });
          continue;
        }

        // Fix (2026-09-23, WRE invoice-fields fix): include the captured Fuel
        // column in the computed side of the check — WRE's own printed formula is
        // charge = (Mmbtu+Fuel) x Rate, not Mmbtu x Rate alone. Falls back to +0
        // when Fuel wasn't captured (small, ~1-2% column; OCR sometimes drops it),
        // so this never makes the check MORE likely to flag a site than before.
        // Item 899011fd: a Sub-Total read as a bare digit run (no decimal point) whose repair could
        // not be confirmed while parsing gets the printed 2-decimal shape here (474 -> 4.74), so
        // every check below sees the repaired figure. The invoice-level rate may then confirm it.
        // It stays marked unverified (and for review) when no rate check confirms it.
        if (
          blk.mmbtu != null &&
          Number.isInteger(blk.mmbtu) &&
          blk.mmbtu >= 100 &&
          (blk._mmbtuNoDecimalUnverified || blk._mmbtuFromComponentFallback)
        ) {
          const _bare = blk.mmbtu;
          blk.mmbtu = _bare / 100;
          blk._mmbtuBareRepaired = true;
          for (const key of ['triggerMMbtu', 'indexMMbtu']) if (blk[key] === _bare) blk[key] = _bare / 100;
          if (blk._mmbtuNoDecimalUnverified && !blk._mmbtuFromComponentFallback && _wreBlendedInBand(blk, _wreInvoiceRates)) {
            blk._mmbtuNoDecimalUnverified = false;
            blk._mmbtuDecimalRepaired = true;
          }
        }
        _wreRepairComponentDecimals(blk);
        const _trigMismatch = _wreRateMismatch(
          blk.triggerMMbtu != null ? blk.triggerMMbtu + (blk.triggerFuelMMbtu || 0) : blk.triggerMMbtu,
          blk.triggerRate != null ? parseFloat(blk.triggerRate) : null,
          blk.triggerCharge,
        );
        const _idxMismatch = _wreRateMismatch(
          blk.indexMMbtu != null ? blk.indexMMbtu + (blk.indexFuelMMbtu || 0) : blk.indexMMbtu,
          blk.indexRate != null ? parseFloat(blk.indexRate) : null,
          blk.indexCharge,
        );
        // Fix (2026-09-18, WRE usage-capture sweep, TASK 4): when blk.mmbtu was
        // ITSELF filled by the post-loop component-sum fallback (see
        // _mmbtuFromComponentFallback above), running this identity check against
        // the SAME triggerMMbtu/indexMMbtu it was derived from is circular — it
        // can only ever compare a value to itself and will never catch a real
        // misread (verified: Inv A site #6, where this was true and the
        // check always silently passed). Skip the tautological comparison in
        // that case; the block below decides whether that leaves the site with
        // no independent verification at all.
        const _sumMismatch = blk._mmbtuFromComponentFallback
          ? false
          : _wreComponentSumMismatch(blk.mmbtu, blk.triggerMMbtu, blk.indexMMbtu, blk.sweMMbtu);
        // When mmbtu came from the component-sum fallback AND neither component
        // has a real rate+charge to run the math-based check above (i.e. Fix 3's
        // new tolerant-fallback rate capture, or a primary Trigger/Index rate,
        // never came through for this site either), there is NO independent way
        // left to verify this number — flag it for manual review rather than
        // silently trust a value that was never actually cross-checked against
        // anything.
        const _rateCheckAvailable =
          (blk.triggerRate != null && blk.triggerMMbtu != null && blk.triggerCharge != null) ||
          (blk.indexRate != null && blk.indexMMbtu != null && blk.indexCharge != null);
        const _circularUnverified = !!blk._mmbtuFromComponentFallback && !_rateCheckAvailable;
        // Fix (2026-09-18, review follow-up, Priority 2 MUST-FIX): Sub-Total-level
        // rate check. Every check above requires a per-COMPONENT charge
        // (triggerCharge/indexCharge) to run — but the component charge line
        // frequently fails to parse (no $/decimal on that specific line) even
        // when the component's own RATE (a clean 4-decimal $-anchored token,
        // e.g. "$4.7550") and the Sub-Total's own reliably-captured blk.dollar
        // BOTH parsed fine. Verified hole (Alpha Crk, Inv A site #9):
        // mmbtu=366, dollar=$307.60, indexRate=$4.7550, indexCharge=null (the
        // Index line ends "2307 60" — no $/decimal, so _idxDollarM never
        // matches) — every check above no-ops (rate check needs indexCharge;
        // sum-mismatch's "only one component legible" branch only flags when
        // the component EXCEEDS the total, and 356 < 366; the decimal-repair
        // gate only fires above a 999 bare-integer floor, and 366 has 3
        // digits) while $307.60 / $4.7550 = 64.69 MMbtu is a ~5.6x mismatch
        // against the captured 366. This check compares blk.mmbtu (the
        // Sub-Total's own captured usage — the SAME value that ships as
        // NaturalGasMMbtu) directly against blk.dollar (the Sub-Total's own
        // reliably-captured charge), independent of whether any per-component
        // charge parsed. When BOTH Trigger and Index are present with BOTH
        // their own rates, use the weighted two-rate sum instead of a single
        // flat rate, so a genuine two-component site isn't false-flagged by
        // assuming one uniform rate across both components.
        let _subTotalMismatch = false;
        if (blk.mmbtu != null && blk.dollar != null) {
          // blk.dollar can carry a thousands comma ("1,743.43" — _wreFixOcrDollar
          // only REPAIRS a corrupted double-period form, it doesn't strip an
          // already-clean comma) — parseFloat alone stops at the first non-numeric
          // char, so "1,743.43" would silently become 1. Strip commas first, same
          // as every other dollar-parsing call site in this file.
          const _subTotalCharge = parseBillNumber(blk.dollar);
          if (_subTotalCharge !== null && _subTotalCharge !== 0) {
            if (
              blk.triggerMMbtu != null &&
              blk.indexMMbtu != null &&
              blk.triggerRate != null &&
              blk.indexRate != null
            ) {
              // Fix (2026-09-21, WRE SWE-omitted-from-validation fix): add the SWE
              // charge directly (it is a flat charge already in dollars, not a
              // rate*quantity component) — its printed rate column is unreliable/
              // corrupted, so do NOT multiply it by any rate, only add the
              // already-captured dollar figure. Without this, a site with an SWE
              // line always failed this check even when Trigger+Index+SWE exactly
              // reconciled with the printed Sub-Total.
              // Fix (2026-09-23, WRE invoice-fields fix): include Fuel in the
              // computed side (charge = (Mmbtu+Fuel) x Rate — same reasoning as
              // _trigMismatch/_idxMismatch above).
              const _expected =
                (blk.triggerMMbtu + (blk.triggerFuelMMbtu || 0)) * parseFloat(blk.triggerRate) +
                (blk.indexMMbtu + (blk.indexFuelMMbtu || 0)) * parseFloat(blk.indexRate) +
                (blk.sweCharge || 0);
              const _deltaPct = (Math.abs(_expected - _subTotalCharge) / Math.abs(_subTotalCharge)) * 100;
              _subTotalMismatch = _deltaPct > 5 && Math.abs(_expected - _subTotalCharge) > 1;
            } else {
              // Exactly one component present (the common case) — use ITS rate
              // directly against blk.mmbtu, the Sub-Total's own captured value,
              // reusing the same tolerance as the general rate-mismatch check.
              // Fix (2026-09-23, WRE invoice-fields fix): fold that same component's
              // captured Fuel volume in too (blk.mmbtu here is the Sub-Total's own
              // Mmbtu-only column, which for a single-component site equals that
              // component's Mmbtu-only figure — its Fuel volume is still missing
              // from it, same as the two-component branch above).
              const _singleRate =
                blk.triggerMMbtu != null && blk.indexMMbtu == null && blk.triggerRate != null
                  ? parseFloat(blk.triggerRate)
                  : blk.indexMMbtu != null && blk.triggerMMbtu == null && blk.indexRate != null
                    ? parseFloat(blk.indexRate)
                    : null;
              const _singleFuel =
                blk.triggerMMbtu != null && blk.indexMMbtu == null
                  ? blk.triggerFuelMMbtu || 0
                  : blk.indexMMbtu != null && blk.triggerMMbtu == null
                    ? blk.indexFuelMMbtu || 0
                    : 0;
              if (_singleRate != null) {
                _subTotalMismatch = _wreRateMismatch(
                  blk.mmbtu != null ? blk.mmbtu + _singleFuel : blk.mmbtu,
                  _singleRate,
                  _subTotalCharge,
                );
              }
            }
          }
        }
        // Fix (2026-09-15, WRE OCR-tolerance sweep): the tolerant component-line
        // fallback above can recover a usage number with NO printed rate and NO
        // Sub-Total to cross-check it against (Inv A site #7) — the rate/sum
        // checks below go blind in that case (nothing to compare), so the fallback
        // marks that specific case via _tolUnverifiedMMbtu; fold it into the same
        // existing manual-review flag rather than inventing a second mechanism.
        // Fix (2026-09-18, TASK 5): a bare-digit-run Sub-Total MMbtu with no
        // decimal point that could NOT be math-confirmed after decimal repair
        // (_mmbtuNoDecimalUnverified, set above) folds in the same way.
        // Fix (2026-09-18, review follow-up): the new Sub-Total-level rate
        // check (_subTotalMismatch, above) folds in the same way — it's an
        // independent math check like _trigMismatch/_idxMismatch, just using
        // blk.mmbtu/blk.dollar directly instead of requiring a per-component
        // charge.
        const _mmbtuRateMismatchRaw =
          _trigMismatch ||
          _idxMismatch ||
          _sumMismatch ||
          !!blk._tolUnverifiedMMbtu ||
          _circularUnverified ||
          !!blk._mmbtuNoDecimalUnverified ||
          _subTotalMismatch;
        // Items 3f7873d6 and 899011fd: a failed cross-check no longer nulls the usage when
        // the evidence says which side is right. (1) The Sub-Total MMbtu is confirmed by its
        // own printed rate band: a garbled component line cannot discredit it, so the
        // Sub-Total ships and the site is only marked "component line garbled". (2) Else the
        // component lines, if each is rate-confirmed and together they explain the whole
        // Sub-Total charge, give the usage. (3) Else the usage stays null and flagged. A site
        // whose own Sub-Total digits were never confirmed (no-decimal, unverified low-
        // confidence read, circular rebuild) is never recovered here.
        let _mmbtuRateMismatch = _mmbtuRateMismatchRaw;
        let _shipMmbtu = blk.mmbtu;
        // Item 899011fd: when the only failing reasons are "cannot verify" (no readable rate or
        // charge to check against), the figure that was read is kept and marked for review.
        // A reason where the math CONTRADICTS the figure still removes it.
        const _mmbtuContradicted = _trigMismatch || _idxMismatch || _sumMismatch || _subTotalMismatch;
        const _mmbtuUnverified = _mmbtuRateMismatchRaw && !_mmbtuContradicted;
        if (
          _mmbtuRateMismatchRaw &&
          !blk._tolUnverifiedMMbtu &&
          !blk._mmbtuNoDecimalUnverified &&
          !_circularUnverified
        ) {
          if (_wreSubTotalConfirmed(blk, _wreInvoiceRates)) {
            _mmbtuRateMismatch = false;
            blk._wreComponentLineGarbled = true;
          } else {
            const _fromComps = _wreComponentsUsage(blk);
            if (_fromComps != null) {
              _mmbtuRateMismatch = false;
              _shipMmbtu = _fromComps;
              blk._wreUsageFromComponents = true;
            }
          }
        }
        if (_mmbtuUnverified && _mmbtuRateMismatch) _mmbtuRateMismatch = false;
        if (_mmbtuRateMismatch) {
          console.log(
            '[WRE] Rate/sum cross-check FAILED for site #' +
              (i + 1) +
              (blk.ServiceAddress ? ' (' + blk.ServiceAddress + ')' : '') +
              ' — trigger mismatch=' +
              _trigMismatch +
              ', index mismatch=' +
              _idxMismatch +
              ', sub-total-vs-components mismatch=' +
              _sumMismatch +
              ', circular-unverified=' +
              _circularUnverified +
              ', no-decimal-unverified=' +
              !!blk._mmbtuNoDecimalUnverified +
              ', sub-total-rate-mismatch=' +
              _subTotalMismatch +
              '. NaturalGasMMbtu suppressed, flagged for manual review.',
          );
        }
        // Fix (2026-09-23, WRE invoice-fields fix, item 2): the Sub-Total line's
        // OWN MMbtu number (blk.mmbtu) can independently fail to capture (OCR miss
        // on that specific line) even when _mmbtuRateMismatch above is false and
        // the Sub-Total's own charge (blk.dollar) parsed fine — verified on Inv
        // 486834/Jan 2026: 9 of 10 sites have a fully-populated, printed-invoice-
        // matching charge with no _mmbtuRateMismatch trip, yet blk.mmbtu itself is
        // null, so NaturalGasMMbtu ships blank with NO review flag at all — a
        // charge that LOOKS fully verified sitting next to a silently-missing
        // usage figure. Apply the SAME manual-review flag to this case as the
        // rate-mismatch gate uses, so usage-missing-with-charge-present is always
        // surfaced to the user one way or another, regardless of which of the two
        // independent reasons caused it. Charge is left untouched either way — it
        // is a real, correctly-read billed amount; only the review FLAG is unified.
        const _mmbtuMissingWithCharge = !_mmbtuRateMismatch && blk.mmbtu == null && blk.dollar != null;
        const _needsManualReview = _mmbtuRateMismatch || _mmbtuMissingWithCharge || _mmbtuUnverified;
        // RC2 (backlog 2ec9cb32): a printed volume always has 2 decimals, so a component volume that reads as a whole
        // number of 1000 or more ("14137" for 141.37) lost its decimal point. It is corrected ONLY when the page's own
        // arithmetic proves it: (volume + fuel) x rate does not give the printed charge, and (volume / 100 + fuel) x rate does.
        // Else, when the whole number does not agree with a printed charge either, it stays as read and the bill is
        // flagged (never changed on a guess).
        let _componentDecimalDoubt = null;
        for (const _key of ['index', 'trigger']) {
          const _vol = blk[_key + 'MMbtu'];
          // Only when the Sub-Total volume was not read: a Sub-Total that ships the usage already answers for the site.
          if (_shipMmbtu != null || _vol == null || !Number.isInteger(_vol) || _vol < 1000) continue;
          const _fuelVol = blk[_key + 'FuelMMbtu'] || 0;
          const _rateNum = blk[_key + 'Rate'] != null ? parseFloat(blk[_key + 'Rate']) : null;
          const _chargeNum = blk[_key + 'Charge'];
          if (_rateNum != null && _chargeNum != null) {
            if (!_wreRateMismatch(_vol + _fuelVol, _rateNum, _chargeNum)) continue; // the whole number agrees with the printed charge
            if (!_wreRateMismatch(_vol / 100 + _fuelVol, _rateNum, _chargeNum)) {
              blk[_key + 'MMbtu'] = _vol / 100;
              blk._wreComponentDecimalRepaired = _key + 'MMbtu';
              continue;
            }
          }
          _componentDecimalDoubt =
            'Volume ' + _vol + ' has no decimal point (printed volumes have 2 decimals) and no printed amount on the page proves it (site #' + (i + 1) + (blk.ServiceAddress ? ': ' + blk.ServiceAddress : '') + '; verify against the source PDF)';
        }
        // RC2/RC6: a site total the page does not print, worked out from its own lines, is marked so it is never shown as a
        // printed value (_chargeRebuilt: (Mmbtu + Fuel) x the invoice rate; _dollarFromComponents: the charge rows added up).
        const _workedOutNote = blk._chargeRebuilt
          ? 'Total worked out from the lines: (Mmbtu + Fuel) x the printed rate; the page prints no amount for this site (site #' + (i + 1) + (blk.ServiceAddress ? ': ' + blk.ServiceAddress : '') + ')'
          : blk._dollarFromComponents
            ? 'Total worked out from the lines: the charge rows added up; the page prints no Sub-Total amount for this site (site #' + (i + 1) + (blk.ServiceAddress ? ': ' + blk.ServiceAddress : '') + ')'
            : null;

        _wreNetRows.push({ blk, index: results.length });
        results.push({
          UtilityCompany: 'Wood River Energy',
          Commodity: 'Gas',
          _utilityName: 'Wood River Energy',
          InvoiceNumber,
          CustomerNumber,
          CustomerName,
          AccountNumber: blk.AccountNumber,
          MeterNumber: blk.MeterNumber,
          ServiceAddress: blk.ServiceAddress,
          BillingPeriodStart,
          BillingPeriodEnd,
          BillDate,
          ProductionMonth,
          NaturalGasMMbtu: _mmbtuRateMismatch ? null : _shipMmbtu != null ? String(_shipMmbtu) : null,
          NaturalGasTherms: null,
          NaturalGasCCF: null,
          GasCharge: parseBillNumber(blk.dollar),
          CustomerCharge: null,
          TotalCurrentCharges: parseBillNumber(blk.dollar),
          TotalAmountDue: parseBillNumber(blk.dollar),
          // Per-site charge components (Fix 1 — a84458f0 defect 1)
          _wreTriggerCharge: blk.triggerCharge != null ? String(blk.triggerCharge) : null,
          _wreIndexCharge: blk.indexCharge != null ? String(blk.indexCharge) : null,
          _wreSWECharge: blk.sweCharge != null ? String(blk.sweCharge) : null,
          // Per-component MMBtu quantities (fix 8a271dae — for per-component rate display)
          _wreTriggerMMbtu: blk.triggerMMbtu != null ? String(blk.triggerMMbtu) : null,
          _wreIndexMMbtu: blk.indexMMbtu != null ? String(blk.indexMMbtu) : null,
          // Fix (2026-09-24, WRE Fuel-column display): triggerFuelMMbtu/indexFuelMMbtu
          // were already captured above (2026-09-23 fix, for the rate cross-check only)
          // but never shipped in the output object, so the review panel had no field to
          // show them in. Ship them as their own display fields — usage
          // (NaturalGasMMbtu/_wreTriggerMMbtu/_wreIndexMMbtu) is left untouched; Fuel is
          // a separate billed quantity, not part of usage (see the Sub-Total line on the
          // source invoice: Sub-Total prints Mmbtu and Fuel as two separate columns, and
          // Total Natural Gas sums the Mmbtu column alone — Fuel is never folded into it).
          _wreTriggerFuelMMbtu: blk.triggerFuelMMbtu != null ? String(blk.triggerFuelMMbtu) : null,
          _wreIndexFuelMMbtu: blk.indexFuelMMbtu != null ? String(blk.indexFuelMMbtu) : null,
          // Fix (2026-09-23, WRE invoice-fields fix, item 1): the SWE volume was
          // already parsed (blk.sweMMbtu, above) but never shipped in the output
          // object, so it never had a way to display even though a qtyField/unit
          // exists in _LAYOUT_WRE for it (bill-analysis.js). Prints negative on a
          // real invoice (e.g. Jan 2026 Client B: -56.89) — that sign is real and
          // intentional (a credit), not stripped here.
          _wreSWEMMbtu: blk.sweMMbtu != null ? String(blk.sweMMbtu) : null,
          _wreTriggerRate: blk.triggerRate || null,
          _wreIndexRate: blk.indexRate || null,
          _wreHasSWE: hasSWEGlobal,
          _wreSummaryMMbtu: summaryMMbtu,
          _wreSummaryTotal: summaryTotalCC,
          _wreInvoiceMMbtu: summaryMMbtu,
          // TASK 3 rate cross-check markers — reuse the existing manual-review
          // mechanism rather than inventing a second one; never silently "correct"
          // the number toward what the math implies, only flag it.
          _mmbtuRateMismatch: _mmbtuRateMismatch || undefined,
          _wreComponentLineGarbled: blk._wreComponentLineGarbled || undefined,
          _wreUsageFromComponents: blk._wreUsageFromComponents || undefined,
          _wreComponentDecimalRepaired: blk._wreComponentDecimalRepaired || undefined,
          // Fix (2026-09-23, WRE invoice-fields fix, item 2): _mmbtuMissingWithCharge
          // (computed above) folds into the SAME manual-review flag/label mechanism
          // — see comment above _mmbtuMissingWithCharge for why this is needed in
          // addition to _mmbtuRateMismatch.
          _mmbtuMissingWithCharge: _mmbtuMissingWithCharge || undefined,
          _mmbtuUnverified: _mmbtuUnverified || undefined,
          _manualReview: _needsManualReview || blk._chargeRowLost ? true : undefined,
          _wreChargeRowLost: blk._chargeRowLost || undefined,
          _manualReviewLabel: blk._chargeRowLost
            ? 'Site charge held: a charge row printed but its amount was not read, and the Sub-Total amount was not read (site #' +
              (i + 1) +
              (blk.ServiceAddress ? ': ' + blk.ServiceAddress : '') +
              ') - second source missing; verify against the source PDF'
            : _mmbtuUnverified
            ? 'Usage read but not confirmed — no readable rate or charge to check it against (site #' +
              (i + 1) +
              (blk.ServiceAddress ? ': ' + blk.ServiceAddress : '') +
              '; verify against the source PDF)'
            : _mmbtuRateMismatch
            ? 'Usage flagged — MMbtu × printed rate does not match the printed charge (site #' +
              (i + 1) +
              (blk.ServiceAddress ? ': ' + blk.ServiceAddress : '') +
              ' — likely a misread digit; verify usage manually)'
            : _mmbtuMissingWithCharge
              ? 'Usage (MMbtu) could not be read from this invoice for site #' +
                (i + 1) +
                (blk.ServiceAddress ? ': ' + blk.ServiceAddress : '') +
                ' — the charge is billed and correctly extracted; verify usage manually against the source PDF'
              : undefined,
        });
        // RC2/RC6 marks: held for review with the reason (shown, flagged by held_for_review, never silent); an earlier reason is kept.
        const _extraNote = [_workedOutNote, _componentDecimalDoubt].filter(Boolean).join('. ');
        if (_extraNote) _holdBillForReview(results[results.length - 1], _extraNote);
      }

      // Item 899011fd safety net: a usage that shipped without a review mark must be confirmed
      // by one of two independent printed numbers. (a) The site's own charge divided by its
      // usage lies inside the printed rate band. (b) The shipped site usages add up to the
      // invoice total. A usage that has neither stays in place but is marked for review.
      {
        const _shipped = _wreNetRows.filter((r) => results[r.index].NaturalGasMMbtu != null);
        const _sumShipped = _shipped.reduce((a, r) => a + parseFloat(results[r.index].NaturalGasMMbtu), 0);
        const _reconciled =
          summaryMMbtu != null &&
          _shipped.length === _wreNetRows.length &&
          Math.abs(_sumShipped - summaryMMbtu) <= Math.max(0.1, summaryMMbtu * 0.01);
        if (!_reconciled) {
          for (const r of _shipped) {
            const res = results[r.index];
            if (res._manualReview || _wreBlendedInBand(r.blk, _wreInvoiceRates)) continue;
            if (r.blk.sweCharge != null || r.blk.sweMMbtu != null || res._wreUsageFromComponents) continue;
            res._manualReview = true;
            res._mmbtuUnverified = true;
            res._manualReviewLabel =
              'Usage not confirmed — no charge and rate check passed and the site usages do not add up to the invoice total (verify against the source PDF)';
          }
        }
      }

      // RC2 (backlog 2ec9cb32): when exactly ONE site has no total and every other site total was read, the page's own
      // arithmetic gives it: the invoice's Total Current Charges minus the other site totals, only when the page prints
      // Total Fees and Total Tax as $0.00. The value is stored with the "worked out from the lines" mark (held for review).
      {
        const _blankSites = results.filter((r) => !r.parseError && r.TotalCurrentCharges == null);
        const _invoiceTotal = parseBillNumber(summaryTotalCC);
        const _feesM = t.match(/Total\s+Fees[\s:]*\$?\s*([\d,]*\.\d{2})/i);
        const _taxM = t.match(/Total\s+Tax[\s:]*\$?\s*([\d,]*\.\d{2})/i);
        if (
          _blankSites.length === 1 &&
          _invoiceTotal !== null &&
          results.every((r) => r === _blankSites[0] || r.TotalCurrentCharges != null) &&
          _feesM && _taxM && parseBillNumber(_feesM[1]) === 0 && parseBillNumber(_taxM[1]) === 0
        ) {
          const _othersSum = results.reduce((acc, r) => acc + parseBillNumberOrZero(r.TotalCurrentCharges), 0);
          const _missing = Math.round((_invoiceTotal - _othersSum) * 100) / 100;
          if (_missing > 0) {
            const _site = _blankSites[0];
            _site.TotalCurrentCharges = _missing;
            _site.TotalAmountDue = _missing;
            _site.GasCharge = _missing;
            _holdBillForReview(
              _site,
              'Total worked out from the lines: the invoice total $' + _invoiceTotal.toFixed(2) + ' minus the other sites $' + _othersSum.toFixed(2) + '; the page prints no amount for this site',
            );
          }
        }
      }

      // Aggregate fallback: if block extraction yielded nothing, fall back to
      // one aggregate record using invoice-level totals.
      if (results.length === 0 && summaryTotalCC) {
        console.log('[WRE] No per-site records — falling back to aggregate record');
        results.push({
          UtilityCompany: 'Wood River Energy',
          Commodity: 'Gas',
          _utilityName: 'Wood River Energy',
          InvoiceNumber,
          CustomerNumber,
          CustomerName,
          AccountNumber: CustomerNumber,
          ServiceAddress: 'Multi-Site District Account (aggregate)',
          BillingPeriodStart,
          BillingPeriodEnd,
          BillDate,
          ProductionMonth,
          NaturalGasMMbtu: summaryMMbtu ? String(summaryMMbtu) : null,
          NaturalGasTherms: null,
          NaturalGasCCF: null,
          GasCharge: summaryTotalCC || null,
          TotalCurrentCharges: summaryTotalCC,
          TotalAmountDue: summaryTotalCC,
          _wreAggregateFallback: true,
        });
      }

      // ── Cross-check: sum of per-site SubTotals vs invoice summary ──
      if (results.length > 0 && summaryTotalCC) {
        const siteSum = results.reduce((acc, r) => acc + parseBillNumberOrZero(r.TotalCurrentCharges), 0);
        const invTotal = parseFloat((summaryTotalCC || '').replace(/,/g, ''));
        const diff = Math.abs(siteSum - invTotal);
        if (diff > 0.5) {
          console.warn(
            '[WRE] Per-site sum $' +
              siteSum.toFixed(2) +
              ' ≠ invoice total $' +
              invTotal.toFixed(2) +
              ' (diff $' +
              diff.toFixed(2) +
              ')',
          );
        }
      }

      // Surface the parsed site-block count as a gate input (18b33d9f gap 2,
      // 2026-09-16) — previously this was ONLY a console.log, never seen by
      // the app or the user. bill-analysis.js's GATE WRE reads this property
      // (same attach-to-array pattern already used for `_unmatchedPages`) and
      // compares it to the known Client C baseline of 10 sites/invoice.
      results._wreSiteBlockCount = siteBlocks.length;
      for (const r of results) _wreAutofixLines(r);

      return results;
    },
    extract: function (t) {
      // Single-bill fallback: extract invoice-level aggregate (used only if extractAll fails)
      const invNumM = t.match(/Invoice\s*#[\s:]*(\d{5,7})/i);
      const pmM = t.match(/Production\s+Month[\s:]*([A-Za-z]+\s+\d{4})/i);
      const ProductionMonth = pmM ? pmM[1] : null;
      let BillingPeriodStart = null,
        BillingPeriodEnd = null;
      if (ProductionMonth) {
        const WRE_MONTH_MAP = {
          january: 0,
          february: 1,
          march: 2,
          april: 3,
          may: 4,
          june: 5,
          july: 6,
          august: 7,
          september: 8,
          october: 9,
          november: 10,
          december: 11,
          jan: 0,
          feb: 1,
          mar: 2,
          apr: 3,
          jun: 5,
          jul: 6,
          aug: 7,
          sep: 8,
          oct: 9,
          nov: 10,
          dec: 11,
        };
        const parts = ProductionMonth.trim().split(/\s+/);
        const mo = WRE_MONTH_MAP[(parts[0] || '').toLowerCase()];
        const year = parseInt(parts[1], 10);
        if (mo !== undefined && !isNaN(year)) {
          const pad = (n) => String(n).padStart(2, '0');
          const endD = new Date(year, mo + 1, 0);
          BillingPeriodStart = pad(mo + 1) + '/01/' + year;
          BillingPeriodEnd = pad(endD.getMonth() + 1) + '/' + pad(endD.getDate()) + '/' + endD.getFullYear();
        }
      }
      const totalMMbtuM = t.match(/Total\s+Natural\s+Gas[\s:]*([\d,]+\.?\d*)/i);
      const totalCCM = t.match(/Total\s+Current\s+Charges[\s:$]*([\d,]+\.\d{2})/i);
      return {
        UtilityCompany: 'Wood River Energy',
        Commodity: 'Gas',
        _utilityName: 'Wood River Energy',
        InvoiceNumber: invNumM ? invNumM[1] : null,
        ProductionMonth,
        BillingPeriodStart,
        BillingPeriodEnd,
        NaturalGasMMbtu: totalMMbtuM ? String(parseFloat(totalMMbtuM[1].replace(/,/g, ''))) : null,
        NaturalGasTherms: null,
        NaturalGasCCF: null,
        TotalCurrentCharges: totalCCM ? totalCCM[1] : null,
        TotalAmountDue: totalCCM ? totalCCM[1] : null,
      };
    },
    _hasKeyField: function (extracted) {
      return !!(
        (extracted.AccountNumber || extracted.InvoiceNumber) &&
        (extracted.BillingPeriodStart || extracted.BillingPeriodEnd) &&
        extracted.TotalCurrentCharges
      );
    },
  },
  // ── End WRE ─────────────────────────────────────────────────
  {
    name: 'Gas Utility (Spire / Kansas Gas Service / Atmos / Laclede / Black Hills)',
    // Broadened detector — accepts any common gas-bill signature so multi-bill PDFs
    // from various gas providers route through this extractor instead of Generic.
    detect: (t) =>
      _GAS_BRAND_RE.test(t) ||
      (/\bnatural\s+gas\b|\btherms?\b|\bccf\b/i.test(t) && /(?:bill|invoice|statement)/i.test(t)) ||
      (/gas\s+(?:charge|service|meter)/i.test(t) && /(?:amount\s*due|total\s*charges?)/i.test(t)),
    // A page belongs to this rule on a brand name only; the wider detect() above (therms + "bill") is for whole files.
    detectPage: (t) => _GAS_BRAND_RE.test(t),
    _detectCompany: (t) => {
      if (/spire/i.test(t)) return 'Spire Energy';
      if (/laclede/i.test(t)) return 'Laclede Gas';
      if (/kansas\s+gas\s+service/i.test(t)) return 'Kansas Gas Service';
      if (/atmos\s+energy/i.test(t)) return 'Atmos Energy';
      if (/black\s+hills\s+energy/i.test(t)) return 'Black Hills Energy';
      return 'Natural Gas Utility';
    },
    extractAll: function (t) {
      // KGS bills: each page = one monthly bill, no "Service from" header.
      // Split on PDF page markers (%%PAGE_N%%) when present — these align with physical bill pages.
      // Statement Date appears mid-page in the address block, so splitting on it creates
      // phase-shifted sections where the Account Number anchor (top of page) and the meter row
      // holding BillingPeriodStart/End (bottom of same page) land in different sections.
      // Fall back to Statement Date split only for single-page or legacy PDFs without page markers.
      if (_kgsIsTransportText(t)) return _kgsTransportExtract(t); // a transport statement: one bill per site block, the cover is a summary
      const isKGS = /kansas\s+gas\s+service/i.test(t);
      let splitRe;
      if (isKGS) {
        const _pageCount = t.split(/(?=%%PAGE_\d+%%)/).length - 1;
        if (_pageCount > 1) {
          // Always split KGS bills on PDF page markers. "Statement Date" sits mid-page
          // in the address block, so splitting on it phase-shifts sections — the meter row
          // (billing period From/To at the bottom of the page) lands in a different section
          // than its Account Number anchor (top of page), making the period unreadable.
          // Page markers align with physical bill boundaries.
          splitRe = /(?=%%PAGE_\d+%%)/;
        } else {
          // No page markers (legacy/single-chunk path) — fall back to Statement Date split.
          splitRe = /(?=Statement\s+Date\s+\d{2}-\d{2}-\d{2})/i;
        }
      } else {
        // Non-KGS gas bills: split on "Service from" headers
        splitRe = /(?=Service\s+(?:from|period)[\s:]+\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i;
      }
      const raw = t.split(splitRe);
      const sections = [];
      const _unmatchedSections = [];
      for (const s of raw) {
        if (/\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}/.test(s) || /\d{2}-\d{2}-\d{2}/.test(s)) {
          sections.push(s);
        } else if (s.trim().length > 50) {
          const pageNums = [...s.matchAll(/%%PAGE_(\d+)%%/g)].map((m) => parseInt(m[1]));
          _unmatchedSections.push({ pageNums, preview: s.trim().slice(0, 200) });
        }
      }
      if (sections.length <= 1) return _kgsApplyIdentities([this.extract(t)]);
      const result = [];
      for (const s of sections) {
        const pageMarkers = [...s.matchAll(/%%PAGE_(\d+)%%/g)].map((m) => parseInt(m[1]));
        const pageStart = pageMarkers.length ? Math.min(...pageMarkers) : null;
        const pageEnd = pageMarkers.length ? Math.max(...pageMarkers) : null;

        // Multi-account KGS detection: if a section contains more than one "Account Number" header,
        // the OCR has linearized multiple account columns into a single text block. Split on each
        // "Account Number" boundary so each account is extracted independently.
        // Only applies to KGS sections (identified by the KGS brand text or Statement Date pattern).
        const isKGSSection = /kansas\s+gas\s+service/i.test(s) || /Statement\s+Date\s+\d{2}-\d{2}-\d{2}/i.test(s);
        const accountMatches = isKGSSection ? [...s.matchAll(/Account\s+Number[\s:]*([0-9 ]{10,30})/gi)] : [];
        // Build a Set of distinct normalised account numbers. A KGS payment stub repeats the SAME
        // account number, so accountMatches.length can be 2 while there is only ONE real account.
        // Only invoke _splitAccountBlocks when there are genuinely different account numbers.
        const distinctAccounts = new Set(accountMatches.map((m) => m[1].replace(/\s+/g, '')));

        if (isKGSSection && accountMatches.length > 1 && distinctAccounts.size > 1) {
          // Split the section text at each "Account Number" boundary.
          // Each sub-block starts at an "Account Number" line and ends at the next one.
          // Use a helper that recursively splits until no sub-block contains more than one
          // Account Number occurrence. This handles OCR layouts where the initial split leaves
          // multiple account headers in one piece (e.g. 3+ accounts on a page).
          const _splitAccountBlocks = (text, depth = 0) => {
            if (depth > 50) return [text];
            const pieces = text.split(/(?=Account\s+Number[\s:]*[0-9 ]{10,30})/i).filter((b) => b.trim().length > 20);
            const result = [];
            for (const piece of pieces) {
              const count = (piece.match(/Account\s+Number[\s:]*[0-9 ]{10,30}/gi) || []).length;
              if (count > 1) {
                // Still has multiple accounts — recurse directly on piece (lookahead split already
                // anchors each piece to start at an "Account Number" header; re-slicing via indexOf
                // always returns 0 and causes infinite recursion when inter-account text is <21 chars)
                const sub = _splitAccountBlocks(piece, depth + 1);
                result.push(...sub);
              } else {
                result.push(piece);
              }
            }
            return result;
          };
          const subBlocks = _splitAccountBlocks(s);
          for (const block of subBlocks) {
            // Preserve the KGS brand text (needed for isKGS detection in extract()) and page markers
            // by prepending the section header up to the first "Account Number" if the block lacks it.
            const hasKGSBrand =
              /kansas\s+gas\s+service/i.test(block) || /Statement\s+Date\s+\d{2}-\d{2}-\d{2}/i.test(block);
            const blockText = hasKGSBrand ? block : 'Kansas Gas Service\n' + block;
            const r = this.extract(blockText);
            // Skip records flagged by extract() as unidentifiable (no Account Number found).
            // These arise from pre-header text pieces that get passed through the split.
            if (r._skipRecord) continue;
            r._multiAccount = true;
            if (pageStart !== null) r._pageStart = pageStart;
            if (pageEnd !== null) r._pageEnd = pageEnd;
            result.push(r);
          }
        } else {
          let sText = s;
          if (isKGS && !/kansas\s+gas\s+service/i.test(s) && !/Statement\s+Date\s+\d{2}-\d{2}-\d{2}/i.test(s)) {
            sText = 'Kansas Gas Service\n' + s;
          }
          const r = this.extract(sText);
          // Skip records flagged as unidentifiable — do not emit wrong data.
          if (!r._skipRecord) {
            if (pageStart !== null) r._pageStart = pageStart;
            if (pageEnd !== null) r._pageEnd = pageEnd;
            result.push(r);
          }
        }
      }
      if (_unmatchedSections.length) result._unmatchedPages = _unmatchedSections;
      _kgsApplyIdentities(result);
      return result;
    },
    extract: function (t) {
      const company = this._detectCompany(t);

      // ── KGS dedicated extraction path ──────────────────────────────────────
      // KGS bills use a tabular columnar format — data is NOT on labeled lines
      // the way Spire/Atmos bills are. A dedicated path is required.
      const isKGS = /kansas\s+gas\s+service/i.test(t) || /Statement\s+Date\s+\d{2}-\d{2}-\d{2}/i.test(t);
      if (isKGS) {
        // Helper: normalize OCR number artifacts — colon misread as period (e.g. "17:55" → "17.55").
        // The number itself is read by parseBillNumber (WP-01): thousands commas are removed, so the
        // stored text is plain ("4271.50", never "4,271.50"). Printed decimals are kept. An unreadable
        // value returns null (missing), never 0.
        const fixNum = (s) => {
          if (!s) return null;
          const txt = s.replace(/(\d):(\d)/, '$1.$2').replace(/[.:,]+$/, '');
          const n = parseBillNumber(txt);
          return n === null ? null : n.toFixed((txt.split('.')[1] || '').length);
        };

        // === ACCOUNT-ANCHORED REGION ===
        // When OCR linearizes two side-by-side account columns into one text block, all charge lines
        // from BOTH accounts appear after the two "Account Number" headers. Without anchoring, every
        // t.match() below uses first-match-wins and can pick up the wrong account's values.
        //
        // Strategy: find where THIS account's "Account Number" header starts and where the NEXT
        // "Account Number" header starts (if any). Slice out only this account's region and run all
        // field-extraction regexes against that slice (activeT) instead of the full block (t).
        // If the block has only one account this is a no-op (activeT === t).
        //
        // t is still used for brand/isKGS detection so that KGS-branded blocks are correctly routed
        // even when the block starts with page-header text before the first Account Number.
        const _acctRe = /Account\s+Number[\s:]*[0-9 ]{10,30}/gi;
        const _acctMatches = [...t.matchAll(_acctRe)];
        let activeT;
        if (_acctMatches.length === 0) {
          // No Account Number in this block at all — block is likely pre-account header text or
          // garbled OCR. Mark low-confidence and use the full text; fields will mostly be null.
          activeT = t;
        } else if (_acctMatches.length === 1) {
          // Single account — anchor from the start of the line containing "Account Number"
          // to end of block. Walking back to lineStart ensures that any text appearing to
          // the LEFT of "Account Number" on the same line (e.g. "BAKER UNIVERSITY") is
          // included in activeT so the CustomerName regex can capture it.
          const acctIdx = _acctMatches[0].index;
          const lineStart = t.lastIndexOf('\n', acctIdx - 1) + 1;
          activeT = t.slice(lineStart);
        } else {
          // Multiple Account Numbers survived into extract() — anchor to only the FIRST one.
          // (extractAll should have prevented this via _splitAccountBlocks, but defence in depth.)
          // Use the region from the first Account Number to just before the second.
          // Start at the line start (same as the single-account branch) so the customer name printed
          // left of "Account Number" stays in the slice; else CustomerName reads "Account Number".
          const _firstLineStart = t.lastIndexOf('\n', _acctMatches[0].index - 1) + 1;
          activeT = t.slice(_firstLineStart, _acctMatches[1].index);
        }

        // === HEADER BLOCK ===
        // Account Number: "Account Number    <REDACTED-ACCT-SEG1> <REDACTED-ACCT-SEG2> <REDACTED-ACCT-SEG3>"
        const accountM = activeT.match(/Account\s+Number[\s:]*([0-9 ]{10,30})/i);
        const AccountNumber = accountM ? accountM[1].replace(/\s+/g, ' ').trim() : null;

        // Low-confidence guard: if no Account Number was found at all, this block cannot be
        // associated with any account. Return a flagged record rather than emitting wrong data.
        if (!AccountNumber) {
          return {
            UtilityCompany: 'Kansas Gas Service',
            Commodity: 'Gas',
            _skipRecord: true,
            _lowConfidence: true,
            _reason: 'No Account Number found in block — likely garbled OCR or pre-header text',
            commodity: 'gas',
            _utilityName: 'Kansas Gas Service',
          };
        }

        // Statement Date: "Statement Date  02-20-26"
        // OCR sometimes splits "Statement Date" across garbled tokens: "Stat     t Dat               12-19-25"
        // The word "Statement" becomes "Stat" + spaces + "t" and "Date" becomes "Dat".
        // Pattern 1: normal "Statement Date MM-DD-YY"
        // Pattern 2: garbled — allow any non-digit chars between "Stat" and the date, but keep it short
        // to avoid matching unrelated text. The date always appears within ~30 chars of "Stat".
        // Uses activeT so we only see dates belonging to this account's header block.
        const stmtM =
          activeT.match(/Statement\s+Dat\w*\s+(\d{2}-\d{2}-\d{2})/i) ||
          activeT.match(/Stat\b[^0-9\n]{0,30}(\d{2}-\d{2}-\d{2})/i);
        const StatementDate = stmtM ? stmtM[1] : null;

        // Rate Schedule: "Rate    Residential" or "Rate    General Service Lg"
        // OCR sometimes misreads "Rate" as "FE", "Fat", "Rat", etc. so we can't always rely on the
        // keyword. Primary: match the literal word "Rate" followed by the rate name on the same line.
        // Fallback: look for "Residential" or "General Service" near the header block.
        // Uses activeT to avoid picking up a different account's rate schedule.
        const rateM =
          activeT.match(/\bRate\s+(Residential|General\s+Service\s*(?:Sm|Lg|Med)?[A-Za-z]*|Commercial[A-Za-z ]*)/i) ||
          activeT.match(/(?:DIRECTOR OF FACILITIES|Active Deposit)[^\n]*(Residential|General\s+Service[^\n]{0,20})/i);
        const RateSchedule = rateM ? rateM[1].trim() : null;

        // Customer Name: all-caps line immediately before "DIRECTOR OF FACILITIES"
        // OCR renders "BAKER UNIVERSITY      Account Number ..." all on ONE line — the account number
        // text is on the same line, not a separate line. So \n won't separate them.
        // Pattern: capture the all-caps name appearing before the word DIRECTOR anywhere on the page,
        // allowing it to be on the same line (separated by many spaces) or a different line.
        // Uses activeT so each account yields its own customer name, not a neighbour's.
        const custM = activeT.match(/([A-Z][A-Z &]{2,50})\s{2,}(?:[A-Z0-9 ]*\n\s*)?DIRECTOR\s+OF\s+FACILITIES/i);
        const CustomerName = custM ? custM[1].trim() : null;

        // Service Address: KGS bills have the address on the line above "BALDWIN CITY, KS" but that
        // line also contains "Active Deposit   NONE | Statement Date  XX-XX-XX" (OCR merges columns).
        // Extract the street address from the beginning of that line, stopping before "Active".
        // Example: "305 6TH ST # 306          Active Deposit    NONE | Statement Date   11-18-25"
        // Uses activeT to avoid capturing another account's address.
        const addrM = activeT.match(/([A-Z0-9#][A-Z0-9# ]{4,49})\s{2,}Active\s+D/i);
        // Fallback: if the primary pattern fails (OCR collision zone garbles "Active D"),
        // look for the street address in the mailing stub above "BALDWIN CITY, KS" in the
        // full text (t). The stub is outside activeT when "Account Number" is mid-page.
        // Pattern: a line of all-caps street text followed by 3+ spaces then BALDWIN CITY, KS.
        // The match must start at a line start; mid-line it takes label text ("Statement Date").
        let ServiceAddress = addrM ? addrM[1].trim() : null;
        if (!ServiceAddress) {
          const _stub = t.match(
            /(?:^|\n)[ \t]*([A-Z0-9][A-Z0-9 #]{4,49}?)\s{3,}[^\n]{0,20}\n\s*BALDWIN\s+CITY,?\s+KS/i,
          );
          if (_stub) ServiceAddress = _stub[1].trim();
        }

        // === METER READING TABLE ===
        // Pattern: MeterNum   MM-DD-YY   MM-DD-YY   Days   Prev   Curr   Const   Mcf   WNA/Mcf   CostGas/Mcf
        // OCR sometimes inserts "~~" between dates.
        // Groups 9 and 10 capture the printed per-Mcf rates: WNA/Mcf (strip leading $) and Cost of Gas/Mcf.
        // These are used by Pass A of the per-Mcf validation & recovery pass in _postExtractionVerify.
        // Uses activeT so only this account's meter row is matched.
        const meterRowM = activeT.match(
          /([A-Z0-9]{6,12})\s+(\d{2}-\d{2}-\d{2})\s*(?:~~\s*)?(\d{2}-\d{2}-\d{2})\s+(\d+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+([\d.]+)(?:\s+\$?([\d.]+)\s+([\d.]+))?/,
        );

        const MeterNumber = meterRowM ? meterRowM[1] : null;
        const BillingPeriodStart = meterRowM ? meterRowM[2] : null;
        const BillingPeriodEnd = meterRowM ? meterRowM[3] : null;
        const NumberOfDays = meterRowM ? meterRowM[4] : null;
        const MeterReadPrevious = meterRowM ? meterRowM[5] : null;
        const MeterReadCurrent = meterRowM ? meterRowM[6] : null;
        const MeterMultiplier = meterRowM ? meterRowM[7] : null;
        const McfBilled = meterRowM ? meterRowM[8] : null;
        // Printed per-Mcf rates from the meter table header columns "WNA/Mcf" and "Cost of Gas/Mcf"
        // Both wrapped in fixNum() so OCR colon-for-period artifacts (e.g. "5:48" → "5.48") are normalised.
        // Both are null when the bill format lacks those columns (optional capture groups 9 and 10).
        const WNAPerMcf = meterRowM ? fixNum(meterRowM[9]) : null;
        const CostOfGasPerMcf = meterRowM ? fixNum(meterRowM[10]) : null;

        // Therms = Billed Mcf × 10 (Billed Mcf already includes the meter constant). KGS states 1 Mcf = 1 Dth = 10 therms, so this uses UNIT_TO_BASE.DTh,
        // not UNIT_TO_BASE.MCF (10.37). DECISION FOR MATT: which Mcf factor is right (2026-09-30 review).
        const NaturalGasTherms = _kgsThermsOf(McfBilled);

        // === BALANCE SECTION ===
        // All dollar-amount patterns use [\\d,.:] to capture values whether OCR renders decimal as
        // "." (normal) or ":" (misread — e.g. "17:55"). fixNum() then normalises colon→period.
        // All use activeT to prevent first-match-wins picking up another account's balance.
        const prevBalM = activeT.match(/Previous\s+Balance\s+\$?([\d,.:]+)/i);
        const PreviousBalance = fixNum(prevBalM ? prevBalM[1] : null);

        // OCR renders "Payments Received      82.90CR" — plural "Payments", amount at far right with CR suffix.
        // Old pattern used singular "Payment\s+Received" and tried to capture after a dash/dollar sign
        // which never appeared; the amount trailed by "CR" was after the regex had already given up.
        const paymentM = activeT.match(/Payments?\s+Received[^\n]*?([\d,.:]+)CR/i);
        const PaymentsReceived = fixNum(paymentM ? paymentM[1] : null);

        // === CHARGES SECTION ===
        // fixNum() is applied to all captured dollar values to handle OCR colon-for-period artifacts
        // (e.g. "17:55" → "17.55" — seen on page 12 of test file).
        // All use activeT to prevent cross-account charge bleed.
        const serviceChargeM = activeT.match(/Service\s+Charge\s+\$?([\d,.:]+)/i);
        const CustomerCharge = fixNum(serviceChargeM ? serviceChargeM[1] : null);

        const deliveryM = activeT.match(/Delivery\s+Charge\s+\$?([\d,.:]+)/i);
        const DeliveryCharge = fixNum(deliveryM ? deliveryM[1] : null);

        // GSRS is absent on some summer bills — null is correct when line doesn't appear.
        // Capture the optional "CR" suffix so credit months (e.g. "1.24CR") are stored as
        // negative values. Previously the (CR)? group was non-capturing and the sign was lost.
        const gsrsM = activeT.match(/Gas\s+System\s+Reliability\s+Surcharge\s+\$?([\d,.:]+)(CR)?/i);
        const _gsrsN = gsrsM ? parseBillNumber(fixNum(gsrsM[1])) : null;
        const GasSystemReliability = _gsrsN === null ? null : String((_gsrsN * (gsrsM[2] ? -1 : 1)).toFixed(2));

        // WeatherNormalization can also appear as a credit — capture optional CR and negate.
        const wnaM = activeT.match(/Weather\s+Normalization\s+(?:Adj(?:ustment)?)?\s+(-)?\$?(-)?([\d,.:]+)(CR)?/i);
        const _wnaN = wnaM ? parseBillNumber(fixNum(wnaM[3])) : null;
        const WeatherNormalization = _wnaN === null ? null : String((_wnaN * (wnaM[1] || wnaM[2] || wnaM[4] ? -1 : 1)).toFixed(2));

        const costGasM = activeT.match(/Cost\s+of\s+Gas\s+\$?([\d,.:]+)/i);
        const GasCharge = fixNum(costGasM ? costGasM[1] : null);

        const winterM = activeT.match(/Winter\s+Event\s+Securitized\s+Cost\s+\$?([\d,.:]+)/i);
        const WinterEventCost = fixNum(winterM ? winterM[1] : null);

        // Sum all Franchise Fee line items (KGS often has two: state + local)
        // Uses activeT so only this account's franchise fee lines are summed.
        // FranchiseFee = numeric SUM (kept as-is — downstream gas sanity sum and
        // taxCost both use this total).  FranchiseFee1/2 = individual line values
        // for the two-row display in _LAYOUT_KGS.
        // A line whose label prints but whose value OCR could not read stays in the list as null
        // (see _kgsUnreadableLabelCount), so the sum is unknown rather than a smaller wrong sum.
        const franchiseMs = [...activeT.matchAll(/Franchise\s+Fee[\s$_]+([\d,.:]+)/gi)];
        const _ffRaw = franchiseMs.map((m) => m[1]);
        for (let i = _kgsUnreadableLabelCount(activeT, /Franchise\s+Fee/gi); i > 0; i--) _ffRaw.push(null);
        const FranchiseFeeItems = _ffRaw.length > 0 ? _ffRaw.map(fixNum) : null;
        const { FranchiseFee, FranchiseFee1, FranchiseFee2 } = _kgsFranchiseTotals(FranchiseFeeItems);

        // Sales Tax — every State, City and County Tax line on the page (gas group and Winter Event group),
        // summed to one value. A CR suffix or minus sign makes a line negative. Null when no tax line prints.
        // A tax label with an unreadable amount leaves the sum unknown (null), not a smaller wrong sum.
        const taxRe = /\b(State|City|County)\s+Tax\b/gi;
        const taxMs = [...activeT.matchAll(/\b(?:State|City|County)\s+Tax\s+(-)?\$?(-)?([\d,.:]+)(CR)?/gi)];
        const taxNums = taxMs.map((m) => {
          const n = parseBillNumber(fixNum(m[3]));
          return n === null ? null : n * (m[1] || m[2] || m[4] ? -1 : 1);
        });
        const SalesTax =
          taxNums.length === 0 || taxNums.some((n) => n === null) || _kgsUnreadableLabelCount(activeT, taxRe) > 0
            ? null
            : taxNums.reduce((sum, n) => sum + n, 0).toFixed(2);

        // Delayed Payment Charge — late-fee line that appears on some KGS bills.
        // Positive when printed plain (it adds to the total); a minus sign or CR suffix stores it negative.
        const delayedPayM = activeT.match(/Delayed\s+Payment\s+Charge\s+(-)?\$?(-)?([\d,.]+)(CR)?/i);
        const _delN = delayedPayM ? parseBillNumber(fixNum(delayedPayM[3])) : null;
        const DelayedPaymentCharge = _delN === null ? null : String((_delN * (delayedPayM[1] || delayedPayM[2] || delayedPayM[4] ? -1 : 1)).toFixed(2));

        // "Total Current Charges" — OCR sometimes inserts "___ $" before the dollar amount.
        // Old pattern: "Total\s+Current\s+Charges\s+\$?(\d+)" — fails when "___" appears.
        // Also: "Current Charges" (without "Total") appears as a subtotal row mid-bill; we want
        // the TOTAL line, so match "Total Current Charges" specifically and allow any intervening chars.
        // Uses activeT to avoid matching another account's total.
        const currentChargesM = activeT.match(/Total\s+Current\s+Charges[^\n]*?([\d,.:]+)\s*$/im);
        const TotalCurrentCharges = fixNum(currentChargesM ? currentChargesM[1] : null);

        // The page prints "Total Amount Due" in the charges block only (layout fact, computations/bill-layout.js KGS
        // TotalAmountDue). The top block and the stub print "Amount Due" without "Total" (same figure); the top
        // block also prints "Current Charges Due" (a date, 03-10-26) and "Amount Due After Due Date" (a larger
        // figure). So: take "Total Amount Due"; only when that line is lost, take a bare "Amount Due" that is not
        // "... After Due Date". Skip non-digit chars after the label (colons, "$"), start on a digit, and never
        // take a date (a figure followed by "-").
        // Uses activeT to avoid another account's amount-due line.
        const amtDueM =
          activeT.match(/Total\s+Amount\s+Due[^0-9\n]*(\d[\d,.:]*)(?![\d-])/i) ||
          activeT.match(/(?<!Total\s)Amount\s+Due(?!\s+After)[^0-9\n]*(\d[\d,.:]*)(?![\d-])/i);
        const TotalAmountDue = fixNum(amtDueM ? amtDueM[1] : null);

        // Lines that printed but were not read cleanly (see _kgsSuspectLines). The post-extraction
        // check may rebuild exactly one of them from Total Current Charges.
        const _kgsSuspects = _kgsSuspectLines(activeT, [
          { field: 'CustomerCharge', label: /Service\s+Charge/gi, raw: serviceChargeM ? serviceChargeM[1] : null },
          { field: 'DeliveryCharge', label: /Delivery\s+Charge/gi, raw: deliveryM ? deliveryM[1] : null },
          {
            field: 'GasSystemReliability',
            label: /Gas\s+System\s+Reliability\s+Surcharge/gi,
            raw: gsrsM ? gsrsM[1] : null,
          },
          { field: 'WeatherNormalization', label: /Weather\s+Normalization/gi, raw: wnaM ? wnaM[3] : null },
          { field: 'GasCharge', label: /Cost\s+of\s+Gas(?!\s*\/)/gi, raw: costGasM ? costGasM[1] : null },
          {
            field: 'WinterEventCost',
            label: /Winter\s+Event\s+Securitized\s+Cost/gi,
            raw: winterM ? winterM[1] : null,
          },
          { field: 'DelayedPaymentCharge', label: /Delayed\s+Payment\s+Charge/gi, raw: delayedPayM ? delayedPayM[3] : null },
        ]);
        _ffRaw.forEach((raw, item) => {
          if (raw === null || !/[.:]/.test(raw)) _kgsSuspects.push({ field: 'FranchiseFee', item, raw });
        });

        return {
          UtilityCompany: 'Kansas Gas Service',
          Commodity: 'Gas',
          AccountNumber,
          MeterNumber,
          BillingPeriodStart,
          BillingPeriodEnd,
          NumberOfDays,
          MeterReadPrevious,
          MeterReadCurrent,
          StartRead: MeterReadPrevious,
          EndRead: MeterReadCurrent,
          ReadDifference:
            MeterReadCurrent && MeterReadPrevious
              ? String(parseInt(MeterReadCurrent, 10) - parseInt(MeterReadPrevious, 10))
              : null,
          MeterMultiplier,
          McfBilled,
          NaturalGasTherms,
          NaturalGasCCF: null,
          GasCharge,
          CustomerCharge,
          DeliveryCharge,
          GasSystemReliability,
          WeatherNormalization,
          WinterEventCost,
          FranchiseFee,
          FranchiseFee1,
          FranchiseFee2,
          FranchiseFeeItems,
          WNAPerMcf,
          CostOfGasPerMcf,
          DelayedPaymentCharge,
          SalesTax,
          FuelAdjustment: null,
          TotalCurrentCharges,
          TotalAmountDue,
          PreviousBalance,
          PaymentsReceived,
          CustomerName,
          ServiceAddress,
          StatementDate,
          RateSchedule,
          commodity: 'gas',
          _utilityName: 'Kansas Gas Service',
          ...(_kgsSuspects.length ? { _kgsSuspectLines: _kgsSuspects } : {}),
          // RC4 (backlog 2ec9cb32): page 1 of a statement of 2 or more pages that prints no meter row and so no service
          // period is the statement summary, not a bill (the meter table is on a later page). It is shown in the result list
          // as held ("Summary page, not a bill") and is never saved; nothing is dropped silently.
          ...(!meterRowM && /Page\s*1\s*of\s*(?:[2-9]|\d{2,})\b/i.test(t)
            ? { _manualReview: true, _manualReviewLabel: 'Summary page, not a bill', _gateTripped: true, _gateReasons: ['Summary page, not a bill'], _notABill: true }
            : {}),
        };
      }
      // ── end KGS path ───────────────────────────────────────────────────────

      // Gas charge line items
      const _gasChargeM = t.match(
        /(?:cost\s+of\s+gas|gas\s*(?:charge|service|cost|supply)|distribution\s*charge|commodity\s*charge)[\s:$]*(\-?[0-9,]+\.[0-9]{2})/i,
      );
      const _custChargeM = t.match(
        /(?:customer\s*charge|basic\s*service|service\s*charge|base\s*charge|minimum\s*charge|facility\s*charge)[\s:$]*(\-?[0-9,]+\.[0-9]{2})/i,
      );
      const _fuelAdjM = t.match(
        /(?:fuel\s*adj|gas\s*adj|purchased\s*gas\s*adj|pga|weather\s*norm|gas\s*cost\s*adj)[\w\s]*[\s:$]*(\-?[0-9,]+\.[0-9]{2})/i,
      );
      // Meter readings
      const _prevReadM = t.match(/(?:previous|prior|last)\s*(?:meter\s*)?read(?:ing)?[\s:]*([0-9,]+)/i);
      const _currReadM = t.match(/(?:current|present|new)\s*(?:meter\s*)?read(?:ing)?[\s:]*([0-9,]+)/i);
      const _readDiffM = t.match(/(?:difference|usage|consumption|used)[\s:]*([0-9,]+)(?:\s*(?:ccf|therms?|mcf))?/i);
      // Therms conversion factor
      const _thermFactorM = t.match(/(?:therm\s*factor|conversion\s*factor|btu\s*factor)[\s:]*([0-9.]+)/i);
      return {
        UtilityCompany: company,
        Commodity: 'Gas',
        CustomerName:
          // KGS: customer name appears before "DIRECTOR OF FACILITIES", "Account Number", or "PO BOX"
          t.match(/([A-Z][A-Z &]{2,50})\s*\n\s*(?:DIRECTOR|Account\s+Number|PO\s+BOX)/i)?.[1]?.trim() ||
          // Generic labeled name
          t
            .match(
              /(?:Customer\s*Name|Account\s*Name|Bill(?:ing)?\s*Name)[:\s\n]+([A-Za-z][A-Za-z0-9 .&'#\-]{2,50}?)(?=\s+(?:Account|Page|Service)|\n)/im,
            )?.[1]
            ?.trim() ||
          null,
        AccountNumber:
          // KGS format: "Account Number    <REDACTED-ACCT-SEG1> <REDACTED-ACCT-SEG2> <REDACTED-ACCT-SEG3>" — spaces between digit groups.
          // Separator is a bounded run of non-alnum OCR gunk (colon, #, period,
          // stray symbols) rather than an enumerated char class — see f1dc5e65.
          t.match(/Account\s+Number[^0-9A-Za-z\n]{0,6}([0-9 ]{10,30})/i)?.[1]?.replace(/\s/g, '') ||
          t.match(/account[^0-9A-Za-z\n]{0,6}([0-9\-]{6,20})/i)?.[1] ||
          null,
        ServiceAddress:
          // KGS: address is the line immediately before the city/state line (e.g. "BALDWIN CITY, KS")
          t.match(/([A-Z0-9][A-Z0-9 ]{4,49})\s*\n\s*[A-Z][A-Z ]+,\s*KS/)?.[1]?.trim() ||
          // Street number + street name pattern
          t.match(/(\d{2,5}\s+[A-Z][A-Z0-9 ]+(?:ST|AVE|DR|BLVD|LN|RD|CT|WAY|PKWY|HWY)\b)/i)?.[1]?.trim() ||
          // Generic labeled address
          t.match(/(?:service|delivery|billing)\s*address[\s:\n]+([^\n]{10,60})/i)?.[1]?.trim() ||
          null,
        // KGS meter row: "[MeterNum]   01-19-26   02-17-26   29   305   316..."
        // dates are MM-DD-YY; days are the 4th token on the row.
        // OCR sometimes renders the separator between dates as "~~" (tildes) — allow for it.
        BillingPeriodStart: (() => {
          const meterRow = t.match(/([A-Z0-9]{6,12})\s+(\d{2}-\d{2}-\d{2})\s*(?:~~\s*)?(\d{2}-\d{2}-\d{2})\s+(\d+)/);
          if (meterRow) return meterRow[2];
          return t.match(/(?:from|service\s*(?:from|period))[\s:]*(\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4})/i)?.[1] || null;
        })(),
        BillingPeriodEnd: (() => {
          const meterRow = t.match(/([A-Z0-9]{6,12})\s+(\d{2}-\d{2}-\d{2})\s*(?:~~\s*)?(\d{2}-\d{2}-\d{2})\s+(\d+)/);
          if (meterRow) return meterRow[3];
          return t.match(/(?:to|service\s*to|through|thru)[\s:]*(\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4})/i)?.[1] || null;
        })(),
        NumberOfDays: (() => {
          const meterRow = t.match(/([A-Z0-9]{6,12})\s+(\d{2}-\d{2}-\d{2})\s*(?:~~\s*)?(\d{2}-\d{2}-\d{2})\s+(\d+)/);
          if (meterRow) return meterRow[4];
          return t.match(/(\d+)\s*(?:day|billing\s*day)/i)?.[1] || null;
        })(),
        kWhConsumed: null,
        PeakDemandKW: null,
        NaturalGasTherms: (() => {
          // Standard therms patterns
          const thermMatch =
            t.match(/(?:therms?\s*used|total\s*therms?|gas\s*usage)[\s:]*([0-9,]+\.?\d*)/i)?.[1]?.replace(/,/g, '') ||
            t.match(/([0-9,]+\.?\d*)\s*therms?/i)?.[1]?.replace(/,/g, '') ||
            null;
          if (thermMatch) return thermMatch;
          // KGS uses Mcf (not therms). 1 Mcf = 1 Dth = 10 therms, converted with UNIT_TO_BASE.DTh (see the Mcf note above).
          // Patterns: "Current  29  1.100  0.038" (meter row) or "Mcf Billed: 1.100"
          const mcfMatch =
            t.match(/Current\s+\d+\s+([\d.]+)\s+[\d.]/)?.[1] || t.match(/Mcf\s+Billed[\s:]*(\d+\.?\d*)/i)?.[1] || null;
          if (mcfMatch) return String(convertUnit(parseFloat(mcfMatch), 'DTh', 'Therms'));
          return null;
        })(),
        NaturalGasCCF: t.match(/([0-9,]+\.?\d*)\s*(?:ccf|hundred\s*cubic\s*feet)/i)?.[1]?.replace(/,/g, '') || null,
        GasCharge: _gasChargeM?.[1]?.replace(/,/g, '') || null,
        CustomerCharge: _custChargeM?.[1]?.replace(/,/g, '') || null,
        FuelAdjustment: _fuelAdjM?.[1]?.replace(/,/g, '') || null,
        MeterReadPrevious: _prevReadM?.[1]?.replace(/,/g, '') || null,
        MeterReadCurrent: _currReadM?.[1]?.replace(/,/g, '') || null,
        MeterReadDifference: _readDiffM?.[1]?.replace(/,/g, '') || null,
        ThermFactor: _thermFactorM?.[1] || null,
        TotalAmountDue:
          t
            .match(/(?:amount\s*due|total\s*(?:current\s*)?(?:charges?|bill))[\s:$]*(\-?[0-9,]+\.[0-9]{2})/i)?.[1]
            ?.replace(/,/g, '') || null,
        TotalCurrentCharges:
          t.match(/total\s*current\s*charges[\s:$]*(\-?[0-9,]+\.[0-9]{2})/i)?.[1]?.replace(/,/g, '') || null,
        RateSchedule:
          // KGS: "Rate Schedule: General Service Sm" — capture full name including Sm/Lg/Med suffix
          t.match(/Rate[\s:]+(?:Schedule[\s:]+)?([A-Za-z ]+(?:Sm|Lg|Med))\b/i)?.[1]?.trim() ||
          t.match(/rate[\s:]*(?:schedule|code)?[\s:]*([A-Z0-9\-]{2,12})/i)?.[1] ||
          null,
        MeterNumber:
          // KGS: meter number like "0322A82382" appears before a date pair on the meter row
          t.match(/\b([A-Z0-9]{8,12})\s+\d{2}-\d{2}-\d{2}\s+\d{2}-\d{2}-\d{2}/)?.[1] ||
          t.match(/meter[^0-9A-Za-z\n]{0,6}([A-Z0-9\-]{4,20})/i)?.[1] ||
          null,
        _utilityName: company,
      };
    },
  },
  {
    name: 'City of Louisburg',
    fileFirst: true, // read before the other rules when a file holds its pages (see _pickFileRule)
    // Handles BOTH the pre-Dec-2025 "ACCOUNT SUMMARY" detach-stub format
    // AND the Dec-2025+ "Customer Account Information" layout the city
    // adopted when migrating billing software. Mixed utility bills
    // (GAS + WATER + SEWER + STORMWATER + WATER PROTECTION FEE) all end
    // up on one page; this rule returns one bill row per page with every
    // line-item populated. Verified against the 63-page Client A USD
    // 416 bill dump on 2026-04-14 — 53 customer bills, 0 field issues.
    detect: (t) =>
      /louisburgkansas\.gov|City\s*of\s*Louisburg|215\s*S\.?\s*Broadway/i.test(t) &&
      /ACCOUNT\s*SUMMARY|Customer\s*Account\s*Information|Amount\s*Due\s*After|DETACH\s*AND\s*RETURN/i.test(t),
    extractAll: function (t) {
      const pages = _lbg_splitPages(t);
      // extract() now returns an array of per-commodity bills per page
      // (Update 81). flatMap flattens, and _pageIndex stamps the same
      // index on every commodity split from the same page.
      const _unmatchedPages = [];
      // Per-page extraction with the whole file's flat-fee witness (backlog 913c02a9): a first pass
      // reads every page alone; the amount most Stormwater lines agree on is then given to the
      // pages whose lines did not add up to their printed Current Bill, and each is read again. A
      // re-read replaces the first read only when it clears the mismatch.
      const _readPage = (p, i, opts) => {
        const r = this.extract(p, opts);
        if (!r) {
          if (p.trim().length > 50) {
            const pageNums = [...p.matchAll(/%%PAGE_(\d+)%%/g)].map((m) => parseInt(m[1]));
            _unmatchedPages.push({
              pageNums: pageNums.length ? pageNums : [i + 1],
              preview: p.trim().slice(0, 200),
              // Full page text (not the 200-char preview) so a downstream
              // fallback can retry this page against OTHER UTILITY_RULES —
              // e.g. an Utility E electric page mixed into a Client A multi-
              // utility scan. See _unmatchedToSyntheticBills. Bug: combined
              // Client A+Utility E PDFs silently dropped the Utility E pages.
              pageText: p,
            });
          }
          return [];
        }
        const arr = Array.isArray(r) ? r : [r];
        for (const b of arr) b._pageIndex = i + 1;
        return arr;
      };
      let _perPage = pages.map((p, i) => _readPage(p, i));
      const _firstPass = _perPage.flat();
      const _peerStorm = _lbg_peerStormCharge(_firstPass);
      const _commoditiesByAcct = _lbg_commoditiesByAccount(_firstPass);
      _perPage = _perPage.map((arr, i) => {
        if (!arr.length) return arr;
        const opts = {};
        if (_peerStorm != null && arr.some((b) => b._pageTotalMismatch)) opts.peerStorm = _peerStorm;
        // Backlog b4a4a7b9: a Fuel Adjustment worked out as a residual trusts that every other
        // commodity was read. A commodity whose label OCR'd to noise leaves no trace on its own
        // page, but the same account prints it on its other pages in this file.
        const acct = arr[0].AccountNumber;
        if (arr.some((b) => b._auto_derived_FuelAdjustment) && acct && _commoditiesByAcct[acct]) {
          const have = new Set(arr.map((b) => b.Commodity));
          const missing = [..._commoditiesByAcct[acct]].filter((c) => c !== 'Gas' && !have.has(c));
          if (missing.length) opts.missingSlots = missing;
        }
        if (opts.peerStorm == null && !opts.missingSlots) return arr;
        const again = _readPage(pages[i], i, opts);
        return again.length ? again : arr;
      });
      const bills = _perPage.flat();
      if (_unmatchedPages.length) bills._unmatchedPages = _unmatchedPages;
      // C6 (2026-12-30): a billing period is never copied from a neighbour bill (same Bill Date, same account or the
      // next bill). A bill whose date row did not read keeps no dates and is held below with the printed row shown.
      for (const b of bills) {
        if (!b.NumberOfDays && b.BillingPeriodStart && b.BillingPeriodEnd) {
          const _diff = calcDays(b.BillingPeriodStart, b.BillingPeriodEnd, false); // read-to-read
          if (_diff > 0 && _diff < 120) b.NumberOfDays = String(_diff);
        }
      }
      // ── Align billing periods across commodities from the same account ──
      // Different page formats (old, new, billing-inquiry) can extract
      // slightly different date ranges for the same billing cycle. Group
      // bills by account + approximate period, then align outliers to the
      // majority period so all commodities normalize to the same month.
      const _parseD = (s) => {
        if (!s) return null;
        const p = String(s).split('/');
        if (p.length !== 3) return null;
        return new Date(+(p[2].length === 2 ? '20' + p[2] : p[2]), +p[0] - 1, +p[1]);
      };
      const _fmtD = (d) => d.getMonth() + 1 + '/' + d.getDate() + '/' + d.getFullYear();
      const _midpoint = (b) => {
        const s = _parseD(b.BillingPeriodStart),
          e = _parseD(b.BillingPeriodEnd);
        return s && e ? new Date((s.getTime() + e.getTime()) / 2) : null;
      };
      const acctGroups = {};
      for (const b of bills) {
        const acct = b.AccountNumber || 'unknown';
        if (!acctGroups[acct]) acctGroups[acct] = [];
        acctGroups[acct].push(b);
      }
      for (const acctBills of Object.values(acctGroups)) {
        const withDates = acctBills.filter((b) => b.BillingPeriodStart && b.BillingPeriodEnd);
        if (withDates.length < 2) continue;
        // Cluster bills whose midpoints are within 20 days of each other
        const clusters = [];
        for (const b of withDates) {
          const mid = _midpoint(b);
          if (!mid) continue;
          const cluster = clusters.find((c) => Math.abs(c.mid - mid) < 20 * 86400000);
          if (cluster) cluster.bills.push(b);
          else clusters.push({ mid: mid.getTime(), bills: [b] });
        }
        for (const cl of clusters) {
          if (cl.bills.length < 2) continue;
          // Find the most common start/end pair
          const periodCounts = {};
          for (const b of cl.bills) {
            const key = b.BillingPeriodStart + '|' + b.BillingPeriodEnd;
            periodCounts[key] = (periodCounts[key] || 0) + 1;
          }
          const winner = Object.entries(periodCounts).sort((a, b) => b[1] - a[1])[0];
          const [winStart, winEnd] = winner[0].split('|');
          for (const b of cl.bills) {
            if (b.BillingPeriodStart !== winStart || b.BillingPeriodEnd !== winEnd) {
              // C6: the printed dates stay. A bill that prints another period than the rest of its cycle is held.
              b._periodDisagrees = { start: b.BillingPeriodStart, end: b.BillingPeriodEnd, others: winStart + ' to ' + winEnd };
              b._gateTripped = true;
              b._gateReasons = (b._gateReasons || []).concat([
                'This bill prints the period ' + b.BillingPeriodStart + ' to ' + b.BillingPeriodEnd + ', the other bills of this account in the same cycle print ' + winStart + ' to ' + winEnd + '. Check the date row on the PDF.',
              ]);
              if (!b._manualReview) {
                b._manualReview = true;
                b._manualReviewLabel = 'Billing period dates look wrong - held for manual confirmation';
              }
            }
          }
        }
      }

      const _parseDt = (s) => {
        if (!s) return null;
        const p = String(s).split('/');
        if (p.length !== 3) return null;
        return new Date(+(p[2].length === 2 ? '20' + p[2] : p[2]), +p[0] - 1, +p[1]);
      };

      // ── PERIOD CROSS-CHECK (backlog d178c906) ──
      // A monthly City bill covers 25 to 35 days, and each period starts on the day the last one
      // ended. A bill that breaks either rule, or whose date row had an unreadable column, is held
      // for review. It is never moved to a new date silently.
      const _pcByAcct = {};
      for (const b of bills) {
        if (!b.AccountNumber || !b.BillingPeriodStart || !b.BillingPeriodEnd) continue;
        (_pcByAcct[b.AccountNumber] = _pcByAcct[b.AccountNumber] || []).push(b);
      }
      for (const list of Object.values(_pcByAcct)) {
        const ends = [...new Set(list.map((b) => b.BillingPeriodEnd))].map((e) => ({ e, t: _parseDt(e).getTime() }));
        for (const b of list) {
          const reasons = [];
          const days = calcDays(b.BillingPeriodStart, b.BillingPeriodEnd, false);
          const st0 = _parseDt(b.BillingPeriodStart).getTime();
          // C2 (2026-12-30): a period of 36 to 45 days is no reason when its dates were printed (no unread
          // column) and its start is the end of this account's earlier bill. Only a period with no such proof is held.
          // 2026-12-31: the printed "# of Days" cell is a second printed fact. When it equals the count of the two printed dates
          // (no unread column), the period is proved at any length (a long irrigation period prints 853 days over 9/15/2023 to 1/15/2026).
          // A printed count that differs from the dates is held with both named (one of the two was misread).
          const _pd = b._printedDays == null ? null : Number(b._printedDays);
          const daysProved = !b._dateRowNote && _pd !== null && _pd === days;
          const datesProved = daysProved || (!b._dateRowNote && ends.some((x) => x.t === st0));
          if (_pd !== null && _pd !== days)
            reasons.push(
              'The date row prints ' + _pd + ' days, but its dates ' + b.BillingPeriodStart + ' to ' + b.BillingPeriodEnd + ' are ' + days +
                ' days. A date or the day count was misread. Verify against the bill.',
            );
          else if (!daysProved && (days < 25 || days > 45 || (days > 35 && !datesProved)))
            reasons.push(
              'Billing period ' + b.BillingPeriodStart + ' to ' + b.BillingPeriodEnd + ' is ' + days +
                ' days. A monthly bill is 25 to 35 days unless its start date is the end date of the earlier bill on this account (not the case here). The date row may be misread. Verify against the bill.',
            );
          const st = _parseDt(b.BillingPeriodStart).getTime();
          const prev = ends.filter((x) => x.t < st && calcDays(x.e, b.BillingPeriodStart, false) < 45).sort((x, y) => y.t - x.t)[0];
          const prevSame = ends.some((x) => x.t === st);
          if (!prevSame && prev)
            reasons.push(
              'Billing period starts ' + b.BillingPeriodStart + ', but this account\'s earlier bill ended ' + prev.e +
                '. Verify the start date against the bill.',
            );
          if (b._dateRowNote && /could not be read/.test(b._dateRowNote)) reasons.push(b._dateRowNote + '. Verify against the bill.');
          if (!reasons.length) continue;
          b._gateTripped = true;
          b._gateReasons = (b._gateReasons || []).concat(reasons);
          if (!b._manualReview) {
            b._manualReview = true;
            b._manualReviewLabel = 'Billing period dates look wrong - held for manual confirmation';
          }
        }
      }

      // A bill with no start or end (a column was left unread) has no period to check, but it is
      // still held: the unread column is the reason.
      for (const b of bills) {
        const unreadNote = b._dateRowNote && /could not be read/.test(b._dateRowNote);
        if (b.BillingPeriodStart && b.BillingPeriodEnd && (b.BillDate || !unreadNote)) continue;
        const note = b._dateRowNote && /could not be read/.test(b._dateRowNote) ? b._dateRowNote : 'The billing period dates did not read from the date row of this page';
        if ((b._gateReasons || []).some((r) => r.indexOf(note) === 0)) continue;
        b._gateTripped = true;
        b._gateReasons = (b._gateReasons || []).concat([note + '. The dates are not copied from another bill. Verify against the bill.']);
        if (!b._manualReview) {
          b._manualReview = true;
          b._manualReviewLabel = 'Billing period dates look wrong - held for manual confirmation';
        }
      }

      return bills;
    },
    extract: function (page, opts) {
      const isNewFormat = /Customer\s*Account\s*Information/i.test(page) || /Previous\s*Balance:/i.test(page);
      const isOldFormat =
        !isNewFormat &&
        /ACCOUNT\s*SUMMARY/i.test(page) &&
        /Amount\s*due\s*(?:on\s*or\s*before|Enclosed|after)/i.test(page);
      if (isNewFormat) return this._extractNew(page, opts);
      if (isOldFormat) return this._extractOld(page);
      // LGS (Large Gas Service) billing detail — gas-only page with
      // rate schedule like "LGS Primary Voltage - 2LGSF"
      //
      // GUARD (bug 37d5fb0e, 2026-07-14): "LGS" here collides with Utility E's
      // own "Large General Service" ELECTRIC rate class (2LGSE/2LGSF), and
      // Utility E prints the identical "Billing Details - service from
      // MM/DD/YYYY to MM/DD/YYYY" header on every bill it issues (see
      // _EVG_BILLING_DETAILS / Utility E rule detect() above). Three genuine
      // Utility E electric bills (LGS Secondary/Primary Voltage rate class)
      // were claimed by this branch and emitted as "City of Client A" gas
      // with garbage field values. Electric bills always carry kWh/kW
      // charge lines and Utility E-specific charge codes (Demand/Facilities/
      // TDC/ECA/EER/PTS/RkVA), none of which ever appear on a real
      // City-of-Client A gas bill. Refuse the gas route when any of
      // those electric signals are present so this rule can no longer
      // claim an electric bill.
      const _lgsLooksElectric =
        /\bkWh\b|\bRKVA\s+Used\b|\bKW\s+Used\b|Demand\s+Ch[gq]|Facilities\s+Ch[gq]|TDC\s+Ch[gq]|ECA\s+Ch[gq]|EER\s+Ch[gq]|PTS\s+Ch[gq]|RkVA\s+Ch[gq]/i.test(
          page,
        );
      if (/\bLGS\b/i.test(page) && /Billing\s*Detail/i.test(page) && /service\s*from/i.test(page) && !_lgsLooksElectric)
        return this._extractLGSDetail(page);
      if (
        /Billing\s*Detail|Bill(?:ing)?\s*(?:Detail|Summary)/i.test(page) &&
        /BILL\s+(?:GS|WT|SW|ST|FA|WP)/i.test(page)
      )
        return this._extractBillingDetail(page);
      if (/BILL\s+GS\s+\d|BILL\s+WT\s+\d/i.test(page) && /Service\s*(?:From|To)/i.test(page))
        return this._extractBillingDetail(page);
      if (
        /Utility\s*Billing\s*(?:Inquiry|History)/i.test(page) ||
        (/Due\s*Date/i.test(page) && /^\s*GS\s+[\d,.]+/m.test(page))
      )
        return this._extractBillingInquiry(page);
      if (/BILL\s+(?:GS|WT|SW|ST|FA|WP)/i.test(page)) return this._extractBillingDetail(page);
      if (/Due\s*Date/i.test(page) && /\bGS\b/i.test(page)) return this._extractBillingInquiry(page);
      if (/Account\s*(?:Number|#)/i.test(page) && /\b(?:GS|Gas|TOTAL)\b/i.test(page))
        return this._extractBillingInquiry(page);
      if (/\d{1,2}\/\d{1,2}\/\d{2,4}/.test(page) && /\$?\d[\d,]*\.\d{2}/.test(page)) {
        const r = this._extractOld(page);
        if (r && (Array.isArray(r) ? r : [r]).some((b) => b.TotalAmountDue || b.TotalCurrentCharges)) return r;
        const r2 = this._extractNew(page);
        if (r2 && (Array.isArray(r2) ? r2 : [r2]).some((b) => b.TotalAmountDue || b.TotalCurrentCharges)) return r2;
      }
      console.warn('[Louisburg] Unrecognized page format. First 500 chars:', page.slice(0, 500));
      return null;
    },
    _extractOld: function (page) {
      // Pre-clean: repair dates split mid-year by OCR ("11/1 5/25" →
      // "11/15/25"). Both pattern variants are needed — the first fixes
      // year-break splits, the second fixes the "year=1digit + extra"
      // variant.
      // C8 (2026-12-30): the crop-cell block is the new layout's own template cells. On an old-layout page those cells sit on other
      // rows (the fee cell reads "WATER" and the fee), so the block is never part of an old-layout page: the water protection fee is read once.
      const cleaned = page
        .replace(/%%LBG_CROP_FALLBACK%%\n[\s\S]*?\n%%LBG_CROP_FALLBACK_END%%\n?/, '')
        .replace(/(\d{1,2}\/\d)\s+(\d\/\d{2,4})/g, (_, a, b) => a + b)
        .replace(/(\d{1,2}\/\d{1,2}\/\d)\s+(\d{1,3})(?=\D)/g, '$1$2');

      const headerLine = cleaned.match(
        /Service\s*Address\s+([A-Z0-9][A-Z0-9 .,]+?)\s+Account[^0-9A-Za-z\n]{0,6}(\d{5,8})\s+Bill\s*Date[:;]?\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/i,
      );
      let ServiceAddress = headerLine?.[1]?.trim() || null;
      let AccountNumber = headerLine?.[2] || null;
      let BillDate = headerLine?.[3] || null;
      // Separator after "Account" is a bounded run of non-alnum OCR gunk
      // (colon, #, period, stray symbols), not an enumerated char class — f1dc5e65.
      if (!AccountNumber)
        AccountNumber = cleaned.match(/Account[^0-9A-Za-z\n]{0,6}(\d{5,8})\s+Bill\s*Date/i)?.[1] || null;
      if (!BillDate) BillDate = cleaned.match(/Bill\s*Date[:;]?\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/i)?.[1] || null;
      if (!ServiceAddress)
        ServiceAddress =
          cleaned.match(/Service\s*Address:?\s+([A-Z0-9][A-Z0-9 .,]+?)(?:\s+Account|\s+Amount|\n)/i)?.[1]?.trim() ||
          null;

      // Customer name line tolerates OCR dropping the leading "U" from
      // "USD" (common — "2 SD 999 HIGH SCHOO 4 Please remit"). 1-3
      // uppercase letters before the district number covers USD / SD /
      // USO variants. District number is captured generically.
      let CustomerName = null;
      const nameMatch = cleaned.match(/\b[A-Z]{1,3}\s*(\d{3,4})[\s\-_:]+([A-Z][A-Z .&\-]{2,40})/);
      if (nameMatch) {
        const district = nameMatch[1];
        const tail = nameMatch[2]
          .replace(/\s+/g, ' ')
          .trim()
          .replace(/[.\s\-]+$/, '');
        if (tail.length >= 3) CustomerName = 'USD ' + district + ' ' + tail;
      }
      if (!CustomerName && AccountNumber) CustomerName = _lbg_facilityLookup(AccountNumber);

      // Billing period — a line with two MM/DD/YY dates. Tolerates OCR
      // garbling the second date (e.g. "10/15/25  1 15128" for "11/15/25").
      let BillingPeriodStart = null;
      let BillingPeriodEnd = null;
      for (const raw of cleaned.split(/\r?\n/)) {
        const ln = raw.trim();
        const m = ln.match(/^(\d{1,2}\/\d{1,2}\/\d{2,4})\s+(\d{1,2}\/\d{1,2}\/\d{2,4})$/);
        if (m) {
          BillingPeriodStart = m[1];
          BillingPeriodEnd = m[2];
          break;
        }
        // Fallback: dates with surrounding text (e.g., "Service Period 01/15/25 to 02/14/25")
        if (!BillingPeriodStart) {
          const m3 = ln.match(/(\d{1,2}\/\d{1,2}\/\d{2,4})\s+(?:to|through|-)?\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/i);
          if (m3) {
            BillingPeriodStart = m3[1];
            BillingPeriodEnd = m3[2];
            break;
          }
        }
        const m2 = ln.match(/^(\d{1,2}\/\d{1,2}\/\d{2,4})\s+/);
        if (m2 && !BillingPeriodStart) {
          BillingPeriodStart = m2[1];
          const sp = m2[1].split('/');
          const mo = parseInt(sp[0]);
          const yr = sp[2];
          const nextMo = mo >= 12 ? 1 : mo + 1;
          const nextYr = mo >= 12 ? String(parseInt(yr) + 1) : yr;
          BillingPeriodEnd = nextMo + '/15/' + nextYr;
          BillingPeriodEnd = '_inferred';
        }
      }
      if (BillingPeriodEnd === '_inferred' && BillingPeriodStart) {
        const sp = BillingPeriodStart.split('/');
        const mo = parseInt(sp[0]);
        const day = parseInt(sp[1]);
        const yr = sp[2];
        const nextMo = mo >= 12 ? 1 : mo + 1;
        const nextYr = mo >= 12 ? String(parseInt(yr) + 1) : yr;
        BillingPeriodEnd = nextMo + '/' + day + '/' + nextYr;
      }

      // Scan each service line by label prefix. Multi-service pages
      // (gas + water + sewer + wpf + storm) get captured in one pass.
      const lines = cleaned.split(/\r?\n/);
      let gasLine = null,
        stormLine = null,
        sewerLines = [],
        waterLines = [],
        wpfLines = [],
        fuelAdjLine = null;
      for (const ln of lines) {
        const trim = ln.trim();
        if (/^\d{3}\s*-\s*(water|gas|sewer|storm)/i.test(trim)) continue;
        if (/Previous\s*Balance/i.test(trim)) continue;
        if (_LBG_FUEL_ADJ_LABEL.test(trim) && !fuelAdjLine)
          fuelAdjLine = trim;
        else if (/\bG[A4]S\b/i.test(trim) && !/[FE][UO][EL]|ADJ/i.test(trim) && !gasLine) gasLine = trim;
        else if (/STORM\s*W[A4]TER\b/i.test(trim) && !stormLine) stormLine = trim;
        else if (/\bS[E3]W[E3]R\b/i.test(trim)) sewerLines.push(trim);
        else if (/\bW[A4]TER\s*PROT[E3]CTION\s*F[E3][E3]\b/i.test(trim)) wpfLines.push(trim);
        else if (/\bW[A4]TER\b/i.test(trim) && !/PROTECTION|STORM/i.test(trim)) waterLines.push(trim);
      }

      const parseLine = (line) => {
        if (!line) return { usage: null, charge: null, prevRead: null, currRead: null };
        const nums = _lbg_tokens(line);
        if (!nums.length) return { usage: null, charge: null, prevRead: null, currRead: null };
        const rawTokens = [...line.matchAll(/-?\.\d+|-?[\d,]+(?:\.\d+|-\d{2})?/g)].map((m) => m[0]);
        // RC1: a line that ends in a read cell prints no amount (handwriting over it): the charge is blank, never the read.
        const lineEndsInRead = _lbg_lineEndsInReadCell(rawTokens);
        const charge = lineEndsInRead ? null : _lbg_cleanCents(rawTokens[rawTokens.length - 1]);
        if (charge != null && charge > 0 && charge < 1 && rawTokens.length > 1) {
          console.warn('[Louisburg parseLine] Very low charge $' + charge + ' from line:', line);
        }
        let usage = 0,
          prevRead = null,
          currRead = null,
          rolledOver = false;
        if (lineEndsInRead && nums.length >= 2) {
          // [current, previous] or [current, previous, used]: no amount on this line
          const cur = nums[0],
            prv = nums[1];
          const printedUsed = nums.length >= 3 ? nums[2] : null;
          if (printedUsed !== null && _lbg_meterRolledOver(cur, prv, printedUsed, rawTokens[0])) {
            rolledOver = true;
            prevRead = prv;
            currRead = cur;
            usage = printedUsed;
          } else {
            prevRead = cur;
            currRead = prv;
            usage = printedUsed !== null ? printedUsed : null;
          }
        } else if (nums.length >= 4) {
          prevRead = nums[nums.length - 4] || nums[nums.length - 3];
          currRead = nums[nums.length - 3];
          const candidate = nums[nums.length - 2];
          if (candidate === currRead) {
            usage = 0;
          } else if (_lbg_meterRolledOver(nums[nums.length - 4], nums[nums.length - 3], candidate, rawTokens[rawTokens.length - 4])) {
            // RC1: the dial rolled over; the printed Used is 10^digits - previous + current
            rolledOver = true;
            usage = candidate;
            prevRead = nums[nums.length - 3];
            currRead = nums[nums.length - 4];
          } else if (candidate < 1000000 && candidate < prevRead) {
            usage = candidate;
            prevRead = nums[nums.length - 4];
            currRead = nums[nums.length - 3];
          }
        } else if (nums.length === 3) {
          prevRead = nums[0];
          currRead = nums[1];
          usage = Math.abs(currRead - prevRead);
        }
        // Ensure prevRead <= currRead so StartRead = lower/previous
        // reading and EndRead = higher/current reading. The old format
        // column order can be Present then Previous (current first),
        // which would otherwise swap the reads.
        if (!rolledOver && prevRead != null && currRead != null && prevRead > currRead) {
          const tmp = prevRead;
          prevRead = currRead;
          currRead = tmp;
        }
        return { usage, charge, prevRead, currRead };
      };

      const gas = parseLine(gasLine);
      const storm = parseLine(stormLine);
      const _sumLines = (lns) =>
        lns.reduce((acc, ln) => _lbg_mergeMetered(acc, parseLine(ln)), null) || parseLine(null);
      // Sewer: one line per water meter (a second meter prints a second SEWER line); usage and charge are added, as for
      // WATER. A line that ends on the same current read as an earlier one is the same meter (two meters never share a
      // read), so it is not added. A line whose printed Used is not its current read minus its previous read (no dial
      // rollover) is a misread: the bill is held, the usage is never guessed.
      const sewerCounted = sewerLines.filter((ln, i) => {
        const cur = parseLine(ln).currRead;
        return cur == null || !sewerLines.slice(0, i).some((earlier) => parseLine(earlier).currRead === cur);
      });
      const sewer = _sumLines(sewerCounted);
      const sewerReadsDisagree =
        sewerCounted.some((ln) => {
          const one = parseLine(ln);
          return one.prevRead != null && one.currRead != null && one.usage != null && one.currRead - one.prevRead !== one.usage && !_lbg_meterRolledOver(one.currRead, one.prevRead, one.usage, null);
        });
      const water = _sumLines(waterLines);
      const wpf = _sumLines(wpfLines);
      const fuelAdj = parseLine(fuelAdjLine);
      let signedFuelAdj = fuelAdj.charge;
      if (signedFuelAdj == null) {
        const faMatch = cleaned.match(_LBG_FUEL_ADJ_AMOUNT_RE);
        if (faMatch) {
          signedFuelAdj = parseFloat(faMatch[1].replace(/[\$,]/g, ''));
          if (signedFuelAdj > 0 && /[\d,]+\.\d{2}\s*-/i.test(faMatch[0])) signedFuelAdj = -signedFuelAdj;
          if (signedFuelAdj > 0 && /\(\s*\$?[\d,]+\.\d{2}\s*\)/.test(faMatch[0])) signedFuelAdj = -signedFuelAdj;
        }
      }
      signedFuelAdj = _lbg_fuelAdjSign(signedFuelAdj);
      // Water and sewer share the same meter — usage should match. A line that prints its own usage keeps it (RC1);
      // a usage is copied from the other line only when this line prints none (the page prints one usage for both).
      if ((!water.usage || water.usage === 0) && (water.charge || (waterLines.length && water.charge == null))) {
        water.usage = sewer.usage || wpf.usage || 0;
      }
      if (sewer.charge && (!sewer.usage || sewer.usage < 10) && water.usage > 0 && sewer.prevRead == null && sewer.currRead == null) {
        sewer.usage = water.usage;
      }

      const TotalAmountDue =
        cleaned.match(/Amount\s*due\s*(?:on\s*or\s*before)?[^$\n]*\$\s*([\d,]+\.\d{2})/i)?.[1]?.replace(/,/g, '') ||
        cleaned.match(/Amount\s*due\s*after[^$\n]*\$\s*([\d,]+\.\d{2})/i)?.[1]?.replace(/,/g, '') ||
        null;

      if (!TotalAmountDue && !gas.charge && !water.charge && !sewer.charge && !storm.charge) return null;

      // Update 81: emit one bill per commodity that has a real charge.
      // Same per-commodity splitting as _extractNew above.
      const shared = {
        UtilityCompany: 'City of Louisburg',
        BillFormat: 'old',
        CustomerName,
        AccountNumber,
        ServiceAddress,
        BillDate,
        BillingPeriodStart,
        BillingPeriodEnd,
        NumberOfDays: null,
        RateSchedule: null,
        MeterNumber: null,
      };
      const bills = [];
      if (gas.charge != null && gas.charge !== 0) {
        const r = _lbg_gasRate(BillingPeriodEnd || BillingPeriodStart || BillDate);
        const gasPeriod = BillingPeriodEnd || BillingPeriodStart || BillDate;
        const gasLine = _lbg_resolveGasLine(gas.charge, gas.usage, gasPeriod, null, 0, signedFuelAdj);
        const gasBase = {
          ...shared,
          Commodity: 'Gas',
          StartRead: gas.prevRead || null,
          EndRead: gas.currRead || null,
          NaturalGasTherms: billValueOrNull(gasLine.usage),
          _gasUsageRateProved: gasLine.rateProved || undefined,
          CustomerCharge: r.baseCharge,
          FuelAdjustment: signedFuelAdj,
        };
        if (gasLine.skip) {
          console.warn(
            '[Louisburg] Skipping suspicious gas bill: charge $' +
              gas.charge.toFixed(2) +
              ' < base $' +
              r.baseCharge +
              ' with 0 usage on page',
            pageIdx,
          );
        } else if (gasLine.held) {
          bills.push(_lbg_heldGasBill(gasBase, gasLine.reason, gas.charge));
        } else {
          const gasWithFA = signedFuelAdj != null ? gasLine.gasTotal + signedFuelAdj : gasLine.gasTotal;
          bills.push({
            ...gasBase,
            GasCharge: gasLine.gasVariable,
            PrintedGasLine: gasLine.printedGasLine,
            TotalCurrentCharges: gasWithFA.toFixed(2),
            TotalAmountDue: gasWithFA.toFixed(2),
          });
        }
      }
      if (water.charge != null && water.charge !== 0) {
        const waterTotal = (water.charge + (wpf.charge || 0)).toFixed(2);
        bills.push({
          ...shared,
          Commodity: 'Water',
          StartRead: water.prevRead || null,
          // FIX (2026-08-25, gas-app-extraction batch, backlog TBD): `||
          // null` silently discarded a genuine zero-usage reading (a
          // meter that reads identical start/end, e.g. an unused
          // irrigation line) — `0 || null` evaluates to `null` in JS.
          // `!= null` preserves 0 while still nulling a real missing value.
          WaterUsage: water.usage != null ? water.usage : null,
          WaterCharge: water.charge,
          WaterProtectionFee: wpf.charge,
          TotalCurrentCharges: waterTotal,
          TotalAmountDue: waterTotal,
          ..._lbg_chargeLinesProp({ WaterCharge: water, WaterProtectionFee: wpf }),
          ..._lbg_meterReadsProp(water),
        });
      }
      // RC1: a WATER row whose amount cell is unreadable (handwriting over it) is SHOWN with no charge and held for
      // review, never dropped and never given the previous read as its charge. The page total minus the other lines is
      // named in the label as the value to confirm; it is not stored.
      if (waterLines.length && water.charge == null && !water.held) {
        const otherLines = [gas.charge, signedFuelAdj, storm.charge, sewer.charge, wpf.charge].reduce((sum, v) => sum + (v || 0), 0);
        const pastDue = parseBillNumber(cleaned.match(/Past\s*due\s*balance:?\s*\$?\s*([\d,]*\.\d{2})/i)?.[1]);
        const missing = TotalAmountDue != null && !pastDue ? Math.round((parseFloat(TotalAmountDue) - otherLines) * 100) / 100 : null;
        bills.push({
          ...shared,
          Commodity: 'Water',
          StartRead: water.prevRead || null,
          WaterUsage: water.usage != null ? water.usage : null,
          WaterCharge: null,
          WaterProtectionFee: wpf.charge,
          TotalCurrentCharges: null,
          TotalAmountDue: null,
          _gateTripped: true,
          _gateReasons: ['The Water amount is not readable on the page'],
          _manualReview: true,
          _manualReviewLabel:
            'Water charge is not readable on the page (handwriting over it) - held for manual confirmation' +
            (missing != null && missing > 0 ? '. The page total minus the other lines is $' + missing.toFixed(2) : ''),
          ..._lbg_chargeLinesProp({ WaterProtectionFee: wpf }),
          ..._lbg_meterReadsProp(water),
        });
      }
      if (sewer.charge != null && sewer.charge !== 0) {
        const sewerTotal = sewer.charge.toFixed(2);
        const sewerBill = {
          ...shared,
          Commodity: 'Sewer',
          SewerUsage: sewer.usage != null ? sewer.usage : null,
          SewerCharge: sewer.charge,
          TotalCurrentCharges: sewerTotal,
          TotalAmountDue: sewerTotal,
          ..._lbg_chargeLinesProp({ SewerCharge: sewer }),
          ..._lbg_meterReadsProp(sewer),
        };
        if (sewerReadsDisagree)
          _lbg_flagHeld([sewerBill], 'A SEWER line prints a Used that is not its current read minus its previous read', 'Sewer usage of two meters is not proved by the reads - held for manual confirmation');
        bills.push(sewerBill);
      }
      if (storm.charge != null && storm.charge !== 0) {
        const stormTotal = storm.charge.toFixed(2);
        bills.push({
          ...shared,
          Commodity: 'Stormwater',
          StormWaterCharge: storm.charge,
          TotalCurrentCharges: stormTotal,
          TotalAmountDue: stormTotal,
        });
      }
      // A SEWER line is on the page but its amount cannot be read (a stamp or a mark over it): the bill is SHOWN with no
      // charge and held, never dropped. The usage is kept only when the two printed reads prove it.
      if (sewerLines.length && sewer.charge == null && !bills.some((b) => b.Commodity === 'Sewer')) {
        const sewerReadsDiff = sewer.prevRead != null && sewer.currRead != null ? sewer.currRead - sewer.prevRead : null;
        bills.push({
          ...shared,
          Commodity: 'Sewer',
          SewerUsage: sewerReadsDiff > 0 ? sewerReadsDiff : null,
          SewerCharge: null,
          TotalCurrentCharges: null,
          TotalAmountDue: null,
          _gateTripped: true,
          _gateReasons: ['The Sewer amount is not readable on the page'],
          _manualReview: true,
          _manualReviewLabel: 'Sewer charge is not readable on the page - held for manual confirmation',
          ..._lbg_meterReadsProp(sewer),
        });
      }
      // A fuel word is on the page but no FUEL ADJUSTMENT amount was read from it (the label or the amount is garbled):
      // the gas total leaves the adjustment out. Held, never saved short. A page with no fuel word prints none.
      // The line under the GAS line that has words, no commodity label and no amount is that fuel line with its label lost
      // in the scan ("rueaowstvent 143.0%"): the same hold applies.
      const _cleanedLines = cleaned.split('\n');
      const _gasLineIdx = _cleanedLines.findIndex((l) => /\bG[A4]S\b/i.test(l) && /\d{3}/.test(l));
      const _lineAfterGas = _gasLineIdx >= 0 ? _cleanedLines.slice(_gasLineIdx + 1).find((l) => l.trim()) || '' : '';
      const _fuelLabelLost = /[A-Za-z]{5,}/.test(_lineAfterGas) && !/STORM|SEWER|W[A4]TER|PAST|AMOUNT|GAS|DUE|BALANCE|PENALT|NOTE|PAY/i.test(_lineAfterGas) && !/\d+\.\d{2}\s*-?\s*$/.test(_lineAfterGas.trim());
      if (signedFuelAdj == null && (/F[uU][eE][lL1]/.test(cleaned) || _fuelLabelLost))
        _lbg_flagHeld(
          bills.filter((b) => b.Commodity === 'Gas' && !b._manualReview),
          'The FUEL ADJUSTMENT amount of the gas bill is not readable on the page, so the gas total is not proved. Check the PDF.',
          'Fuel adjustment not readable - held for manual confirmation',
        );
      // The page prints one Amount due. With no past due balance it is the sum of the printed lines (gas with its fuel
      // adjustment, water with its protection fee, sewer, storm water). A page whose bills do not add up to it has a
      // misread or a missing line; the page cannot say which. The Water bill of the page is held (the amount a stamp or
      // a scan mark changes most); the Sewer line has its own reads check, the Storm water line is a fixed $4 and the
      // Gas line has its own checks. Holding every bill of the page held right bills with it (measured: 28 of 36).
      const _oldPastDue = parseBillNumber(cleaned.match(/Past\s*due\s*balance:?\s*\$?\s*([\d,]*\.\d{2})/i)?.[1]);
      if (TotalAmountDue != null && !_oldPastDue && bills.length && !bills.some((b) => b.Commodity === 'Other')) {
        const _printedDue = parseFloat(TotalAmountDue);
        const _lineSum = bills.reduce((sum, b) => sum + (parseBillNumber(b.TotalCurrentCharges) || 0), 0);
        if (isFinite(_printedDue) && Math.abs(_lineSum - _printedDue) > 0.05) {
          _lbg_flagHeld(
            bills.filter((b) => b.Commodity === 'Water'),
            'The bills of the page add to $' + _lineSum.toFixed(2) + ' but the printed Amount due is $' + _printedDue.toFixed(2) + '. A line is misread or missing. Check the PDF.',
            'Page lines do not add up to the printed Amount due - held for manual confirmation',
          );
        }
      }
      if (bills.length === 0 && TotalAmountDue) {
        bills.push({ ...shared, Commodity: 'Other', TotalCurrentCharges: TotalAmountDue, TotalAmountDue });
      }
      return bills;
    },
    _extractNew: function (page, opts) {
      opts = opts || {};
      // Strip the Client A targeted-crop OCR fallback block (backlog
      // 37d5fb0e-fueladj follow-up, 2026-09-14 — bill-analysis.js
      // _lbgNeedsCropFallback / the page-processing loop's crop-fallback
      // block) OUT of the main page text before ANY parsing below ever sees
      // it. The crop block is consulted separately, later, near
      // CurrentBillTotal — and ONLY to fill fields the main pass below found
      // nothing for at all. Leaving it inline here would let the main
      // per-line loop pick up a duplicate WATER/SEWER/etc. line from the
      // crop and double-count a field a multi-meter account genuinely prints
      // twice.
      const _lbgCropFallbackText =
        page.match(/%%LBG_CROP_FALLBACK%%\n([\s\S]*?)\n%%LBG_CROP_FALLBACK_END%%/)?.[1] || null;
      page = page.replace(/%%LBG_CROP_FALLBACK%%\n[\s\S]*?\n%%LBG_CROP_FALLBACK_END%%\n?/, '');
      // Position read (computations/bill-layout.js; appended to the page text by app/bill-analysis.js
      // after OCR, markers BILL_LAYOUT.MARK): the charge rows and the two page totals, each label set
      // by its slot on the page and each value taken from the amount column. When the block is present
      // the rows loop, the Fuel Adjustment reader and the two totals read ITS lines (one path per
      // field); the raw page lines are the fallback, and the reason is kept on every bill of the page
      // (_readMode 'position' | 'text', _readFallbackReason). Account, address, dates and balances
      // are still read from the page text.
      const _posBlock = page.match(/%%POSITION_READ%%[^\n]*\n([\s\S]*?)\n%%POSITION_READ_END%%/);
      const _posFallback = page.match(/%%POSITION_READ_FALLBACK%%[^\n]*/);
      // A value cell the engine re-read and could not prove by the page sum: "%%POSITION_HELD%% GAS::
      // <reason>" (one line per cell, before the block). That slot's value is null and HELD with the
      // engine's reason: never reconciled from the Current Bill, never derived as a residual.
      const _posHeld = {};
      for (const _hm of page.matchAll(/%%POSITION_HELD%%\s*([^:\n]+)::\s*([^\n]*)/g)) _posHeld[_hm[1].trim().toUpperCase()] = _hm[2].trim();
      page = page
        .replace(/%%POSITION_READ%%[^\n]*\n[\s\S]*?\n%%POSITION_READ_END%%\n?/, '')
        .replace(/%%POSITION_READ_FALLBACK%%[^\n]*\n?/, '')
        .replace(/%%POSITION_HELD%%[^\n]*\n?/g, '');
      const _rowsText = _posBlock ? _posBlock[1] : null;
      const _readMode = _rowsText != null ? 'position' : 'text';
      const _readFallbackReason =
        _rowsText != null
          ? null
          : _posFallback
            ? _posFallback[0].replace(/^%%POSITION_READ_FALLBACK%%\s*/, '')
            : 'no position read for this page (text layer, or OCR before the position reader)';
      // New account number shape: "NN-NNNNNN-NN". Tolerate OCR "(" or
      // "O" in place of leading zero.
      const acctRaw = page.match(/([\d(O]{2}-\d{6}-\d{2})/)?.[1] || null;
      let AccountNumber = acctRaw ? acctRaw.replace(/[(O]/g, '0') : null;
      // Fallback: 7-10 digit account after "Account Number:" label (LGS bills).
      // Bounded non-alnum gap tolerates OCR gunk (colon misread as period, etc) — f1dc5e65.
      if (!AccountNumber) {
        const altAcct = page.match(/Account\s*(?:Number|#)\s*[^0-9A-Za-z\n]{0,6}(\d{7,10})/i)?.[1] || null;
        if (altAcct) AccountNumber = altAcct;
      }

      // Customer info row: "USD <NNN> <FACILITY> <SERVICE ADDRESS> <acct>"
      // District number is captured generically — no hardcoded IDs.
      // Address group was `\d+\s*[A-Z][...]` — required the digit run to be
      // followed (after optional whitespace) by a LETTER. Fix (2026-08-24,
      // defect #3 of the Client A 100%-accuracy gate): on the Site F EMS
      // account (NN-NNNNNN-00) one OCR pass reads the printed "105 S 5TH ST
      // E" as "1058 5STHE" — the direction letter "S" itself misread as
      // digit "8" (a known Tesseract confusable pair), leaving BOTH tokens
      // ("1058" and "5STHE") starting with a digit and no letter anywhere
      // near the first token. The old pattern can never match that shape
      // (every backtrack of the digit run still leaves a digit, not a
      // letter, immediately before the next boundary), so ServiceAddress
      // fell through to null even though a garbled-but-legible address was
      // printed right there. Broadened to accept the address token starting
      // with EITHER a digit or a letter — a strict superset of the old
      // class, so every input the old regex matched still matches identically
      // (same non-greedy minimal-length match); it only additionally accepts
      // the digit-led-with-no-nearby-letter shape this defect needed. Confirmed
      // against 7 other independent OCR passes of the same bill that read the
      // cleaner "105S 5THE" (still garbled, but self-consistent with this
      // same document's Utility E page printing "105 S 5TH ST E CLIENT A KS" for
      // the same property) — this also continues to match those unchanged.
      // FIX (2026-08-24, Client A visual audit bug #5): tolerate a bounded
      // run of OCR junk (a stray misread period, comma, etc.) landing
      // directly against the account-number digits with NO whitespace of
      // its own — e.g. real OCR text "825 WILDCAT DR                    .09-
      // 009002-00" (account NN-NNNNNN-00, Irrigation, Feb 2026 scan). The
      // old pattern required `\s+` to be immediately followed by the 2-char
      // digit class; that stray "." sat between the whitespace run and the
      // digits, so `\s+` was satisfied by the spaces but the very next
      // character was "." (not in `[\d(O]`), and no amount of backtracking
      // group3 could reach it either — the whole regex simply failed to
      // match, silently dropping a perfectly legible ServiceAddress to
      // null. Bounded to 3 junk chars (mirrors the existing bounded-gap
      // tolerance already used for "Account[^0-9A-Za-z\n]{0,6}" above) so
      // this can't accidentally swallow real address text.
      const custLine = page.match(
        /USD\s*(\d{3,4})[\s\-_:]+([A-Z][A-Z0-9 .&\-]{2,40}?)\s+([0-9A-Z][0-9A-Z .&\-]{3,50}?)\s+[^0-9A-Za-z\n]{0,3}[\d(O]{2}-\d{6}-\d{2}/,
      );
      let CustomerName = custLine ? 'USD ' + custLine[1] + ' ' + custLine[2].trim() : null;
      let ServiceAddress = custLine ? custLine[3].trim() : null;
      if (!CustomerName) {
        const m = page.match(/\b[A-Z]{1,3}\s*(\d{3,4})[\s\-_:]+([A-Z][A-Z .&\-]{2,40})/);
        if (m)
          CustomerName =
            'USD ' +
            m[1] +
            ' ' +
            m[2]
              .replace(/\s+/g, ' ')
              .trim()
              .replace(/[.\s\-]+$/, '');
      }
      if (!CustomerName && AccountNumber) CustomerName = _lbg_facilityLookup(AccountNumber);
      if (!ServiceAddress) {
        // Same broadening as the primary match above (digit-or-letter start)
        // for the last-resort per-line scan, used when the CustomerName
        // portion of the row didn't match the USD-prefixed pattern at all.
        for (const raw of page.split(/\r?\n/)) {
          // Same bounded-junk tolerance as the primary custLine match above
          // (bug #5) applied to this last-resort fallback too.
          const m = raw.match(/\b([0-9A-Z][0-9A-Z .]{3,40}?)\s+[^0-9A-Za-z\n]{0,3}[\d(O]{2}-\d{6}-\d{2}/);
          if (m) {
            ServiceAddress = m[1].trim();
            break;
          }
        }
      }
      // FIX (2026-08-24, Client A visual audit bug #4): normalize the
      // recurring OCR garble family for 105 S 5th St E (Site F EMS acct
      // NN-NNNNNN-00 / Maintenance Bldg acct NN-NNNNNN-00 — same physical
      // building, two accounts). Confirmed against 5 real bill renders
      // (Jan/Feb/Mar 2026) that this address NEVER extracts correctly on
      // either account: seen garbles include "105S STHE", "105 S5THE",
      // "105SSTHE", and (on Maint Bldg's own narrower-column print variant)
      // "105 S5TH E". All of these collapse, once whitespace is stripped,
      // to either "105SSTHE" (the "5" in "5TH" itself got misread as an
      // extra "S") or "105S5THE" (the "5" survived, just missing a space).
      // Normalizing on the whitespace-stripped form catches both families
      // without needing to enumerate every spacing permutation. Scoped
      // tightly to this one confirmed address (not a general address
      // reformatter) so it can't relabel an unrelated property.
      if (ServiceAddress && /^105S+5?THE$/i.test(ServiceAddress.replace(/\s+/g, ''))) {
        ServiceAddress = '105 S 5TH E';
      }
      // FIX (backlog 7a051fed): a further OCR garble family for this SAME
      // confirmed address (Site F EMS acct NN-NNNNNN-00): "Gas Bills May
      // 2026 - BES.pdf" and "SKM_C551i26081711320.pdf" both read the "S" in
      // "105 S 5TH E" as digit "8" instead (a second, distinct Tesseract
      // confusable of the same direction letter), producing "1058S 5STHE"
      // and "1058 5STHE" — which, whitespace-stripped, are "1058S5STHE" and
      // "10585STHE". The "105S+5?THE" pattern above can never match either
      // (both start "1058", not "105S"), so ServiceAddress fell through
      // unnormalized. Bounded to the two confirmed stripped forms only
      // ("1058" + optional "S" + "5STHE") — not a general reformatter, so it
      // cannot relabel a different real address.
      if (ServiceAddress && /^1058S?5STHE$/i.test(ServiceAddress.replace(/\s+/g, ''))) {
        ServiceAddress = '105 S 5TH E';
      }

      // FIX (2026-09-24, backlog 9b6ff356): the period row prints 5 dates in
      // order [BillingPeriodStart, BillingPeriodEnd, BillDate, PenaltyDate,
      // DueDate] — confirmed against the printed fixture values in
      // AI/_context/reference/ocr-harness/fixtures/client-a-gas-feb2026-hs-raw.txt
      // ("1/14/2026 2/18/2026 2/23/2026 3/11/2026 3/10/2026" against printed
      // BillDate 2/23/2026, PenaltyDate 3/11/2026). The prior code (a stale
      // inline comment above mis-ordered the fields as BillFrom/BillTo/
      // BillFor/BillDate/PenaltyDate) read dates[3] first, which is the
      // Penalty Date, not the Bill Date — wrong on 11/11 new-format bills
      // tested. dates[2] is the correct Bill Date index.
      let BillingPeriodStart = null;
      let BillingPeriodEnd = null;
      let BillDate = null;
      let _dateRowNote = null;
      let _printedDays = null;
      for (const raw of page.split(/\r?\n/)) {
        const row = _lbg_readDateRow(raw);
        if (row) {
          BillingPeriodStart = row.start;
          BillingPeriodEnd = row.end;
          BillDate = row.bill;
          _dateRowNote = row.note;
          _printedDays = row.days;
          break;
        }
      }

      // The new format puts the service label MID-LINE between the meter
      // reads and the charge: "138,771 139,070 299 WATER 30.20". Parse
      // relative to the label. With a position read, the rows are its lines (see _rowsText above).
      const lines = (_rowsText != null ? _rowsText : page).split(/\r?\n/);
      const parseMetered = (raw, labelRe, allowDecimalUsage) => {
        const m = raw.match(labelRe);
        if (!m) return null;
        const before = raw.slice(0, m.index);
        const after = raw.slice(m.index + m[0].length);
        // Colon-for-decimal-point tolerance ("335:33" -> "335.33") — the same
        // OCR-confusable already tolerated for TotalAmountDue's loose fallback
        // below ([.:]\\d{2}). Without it, "335:33"'s digit run stops at "335"
        // and the printed cents are silently dropped (defect: City of
        // Client A May 2026 Gas TotalCurrentCharges landed $0.33 short,
        // 315.47 vs printed 315.80 — traced to this exact truncation, not a
        // fabricated CustomerCharge split).
        const afterToks = [...after.matchAll(/-?[\d,]+(?:[.:]\d+|-\d{2})?/g)].map((x) => x[0]);
        // FIX (2026-08-25, backlog 964b13e2): prefer the trailing token that's
        // actually shaped like a printed charge (2-decimal cents via "." or
        // ":", or a trailing "-NN" cents suffix) over blindly taking the
        // first token. A handwritten annotation physically overlapping the
        // printed row (pen marks scanned into the image) can OCR into a
        // spurious integer sitting between the label and the real charge —
        // e.g. real bill text "GAS   248-%>   321.33" where "248" is OCR
        // noise from handwriting and "321.33" is the printed charge — and
        // afterToks[0] silently picked up the noise instead. With no
        // cents-shaped token the LAST bare run of 4+ digits is the charge with
        // its point lost ("9] To 99233" is 992.33 - the first token "9" was a
        // stray mark); only then the first token. ONE picker, _lbg_pickChargeToken.
        const chargeTok = _lbg_pickChargeToken(afterToks);
        const charge = _lbg_cleanCents(chargeTok ? chargeTok.replace(':', '.') : null);
        // FIX (2026-08-25, backlog 964b13e2): Tesseract frequently misreads
        // the thousands-comma in a multi-digit meter read as a decimal point
        // ("9,737" OCRs as "9.737") — the same comma/period confusable
        // already documented and fixed for dollar amounts elsewhere in this
        // file (_wreFixOcrDollar). Reads in this column are always whole
        // integers; the only legitimate decimal that appears here is the
        // 2-decimal-digit CCF-adjusted usage figure (e.g. "9,648.18"),
        // never a lone digit followed by exactly 3 decimal digits with no
        // thousands comma. Left uncorrected, "9.737" parses as a non-integer
        // decimal and silently drops out of integerTokens below, collapsing
        // a 3-reading line ("9,364 9,737 373 GAS") to just 2 tokens — which
        // then get treated as prevRead/currRead directly (min/max), swapping
        // the real Current Reading into StartRead and fabricating a usage of
        // ~9000 (real bill: StartRead became 374, EndRead 9364, Usage 8990,
        // instead of StartRead 9364, EndRead 9737, Usage 373).
        // FIX (2026-08-25, Client A batch 2, backlog TBD): broadened the
        // digit-run before the dot from a single digit to `\d+` — the same
        // misread also hits multi-digit reads (real bill: City of Client A
        // water meter, "147,327" OCR'd as "147.327", a 3-digit prefix). The
        // old single-digit-only pattern never matched that shape, so
        // "147.327" stayed a non-integer decimal and dropped out of
        // integerTokens exactly like the "9.737" case above — collapsing a
        // 3-reading water line to 2 tokens and swapping the real Previous
        // Reading (147,327) into a fabricated Usage figure while a smaller
        // stray token (1,897 — the REAL printed usage) got taken as
        // StartRead instead.
        //
        // Gas-only exception: a genuine 3-decimal usage figure that is the
        // LAST number before the commodity label is legitimate ONLY for gas
        // (real bill: City of Client A gas, "3.339 GAS" — a real
        // pressure/CCF-adjusted decimal-therms reading on a near-zero-usage
        // summer bill, not a misread comma). Water/sewer/stormwater usage is
        // always a whole number, so the identical shape there (real bill:
        // City of Client A water, "58,552" OCR'd as "58.552" then landing
        // as the last token before "WATER") IS always a misread comma and
        // must still be fixed. `allowDecimalUsage` (true only for the Gas
        // call site) gates a trailing-digit lookahead that skips the fix
        // ONLY on gas lines when nothing numeric follows in this "before"
        // segment — a misread comma on a meter READ is always followed by
        // at least one more numeric token (the next reading and/or usage
        // column), so requiring a following digit (when the exception even
        // applies) still safely distinguishes the two shapes without
        // touching the well-established single-digit "9.737" case.
        // FIX (2026-08-25, gas-app-extraction batch, backlog TBD): Tesseract
        // sometimes misreads EVERY thousands-comma in a 7+ digit meter read
        // as a period, producing 2+ dot-separated 3-digit groups with no
        // genuine decimal at all (real bill: water meter "4,354,383" OCR'd
        // as "4.354.383"; "4,333,409"/"4,409,255" OCR'd as "4.333.409"/
        // "4.409.255"). The single-dot fix below only converts the FIRST
        // dot-group to a comma and correctly leaves a trailing lone dot-group
        // as a genuine decimal — which is exactly right for gas (pressure-
        // adjusted usage prints as "2,905 6,456 3,611.367", a real decimal
        // that must survive) but wrong for water/sewer/stormwater, whose
        // usage/reads are always whole numbers. Scoped to `!allowDecimalUsage`
        // (never touches gas lines, so the real-decimal gas case above is
        // provably unaffected — verified against sweep data) and requires
        // 2+ dot-groups (a single dot-group is ambiguous between "comma
        // misread" and "genuine decimal", already handled by the existing
        // single-dot logic below).
        let beforeNorm = allowDecimalUsage ? _lbg_leadingOne(before) : before;
        if (!allowDecimalUsage) {
          beforeNorm = beforeNorm.replace(
            /(^|[^\d.,])(\d{1,3}(?:\.\d{3}){2,})(?!\d)/g,
            (m, pre, grp) => pre + grp.replace(/\./g, ','),
          );
        }
        const _commaFixRe = allowDecimalUsage
          ? /(^|[^\d.,])(\d+)\.(\d{3})(?!\d)(?=[^\d]*\d)/g
          : /(^|[^\d.,])(\d+)\.(\d{3})(?!\d)/g;
        const beforeFixed = beforeNorm.replace(_commaFixRe, '$1$2,$3');
        // Parse all numeric tokens in the before segment. Integers >=100
        // are meter reads; decimals >=100 are explicit usage columns (gas
        // CCF prints as "9,648.18"). Small decimals are bar-chart axis
        // labels and ignored.
        const allBefore = [...beforeFixed.matchAll(/-?[\d,]+(?:\.\d+)?/g)].map((x) =>
          parseFloat(x[0].replace(/,/g, '')),
        );
        // Backlog 8fe95f92: a mark on the scan can hide the first digit of the gas therms (printed
        // "1,086.18", read "T086.18" and then 86.18). The tell is a letter or bar glued to the front
        // of the last number before the label. The figure is kept, but flagged so a failed rate check
        // says why instead of blaming the charge. Gas only: it is the one usage column with decimals.
        let usageLeadGarble = false;
        if (allowDecimalUsage) {
          const _lastTok = [...beforeFixed.matchAll(/-?[\d,]+(?:\.\d+)?/g)].pop();
          if (_lastTok && _lastTok.index > 0 && /[A-Za-z|!]/.test(beforeFixed[_lastTok.index - 1]))
            usageLeadGarble = true;
        }
        const integerTokens = allBefore.filter((n) => Number.isInteger(n) && n >= 100);
        let usage = 0;
        // Tracks whether Case A below matched (3+ tokens, last ≈ diff of the
        // two preceding) so the reads-extraction step further down knows the
        // reads are at [-3]/[-2] — independent of the exact numeric value
        // stored in `usage`, which (per the fix below) is no longer always
        // equal to integerTokens[last]. FIX (2026-08-25, backlog 964b13e2):
        // previously the reads step re-derived "was this Case A" by checking
        // `usage === integerTokens[last]`, which broke the moment Case A
        // started preferring the cross-validated diff over the raw token.
        let usedThirdTokenAsUsage = false;
        let readsBand = null; // set by Case A below when the printed usage and the read difference differ by 3 or more
        // Case A: 3+ integer tokens with the last one equal to the diff
        // of the two preceding — the line printed "prev curr usage" and
        // the third int IS the explicit usage column. Water bills look
        // like "4,409,255 4,482,828 73,573 WATER $677.95" where
        // 73573 = 4482828 - 4409255.
        if (integerTokens.length >= 3) {
          const a = integerTokens[integerTokens.length - 3];
          const b = integerTokens[integerTokens.length - 2];
          const c = integerTokens[integerTokens.length - 1];
          const diffAB = Math.abs(b - a);
          // c !== b: when the two last tokens are equal they are the reads of a zero-usage meter
          // ("148 13,444 13,444", "148" is scan noise), not "prev curr usage" (a real Gas line
          // read as 13,296 therms for a printed 0).
          if (diffAB > 0 && c !== b && Math.abs(c - diffAB) <= Math.max(2, diffAB * 0.05)) {
            // FIX (2026-08-25, backlog 964b13e2): use the cross-validated
            // diff (a and b are two independently-OCR'd readings) rather than
            // the printed usage token c itself. Real bill: a diagonal QR-code
            // line crosses the printed "373" on the Usage column, and OCR
            // read it as "374" — a single-digit misread on an isolated
            // number with nothing else to cross-check it against. diffAB
            // (9,737 − 9,364 = 373) is corroborated by two separate reads
            // and is already verified within tolerance of c here, so it's
            // the more reliable value. This branch's own doc comment states
            // the invariant this format always follows: usage == diff (no
            // multiplier/pressure-factor case exists for these plain-integer
            // 3-token lines — that's Case B, decimals, below).
            usage = diffAB;
            usedThirdTokenAsUsage = true;
            // The printed usage and the read difference differ by more than the 2 of a one-digit misread (up to 5 percent):
            // one of the three numbers is misread and the page does not always say which. The line is held, never read
            // silently with the difference (the sewer line of the same meter can prove it, see the water bill below).
            if (!allowDecimalUsage && c !== diffAB && Math.abs(c - diffAB) > 2)
              readsBand = { printed: c, difference: diffAB, startRead: a, endRead: b };
          } else if (allowDecimalUsage && diffAB > 0 && c >= 1000 && Math.abs(c / 1000 - diffAB) < diffAB * 0.3) {
            // FIX (2026-08-25, gas-app-extraction batch, backlog TBD): OCR
            // fully dropped the decimal point (not just miscoded it as a
            // comma) on a gas pressure-adjusted usage figure, gluing it into
            // a plain integer 1000x too large — real bill: printed
            // "1,332.261" (therms) OCR'd as "1,332261" (comma survives,
            // decimal point vanishes, no dot anywhere to trigger the
            // single-dot fix above; diffAB=1,197, c/1000=1,332.261, 11.3%
            // relative error — within tolerance).
            //
            // Tolerance MUST stay tight (30%, matching Case B's own
            // documented — if not literally coded — 30% intent), not the
            // 100% first tried here: a real near-zero-usage bill with OCR
            // noise bleeding onto the meter-read line ("1111 10,648 10,649
            // GAS", where "1111" is column noise and there is no usage
            // token at all — genuine printed usage was ~1 therm, too small
            // to survive OCR) produced diffAB=9,537 (from the noise token)
            // and c=10,649, and a 100% tolerance let 10.649 through as a
            // "match" (99.9% relative error, pure coincidence of a large
            // diffAB) — a confirmed regression caught by the gas-app-
            // extraction sweep, fixed by tightening to 30% before shipping.
            // Gated strictly to gas (allowDecimalUsage) so a genuine large
            // water/sewer/stormwater integer read can never be
            // reinterpreted as a decimal.
            usage = c / 1000;
            usedThirdTokenAsUsage = true;
          }
        }
        // Case B: 2 integer reads + a decimal usage column AFTER the
        // second int. Gas CCF prints as "30,751 39,931 9,648.18 GAS"
        // where 9648.18 is the pressure-factor-adjusted usage (not the
        // raw subtraction 9180). Prefer the printed decimal when it's
        // within 30% of the subtraction.
        if (usage === 0 && integerTokens.length >= 2) {
          const prev = integerTokens[integerTokens.length - 2];
          const curr = integerTokens[integerTokens.length - 1];
          const computed = prev === curr ? 0 : Math.abs(curr - prev);
          const currIdx = allBefore.lastIndexOf(curr);
          const trailing = allBefore.slice(currIdx + 1);
          let decimalUsage = trailing.find(
            (n) => !Number.isInteger(n) && n >= 100 && (!computed || Math.abs(n - computed) < computed * 1.0),
          );
          // FIX (2026-08-25, Client A batch 2, backlog TBD): the >=100
          // floor above exists to reject bar-chart axis-label decimals, but
          // it also silently rejects a genuinely small decimal usage column
          // (real bill: City of Client A gas, near-zero-usage summer month,
          // "13,440 13,443 3.339 GAS" — printed usage 3.339 therms, below
          // the 100 floor, so this branch fell through to the raw
          // subtraction 3 and truncated the decimal). Magnitude alone can't
          // tell a real small usage figure from an axis label, so fall back
          // to position instead: accept a sub-100 decimal ONLY when it's the
          // token immediately following the current reading (trailing[0] —
          // nothing else printed between the reading and this number) AND
          // within 100% relative tolerance of the cross-validated read
          // diff, same tolerance already trusted for the >=100 case above.
          // Gated to `allowDecimalUsage` (gas only) — water/sewer/stormwater
          // usage is always a whole number, so a decimal reaching this far
          // there is OCR noise, not a legitimate small usage figure.
          if (decimalUsage == null && computed && allowDecimalUsage) {
            const adjacent = trailing[0];
            if (adjacent != null && !Number.isInteger(adjacent) && Math.abs(adjacent - computed) < computed * 1.0) {
              decimalUsage = adjacent;
            }
          }
          if (decimalUsage != null) usage = decimalUsage;
          else usage = computed;
        }
        // Extract meter reads: the two integer tokens before the usage
        // column are Previous and Current readings. Format on the bill
        // is "prev curr [usage] LABEL charge". Ensure prevRead <= currRead
        // so StartRead is always the lower/previous reading.
        let prevRead = null,
          currRead = null;
        // Case C: degraded OCR — fall back to last 3 numbers of any type.
        // Also handles the genuine zero-usage edge case (real bill:
        // "1  1  0 WATER $27.56", an unused irrigation meter reading
        // identical start/end): the >=100 floor on `integerTokens` above
        // exists to reject bar-chart axis-label noise bleeding onto this
        // line from an adjacent column, but it also throws away entirely
        // legitimate small reads like "1" and "1". FIX (2026-08-25,
        // gas-app-extraction batch, backlog TBD): previously only `usage`
        // was recovered from the unfiltered `reads` array here — StartRead/
        // EndRead were left null even though the same two numbers
        // (reads[0]/reads[1]) are right there and already trusted enough to
        // derive usage from. Populate them the same way the >=100 path
        // below does (min/max, so StartRead is always the lower reading).
        if (usage === 0 && integerTokens.length < 2 && allBefore.length >= 2) {
          const reads = allBefore.slice(-3);
          // A water, sewer or stormwater read and a usage are whole numbers. A point left in one of the last three
          // numbers is a comma OCR read as a point ("6.837650" for 6,837,650); subtracting it fabricates a usage
          // of millions. No usage is made up from such a line: the usage stays 0 and the plausibility checks hold the bill.
          if (!allowDecimalUsage && reads.some((n) => !Number.isInteger(n))) {
            usage = 0;
          } else if (reads.length >= 3) {
            usage = reads[2] > 0 && reads[2] < reads[0] ? reads[2] : Math.abs(reads[1] - reads[0]);
            prevRead = Math.min(reads[0], reads[1]);
            currRead = Math.max(reads[0], reads[1]);
          } else if (reads.length === 2) {
            usage = Math.abs(reads[1] - reads[0]);
            prevRead = Math.min(reads[0], reads[1]);
            currRead = Math.max(reads[0], reads[1]);
          }
        }
        if (integerTokens.length >= 2) {
          let r1, r2;
          if (integerTokens.length >= 3 && usage > 0 && usedThirdTokenAsUsage) {
            // 3+ tokens with last = usage → reads are at [-3] and [-2]
            r1 = integerTokens[integerTokens.length - 3];
            r2 = integerTokens[integerTokens.length - 2];
          } else {
            // 2 tokens → both are reads
            r1 = integerTokens[integerTokens.length - 2];
            r2 = integerTokens[integerTokens.length - 1];
          }
          prevRead = Math.min(r1, r2);
          currRead = Math.max(r1, r2);
          // A meter whose reading went DOWN (a credit): the printed Current is below the printed Previous, the usage is
          // the size of that fall and the line's charge is a credit. The page proves a negative usage; the sign is kept
          // (the minus mark is often lost in the scan), and the reads stay as printed. Without a credit charge the
          // line is a column mix-up and stays as before (reads put in order).
          if (!allowDecimalUsage && r1 > r2 && usage > 0 && usage === r1 - r2 && charge != null && charge < 0) {
            prevRead = r1;
            currRead = r2;
            usage = -usage;
          }
        }
        // Three numbers on a water line, the last one small against the second ("prev curr used"), and the used is not the
        // difference of the first two: one of the reads is misread. The usage computed from the last two numbers is then
        // not a printed value, and the page cannot say which number is wrong. The bill is held, never computed from them.
        let readsUnproved = null;
        if (readsBand)
          readsUnproved =
            'Reads ' + readsBand.startRead.toLocaleString('en-US') + ' and ' + readsBand.endRead.toLocaleString('en-US') + ' give ' + readsBand.difference.toLocaleString('en-US') + ' but the page prints the usage ' + readsBand.printed.toLocaleString('en-US') + '. One of the three numbers is misread. Check the PDF.';
        if (!allowDecimalUsage && integerTokens.length >= 3 && !usedThirdTokenAsUsage) {
          const _a = integerTokens[integerTokens.length - 3];
          const _b = integerTokens[integerTokens.length - 2];
          const _c = integerTokens[integerTokens.length - 1];
          if (_c > 0 && _c < _b / 5 && Math.abs(_c - Math.abs(_b - _a)) > Math.max(2, Math.abs(_b - _a) * 0.05))
            readsUnproved = 'Reads ' + _a.toLocaleString('en-US') + ' and ' + _b.toLocaleString('en-US') + ' do not give the printed usage ' + _c.toLocaleString('en-US') + '. One of the numbers is misread. Check the PDF.';
        }
        return {
          usage,
          charge,
          prevRead,
          currRead,
          readsUnproved,
          readsBand,
          usageLeadGarble,
          thousandsCandidates: charge == null ? _lbg_brokenThousandsCandidates(afterToks) : [],
        };
      };

      let gas = null,
        water = null,
        storm = null,
        sewer = null,
        wpf = null;
      // Each WATER PROTECTION line's own charge, kept so a dropped decimal point on one line can be
      // repaired alone (the wpf total above is the sum of these).
      const wpfParts = [];
      // Tracks whether a "GAS" label was ever matched on the page, even if no
      // charge token could be parsed after it (OCR reordered/garbled the
      // charge — see backlog 37f76621). Distinguishes "Gas section exists but
      // its charge is unrecoverable" (must be flagged) from "this page simply
      // has no Gas commodity" (nothing to flag).
      // FIX (2026-09-13, backlog 37d5fb0e-fueladj): generalized to the other
      // commodities so a printed-but-unparsed WATER/SEWER/STORMWATER/WATER
      // PROTECTION line is just as detectable as a printed-but-unparsed GAS
      // line was — see the Fuel-Adjustment derive-or-hold guard below, which
      // needs to know whether EVERY other commodity on the page confidently
      // extracted before it will ever derive a residual value.
      let gasLineSeen = false;
      let waterLineSeen = false;
      let wpfLineSeen = false;
      let sewerLineSeen = false;
      let stormLineSeen = false;
      for (const ln of lines) {
        // Skip section-header lines like "100- Water" and "300 - Gas":
        // those are column titles at the top of the bill layout and
        // contain no meter reads. When OCR collapses columns, the
        // "Previous Balance $5,145.91" text ends up on the same visual
        // line and the charge regex grabs it — producing a WaterCharge
        // that's actually the previous balance. Reject the section
        // headers outright.
        if (/^\s*\d{3}\s*-\s*(water|gas|sewer|storm)/i.test(ln)) {
          const afterHeader = ln.replace(/^\s*\d{3}\s*-\s*\S+\s*/, '');
          // A chart header ("300 - Gas") sharing a line with a real amount keeps the amount; a comma
          // before the last 2 digits ("4,00") is that amount's decimal point (_lbg_commaCents).
          if (!/[\d,]+\.\d{2}|(?:^|[^\d,])\d{1,3},\d{2}(?![\d,])/.test(afterHeader)) continue;
        }
        // Also reject any line that contains "Previous Balance" — even
        // if a commodity label is on it, the after-text charge will be
        // the previous-balance dollar amount, not the current charge.
        if (/Previous\s*Balance/i.test(ln)) continue;
        if (!gas && /\bG[A4]S\b/i.test(ln) && !/FUEL|ADJUSTMENT/i.test(ln)) {
          // allowDecimalUsage=true: gas is the only commodity here whose
          // usage column can legitimately print a decimal (pressure/CCF
          // adjustment) — see the parseMetered comment above.
          gas = parseMetered(ln, /\bG[A4]S\b/i, true);
          gasLineSeen = true;
        }
        // Water label: leading "W" (and optional "M" before it) tolerated as
        // dropped/garbled OCR — e.g. "WATER" → "ATER" (see backlog 37f76621).
        // Mirrors the existing fuzzy G[A4]S tolerance on the Gas label.
        // FIX (backlog eea98fd5): also tolerate a handwritten pen annotation
        // overlapping the printed "WATER" glyphs and garbling individual
        // letters — confirmed on a real bill (account NN-NNNNNN-00, 6/15–
        // 7/15/2026) where a stroke through the label made Tesseract read
        // "WATER" as "/WAIER" (T→I). Without this, the entire Water line
        // item — and the $44.33 charge on it — was silently dropped from
        // extraction; the printed charge itself was always fully legible
        // once rendered at higher scale, only the label glyphs were hit.
        // Bounded to single-letter confusables at each of the T/E/R
        // positions (T↔I, E↔3/F, R↔B) — the same confusable pairs already
        // tolerated elsewhere in this file (S[E3]W[E3]R, PROT[E3]CTION) —
        // so this can't drift into matching an unrelated 5-letter word.
        // ONE label, _LBG_WATER_LABEL ("WATE!", "AVATER" included).
        if (_LBG_WATER_LABEL.test(ln) && !/PROTECTION/i.test(ln)) {
          const wp = parseMetered(ln, _LBG_WATER_LABEL);
          // A second WATER line with no meter reads before the label is the WATER PROTECTION fee
          // whose second word OCR lost ("WATER ust 7 4.44"): a metered line always prints its reads.
          if (water !== null && wp.prevRead == null && wp.currRead == null && !wp.usage) {
            wpfLineSeen = true;
            wpfParts.push(wp.charge);
            wpf = wpf === null ? wp : { ...wpf, ..._lbg_mergeMetered(wpf, wp) };
          } else if (water === null) {
            waterLineSeen = true;
            water = wp;
          } else {
            waterLineSeen = true;
            water = _lbg_mergeMetered(water, wp);
          }
        }
        // Water Protection Fee: accumulate ALL occurrences, not just the
        // first. A 2-physical-water-meter account (e.g. NN-NNNNNN-00, 977 N
        // Site H Rd) prints one WATER PROTECTION line PER METER — the old
        // `!wpf` guard kept only one of the two identical-looking lines,
        // silently dropping the 2nd meter's fee from the Water sub-total
        // (defect: Feb/Mar/May 2026 bills each short by exactly one
        // instance's worth, $2.75/$1.16/$0.69). Mirrors the accumulation
        // pattern already used for multiple WATER lines above.
        if (/W[A4]TER\s*PROT[E3]CTION/i.test(ln)) {
          wpfLineSeen = true;
          const wp2 = parseMetered(ln, /W[A4]TER\s*PROT[E3]CTION/i);
          wpfParts.push(wp2.charge);
          wpf = _lbg_mergeMetered(wpf, wp2);
        }
        if (/\bS[E3]W[E3]R\b/i.test(ln)) {
          sewerLineSeen = true;
          if (!sewer) sewer = parseMetered(ln, /\bS[E3]W[E3]R\b/i);
        }
        if (/STORM\s*W[A4]TER/i.test(ln)) {
          stormLineSeen = true;
          if (!storm) storm = parseMetered(ln, /STORM\s*W[A4]TER/i);
        }
      }
      // Fuel Adjustment is a permanent line on every Client A new-format
      // Gas bill (confirmed on every real bill on file — dashboardlogic
      // Updates 74/99/142/146 all treat it as a standard field of this
      // layout). Its own label can OCR into pure noise (e.g. real bill
      // "kus apustvnt...") that no further regex tolerance can safely match
      // without risking a false hit elsewhere on the page, so its presence
      // is inferred structurally (this page has a Gas section at all) —
      // never from matching its own possibly-garbled label.
      // With a position read the rows ARE the printed rows: a Fuel Adjustment exists only when the
      // block has a FUEL ADJUSTMENT row (or the engine held that row's cell). A gas page that prints
      // no Fuel Adjustment line gets none (2026-10-19: the Sep 29 scan p2 prints GAS 23.33 and no
      // Fuel Adjustment line; the structural rule invented GasCharge 309.67 / FuelAdjustment -309.67).
      const fuelAdjLineSeen =
        _rowsText != null ? _LBG_FUEL_ADJ_LABEL.test(_rowsText) || _posHeld['FUEL ADJUSTMENT'] != null : gasLineSeen;
      gas = gas || { usage: null, charge: null };
      if (_posHeld.GAS) gas.held = _posHeld.GAS;
      // The position rows lost the meter reads of the Gas row (a pen mark over the row: "045/28" for "68,204 68,925"):
      // fewer than two reads of 100 or more. The same row in the TEXT LAYER is read by the same parseMetered; its reads and
      // usage are taken only when it gives two reads of 100 or more. The charge stays the position read's (page sum).
      if (_rowsText != null && !(gas.prevRead >= 100 && gas.currRead >= 100)) {
        const _tlLine = _lbg_textLayerGasLine(page);
        const _tlGas = _tlLine ? parseMetered(_tlLine, /\bG[A4]S\b/i, true) : null;
        if (_tlGas && _tlGas.prevRead >= 100 && _tlGas.currRead >= 100) {
          gas.prevRead = _tlGas.prevRead;
          gas.currRead = _tlGas.currRead;
          gas.usage = _tlGas.usage;
          gas.usageLeadGarble = _tlGas.usageLeadGarble;
        }
      }
      water = water || { usage: null, charge: null };
      sewer = sewer || { usage: null, charge: null };
      // Second fact for a water line whose printed usage and read difference differ by 3 or more (readsBand): the SEWER
      // line of the same meter prints its own usage. When that equals the read difference, the printed water usage is the
      // misread number and the difference is proved. Any other value leaves the hold.
      if (water.readsBand && sewer.usage >= 10 && !sewer.readsBand && sewer.usage === water.readsBand.difference) water.readsUnproved = null;
      storm = storm || { usage: null, charge: null };
      wpf = wpf || { usage: null, charge: null };
      if (sewer.charge && (!sewer.usage || sewer.usage < 10) && water.usage > 0) {
        sewer.usage = water.usage;
      } else if (sewer.charge && (!sewer.usage || sewer.usage < 10) && water.usage < 0) {
        // The page prints no sewer usage and its water usage is a credit (a meter that went down): the sewer usage is
        // not the water usage, and the page does not print it. Held, never copied.
        sewer.readsUnproved = 'The sewer line has no printed usage and the water usage of the page is a credit (' + water.usage.toLocaleString('en-US') + ' gal). The sewer usage is not proved. Check the PDF.';
      }
      // STORMWATER OCR DECIMAL-DROP FIX — moved earlier than the mirrored
      // post-process pass in bill-analysis.js. City of Client A stormwater
      // is always ~$4/month; OCR sometimes drops the decimal, producing
      // $400 instead of $4.00. Must run BEFORE the Current-Bill-total sign
      // reconciliation just below, which needs the CORRECTED stormwater
      // charge to reconcile — a $400 (vs $4.00) stormwater charge broke
      // that page-total arithmetic check by exactly enough to mask a
      // genuine FuelAdjustment sign error on the same bill (real bill,
      // NN-NNNNNN-00, 12/15/2025-1/14/2026: printed FUEL ADJUSTMENT credit
      // OCR'd without its minus sign, AND stormwater OCR'd "400" for
      // "4.00" — with only the fuel-adjustment fix, the two bugs canceled
      // out of the reconciliation check and neither got corrected).
      if (storm.charge != null && storm.charge > 20) {
        const stormCorrected = storm.charge / 100;
        if (stormCorrected >= 2 && stormCorrected <= 10) {
          storm.charge = stormCorrected;
        }
      }

      // Fuel Adjustment — line item on gas bills. Typically negative. ONE reader, _lbg_readFuelAdj:
      // label + amount first; else the line's tokens picked as parseMetered picks a charge (pen
      // noise between label and amount, backlog eea98fd5; a lost decimal point, "4032" for 40.32).
      // A positive read is checked against the page total below (sign guard).
      let signedFuelAdj = _lbg_readFuelAdj(_rowsText != null ? _rowsText : page);

      // Total Amount Due and Current Bill both go through _lbg_labeledAmount: clean pattern first,
      // then a loose pass that tolerates colon-for-dot OCR ("4,014:28" → 4014.28). The Current Bill
      // label is fuzzy (backlog fe61fac7): an ink mark turned "Bill" into "Bin" on a real scan.
      let TotalAmountDue = _lbg_labeledAmount(_rowsText != null ? _rowsText : page, _LBG_TOTAL_AMOUNT_DUE_LABEL);

      // Current Bill — the page's CURRENT-PERIOD commodity total (this
      // period's Water + Gas + Sewer + Stormwater only). Unlike Total Amount
      // Due, it never includes a carried-over Previous Balance/Payments/
      // Penalty, so it's the only safe anchor for reconciling a garbled or
      // missing per-commodity charge against the other three (see
      // _lbg_reconcileGasFromCurrentBill / backlog 5884be3d, 37f76621).
      // Reconciling against Total Amount Due instead would false-flag any
      // account carrying a balance forward.
      const _currentBillRaw = _lbg_labeledAmount(_rowsText != null ? _rowsText : page, _LBG_CURRENT_BILL_LABEL, true);
      let CurrentBillTotal = _currentBillRaw != null ? parseFloat(_currentBillRaw) : null;

      // ── Client A targeted-crop OCR fallback merge (backlog 37d5fb0e-fueladj
      // follow-up, 2026-09-14) ─────────────────────────────────────────────
      // Fills in ONLY fields the main OCR pass above found NOTHING for at
      // all — every fill below is guarded by that field's own *LineSeen flag
      // (or, for CurrentBillTotal/TotalAmountDue, `== null`/falsy) being
      // false, so this can NEVER overwrite or double-count a commodity the
      // main pass already read (e.g. a genuine 2-meter WATER PROTECTION
      // account still accumulates correctly — this only ever fires for the
      // meter the main pass never saw at all). _lbgCropFallbackText was
      // produced by bill-analysis.js's targeted-crop OCR fallback
      // (_lbgNeedsCropFallback / high-zoom charges-column crop — see that
      // file's comment and
      // _context/research/2026-09-13-client-a-fa-targeted-crop/2026-09-13-results-table.md)
      // ONLY when the normal pass could not read the Current Bill/Total
      // Amount Due total and/or a Water line at all. Reuses the SAME
      // parseMetered/regex constructs already used above, just against the
      // extra high-zoom crop text — no parallel derivation.
      const _lbgCropRecoveredFields = [];
      if (_lbgCropFallbackText) {
        const _lbgCropLines = _lbgCropFallbackText.split(/\r?\n/);
        if (!waterLineSeen) {
          for (const ln of _lbgCropLines) {
            if (_LBG_WATER_LABEL.test(ln) && !/PROTECTION/i.test(ln)) {
              const _wp = parseMetered(ln, _LBG_WATER_LABEL);
              if (_wp && _wp.charge != null) {
                waterLineSeen = true;
                water = _wp;
                _lbgCropRecoveredFields.push('Water');
                break;
              }
            }
          }
        }
        if (!wpfLineSeen) {
          for (const ln of _lbgCropLines) {
            if (/W[A4]TER\s*PROT[E3]CTION/i.test(ln)) {
              const _wp2 = parseMetered(ln, /W[A4]TER\s*PROT[E3]CTION/i);
              if (_wp2 && _wp2.charge != null) {
                wpfLineSeen = true;
                wpf = _wp2;
                _lbgCropRecoveredFields.push('Water Protection');
                break;
              }
            }
          }
        }
        if (!sewerLineSeen) {
          for (const ln of _lbgCropLines) {
            if (/\bS[E3]W[E3]R\b/i.test(ln)) {
              const _sp = parseMetered(ln, /\bS[E3]W[E3]R\b/i);
              if (_sp && _sp.charge != null) {
                sewerLineSeen = true;
                sewer = _sp;
                _lbgCropRecoveredFields.push('Sewer');
                break;
              }
            }
          }
        }
        if (!stormLineSeen) {
          for (const ln of _lbgCropLines) {
            if (/STORM\s*W[A4]TER/i.test(ln)) {
              const _stp = parseMetered(ln, /STORM\s*W[A4]TER/i);
              if (_stp && _stp.charge != null) {
                stormLineSeen = true;
                storm = _stp;
                _lbgCropRecoveredFields.push('Stormwater');
                break;
              }
            }
          }
        }
        if (CurrentBillTotal == null) {
          const _cbm = _lbg_labeledAmount(_lbgCropFallbackText, _LBG_CURRENT_BILL_LABEL, true);
          if (_cbm) {
            CurrentBillTotal = parseFloat(_cbm);
            _lbgCropRecoveredFields.push('CurrentBillTotal');
          }
        }
        if (!TotalAmountDue) {
          const _tadm = _lbg_labeledAmount(_lbgCropFallbackText, _LBG_TOTAL_AMOUNT_DUE_LABEL);
          if (_tadm) {
            TotalAmountDue = _tadm;
            _lbgCropRecoveredFields.push('TotalAmountDue');
          }
        }
        // Zero-carryover bridge (2026-09-14 crop-fallback follow-up): the
        // targeted-crop fallback (bill-analysis.js, same backlog ID) does not
        // crop "Current Bill" itself — on the real bill this fix was verified
        // against (Scan_20260908114811.pdf), a pen circle's ink crosses
        // directly through THAT cell's digits (not just nearby, as with Total
        // Amount Due), so no crop rectangle could isolate it cleanly. Current
        // Bill and Total Amount Due are the SAME number whenever nothing
        // carried forward from a prior period (Total Amount Due = Current
        // Bill + PreviousBalance - Payments +/- Adjustments/Penalty, and that
        // carryover term is printed directly as "Account Balance" on every
        // Client A new-format bill) — so once Total Amount Due is known and
        // the page's own printed Account Balance reads exactly $0.00, it is
        // safe to use it as CurrentBillTotal too. Never applied when Account
        // Balance is unknown/nonzero/unread — the existing "never reconcile
        // against Total Amount Due, it may include a carried balance" guard
        // above (see the comment on _currentBillRaw) still holds in every
        // other case, crop-fallback or not.
        if (CurrentBillTotal == null && TotalAmountDue && /Account\s*Balance\s*\$?\s*0\.00/i.test(page)) {
          CurrentBillTotal = parseBillNumber(TotalAmountDue);
          _lbgCropRecoveredFields.push('CurrentBillTotal(viaZeroBalance)');
        }
        // Gas usage decimal-cell recovery (2026-09-14 crop-fallback follow-up):
        // Client A's printed Gas usage column is a pressure-corrected decimal
        // (see the `allowDecimalUsage=true` note on the GAS line-parsing loop
        // above) — on the real bill this fix was verified against, the
        // main-pass OCR never captured that decimal token, so gas.usage fell
        // back to the raw INTEGER meter-read difference (616, vs the true
        // printed 647.41). That integer was close enough to look plausible
        // but off by ~5%, which was enough to trip bill-analysis.js's
        // rate-sanity correction (since removed) into silently
        // REPLACING the confidently-read printed Gas charge with a
        // usage-derived one — corrupting the Fuel Adjustment residual this
        // whole fallback exists to recover correctly (it computed to $-6.98
        // instead of the printed $-32.37 with the wrong usage). Only
        // replaces an INTEGER gas.usage — the fallback's own tell, since the
        // genuine printed value is always a decimal — never a usage that
        // already parsed as a decimal (which is already trustworthy).
        if (gas.usage != null && Number.isInteger(gas.usage)) {
          const _gum = _lbgCropFallbackText.match(/GASUSAGE\s+([\d,]+\.\d+)/i);
          if (_gum) {
            gas.usage = parseFloat(_gum[1].replace(/,/g, ''));
            _lbgCropRecoveredFields.push('GasUsage');
          }
        }
      }
      // Current Bill with no legible figure of its own: the page prints its parts. Total Amount Due
      // = Current Bill + Previous Balance - Payments + Adjustments + Penalty, each on its own labeled
      // line, so Current Bill = Total Amount Due - (Previous Balance - Payments + Adjustments +
      // Penalty). Derived ONLY when all four balance lines and Total Amount Due were read; it is
      // the anchor the sign guard and the page-total check below need (ONE reader,
      // _lbg_currentBillFromBalance).
      let _currentBillDerived = false;
      if (CurrentBillTotal == null && TotalAmountDue) {
        const _cbd = _lbg_currentBillFromBalance(page, parseBillNumber(TotalAmountDue));
        if (_cbd != null) {
          CurrentBillTotal = _cbd;
          _currentBillDerived = true;
        }
      }
      // Total Amount Due must be the printed Current Bill plus the carried balance (ONE check,
      // _lbg_totalDueCheck). A contradicted Total Amount Due is an OCR digit error: held with the
      // reason, never stored.
      let _totalDueHeld = null;
      const _tdc = _lbg_totalDueCheck(TotalAmountDue != null ? parseBillNumber(TotalAmountDue) : null, CurrentBillTotal, _currentBillDerived, page);
      let _totalDueReason = null;
      if (_tdc && !_tdc.ok) {
        _totalDueHeld =
          'Total Amount Due read as $' +
          _tdc.read.toFixed(2) +
          ', but the printed Current Bill $' +
          CurrentBillTotal.toFixed(2) +
          ' plus the balance carried forward $' +
          _tdc.carry.toFixed(2) +
          ' is $' +
          _tdc.expected.toFixed(2) +
          ' - Total Amount Due held, verify against the bill.';
        TotalAmountDue = null;
      }

      // Sign reconciliation (WaterProtectionFee, FuelAdjustment) — never a
      // guess. Tesseract can drop the leading "-" glyph off a printed
      // credit/adjustment line: confirmed for WaterProtectionFee (printed
      // "WATER PROTECTION -$0.69" twice, OCR read both as positive "0.69"
      // while correctly capturing the minus sign on the SAME page's
      // negative WATER lines) and, same class, for FuelAdjustment (real
      // bill, City of Client A gas, printed "FUEL ADJUSTMENT -0.17" with no
      // minus glyph at all surviving OCR — batch-2 fix). Cross-validate
      // against the page's own independently-printed Current Bill total —
      // the same anchor _lbg_buildGasBill already trusts for gas
      // reconciliation. Only flips a field's sign when doing so is the
      // UNIQUE single-field change that makes every line item sum to the
      // printed total; if flipping either field (or neither) reconciles,
      // leaves both alone rather than guess.
      let _faSignCorrected = false;
      // Fuel Adjustment sign: the ONE rule, _lbg_fuelAdjSign. It runs first so every proof below
      // (Water, Stormwater, Water Protection) sums the lines with the credit sign.
      const _faRead = signedFuelAdj;
      signedFuelAdj = _lbg_fuelAdjSign(signedFuelAdj, {
        currentBill: CurrentBillTotal,
        gas: gas.charge,
        water: water.charge,
        wpf: wpf.charge,
        sewer: sewer.charge,
        storm: storm.charge,
      });
      if (_faRead > 0 && signedFuelAdj < 0) _faSignCorrected = true;
      // Water line whose first digit group was broken by the scan (",254.80" after a stray "12"). One
      // listed value is kept ONLY when it makes the page lines add up to the printed Current Bill.
      // A Stormwater line that is present but unread takes the flat fee the other pages of the file
      // agree on (opts.peerStorm), under the same proof: the page lines must add up to the cent.
      const _stormPeerFill = storm.charge == null && stormLineSeen && opts.peerStorm != null;
      let _waterThousandsRepair = null;
      if (CurrentBillTotal != null && waterLineSeen && water.charge == null && (water.thousandsCandidates || []).length) {
        const _waterFits = water.thousandsCandidates.filter(
          (c) =>
            Math.abs(
              _lbg_pageLineSum({
                gasWithFuelAdj: (gas.charge || 0) + (signedFuelAdj || 0),
                water: c,
                wpf: wpf.charge,
                sewer: sewer.charge,
                storm: _stormPeerFill ? opts.peerStorm : storm.charge,
              }) - CurrentBillTotal,
            ) <= _LBG_PAGE_TOTAL_TOLERANCE + 1e-9,
        );
        if (_waterFits.length === 1) {
          _waterThousandsRepair = { corrected: _waterFits[0], read: water.thousandsCandidates.slice() };
          water.charge = _waterFits[0];
        }
      }
      // Flat-fee peer check (backlog 913c02a9): Stormwater prints the same amount on every
      // account, and OCR can change one digit ("4.00" read as "4.06"). extractAll passes the amount
      // the other pages agree on as opts.peerStorm. It replaces this page's amount ONLY when doing
      // so makes the printed lines add up to the printed Current Bill exactly. Runs before the
      // sign guard so a one-digit Stormwater error cannot hide a sign error.
      let _stormPeerCorrectedFrom = null;
      let _stormPeerFilled = false;
      if (
        opts.peerStorm != null &&
        CurrentBillTotal != null &&
        (_stormPeerFill || (storm.charge != null && storm.charge !== opts.peerStorm))
      ) {
        const _peerSum = _lbg_pageLineSum({
          gasWithFuelAdj: (gas.charge || 0) + (signedFuelAdj || 0),
          water: water.charge,
          wpf: wpf.charge,
          sewer: sewer.charge,
          storm: opts.peerStorm,
        });
        if (Math.abs(_peerSum - CurrentBillTotal) < 0.005) {
          if (storm.charge == null) _stormPeerFilled = true;
          else _stormPeerCorrectedFrom = storm.charge;
          storm.charge = opts.peerStorm;
        }
      }
      // Dropped decimal point on a Water Protection line (backlog 90ec94e3): a printed "3.43" read
      // as "343" makes the page $339.57 too high. One line is repaired only when it is the UNIQUE
      // line whose /100 value makes the page add up to the printed Current Bill to the cent.
      let _wpfDecimalRepair = null;
      if (CurrentBillTotal != null && wpf.charge != null) {
        const _sumWith = (wpfCharge) =>
          _lbg_pageLineSum({
            gasWithFuelAdj: (gas.charge || 0) + (signedFuelAdj || 0),
            water: water.charge,
            wpf: wpfCharge,
            sewer: sewer.charge,
            storm: storm.charge,
          });
        if (Math.abs(_sumWith(wpf.charge) - CurrentBillTotal) > 0.005) {
          const _fits = wpfParts
            .filter((c) => c != null && Number.isInteger(c) && c >= 100)
            .filter((c) => Math.abs(_sumWith(wpf.charge - c + c / 100) - CurrentBillTotal) < 0.005);
          if (_fits.length === 1) {
            _wpfDecimalRepair = { original: _fits[0], corrected: _fits[0] / 100 };
            wpf.charge = Math.round((wpf.charge - _fits[0] + _fits[0] / 100) * 100) / 100;
          }
        }
      }
      if (CurrentBillTotal != null) {
        const _rawSum = _lbg_pageLineSum({
          gasWithFuelAdj: (gas.charge || 0) + (signedFuelAdj || 0),
          water: water.charge,
          wpf: wpf.charge,
          sewer: sewer.charge,
          storm: storm.charge,
        });
        if (Math.abs(_rawSum - CurrentBillTotal) > 0.01) {
          const _wpfFlipSum = wpf.charge ? _rawSum - 2 * wpf.charge : null;
          if (_wpfFlipSum != null && Math.abs(_wpfFlipSum - CurrentBillTotal) < 0.01) {
            wpf.charge = -wpf.charge;
            wpf._signCorrected = true;
          }
        }
      }

      if (!TotalAmountDue && !gas.charge && !water.charge && !sewer.charge && !storm.charge) return null;

      // ── Emit one bill per commodity with a real charge ──
      // Each split bill carries ONLY that commodity's fields plus shared
      // account info. No cross-commodity field pollution. The data table
      // downstream can keep gas/water/sewer meters clean.
      const shared = {
        UtilityCompany: 'City of Louisburg',
        BillFormat: 'new',
        _readMode,
        _readFallbackReason,
        // The two page totals as the reader decided them (null = not read or held), for the
        // ground-truth gate and the debug file; the commodity bills carry their own totals.
        _pageTotals: {
          currentBill: CurrentBillTotal,
          currentBillDerived: _currentBillDerived,
          totalAmountDue: TotalAmountDue != null ? parseBillNumber(TotalAmountDue) : null,
          totalAmountDueHeld: _totalDueHeld,
          totalAmountDueReason: _totalDueReason,
        },
        CustomerName,
        AccountNumber,
        ServiceAddress,
        BillDate,
        BillingPeriodStart,
        BillingPeriodEnd,
        _dateRowNote,
        _printedDays,
        NumberOfDays: null,
        RateSchedule: null,
        MeterNumber: null,
      };
      const bills = [];
      const _otherCommoditySum = (water.charge || 0) + (wpf.charge || 0) + (sewer.charge || 0) + (storm.charge || 0);
      const _gasBillDate = BillingPeriodEnd || BillingPeriodStart || BillDate;
      // Backlog 37d5fb0e-fueladj (2026-09-13): names every OTHER commodity
      // whose label was seen on the page but whose charge still parsed to
      // null — feeds the FuelAdjustment derive-or-hold guard inside
      // _lbg_buildGasBill (never derive a residual when a component of that
      // residual might itself be missing; on the HS bill this catches
      // Water, which also failed to extract on the same degraded scan).
      const _faUnresolvedCommodities = [];
      if (waterLineSeen && water.charge == null) _faUnresolvedCommodities.push('Water');
      if (wpfLineSeen && wpf.charge == null) _faUnresolvedCommodities.push('Water Protection');
      if (sewerLineSeen && sewer.charge == null) _faUnresolvedCommodities.push('Sewer');
      if (stormLineSeen && storm.charge == null) _faUnresolvedCommodities.push('Stormwater');
      // Commodities the same account prints on other pages of this file but that left no trace on
      // this page (backlog b4a4a7b9): their charge may be inside the residual.
      for (const slot of opts.missingSlots || []) {
        if (!_faUnresolvedCommodities.includes(slot)) _faUnresolvedCommodities.push(slot);
      }
      const _fuelAdjMeta = {
        lineSeen: fuelAdjLineSeen,
        faLabelSeen: _rowsText != null ? fuelAdjLineSeen : _LBG_FUEL_ADJ_LABEL.test(page),
        heldReason: _posHeld['FUEL ADJUSTMENT'] || null,
        otherCommoditiesConfident: _faUnresolvedCommodities.length === 0,
        unresolvedCommodities: _faUnresolvedCommodities,
      };
      const gasBill = _lbg_buildGasBill(
        shared,
        gas,
        gasLineSeen,
        _otherCommoditySum,
        CurrentBillTotal,
        signedFuelAdj,
        _gasBillDate,
        _fuelAdjMeta,
        _lbg_textLayerGasUsage(page),
      );
      // Provenance note (backlog 37d5fb0e-fueladj follow-up, 2026-09-14):
      // reused on every bill built from a field the targeted-crop OCR
      // fallback recovered — auditable marker naming which fields came from
      // the crop, same _auto_* naming discipline as the existing
      // _auto_derived_FuelAdjustment / _auto_corrected_* markers above.
      const _lbgCropNote = (fields) => ({
        fields,
        reason:
          'Full-page OCR could not read this at normal zoom; recovered via the Louisburg targeted-crop OCR fallback ' +
          '(high-zoom charges-column crop, backlog 37d5fb0e-fueladj follow-up).',
      });
      if (gasBill) {
        if (gasBill._correction_pending_NaturalGasTherms) {
          // the usage cell as the text layer prints it: the second reading the therms autofix needs
          gasBill._correction_pending_NaturalGasTherms.textLayerUsage = _lbg_textLayerGasUsage(page);
        }
        if (_faSignCorrected)
          gasBill._auto_corrected_FuelAdjustment = {
            reason:
              'Sign set to negative: no minus sign was read, and a Fuel Adjustment is a credit unless the page lines add up to the printed Current Bill only with it positive (OCR dropped the credit minus sign).',
          };
        if (_lbgCropRecoveredFields.length) {
          gasBill._auto_recovered_via_crop = _lbgCropNote(_lbgCropRecoveredFields.slice());
        }
        bills.push(gasBill);
      }
      if (water.charge != null && water.charge !== 0) {
        const waterTotal = (water.charge + (wpf.charge || 0)).toFixed(2);
        const waterBill = {
          ...shared,
          Commodity: 'Water',
          StartRead: water.prevRead || null,
          EndRead: water.currRead || null,
          // FIX (2026-08-25, gas-app-extraction batch, backlog TBD): `||
          // null` silently discarded a genuine zero-usage reading (a
          // meter that reads identical start/end, e.g. an unused
          // irrigation line) — `0 || null` evaluates to `null` in JS.
          // `!= null` preserves 0 while still nulling a real missing value.
          WaterUsage: water.usage != null ? water.usage : null,
          WaterCharge: water.charge,
          WaterProtectionFee: wpf.charge,
          TotalCurrentCharges: waterTotal,
          TotalAmountDue: waterTotal,
          ..._lbg_chargeLinesProp({ WaterCharge: water, WaterProtectionFee: wpf }),
          ..._lbg_meterReadsProp(water),
        };
        if (water.readsUnproved) _lbg_flagHeld([waterBill], water.readsUnproved, 'Water usage not proved by the reads - held for manual confirmation');
        if (wpf._signCorrected)
          waterBill._auto_corrected_WaterProtectionFee = {
            reason:
              'Sign flipped to negative — reconciled against printed Current Bill total (OCR dropped the credit minus sign).',
          };
        if (_wpfDecimalRepair)
          waterBill._auto_corrected_WaterProtectionFee = {
            original: _wpfDecimalRepair.original,
            corrected: _wpfDecimalRepair.corrected,
            reason:
              'Read as $' +
              _wpfDecimalRepair.original +
              ' (decimal point lost); $' +
              _wpfDecimalRepair.corrected.toFixed(2) +
              ' is the only value that makes the page lines add up to the printed Current Bill.',
          };
        if (_waterThousandsRepair)
          waterBill._auto_corrected_WaterCharge = {
            original: null,
            corrected: _waterThousandsRepair.corrected,
            reason:
              'The scan broke the first digits of the Water amount; $' +
              _waterThousandsRepair.corrected.toFixed(2) +
              ' is the only value the text allows that makes the page lines add up to the printed Current Bill.',
          };
        const _waterCropFields = _lbgCropRecoveredFields.filter((f) => f === 'Water' || f === 'Water Protection');
        if (_waterCropFields.length) {
          waterBill._auto_recovered_via_crop = _lbgCropNote(_waterCropFields);
        }
        bills.push(waterBill);
      } else if (waterLineSeen && water.charge == null && (wpf.charge != null || water.usage > 0)) {
        // The WATER line is on the page but its charge could not be read (a broken token such as
        // ",254.80"). The row is kept and held, with the reads and the Water Protection fee that
        // were read, instead of vanishing with them. Never filled from the page total.
        const _reason =
          'Water charge could not be read from the WATER line' +
          (water.usage > 0 ? ' (usage ' + water.usage + ' read)' : '') +
          ' - enter it from the bill.';
        bills.push({
          ...shared,
          Commodity: 'Water',
          StartRead: water.prevRead || null,
          EndRead: water.currRead || null,
          WaterUsage: water.usage != null ? water.usage : null,
          WaterCharge: null,
          WaterProtectionFee: wpf.charge,
          TotalCurrentCharges: null,
          TotalAmountDue: null,
          _gateTripped: true,
          _gateReasons: [_reason],
          _manualReview: true,
          _manualReviewLabel: 'Water charge could not be read — held for manual confirmation',
          _correction_pending_WaterCharge: { original: null, reason: _reason },
        });
      }
      if (sewer.charge != null && sewer.charge !== 0) {
        const sewerTotal = sewer.charge.toFixed(2);
        const sewerBill = {
          ...shared,
          Commodity: 'Sewer',
          SewerUsage: sewer.usage != null ? sewer.usage : null,
          SewerCharge: sewer.charge,
          TotalCurrentCharges: sewerTotal,
          TotalAmountDue: sewerTotal,
        };
        if (sewer.readsUnproved) _lbg_flagHeld([sewerBill], sewer.readsUnproved, 'Sewer usage not proved by the reads - held for manual confirmation');
        if (_lbgCropRecoveredFields.includes('Sewer')) {
          sewerBill._auto_recovered_via_crop = _lbgCropNote(['Sewer']);
        }
        bills.push(sewerBill);
      }
      if (storm.charge != null && storm.charge !== 0) {
        const stormTotal = storm.charge.toFixed(2);
        const stormBill = {
          ...shared,
          Commodity: 'Stormwater',
          StormWaterCharge: storm.charge,
          TotalCurrentCharges: stormTotal,
          TotalAmountDue: stormTotal,
        };
        if (_lbgCropRecoveredFields.includes('Stormwater')) {
          stormBill._auto_recovered_via_crop = _lbgCropNote(['Stormwater']);
        }
        if (_stormPeerFilled) {
          stormBill._auto_corrected_StormWaterCharge = {
            original: null,
            corrected: storm.charge,
            reason:
              'The Stormwater amount was not readable on the scan, but every other Stormwater line in this file is $' +
              storm.charge.toFixed(2) +
              ' and only that amount makes the page lines add up to the printed Current Bill.',
          };
        }
        if (_stormPeerCorrectedFrom != null) {
          stormBill._auto_corrected_StormWaterCharge = {
            original: _stormPeerCorrectedFrom,
            corrected: storm.charge,
            reason:
              'Read as $' +
              _stormPeerCorrectedFrom.toFixed(2) +
              ', but every other Stormwater line in this file is $' +
              storm.charge.toFixed(2) +
              ' and only that amount makes the page lines add up to the printed Current Bill.',
          };
        }
        bills.push(stormBill);
      }
      // Page-total check (backlogs 90ec94e3, 166ee5bf): the lines must add up to the printed Current
      // Bill. A Water, Sewer or Stormwater line whose label OCR'd to noise never sets a *LineSeen
      // flag, so only this sum can see it. Skipped when the Gas line is held (its amount is unknown).
      // A Gas bill is "held" for this check when its amount is unknown (TotalCurrentCharges null), not
      // when only its therms are flagged.
      const _gasAmountUnknown = !!(gasBill && gasBill.TotalCurrentCharges == null);
      const _pageCheck = _lbg_pageTotalCheck(CurrentBillTotal, {
        gasHeld: _gasAmountUnknown,
        gasWithFuelAdj: gasBill && !_gasAmountUnknown ? parseFloat(gasBill.TotalCurrentCharges) : 0,
        water: water.charge,
        wpf: wpf.charge,
        sewer: sewer.charge,
        storm: storm.charge,
      });
      if (_pageCheck) _pageCheck.derived = _currentBillDerived;
      if (_pageCheck && !_pageCheck.ok && bills.length) _lbg_flagPageTotalMismatch(bills, _pageCheck);
      // The page proves each bill's total when its lines add up to the printed Current Bill (read by _pageProvesTotal).
      if (_pageCheck && _pageCheck.ok) for (const _pb of bills) _pb._pageTotalProved = true;
      // A value cell the position engine held, and a contradicted Total Amount Due, hold every bill of
      // the page with the reason (the Gas and Fuel Adjustment holds above already name theirs).
      for (const _slot of Object.keys(_posHeld))
        _lbg_flagHeld(bills, _slot + ' could not be read: ' + _posHeld[_slot], _slot + ' unreadable - held for manual confirmation');
      // R5: the Current Bill the box printed, shown with the sources that agree with it (hover text).
      if (!_currentBillDerived && CurrentBillTotal != null && _pageCheck && _pageCheck.ok) {
        const _cbCarry = _lbg_balanceCarry(page);
        const _cbTad = TotalAmountDue != null ? parseBillNumber(TotalAmountDue) : null;
        shared._pageTotals.currentBillReason =
          'Current Bill ' + CurrentBillTotal.toFixed(2) + ' read from its box; the page lines add up to it' +
          (_cbCarry != null && _cbTad != null && Math.abs(_cbTad - _cbCarry - CurrentBillTotal) < 0.005
            ? '; Total Amount Due ' + _cbTad.toFixed(2) + ' - balance carried ' + _cbCarry.toFixed(2) + ' = ' + CurrentBillTotal.toFixed(2)
            : '') +
          '.';
      }
      // A contradicted Total Amount Due is filled when two independent sources agree AND the Current Bill is
      // itself proved by the page (its lines add up to it): the identity (Current Bill + carried balance) and
      // the one-digit repair of the scanned figure ("1,620.88" for a printed 1,629.88). Else it stays held.
      if (_totalDueHeld && _tdc && _pageCheck && _pageCheck.ok && !_currentBillDerived && !(gasBill && gasBill._auto_derived_FuelAdjustment)) {
        const _tdcFix = _lbg_autofix({
          field: 'Total Amount Due',
          sources: [
            { label: 'identity', values: [_tdc.expected], eps: 0.005, says: 'Current Bill ' + CurrentBillTotal.toFixed(2) + ' (the page lines add up to it) + balance carried ' + _tdc.carry.toFixed(2) + ' = ' + _tdc.expected.toFixed(2) },
            { scan: _tdc.read.toFixed(2), eps: 0.005 },
          ],
          history: _lbg_historyCheck(AccountNumber, 'Total Amount Due'),
          format: _lbg_fieldFormat('city-new', 'TotalAmountDue'),
          scanRead: _tdc.read.toFixed(2),
        });
        if (_tdcFix.value != null) {
          TotalAmountDue = _tdcFix.value.toFixed(2);
          _totalDueReason = _tdcFix.reason;
          _totalDueHeld = null;
          shared._pageTotals.totalAmountDue = _tdcFix.value;
          shared._pageTotals.totalAmountDueHeld = null;
          shared._pageTotals.totalAmountDueReason = _totalDueReason;
        } else _totalDueHeld += ' ' + _tdcFix.reason;
      }
      if (_totalDueHeld) _lbg_flagHeld(bills, _totalDueHeld, 'Total Amount Due does not match the page - held for manual confirmation');
      // If nothing parsed cleanly but the bill has a Total Amount Due,
      // emit a single "Other" bill so the user sees SOMETHING rather than
      // losing the row entirely. Rare — usually only hit on heavily
      // degraded OCR.
      if (bills.length === 0 && TotalAmountDue) {
        bills.push({
          ...shared,
          Commodity: 'Other',
          TotalCurrentCharges: TotalAmountDue,
          TotalAmountDue,
        });
      }
      return bills;
    },
    _extractBillingDetail: function (page) {
      console.log('[BillingDetail] Raw text (600):', page.slice(0, 600));
      const acct = page.match(/Account\s*(?:Number|#)\s*:?\s*(\d{4,8})/i)?.[1] || null;
      const _dt = /(\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4})/;
      // A date whose slashes the scan lost: "501-2025", "5012025", "315.2025" (month and day run together, then the year).
      const _dtMerged = /(\d{3,4})\s*[-.]?\s*(\d{4})/;
      const fixDate = (d) => (d ? d.replace(/-/g, '/') : null);
      const _splitMerged = (s) => {
        const m = s.match(/^(\d{3,4})\s*-\s*(\d{4})$/);
        if (!m) return null;
        const digits = m[1];
        const yr = m[2];
        if (digits.length === 3) return digits[0] + '/' + digits.slice(1) + '/' + yr;
        return digits.slice(0, 2) + '/' + digits.slice(2) + '/' + yr;
      };
      const _findDate = (label) => {
        // Separator between label and date: any run of colon, bracket, space or newline. The class
        // was written as `[:[ \t\n\r]]*`, which is one character then a literal "]*", so
        // "Bill Date: 05/01/2025" (colon plus space) never matched (backlog ceec5979).
        const _sep = '[:\\[ \\t\\n\\r]*';
        const re = new RegExp(label + _sep + _dt.source, 'i');
        const m = page.match(re);
        if (m) return fixDate(m[1]);
        // Try merged format (OCR drops slash: 501-2025 instead of 5/01/2025)
        const re3 = new RegExp(label + _sep + _dtMerged.source, 'i');
        const m3 = page.match(re3);
        if (m3) return _splitMerged(m3[1] + '-' + m3[2]);
        // Try multi-line: label on one line, date on next
        const re2 = new RegExp(label + '[^0-9\\n]{0,20}\\n[ \\t\\n\\r]*' + _dt.source, 'im');
        const m2 = page.match(re2);
        if (m2) return fixDate(m2[1]);
        // Try multi-line with merged format
        const re4 = new RegExp(label + '[^0-9\\n]{0,20}\\n[ \\t\\n\\r]*' + _dtMerged.source, 'im');
        const m4 = page.match(re4);
        if (m4) return _splitMerged(m4[1] + '-' + m4[2]);
        return null;
      };
      const billDate = _findDate('Bill[ \\t\\n\\r]*Date');
      let serviceFrom = _findDate('Service[ \\t\\n\\r]*From');
      let serviceTo = _findDate('Service[ \\t\\n\\r]*To');
      console.log('[BillingDetail] Dates:', { billDate, serviceFrom, serviceTo, acct });
      const custMatch = page.match(/USD\s*(\d{3,4})\s+([A-Z][A-Z0-9 .&\-]+?)(?:\n|BOX|\s{3,})/);
      const CustomerName = custMatch ? 'USD ' + custMatch[1] + ' ' + custMatch[2].trim() : null;
      const addrMatch = page.match(/(?:Property\s*Address|202)\s*([\dA-Z][A-Z0-9 .]+?)(?:\s{3,}|Due|Amount|\n)/i);
      const ServiceAddress = addrMatch
        ? addrMatch[0]
            .replace(/\s{3,}.*/, '')
            .replace(/Due.*|Amount.*/i, '')
            .trim()
        : null;
      const amtDue =
        page.match(/Amount\s*Due\s*(?:Before\s*Due\s*Date)?\s*([\d,]+\.\d{2})/i)?.[1]?.replace(/,/g, '') || null;
      const shared = {
        UtilityCompany: 'City of Louisburg',
        BillFormat: 'billing-detail',
        CustomerName,
        AccountNumber: acct,
        ServiceAddress,
        BillDate: billDate,
        BillingPeriodStart: serviceFrom,
        BillingPeriodEnd: serviceTo,
        NumberOfDays: null,
        RateSchedule: null,
        MeterNumber: null,
      };
      const lines = page.split(/\r?\n/);
      let gasAmt = null,
        gasUsage = null,
        fuelAdj = null,
        stormAmt = null;
      let sewerAmt = null,
        sewerUsage = null,
        wpfAmt = null,
        waterAmt = null,
        waterUsage = null;
      if (!serviceFrom && !serviceTo) {
        const datePat = /(\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4})/g;
        const allDates = [...page.matchAll(datePat)].map((x) => fixDate(x[1]));
        // Service dates are the dates that are not the bill, due or penalty date. A month filter
        // here dropped every July-September and November-December period (backlog ceec5979).
        const _notService = [billDate, _findDate('Due[ \\t\\n\\r]*Date'), _findDate('Penalty[ \\t\\n\\r]*Date')];
        const serviceDates = allDates.filter((d) => d && !_notService.includes(d));
        if (serviceDates.length >= 2) {
          serviceFrom = serviceFrom || serviceDates[0];
          serviceTo = serviceTo || serviceDates[1];
          shared.BillingPeriodStart = serviceFrom;
          shared.BillingPeriodEnd = serviceTo;
        }
      }
      const meterLines = [];
      for (const ln of lines) {
        const m = ln.match(/(?:BILL\s+)?(GS|LGS|FA|ST|SW|WP|WT)\b\s+([-\d$].*)/i);
        if (!m) continue;
        const code = m[1].toUpperCase();
        const nums = [...m[2].matchAll(/-?[\d,]+(?:\.\d+)?/g)].map((x) => parseFloat(x[0].replace(/,/g, '')));
        const amt = nums.length ? nums[nums.length - 1] : null;
        // Consumption is the second-to-last number (columns: Present,
        // Previous, Multiplier, Consumption, Amount). The heuristic
        // find() was picking up the Multiplier (e.g. 1.05100) as usage.
        const consumption = nums.length >= 4 ? nums[nums.length - 2] : null;
        if ((code === 'WT' || code === 'SW' || code === 'WP') && nums.length >= 4 && nums[0] >= 1000 && nums[1] >= 1000)
          meterLines.push({ code, present: nums[0], previous: nums[1], consumption });
        if (code === 'GS' || code === 'LGS') {
          gasAmt = amt;
          if (consumption && consumption > 0 && consumption < 1000000) gasUsage = consumption;
        } else if (code === 'FA') {
          fuelAdj = amt;
          fuelAdj = _lbg_fuelAdjSign(fuelAdj);
        } else if (code === 'ST') {
          stormAmt = amt;
        } else if (code === 'SW') {
          sewerAmt = amt;
          if (consumption && consumption > 0 && consumption < 10000000) sewerUsage = consumption;
        } else if (code === 'WP') {
          wpfAmt = amt;
        } else if (code === 'WT') {
          if (amt != null) waterAmt = (waterAmt != null ? waterAmt : 0) + amt;
          if (consumption && consumption > 0 && consumption < 10000000)
            waterUsage = (parseFloat(waterUsage) || 0) + parseFloat(consumption);
        }
      }
      // Bug #137: Fallback FA detection when code-based loop didn't match
      // (e.g. negative amounts or OCR spacing variants that foil the regex).
      if (fuelAdj == null) {
        const faMatch = page.match(_LBG_FUEL_ADJ_AMOUNT_RE);
        if (faMatch) {
          fuelAdj = parseFloat(faMatch[1].replace(/[\$,]/g, ''));
          fuelAdj = _lbg_fuelAdjSign(fuelAdj);
        }
      }
      // BillingDetail OCR sanity: positional extraction picks wrong
      // numbers when OCR garbles the line. Cross-validate and recover.
      // Gas: therms > 50k is impossible for a building. If usage looks
      // like a dollar amount (> 10k), swap usage and amt.
      if (gasUsage > 50000 && gasAmt != null && gasAmt < 100) {
        const swapped = gasUsage;
        gasUsage = null;
        gasAmt = swapped > 100 ? swapped / 100 : swapped;
      }
      // Water/Sewer: if charge < $1 for usage > 1000, OCR likely
      // mangled the charge. Null it so downstream doesn't save garbage.
      // The water, sewer and water protection lines of one meter print the same reads and the same usage. When their
      // usages differ, a line whose own reads give its usage (present - previous = consumption) and that another line
      // agrees with proves the usage; a line that disagrees with it is a misread. Without that proof the bill is held.
      let meterUsageHeld = null;
      if (meterLines.filter((l) => l.code === 'WT').length <= 1 && meterLines.filter((l) => l.code === 'SW').length <= 1 && new Set(meterLines.map((l) => l.consumption)).size > 1) {
        const selfProved = [...new Set(meterLines.filter((l) => l.present - l.previous === l.consumption).map((l) => l.consumption))];
        if (selfProved.length === 1 && meterLines.filter((l) => l.consumption === selfProved[0]).length >= 2) {
          waterUsage = selfProved[0];
          sewerUsage = selfProved[0];
        } else {
          meterUsageHeld =
            'The water, sewer and protection fee lines print different usages (' + [...new Set(meterLines.map((l) => l.consumption))].join(', ') + ') and the reads do not prove one. Check the PDF.';
        }
      }
      if (sewerAmt != null && sewerAmt < 1 && sewerUsage > 1000) sewerAmt = null;
      if (waterAmt != null && waterAmt < 1 && waterUsage > 1000) waterAmt = null;
      // Sewer charge sanity: typical sewer rate is $0.005-$0.05/gallon.
      // If charge/usage < $0.001 (e.g. $75 / 72687 = $0.001), the charge
      // is likely garbled. Derive from water rate if available.
      if (sewerAmt != null && sewerUsage > 0 && waterAmt > 0 && waterUsage > 0) {
        const sewerRate = sewerAmt / sewerUsage;
        const waterRate = waterAmt / waterUsage;
        if (sewerRate < waterRate * 0.1) {
          console.warn('[BillingDetail] Sewer charge $' + sewerAmt + ' implausibly low vs water rate — nulling');
          sewerAmt = null;
        }
      }
      if (sewerUsage && (!waterUsage || waterUsage < 10)) waterUsage = sewerUsage;
      if (waterUsage && (!sewerUsage || sewerUsage < 10)) sewerUsage = waterUsage;
      const bills = [];
      if (gasAmt) {
        const r = _lbg_gasRate(serviceTo || serviceFrom || billDate);
        const gasLine = _lbg_resolveGasLine(gasAmt, gasUsage, serviceTo || serviceFrom || billDate, null, 0, fuelAdj);
        const gasBase = {
          ...shared,
          Commodity: 'Gas',
          NaturalGasTherms: gasLine.usage,
          CustomerCharge: r.baseCharge,
          FuelAdjustment: fuelAdj,
        };
        if (gasLine.skip) {
          console.warn(
            '[Louisburg BillingDetail] Skipping suspicious gas bill: charge $' +
              gasAmt.toFixed(2) +
              ' < base $' +
              r.baseCharge +
              ' with 0 usage',
          );
        } else if (gasLine.held) {
          bills.push(_lbg_heldGasBill(gasBase, gasLine.reason, gasAmt));
        } else {
          const gasWithFA = gasLine.gasTotal + (fuelAdj || 0);
          bills.push({
            ...gasBase,
            GasCharge: gasLine.gasVariable,
            PrintedGasLine: gasLine.printedGasLine,
            TotalCurrentCharges: gasWithFA.toFixed(2),
            TotalAmountDue: gasWithFA.toFixed(2),
          });
        }
      }
      if (waterAmt) {
        const t = (waterAmt + (wpfAmt || 0)).toFixed(2);
        bills.push({
          ...shared,
          Commodity: 'Water',
          WaterUsage: waterUsage,
          WaterCharge: waterAmt,
          WaterProtectionFee: wpfAmt,
          TotalCurrentCharges: t,
          TotalAmountDue: t,
        });
      }
      if (sewerAmt) {
        bills.push({
          ...shared,
          Commodity: 'Sewer',
          SewerUsage: sewerUsage,
          SewerCharge: sewerAmt,
          TotalCurrentCharges: sewerAmt.toFixed(2),
          TotalAmountDue: sewerAmt.toFixed(2),
        });
      }
      if (stormAmt != null) {
        bills.push({
          ...shared,
          Commodity: 'Stormwater',
          StormWaterCharge: stormAmt,
          TotalCurrentCharges: stormAmt.toFixed(2),
          TotalAmountDue: stormAmt.toFixed(2),
        });
      }
      // The water protection fee is a small part of the water charge (under 1 percent on every saved bill). A fee above a
      // tenth of the water charge is another number of the line (the usage, a read) taken as the amount.
      if (wpfAmt != null && waterAmt > 0 && wpfAmt > waterAmt * 0.1)
        _lbg_flagHeld(
          bills.filter((b) => b.Commodity === 'Water'),
          'The water protection fee $' + wpfAmt.toFixed(2) + ' is more than a tenth of the water charge $' + waterAmt.toFixed(2) + '. The fee is misread. Check the PDF.',
          'Water protection fee not proved - held for manual confirmation',
        );
      if (meterUsageHeld) _lbg_flagHeld(bills.filter((b) => b.Commodity === 'Water' || b.Commodity === 'Sewer'), meterUsageHeld, 'Water usage differs between the lines of the page - held for manual confirmation');
      // The period is the Service From and Service To of the page. A date that could not be read is never taken from
      // the neighbouring bills: every bill of the page is held.
      if (!serviceFrom || !serviceTo)
        _lbg_flagHeld(bills, 'Service From or Service To could not be read from the page. Check the PDF.', 'Billing period not readable - held for manual confirmation');
      return bills.length ? bills : null;
    },
    _extractLGSDetail: function (page) {
      // Account number: 7-10 digit number after "Account Number"
      const acct = page.match(/Account\s*(?:Number|#)\s*:?\s*(\d{7,10})/i)?.[1] || null;

      // Customer name
      const custMatch = page.match(/Customer\s*Name\s*:?\s*(.*?)(?:\n|Account)/i);
      const CustomerName = custMatch ? custMatch[1].trim() : null;

      // Service address: line with a street number before city/state
      const addrMatch = page.match(/(\d{2,6}\s+[A-Z][A-Z0-9 ]+?),?\s*(?:NEW\s+)?(?:HS|MS|ES|ELEM)?\s*LOUISBURG/i);
      const ServiceAddress = addrMatch ? addrMatch[0].trim() : null;

      // Billing date
      const billDateMatch = page.match(/Billing\s*Date\s*:?\s*(\d{1,2}\/\d{1,2}\/\d{4})/i);
      const BillDate = billDateMatch ? billDateMatch[1] : null;

      // Service period from the "service from MM/DD/YYYY to MM/DD/YYYY" phrase
      const periodMatch = page.match(/service\s*from\s*(\d{1,2}\/\d{1,2}\/\d{4})\s*to\s*(\d{1,2}\/\d{1,2}\/\d{4})/i);
      const BillingPeriodStart = periodMatch ? periodMatch[1] : null;
      const BillingPeriodEnd = periodMatch ? periodMatch[2] : null;

      // Rate schedule
      const rateMatch = page.match(/(LGS\s+[A-Za-z ]+?)\s*-\s*(\w+)/i);
      const RateSchedule = rateMatch ? rateMatch[0].trim() : 'LGS';

      // Parse charge lines: look for dollar amounts after charge labels
      // OCR may garble labels, so also try loose dollar extraction
      const lines = page.split(/\r?\n/);
      let customerChg = null,
        commodityChg = null,
        fuelAdj = null,
        totalAmt = null;
      for (const ln of lines) {
        if (/Customer\s*Ch/i.test(ln)) {
          const m = ln.match(/\$\s*([\d,]+\.\d{2})/);
          if (m) customerChg = parseFloat(m[1].replace(/,/g, ''));
        }
        if (/Commodity\s*Ch|Energy\s*Ch/i.test(ln)) {
          const m = ln.match(/\$\s*([\d,]+\.\d{2})/);
          if (m) commodityChg = parseFloat(m[1].replace(/,/g, ''));
        }
        if (/Fuel\s*(?:Adj|Cost)/i.test(ln)) {
          const m = ln.match(/-?\$?\s*([\d,]+\.\d{2})/);
          if (m) {
            fuelAdj = parseFloat(m[1].replace(/,/g, ''));
            if (/[-()]/.test(ln) || /credit/i.test(ln)) fuelAdj = -Math.abs(fuelAdj);
          }
        }
        if (/Total\s*(?:Current|Amount|Due)/i.test(ln)) {
          const m = ln.match(/\$?\s*([\d,]+\.\d{2})/);
          if (m) totalAmt = parseFloat(m[1].replace(/,/g, ''));
        }
      }

      // If we couldn't find structured charges, try to find any dollar amounts
      if (!totalAmt) {
        const allDollars = [...page.matchAll(/\$\s*([\d,]+\.\d{2})/g)].map((m) => parseFloat(m[1].replace(/,/g, '')));
        if (allDollars.length) totalAmt = Math.max(...allDollars);
      }

      if (!totalAmt && !commodityChg && !customerChg) return null;

      const gasTotal = totalAmt || (customerChg || 0) + (commodityChg || 0) + (fuelAdj || 0);
      const gasCharge = commodityChg || gasTotal - (customerChg || 0) - (fuelAdj || 0);

      // Compute therms from gas charge and known rate if possible
      const r = _lbg_gasRate(BillingPeriodEnd || BillingPeriodStart || BillDate);
      let therms = null;
      if (gasCharge > 0 && r.rate > 0) {
        therms = Math.round((gasCharge - (fuelAdj && fuelAdj > 0 ? fuelAdj : 0)) / r.rate);
      }

      // Meter reads — look for numeric patterns near "Read" or "Meter"
      let startRead = null,
        endRead = null;
      for (const ln of lines) {
        const reads = [...ln.matchAll(/\b(\d{4,8})\b/g)].map((m) => parseInt(m[1]));
        if (reads.length >= 2 && reads[1] > reads[0] && reads[1] - reads[0] < 100000) {
          startRead = reads[0];
          endRead = reads[1];
          break;
        }
      }

      return {
        UtilityCompany: 'City of Louisburg',
        BillFormat: 'lgs-detail',
        Commodity: 'Gas',
        CustomerName,
        AccountNumber: acct,
        ServiceAddress,
        BillDate,
        BillingPeriodStart,
        BillingPeriodEnd,
        NumberOfDays: null,
        RateSchedule,
        MeterNumber: null,
        StartRead: startRead,
        EndRead: endRead,
        NaturalGasTherms: therms,
        CustomerCharge: customerChg,
        GasCharge: gasCharge,
        FuelAdjustment: fuelAdj,
        TotalCurrentCharges: gasTotal.toFixed(2),
        TotalAmountDue: gasTotal.toFixed(2),
      };
    },
    _extractBillingInquiry: function (page) {
      console.log('[BillingInquiry] Raw text (500):', page.slice(0, 500));
      const acct = page.match(/Account\s*[#8]?\s*[\[(\s]*(\d{4,8})/i)?.[1] || null;
      const fixDate = (d) => (d ? d.replace(/-/g, '/') : null);
      const dueDate = fixDate(
        page.match(/Due\s*Da[lt]e\s*:?\s*(\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4})/i)?.[1] ||
          page.match(/Due\s*Da[lt]e\s*:?\s*(\d{1,2}-\d{1,2}-\d{4})/i)?.[1],
      );
      const custMatch = page.match(/USD\s*(\d{3,4})\s+([A-Z][A-Z0-9 .&\-]+?)(?:\n|$)/m);
      const CustomerName = custMatch ? 'USD ' + custMatch[1] + ' ' + custMatch[2].trim() : null;
      const addrMatch = page.match(/\d+\s+[A-Z]+\s+(?:DRIVE|DR|STREET|ST|AVE|ROAD|RD|LN|CT|WAY)\b/i);
      const ServiceAddress = addrMatch ? addrMatch[0].trim() : null;
      let periodEnd = null,
        periodStart = null;
      if (dueDate) {
        const d = new Date(dueDate);
        if (!isNaN(d)) {
          d.setDate(d.getDate() - 25);
          periodEnd = d.getMonth() + 1 + '/' + d.getDate() + '/' + d.getFullYear();
          const s = new Date(d);
          s.setMonth(s.getMonth() - 1);
          periodStart = s.getMonth() + 1 + '/' + s.getDate() + '/' + s.getFullYear();
        }
      }
      const shared = {
        UtilityCompany: 'City of Louisburg',
        BillFormat: 'billing-inquiry',
        CustomerName,
        AccountNumber: acct,
        ServiceAddress,
        BillDate: dueDate,
        BillingPeriodStart: periodStart,
        BillingPeriodEnd: periodEnd,
        NumberOfDays: null,
        RateSchedule: null,
        MeterNumber: null,
      };
      const lines = page.split(/\r?\n/);
      const CODE_MAP = { GS: 'Gas', ST: 'Stormwater', SW: 'Sewer', WP: 'WaterProtection', WT: 'Water' };
      const amounts = {};
      for (const ln of lines) {
        const m = ln.match(/^\s*(GS|ST|SW|WP|WT)\s+([\d,.]+)/);
        if (m) amounts[m[1]] = parseFloat(m[2].replace(/,/g, ''));
      }
      const bills = [];
      if (amounts.GS) {
        const r = _lbg_gasRate(periodEnd || dueDate);
        const gasVariable = Math.round(Math.max(0, amounts.GS - r.baseCharge) * 100) / 100;
        bills.push({
          ...shared,
          Commodity: 'Gas',
          CustomerCharge: r.baseCharge,
          GasCharge: gasVariable,
          TotalCurrentCharges: amounts.GS.toFixed(2),
          TotalAmountDue: amounts.GS.toFixed(2),
        });
      }
      if (amounts.WT) {
        const t = (amounts.WT + (amounts.WP || 0)).toFixed(2);
        bills.push({
          ...shared,
          Commodity: 'Water',
          WaterCharge: amounts.WT,
          WaterProtectionFee: amounts.WP || null,
          TotalCurrentCharges: t,
          TotalAmountDue: t,
        });
      }
      if (amounts.SW) {
        bills.push({
          ...shared,
          Commodity: 'Sewer',
          SewerCharge: amounts.SW,
          TotalCurrentCharges: amounts.SW.toFixed(2),
          TotalAmountDue: amounts.SW.toFixed(2),
        });
      }
      if (amounts.ST != null && amounts.ST > 0) {
        bills.push({
          ...shared,
          Commodity: 'Stormwater',
          StormWaterCharge: amounts.ST,
          TotalCurrentCharges: amounts.ST.toFixed(2),
          TotalAmountDue: amounts.ST.toFixed(2),
        });
      }
      // The balance screen prints the amounts per service, the due date and the balance. It prints NO billing period and
      // no usage: the period above is a guess from the due date. Every bill of the page is held for that reason.
      _lbg_flagHeld(
        bills,
        'This page is a billing-system balance screen. It prints no billing period; the period was estimated from the due date. Check the PDF.',
        'Balance screen without a billing period - held for manual confirmation',
      );
      return bills.length ? bills : null;
    },
  },
  {
    name: 'City of Baldwin City',
    // Handles multi-account scanned PDF bills from City of Baldwin City, KS.
    // Each PDF covers all of this account holder's sub-accounts — one account per page.
    // Page 1 is typically an email notification — skip it.
    // Commodities: Electric (EL), Water (WA), Sewer (SW). No gas.
    // Verified against 2025-04, 2025-07, 2025-12, 2026-02, 2026-04 bill formats.
    detect: (t) =>
      /baldwin\s*city|baldwincitygov?\.(?:com|org)|803\s+8th\s+Street[^,]*Baldwin/i.test(t) &&
      /FRANCHISE\s+FEE|EL\s*-\s*ELECTRIC|ACCOUNT\s+NUMBER/i.test(t),
    extractAll: function (t) {
      const pages = _lbg_splitPages(t);
      const _unmatchedPages = [];
      const bills = pages.flatMap((p, i) => {
        // Skip page 1 (email notification) — detected by email headers or
        // absence of "ACCOUNT NUMBER" label. Also skip payment receipt pages.
        const isEmailPage = /^\s*%%PAGE_1%%/.test(p) && (/From:|Subject:|To:/i.test(p) || !/ACCOUNT\s+NUMBER/i.test(p));
        const isReceiptPage = /Payment\s+Receipt|Total\s+Paid/i.test(p) && !/ACCOUNT\s+NUMBER/i.test(p);
        if (isEmailPage || isReceiptPage) return [];

        const r = this._extractPage(p);
        if (!r || (Array.isArray(r) && r.length === 0)) {
          if (p.trim().length > 50) {
            const pageNums = [...p.matchAll(/%%PAGE_(\d+)%%/g)].map((m) => parseInt(m[1]));
            _unmatchedPages.push({
              pageNums: pageNums.length ? pageNums : [i + 1],
              preview: p.trim().slice(0, 200),
            });
          }
          return [];
        }
        const arr = Array.isArray(r) ? r : [r];
        for (const b of arr) b._pageIndex = i + 1;
        return arr;
      });
      if (_unmatchedPages.length) bills._unmatchedPages = _unmatchedPages;

      // 2026-12-30 (item 2ec9cb32 C6): billing dates are never copied from another bill of the file. A bill whose dates
      // did not read keeps no dates and is held, the same rule as the other City reader.
      for (const b of bills) {
        if (b.BillingPeriodStart && b.BillingPeriodEnd) continue;
        b._gateTripped = true;
        b._gateReasons = (b._gateReasons || []).concat([
          'The billing period dates did not read from this page. The dates are not copied from another bill. Verify against the bill.',
        ]);
        if (!b._manualReview) {
          b._manualReview = true;
          b._manualReviewLabel = 'Billing period dates look wrong - held for manual confirmation';
        }
      }

      return bills;
    },
    _extractPage: function (page) {
      // ── Account number ──
      // Real scanned OCR mangles the top "ACCOUNT NUMBER" region heavily
      // (e.g. "ER ALDWIN", "FRALD" instead of "BALDWIN"; trailing period on
      // label; number on next line buried in noise).  Try multiple patterns
      // in reliability order and take the first valid 7-10 digit result.
      //
      // Pattern 1 (most reliable): bottom-stub "ACCOUNT #: <digits>"
      //   OCR reliably renders this compact line: "ACCOUNT #: <REDACTED-ACCT>"
      // Pattern 2: top-stub label + number on SAME line (clear scans):
      //   "ACCOUNT NUMBER <REDACTED-ACCT>"
      // Pattern 3: label + number on NEXT line (1-2 lines later, possibly
      //   with OCR noise like "RIA | DWIN <REDACTED-ACCT-3>" between them):
      //   "ACCOUNT NUMBER\n<REDACTED-ACCT-4>" or "ACCOUNT NUMBER\nRIA|DWIN <REDACTED-ACCT-3>"
      // Pattern 4: standalone 9-digit number that immediately follows OCR
      //   noise derived from garbled "BALDWIN" / "ALDWIN" text near the top
      //   of the right-hand column stub.
      let AccountNumber = null;
      let _p5RawAcct = null; // set by P5 when OCR-garbled digits are normalized; read at flag-detection below
      // Printed reads: bottom stub (P1, P5) and top box (P2, P3, P4). A value fills only when 2 sources agree
      // (_lbg_decideAccount): the stub and the top box print the same number, or one printed read is a saved
      // account number of this utility. One printed read alone is held.
      const _printed = [];
      let _stubRead = page.match(/ACCOUNT\s*#[:\s]+(\d{7,10})/i)?.[1] || null; // P1
      if (!_stubRead) {
        // P5 — OCR-garbled stub: look-alike letters for digits, normalized
        const _p5m = page.match(/ACCOUNT\s*H?#[.:\s]+([A-Za-z0-9]{7,11})/i);
        if (_p5m) {
          const _normAcct = _p5m[1]
            .replace(/[aA]/g, '4')
            .replace(/[oO]/g, '0')
            .replace(/[iIlL]/g, '1')
            .replace(/[sS]/g, '5')
            .replace(/[zZ]/g, '2')
            .replace(/[eE]/g, '6')
            .replace(/[cC]/g, '0')
            .replace(/[vV]/g, '0');
          if (/^\d{7,10}$/.test(_normAcct)) {
            _stubRead = _normAcct;
            _p5RawAcct = _p5m[1];
          }
        }
      }
      let _topRead = page.match(/ACCOUNT\s+NUMBER\.?\s+(\d{7,10})/i)?.[1] || null; // P2
      if (!_topRead) _topRead = page.match(/ACCOUNT\s+NUMBER\.?[\s\S]{0,60}?(?:^|\s|\|)(\d{7,10})(?:\s|$)/im)?.[1] || null; // P3
      if (!_topRead) {
        // P4 — 9-digit number after garbled "ALDWIN"/"DWIN"/"RALD" OCR fragment
        _topRead = page.match(/(?:ALDWIN|DWIN|RALD|RWIN|FRALD|ERALD|ER\s*ALDWIN|FR\s*DWI)[\s\S]{0,40}?(?:^|\s)(\d{9})(?:\s|$)/im)?.[1] || null;
      }
      if (_stubRead) _printed.push(_stubRead);
      if (_topRead) _printed.push(_topRead);
      const _acctDecision = _lbg_decideAccount(_printed, _lbg_savedAccounts(_lbg_ruleCompany((r) => r.name === 'City of Baldwin City')));
      AccountNumber = _acctDecision.value;
      if (!AccountNumber) _p5RawAcct = null;
      const _accountHeld = !AccountNumber && _printed.length ? _acctDecision.held : null;

      // ── Service address (from bottom stub) — extracted here so it can serve
      // as an identity fallback when the account number is unresolvable.
      // "ADDRESS: <REDACTED-ADDR>" or "ADDRESS:  <REDACTED-ADDR>"
      // Page 5 OCR renders the colon as semicolon: "ADDRESS; 6TH ST"
      // FIX(2026-06-02): Truncate at the FIRST date-like token or run of
      // numeric/amount columns that bleeds from adjacent columns into the
      // address field.
      // FIX(2026-07-02, item 219e6828): Replaced the well-formed-date-only
      // split with _stripAddressTrailingJunk (shared, near top of file),
      // which also strips garbled dates like "as/25/2" / "4/25/2" that
      // defeated the old \d{1,2}/\d{1,2}/\d{2,4} split. ServiceAddress itself
      // is intentionally left NON-null even when garbage (a page with a
      // garbled account number relies on ServiceAddress for identity — see
      // "Skip pages" comment below; nulling it here could silently drop a
      // whole bill). Plausibility gating instead happens via the
      // _addressPlausible flag stamped onto `shared` below, which the UI
      // (bill-analysis.js _bldgName) uses to decide whether to show this
      // value as a label or fall back to the account number.
      const _addrRaw = page.match(/ADDRESS\s*[;:]\s*([^\n]+)/i)?.[1]?.trim() || null;
      const ServiceAddress = _addrRaw ? _stripAddressTrailingJunk(_addrRaw) : null;

      // Skip pages that have no account number AND no service address
      // (email/receipt pages that slipped through the page-1 guard).
      // FIX(2026-06-11): When OCR produces >10 garbled digits (e.g. "4o0e60s2400"
      // → "<REDACTED-ACCT>"), P5 fails the 7-10 digit check and AccountNumber stays null.
      // Such pages still have a readable service address; continue with AccountNumber=null
      // and key by address instead of returning null and losing the page's charges.
      if (!AccountNumber && !ServiceAddress && !_printed.length) return null;
      // Flag when we're falling back to address-based identity (no valid account #)
      const _accountFromAddress = !AccountNumber && !!ServiceAddress;

      // ── Bill date (print date, top-right corner) ──
      // Standalone date like "4/10/26" or "12/10/25".
      // Page 7 OCR renders "4" as "A" giving "A/10/26" — tolerate that.
      // Also find date adjacent to "ACCOUNT NUMBER" label on same line or
      // on the immediately preceding line (separated by pipe/column noise).
      // FIX(2026-06-02): real OCR produces "4/10/26 |" (trailing pipe) or
      // "4/10/26\nACCOUNT NUMBER" — the old \s* pattern fails with trailing
      // pipe, and the same-line pattern fails when the date and label are on
      // separate lines.  New patterns tolerate [\s|]* at end of date line and
      // accept date on the line immediately before "ACCOUNT NUMBER".
      // FIX(2026-06-11): Pages 5, 6, 26 have a trailing OCR "i" or "t" artifact
      // from the right-side border column (e.g. "4/10/25                  i").
      // P2 required a clean line end; P2b tolerates 1-5 trailing noise chars.
      // Page 27 has "as10/25" where the month digit is OCR-garbled as letters;
      // P5 catches date-like patterns where leading letters replace the month.
      const BillDate = (() => {
        // P1 — date + ACCOUNT NUMBER on same line (clear scans, no pipe)
        const _p1 = page.match(/(\d{1,2}\/\d{1,2}\/\d{2,4})[\s|]*ACCOUNT\s+NUMBER/i)?.[1];
        if (_p1) return _p1;
        // P2 — date on own line, optionally followed by pipe/spaces (trailing pipe noise)
        const _p2 = page.match(/^(\d{1,2}\/\d{1,2}\/\d{2,4})[\s|]*$/m)?.[1];
        if (_p2) return _p2;
        // P2b — date on own line with trailing OCR noise chars (e.g. trailing "i" or "t"
        //   from right-side border artifact: "4/10/25                                   i")
        //   Only accept if the trailing noise is 1-5 non-slash word chars separated by
        //   significant whitespace (≥3 spaces) so we don't misfire on address lines.
        const _p2b = page.match(/^(\d{1,2}\/\d{1,2}\/\d{2,4})\s{3,}[|\s]*[A-Za-z|]{1,5}\s*$/m);
        if (_p2b) return _p2b[1];
        // P3 — date on one line, ACCOUNT NUMBER on next line (1-2 lines gap with pipe noise)
        const _p3 = page.match(/^(\d{1,2}\/\d{1,2}\/\d{2,4})[\s|]*$[\s\S]{0,4}^ACCOUNT\s+NUMBER/m)?.[1];
        if (_p3) return _p3;
        // P4 — OCR "A" for "4": e.g. "A/10/26" (with optional trailing pipe)
        const _p4m = page.match(/^([A-Z]\/\d{1,2}\/\d{2,4})[\s|]*$/m);
        if (_p4m) return _p4m[1].replace(/^[A-Z]/, '4');
        // P5 — garbled leading chars before /DD/YY (e.g. "as10/25" where OCR turned
        //   "4/" into "as").  Match a line starting with 1-3 letter chars followed by
        //   \d{1,2}\/\d{2,4} — extract the numeric tail and reconstruct as M/DD/YY.
        //   Only accept when the line is otherwise clean (trailing spaces/pipe only).
        //   The reconstructed month is always the same as the bill-file's dominant month
        //   (validated later by context), so we emit the raw tail for now.
        const _p5m = page.match(/^[A-Za-z]{1,3}(\d{1,2}\/\d{2,4})[\s|]*$/m);
        if (_p5m) {
          // We cannot know the month from garbled chars alone, but we know the day+year.
          // Emit null here; the cross-page year backstop in extractAll will resolve this.
          // If the BillDate from another page on the same file is "4/10/25" we record
          // the bill-year. In _extractPage we cannot see other pages, so return null.
          // However: if there is a recognisable date anywhere in the first 300 chars of
          // the page that shares the year, try to infer the month from context.
          // Specifically, look for the due-date column on the same page: the due date
          // month always matches the bill date month for Baldwin.
          const _dueDateMatch = page.match(/\bDUE\s*DATE[\s\S]{0,60}?(\d{1,2})\/(\d{1,2})\/(\d{2,4})/i);
          if (_dueDateMatch) {
            const _dMo = parseInt(_dueDateMatch[1]);
            const _dYr = _dueDateMatch[3].length === 2 ? '20' + _dueDateMatch[3] : _dueDateMatch[3];
            const _dYrInt = parseInt(_dYr);
            // Bill date is typically ~10th of the SAME month as the due date.
            // Reconstruct: bill date month = due-date month, day ≈ 10, year = due-date year.
            // This is an inference — mark it for traceability.
            if (_dMo >= 1 && _dMo <= 12 && _dYrInt >= 2020 && _dYrInt <= 2030) {
              return _dMo + '/10/' + _dYr; // best-effort; actual day unknown but year is reliable
            }
          }
          return null;
        }
        return null;
      })();

      // ── Context-based date year reconstruction ──
      // The top-right BillDate (e.g. "4/10/25") is the most reliable date on each
      // page — it appears in the bill header before any of the detail columns.
      // When BillDate is valid, extract its year as a trusted anchor (_pageYear)
      // and use it to reconstruct any other date on this page whose year is:
      //   • truncated to <4 digits (e.g. "4/25/2" — year "2" is clearly cut off)
      //   • a 2-digit value that doesn't map to the bill year (e.g. "72" or "22"
      //     when BillDate year is 2025 — OCR garbled "25" → "72" or "22")
      // FIX(2026-06-11): Baldwin due dates show "4/25/2", "4/25/72", "4/25/22"
      // because the year is physically at the very edge of the page and is
      // partially cut off or OCR-garbled.  The BillDate anchor lets us recover it.
      // Conservative rules:
      //   1. Only reconstruct when BillDate is valid and year is in range 2020-2099.
      //   2. Only reconstruct the year component; month/day come from the raw OCR.
      //   3. Month of the candidate date must match BillDate month (due date month
      //      is always the same as the bill date month for Baldwin).
      //   4. Record original + corrected + reason in _date_reconstructed[].
      //   5. If ambiguous (month mismatch, no BillDate anchor), leave unchanged.
      const _dateReconstructed = []; // diagnostics: {field, original, corrected, reason}

      // Helper: parse a 2-5 digit year string into a full 4-digit year, or null if
      // the value is already 4 digits in range.  Returns {fullYear, wasGarbled}.
      const _resolveYear = (rawYearStr, anchorYear) => {
        if (!anchorYear || anchorYear < 2020 || anchorYear > 2099) return null;
        const anchorYr2 = anchorYear % 100; // e.g. 25 for 2025
        const rawY = parseInt(rawYearStr, 10);
        if (isNaN(rawY)) return null;
        const digits = rawYearStr.length;
        if (digits === 4 && rawY === anchorYear) return null; // already correct, no action
        if (digits === 4 && rawY !== anchorYear) return null; // 4-digit but different year — don't touch
        // digits < 4: truncated or garbled
        if (digits === 1) {
          // "2" — almost certainly the year was cut off; anchor year is authoritative
          return {
            fullYear: anchorYear,
            wasGarbled: true,
            reason: 'year truncated to 1 digit; reconstructed from BillDate anchor',
          };
        }
        if (digits === 2) {
          if (rawY === anchorYr2) return null; // "25" with anchor 2025 — already correct 2-digit, let caller expand
          // "72" or "22" when anchor is 2025 — garbled
          return {
            fullYear: anchorYear,
            wasGarbled: true,
            reason: 'year (' + rawYearStr + ') inconsistent with BillDate anchor (' + anchorYear + '); reconstructed',
          };
        }
        if (digits === 3) {
          // "202" — truncated
          return {
            fullYear: anchorYear,
            wasGarbled: true,
            reason: 'year truncated to 3 digits; reconstructed from BillDate anchor',
          };
        }
        return null;
      };

      // Parse _pageYear from BillDate for use as the anchor.
      let _pageYear = null;
      if (BillDate) {
        const _bdParts = BillDate.split('/');
        if (_bdParts.length === 3) {
          const _yr = _bdParts[2].length === 2 ? 2000 + parseInt(_bdParts[2]) : parseInt(_bdParts[2]);
          if (_yr >= 2020 && _yr <= 2099) _pageYear = _yr;
        }
      }

      // Reconstruct any date token in the raw page text whose year is truncated/garbled.
      // We operate on a working copy of the page text so downstream patterns see clean dates.
      // Key constraint: only reconstruct when the month of the candidate date matches
      // the BillDate month (both the due date and the bill date use the same calendar month
      // for Baldwin City).
      const _billDateMonth = _pageYear && BillDate ? parseInt(BillDate.split('/')[0]) : null;
      let _pageTextCleaned = page; // will be mutated with reconstructed years
      if (_pageYear && _billDateMonth) {
        // Match all date-like tokens: M/DD/Y{1,3} (truncated year) or M/DD/YY where
        // the 2-digit year is inconsistent with the anchor.
        // Exclude already-valid 4-digit years.
        const _datePatchRe = /(\b\d{1,2}\/\d{1,2}\/)(\d{1,3})\b/g;
        _pageTextCleaned = page.replace(_datePatchRe, (full, prefix, rawYr) => {
          const _mo = parseInt(prefix.split('/')[0]);
          if (_mo !== _billDateMonth) return full; // month mismatch — don't touch
          const _resolved = _resolveYear(rawYr, _pageYear);
          if (!_resolved) return full; // already correct or ambiguous
          const corrected = prefix + _resolved.fullYear;
          _dateReconstructed.push({
            field: 'date_in_page_text',
            original: full,
            corrected,
            reason: _resolved.reason,
          });
          return corrected;
        });
      }

      // ── Service FROM/TO (present in some pages, primarily older format) ──
      let BillingPeriodStart = null;
      let BillingPeriodEnd = null;
      const servicePeriodMatch = _pageTextCleaned.match(
        /SERVICE\s+FROM\s+(\d{1,2}\/\d{1,2}\/\d{2,4})\s+TO\s+(\d{1,2}\/\d{1,2}\/\d{2,4})/i,
      );
      if (servicePeriodMatch) {
        BillingPeriodStart = servicePeriodMatch[1];
        BillingPeriodEnd = servicePeriodMatch[2];
      }
      // If no explicit period, infer from bill date (monthly cycle).
      // Bill date is the print date (~10th of month); service period is
      // typically the prior calendar month.
      if (!BillingPeriodStart && BillDate) {
        const sp = BillDate.split('/');
        if (sp.length === 3) {
          const mo = parseInt(sp[0]);
          const yr = sp[2].length === 2 ? '20' + sp[2] : sp[2];
          const prevMo = mo <= 1 ? 12 : mo - 1;
          const prevYr = mo <= 1 ? String(parseInt(yr) - 1) : yr;
          const daysInPrevMo = new Date(parseInt(prevYr), prevMo, 0).getDate();
          BillingPeriodStart = prevMo + '/1/' + prevYr;
          BillingPeriodEnd = prevMo + '/' + daysInPrevMo + '/' + prevYr;
        }
      }

      // ── Amount due (total for all commodities on this account page) ──
      // The column header "AMOUNT DUE NOW" is always garbled by OCR on real
      // scanned bills (e.g. "BAROUxw mes once)", "FACGxs melo tensy") — the
      // label-based patterns never match.  Use structural alternatives instead:
      //
      // Strategy A: "AMOUNT DUE NOW" survives OCR (digital PDFs / clear scans)
      // Strategy B: Three-column row near a due-date:
      //   "4/25/26  55.22  50.19"  →  last value is Amount Due Now
      // Strategy C: Due-date + single amount on same line (common in larger bills):
      //   "4/25/26 1978.53"
      // Strategy D: "AMOUNT DUE" (partial label) fallback for partial OCR match
      let TotalAmountDue = null;
      // A — label survived
      const _amtLabelMatch =
        page.match(/AMOUNT\s+DUE\s+NOW\s+[\d.]+\s+([\d,]+\.\d{2})/i) ||
        page.match(/AMOUNT\s+DUE\s+NOW\D{0,30}?([\d,]+\.\d{2})/i);
      if (_amtLabelMatch) TotalAmountDue = _amtLabelMatch[1].replace(/,/g, '');
      // B — three-value line starting with a date (DUE DATE  AFTER-DUE  AMOUNT-DUE)
      // Use _pageTextCleaned so reconstructed years (e.g. "4/25/2025" from "4/25/2")
      // are visible to the date pattern. Without this, "4/25/2" (\d{1} year) would
      // fail \d{2,4} and the amount would be missed.
      if (!TotalAmountDue) {
        const _3col = _pageTextCleaned.match(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\s+([\d,]+\.\d{2})\s+([\d,]+\.\d{2})\s*$/m);
        if (_3col) TotalAmountDue = _3col[2].replace(/,/g, '');
      }
      // C — date + single amount on line (no after-due column; larger totals)
      if (!TotalAmountDue) {
        const _1col = _pageTextCleaned.match(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\s+([\d,]+\.\d{2})\s*$/m);
        if (_1col) TotalAmountDue = _1col[1].replace(/,/g, '');
      }
      // D — partial "AMOUNT DUE" label (some pages retain partial text)
      if (!TotalAmountDue) {
        const _partial = page.match(/AMOUNT\s+DUE\D{0,40}?([\d,]+\.\d{2})/i);
        if (_partial) TotalAmountDue = _partial[1].replace(/,/g, '');
      }

      // ── Customer / building name ──
      // "BAKER UNIVERSITY/COLLINS HOUSE" or "BAKER UNIVERSITY" alone.
      const custMatch =
        page.match(/BAKER\s+UNIVERSITY\s*\/\s*([A-Z][A-Z0-9 &'.'-]+)/i) || page.match(/BAKER\s+UNIVERSITY/i);
      const CustomerName = custMatch
        ? custMatch[1]
          ? 'Baker University / ' + custMatch[1].trim().replace(/\s+/g, ' ')
          : 'Baker University'
        : null;

      // ── Parse charge lines ──
      // Format: "[CODE] - [LABEL]  [PREV]  [CURR]  [USAGE]  [CHARGE]"
      // Some lines have no meter reads (franchise fee, fuel adj).
      // Baldwin City charge codes:
      //   EL - ELECTRIC        (one or more rows per account — sum kWh)
      //   EL/GH - FRANCHISE FEE  (electric franchise)
      //   FA/EL - FUEL ADJUSTMENT  (electric fuel adj, can be negative)
      //   SW - SEWER           (one row, shares meter reads with water)
      //   SW - FRANCHISE FEE   (sewer franchise)
      //   WA - WATER           (one row, gallons)
      //   WA - DEBT PMT / WA - METER DEBT PMT  (water debt fee)
      //   WA/HA - FRANCHISE FEE  (water franchise)

      const lines = page.split(/\r?\n/);

      // Helpers ---------------------------------------------------------

      // Parse a trailing dollar amount from a charge line.
      // Baldwin bills have no "$" sign on line items; amounts like "16.99"
      // or "2.04-" (trailing minus = negative) or "-2.04" (leading minus).
      const _parseCharge = (s) => {
        if (!s) return null;
        s = s.trim();
        // Shapes Baldwin prints: "16.99"  ".97"  "2.04-"  "(2.04)"  "-2.04"  and OCR noise with
        // 3-4 decimals ("30.271" -> rounded to cents). Anything else is not a charge -> null.
        // The number itself (sign forms, commas) is read by parseBillNumber.
        if (!/^(?:\([\d,]+\.\d{2}\)|-?[\d,]*\.\d{2}|[\d,]+\.\d{2}-|[\d,]+\.\d{3,4})$/.test(s)) return null;
        const n = parseBillNumber(s);
        if (n === null) return null;
        return /\.\d{3,4}$/.test(s) ? Math.round(n * 100) / 100 : n;
      };

      // ONE token reader for metered lines (meter reads, usage, charge).
      // Returns [{n, cents, frag}]: n = value, cents = printed with cents, frag = cut ".93" fragment.
      // "1460-87" -> 1460.87 (OCR cents encoding). "104,03" -> 104.03 (comma IS the decimal:
      // 1-4 digits, 2 decimals, no period; "44,576.64" is a real thousands value).
      const _readTokens = (s) => {
        if (!s) return [];
        return [...s.matchAll(/(\.?)(-?[\d,]+(?:\.\d+)?(?:-\d{2})?)/g)]
          .map((m) => {
            let v = m[2];
            let cents = /\.\d/.test(v) || /^\d+-\d{2}$/.test(v);
            if (/^\d+-\d{2}$/.test(v)) v = v.replace(/-(\d{2})$/, '.$1');
            let n;
            if (/^\d{1,4},\d{2}$/.test(v)) {
              n = parseFloat(v.replace(',', '.'));
              cents = true;
            } else n = parseBillNumber(v);
            return { n, cents, frag: m[1] === '.' && !cents };
          })
          .filter((x) => x.n !== null && !isNaN(x.n));
      };
      const _tokens = (s) => _readTokens(s).map((x) => x.n);

      // Parse a metered charge line that has prev/curr/usage/charge cols.
      // Returns {prevRead, currRead, usage, charge, _chargeMissing}.
      // FIX(2026-10-08): a charge is accepted ONLY from the LAST token of the line when that
      // token is printed with cents ("12.34", "1460-87", "104,03"). A trailing whole number is
      // usage or a meter read whose charge column OCR lost. A cut fragment (".93" from
      // "6&7 .93") is never a charge. Usage is the token after the two reads, so a lost charge
      // can no longer be read as usage or charge. _chargeMissing=true flags a metered row
      // (has reads or usage) whose charge could not be read; the caller must flag it.
      // opts.singleIsUsage: split-column data rows print "usage charge" with no reads.
      const _parseMeteredLine = (line, opts) => {
        const none = { prevRead: null, currRead: null, usage: null, charge: null };
        if (!line) return none;
        const info = _readTokens(line);
        if (info.length < 2 && !(opts && opts.singleIsUsage && info.length === 1)) return none;
        // The charge is the last token printed with cents. Whole numbers of one digit after it
        // are column noise (the "|" at the page edge OCRs as "1"); any larger whole number after
        // it means the charge column was lost.
        let ci = info.length - 1;
        while (ci > 0 && !info[ci].cents && !info[ci].frag && Number.isInteger(info[ci].n) && Math.abs(info[ci].n) < 10)
          ci--;
        const hasCharge = info[ci].cents && !info[ci].frag && ci >= 1;
        const charge = hasCharge ? info[ci].n : null;
        // Whole-number tokens before the charge position: meter reads and usage.
        const ints = (hasCharge ? info.slice(0, ci) : info)
          .filter((x) => !x.cents && Number.isInteger(x.n) && x.n >= 0 && !x.frag)
          .map((x) => x.n);
        let prevRead = null,
          currRead = null,
          usage = null;
        if (ints.length >= 3) {
          // prev, curr, usage. With a charge the last three before it; without one the first
          // three (anything after is column noise such as "6&7").
          const k = hasCharge ? ints.length - 3 : 0;
          prevRead = ints[k];
          currRead = ints[k + 1];
          usage = ints[k + 2];
        } else if (ints.length === 2) {
          prevRead = ints[0];
          currRead = ints[1];
          usage = Math.abs(currRead - prevRead);
        } else if (ints.length === 1 && opts && opts.singleIsUsage) {
          usage = ints[0];
        }
        // Ensure prevRead <= currRead
        if (prevRead != null && currRead != null && prevRead > currRead) {
          const tmp = prevRead;
          prevRead = currRead;
          currRead = tmp;
        }
        if (charge == null) {
          // Reads or usage printed but no readable charge: caller flags the row.
          // A zero-use row (equal reads) is not a missing charge.
          return usage > 0 ? { prevRead, currRead, usage, charge: null, _chargeMissing: true } : none;
        }
        return { prevRead, currRead, usage, charge };
      };

      // Metered rows whose charge could not be read. Never skipped silently: each one is
      // emitted as a flagged row (or flags the bill of that commodity) after the line loops.
      const _missingCharge = []; // {commodity:'Electric'|'Sewer'|'Water', prevRead, currRead, usage}
      const _noteMissing = (commodity, m) => {
        if (m && m._chargeMissing)
          _missingCharge.push({ commodity, prevRead: m.prevRead, currRead: m.currRead, usage: m.usage });
      };

      // -----------------------------------------------------------------
      // Accumulate fields across all charge lines
      // -----------------------------------------------------------------

      // Electric
      const elMeters = []; // one entry per EL - ELECTRIC row
      let elFranchiseFee = null;
      // Each printed line behind a summed charge: { chargeField: [amount] } (bill._chargeLines, see _lbg_chargeLinesProp).
      const _chgLines = {};
      const _addLn = (k, v) => ((_chgLines[k] = _chgLines[k] || []).push(v), v);
      let fuelAdjCharge = null; // signed (may be negative)

      // Sewer
      let swPrevRead = null,
        swCurrRead = null,
        swUsage = null,
        swCharge = null;
      let swFranchiseFee = null;

      // Water
      let waPrevRead = null,
        waCurrRead = null,
        waUsage = null,
        waCharge = null;
      let waDebtPmt = null;
      let _waMeterLines = 0; // WATER lines with a charge, and the Meter Debt lines read: each water meter prints its own
      let _waDebtLines = 0;
      let _waDebtLabels = 0; // Meter Debt lines whose label printed (amount read or not)
      let waFranchiseFee = null;

      // OCR frequently garbles the separator between charge code and label.
      // Real format: "SW - SEWER" / "WA - WATER" / "EL - ELECTRIC"
      // OCR produces: "SW ~- SEWER", "sw \xa0 SEWER", "WA ~ WATER",
      //   "WA =~ DEBT PMT", "WwA \xa0 WATER", "EL - HELECTRIC", "S5W - FRANCHISE FRE"
      // All patterns below use inline regex literals with [\s\xa0\xE2—–~=|\-]{1,6} as
      // the tolerant separator (spaces, NBSP, tilde, equals, pipe, dash, 1-5 chars).

      for (const rawLine of lines) {
        const ln = rawLine.trim();
        if (!ln) continue;

        // ── Electric commodity lines ──
        // EL - ELECTRIC (may appear 2-3 times for multi-meter accounts)
        // OCR variant: "EL - HELECTRIC" (extra H inserted before ELECTRIC)
        if (/^EL[\s\xa0\xE2—–~=|\-]{1,6}H?ELECTRIC/i.test(ln) && !/FRANCHISE/i.test(ln)) {
          const m = _parseMeteredLine(ln.replace(/^EL[\s\xa0\xE2—–~=|\-]{1,6}H?ELECTRIC\s*/i, ''));
          if (m.charge != null) elMeters.push(m);
          else _noteMissing('Electric', m);
          continue;
        }

        // EL - FUEL ADJUSTMENT (older format uses EL prefix instead of FA)
        if (/^EL[\s\xa0\xE2—–~=|\-]{1,6}FUEL\s+ADJ/i.test(ln)) {
          // Capture the signed charge amount
          const raw = ln
            .replace(/^EL[\s\xa0\xE2—–~=|\-]{1,6}FUEL\s+ADJ(?:USTMENT)?\s*/i, '')
            .trim()
            .replace(/[–—−]/g, '-'); // normalize unicode dashes to ASCII minus
          // Find the last decimal-looking token (handles trailing minus)
          const m = raw.match(/(-?[\d,]*\.\d{2}-?|-\.[\d]+)\s*$/);
          if (m) {
            let v = m[1];
            const trailingMinus = v.endsWith('-');
            if (trailingMinus) v = v.slice(0, -1);
            fuelAdjCharge = parseFloat(v.replace(/,/g, ''));
            if (trailingMinus && fuelAdjCharge > 0) fuelAdjCharge = -fuelAdjCharge;
          }
          continue;
        }

        // FA - FUEL ADJUSTMENT (standard prefix for fuel adj)
        if (/^FA[\s\xa0\xE2—–~=|\-]{1,6}FUEL\s+ADJ/i.test(ln)) {
          const raw = ln
            .replace(/^FA[\s\xa0\xE2—–~=|\-]{1,6}FUEL\s+ADJ(?:USTMENT)?\s*/i, '')
            .trim()
            .replace(/[–—−]/g, '-'); // normalize unicode dashes to ASCII minus
          const m = raw.match(/(-?[\d,]*\.\d{2}-?|-\.[\d]+)\s*$/);
          if (m) {
            let v = m[1];
            const trailingMinus = v.endsWith('-');
            if (trailingMinus) v = v.slice(0, -1);
            fuelAdjCharge = parseFloat(v.replace(/,/g, ''));
            if (trailingMinus && fuelAdjCharge > 0) fuelAdjCharge = -fuelAdjCharge;
          }
          continue;
        }

        // EL/GH - FRANCHISE FEE (electric franchise — old format uses GH)
        // OCR variants of "EL": "EI", "E1", "EI." (letter I or digit 1 substituted
        // for L, with optional trailing period). Match E followed by L/I/1 plus
        // optional dot, to catch all common OCR garbles of the EL prefix.
        // Also catches "S5W - FRANCHISE FRE" (OCR of "SW - FRANCHISE FEE") here
        // only if code is EL/EI/E1/GH; S5W/SW franchise handled under sewer below.
        if (/^(?:E[LlIi1]\.?|GH)[\s\xa0\xE2—–~=|\-]{1,6}FRANCHISE/i.test(ln)) {
          const raw = ln.replace(/^(?:E[LlIi1]\.?|GH)[\s\xa0\xE2—–~=|\-]{1,6}FRANCHISE\s+FEE?\s*/i, '').trim();
          // Drop trailing anchor so OCR noise chars after the amount still match.
          const m = raw.match(/([\d,]+\.\d{2})/);
          if (m) elFranchiseFee = (elFranchiseFee || 0) + _addLn('FranchiseFee', parseFloat(m[1].replace(/,/g, '')));
          continue;
        }

        // ── Sewer commodity lines ──
        // SW - SEWER (metered) — sum all SW - SEWER rows (some accounts have
        // multiple sewer meters; exclude FRANCHISE lines, handled below).
        // OCR variants: "SW ~- SEWER", "sw \xa0 SEWER", "S5W - SEWER"
        // Code may OCR as "SW", "sw", or "S5W" (digit 5 for W).
        if (/^[Ss][W5w][\s\xa0\xE2—–~=|\-]{1,6}SEWER/i.test(ln) && !/FRANCHISE/i.test(ln)) {
          const parsed = _parseMeteredLine(ln.replace(/^[Ss][W5w][\s\xa0\xE2—–~=|\-]{1,6}SEWER\s*/i, ''));
          if (parsed.charge != null) {
            // Capture reads from the first row; subsequent rows only add to totals.
            if (swCharge === null) {
              swPrevRead = parsed.prevRead;
              swCurrRead = parsed.currRead;
            }
            swUsage = (swUsage || 0) + (parsed.usage || 0);
            swCharge = (swCharge || 0) + _addLn('SewerCharge', parsed.charge);
          } else _noteMissing('Sewer', parsed);
          continue;
        }

        // SW - FRANCHISE FEE (sewer franchise)
        // OCR variants: "S5W - FRANCHISE FRE", "SW ~ FRANCHISE FEE"
        if (/^[Ss][W5w][\s\xa0\xE2—–~=|\-]{1,6}FRANCHISE/i.test(ln)) {
          const raw = ln.replace(/^[Ss][W5w][\s\xa0\xE2—–~=|\-]{1,6}FRANCHISE\s+FEE?\s*/i, '').trim();
          // Drop trailing anchor so OCR noise chars after the amount still match.
          const m = raw.match(/([\d,]+\.\d{2})/);
          if (m && swFranchiseFee === null) swFranchiseFee = parseFloat(m[1].replace(/,/g, ''));
          continue;
        }

        // ── Water commodity lines ──
        // WA - WATER (metered — NOT water debt, meter debt, or franchise)
        // Sum all WA - WATER rows so multi-meter accounts (e.g. main + sub-meter)
        // are totalled correctly.  Debt and franchise lines are excluded by the
        // DEBT|METER|FRANCHISE guard and handled in their own branches below.
        // OCR variants: "WA \xa0 WATER", "WA ~ WATER", "WA \xa0- WATER", "WwA \xa0 WATER"
        // Code "WA" may OCR as "WwA" (doubled w) — match [Ww]{1,2}[Aa].
        if (/^[Ww]{1,2}[Aa][\s\xa0\xE2—–~=|\-]{1,6}WATER/i.test(ln) && !/DEBT|METER|FRANCHISE/i.test(ln)) {
          const parsed = _parseMeteredLine(
            ln.replace(/^[Ww]{1,2}[Aa][\s\xa0\xE2—–~=|\-]{1,6}WATER\s*/i, '').replace(/\s*\|\s*$/, ''),
          );
          if (parsed.charge != null) {
            // Capture reads from the first row; subsequent rows only add to totals.
            if (waCharge === null) {
              waPrevRead = parsed.prevRead;
              waCurrRead = parsed.currRead;
            }
            waUsage = (waUsage || 0) + (parsed.usage || 0);
            waCharge = (waCharge || 0) + _addLn('WaterCharge', parsed.charge);
            _waMeterLines++;
          } else _noteMissing('Water', parsed);
          continue;
        }

        // WA - DEBT PMT or WA - METER DEBT PMT (water debt payment fee)
        // OCR variants: "WA \xa0 DEBT PMT", "WA =~ DEBT PMT"
        if (/^[Ww]{1,2}[Aa][\s\xa0\xE2—–~=|\-]{1,6}(?:METER\s+)?DEBT\s+PMT/i.test(ln)) {
          const raw = ln
            .replace(/^[Ww]{1,2}[Aa][\s\xa0\xE2—–~=|\-]{1,6}(?:METER\s+)?DEBT\s+PMT\s*/i, '')
            .replace(/\s*[|i]\s*$/, '')
            .trim();
          // Drop trailing anchor so OCR noise chars (H, ;, etc.) after the amount still match.
          const m = raw.match(/([\d,]+\.\d{2})/);
          _waDebtLabels++;
          if (m) {
            waDebtPmt = _evgRound((waDebtPmt || 0) + _addLn('WaterDebtPayment', parseFloat(m[1].replace(/,/g, ''))), 2);
            _waDebtLines++;
          }
          continue;
        }

        // WA - WATER DEBT PMT (older format label variant)
        if (/^[Ww]{1,2}[Aa][\s\xa0\xE2—–~=|\-]{1,6}WATER\s+DEBT\s+PMT/i.test(ln)) {
          const raw = ln.replace(/^[Ww]{1,2}[Aa][\s\xa0\xE2—–~=|\-]{1,6}WATER\s+DEBT\s+PMT\s*/i, '').trim();
          // Drop trailing anchor so OCR noise chars after the amount still match.
          const m = raw.match(/([\d,]+\.\d{2})/);
          _waDebtLabels++;
          if (m) {
            waDebtPmt = _evgRound((waDebtPmt || 0) + _addLn('WaterDebtPayment', parseFloat(m[1].replace(/,/g, ''))), 2);
            _waDebtLines++;
          }
          continue;
        }

        // WA/HA - FRANCHISE FEE (water franchise — old format uses HA)
        // OCR variants: "WA -\xa0 FRANCHISE FEE", "WA \xa0 FRANCHISE FEE"
        if (/^(?:[Ww]{1,2}[Aa]|HA)[\s\xa0\xE2—–~=|\-]{1,6}FRANCHISE/i.test(ln)) {
          const raw = ln
            .replace(/^(?:[Ww]{1,2}[Aa]|HA)[\s\xa0\xE2—–~=|\-]{1,6}FRANCHISE\s+FEE?\s*/i, '')
            .replace(/\s*\|\s*$/, '')
            .trim();
          // Drop trailing anchor so OCR noise chars (;, H, etc.) after the amount still match.
          const m = raw.match(/([\d,]+\.\d{2})/);
          if (m && waFranchiseFee === null) waFranchiseFee = parseFloat(m[1].replace(/,/g, ''));
          continue;
        }
      }

      // ── Prefix-stripped fallback ──
      // On some scanned pages Tesseract OCR drops the two-letter commodity
      // code (EL, SW, WA) from every charge line, producing lines like:
      //   "— ELECTRIC  415360  417400  2040"
      //   "~ FUEL ADJUSTMENT"
      //   "— FRANCHISE FEE"
      //   "— SEWER  1999992  2001712  1721"
      //   "— WATER  19992992  2001712  1721"
      //   "— METER DEBT PMT"
      // These fail ALL patterns in the main loop above because every pattern
      // requires the prefix. This fallback runs ONLY when the main loop found
      // nothing and maps charge lines by keyword order instead of prefix code.
      if (elMeters.length === 0 && swCharge === null && waCharge === null) {
        // Gather lines that look like prefix-stripped charge lines:
        // Start with "—", "–", "~" (OCR of "—") followed by a known keyword.
        const _pfxStrippedLines = lines
          .map((l) => l.trim())
          .filter((l) =>
            /^[-–~—]\s*(ELECTRIC|SEWER|WATER|FRANCHISE\s+FEE|FUEL\s+ADJ(?:USTMENT)?|(?:METER\s+)?DEBT\s+PMT)/i.test(l),
          );

        if (_pfxStrippedLines.length > 0) {
          for (const sl of _pfxStrippedLines) {
            // Strip the leading dash/tilde separator
            const rest = sl.replace(/^[-–~—]\s*/, '').trim();

            if (/^ELECTRIC/i.test(rest) && !/FRANCHISE/i.test(rest)) {
              const body = rest.replace(/^ELECTRIC\s*/i, '');
              const m = _parseMeteredLine(body);
              if (m.charge != null) elMeters.push(m);
              else _noteMissing('Electric', m);
            } else if (/^FUEL\s+ADJ/i.test(rest) && fuelAdjCharge === null) {
              const body = rest
                .replace(/^FUEL\s+ADJ(?:USTMENT)?\s*/i, '')
                .trim()
                .replace(/[–—−]/g, '-'); // normalize unicode dashes to ASCII minus
              const mv = body.match(/(-?[\d,]+\.\d{2}-?)/);
              if (mv) {
                let v = mv[1];
                const trailingMinus = v.endsWith('-');
                if (trailingMinus) v = v.slice(0, -1);
                fuelAdjCharge = parseFloat(v.replace(/,/g, ''));
                if (trailingMinus && fuelAdjCharge > 0) fuelAdjCharge = -fuelAdjCharge;
              }
            } else if (/^FRANCHISE\s+FEE/i.test(rest)) {
              // Attribute to the most recently seen metered commodity so far in this
              // pass. We scan lines in order, so accumulate under the last seen type.
              const body = rest.replace(/^FRANCHISE\s+FEE\s*/i, '').trim();
              const mv = body.match(/([\d,]+\.\d{2})/);
              if (mv) {
                const fv = parseFloat(mv[1].replace(/,/g, ''));
                // Determine which commodity the franchise fee belongs to by looking
                // at what was detected immediately before it in _pfxStrippedLines.
                const slIdx = _pfxStrippedLines.indexOf(sl);
                let lastCommodity = null;
                for (let pi = slIdx - 1; pi >= 0; pi--) {
                  const prev = _pfxStrippedLines[pi].replace(/^[-–~]\s*/, '');
                  if (/^ELECTRIC/i.test(prev)) {
                    lastCommodity = 'EL';
                    break;
                  }
                  if (/^SEWER/i.test(prev)) {
                    lastCommodity = 'SW';
                    break;
                  }
                  if (/^WATER/i.test(prev)) {
                    lastCommodity = 'WA';
                    break;
                  }
                }
                if (lastCommodity === 'EL') elFranchiseFee = (elFranchiseFee || 0) + _addLn('FranchiseFee', fv);
                else if (lastCommodity === 'SW' && swFranchiseFee === null) swFranchiseFee = fv;
                else if (lastCommodity === 'WA' && waFranchiseFee === null) waFranchiseFee = fv;
                // If we can't determine commodity, default to most recently seen type
                else if (elMeters.length > 0) elFranchiseFee = (elFranchiseFee || 0) + _addLn('FranchiseFee', fv);
              }
            } else if (/^(?:METER\s+)?DEBT\s+PMT/i.test(rest)) {
              const body = rest.replace(/^(?:METER\s+)?DEBT\s+PMT\s*/i, '').trim();
              const mv = body.match(/([\d,]+\.\d{2})/);
              if (mv) waDebtPmt = _evgRound((waDebtPmt || 0) + _addLn('WaterDebtPayment', parseFloat(mv[1].replace(/,/g, ''))), 2);
            } else if (/^SEWER/i.test(rest) && !/FRANCHISE/i.test(rest)) {
              const body = rest.replace(/^SEWER\s*/i, '');
              const m = _parseMeteredLine(body);
              if (m.charge != null) {
                if (swCharge === null) {
                  swPrevRead = m.prevRead;
                  swCurrRead = m.currRead;
                }
                swUsage = (swUsage || 0) + (m.usage || 0);
                swCharge = (swCharge || 0) + _addLn('SewerCharge', m.charge);
              } else _noteMissing('Sewer', m);
            } else if (/^WATER/i.test(rest) && !/DEBT|METER|FRANCHISE/i.test(rest)) {
              const body = rest.replace(/^WATER\s*/i, '');
              const m = _parseMeteredLine(body);
              if (m.charge != null) {
                if (waCharge === null) {
                  waPrevRead = m.prevRead;
                  waCurrRead = m.currRead;
                }
                waUsage = (waUsage || 0) + (m.usage || 0);
                waCharge = (waCharge || 0) + _addLn('WaterCharge', m.charge);
              } else _noteMissing('Water', m);
            }
          }
        }
      }

      // ── Split-column fallback ──
      // Real scanned OCR often renders the bill as two separate columns:
      //   Left column:  charge labels on their own lines (no numbers)
      //   Right column: data rows on their own lines (no labels)
      //
      // In this layout, "TO CITY HALL" or "TO.CITY HALL" introduces the
      // right-column data block.  Each metered commodity (EL, SW, WA) gets
      // exactly one data row in the same order they appear in the label list.
      // Non-metered lines (FRANCHISE FEE, FUEL ADJ, DEBT PMT) do NOT get
      // data rows in this block — they may appear as standalone single-value
      // lines immediately after their metered peers.
      //
      // Data row format (last token is always the charge):
      //   "2280 349.59"       → usage=2280, charge=349.59
      //   "15036 201.09"      → usage=15036, charge=201.09
      //   "prev curr charge"  → prevRead, currRead, charge
      //
      // This fallback only runs when the first-pass label+data-on-same-line
      // loop found zero metered charges.
      if (elMeters.length === 0 && swCharge === null && waCharge === null) {
        // Detect which metered labels appear in the page, in order
        const _meteredLabels = []; // 'EL' | 'SW' | 'WA'
        for (const rawLine of lines) {
          const t = rawLine.trim();
          if (!t) continue;
          if (/^EL[\s\xa0\xE2—–~=|\-]{1,6}H?ELECTRIC/i.test(t) && !/FRANCHISE/i.test(t)) {
            _meteredLabels.push('EL');
          } else if (/^[Ss][W5w][\s\xa0\xE2—–~=|\-]{1,6}SEWER/i.test(t) && !/FRANCHISE/i.test(t)) {
            _meteredLabels.push('SW');
          } else if (/^[Ww]{1,2}[Aa][\s\xa0\xE2—–~=|\-]{1,6}WATER/i.test(t) && !/DEBT|METER|FRANCHISE/i.test(t)) {
            _meteredLabels.push('WA');
          }
          // Also catch garbled "FA ~ FUR, ADJUSTMENT" (OCR of "FA - FUEL ADJUSTMENT")
          // These do not add a metered label but set a flag for later extraction
          if (
            (/^FA[\s\xa0\xE2—–~=|\-]{1,6}FUR/i.test(t) ||
              /^FA[\s\xa0\xE2—–~=|\-]{1,6}FUEL\s+ADJ/i.test(t) ||
              /^EL[\s\xa0\xE2—–~=|\-]{1,6}FUR/i.test(t) ||
              /^EL[\s\xa0\xE2—–~=|\-]{1,6}FUEL\s+ADJ/i.test(t)) &&
            fuelAdjCharge === null
          ) {
            // Will be extracted from standalone line after metered block
          }
        }

        // Find the right-column data block.  It starts after "TO CITY HALL"
        // (or "TO-CITY HALL") and ends at "COPY ONLY", "PAID" (standalone),
        // or "FOR AFTER HOURS".  Do NOT use "ACCOUNT IS" as a terminator —
        // "ACCOUNT IS BANK PAY" can appear inside the data block on some pages.
        // Use a simple string search to avoid lazy-quantifier early-stop issues.
        let _dataBlock = null;
        const _toChIdx = page.search(/TO[.\-]?\s*CITY[\s\-]+HALL/i);
        if (_toChIdx >= 0) {
          const _afterToCh = page.substring(_toChIdx);
          const _endMatch = _afterToCh.search(/\n\s*(?:PAID\b|COPY\s+ONLY|FOR\s+AFTER)/i);
          _dataBlock = _endMatch >= 0 ? _afterToCh.substring(0, _endMatch) : _afterToCh.substring(0, 400);
        }

        if (_meteredLabels.length > 0 && _dataBlock) {
          // Split data lines into two lists:
          //   _meteredDataLines  — have at least one integer token (meter reads/usage)
          //   _singleChargeLines — only a decimal, no integers (franchise fee, fuel adj, debt)
          // This separation prevents standalone fee lines from being mis-mapped to
          // metered labels when they appear interleaved (e.g. EL-charge, EL-fee, SW-charge).
          const _allDataLines = _dataBlock
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(
              (l) =>
                /[\d,]+\.\d{2}/.test(l) &&
                !/account|address|service|city|due date|bank pay|assistance|payments|www\.|echecks/i.test(l),
            );
          const _meteredDataLines = _allDataLines.filter((l) => {
            const toks = _tokens(l);
            return toks.slice(0, -1).some((n) => Number.isInteger(n) && n >= 0);
          });
          const _singleChargeLines = _allDataLines.filter((l) => /^[\d,]+\.\d{2}$/.test(l));

          // Map metered data lines (those with integer meter reads) to metered labels
          for (let idx = 0; idx < _meteredLabels.length && idx < _meteredDataLines.length; idx++) {
            const label = _meteredLabels[idx];
            const dline = _meteredDataLines[idx];
            // Same parser as the main loop (one rule for "which token is the charge").
            const m = _parseMeteredLine(dline, { singleIsUsage: true });
            const prevR = m.prevRead,
              currR = m.currRead,
              usageV = m.usage,
              charge = m.charge;
            if (charge == null) {
              _noteMissing(label === 'EL' ? 'Electric' : label === 'SW' ? 'Sewer' : 'Water', m);
              continue;
            }

            if (label === 'EL') {
              elMeters.push({ prevRead: prevR, currRead: currR, usage: usageV, charge });
            } else if (label === 'SW') {
              swPrevRead = prevR;
              swCurrRead = currR;
              swUsage = usageV;
              swCharge = charge;
            } else if (label === 'WA') {
              waPrevRead = prevR;
              waCurrRead = currR;
              waUsage = usageV;
              waCharge = charge;
            }
          }

          // Map standalone single-charge lines to non-metered labels in order.
          // Non-metered labels: EL franchise, fuel adj, SW franchise, WA debt, WA franchise.
          const _nonMeteredLabels = [];
          for (const rawLine of lines) {
            const t = rawLine.trim();
            if (!t) continue;
            if (/^(?:EL|GH)[\s\xa0\xE2—–~=|\-]{1,6}FRANCHISE/i.test(t) || /^SE\s+(?:PEE|FEE)$/i.test(t)) {
              _nonMeteredLabels.push('EL_FRAN');
            } else if (/^(?:FA|EL)[\s\xa0\xE2—–~=|\-]{1,6}(?:FUEL\s+ADJ|FUR)/i.test(t)) {
              _nonMeteredLabels.push('FA');
            } else if (/^[Ss][W5w][\s\xa0\xE2—–~=|\-]{1,6}FRANCHISE/i.test(t)) {
              _nonMeteredLabels.push('SW_FRAN');
            } else if (
              /^[Ww]{1,2}[Aa][\s\xa0\xE2—–~=|\-]{1,6}(?:METER\s+)?DEBT\s+PMT/i.test(t) ||
              /^[Ww]{1,2}[Aa][\s\xa0\xE2—–~=|\-]{1,6}WATER\s+DEBT\s+PMT/i.test(t)
            ) {
              _nonMeteredLabels.push('WA_DEBT');
            } else if (/^(?:[Ww]{1,2}[Aa]|HA)[\s\xa0\xE2—–~=|\-]{1,6}FRANCHISE/i.test(t)) {
              _nonMeteredLabels.push('WA_FRAN');
            }
          }
          if (_nonMeteredLabels.length === _singleChargeLines.length) {
            for (let idx = 0; idx < _nonMeteredLabels.length; idx++) {
              const label = _nonMeteredLabels[idx];
              const v = parseFloat(_singleChargeLines[idx].replace(/,/g, ''));
              if (isNaN(v)) continue;
              if (label === 'EL_FRAN') elFranchiseFee = (elFranchiseFee || 0) + _addLn('FranchiseFee', v);
              else if (label === 'FA' && fuelAdjCharge === null) fuelAdjCharge = v;
              else if (label === 'SW_FRAN' && swFranchiseFee === null) swFranchiseFee = v;
              else if (label === 'WA_DEBT') waDebtPmt = _evgRound((waDebtPmt || 0) + _addLn('WaterDebtPayment', v), 2);
              else if (label === 'WA_FRAN' && waFranchiseFee === null) waFranchiseFee = v;
            }
          }
        }
      }

      // ── Sewer-only prefix-stripped fallback ──
      // FIX(2026-06-11): Pages like Collins Sport (p.8) have "WA — WATER" (matched
      // above) but the sewer line appears as "—~ SEWER" with no SW prefix.  The
      // main prefix-stripped fallback at line ~7390 is gated on ALL THREE being null,
      // so it never runs when waCharge was already found.  This extra scan runs
      // unconditionally when swCharge is still null, catching the prefix-stripped
      // sewer line even when water was already captured.
      if (swCharge === null) {
        for (const _sl of lines) {
          const _ln = _sl.trim();
          if (!_ln) continue;
          if (/^[-–~—]\s*SEWER\b/i.test(_ln) && !/FRANCHISE/i.test(_ln)) {
            const _body = _ln.replace(/^[-–~—]\s*SEWER\s*/i, '');
            const _m = _parseMeteredLine(_body);
            if (_m.charge != null) {
              swPrevRead = _m.prevRead;
              swCurrRead = _m.currRead;
              swUsage = _m.usage;
              swCharge = _m.charge;
            } else _noteMissing('Sewer', _m);
            break;
          }
        }
      }

      // ── Sum electric meters ──
      const totalKwh = elMeters.reduce((sum, m) => sum + (m.usage || 0), 0);
      const totalElCharge = elMeters.reduce((sum, m) => sum + (m.charge || 0), 0);
      // Use first meter's reads for StartRead/EndRead (primary meter).
      const elPrevRead = elMeters[0]?.prevRead || null;
      const elCurrRead = elMeters[0]?.currRead || null;

      // ── Guard: no charge data at all means we couldn't parse the page ──
      if (elMeters.length === 0 && swCharge === null && waCharge === null && _missingCharge.length === 0) return null;

      // ── Build shared account fields ──
      // If P5 normalized a garbled OCR account number, stamp the flag so the
      // UI can warn the user that the account number was guessed and may need
      // verification. _p5RawAcct holds the original garbled string from OCR.
      // FIX(2026-06-11): When AccountNumber is null (OCR too garbled for P5 to
      // resolve), _accountFromAddress=true means this page is keyed by ServiceAddress
      // instead of an account number. Never inherit another page's account number.
      const _acctOCRNormalized = _p5RawAcct != null;
      const shared = {
        UtilityCompany: 'City of Baldwin City',
        CustomerName,
        AccountNumber,
        ServiceAddress,
        BillDate,
        BillingPeriodStart,
        BillingPeriodEnd,
        NumberOfDays: null,
        RateSchedule: null,
        MeterNumber: null,
        ...(_acctOCRNormalized ? { _accountOCRNormalized: true, _accountOCRRaw: _p5RawAcct } : {}),
        ...(_accountFromAddress ? { _accountFromAddress: true } : {}),
        ...(_accountHeld ? { _accountHeld } : {}),
        ...(_dateReconstructed.length > 0 ? { _date_reconstructed: _dateReconstructed } : {}),
        // FIX(2026-07-02, item 219e6828): plausibility flag consumed by
        // bill-analysis.js _bldgName to decide whether ServiceAddress is
        // safe to show as a chip label (see _looksLikeAddress above).
        _addressPlausible: _looksLikeAddress(ServiceAddress),
      };

      const bills = [];

      // ── Electric bill ──
      if (elMeters.length > 0 && totalElCharge > 0) {
        const elTotal = totalElCharge + (elFranchiseFee || 0) + (fuelAdjCharge || 0);
        bills.push({
          ...shared,
          Commodity: 'Electric',
          StartRead: elPrevRead,
          EndRead: elCurrRead,
          kWh: billValueOrNull(totalKwh),
          kW: null,
          ElectricCharge: Math.round(totalElCharge * 100) / 100,
          FranchiseFee: elFranchiseFee || null,
          ..._lbg_chargeLinesProp({ FranchiseFee: _chgLines.FranchiseFee || [], ElectricCharge: elMeters.map((m) => m.charge) }),
          FuelAdjustment: fuelAdjCharge || null,
          _electricMeterCount: elMeters.length,
          TotalCurrentCharges: Math.round(elTotal * 100) / 100,
          TotalAmountDue: TotalAmountDue || null,
        });
      }

      // ── FIX(2026-06-02): Usage sanity guard for OCR-inflated meter reads ──
      // Real OCR occasionally inserts a leading '1' before a meter read,
      // turning e.g. 176989 into 1769289 (7 digits vs 6 digits) and producing
      // computed usages of 1,500,000+ gallons.  Guard: if usage > 500,000 gal
      // for a monthly bill, null it out and flag _usageSuspect on the output.
      // A legitimate monthly max for any single account is well under 500,000.
      // Also null usage when prevRead and currRead have a 1-digit-count gap AND
      // removing the leading digit of currRead closely matches prevRead (OCR
      // leading-digit insertion pattern).
      const _checkWaterUsageSuspect = (prevRead, currRead, usage) => {
        if (usage == null) return false;
        if (usage > 500000) return true;
        // Digit-count mismatch check: only for large reads (>= 100,000) where an OCR
        // leading-'1' insertion would always produce an implausibly large reading.
        // Restricting to prevRead >= 100,000 avoids false positives on small meters
        // (e.g. prevRead=100 → currRead=1100 is a legitimate 1,000-gal usage).
        if (prevRead != null && currRead != null && prevRead >= 100000) {
          const prevDigits = String(Math.floor(Math.abs(prevRead))).length;
          const currDigits = String(Math.floor(Math.abs(currRead))).length;
          if (currDigits - prevDigits === 1) {
            const withoutLeading = parseInt(String(Math.floor(currRead)).slice(1));
            if (withoutLeading > 0 && Math.abs(withoutLeading - prevRead) / prevRead < 0.2) return true;
          }
        }
        return false;
      };

      // One Water or Sewer row lost its charge column: page identities fill it only when 2 sources agree
      // (_baldwinAutofixCharge); else the row stays flagged with the reason.
      let _baldwinFill = null;
      let _baldwinWhy = null;
      if (_missingCharge.length === 1 && _missingCharge[0].commodity !== 'Electric') {
        const mc = _missingCharge[0];
        const isWater = mc.commodity === 'Water';
        const othersSum =
          (totalElCharge || 0) + (elFranchiseFee || 0) + (fuelAdjCharge || 0) + (waCharge || 0) + (waDebtPmt || 0) +
          (waFranchiseFee || 0) + (swCharge || 0) + (swFranchiseFee || 0);
        const fix = _baldwinAutofixCharge(mc, { waFranchiseFee, swFranchiseFee, waDebtPmt, totalAmountDue: TotalAmountDue, othersSum });
        if (fix && fix.value != null) {
          _baldwinFill = { commodity: mc.commodity, field: isWater ? 'WaterCharge' : 'SewerCharge', value: fix.value, reason: fix.reason };
          if (isWater) {
            waCharge = fix.value;
            if (waPrevRead == null) waPrevRead = mc.prevRead;
            if (waCurrRead == null) waCurrRead = mc.currRead;
            if (waUsage == null) waUsage = mc.usage;
          } else {
            swCharge = fix.value;
            if (swPrevRead == null) swPrevRead = mc.prevRead;
            if (swCurrRead == null) swCurrRead = mc.currRead;
            if (swUsage == null) swUsage = mc.usage;
          }
          _missingCharge.length = 0;
        } else if (fix) _baldwinWhy = fix.reason;
      }

      // Each water meter prints its own Meter Debt line (every real page with debt lines: 4 of 4). Fewer debt lines
      // read than water lines, or a Meter Debt label whose amount was not read, means a line was lost.
      const _debtIncomplete = (_waDebtLines > 0 && _waDebtLines < _waMeterLines) || _waDebtLabels > _waDebtLines;
      // Franchise fee that breaks the 6% line: fill only when 2 sources agree (_baldwinAutofixFranchise). The Water base
      // includes the debt lines, so Water is checked only when every debt line was read.
      const _ffFills = [];
      for (const [cm, chg, dbt, ff] of [['Water', _waDebtLines >= 1 && !_debtIncomplete ? waCharge : null, waDebtPmt, waFranchiseFee], ['Sewer', swCharge, 0, swFranchiseFee]]) {
        const fx = _baldwinAutofixFranchise(cm, chg, dbt, ff);
        if (fx && fx.value != null && Math.abs(fx.value - ff) > 0.005) {
          if (cm === 'Water') waFranchiseFee = fx.value;
          else swFranchiseFee = fx.value;
          _ffFills.push({ commodity: cm, field: cm + 'FranchiseFee', original: ff, value: fx.value, reason: fx.reason });
        }
      }
      const _waUsageSuspect = _checkWaterUsageSuspect(waPrevRead, waCurrRead, waUsage);
      const _swUsageSuspect = _checkWaterUsageSuspect(swPrevRead, swCurrRead, swUsage);
      if (_waUsageSuspect) waUsage = null;
      if (_swUsageSuspect) swUsage = null;
      // ── FIX(2026-06-19): Bug B — null integer charge when water/sewer usage is suspect ──
      // When OCR inflates a meter read (e.g. inserts a leading digit turning
      // 1999992 into 19992992), the computed usage explodes to millions and
      // _waUsageSuspect fires.  The same mis-parsed line also contributes a
      // "charge" that is an integer — the actual usage value from the bill
      // (e.g. 1721 gallons) with no cents component.  Real dollar charges
      // always have a fractional part; a whole-number integer charge on a
      // usage-suspect line is the same OCR-drop-decimal mis-parse as Bug A.
      if (_waUsageSuspect && waCharge != null && Number.isInteger(waCharge)) waCharge = null;
      if (_swUsageSuspect && swCharge != null && Number.isInteger(swCharge)) swCharge = null;

      // ── FIX(2026-06-02): Shared-meter water/sewer mismatch correction ──
      // Water and sewer share the same physical meter so their usage should
      // match.  When both are present and diverge by ~10x (ratio 8-15), a
      // column mis-parse has occurred.  Prefer the water usage for sewer in
      // that case and record _swUsageFromWater on the bill for traceability.
      // Only applies when water usage survived the sanity check above.
      let _swUsageFromWater = false;
      if (waUsage != null && swUsage != null && swUsage !== 0 && waUsage !== 0) {
        const _ratio = Math.max(waUsage, swUsage) / Math.min(waUsage, swUsage);
        if (_ratio >= 8 && _ratio <= 15) {
          swUsage = waUsage;
          _swUsageFromWater = true;
        }
      }

      // ── Water bill ──
      if (waCharge != null && waCharge !== 0) {
        // A lost Meter Debt line (_debtIncomplete): the debt total and the bill total are held, not guessed. The 6% franchise
        // fee names the figure the lost line would give, but that is one source, so it only informs the reason.
        const _debtLost = _debtIncomplete;
        const waTotal = waCharge + (waDebtPmt || 0) + (waFranchiseFee || 0);
        const _debtLostReason = _debtLost
          ? 'Water: ' + _waMeterLines + ' water meter line(s), ' + _waDebtLabels + ' Meter Debt line(s) printed, ' + _waDebtLines + ' Meter Debt amount(s) read' +
            (waFranchiseFee ? ' (the franchise fee ' + waFranchiseFee.toFixed(2) + ' is 6% of ' + _evgRound(waFranchiseFee / 0.06, 2).toFixed(2) + ' in lines)' : '') +
            '; second source missing, debt total held'
          : null;
        bills.push({
          ...shared,
          Commodity: 'Water',
          StartRead: waPrevRead,
          EndRead: waCurrRead,
          WaterUsage: billValueOrNull(waUsage), // 92e2f54d: a real 0 stays 0
          ...(_waUsageSuspect ? { _usageSuspect: true } : {}),
          WaterCharge: waCharge,
          ..._lbg_chargeLinesProp({ WaterCharge: _chgLines.WaterCharge || [], ...(_debtLost ? {} : { WaterDebtPayment: _chgLines.WaterDebtPayment || [] }) }),
          WaterDebtPayment: _debtLost ? null : waDebtPmt || null,
          WaterFranchiseFee: waFranchiseFee || null,
          TotalCurrentCharges: _debtLost ? null : Math.round(waTotal * 100) / 100,
          TotalAmountDue: TotalAmountDue || null,
          ...(_debtLost ? { _manualReview: true, _manualReviewLabel: _debtLostReason, _gateTripped: true, _gateReasons: [_debtLostReason] } : {}),
        });
      }

      // ── Sewer bill ──
      if (swCharge != null && swCharge !== 0) {
        // If sewer usage didn't parse but water did, share the water reads
        // (they share the same physical meter).
        if (billValueOrNull(swUsage) === null && billValueOrNull(waUsage) !== null) swUsage = waUsage;
        const swTotal = swCharge + (swFranchiseFee || 0);
        bills.push({
          ...shared,
          Commodity: 'Sewer',
          StartRead: swPrevRead || waPrevRead,
          EndRead: swCurrRead || waCurrRead,
          SewerUsage: billValueOrNull(swUsage), // 92e2f54d: a real 0 stays 0
          ...(_swUsageSuspect ? { _usageSuspect: true } : {}),
          ...(_swUsageFromWater ? { _sewerUsageFromWater: true } : {}),
          SewerCharge: swCharge,
          ..._lbg_chargeLinesProp({ SewerCharge: _chgLines.SewerCharge || [] }),
          SewerFranchiseFee: swFranchiseFee || null,
          TotalCurrentCharges: Math.round(swTotal * 100) / 100,
          TotalAmountDue: TotalAmountDue || null,
        });
      }

      // FIX(2026-10-08): a metered row whose charge could not be read is never dropped
      // silently. If the commodity has a bill, flag it; otherwise emit a flagged row with
      // the reads/usage and a null charge so the user sees it and confirms it from the PDF.
      if (_baldwinFill) {
        const _fb = bills.find((b) => b.Commodity === _baldwinFill.commodity);
        if (_fb) _fb['_auto_corrected_' + _baldwinFill.field] = { original: null, corrected: _baldwinFill.value.toFixed(2), reason: _baldwinFill.reason };
      }
      for (const f of _ffFills) {
        const _fb = bills.find((b) => b.Commodity === f.commodity);
        if (_fb) _fb['_auto_corrected_' + f.field] = { original: f.original.toFixed(2), corrected: f.value.toFixed(2), reason: f.reason };
      }
      for (const mc of _missingCharge) {
        const _label = mc.commodity + ' charge not readable on this page - verify against the bill' + (_baldwinWhy ? ' (' + _baldwinWhy + ')' : '');
        const _have = bills.find((b) => b.Commodity === mc.commodity);
        if (_have) {
          _have._manualReview = true;
          _have._manualReviewLabel = _label;
          continue;
        }
        const _usageKey = { Electric: 'kWh', Sewer: 'SewerUsage', Water: 'WaterUsage' }[mc.commodity];
        const _chargeKey = { Electric: 'ElectricCharge', Sewer: 'SewerCharge', Water: 'WaterCharge' }[mc.commodity];
        bills.push({
          ...shared,
          Commodity: mc.commodity,
          StartRead: mc.prevRead,
          EndRead: mc.currRead,
          [_usageKey]: mc.usage || null,
          [_chargeKey]: null,
          TotalCurrentCharges: null,
          TotalAmountDue: TotalAmountDue || null,
          _chargeMissing: true,
          _manualReview: true,
          _manualReviewLabel: _label,
        });
      }

      // Fallback: we detected an account but couldn't match any charges —
      // emit a minimal stub so the user can see the page was read.
      if (bills.length === 0 && TotalAmountDue) {
        bills.push({
          ...shared,
          Commodity: 'Other',
          TotalCurrentCharges: TotalAmountDue,
          TotalAmountDue,
        });
      }

      return bills.length ? bills : null;
    },
  },
  {
    name: 'Propane / Fuel Oil Delivery',
    // Tuned for MFA Oil delivery invoices while keeping the legacy rule
    // name so EXPECTED_FIELDS / validation still match. Multi-invoice
    // PDFs split on page markers or "SALE ... DATE" invoice headers.
    // Subtotal + tax = net due math validates to the cent.
    detect: (t) =>
      /\bpropane\b|\blp\s*gas\b|\bfuel\s*oil\b|\bmfa\s*oil\b/i.test(t) && /net\s*(?:due|delivery)|invoice/i.test(t),
    extractAll: function (t) {
      const hasPages = /%%PAGE_\d+%%/.test(t);
      const pages = hasPages ? _lbg_splitPages(t) : t.split(/(?=SALE\s+\d+\s+DATE)/i);
      const _unmatchedPages = [];
      const results = [];
      pages.forEach((p, i) => {
        const r = this.extract(p);
        if (r !== null) {
          results.push(r);
        } else if (p.trim().length > 50) {
          const pageNums = [...p.matchAll(/%%PAGE_(\d+)%%/g)].map((m) => parseInt(m[1]));
          _unmatchedPages.push({
            pageNums: pageNums.length ? pageNums : [i + 1],
            preview: p.trim().slice(0, 200),
          });
        }
      });
      if (_unmatchedPages.length) results._unmatchedPages = _unmatchedPages;
      return results;
    },
    extract: function (page) {
      // Be lenient — this rule also catches non-MFA propane bills routed
      // here by the detector. Don't gate on MFA-specific strings; let
      // missing fields fall through as null.
      if (!/propane|fuel\s*oil|lp\s*gas/i.test(page) && !/NET\s*DELIVERY/i.test(page)) return null;

      const InvoiceNumber = page.match(/Invoice\s*#?\s*:?\s*(\d{6,10})/i)?.[1] || null;
      // Bounded non-alnum gap (not an enumerated separator class) tolerates
      // OCR gunk between "Customer" and the digits — f1dc5e65.
      const AccountNumber = page.match(/Customer[^0-9A-Za-z\n]{0,6}(\d{4,10})/i)?.[1] || null;
      const BillDate =
        page.match(/Date:?\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/i)?.[1] ||
        page.match(/DATE\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/i)?.[1] ||
        null;
      const SaleNumber = page.match(/SALE\s+(\d+)/i)?.[1] || null;

      // "Delivery Address:" label line may carry trailing OCR junk
      // ("ORIGINAL", "DUPLICATE", a stray "|") and/or a blank line before
      // the actual address. Skip past the rest of the label line, then
      // skip any blank lines (\s* eats newlines too), then take the next
      // whole line as the address.
      let ServiceAddress = page.match(/Delivery\s*Address:?[^\n]*\n\s*([^\n]+)/i)?.[1]?.trim() || null;
      if (ServiceAddress) {
        ServiceAddress = ServiceAddress.replace(/\s+(?:Driver:|Sale\s*#).*$/i, '').trim();
        // Guard: if the address line is missing, this regex would otherwise
        // grab the next line ("Driver: ..."). Require it to look like an
        // address — leading street number, or a ", ST" state code.
        if (!/^\d+\s+\S|,\s*[A-Z]{2}\b/i.test(ServiceAddress)) ServiceAddress = null;
      }

      const CustomerName =
        page
          .match(/(USD\s*\d+[^\n]{0,40}?)(?:\s*Date:|\s*Time|\n)/i)?.[1]
          ?.trim()
          ?.replace(/\s+/g, ' ') || null;

      const UtilityCompany =
        page.match(/^(MFA\s*OIL[^\n]*)/im)?.[1]?.trim() ||
        page.match(/^([A-Z][A-Za-z\s&]+(?:Oil|Propane|Fuel|Energy|Gas)[^\n]{0,30})/m)?.[1]?.trim() ||
        'Propane/Fuel Delivery';

      const GallonsDelivered =
        parseFloat(
          page.match(/NET\s*DELIVERY\s+([\d,]+\.?\d*)\s*GALLONS/i)?.[1]?.replace(/,/g, '') ||
            page.match(/([\d,]+\.\d)\s*G\s*PROPANE/i)?.[1]?.replace(/,/g, '') ||
            '0',
        ) || null;

      // The detail line is "<gal> G PROPANE COMMERCIAL $<unit> $<sub>"
      const detailLine = page.match(
        /([\d,]+\.\d)\s*G\s*PROPANE\s*(?:COMMERCIAL|RESIDENTIAL)?\s*\$?([\d,]+\.\d{2,4})\s*\$?([\d,]+\.\d{2})/i,
      );
      const UnitPrice =
        detailLine?.[2]?.replace(/,/g, '') ||
        page.match(/\$([\d]+\.[\d]{4})/)?.[1] ||
        page.match(/Unit\s*Price[:\s]*\$?([\d.]+)/i)?.[1] ||
        null;
      const Subtotal =
        detailLine?.[3]?.replace(/,/g, '') ||
        page.match(/Invoice\s*Sub\s*\$?([\d,]+\.\d{2})/i)?.[1]?.replace(/,/g, '') ||
        null;

      const TotalAmountDue = page.match(/Net\s*Due\s*\$?\s*([\d,]+\.\d{2})/i)?.[1]?.replace(/,/g, '') || null;

      // Tax: the explicit "Tax $X.XX" line on MFA invoices often OCRs
      // with a misread digit (we saw "$202.77" where the true value was
      // "$302.77"). Prefer (NetDue − Subtotal) when it disagrees with
      // the direct read.
      let Tax =
        page.match(/^\s*Tax\s*\$?\s*([\d,]+\.\d{2})/im)?.[1]?.replace(/,/g, '') ||
        page.match(/Tax\s+\$?\s*([\d,]+\.\d{2})(?!\w)/i)?.[1]?.replace(/,/g, '') ||
        '0.00';
      const _sub = parseFloat(Subtotal || 0);
      const _net = parseFloat(TotalAmountDue || 0);
      if (_sub && _net && Math.abs(parseFloat(Tax) + _sub - _net) > 0.02) {
        Tax = (_net - _sub).toFixed(2);
      }

      // Update 81: propane deliveries are single-date events, not
      // billing periods. Emit DeliveryDate instead of BillingPeriodStart/End.
      // Normalize to 4-digit year so "04/29/25" and "01/16/2025" match.
      const _normDate = (d) => {
        if (!d) return null;
        const mm = d.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
        if (!mm) return d;
        let y = mm[3];
        if (y.length === 2) y = (parseInt(y) > 50 ? '19' : '20') + y;
        return mm[1].padStart(2, '0') + '/' + mm[2].padStart(2, '0') + '/' + y;
      };
      const DeliveryDate = _normDate(BillDate);
      return {
        Commodity: 'Propane',
        UtilityCompany,
        CustomerName,
        AccountNumber,
        InvoiceNumber,
        SaleNumber,
        ServiceAddress,
        DeliveryDate,
        NumberOfDays: '1',
        RateSchedule: null,
        MeterNumber: null,
        FuelType: page.match(/(PROPANE|FUEL\s*OIL|HEATING\s*OIL|DIESEL|KEROSENE)/i)?.[1] || 'Propane',
        GallonsDelivered,
        UnitPrice,
        Subtotal,
        Tax,
        TotalCurrentCharges: TotalAmountDue,
        TotalAmountDue,
      };
    },
  },
  {
    name: 'Generic Utility',
    detect: () => true,
    extract: (t) => _genericCostAndCommodity(t, {
      UtilityCompany: t.match(/^([A-Z][A-Za-z &]+(?:Electric|Gas|Energy|Utilities?|Power)(?: (?:Cooperative|Company|Association|Corporation))?)/m)?.[1]?.trim() || null,
      AccountNumber: t.match(/account\s*(?:number|#|no\.?)[\s:]*([0-9\-]{6,20})/i)?.[1] || null,
      ServiceAddress: t.match(/(?:service|billing)\s*address[\s:\n]+([^\n]{10,60})/i)?.[1]?.trim() || null,
      BillingPeriodStart:
        t.match(/(?:from|period\s*(?:start|from)|billing\s*from)[\s:]*(\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4})/i)?.[1] || null,
      BillingPeriodEnd:
        t.match(/(?:to|through|period\s*(?:end|to))[\s:]*(\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4})/i)?.[1] || null,
      NumberOfDays: t.match(/(\d+)\s*days/i)?.[1] || null,
      kWhConsumed: t.match(/([0-9,]{3,})\s*kwh/i)?.[1]?.replace(/,/g, '') || null,
      PeakDemandKW: t.match(/([0-9.]+)\s*kw\b/i)?.[1] || null,
      NaturalGasTherms: t.match(/([0-9,]+\.?\d*)\s*therms?/i)?.[1]?.replace(/,/g, '') || null,
      TotalAmountDue: t.match(/\$\s*([0-9,]+\.[0-9]{2})\b(?!.*\$\s*[0-9,]+\.[0-9]{2})/s)?.[1] || null,
      RateSchedule: t.match(/rate\s*(?:schedule|code)?[\s:]*([A-Z][A-Z0-9\-]{1,10})/i)?.[1] || null,
      MeterNumber: t.match(/meter\s*(?:number|#|no)?[\s:]*([A-Z0-9\-]{4,20})/i)?.[1] || null,
    }),
  },
];
/**
 * The commodity and the cost of a bill with a layout that no rule knows. Commodity: the one usage that the bill prints (kWh or therms). Cost: the
 * printed current charges, else the amount due when the page names no balance from before. When one of them is not certain, the bill is held for
 * review with the reason: it is never saved with an empty commodity or a cost of $0.00. A page with no usage (a cover page, an unreadable page)
 * stays as it was read: the callers handle it.
 */
function _genericCostAndCommodity(text, bill) {
  if (!bill.kWhConsumed && !bill.NaturalGasTherms) return bill;
  const missing = [];
  if (bill.kWhConsumed && bill.NaturalGasTherms) missing.push('the commodity (the page prints kWh and therms)');
  else bill.Commodity = bill.kWhConsumed ? 'Electric' : 'Gas';
  const currentCharges = text.match(/\bcurrent\s+charges\b[^\d$\n]{0,40}\$?\s*([0-9,]+\.[0-9]{2})\b/i)?.[1] || null;
  const carriedBalance = /previous\s+balance|balance\s+forward|past\s+due/i.test(text);
  bill.TotalCurrentCharges = currentCharges || (carriedBalance ? null : bill.TotalAmountDue);
  if (!bill.TotalCurrentCharges) missing.push('the current charges');
  if (missing.length) {
    bill._manualReview = true;
    bill._manualReviewLabel = 'Unknown bill layout: ' + missing.join(' and ') + ' could not be read. Type the value from the bill.';
  }
  return bill;
}
// ── One file-level rule pick and one page-level provider split (backlog 7c0cde2a) ──
// The rule that owns a whole file: a rule marked `fileFirst` (the city rule; its bills often sit in a PDF
// next to Utility E bills), then the first rule whose detect() accepts the text.
// The version of the PDF reader's rules. The stored-bill repair pass (app/auto-repair.js) reads each bill's PDF page once per
// version and marks the bill (_pdfRepair.v). Add 1 whenever a rule in UTILITY_RULES (or the post-extraction checks) changes
// what it reads, so every bill is read again with the new rules.
const EXTRACTOR_RULES_VERSION = 5;
function _pickFileRule(text) {
  return (
    UTILITY_RULES.find((r) => r.fileFirst && r.detect(text)) ||
    UTILITY_RULES.find((r) => r.detect(text))
  );
}
// The rule that claims one page as its own, or null. Same order as _pickFileRule. A rule may carry a
// narrower detectPage() when its detect() is too wide for a single page. Generic never claims a page.
function _pageRule(page) {
  const claims = (r) => r.name !== 'Generic Utility' && (r.detectPage || r.detect)(page);
  return (
    UTILITY_RULES.find((r) => r.fileFirst && claims(r)) || UTILITY_RULES.find(claims) || null
  );
}
// Read every bill in a file. `rule` is the file rule from _pickFileRule. A page that `rule` does not
// detect but another rule claims is read by that other rule, so a mixed-provider PDF gives each page
// to its own provider. A page nobody claims (a continuation page) stays with `rule`. A file with no
// such page is read exactly as before: rule.extractAll(text). The returned array carries the
// array-attached extras of `rule` (_unmatchedPages, _wreSiteBlockCount) and `_mixedProvider` when
// the split happened.
function _extractFileBills(text, rule) {
  const bills = _extractFileBillsRaw(text, rule);
  for (const b of bills) if (b && _addrIsLabel(b.ServiceAddress)) b.ServiceAddress = null;
  // A gas start read that lost its leading digit is restored from the meter's last saved end read before the therms
  // are read from the meter reads (the autofix below uses the read difference).
  // (computations/bill-flags.js; a test sandbox that loads only the readers has no read-chain functions.)
  if (typeof correctShortStartRead === 'function')
    for (const b of bills) if (b.Commodity === 'Gas') correctShortStartRead(b, _priorSavedBillOf(b));
  _lbg_applyGasUsageAutofix(bills, (acct) => _lbg_storedMeterFactor(acct, 'Gas'));
  return bills;
}
function _extractFileBillsRaw(text, rule) {
  const readAll = (r, t) => {
    const out = r.extractAll ? r.extractAll(t) : [r.extract(t)];
    return Array.isArray(out) ? out : [out];
  };
  const pages = _lbg_splitPages(text);
  if (pages.length > 1) {
    const foreign = new Map();
    const home = [];
    pages.forEach((p, i) => {
      const r = rule.detect(p) ? null : _pageRule(p);
      if (r && r !== rule) {
        if (!foreign.has(r)) foreign.set(r, []);
        foreign.get(r).push(i);
      } else home.push(i);
    });
    if (foreign.size && home.length) {
      const first = text.indexOf('%%PAGE_');
      const preamble = first > 0 ? text.slice(0, first) : '';
      // A rule numbers pages inside the text it is given. Map that number back to the page's place in the file.
      const readPages = (r, idxs, lead) => {
        const bills = readAll(r, lead + idxs.map((i) => pages[i]).join(''));
        for (const b of bills) {
          if (b && typeof b._pageIndex === 'number' && idxs[b._pageIndex - 1] != null) b._pageIndex = idxs[b._pageIndex - 1] + 1;
        }
        return bills;
      };
      const bills = readPages(rule, home, preamble);
      const unmatched = bills._unmatchedPages ? bills._unmatchedPages.slice() : [];
      for (const [r, idxs] of foreign) {
        const more = readPages(r, idxs, '');
        for (const b of more) {
          if (!b) continue;
          b._recoveredFromFallbackRule = r.name; // the one stamp: validation and OCR alt-pass use this bill's own rule
          bills.push(b);
        }
        if (more._unmatchedPages) unmatched.push(...more._unmatchedPages);
      }
      if (unmatched.length) bills._unmatchedPages = unmatched;
      bills._mixedProvider = true;
      return bills;
    }
  }
  return readAll(rule, text);
}
