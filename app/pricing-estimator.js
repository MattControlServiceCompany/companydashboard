/* ── ASHRAE-36 Pricing & Cost-Estimator — Phase 1 + Phase 2 (Compliance Tier)
   Spec: 2026-06-18-ashrae36-pricing-cost-estimator-SPEC.md
   Storage keys:
     en_pricing_catalog        — global SKU→{list,net,contract,computed_net,category,desc}
     en_pricing_meta           — global {importedAt,filename,skuCount}
     en_pricing_config         — global {netMultiplier,hourlyRate,priceBasis,perSequenceHours,
                                 installHoursByPoint} (Deliverable E, 2026-07-19 — installHoursByPoint
                                 prices the PHYSICAL install hours of hardware gaps; hourlyRate is
                                 the SINGLE $/hr rate for ALL labor — programming AND physical install
                                 — per Matt 2026-07-28 ("we need to be using the $173/hr for all labor
                                 costs not just EM"). A separate installLaborRate field/default (195)
                                 existed 2026-07-19→2026-07-28 and is now removed; any project with a
                                 stale stored installLaborRate value simply has it ignored — nothing
                                 reads that key anymore, hourlyRate is the one source of truth.
                                 RATE UPDATE (2026-08-07): default rate changed from $173/hr to
                                 $170/hr per Matt ("let's use $170/hour now everywhere") — see
                                 COST_LABOR_RATE_DEFAULT below. A project with a stored
                                 en_pricing_config.hourlyRate from before this change keeps its old
                                 stored value (173, or whatever was typed) until someone edits the
                                 Hourly Rate field in that project's Cost Estimate tab — only NEW
                                 projects / projects that never set a custom rate pick up $170
                                 automatically.)
     en_pricing_estimate_{id}  — per-project {rowToggles,manualPrices,laborOverrides,tier}
     en_pricing_budget_{id}    — per-project {mode,amount,denomination,termMonths,fitToBudget,
                                 fitExcludedIds,fitPrevToggleValues,fitAppliedAt} (174ad49a).
                                 NOT the same as en_budget_{id} in app/budget.js (that key is
                                 "monthly utility-spend budget" — a different feature this one
                                 never reads or writes).
   ──────────────────────────────────────────────────────────────────────────── */

/* ── Constants (spec §1, §5) ── */
const COST_CONTRACT_PCT = 0.4;
const COST_NET_MULTIPLIER_DEFAULT = 0.6;
const COST_LABOR_RATE_DEFAULT = 170; // $/hr — per Matt 2026-08-07 ("let's use $170/hour now everywhere"), supersedes the 2026-07-28 $173/hr directive

const COST_PER_SEQ_HOURS_DEFAULT = {
  ahu_sat_reset: 2.5,
  ahu_dsp_reset: 2.5,
  ahu_economizer: 3.0,
  ahu_freeze_prot: 1.5,
  ahu_min_oa: 2.0,
  ahu_rf_control: 2.5,
  vav_zone_temp: 0.75,
  vav_damper_writeback: 0.5,
  vav_reheat: 0.75,
  hwp_supply_reset: 3.0,
  hwp_pump_dp_reset: 3.0,
  hwp_staging: 4.0,
  chwp_supply_reset: 3.0,
  chwp_pump_dp_reset: 3.0,
  chwp_staging: 4.0,
  demandCtrl: 2.0,
  vav_dcv: 0.5,
};

// Matt 2026-11-18 (f3b50ab2): upgrade of a terminal unit program to the Control Service Company standard terminal unit sequence (load the
// program, set its values, test it): 1.0 hour per terminal unit, Recommended and Full Scope (not Compliance: no ASHRAE 36 requirement).
const TERMINAL_STANDARD_HOURS_PER_BOX = 1.0;
// Manager covering estimate 2026-11-18, editable: the price of the opportunities that had no priced line (1 opportunity = 1 line in the
// cost estimate). Labor at the project hourly rate; material is the price of the device per unit. A catalog item of the same kind does not
// replace these (the catalog holds no photocell; its power meter and occupancy sensor SKUs are other devices than the ones these lines cover).
const OVERRIDE_RELEASE_HOURS = 1.0; // release one manual override (one place that holds it)
// Manager covering estimate 2026-11-25 (6e4b6e04), editable: enable one disabled sequence of the control program (switch it on, check the setpoint
// it holds, test it). One line per library ("Enable the disabled sequences"), the hours counted for each disabled sequence of the library.
const DISABLED_SEQUENCE_HOURS_EACH = 0.5;
// Manager decision 2026-12-14 (all 14 kinds of opportunity in the proposal), editable: change the setpoints of one zone program to the standard values (a value change with no new
// logic: a quarter of the one hour of a terminal unit program upgrade); set the occupied schedule of one unit (the same half hour as enabling one disabled sequence).
const ZONE_SETPOINT_HOURS_EACH = 0.25;
// Manager 2026-12-15 (Matt: "You are saying that we are going to do the work for free?"): no proposal line is free. A controller point of an existing device that needs a physical connection
// (a speed, status or valve status point; the pump speed point where the plant already has its drive) is one hour of labor to wire, program and check the point, the size of one sensor investigation
// (1 hour for each item, the offline unit check below). A software-only point (a setpoint to add or map, and the control points of the BAS point list cleanup) is the size of one zone setpoint
// change (ZONE_SETPOINT_HOURS_EACH). The hours are install hours of the ioOnly row (phase 1), so the workbook prices them like every install hour and the one-price rule applies.
const POINT_ADD_HOURS = 1.0;
const POINT_MAP_HOURS = ZONE_SETPOINT_HOURS_EACH;
const SCHEDULE_HOURS_EACH = 0.5;
// Matt 2026-12-18 (decision C-2026-12-17-1): "Check, labor only". A sensor that reads out of range is not known to be failed, so it is priced as a check, one hour for each sensor at the project
// labor rate, in every option. The replacement is a separate optional line (buildSensorReplacementRows), outside every option total.
const SENSOR_CHECK_HOURS_EACH = 1.0;
const SENSOR_CHECK_LABEL = 'Sensor check (labor only)';
const SENSOR_REPLACEMENT_LABEL = 'Sensor replacement, if the check finds it failed (optional)';
const CONTROLLER_REPLACEMENT_LABEL = 'Zone controller replacement (built-in airflow sensor), if the check finds it failed (optional)';
const PHOTOCELL_MATERIAL_PRICE = 150; // exterior lighting photocell, per library
const PHOTOCELL_HOURS = 3; // install and wire it, per library
const OCCUPANCY_SENSOR_MATERIAL_PRICE = 120; // interior lighting occupancy sensor, per affected interior lighting unit
const OCCUPANCY_SENSOR_HOURS = 2; // install and wire it, per unit
// Matt 2026-11-19: ONE building power meter costs the client $5,000 in total (material, install, commissioning and markup). It is a FIXED-PRICE
// row (fixedPrice: true): the price is 5,000 x qty in the hourly method and in the workbook method, and the row never enters the workbook
// (no parts, no hours, no overhead or profit on top). _pricingWorkbookTotals adds the fixed rows back to the phase 1 total.
const POWER_METER_PRICE = 5000;

/* ── Physical install labor — Deliverable E (2026-07-19), unified rate (2026-07-28) ─────────
   COST_LABOR_RATE_DEFAULT above + COST_PER_SEQ_HOURS_DEFAULT price BAS sequence PROGRAMMING
   labor (Phase 2). Neither had ever priced the physical labor to mount/wire a sensor, actuator,
   or valve — Phase 1 ("Hardware & Installation") was parts-cost only. This block adds
   per-device-class install HOURS so Phase 1 actually includes install labor.
   RATE (2026-07-28): install labor used to carry its own separate $195/hr default
   (COST_INSTALL_LABOR_RATE_DEFAULT, removed here) that never tracked the project's Hourly Rate
   field — so a project set to $173/hr (Cost Estimate tab) still priced install hours at $195/hr.
   Matt: "we need to be using the $173/hr for all labor costs not just EM." Install hours are now
   priced at the SAME shared hourlyRate as programming labor (COST_LABOR_RATE_DEFAULT fallback) —
   one rate, one source, everywhere below that used to read the separate install rate.
   ─────────────────────────────────────────────────────────────────────────── */
const INSTALL_HOURS_FALLBACK_DEFAULT = 2.0; // hrs — used for any point key with no entry in
// POINT_KEY_INSTALL_CLASS below (keeps every future PRICE_POINT_MAP addition priced).

/* Device-class install-hours library (Matt's field-verified defaults). One class can cover many
   PRICE_POINT_MAP point keys/SKUs that carry materially the same install effort (e.g. every
   immersion well-temp sensor — hwst/hwrt/chwst/chwrt/cwst/cwrt — installs the same way). */
const INSTALL_HOURS_BY_DEVICE_CLASS_DEFAULT = {
  spaceZoneSensor: 1.5,
  ductTempRhSensor: 1.5,
  ductStaticPressureSensor: 2.0,
  immersionWellTempSensor: 2.0,
  damperActuator: 2.5,
  valveActuator: 3.0,
  controlValveActuator: 5.0,
  currentSwitchStatusRelay: 1.0,
  diffPressureSwitch: 2.0,
  unitaryDdcController: 3.5,
  ahuPlantDdcController: 7.0,
  flowBtuMeter: 5.0,
  vfdIntegration: 5.0,
  networkRouterGateway: 3.0,
  thermostat: 1.0,
};

/* PRICE_POINT_MAP key → device class. Investigation finding (Deliverable E): en_pricing_catalog's
   free-text `category` column (from the imported vendor CSV) is NOT a clean/controlled device-type
   field — many catalogs omit it entirely (colCat<0 → ''), and where present it's whatever the
   vendor happened to type. PRICE_POINT_MAP, however, already IS a clean 1:1 device-type taxonomy
   (~30 canonical ASHRAE-36 point keys, each tied to exactly one defaultSku) — the same granularity
   buildCatalogRows already uses for defaultSku/note/whyNeeded/g36Section. Mapping install-hours by
   POINT KEY here (not by raw SKU or catalog category) reuses that existing taxonomy instead of
   inventing a second one, and needs zero catalog/CSV schema change. Every point key that currently
   produces a real (non-ioOnly) hardware-gap row is mapped; ioOnly point keys (dampCmd, sfStatus,
   etc.) need no entry — they're $0/no-install by definition, guarded in buildCatalogRows.
   ahuPlantDdcController/vfdIntegration/networkRouterGateway/thermostat classes have no
   PRICE_POINT_MAP entry today (buildCatalogRows only generates sensor/actuator/valve/flow-station
   GAP rows, never "replace the whole DDC controller"/VFD/gateway/stat) — defined for forward
   compatibility only; not reachable via today's rows. Flagged for Matt, not guessed at. */
const POINT_KEY_INSTALL_CLASS = {
  sat: 'ductTempRhSensor',
  rat: 'ductTempRhSensor',
  mat: 'ductTempRhSensor',
  oat: 'ductTempRhSensor',
  dsp: 'ductStaticPressureSensor',
  co2_ahu: 'ductTempRhSensor',
  dat: 'ductTempRhSensor',
  hwst: 'immersionWellTempSensor',
  hwrt: 'immersionWellTempSensor',
  chwst: 'immersionWellTempSensor',
  chwrt: 'immersionWellTempSensor',
  cwst: 'immersionWellTempSensor',
  cwrt: 'immersionWellTempSensor',
  hwdp: 'diffPressureSwitch',
  chwdp: 'diffPressureSwitch',
  oaWetBulb: 'ductTempRhSensor',
  raEnthalpy: 'ductTempRhSensor', // the return duct temperature and humidity sensor: the same device class as the outdoor air one
  zoneTemp: 'spaceZoneSensor',
  co2_zone: 'spaceZoneSensor',
  // co2_zone_standalone (2026-07-28): standalone CO2-only zone sensor — same wall-mount install
  // effort as the other zone-sensor classes above.
  co2_zone_standalone: 'spaceZoneSensor',
  oaDampCmd: 'damperActuator',
  raDampCmd: 'damperActuator',
  // damperPositionControl (2026-07-27): consolidated OA+RA damper row — same install class/hours
  // as either individual key (same physical actuator part).
  damperPositionControl: 'damperActuator',
  chwIsoValveCmd: 'valveActuator',
  cwIsoValveCmd: 'valveActuator',
  makeupValveCmd: 'valveActuator',
  clgValve: 'controlValveActuator',
  htgValve: 'controlValveActuator',
  reheatValve: 'controlValveActuator',
  discFlow: 'unitaryDdcController',
  primaryFlow: 'unitaryDdcController',
  freezeStat: 'currentSwitchStatusRelay',
  oaFlow: 'flowBtuMeter',
  enable: 'currentSwitchStatusRelay', // heater enable relay, 1.0 h (covering estimate, Manager 2026-11-14)
  sfSpeedCmd: 'vfdIntegration', // supply fan variable speed drive, 5.0 h (round 5 C5, Manager 2026-11-14)
  hwPumpSpeed: 'vfdIntegration', // hot water pump variable speed drive, 5.0 h (round 7 R4, Manager 2026-11-14)
};

/* Computed default install-hours per point key — resolved once so buildCatalogRows/every caller
   doesn't re-walk the class indirection on every row. */
const INSTALL_HOURS_BY_POINT_DEFAULT = (function () {
  var out = {};
  Object.keys(POINT_KEY_INSTALL_CLASS).forEach(function (pk) {
    var cls = POINT_KEY_INSTALL_CLASS[pk];
    out[pk] =
      INSTALL_HOURS_BY_DEVICE_CLASS_DEFAULT[cls] != null
        ? INSTALL_HOURS_BY_DEVICE_CLASS_DEFAULT[cls]
        : INSTALL_HOURS_FALLBACK_DEFAULT;
  });
  return out;
})();

/* ── ROI Savings Impact Model — Phase 5 (2026-06-19)
   Sources:
     [NLR-DSP-2026]  Allen, NLR/TP-5500-98345, OSTI 3022261 (fan SP reset)
     [LBNL-ASHRAE36-2022] Zhang/Blum/Granderson, J.Bldg.Perf.Sim. 15(2), OSTI 1842567
     [ORNL-ASHRAE36-2024] Energy & Buildings, DOI:10.1016/j.enbuild.2024.115005
     [NREL-DCV-2023] OSTI 2284042
     [NLR-VSP-2025]  OSTI 3021527 (variable-speed pumps; proxy for DP reset)
     [ASHRAE36-2021]      ASHRAE 36-2021
     [CSC-BAS-CALC]  CSC BAS Savings Calculator (internal)
   ─────────────────────────────────────────────────────────────────────────── */

/* Source-type labels (correction #15) */
const SAVINGS_SOURCE_LITERATURE = 'literature'; // "Literature range — verify with M&V"
const SAVINGS_SOURCE_ENGINEERING = 'engineering'; // "Engineering estimate — site-specific calc needed"

/* M&V disclaimer (correction #11) */
const SAVINGS_DISCLAIMER_TEXT =
  'Energy savings estimates are based on published research studies and engineering calculations ' +
  'representing typical ranges for applicable building types. They are not guarantees of performance. ' +
  'Actual savings depend on existing control sequence quality, equipment condition, utility rates, ' +
  'occupancy patterns, and climate. Post-installation measurement and verification (M&V) is required ' +
  'to confirm realized savings.';

/* Per-sequence savings impact data (correction #1, #4, #5, #6, #7, #8, #9, #13, #14, #15)
   Fields:
     tier           — 'high'|'med-high'|'med'|'low-med'|'enabler'|'safety'
     type           — 'savings'|'enabler'|'safety'
     weight         — numeric sort weight within tier (higher = sort earlier)
     nominalCostTier — 1=programming-only, 2=one sensor, 3=multiple sensors/AFMS
     savingsRationale — full sentence shown in Notes column (visible, not hover-only)
     source         — citation abbreviation
     sourceType     — SAVINGS_SOURCE_LITERATURE | SAVINGS_SOURCE_ENGINEERING
   ─────────────────────────────────────────────────────────────────────────── */
const SEQUENCE_SAVINGS_IMPACT = {
  ahu_dsp_reset: {
    tier: 'high',
    type: 'savings',
    weight: 3,
    nominalCostTier: 2,
    savingsRationale:
      'Trim-and-respond duct pressure reset reduces supply fan speed during part-load hours, ' +
      'cutting fan energy in applicable systems. [NLR-DSP-2026, OSTI 3022261]',
    // clientSummary: client-facing 1-sentence benefit statement (2026-06-30 report defect fix).
    // No citations, warnings, tool names, or portfolio-specific counts — see savingsRationale above for internal use.
    // effect: the short Effect phrase of the Opportunities Summary (Matt 2026-11-22 3f54bb50): how the fix helps, energy first, 3-7 words.
    effect: 'Cuts fan energy at part load',
    clientSummary:
      'Reduces supply fan energy by automatically lowering duct pressure whenever zones have enough airflow, ' +
      'cutting fan energy use during part-load hours.',
    source: '[NLR-DSP-2026]',
    sourceType: SAVINGS_SOURCE_LITERATURE,
  },
  ahu_sat_reset: {
    tier: 'high',
    type: 'savings',
    weight: 3,
    nominalCostTier: 1,
    savingsRationale:
      'Supply air temperature trim-and-respond reset eliminates over-cooling and simultaneous heating, ' +
      'reducing chiller and reheat energy. [LBNL-ASHRAE36-2022]',
    // effect: the short Effect phrase of the Opportunities Summary (Matt 2026-11-22 3f54bb50): how the fix helps, energy first, 3-7 words.
    effect: 'Less simultaneous heating and cooling',
    clientSummary:
      'Adjusts supply air temperature to match real-time building demand, reducing simultaneous heating and ' +
      'cooling and lowering overall heating and cooling energy use.',
    source: '[LBNL-ASHRAE36-2022]',
    sourceType: SAVINGS_SOURCE_LITERATURE,
  },
  ahu_economizer: {
    tier: 'high',
    type: 'savings',
    weight: 2,
    nominalCostTier: 1,
    savingsRationale:
      'Modulating economizer provides free cooling when outdoor conditions are favorable, directly displacing ' +
      'compressor energy. Site-specific analysis is needed for a $ projection.',
    // effect: the short Effect phrase of the Opportunities Summary (Matt 2026-11-22 3f54bb50): how the fix helps, energy first, 3-7 words.
    effect: 'Free cooling from outdoor air',
    clientSummary:
      'Uses outdoor air for free cooling whenever conditions allow, reducing mechanical cooling run time and ' +
      'compressor energy.',
    source: '[ASHRAE36-2021]',
    sourceType: SAVINGS_SOURCE_ENGINEERING,
  },
  demandCtrl: {
    // 2026-07-22: promoted from 'med-high' to 'high' — DCV is an easy/low-cost install that
    // gives high-value information (occupancy-driven ventilation data) and should be the
    // top-priority Recommended-tier measure. See also the DCV-first tiebreak added to
    // _pricingSortRecommendedRows (below), which guarantees this regardless of weight/cost
    // score math so DCV always sorts ahead of every other measure, not just ahead of the
    // med-high bucket.
    //
    // 2026-07-27 (Matt, twice in one message): "DCV should be top priority since its an easy
    // install and gives us good information" / "DCV should be highest priority." This was NOT yet
    // true for the ROI ranking that actually decides PHASE membership/order
    // (_pricingEquipRowScore, read by _pricingBuildRoiUnits/_pricingComputeRecommendedTimeline) —
    // only the Recommended-tier TABLE DISPLAY sort had a DCV-first override. A real Client D vav_dcv
    // unit measured as low as score 1.25 (weight 2.5 / effectiveCostTier 2, when its CO2 sensor is
    // still a hardware gap) against ahu_sat_reset/ahu_dsp_reset's 3 — nowhere close to "highest".
    //
    // `priorityBonus` (read only by _pricingEquipRowScore, below) expresses WHY DCV outranks
    // higher-weight measures: it is a flat premium for install ease + diagnostic value, the two
    // reasons Matt gave — properties the weight/effectiveCostTier ratio alone cannot capture (that
    // ratio only prices $ savings against $ cost, not "how easy" or "how useful the data is").
    //
    // Sizing, REVISED after real-data verification (2026-07-27, same day/branch): the first attempt
    // used bonus=2, which made DCV's WORST case (weight 2.5 / costTier 2 = 1.25 + 2 = 3.25) exceed
    // dsp/sat-reset's max (weight 3 / costTier 1 = 3) outright — not merely tied. On real Client D data
    // this had a second-order effect nobody asked for: because DCV strictly outranked dsp/sat-reset
    // (no longer TIED with them), the ~750-unit DCV candidate pool no longer competed in the same
    // tie group _pricingDiversifyTiedUnits round-robins — it simply out-ranked the ~24-unit
    // dsp/sat-reset pool everywhere, so the Fit-to-Budget greedy prefix (_pricingGreedyPrefix, used
    // by buildRecommendedRows for tier MEMBERSHIP, not just phase placement) filled the entire
    // ~$97k Recommended-tier budget with DCV before ever reaching a single dsp/sat-reset unit —
    // fan-energy optimization (this task's original Bug 2744e688) disappeared from the Recommended
    // tier ENTIRELY, not just from one phase. That is a worse outcome than the bug being fixed and
    // directly contradicts the client's own base document ("remaining ventilation and fan
    // optimization" in Phase 3).
    //
    // Fix: bonus=1.75, sized so DCV's WORST case lands at EXACTLY 3.0 — TYING dsp/sat-reset's max,
    // never exceeding it in the worst case (DCV instances that are cheaper — CO2 sensor already
    // covered, effectiveCostTier 1 — still score 4.25, genuinely ahead, which is correct: an easy
    // win should outrank a harder one). Because DCV now ties into the SAME score group as
    // dsp/sat-reset instead of a strictly-higher one, _pricingDiversifyTiedUnits' round-robin
    // (extended to _pricingGreedyPrefix too — see that function) applies to DCV alongside them:
    // DCV is listed first in the round-robin's family order (see _pricingDiversifyTiedUnits),
    // so it wins every round's first pick — "highest priority" within the tie — but the round-robin
    // still guarantees dsp/sat-reset get admitted too as rounds continue, rather than being frozen
    // out entirely. This is the "compose, don't fight" resolution: DCV is preferred at every
    // opportunity, but a finite, ROI-scored set of other high-tier measures still gets a seat.
    tier: 'high',
    type: 'savings',
    weight: 2.5,
    nominalCostTier: 2,
    savingsRationale:
      'CO2-based demand-controlled ventilation (AHU duct level) reduces outdoor air delivery during ' +
      'lower-occupancy periods, cutting heating and cooling energy. [NREL-DCV-2023, OSTI 2284042]. ' +
      'Verify applicability to institutional/detention occupancy.',
    // effect: the short Effect phrase of the Opportunities Summary (Matt 2026-11-22 3f54bb50): how the fix helps, energy first, 3-7 words.
    effect: 'Ventilation matched to occupancy',
    clientSummary:
      'Reduces outdoor air intake during lower-occupancy periods, cutting the heating and cooling energy needed ' +
      'to condition unnecessary ventilation air.',
    source: '[NREL-DCV-2023]',
    sourceType: SAVINGS_SOURCE_LITERATURE,
  },
  vav_dcv: {
    // 2026-07-22: promoted from 'med-high' to 'high' — see demandCtrl comment above.
    // 2026-07-27: priorityBonus — see the full rationale (and the revised 1.75 sizing after
    // real-data verification) in demandCtrl's comment block above; same reasoning applies
    // identically at zone level.
    tier: 'high',
    type: 'savings',
    weight: 2.5,
    nominalCostTier: 2,
    savingsRationale:
      'CO2-based demand-controlled ventilation (zone level — needs zone CO2 sensors) reduces outdoor air ' +
      'per zone during lower-occupancy periods. Same basis as AHU-level DCV. [NREL-DCV-2023, OSTI 2284042]. ' +
      'Note: verify applicability to institutional/detention occupancy patterns.',
    // effect: the short Effect phrase of the Opportunities Summary (Matt 2026-11-22 3f54bb50): how the fix helps, energy first, 3-7 words.
    effect: 'Ventilation matched to occupancy',
    clientSummary:
      'Reduces outdoor air delivered to each zone based on real-time occupancy, avoiding the energy cost of ' +
      'over-ventilating lightly used spaces.',
    source: '[NREL-DCV-2023]',
    sourceType: SAVINGS_SOURCE_LITERATURE,
  },
  hwp_supply_reset: {
    tier: 'med-high',
    type: 'savings',
    weight: 2,
    nominalCostTier: 1,
    savingsRationale:
      'Hot water supply temperature trim-and-respond reset reduces boiler firing rate during mild weather ' +
      'and can push condensing boilers into higher-efficiency operation ' +
      'reducing heating gas consumption. Savings depend on boiler type — consult BAS Savings Calc for site-specific estimate. ' +
      '⚠ Verify boiler type: MED (non-condensing) / MED-HIGH (condensing).',
    // effect: the short Effect phrase of the Opportunities Summary (Matt 2026-11-22 3f54bb50): how the fix helps, energy first, 3-7 words.
    effect: 'Less boiler heat loss in mild weather',
    clientSummary:
      'Lowers boiler water temperature during mild weather, reducing boiler firing and heating gas consumption.',
    source: '[ASHRAE36-2021]',
    sourceType: SAVINGS_SOURCE_ENGINEERING,
  },
  chwp_supply_reset: {
    tier: 'med-high',
    type: 'savings',
    weight: 2,
    nominalCostTier: 1,
    savingsRationale:
      'Chilled water supply temperature trim-and-respond reset raises the CHWST setpoint under light loads, ' +
      'reducing chiller lift. A higher CHWST improves chiller COP. ' +
      'Centrifugal chillers most sensitive to CHWST; scroll/recip see smaller gains. ' +
      'Requires site-specific calculation for $ savings.',
    // effect: the short Effect phrase of the Opportunities Summary (Matt 2026-11-22 3f54bb50): how the fix helps, energy first, 3-7 words.
    effect: 'Chiller runs more efficiently at light load',
    clientSummary: 'Raises chilled water temperature under light cooling loads, reducing chiller energy use.',
    source: '[ASHRAE36-2021]',
    sourceType: SAVINGS_SOURCE_ENGINEERING,
  },
  hwp_pump_dp_reset: {
    tier: 'med',
    type: 'savings',
    weight: 2,
    nominalCostTier: 2,
    savingsRationale:
      'Pump differential pressure reset reduces HW pump speed during lower-load periods. ' +
      'Pump power follows the cube law, so a small speed reduction cuts pump power by much more. ' +
      'Requires differential pressure sensor installation; programming change is low-cost once sensor is in place. ' +
      '(Qualitative only — no single-measure study for controls-only savings; drop $ estimate.)',
    // effect: the short Effect phrase of the Opportunities Summary (Matt 2026-11-22 3f54bb50): how the fix helps, energy first, 3-7 words.
    effect: 'Cuts hot water pump energy',
    clientSummary: 'Reduces hot water pump speed during lower-load periods, cutting pump energy use.',
    source: '[NLR-VSP-2025]',
    sourceType: SAVINGS_SOURCE_ENGINEERING,
  },
  chwp_pump_dp_reset: {
    tier: 'med',
    type: 'savings',
    weight: 2,
    nominalCostTier: 2,
    savingsRationale:
      'Pump differential pressure reset reduces CHW pump speed during lower-load periods. ' +
      'Pump power follows the cube law, so a small speed reduction cuts pump power by much more. ' +
      'CHW pump is typically larger than HW side, so absolute savings may be higher. ' +
      '(Qualitative only — no single-measure study for controls-only savings; drop $ estimate.)',
    // effect: the short Effect phrase of the Opportunities Summary (Matt 2026-11-22 3f54bb50): how the fix helps, energy first, 3-7 words.
    effect: 'Cuts chilled water pump energy',
    clientSummary: 'Reduces chilled water pump speed during lower-load periods, cutting pump energy use.',
    source: '[NLR-VSP-2025]',
    sourceType: SAVINGS_SOURCE_ENGINEERING,
  },
  ahu_rf_control: {
    tier: 'med',
    type: 'savings',
    weight: 1.5,
    nominalCostTier: 1,
    savingsRationale:
      'Return fan speed coordination with supply fan maintains building pressurization and eliminates ' +
      'excess recirculation energy. Only applicable in systems with a powered return fan (hasReturnFan config).',
    // effect: the short Effect phrase of the Opportunities Summary (Matt 2026-11-22 3f54bb50): how the fix helps, energy first, 3-7 words.
    effect: 'Cuts return fan energy',
    clientSummary:
      'Coordinates return fan speed with the supply fan, maintaining proper building pressurization and ' +
      'eliminating wasted recirculation energy.',
    source: '[ASHRAE36-2021]',
    sourceType: SAVINGS_SOURCE_ENGINEERING,
  },
  vav_zone_temp: {
    tier: 'med',
    type: 'savings',
    weight: 1.5,
    nominalCostTier: 1,
    savingsRationale:
      'Zone temperature setpoints enable ASHRAE 36 dual-maximum logic — heating only activates below the heating ' +
      'setpoint, cooling only above the cooling setpoint, with a deadband in between. Eliminating zone ' +
      'over-conditioning directly reduces both heating and cooling energy. ' +
      'A terminal unit with no cooling or heating setpoint point cannot run this logic.',
    // effect: the short Effect phrase of the Opportunities Summary (Matt 2026-11-22 3f54bb50): how the fix helps, energy first, 3-7 words.
    effect: 'Less simultaneous heating and cooling',
    clientSummary:
      'Establishes separate heating and cooling setpoints with a deadband between them, eliminating unnecessary ' +
      'simultaneous heating and cooling at the zone level.',
    source: '[ASHRAE36-2021]',
    sourceType: SAVINGS_SOURCE_ENGINEERING,
  },
  vav_reheat: {
    tier: 'med',
    type: 'savings',
    weight: 1,
    nominalCostTier: 1,
    savingsRationale:
      'ASHRAE 36 reheat sequencing prevents simultaneous heating and cooling by releasing reheat only after the ' +
      'cooling damper reaches minimum. Correct implementation reduces energy waste ' +
      'in systems with misconfigured VAV reheat.',
    // effect: the short Effect phrase of the Opportunities Summary (Matt 2026-11-22 3f54bb50): how the fix helps, energy first, 3-7 words.
    effect: 'Less simultaneous heating and cooling',
    clientSummary:
      'Sequences reheat to activate only after the cooling damper reaches minimum position, preventing ' +
      'simultaneous heating and cooling energy waste.',
    source: '[audit rule of thumb]',
    sourceType: SAVINGS_SOURCE_ENGINEERING,
  },
  ahu_min_oa: {
    tier: 'low-med',
    type: 'savings',
    weight: 1.5,
    nominalCostTier: 2,
    savingsRationale:
      'Compliance/IAQ: code-minimum outside air at all fan speeds — measured airflow ensures ventilation ' +
      'code is met regardless of fan operating point. ' +
      'Energy: prevents part-load over-ventilation penalty (secondary benefit). ' +
      'Primarily a ventilation quality and compliance measure; energy savings are secondary.',
    // effect: the short Effect phrase of the Opportunities Summary (Matt 2026-11-22 3f54bb50): how the fix helps, energy first, 3-7 words.
    effect: 'Less energy wasted on outdoor air',
    clientSummary:
      'Ensures the correct amount of outside air is delivered at every fan speed, meeting ventilation ' +
      'requirements while avoiding over-ventilation energy waste.',
    source: '[ASHRAE36-2021]',
    sourceType: SAVINGS_SOURCE_ENGINEERING,
  },
  vav_damper_writeback: {
    tier: 'enabler',
    type: 'enabler',
    weight: 1,
    nominalCostTier: 1,
    savingsRationale:
      'Enables Duct SP Reset: damper write-back allows the BAS to detect zone damper positions for ' +
      'supply fan pressure optimization (DSP reset) and unoccupied-mode damper closure. ' +
      'Also enables fault detection for stuck-damper identification.',
    // effect: the short Effect phrase of the Opportunities Summary (Matt 2026-11-22 3f54bb50): how the fix helps, energy first, 3-7 words.
    effect: 'Lets duct pressure drop at part load',
    clientSummary:
      'Provides zone damper position feedback to the building automation system, enabling duct pressure reset ' +
      'and automatic unoccupied-mode damper closure.',
    source: '[ASHRAE36-2021]',
    sourceType: SAVINGS_SOURCE_ENGINEERING,
    // Plain-language rewrite (no-abbreviations pass, 2026-07-31): was 'Enables Duct SP Reset'.
    enablesLabel: 'Enables Duct Pressure Reset',
  },
  hwp_staging: {
    tier: 'enabler',
    type: 'enabler',
    weight: 1,
    nominalCostTier: 1,
    savingsRationale:
      'Enables HW Plant Reset: boiler/chiller staging sequences ensure the correctly sized unit runs ' +
      'at each load level, avoiding part-load inefficiency and enabling HW supply temperature and ' +
      'DP reset sequences to function correctly.',
    // effect: the short Effect phrase of the Opportunities Summary (Matt 2026-11-22 3f54bb50): how the fix helps, energy first, 3-7 words.
    effect: 'Only the boilers needed run',
    clientSummary:
      'Sequences multiple boilers so the right-sized unit runs at each load level, avoiding part-load ' +
      'inefficiency and enabling hot water temperature reset.',
    source: '[ASHRAE36-2021]',
    sourceType: SAVINGS_SOURCE_ENGINEERING,
    // Plain-language rewrite (no-abbreviations pass, 2026-07-31): was 'Enables HW Plant Reset'.
    enablesLabel: 'Enables Hot Water Plant Reset',
  },
  chwp_staging: {
    tier: 'enabler',
    type: 'enabler',
    weight: 1,
    nominalCostTier: 1,
    savingsRationale:
      'Enables CHW Plant Reset: chiller staging sequences ensure the correctly sized unit runs ' +
      'at each load level, avoiding part-load inefficiency and enabling CHW supply temperature and ' +
      'DP reset sequences to function correctly.',
    // effect: the short Effect phrase of the Opportunities Summary (Matt 2026-11-22 3f54bb50): how the fix helps, energy first, 3-7 words.
    effect: 'Only the chillers needed run',
    clientSummary:
      'Sequences multiple chillers so the right-sized unit runs at each load level, avoiding part-load ' +
      'inefficiency and enabling chilled water temperature reset.',
    source: '[ASHRAE36-2021]',
    sourceType: SAVINGS_SOURCE_ENGINEERING,
    // Plain-language rewrite (no-abbreviations pass, 2026-07-31): was 'Enables CHW Plant Reset'.
    enablesLabel: 'Enables Chilled Water Plant Reset',
  },
  ahu_freeze_prot: {
    tier: 'safety',
    type: 'safety',
    weight: 0,
    nominalCostTier: 1,
    savingsRationale:
      'Freeze protection prevents coil damage during cold weather — a safety and reliability requirement, ' +
      'not an energy optimization. Cost avoidance from prevented repairs can be significant but is not ' +
      'an energy savings.',
    // effect: the short Effect phrase of the Opportunities Summary (Matt 2026-11-22 3f54bb50): how the fix helps, energy first, 3-7 words.
    effect: 'Protects coils from freeze damage',
    clientSummary:
      'Protects heating and cooling coils from freeze damage during cold weather, reducing the risk of costly ' +
      'equipment failure.',
    source: '[ASHRAE36-2021]',
    sourceType: SAVINGS_SOURCE_ENGINEERING,
  },
};

/* ── Blocking sensor sets per sequence (for effectiveCostTier computation)
   If ALL blocking sensors for this sequence are already covered → effectiveCostTier=1
   ─────────────────────────────────────────────────────────────────────────── */
const SEQUENCE_BLOCKING_SENSORS = {
  ahu_dsp_reset: ['dsp'],
  // sfSpeedCmd (round 5, Manager 2026-11-14): a constant-speed fan needs a drive before speed control and supply air
  // temperature reset can run; the drive row is $0 I/O where the unit already reads its fan speed.
  ahu_sat_reset: ['sat', 'sfSpeedCmd'],
  ahu_economizer: ['mat', 'oat'],
  demandCtrl: ['co2_ahu'],
  vav_dcv: ['co2_zone'],
  hwp_supply_reset: ['hwst', 'hwSetpoint'],
  chwp_supply_reset: ['chwst', 'chwSetpoint'],
  // hwPumpSpeed (round 7 R4, Manager 2026-11-14): a constant-speed pump needs a drive before the differential pressure reset can run;
  // the drive row is $0 I/O where the plant shows pump drive points.
  hwp_pump_dp_reset: ['hwdp', 'hwPumpSpeed'],
  chwp_pump_dp_reset: ['chwdp'],
  ahu_rf_control: [],
  vav_zone_temp: ['coolSP', 'htgSP'],
  vav_reheat: [],
  ahu_min_oa: ['oaDampCmd', 'sfSpeedCmd'],
  vav_damper_writeback: [],
  hwp_staging: [],
  chwp_staging: [],
  ahu_freeze_prot: [],
};

/* ── _HW_ROW_KEY_ALIASES ────────────────────────────────────────────────────────────────────
   Pre-existing bug found by this branch's new unit-atomicity check (2026-07-28,
   fix/roi-no-hardware-first-per-unit — see _pricingBuildRoiUnits), NOT introduced by this
   branch: a phase-1 hardware row's `_pointKey` does not always literally equal the blocking-
   sensor key named above, because buildCatalogRows re-prices/re-groups a handful of point keys
   into a DIFFERENT catalog bucket for correct SKU selection or display consolidation:
     - 'co2_zone': the 2026-07-27 CO2 SKU correction (see dashboardlogic.md addendum) routes a
       zone missing ONLY co2 (zoneTemp already present — the common case, ~749 of 776 real Client D
       instances) to 'co2_zone_standalone' (SKU N1-AQX-C-A), not 'co2_zone' (the combo SKU, only
       used when zoneTemp is ALSO missing). SEQUENCE_BLOCKING_SENSORS.vav_dcv still names the
       original 'co2_zone' key.
     - 'oaDampCmd'/'raDampCmd': the damper-actuator consolidation (2026-07-27) merges both into a
       single 'damperPositionControl' hardware row. SEQUENCE_BLOCKING_SENSORS.ahu_min_oa still
       names the original 'oaDampCmd' key.
   Effect before this alias map: _pricingPairHwSeq could never find a matching hardware row for
   vav_dcv (standalone case) or ahu_min_oa, so a unit needing hardware for either sequence always
   claimed hwRows=[] — silently under-costing the unit AND (pre-this-branch) always landing
   _effectiveCostTier=1 at the old building-level gapPointKeys check, which used the SAME
   mismatched key. Real-data impact: vav_dcv is a `priorityBonus` sequence at the center of this
   task's own worked example, so this was corrected as part of making Change 1/2 correct, not as
   an unrelated fix — flagged explicitly rather than silently folded in. Used only for matching a
   hardware row to the blocking-sensor requirement that generated it; does not change
   SEQUENCE_BLOCKING_SENSORS, PRICE_POINT_MAP, or any pricing/labor math. ── */
var _HW_ROW_KEY_ALIASES = {
  co2_zone: ['co2_zone', 'co2_zone_standalone'],
  oaDampCmd: ['oaDampCmd', 'damperPositionControl'],
  raDampCmd: ['raDampCmd', 'damperPositionControl'],
};
function _hwRowKeyMatchesBlocking(hwPointKey, blockingKeys) {
  for (var i = 0; i < blockingKeys.length; i++) {
    var accepted = _HW_ROW_KEY_ALIASES[blockingKeys[i]] || [blockingKeys[i]];
    if (accepted.indexOf(hwPointKey) !== -1) return true;
  }
  return false;
}

/* ── 45ceb14f: shared footer-string builders ─────────────────────────────────
   Extracted so the full-render footer (initCostEstimateTab) and the partial-
   refresh footer (_pricingRefreshFooter, patched below) render byte-identical
   Tier-label / advisory-line HTML instead of two independently-maintained
   copies. Pure functions — no DOM access, no globals mutated.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingTierLabelHTML(tier) {
  return (
    '<span style="font-size:11px;color:var(--text2);font-weight:600;text-transform:capitalize">' +
    (tier === 'both'
      ? 'Compare'
      : tier === 'recommended'
        ? 'Recommended'
        : tier === 'full-scope'
          ? 'Full Scope'
          : 'Compliance') +
    '</span>'
  );
}

// The savings line under the cost of an option (option = { est, tier }): ALWAYS the estimate of the option shown (the one total,
// computations/project-savings.js psRollUp, through _pricingOptionSavingsEstimate and _pricingOptionEstimateText; 2026-11-27), or the plain message
// when it has no data. The hand-entered measures of the Energy Savings matrix are NOT a second figure here (2026-11-30): their total is shown on the
// Energy Savings tab (projMatrixSavings). On a project with no contract the option estimate nets out their share of an end use (psRollUp external).
function _pricingSavingsLineHTML(projId, option) {
  // Net cost and simple payback of the measure cost lines: one payback function (simplePayback, computations/cost-lines.js).
  var msrs = _pricingSelectedMeasures(projId);
  var cost = msrs.length ? projCostSummary(projId, msrs) : null;
  return (
    '<div style="width:100%;margin-top:6px;font-size:10px;color:var(--text3);font-style:italic">' +
    ((option && _pricingOptionEstimateText(option.est, option.tier)) || 'No savings estimate yet.') +
    (cost && cost.gross > 0
      ? ' Measure cost lines: net cost ' +
        _pricingFmt(cost.net) +
        (cost.years === null
          ? '.'
          : cost.incentive > 0
            ? ', payback before incentives ' + cost.yearsBeforeIncentive.toFixed(1) + ' years, payback after incentives ' + cost.years.toFixed(1) + ' years (measures with cost lines).'
            : ', payback ' + cost.years.toFixed(1) + ' years (measures with cost lines).')
      : '') +
    '</div>'
  );
}

// The top line of the Cost Estimate tab (Matt 2026-11-23, 5df0a14e): the estimated savings and payback of the option on screen, in normal text under the
// pricing settings line. One owner of the numbers: _pricingOptionSavingsEstimate (read through the rows the last draw cached, the rows of the footer);
// one owner of the text: _pricingOptionTopLineText. Compare shows both options. Redrawn by _pricingRefreshFooter and by every full draw.
function _pricingTopSavingsHTML(projId) {
  var est = _pricingGetEstimate(projId);
  var tier = est.tier || 'compliance';
  var rows = _pricingRowCache[projId];
  var all = _pricingRowCache[projId + '_all'];
  var text = '';
  if (rows && all) {
    var estOf = function (r, a, tierKey) {
      return _pricingOptionSavingsEstimate(projId, r, est, _pricingComputeFilteredTotals(a, r, est, projId, tierKey));
    };
    var none = 'no estimate yet';
    // The savings line opens the formula trace of the option (lib/calc-trace.js, svOptionTrace); a line with no estimate is plain text.
    var traced = function (est, line, optionTier, label) {
      var plain = _escHtml(line);
      if (!est || !est.display || !(est.display.likely > 0)) return plain;
      var key = 'opt:' + projId + ':' + optionTier;
      calcTraceRegister(key, function () {
        return svOptionTrace(_pricingOptionTraceInput(est), label);
      });
      return calcTraceLink(plain, key);
    };
    if (tier === 'both') {
      var rec = _pricingRowCache[projId + '_rec'];
      var recAll = _pricingRowCache[projId + '_recall'];
      var recEst = rec && recAll ? estOf(rec, recAll, 'recommended') : null;
      var compEst = estOf(rows, all, 'compliance');
      text =
        '<strong>Recommended:</strong> ' + (recEst ? traced(recEst, _pricingOptionTopLineText(recEst, 'recommended') || none, 'recommended', 'Recommended') : _escHtml(none)) +
        ' <span style="color:var(--text3)">|</span> <strong>Compliance:</strong> ' + traced(compEst, _pricingOptionTopLineText(compEst, 'compliance') || none, 'compliance', 'Compliance');
    } else {
      var oneEst = estOf(rows, all, _pricingTierKeyOf(tier));
      text = traced(oneEst, _pricingOptionTopLineText(oneEst, tier) || 'No savings estimate yet.', tier, tier === 'full-scope' ? 'Full Scope' : tier === 'compliance' ? 'Compliance' : 'Recommended');
    }
  }
  return (
    '<div id="pricing-top-savings-' + projId + '" style="flex-shrink:0;padding:8px 14px;background:var(--s1);border-bottom:1px solid var(--border2);' +
    'font-size:13px;font-weight:600;color:var(--text)">' + text + '</div>'
  );
}

// The selected measures of the Energy Savings matrix (the same set getProjMatrixSavingsTotal adds up).
function _pricingSelectedMeasures(projId) {
  var sd = typeof getProjSavingsData === 'function' ? getProjSavingsData(projId) : null;
  return ((sd && sd.measures) || []).filter(function (m) {
    return m.selected !== false;
  });
}

// Cost lines of each Energy Savings measure, rolled up for the project, with the matrix savings beside them.
// Cost only: the savings come from the matrix (msrAnnualSavings / calcMeasureDollars) and the payback from simplePayback.
// Cost lines are entered on the Energy Savings page (measure detail, Financials).
// The note under the cost table. Plain words; the same text for every project.
function _pricingCostNote(costed, total) {
  if (!costed) {
    return 'No measure has cost lines yet, so there is no project payback. To add one, open the measure on the Energy Savings page and use Financials: cost lines.';
  }
  if (costed >= total) return 'All ' + total + ' measure' + (total === 1 ? ' has' : 's have') + ' cost lines. The project payback counts all of them.';
  return 'The project payback counts only the ' + costed + ' of ' + total + ' measures that have cost lines. Add cost lines to the other ' + (total - costed) + ' on the Energy Savings page.';
}
function _pricingMeasureCostRollupHTML(projId) {
  var msrs = _pricingSelectedMeasures(projId);
  if (!msrs.length) return '';
  var th = 'background:var(--s1);color:var(--text2);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;padding:8px 10px;white-space:nowrap;border-right:1px solid var(--border);border-bottom:1px solid var(--border2);';
  var td = 'padding:6px 10px;border-right:1px solid var(--border);border-bottom:1px solid var(--border);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
  var num = td + 'text-align:right;';
  // Label columns wrap (the standard allows it for text columns): nothing is cut off.
  var lbl = 'padding:6px 10px;border-right:1px solid var(--border);border-bottom:1px solid var(--border);white-space:normal;word-break:break-word;min-width:140px;';
  var money = function (n) {
    return n > 0 ? _pricingFmt(n) : '—';
  };
  // Two payback columns when any measure has an incentive (Matt 2026-12-07), one column when none has.
  var t = projCostSummary(projId, msrs);
  var withIncentive = t.incentive > 0;
  var yrsCell = function (v) {
    return v === null ? '—' : v.toFixed(1) + ' yrs';
  };
  var heads = ['Measure', 'Building', 'Third-party price', 'Internal labor', 'Parts', 'Total cost', 'Incentive / rebate', 'Net cost', 'Matrix savings per year'].concat(withIncentive ? ['Payback before incentives', 'Payback after incentives'] : ['Payback']);
  var rows = msrs
    .map(function (m) {
      var c = msrCostSummary(projId, m);
      var b = typeof getUDBldg === 'function' ? getUDBldg(projId, m.bldgId) : null;
      // A measure with no description, no savings and no cost lines is an empty placeholder: say so in the row.
      var emptyMeasure = !m.desc && !(c.annual > 0) && !(c.gross > 0);
      var measureLabel = m.desc || 'Measure ' + (m.msrNum || '') + (emptyMeasure ? ' (empty: no description, savings or cost lines yet)' : '');
      return (
        '<tr><td style="' + lbl + '">' + _escHtml(measureLabel) + '</td>' +
        '<td style="' + lbl + '">' + _escHtml(b ? b.name : '') + '</td>' +
        '<td style="' + num + '">' + money(c.thirdParty) + '</td>' +
        '<td style="' + num + '">' + money(c.labor) + '</td>' +
        '<td style="' + num + '">' + money(c.parts) + '</td>' +
        '<td style="' + num + '">' + money(c.gross) + '</td>' +
        '<td style="' + num + '">' + money(c.incentive) + '</td>' +
        '<td style="' + num + '">' + (c.gross > 0 ? _pricingFmt(c.net) : '—') + '</td>' +
        '<td style="' + num + '">' + money(c.annual) + '</td>' +
        (withIncentive ? '<td style="' + num + '">' + yrsCell(c.yearsBeforeIncentive) + '</td>' : '') +
        '<td style="' + num + '">' + yrsCell(c.years) + '</td></tr>'
      );
    })
    .join('');
  var tf = 'padding:6px 10px;background:var(--s1);font-weight:700;border-top:2px solid var(--border2);border-right:1px solid var(--border);font-variant-numeric:tabular-nums;white-space:nowrap;text-align:right;';
  return (
    '<div id="pricing-measure-cost-' + projId + '" style="flex-shrink:0;padding:10px 14px">' +
    '<div style="font-size:11px;font-weight:700;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:6px">Measure cost lines (add them on the Energy Savings page: open a measure, then Financials)</div>' +
    '<div class="ch-tbl-outer" style="border:1px solid var(--border);border-radius:6px;overflow:hidden"><div class="ch-tbl-scroll" style="overflow-x:auto">' +
    '<table class="ch-tbl" style="border-collapse:separate;border-spacing:0;width:100%;font-size:12px;color:var(--text)">' +
    '<thead><tr>' +
    heads.map(function (h, i) { return '<th style="' + th + (i < 2 ? 'text-align:left' : 'text-align:center') + '">' + h + '</th>'; }).join('') +
    '</tr></thead><tbody>' + rows + '</tbody><tfoot><tr>' +
    '<td style="' + tf + 'text-align:left" colspan="2">Project total</td>' +
    '<td style="' + tf + '">' + money(t.thirdParty) + '</td>' +
    '<td style="' + tf + '">' + money(t.labor) + '</td>' +
    '<td style="' + tf + '">' + money(t.parts) + '</td>' +
    '<td style="' + tf + '">' + money(t.gross) + '</td>' +
    '<td style="' + tf + '">' + money(t.incentive) + '</td>' +
    '<td style="' + tf + '">' + (t.gross > 0 ? _pricingFmt(t.net) : '—') + '</td>' +
    '<td style="' + tf + '">' + money(t.annualAll) + '</td>' +
    (withIncentive ? '<td style="' + tf + '">' + yrsCell(t.yearsBeforeIncentive) + '</td>' : '') +
    '<td style="' + tf + 'border-right:none">' + yrsCell(t.years) + '</td>' +
    '</tr></tfoot></table></div></div>' +
    '<div style="font-size:10px;color:var(--text3);margin-top:4px">' + _pricingCostNote(t.costedCount, msrs.length) + '</div></div>'
  );
}

/* ── Budget input (174ad49a) — per-project, own storage key. Two modes:
     'financing' — Mode A: "I have a total project cost, spread it over a term."
     'recurring'  — Mode B: "I have a periodic ceiling, tell me what fits inside it."
   Both modes share amount/denomination/termMonths so ONE conversion function
   (_pricingComputeBudgetTotal, below) serves both — see that function for why they
   reduce to the same arithmetic from opposite directions. fitToBudget/fitExcludedIds/
   fitPrevToggleValues/fitAppliedAt are Phase 3 state, present here from Phase 1 so the
   stored shape never needs a second migration.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingGetBudget(projId) {
  var stored = sget('en_pricing_budget_' + projId, null);
  var dflt = {
    mode: 'recurring', // 'financing' | 'recurring'
    amount: null, // null = no budget set — all budget UI stays silent/hidden
    denomination: 'monthly', // 'lump' | 'annual' | 'quarterly' | 'monthly'
    termMonths: 12,
    fitToBudget: false, // Phase 3: user has applied the Fit-to-Budget filter
    fitExcludedIds: [], // Phase 3: toggleKeys this feature (not the user) last turned off
    fitPrevToggleValues: {}, // Phase 3: toggleKey -> prior rowToggles value, for exact Clear/undo
    fitAppliedAt: null,
    serviceHoursPerMonth: 36, // Monthly Service Agreement (2026-07-20): hours/month drawn against
    // the monthly allowance (this.amount) at the shared global en_pricing_config.hourlyRate — see
    // _pricingComputeMonthlyService, below. Editable per-project; 36 is Matt's Client D default.
  };
  if (!stored) return dflt;
  return Object.assign({}, dflt, stored);
}
function _pricingSetBudget(projId, updates) {
  var b = _pricingGetBudget(projId);
  Object.assign(b, updates);
  sset('en_pricing_budget_' + projId, b);
  return b;
}

/* ── Convert a budget entry into one comparable dollar total (174ad49a).
   Mode A (financing): the user's figure IS the thing being spread — a lump total, or a
   periodic payment that, over termMonths, finances a total. Either way, the result is
   "the total this budget affords."
   Mode B (recurring): the user's figure is a ceiling the measure-list total must fit
   inside. A lump ceiling compares directly. A periodic ceiling ("$6,800/mo") has no
   meaning as a one-time project-cost ceiling by itself — termMonths (labeled "Compare
   over (months)" for this mode) turns "$6,800/mo" into "$81,600 over 12 months," a
   horizon the USER set, never one this function invents.
   Returns null when no amount is set — callers must render nothing in that case, not a
   zero or a placeholder, so untouched projects see no UI change from this feature.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingComputeBudgetTotal(budget) {
  if (!budget || budget.amount == null || isNaN(budget.amount) || Number(budget.amount) <= 0) return null;
  var amount = Number(budget.amount);
  if (budget.denomination === 'lump') {
    return { total: amount, basisLabel: _pricingFmt(amount) + ' lump sum' };
  }
  // 174ad49a Phase 2 guard (review-phase-b1.md check D): the Term field's markup min="1" is not
  // enforced on the stored value — a negative (-99), zero, blank, or non-integer (1.5) termMonths
  // must suppress the preview the SAME WAY an invalid amount already does above, not fall through
  // to arithmetic that renders a negative "ceiling"/"affords" total. No clamping to a fallback
  // value here on purpose: silently substituting 12 for a corrupt stored term would show a number
  // the user never entered as if it were valid.
  var term = Number(budget.termMonths);
  if (!isFinite(term) || term < 1 || Math.floor(term) !== term) return null;
  var monthsPerPeriod = { monthly: 1, quarterly: 3, annual: 12 }[budget.denomination] || 1;
  var monthlyAmount = amount / monthsPerPeriod;
  var total = monthlyAmount * term;
  var perLabel = { monthly: '/mo', quarterly: '/qtr', annual: '/yr' }[budget.denomination] || '/mo';
  return {
    total: total,
    basisLabel: _pricingFmt(amount) + perLabel + ' × ' + term + ' mo = ' + _pricingFmt(total),
  };
}

/* ── Monthly Service Agreement (2026-07-20) ───────────────────────────────────
   Client D's offering is a MONTHLY energy-management SERVICE-ALLOWANCE agreement: the client pays
   monthly and draws down a monthly allowance at a labor rate for parts + install labor + all
   other labor. This computes that monthly figure from the per-project serviceHoursPerMonth
   budget field (default 36) × the shared global en_pricing_config.hourlyRate — the SAME rate
   Phase 1 hardware install-labor rows now use too (2026-07-28, unified labor rate; there is no
   longer a separate install rate) — and compares it against budget.amount as the not-to-exceed
   allowance. Purely additive/presentational: does not touch
   _pricingComputeBudgetTotal, the Fit-to-Budget ceiling walk, or any tier-total math above.
   Returns null when no budget.amount is set, same silent-until-configured convention as
   _pricingComputeBudgetTotal, so untouched projects see no UI change from this feature.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingComputeMonthlyService(projId) {
  var budget = _pricingGetBudget(projId);
  if (budget.amount == null || isNaN(budget.amount) || Number(budget.amount) <= 0) return null;
  var cfg = _pricingGetConfig();
  var hourlyRate = cfg.hourlyRate || COST_LABOR_RATE_DEFAULT;
  var hours = Number(budget.serviceHoursPerMonth);
  if (!isFinite(hours) || hours <= 0) hours = 36;
  var monthlyService = hours * hourlyRate;
  var allowance = Number(budget.amount);
  var diff = allowance - monthlyService; // positive = under cap, negative = over cap
  return {
    hours: hours,
    hourlyRate: hourlyRate,
    monthlyService: monthlyService,
    allowance: allowance,
    diff: diff,
    underCap: monthlyService <= allowance,
  };
}

/* ── Does this project have utility bills on file? (2026-07-22; NO LONGER called by the monthly
   labor breakdown as of 2026-07-27 fix/labor-bill-entry-and-audit-verification — Utility Bill Data
   Entry hours now derive from building count, not this gate, since the contract commits CSC to this
   work every month regardless of what's currently loaded into this project's database. Left intact
   as a general-purpose utility in case another caller needs it.) ──────────────────────────────────
   Utility bill data lives per-project at en_utility_{projId} → {buildings:[{meters:[{bills:[]}]}]}
   (same source getUDBldgs reads) — NOT en_pdf_bills, which is the
   global PDF-import staging array keyed by bill.projId before a bill is committed to a meter.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingProjectHasUtilityBills(projId) {
  var _phBldgs = typeof getUDBldgs === 'function' ? getUDBldgs(projId) : null;
  if (!_phBldgs || !_phBldgs.length) return false;
  return _phBldgs.some(function (b) {
    return (b.meters || []).some(function (m) {
      return (m.bills || []).length > 0;
    });
  });
}

/* ── Real, campus-wide-excluded building count for a project (2026-07-27
   fix/labor-bill-entry-and-audit-verification) ───────────────────────────────────────────────────
   Single source of truth for "how many buildings does this project actually have" as far as the
   monthly labor model is concerned — reuses `collectASHRAE36Data`, the EXACT function
   `buildCatalogRows`/`buildFullScopeRows` above already call to build the cost estimate itself, so
   this can never drift from the 27-building figure shown anywhere else in the proposal that is fed
   by that same source. Campus-wide/non-building entries are excluded the same way that function
   already excludes them: collectASHRAE36Data (report-engine.js) groups equipment rows by building,
   then only pushes a building into `ashData.buildings` if it has at least one AUDITABLE-category
   row (`auditableRows.length` guard) — a "building" whose only rows are bare sensors, weather feeds,
   or non-equipment stubs never enters the list, so this never blindly counts raw building-name rows.
   Returns 0 (not null) when no equipment/ASHRAE data exists yet for the project, so callers can
   multiply by it directly without an extra null-check — 0 buildings correctly yields 0 hours for
   any per-building line item.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingGetBuildingCount(projId) {
  if (typeof collectASHRAE36Data !== 'function') return 0;
  var ashData = collectASHRAE36Data(projId);
  if (!ashData || !ashData.buildings) return 0;
  return ashData.buildings.length;
}

/* ── Monthly Recurring EM Service Labor Breakdown (2026-07-22; trend category added 2026-07-26;
   REBUILT 2026-07-26 fix-phase-cost-budget-model to stop double-counting Program & Sequence Setup
   and stop force-filling the whole allowance; REBUILT AGAIN 2026-07-27
   fix/em-labor-model-completeness to reflect everything the SIGNED agreement actually commits CSC
   to doing every month, not just setup-type work; CORRECTED same day, same branch, per Matt's
   direct client-correction: "I think the 16 hours should include the meetings, rebates and
   training"; EXTENDED 2026-07-27 fix/labor-bill-entry-and-audit-verification — Utility Bill Data
   Entry now derives from real building count instead of a flat gated constant, and a Month-1-only
   Audit Report verification/polish block was added) ──────────────────────────────────────────────
   WHY this exists: Matt's ask was to show WHY the monthly EM service hours are needed, not just a
   flat hours×rate total — real setup work (alarm configuration, report setup, trend/graphics
   setup, and — when the client hand-provides them — utility bill data entry) that is heaviest in
   the first few months and tapers to steady-state monitoring, PLUS the recurring contractual
   commitments below that exist for the life of the agreement, not just the ramp-in period.

   2026-07-27 REBUILD REASON (task: "rebuild the EM Services monthly labor model… reflects what the
   SIGNED agreement actually commits CSC to doing every month"): the 2026-07-26 rebuild fixed the
   double-count/fill-the-allowance defects, but a follow-up investigation (grep for "meeting",
   "rebate", "training" → zero hits) found the recurring side of the model was still incomplete: at
   steady state (Month 4+) only Ongoing Monitoring & Optimization (8 hrs) was counted, while three
   contract-mandated recurring commitments were entirely absent, and Utility Bill Data Entry was
   wrongly modeled as a SETUP category that tapers to zero even though bills arrive every month for
   the life of the agreement. Every category below is now explicitly tagged SETUP (ramps to zero
   over 3 months, one-time work) or RECURRING (flat, every month, forever):

     SETUP (ramped, unchanged from the 2026-07-26 rebuild):
       - Alarm Configuration (ALARM_SETUP_HOURS_DEFAULT)
       - Report Setup (REPORT_SETUP_HOURS_DEFAULT)
       - Trend Setup & Configuration (TREND_SETUP_HOURS_DEFAULT)

     RECURRING, ALL DRAWN FROM ONE 16-HR/MONTH BUCKET (correction, same day): the initial
     2026-07-27 version priced Ongoing Monitoring & Optimization at a flat 16 hrs/month IN ADDITION
     TO Monthly Client Review Meeting/Utility Rebate Assistance/Staff Training & Documentation (2
     hrs each), for 22 recurring hrs/month total. Matt corrected this: "I think the 16 hours should
     include the meetings, rebates and training" — the client's "16 hours/month of ongoing
     monitoring for 27 buildings" direction is the ENTIRE recurring EM-labor bucket, not monitoring
     work on top of it. RECURRING_EM_LABOR_HOURS_DEFAULT (=16) is now the single source of truth;
     Ongoing Monitoring & Optimization is whatever remains of that 16 after subtracting the three
     named categories below — it is NEVER an independent constant, so a future 5th recurring
     category added under this bucket automatically shrinks monitoring instead of silently
     inflating the recurring total past 16:
       - Monthly Client Review Meeting — 2 hrs/mo (1 hr meeting + 1 hr prep). Contract: "Monthly
         hourly scheduled meetings to review utility usage, costs, and feedback from the data
         analytics."
       - Utility Rebate Assistance — 2 hrs/mo (bursty work — rebate applications cluster around
         utility program deadlines — averaged to a flat monthly figure here since this breakdown has
         no per-event modeling). Contract explicitly: this time "shall be billed at the applicable
         labor rate and applied against the available labor hours under the Allowance."
       - Staff Training & Documentation — 2 hrs/mo. Contract: "Training to Client staff… updated
         documentation and quick-reference guides."
       - Ongoing Monitoring & Optimization — DERIVED, = RECURRING_EM_LABOR_HOURS_DEFAULT (16) minus
         the three above (6) = 10 hrs/mo. Client direction: "Use 16 hours/month of ongoing
         monitoring for 27 buildings" — read together with the correction above, "ongoing
         monitoring" is the residual of the 16-hr bucket after the three named carve-outs, not a
         separate 16-hr line of its own.

     OUTSIDE the 16-hr bucket, still its own separate RECURRING line — RE-DERIVED 2026-07-27
     fix/labor-bill-entry-and-audit-verification (see note below; this replaces the flat-3hr,
     hasBills-gated version from the same-day correction above):
       - Utility Bill Data Entry — client: "Utility bills becoming labor hours should be able to
         easily estimate based on number of buildings." The PRIOR version was wrong two ways: (1) a
         flat 3 hrs/mo that never scaled with portfolio size, sized off nothing in particular, and
         (2) gated on `_pricingProjectHasUtilityBills` — i.e. it showed ZERO for Client D
         today purely because no bills happen to be loaded into this database yet, even though the
         signed agreement commits CSC to this work every month regardless of what's currently on
         file. The labor exists because of the CONTRACT, not the current state of the app's data —
         same reasoning already applied to every other RECURRING category in this bucket. The
         `hasBills` gate is REMOVED entirely; this line now always appears (when the project has any
         building data to size it from) and scales with `_pricingGetBuildingCount(projId)` — the
         SAME building count `buildCatalogRows` above already reads from `collectASHRAE36Data`, so
         this can never drift from the building count shown anywhere else fed by that same source
         (27 for Client D today), and campus-wide/non-equipment "buildings" are excluded the
         same way that function already excludes them (a building with zero AUDITABLE equipment rows
         never enters `ashData.buildings` in the first place — see collectASHRAE36Data's
         `auditableRows.length` guard in report-engine.js). Rate:
         BILL_ENTRY_HOURS_PER_BUILDING_DEFAULT = 0.25 hrs/building/mo (15 min — retrieval, entry, and
         a sanity check of that one building's bills), a single named constant so it is tunable in
         one place. At 27 buildings that is 6.75 hrs/mo. This is NOT folded into the 16-hr bucket and
         does NOT shrink Ongoing Monitoring to absorb it — Matt was explicit the client needs to see
         the real number and decide, not have it smoothed away: 16 + 6.75 = 22.75 recurring hrs/mo
         (~$3,936/mo at $173/hr), ~63% of the $6,250/mo allowance BEFORE any hardware/measures dollar
         is spent — close to a ratio Matt already pushed back on once, so this must stay visible, not
         quietly absorbed. OPEN QUESTION, still not settled: whether meters/utility-accounts would be
         a materially better basis than raw building count (e.g. a building with 3 meters plausibly
         takes more entry time than a building with 1) — not adopted here because meter/account data
         is not reliably present across projects the way the building list already is; revisit if
         Matt confirms per-meter billing data is consistently available.

     Considered and NOT added as separate line items (no contract text beyond the quotes above was
     available to this rebuild to size them independently — flagged for Matt to confirm): a
     standalone "Alarm Response" line beyond Alarm Configuration setup, a standalone "Monthly Report
     Generation/Review" line beyond Report Setup, and a standalone "Trend Review & Analysis" line
     beyond Trend Setup & Configuration. Reasoning: the client's own explicit direction sizing the
     recurring EM-labor bucket at 16 hrs/month "for 27 buildings" reads as a portfolio-wide
     operational bucket — the ongoing act of watching alarms, reviewing trends, and keeping reports
     current IS what "ongoing monitoring" (the residual of that bucket) means once the one-time
     setup work is done. Inventing separate hour figures for those three without a contract quote to
     size them against would be exactly the kind of unverified number this rebuild was meant to
     eliminate. If Matt has contract language that specifically breaks these out with their own hour
     commitments, that should be supplied and this function revisited — do not silently split the 16
     hrs into further sub-buckets without that text.

   MONTH 1 ONLY, added 2026-07-27 fix/labor-bill-entry-and-audit-verification (NOT ramped like the
   three SETUP categories above — present at full value in Month 1 and ABSENT in every other month,
   including Month 2/3 of the same ramp): Audit Report verification and client-ready polish. Client,
   re: the generated Audit Report: "It is not 100% polished. The output files still have inconsistent
   layout and formatting… so yes we do need to build in time for verification." He wants this labor
   budgeted explicitly, delivered in Phase 1's first month (August 2026) since that's when the Audit
   Report is generated and handed over. Two separate visible line items, both sized off the real
   document rather than guessed:
     - Report page-count basis: report-engine.js's Audit Report renders one .rpt-page per building
       in the buildingSummaries section (the section that dominates the document's page count — see
       the `s.buildingSummaries` branch a few hundred lines into that file), so building count is a
       defensible proxy for page count: 27 buildings ≈ 27 pages today, matching the "roughly 27
       pages" figure Matt gave. Reuses the SAME `_pricingGetBuildingCount(projId)` this function now
       uses for Bill Entry above — one source of truth, not a second building count that could drift
       from the first.
     - Report Verification & Quality Review — AUDIT_VERIFY_MINUTES_PER_PAGE_DEFAULT = 10 min/page:
       reading the generated output page-by-page against the source equipment/compliance data (27
       buildings, ~1,584 equipment units across them — i.e. real per-building compliance tables, not
       a skim) and correcting errors. 10 min/page is a careful-but-not-exhaustive cross-check pace
       for a data-heavy compliance page, not a proofread. At 27 pages: 4.5 hrs.
     - Final Formatting & Polish — AUDIT_FORMAT_MINUTES_PER_PAGE_DEFAULT = 4 min/page: layout
       consistency, spacing, and presentation pass across the same page count, done AFTER
       verification finds the content errors — a visual/layout skim is materially faster per page
       than a data cross-check, hence the lower per-page rate. At 27 pages: 1.8 hrs.
     Both are named constants (minutes/page), never a single lump-sum guess, so they scale
     automatically if the portfolio's building/page count changes and stay auditable if Matt wants a
     different per-page rate.
   Adding ~6.3 hrs ($1,089.90 at $173/hr) in Month 1 ON TOP OF Month 1's existing SETUP ramp +
   RECURRING bucket pushed Month 1 hours/dollars well past the $6,250/mo allowance on its own before
   the fix/bill-entry-inside-recurring branch reduced the RECURRING bucket to 16 hrs — Month 1 fits
   under cap again today (see the 2026-07-28 addendum immediately below), but this paragraph is left
   intact as the historical record of why a per-month check (added that same day) exists at all: the
   phase-level math ALONE can look fine in aggregate while hiding a single over-cap month, which is
   exactly what happened here once.

   2026-07-28 ADDENDUM (comprehensive-monthly-cap task — supersedes the "No per-month cap assumption
   exists anywhere in that path" sentence that used to close this paragraph, which is no longer
   true): this function's returned `months[i]` entries now carry `laborCost`/`monthlyAllowance`/
   `overCap`/`overageAmount` — a genuine per-month check (EM labor for that month vs. the monthly
   allowance), surfaced non-silently in `_pricingLaborBreakdownHTML` (var(--warn) cell + caption),
   not just a console.error. This IS a labor-only check by construction — see that field's own
   comment block, just above where `months` is built, for why measures/parts dollars are never
   resolved to month granularity anywhere in this file, and why that's a real, documented
   limitation rather than a fabricated split. `_pricingComputeProgramCostModel`
   still sums `_pricingRecurringEMLaborHoursForMonth` across every calendar month IN THE PHASE
   before computing that phase's `emLaborTotal`/`measuresAvailable` (never compares a single month's
   cost against the monthly allowance in isolation on its own), and `measuresAvailable` is
   `Math.max(0, allowanceTotal - emLaborTotal)` — floored at 0, never negative, with an explicit
   `overCommitted` flag (non-silent) when a phase's EM labor ALONE exceeds that phase's calendar
   allowance — this remains a labor-only, phase-granularity flag on THIS return value; the true
   comprehensive (labor + priced measures) over-commit check now lives on
   `_pricingComputeRecommendedTimeline`'s returned `phases[i].overCommitted`, computed once real
   measures dollars are assigned per phase — see that function's header comment.

   This function is READ BY _pricingComputeProgramCostModel to compute `emLaborTotal`/
   `measuresAvailable` per phase — the monthly totals it returns flow into real dollar math and
   intentionally do NOT sum to a fixed cap (Month 1 is now the highest by a wide margin, due to the
   setup ramp AND the Month-1-only Audit Report block above; Month 4+ is the true recurring
   steady-state floor — see the per-month figures in the function below).

   Ramp model (simple 4-step taper — applies ONLY to the three SETUP categories; every RECURRING
   category above is present at full value in every month, Month 1 through steady state; the Audit
   Report block above is a THIRD, separate shape — full value in Month 1 only, zero afterward, never
   ramped):
     Month 1      — 100% of the "setup pool" (Alarm Configuration + Report Setup + Trend Setup)
                    + the Month-1-only Audit Report verification/polish block
     Month 2      —  60% of the setup pool
     Month 3      —  30% of the setup pool
     Month 4+     —   0% (steady state) — only the RECURRING categories remain

   Utility Bill Data Entry now appears in every month a building count can be derived for the
   project (see the RECURRING section above) — it is NO LONGER gated on
   `_pricingProjectHasUtilityBills`; that gate produced a false zero for any project (e.g. Johnson
   County today) that simply hasn't had bills entered into this database yet, even though the
   contract commits to this work regardless.

   Returns null when _pricingComputeMonthlyService returns null (no budget.amount set — same
   silent-until-configured convention as the rest of this feature).
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingComputeMonthlyLaborBreakdown(projId) {
  var svc = _pricingComputeMonthlyService(projId);
  if (!svc) return null;
  var hourlyRate = svc.hourlyRate;

  // 2026-07-28 (coordinator instruction, Matt verbatim: "why would you not estimate with whole
  // numbers only?"): every labor-hour figure this function produces must be a WHOLE number, not
  // just at display but at the point it's computed — a displayed whole number hiding a fractional
  // value underneath would make the dollar math (hours x hourlyRate) not match what's shown.
  // Rounding DIRECTION is UP (ceil) everywhere, per Matt's direct follow-up answer ("Always round
  // up") — never round down a labor estimate (never promise less time than the work needs), and
  // never round-to-nearest for some categories and up for others; ceil is applied uniformly to
  // every category below. The underlying per-unit rates (0.25 hrs/building, minutes/page, ramp
  // percentages) are UNCHANGED — this rounds the RESULT of applying those rates, not the rates
  // themselves.
  function ceilHrs(n) {
    return Math.ceil(n);
  }

  // ── SETUP categories (ramp to zero over 3 months — one-time project work) ──
  var ALARM_SETUP_HOURS_DEFAULT = 4;
  var REPORT_SETUP_HOURS_DEFAULT = 3;
  var TREND_SETUP_HOURS_DEFAULT = 3; // 2026-07-26: BAS trend log setup — see comment block above

  // ── RECURRING categories (flat every month, including steady state — see comment block above
  //    for the contract quote / client direction backing each figure) ──
  //
  // RECURRING_EM_LABOR_HOURS_DEFAULT is the single source of truth for the client-directed 16-hr
  // recurring bucket. 2026-07-28 correction (Matt, direct client confirmation): "utility bill data
  // entry goes INSIDE the 16-hour monthly recurring bucket, not on top of it. 16 hours is the
  // ENTIRE recurring allowance." Meeting/Rebate/Training/Bill Entry all come OUT OF the 16, not on
  // top of it. Ongoing Monitoring & Optimization below is DERIVED by subtraction, never its own
  // independent constant, so adding (or growing) a named category here automatically shrinks
  // monitoring instead of silently letting the recurring total drift past 16.
  var RECURRING_EM_LABOR_HOURS_DEFAULT = 16;
  var MEETING_HOURS_DEFAULT = 2; // 2026-07-27: Monthly Client Review Meeting — carved out of the 16
  var REBATE_ASSISTANCE_HOURS_DEFAULT = 2; // 2026-07-27: Utility Rebate Assistance — carved out of the 16
  var TRAINING_DOCS_HOURS_DEFAULT = 2; // 2026-07-27: Staff Training & Documentation — carved out of the 16

  // Utility Bill Data Entry — 2026-07-28: MOVED INSIDE the 16-hr recurring bucket (Matt: "16 hours
  // is the ENTIRE recurring allowance"). Previously this was additive on top of the 16-hr bucket
  // (2026-07-27); it now participates in the same subtraction-from-16 that Meeting/Rebate/Training
  // already used, so adding it shrinks Ongoing Monitoring rather than pushing the recurring total
  // past 16. Still scales with the project's real, campus-wide-excluded building count
  // (`_pricingGetBuildingCount`) — computed here, before the carve-out subtraction below, because it
  // must now be part of that subtraction — so it can never drift from the building count shown
  // elsewhere in the proposal, and is never falsely zeroed just because no bills happen to be
  // loaded into this database yet.
  var BILL_ENTRY_HOURS_PER_BUILDING_DEFAULT = 0.25; // 15 min/building/mo — retrieval + entry + sanity check
  var buildingCount = _pricingGetBuildingCount(projId);
  // 2026-07-28: ceil'd to a whole hour (was 6.75 for 27 buildings at 0.25 hrs/building — see header
  // comment above). Rounding UP here also means the named-carve-out subtraction below (which
  // includes this figure) never leaves a fractional Ongoing Monitoring remainder.
  var BILL_ENTRY_HOURS_DEFAULT = ceilHrs(buildingCount * BILL_ENTRY_HOURS_PER_BUILDING_DEFAULT);

  // 2026-07-27 review fix, still true after the 2026-07-28 change: the subtraction below has no
  // floor on its own — if the named categories (now including Bill Entry) are ever raised, or the
  // project's building count grows enough, their sum can reach or exceed the 16-hr bucket and the
  // naive subtraction goes to zero or NEGATIVE. A negative "Ongoing Monitoring & Optimization"
  // hours figure must never reach a client-facing table or the real dollar math in
  // _pricingComputeProgramCostModel (it would understate labor and overstate the improvement
  // budget on a document going to a county) — so this is Math.max(0, ...)'d AND, when the floor
  // actually engages, loudly logged (never silently swallowed — the floor hides a real
  // over-commitment: the named categories demanding more hours than the bucket contains, which is
  // exactly the kind of thing a human needs to see and fix, not have quietly clamped away).
  var _namedCarveoutHours =
    MEETING_HOURS_DEFAULT + REBATE_ASSISTANCE_HOURS_DEFAULT + TRAINING_DOCS_HOURS_DEFAULT + BILL_ENTRY_HOURS_DEFAULT;
  var _ongoingMonitoringRaw = RECURRING_EM_LABOR_HOURS_DEFAULT - _namedCarveoutHours;
  if (_ongoingMonitoringRaw < 0) {
    console.error(
      '[_pricingComputeMonthlyLaborBreakdown] Recurring EM labor bucket OVER-COMMITTED: ' +
        RECURRING_EM_LABOR_HOURS_DEFAULT +
        ' hr/mo bucket vs. ' +
        _namedCarveoutHours +
        ' hr/mo of named categories (Meeting+Rebate+Training+Bill Entry) — overflow of ' +
        -_ongoingMonitoringRaw +
        ' hr/mo. Ongoing Monitoring & Optimization floored to 0 hrs/mo instead of going negative. ' +
        'This means the named recurring categories alone now exceed the client-directed bucket — ' +
        'review the bucket size or the named category hours, this is not a display bug to ignore.',
    );
  }
  var ONGOING_MONITORING_HOURS_DEFAULT = Math.max(0, _ongoingMonitoringRaw); // residual of the 16, NOT an independent number — floored, never negative

  // Month-1-only Audit Report verification & polish (2026-07-27
  // fix/labor-bill-entry-and-audit-verification — see the header comment above for the full client
  // quote and reasoning). Sized off the same building count, used here as a page-count proxy
  // (report-engine.js's Audit Report renders one page per building in its dominant
  // buildingSummaries section — 27 buildings ≈ 27 pages today). Unaffected by the 2026-07-28
  // bill-entry-inside-the-16 change — this is its own separate one-time shape, not part of the
  // recurring bucket.
  var AUDIT_VERIFY_MINUTES_PER_PAGE_DEFAULT = 10; // data cross-check against source, per page
  var AUDIT_FORMAT_MINUTES_PER_PAGE_DEFAULT = 4; // layout/spacing polish pass, per page
  var auditReportPageEstimate = buildingCount;
  // 2026-07-28: ceil'd to whole hours (was 4.5/1.8 for 27 pages — see header comment above).
  var AUDIT_VERIFY_HOURS_DEFAULT = ceilHrs((auditReportPageEstimate * AUDIT_VERIFY_MINUTES_PER_PAGE_DEFAULT) / 60);
  var AUDIT_FORMAT_HOURS_DEFAULT = ceilHrs((auditReportPageEstimate * AUDIT_FORMAT_MINUTES_PER_PAGE_DEFAULT) / 60);

  var setupPoolHours = ALARM_SETUP_HOURS_DEFAULT + REPORT_SETUP_HOURS_DEFAULT + TREND_SETUP_HOURS_DEFAULT;
  var recurringPoolHours = RECURRING_EM_LABOR_HOURS_DEFAULT; // 2026-07-28: Bill Entry now INSIDE the 16-hr bucket, no longer additive on top of it
  var month1OnlyPoolHours = AUDIT_VERIFY_HOURS_DEFAULT + AUDIT_FORMAT_HOURS_DEFAULT; // Audit Report block — Month 1 only, never ramped

  // rampFraction: how much of the setup pool applies in a given month (1=Month1 … 4=Month4+).
  function rampFraction(monthIdx) {
    if (monthIdx === 1) return 1.0;
    if (monthIdx === 2) return 0.6;
    if (monthIdx === 3) return 0.3;
    return 0; // Month 4+ — steady state, setup pool fully tapered off
  }

  function buildMonthRows(monthIdx) {
    var out = [];
    var frac = rampFraction(monthIdx);
    if (frac > 0) {
      // 2026-07-28: ceil'd to whole hours — the 60%/30% ramp steps (e.g. 4 x 0.6 = 2.4) would
      // otherwise be the largest source of fractional hours in this table (see header comment).
      var alarmHrs = ceilHrs(ALARM_SETUP_HOURS_DEFAULT * frac);
      if (alarmHrs > 0) out.push({ category: 'Alarm Configuration', hours: alarmHrs });
      var reportHrs = ceilHrs(REPORT_SETUP_HOURS_DEFAULT * frac);
      if (reportHrs > 0) out.push({ category: 'Report Setup', hours: reportHrs });
      var trendHrs = ceilHrs(TREND_SETUP_HOURS_DEFAULT * frac);
      if (trendHrs > 0) out.push({ category: 'Trend Setup & Configuration', hours: trendHrs });
    }
    // MONTH-1-ONLY — Audit Report verification & polish. Deliberately NOT run through
    // rampFraction (never 60%/30% in Month 2/3) — this is one-time delivery work tied to when the
    // Audit Report is generated and handed over (Phase 1's first month), not a taper.
    if (monthIdx === 1) {
      if (AUDIT_VERIFY_HOURS_DEFAULT > 0) {
        out.push({ category: 'Audit Report Verification & Quality Review', hours: AUDIT_VERIFY_HOURS_DEFAULT });
      }
      if (AUDIT_FORMAT_HOURS_DEFAULT > 0) {
        out.push({ category: 'Audit Report Final Formatting & Polish', hours: AUDIT_FORMAT_HOURS_DEFAULT });
      }
    }
    // RECURRING — present at full value every month, Month 1 through steady state. NOT scaled by
    // the setup ramp, NOT a remainder that fills any target total (see comment block above).
    // Guarded with the same `> 0` check the SETUP rows above use — if the floor above ever
    // engages (bucket over-committed), a zeroed category disappears from the table instead of
    // printing a nonsense "0 hrs" row; the console.error above is what surfaces the real problem.
    if (ONGOING_MONITORING_HOURS_DEFAULT > 0) {
      out.push({ category: 'Ongoing Monitoring & Optimization', hours: ONGOING_MONITORING_HOURS_DEFAULT });
    }
    // Utility Bill Data Entry — no longer gated on hasBills (see header comment + constant setup
    // above); guarded only by `> 0` so a project with zero derivable buildings (no equipment/ASHRAE
    // data loaded at all) doesn't print a nonsense "0 hrs" row.
    if (BILL_ENTRY_HOURS_DEFAULT > 0) {
      out.push({ category: 'Utility Bill Data Entry', hours: BILL_ENTRY_HOURS_DEFAULT });
    }
    out.push({ category: 'Monthly Client Review Meeting', hours: MEETING_HOURS_DEFAULT });
    out.push({ category: 'Utility Rebate Assistance', hours: REBATE_ASSISTANCE_HOURS_DEFAULT });
    out.push({ category: 'Staff Training & Documentation', hours: TRAINING_DOCS_HOURS_DEFAULT });
    return out;
  }

  // 2026-07-28 (comprehensive-monthly-cap task, item 2 — "Enforce the cap per month, not only per
  // phase"): monthlyAllowance uses _pricingMonthlyAllowanceAmount (the same denomination-normalized
  // $/mo figure the calendar-phase model below uses), NOT svc.allowance (which is budget.amount
  // taken as-is regardless of denomination — correct for Client D today since its budget is already
  // 'monthly', but would silently compare an annual/quarterly figure against a month's labor for a
  // differently-configured project). Null when no budget.amount is configured — same
  // silent-until-configured convention as the rest of this feature; laborCost/overCap/overageAmount
  // are omitted from each month in that case (nothing to compare against).
  var _budgetForCap = _pricingGetBudget(projId);
  var _monthlyAllowanceForCap = _pricingMonthlyAllowanceAmount(_budgetForCap);

  // KNOWN GRANULARITY LIMIT (documented, not silently assumed away): this per-month check is
  // EM LABOR ONLY — hardware/programming "measures" dollars are never resolved below phase
  // granularity anywhere in this file (a phase can span 5-12 calendar months; there is no
  // month-by-month measures schedule to check against, and inventing an even split across a
  // phase's months would be a fabricated number, not a real one). This is still a real,
  // non-fabricated comprehensive check for what it covers: if EM labor ALONE in a given month
  // already exceeds the monthly allowance, that month is over-cap regardless of what parts are
  // bought that month (labor-only is the floor, not the ceiling, of what a month can cost) — this
  // is exactly the Month-1 defect Matt flagged (39.05 hrs against a 36-hr/$6,250 cap, before any
  // parts). The complementary, TRUE labor+measures comprehensive check lives at PHASE granularity
  // in _pricingComputeRecommendedTimeline/_pricingComputeProgramCostModel below, where real priced
  // measures dollars are actually assigned.
  function buildMonthEntry(label, monthIdx) {
    var rows = buildMonthRows(monthIdx);
    var laborHours = rows.reduce(function (s, r) {
      return s + r.hours;
    }, 0);
    var m = { label: label, rows: rows, laborHours: laborHours };
    if (_monthlyAllowanceForCap != null) {
      var laborCost = Math.round(laborHours * hourlyRate * 100) / 100;
      m.laborCost = laborCost;
      m.monthlyAllowance = _monthlyAllowanceForCap;
      m.overCap = laborCost > _monthlyAllowanceForCap;
      m.overageAmount = m.overCap ? Math.round((laborCost - _monthlyAllowanceForCap) * 100) / 100 : 0;
      if (m.overCap) {
        console.error(
          '[_pricingComputeMonthlyLaborBreakdown] MONTHLY CAP EXCEEDED (labor alone, before any parts): ' +
            label +
            ' — ' +
            laborHours +
            ' hrs x $' +
            hourlyRate +
            '/hr = $' +
            laborCost +
            ' vs $' +
            _monthlyAllowanceForCap +
            '/mo allowance, over by $' +
            m.overageAmount +
            '. Surfaced in the Cost Estimate UI, not silently fixed — see _pricingLaborBreakdownHTML.',
        );
      }
    }
    return m;
  }

  var months = [
    buildMonthEntry('Month 1', 1),
    buildMonthEntry('Month 2', 2),
    buildMonthEntry('Month 3', 3),
    buildMonthEntry('Month 4+ (steady state)', 4),
  ];

  var anyMonthOverCap = months.some(function (m) {
    return m.overCap;
  });

  return {
    hourlyRate: hourlyRate,
    setupPoolHours: setupPoolHours,
    recurringPoolHours: recurringPoolHours,
    month1OnlyPoolHours: month1OnlyPoolHours, // Audit Report verification/polish — Month 1 only, see header comment
    ongoingMonitoringHours: ONGOING_MONITORING_HOURS_DEFAULT,
    buildingCount: buildingCount, // 2026-07-27: single source of truth this breakdown derives Bill Entry + Audit Report hours from
    monthlyAllowance: _monthlyAllowanceForCap, // 2026-07-28: null when no budget.amount configured
    anyMonthOverCap: anyMonthOverCap, // 2026-07-28: true if ANY month's labor-alone cost exceeds monthlyAllowance
    months: months,
  };
}

/* ── Recurring EM labor hours for one absolute calendar month of the program (2026-07-26) ─────
   _pricingComputeMonthlyLaborBreakdown buckets by "months since engagement start" (1/2/3/4+
   steady-state) — this resolves an ABSOLUTE month index (1 = the program's first calendar month,
   climbing across phase boundaries) to that bucket so _pricingComputeProgramCostModel can sum
   real per-month recurring-labor dollars across a whole phase (which may span the Month-1..3 ramp
   AND steady-state months, e.g. Phase 1 = program months 1-5).
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingRecurringEMLaborHoursForMonth(bd, absoluteMonthIdx) {
  if (!bd) return 0;
  var idx = Math.min(Math.max(absoluteMonthIdx, 1), 4); // bucket index into bd.months (1,2,3,4=steady)
  var monthRows = bd.months[idx - 1].rows;
  return monthRows.reduce(function (s, r) {
    return s + r.hours;
  }, 0);
}

/* ── Monthly Labor Breakdown table (2026-07-22) ───────────────────────────────────────────────
   Renders _pricingComputeMonthlyLaborBreakdown as a category-by-month matrix table, following the
   site's ch-tbl conventions (ch-tbl-outer/ch-tbl-scroll wrapper, --s1 header, grid-line cells,
   right-aligned numeric columns, tabular-nums) instead of an ad-hoc box/card — matches the site's
   no-boxes-in-reports convention applied to this in-app section as well, per the task spec.
   Returns '' (renders nothing) when no budget.amount is configured, same silent-until-configured
   convention as the rest of the Monthly Service Agreement feature.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingLaborBreakdownHTML(projId) {
  var bd = _pricingComputeMonthlyLaborBreakdown(projId);
  if (!bd) return '';

  // Column order = first-seen order across the 4 months (setup categories appear early, Ongoing
  // Monitoring & Optimization always appears — every month sums to the same monthly total).
  var catOrder = [];
  var catSeen = {};
  bd.months.forEach(function (m) {
    m.rows.forEach(function (r) {
      if (!catSeen[r.category]) {
        catSeen[r.category] = true;
        catOrder.push(r.category);
      }
    });
  });

  var thBase =
    'background:var(--s1);color:var(--text2);font-size:10px;font-weight:700;text-transform:uppercase;' +
    'letter-spacing:0.5px;padding:8px 10px;white-space:nowrap;border-bottom:1px solid var(--border2)';
  var tdBase =
    'padding:6px 10px;border-right:1px solid var(--border);border-bottom:1px solid var(--border);' +
    'font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis';

  var headerCells =
    '<th style="' +
    thBase +
    ';text-align:left">Labor Category</th>' +
    bd.months
      .map(function (m) {
        return '<th style="' + thBase + ';text-align:right">' + _escHtml(m.label) + '</th>';
      })
      .join('');

  var bodyRows = catOrder
    .map(function (cat) {
      var cells = bd.months
        .map(function (m) {
          var found = m.rows.filter(function (r) {
            return r.category === cat;
          })[0];
          return (
            '<td style="' +
            tdBase +
            ';text-align:right;white-space:nowrap">' +
            (found ? found.hours + ' hrs' : '—') +
            '</td>'
          );
        })
        .join('');
      return (
        '<tr><td style="' +
        tdBase +
        ';white-space:normal;word-break:break-word;color:var(--text)">' +
        _escHtml(cat) +
        '</td>' +
        cells +
        '</tr>'
      );
    })
    .join('');

  // 2026-07-28 (comprehensive-monthly-cap task, item 3 — "Surface violations loudly and visibly…
  // a console.error alone is not enough; this is a client-facing document"): a month whose labor
  // ALONE exceeds the monthly allowance (bd.months[i].overCap, computed in
  // _pricingComputeMonthlyLaborBreakdown) gets its Total-hrs/month cell rendered in var(--warn) with
  // an inline "OVER CAP" tag — same warn-color convention _pricingRecommendedTimelineHTML already
  // uses for the phase-level over-commit note below, so the two "this exceeds the allowance"
  // signals in this file look consistent to a reader who sees both.
  var totalCells = bd.months
    .map(function (m) {
      var sum = m.rows.reduce(function (s, r) {
        return s + r.hours;
      }, 0);
      var overCell = m.overCap;
      return (
        '<td style="padding:6px 10px;text-align:right;font-weight:700;font-variant-numeric:tabular-nums;' +
        'border-top:2px solid var(--border2)' +
        (overCell ? ';color:var(--warn)' : '') +
        '">' +
        Math.round(sum * 100) / 100 +
        ' hrs' +
        (overCell ? ' <span style="font-size:9px;font-weight:700">OVER CAP</span>' : '') +
        '</td>'
      );
    })
    .join('');

  // Caption (silent/omitted when no month is over cap — same silent-until-violated convention used
  // elsewhere in this file): names every over-cap month with its labor-only dollar figure and the
  // overage, so the violation is legible without opening devtools console.
  var capCaption = '';
  if (bd.anyMonthOverCap) {
    var overMonths = bd.months.filter(function (m) {
      return m.overCap;
    });
    capCaption =
      '<div style="font-size:10.5px;color:var(--warn);font-weight:700;margin:6px 14px 0;line-height:1.5">' +
      'Monthly cap exceeded (EM labor alone, before any parts/materials): ' +
      overMonths
        .map(function (m) {
          return (
            _escHtml(m.label) +
            ' — ' +
            _pricingFmt(m.laborCost) +
            ' vs. ' +
            _pricingFmt(m.monthlyAllowance) +
            '/mo allowance (over by ' +
            _pricingFmt(m.overageAmount) +
            ')'
          );
        })
        .join(' · ') +
      '.' +
      '</div>';
  }

  return (
    '<div style="margin:10px 14px 0;flex-shrink:0">' +
    '<div style="font-weight:700;color:var(--text2);margin-bottom:6px;font-size:11px;text-transform:uppercase;' +
    'letter-spacing:0.5px">Monthly Service Hours — Why These Hours Are Needed</div>' +
    '<div class="ch-tbl-outer" style="margin:0 0 10px;max-height:240px;display:flex;flex-direction:column">' +
    '<div class="ch-tbl-scroll" style="overflow:auto">' +
    '<table class="ch-tbl" style="border-collapse:separate;border-spacing:0;width:100%">' +
    '<thead><tr>' +
    headerCells +
    '</tr></thead>' +
    '<tbody>' +
    bodyRows +
    '</tbody>' +
    '<tfoot><tr><td style="padding:6px 10px;font-weight:700;background:var(--s1);border-top:2px solid var(--border2)">' +
    'Total hrs/month</td>' +
    totalCells +
    '</tr></tfoot>' +
    '</table>' +
    '</div>' +
    capCaption +
    '</div>' +
    '</div>'
  );
}

/* ── Budget-vs-total indicator (174ad49a Phase 2) ─────────────────────────────
   Presentation only — compares a tier's ALREADY-COMPUTED grand total (from
   _pricingComputeTotals, read by the caller) against the budget entry. Touches no
   pricing math, no row selection. Returns '' when no budget amount is set, so every
   project that hasn't used this feature sees zero change to its footer. Shared by
   the main tier footer, _pricingRefreshFooter's partial-refresh footer, and the
   Summary sub-tab footer so all three always agree on the wording — same reason
   _pricingTierLabelHTML/_pricingSavingsLineHTML above are shared, not copied.
   contextLabel (optional) prefixes the mode label — used by Compare/Summary where
   more than one total is visible in the same footer (e.g. "vs Recommended").

   ceilingOverride (2026-07-26, fix-phase-cost-budget-model — buildRecommendedRows ceiling netting;
   RETIRED 2026-07-28, fix/pricing-phases-and-sensor-hours, backlog 8d7911c1): used to let the
   RECOMMENDED tier's own total compare against the program-wide net-of-labor measures ceiling
   buildRecommendedRows() fit membership against. That membership ceiling is now REMOVED —
   Recommended is an unbounded, indefinite scope, so no bounded ceiling exists to compare its total
   against anymore (comparing an ever-growing total against any fixed figure would always read
   "OVER budget"). Every current caller now passes null for grandTotal itself when tier ===
   'recommended' (skipping this widget entirely for that tier, not just the ceilingOverride) — see
   the phased Implementation Timeline table instead. Parameter kept (always null from every current
   call site) rather than removed, in case a future bounded-comparison need re-emerges. Compliance/
   Full Scope (never fit to any budget ceiling) keep the generic budget.amount x termMonths
   comparison, unchanged from before.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingBudgetVsTotalHTML(budget, grandTotal, contextLabel, ceilingOverride) {
  var comp;
  if (ceilingOverride != null && isFinite(ceilingOverride) && ceilingOverride > 0) {
    comp = {
      total: ceilingOverride,
      basisLabel:
        _pricingFmt(ceilingOverride) +
        ' program measures budget (net of EM labor, ' +
        _pricingRecommendedProgramMonths() +
        ' mo)',
    };
  } else {
    comp = _pricingComputeBudgetTotal(budget);
  }
  if (!comp || grandTotal == null) return '';
  var modeLabel =
    (contextLabel ? contextLabel + ' — ' : '') + (budget.mode === 'financing' ? 'Financing' : 'Recurring budget');
  var diff = comp.total - grandTotal; // positive = under budget (room to spare)
  var withinBudget = grandTotal <= comp.total;
  var pct = comp.total > 0 ? Math.abs(diff) / comp.total : 0;
  var stateLabel = withinBudget
    ? 'within budget (' + _pricingFmt(diff) + ' to spare)'
    : Math.round(pct * 100) + '% OVER (' + _pricingFmt(-diff) + ' short)';
  var stateColor = withinBudget ? '#86efac' : 'var(--warn)';
  return (
    '<div style="width:100%;margin-top:6px;padding:6px 10px;background:' +
    (withinBudget ? 'rgba(134,239,172,0.06)' : 'rgba(248,113,113,0.08)') +
    ';border:1px solid ' +
    (withinBudget ? 'rgba(134,239,172,0.2)' : 'var(--warn)') +
    ';border-radius:4px">' +
    '<span style="font-size:11px;font-weight:700;color:var(--text2)">' +
    modeLabel +
    ': ' +
    comp.basisLabel +
    '</span>' +
    '<span style="font-size:11px;font-weight:700;color:' +
    stateColor +
    ';margin-left:8px">' +
    stateLabel +
    '</span>' +
    '</div>'
  );
}

/* ── Impact badge chip renderer (Recommended tier only) ─────────────────────
   Correction #4: enabler = purple-outline; #5: safety = neutral-grey.
   Correction #15: title attribute shows sourceType label.
   ─────────────────────────────────────────────────────────────────────────── */
function _a36ImpactChip(row) {
  var tier = row.savingsImpact;
  var sourceTypeLabel =
    row.sourceType === SAVINGS_SOURCE_LITERATURE
      ? 'Literature range — verify with M&V'
      : 'Engineering estimate — site-specific calc needed';
  var tooltipSuffix = row.savingsSource ? ' | ' + row.savingsSource + ' | ' + sourceTypeLabel : '';
  if (tier === 'high') {
    return (
      '<span title="HIGH savings impact' +
      tooltipSuffix +
      '" ' +
      'style="display:inline-block;font-size:9px;font-weight:700;padding:2px 6px;border-radius:3px;' +
      'background:#14532d;color:#86efac;white-space:nowrap">HIGH</span>'
    );
  }
  if (tier === 'med-high') {
    return (
      '<span title="MED-HIGH savings impact' +
      tooltipSuffix +
      '" ' +
      'style="display:inline-block;font-size:9px;font-weight:700;padding:2px 6px;border-radius:3px;' +
      'background:#1e3a5f;color:#ffffff;white-space:nowrap">MED-HIGH</span>'
    );
  }
  if (tier === 'med') {
    return (
      '<span title="MED savings impact' +
      tooltipSuffix +
      '" ' +
      'style="display:inline-block;font-size:9px;font-weight:700;padding:2px 6px;border-radius:3px;' +
      'background:var(--s3);color:var(--text2);white-space:nowrap">MED</span>'
    );
  }
  if (tier === 'low-med') {
    return (
      '<span title="LOW-MED savings impact' +
      tooltipSuffix +
      '" ' +
      'style="display:inline-block;font-size:9px;font-weight:700;padding:2px 6px;border-radius:3px;' +
      'background:var(--s3);color:var(--text3);white-space:nowrap">LOW-MED</span>'
    );
  }
  if (tier === 'enabler') {
    var enablesLabel = row._enablesLabel || 'Supporting Sequence';
    return (
      '<span title="' +
      enablesLabel +
      tooltipSuffix +
      '" ' +
      'style="display:inline-block;font-size:9px;font-weight:700;padding:2px 6px;border-radius:3px;' +
      'background:transparent;color:#a78bfa;border:1px solid #a78bfa;white-space:nowrap">' +
      enablesLabel +
      '</span>'
    );
  }
  if (tier === 'safety') {
    return (
      '<span title="Safety / Compliance — not an energy savings measure' +
      tooltipSuffix +
      '" ' +
      'style="display:inline-block;font-size:9px;font-weight:700;padding:2px 6px;border-radius:3px;' +
      'background:var(--s3);color:var(--text3);border:1px solid var(--border);white-space:nowrap">Safety / Compliance</span>'
    );
  }
  return '';
}

/* ── Two-key sort for Recommended tier (correction #3)
   Primary:  impact group order (HIGH > MED-HIGH > MED > LOW-MED > enabler > safety)
   Secondary: weight / effectiveCostTier (higher weight, lower cost = sort earlier)
   Tertiary:  # instances (qty, desc)
   ─────────────────────────────────────────────────────────────────────────── */
var _SAVINGS_TIER_ORDER = { high: 0, 'med-high': 1, med: 2, 'low-med': 3, enabler: 4, safety: 5 };

function _pricingSortRecommendedRows(rows) {
  return rows.slice().sort(function (a, b) {
    // 2026-07-28 (fix/roi-no-hardware-first-per-unit) — PRIMARY key, ahead of the DCV tiebreak
    // below. Matt: "I know I told you to prioritize DCV but we really should be prioritizing
    // sequences that don't require installing sensors first." This REVISES the 2026-07-22 DCV
    // promotion immediately below: DCV still wins every tie it's eligible for, but ONLY within
    // its own hardware-readiness group now — a DCV row that still needs its CO2 sensor installed
    // (_hwGroup 'gap') must never display ahead of a no-hardware-required row (_hwGroup 'ready')
    // of any other measure. Reads the SAME rec._hwGroup buildCatalogRows stamps per unit and
    // _pricingSortUnitsByScore already uses for MEMBERSHIP ranking (see that function's header
    // comment) — this is the DISPLAY-order counterpart; the two must never silently disagree.
    // Missing _hwGroup (only possible on the defensive "no impactDef" fallback path) is treated
    // as needing hardware (never silently ranked as if it were the easy case).
    var aHw = a._hwGroup === 'ready' ? 0 : 1;
    var bHw = b._hwGroup === 'ready' ? 0 : 1;
    if (aHw !== bHw) return aHw - bHw;
    // 2026-07-22: DCV promotion — demandCtrl/vav_dcv must sort to the top of its hardware-
    // readiness group (see primary key above), ahead of every other measure IN THAT GROUP (not
    // merely ahead of its own tier bucket). An explicit tiebreak here guarantees that outcome
    // regardless of how the weight/effectiveCostTier score below happens to rank against other
    // 'high' tier measures (e.g. ahu_dsp_reset/ahu_sat_reset score higher on that formula alone).
    var aDcv = a.seqKey === 'demandCtrl' || a.seqKey === 'vav_dcv' ? 1 : 0;
    var bDcv = b.seqKey === 'demandCtrl' || b.seqKey === 'vav_dcv' ? 1 : 0;
    if (aDcv !== bDcv) return bDcv - aDcv;
    // Primary: tier group
    var ao = _SAVINGS_TIER_ORDER[a.savingsImpact] != null ? _SAVINGS_TIER_ORDER[a.savingsImpact] : 99;
    var bo = _SAVINGS_TIER_ORDER[b.savingsImpact] != null ? _SAVINGS_TIER_ORDER[b.savingsImpact] : 99;
    if (ao !== bo) return ao - bo;
    // Secondary: weight/effectiveCostTier (higher ratio = better ROI = earlier)
    var aScore = (a._savingsWeight || 0) / Math.max(a._effectiveCostTier || 1, 1);
    var bScore = (b._savingsWeight || 0) / Math.max(b._effectiveCostTier || 1, 1);
    if (Math.abs(aScore - bScore) > 0.0001) return bScore - aScore;
    // Tertiary: # instances (desc)
    return (b.qty || 0) - (a.qty || 0);
  });
}

/* ── Top-ROI callout card (correction #12)
   Criteria: HIGH or MED-HIGH tier AND effectiveCostTier <= 2 AND not enabler AND not safety AND >= 1 instance
   Shows 2-4 items; hidden if < 2.
   b771dec6 3b: M&V disclaimer relocated here from the footer (see `showDisclaimer` param).
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingTopRoiCallout(projId, recRows, showDisclaimer) {
  var qualifiers = recRows.filter(function (r) {
    return (
      r.phase === 2 &&
      (r.savingsImpact === 'high' || r.savingsImpact === 'med-high') &&
      (r._effectiveCostTier || 2) <= 2 &&
      r.savingsImpact !== 'enabler' &&
      r.savingsImpact !== 'safety' &&
      (r.qty || 0) >= 1
    );
  });
  // Deduplicate by seqKey (keep the first = highest-priority per sort)
  var seen = {};
  var unique = [];
  qualifiers.forEach(function (r) {
    if (!seen[r.seqKey]) {
      seen[r.seqKey] = true;
      unique.push(r);
    }
  });
  // Phase 7 (f33b69be): no cap — show every deduplicated qualifier, not just the first 4.

  // b771dec6 3b: disclaimer body built independent of the `unique.length < 2` gate below,
  // so it is never silently dropped when there are too few qualifying measures to show a list.
  var _disclaimerBodyHTML =
    '<strong style="color:var(--text2)">M&amp;V Disclaimer:</strong> ' + _escHtml(SAVINGS_DISCLAIMER_TEXT);

  if (unique.length < 2) {
    if (!showDisclaimer) return '';
    // Lightweight wrapper — no items to list, but the disclaimer still surfaces (edge case).
    return (
      '<div style="margin:10px 14px 0;padding:8px 12px;border:1px solid var(--border2);' +
      'border-radius:6px;background:var(--s3);font-size:10px;color:var(--text3);line-height:1.5">' +
      _disclaimerBodyHTML +
      '</div>'
    );
  }

  // DCV merge: if both demandCtrl and vav_dcv qualify, show one merged line.
  // Decide the merge BEFORE the loop so order of appearance does not matter (Bug C fix).
  var hasDemand = unique.some(function (r) {
    return r.seqKey === 'demandCtrl';
  });
  var hasDcv = unique.some(function (r) {
    return r.seqKey === 'vav_dcv';
  });
  var mergeDcv = hasDemand && hasDcv; // pre-decision: vav_dcv is always suppressed when demandCtrl is present
  var displayRows = [];
  var dcvMerged = false;
  unique.forEach(function (r) {
    if (r.seqKey === 'vav_dcv' && mergeDcv) {
      // always skip vav_dcv when demandCtrl is present (regardless of iteration order)
      return;
    }
    if (r.seqKey === 'demandCtrl' && mergeDcv && !dcvMerged) {
      dcvMerged = true;
      displayRows.push({ label: 'Demand-Controlled Ventilation (AHU + Zone)', row: r });
      return;
    }
    displayRows.push({ label: r.item, row: r });
  });

  var itemsHTML = displayRows
    .map(function (entry) {
      var r = entry.row;
      var chip = _a36ImpactChip(r);
      var costNote =
        r._effectiveCostTier === 1
          ? '<span style="font-size:10px;color:#86efac;margin-left:6px">Programming only</span>'
          : '<span style="font-size:10px;color:var(--text3);margin-left:6px">+sensor(s)</span>';
      // b771dec6 2b: prefer clientSummary (already stamped by buildRecommendedRows) over savingsRationale
      var _summaryText = r.clientSummary || r.savingsRationale || '';
      return (
        '<div style="display:flex;align-items:flex-start;gap:8px;padding:6px 0;' +
        'border-bottom:1px solid rgba(255,255,255,0.07)">' +
        '<div style="flex-shrink:0;margin-top:1px">' +
        chip +
        costNote +
        '</div>' +
        '<div>' +
        '<div style="font-size:11px;font-weight:600;color:var(--text)">' +
        entry.label +
        '</div>' +
        '<div style="font-size:10px;color:var(--text2);margin-top:2px;line-height:1.5">' +
        _summaryText.slice(0, 160) +
        (_summaryText.length > 160 ? '…' : '') +
        '</div>' +
        '</div>' +
        '</div>'
      );
    })
    .join('');

  var _roiChevronId = 'roi-chevron-' + projId;
  var _roiOpen = _pricingGetRoiOpen(projId); // b771dec6 2a: collapsed by default, persisted per-project
  // b771dec6 3b: disclaimer appended inside the card body (was previously in the table footer)
  var _disclaimerHTML = showDisclaimer
    ? '<div style="margin-top:8px;padding-top:6px;border-top:1px solid var(--border);' +
      'font-size:10px;color:var(--text3);line-height:1.5">' +
      _disclaimerBodyHTML +
      '</div>'
    : '';
  return (
    '<details' +
    (_roiOpen ? ' open' : '') +
    ' style="margin:10px 14px 0;border:1px solid var(--border2);border-radius:6px;' +
    'background:var(--s3);overflow:hidden"' +
    ' ontoggle="(function(d){_pricingSetRoiOpen(' +
    JSON.stringify(projId) +
    ", d.open);var c=document.getElementById('" +
    _roiChevronId +
    "');if(c)c.textContent=d.open?'▼':'▶';})(this)\">" +
    '<summary style="padding:8px 12px;font-size:11px;font-weight:700;color:var(--text);' +
    'cursor:pointer;list-style:none;display:flex;align-items:center;gap:6px;' +
    'background:var(--s2);border-bottom:1px solid var(--border2)">' +
    '<span id="' +
    _roiChevronId +
    '" style="font-size:10px;color:var(--text2);flex-shrink:0">' +
    (_roiOpen ? '▼' : '▶') +
    '</span>' +
    '★ Top ROI Measures for This Project' +
    '<span style="font-size:10px;font-weight:400;color:var(--text2);margin-left:4px">' +
    '(full detail for every item is in the table below)</span>' +
    '</summary>' +
    '<div style="padding:4px 12px 8px">' +
    itemsHTML +
    _disclaimerHTML +
    '</div>' +
    '</details>'
  );
}

/* ── SKU → config defaults (spec §3) ──
   Fields:
     defaultSku  — catalog SKU (or null for NO-SKU)
     qtyRule     — 'perUnit'|'perBuilding'|'perZone'|'comboZone'
     flags       — array of 'engReview'|'noSku'|'ioOnly'|'comboWith'
     comboWith   — (optional) point key this can combo with
     note        — display note
  ─────────────────────────────────────────────────────────────────────────── */
const PRICE_POINT_MAP = {
  /* ── AHU/RTU sensors ── */
  sat: {
    defaultSku: 'N1-10K-2-D-8-BB-A',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: 'NSB duct temp, 8" probe — verify probe length',
    whyNeeded: 'Required for supply air temperature reset, reducing heating and cooling energy based on actual demand.',
    g36Section: '§5.16.2',
  },
  rat: {
    defaultSku: 'N1-10K-2-D-8-BB-A',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: 'NSB duct temp, 8" probe — verify probe length',
    whyNeeded:
      'Measures return air temperature, providing feedback on how effectively the system conditions the building.',
    g36Section: '',
  },
  mat: {
    defaultSku: 'N1-10K-2-D-8-BB-A',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: 'NSB duct temp, 8" probe — verify probe length',
    whyNeeded: 'Required for economizer control — enables the system to use outdoor air instead of mechanical cooling.',
    g36Section: '',
  },
  oat: {
    defaultSku: 'N1-10K-2-D-12-WP-A',
    qtyRule: 'perBuilding', // de-dup: 1 per building
    flags: ['engReview'],
    note: 'Weatherproof OAT — 1 per building',
    whyNeeded:
      'Required for nearly every energy-saving sequence; without it, the system cannot adapt to changing weather.',
    g36Section: '§5.1',
  },
  dsp: {
    defaultSku: 'N1-ZPS-LR-EZ-NT-IN-A',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: 'Low-range duct static pressure — verify range',
    whyNeeded:
      'Enables fan speed control based on actual demand; fan energy drops versus fixed-speed operation.',
    g36Section: '§5.16.1',
  },
  co2_ahu: {
    defaultSku: 'N1-DCD10-D-BB-LED-A',
    qtyRule: 'perUnit',
    flags: [],
    note: 'AHU duct CO2 sensor',
    whyNeeded:
      'Reduces outdoor air intake to match actual occupancy, cutting fan and cooling energy when rooms are empty.',
    g36Section: '§5.16.3',
  },
  /* ── VAV/FPB sensors ── */
  dat: {
    defaultSku: 'N1-10K-2-D-4-BB-A',
    qtyRule: 'perUnit',
    flags: [],
    note: '4" duct temp probe',
    whyNeeded:
      'Monitors delivered air temperature, enabling precise reheat control and preventing overcooling at minimum airflow.',
    g36Section: '§5.6.5',
  },
  /* ── Plant/CT sensors ── */
  hwst: {
    defaultSku: 'N1-10K-2-I-2-BB-M304-A',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: 'Immersion w/ 304SS thermowell',
    whyNeeded:
      'Required for boiler control and the outdoor reset strategy that lowers water temperature as outdoor air warms.',
    g36Section: '§5.21.4',
  },
  hwrt: {
    defaultSku: 'N1-10K-2-I-2-BB-M304-A',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: 'Immersion w/ 304SS thermowell',
    whyNeeded:
      'Measures temperature drop across the heating system; a low reading signals pump, balancing, or coil problems.',
    g36Section: '§5.21.4',
  },
  chwst: {
    defaultSku: 'N1-10K-2-I-2-BB-M304-A',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: 'Immersion w/ 304SS thermowell',
    whyNeeded: 'Verifies chiller output; enables the setpoint reset strategy that improves chiller efficiency.',
    g36Section: '§5.20.5',
  },
  chwrt: {
    defaultSku: 'N1-10K-2-I-2-BB-M304-A',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: 'Immersion w/ 304SS thermowell',
    whyNeeded: 'Poor chilled water utilization causes the chiller to over-cycle and consume excess energy.',
    g36Section: '§5.20.5',
  },
  cwst: {
    defaultSku: 'N1-10K-2-I-2-BB-M304-A',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: 'Immersion w/ 304SS thermowell',
    whyNeeded:
      'Required for cooling tower control and the condenser water reset strategy that improves chiller efficiency.',
    g36Section: '§5.20.12',
  },
  cwrt: {
    defaultSku: 'N1-10K-2-I-2-BB-M304-A',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: 'Immersion w/ 304SS thermowell',
    whyNeeded:
      'Measures heat rejected through the cooling tower; a low temperature drop signals tower, chiller, or pumping problems.',
    g36Section: '§5.20.12',
  },
  hwdp: {
    defaultSku: 'N2-A/WPR2-30-M20-A',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: 'NSA wet DP 0-30 PSID — verify range',
    whyNeeded: 'Allows the pump to slow when fewer zones call for heat rather than running at full design speed.',
    g36Section: '§5.21.6 to 5.21.7',
  },
  chwdp: {
    defaultSku: 'N2-A/WPR2-30-M20-A',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: 'NSA wet DP 0-30 PSID — verify range',
    whyNeeded: 'Allows chilled water pumps to slow during light loads; pump energy drops sharply with speed.',
    g36Section: '§5.20.5 to 5.20.7',
  },
  oaWetBulb: {
    defaultSku: 'N1-10K-2-H200-O-BB-A',
    qtyRule: 'perBuilding',
    flags: ['engReview'],
    note: 'OA humidity+temp combo — 1 per building',
    whyNeeded: 'Measures outdoor temperature and humidity for the most accurate economizer control.',
    g36Section: '',
  },
  // raEnthalpy: the return air enthalpy sensor (differential enthalpy economizer, G36 5.1.17) is a duct temperature and humidity sensor in the return duct. The device is the catalog duct humidity and
  // temperature sensor (N1-10K-2-H200-D-BB-A): the same catalog family and the same list price as the outdoor sensor of oaWetBulb, one for each unit that misses it.
  raEnthalpy: {
    defaultSku: 'N1-10K-2-H200-D-BB-A',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: 'Return duct humidity+temp sensor for the enthalpy calculation',
    whyNeeded: 'Measures the return air temperature and humidity so the economizer can compare return and outdoor air enthalpy.',
    g36Section: '§5.1.17',
  },
  /* ── Zone sensors ── */
  zoneTemp: {
    defaultSku: 'ZS2-ALC',
    qtyRule: 'perUnit',
    flags: ['comboWith'],
    comboWith: 'co2',
    note: 'Zone temp wall sensor — combos with CO2 zone sensor',
    whyNeeded:
      'The required feedback signal for zone control; without it, airflow cannot be modulated to meet setpoints.',
    g36Section: '§5.6.5', // fallback (VAV single-duct)
    // Per-equipment-category G36 section overrides (source: ASHRAE 36-2021 table of contents)
    // vav=§5.6 (single-duct terminal units), fpb=§5.7 to 5.10 (fan-powered boxes),
    // ddvav=§5.11 to 5.14 (dual-duct terminal units), fcu=§5.22 (fan coil units)
    g36SectionByCategory: {
      vav: '§5.6.5',
      fpb: '§5.7 to 5.10',
      ddvav: '§5.11 to 5.14',
      fcu: '§5.22',
    },
  },
  co2_zone: {
    defaultSku: 'ZS2-HC-ALC',
    qtyRule: 'comboZone', // de-dup: if zoneTemp also missing, ZS2-HC-ALC covers both
    flags: [],
    // ZS2-HC-ALC is the actual physical device: the base ZS2-ALC zone wall sensor with the "H"
    // (Humidity) + "C" (CO2) options added — one sensor, one install, reading zone temperature,
    // relative humidity, AND CO2 together. Investigation 2026-07-22 (Matt's feedback: the Cost
    // Estimate read as disconnected sensor line items with no combined Temp/Hum/CO2 zone sensor):
    // this SKU was ALREADY the combo charged whenever both zoneTemp and CO2 are gaps on the same
    // zone (see the combo de-dup logic in buildCatalogRows) — this is a label/description fix to
    // match what the hardware already is, not a new part number or a pricing change.
    note: 'Zone Temp/Humidity/CO2 sensor — one physical device, replaces separate zone temp + CO2 sensors when both are missing',
    whyNeeded:
      'One wall sensor reads zone temperature, relative humidity, and CO2 in a single install — the temperature feedback zone control requires, plus the occupancy signal for demand-controlled ventilation.',
    g36Section: '§5.2.1',
  },
  // co2_zone_standalone (2026-07-28, audit-finding correction): a STANDALONE zone CO2 room sensor
  // for the case where the zone's temperature sensor is ALREADY present and only CO2 is missing —
  // 658 of 685 real zone-side CO2 gaps in the Client D portfolio are this case. Before this entry
  // existed, buildCatalogRows fell through to the co2_zone COMBO entry above (ZS2-HC-ALC) for these
  // too, which prices replacing a working temperature sensor just to add CO2 — a real overcharge.
  // N1-AQX-C-A is a real, distinct catalog SKU (verified present: list $914, contract $365.60 at
  // COST_CONTRACT_PCT=0.4) — a dedicated CO2-only room sensor, not a temp/humidity/CO2 combo.
  co2_zone_standalone: {
    defaultSku: 'N1-AQX-C-A',
    qtyRule: 'perUnit',
    flags: [],
    note: 'Standalone CO2 room sensor — zone already has a working temp sensor',
    whyNeeded:
      'Provides the occupancy signal (CO2 ppm) for demand-controlled ventilation without replacing an already-working zone temperature sensor.',
    g36Section: '§5.2.1',
  },
  // occSensor (2026-07-28, fix/zone-sku-from-existing-points): fixes the dormant PRICE_POINT_MAP
  // hole for the 'occSensor' category — the IDENTICAL dead-code shape as the co2 bug fixed
  // 2026-07-27 (see the P0 FIX comment in buildCatalogRows below). occSensor becomes a genuine
  // hardware gap only when a user explicitly flags a VAV/DD-VAV unit hasOccSensor:true
  // (EM_EQUIP_CONFIG_FLAGS, default:false — Matt: "occupancy sensor is not usually something
  // recommended unless they already have it or want it") AND no occupancy point was matched.
  // Before this entry existed, that gap hit PRICE_POINT_MAP's `if (!mapEntry) return;` guard in
  // buildCatalogRows and silently vanished from every tier — same failure mode as the co2 bug,
  // just gated behind a manual per-unit flag so it never fired on real (unedited) Client D data.
  // ZS2-M-ALC (verified present in en_pricing_catalog: list $610, desc 'Std Temp Motion ALC') is
  // the cheapest catalog device carrying an occupancy/motion sensor — engReview flagged because
  // the zone's existing wall sensor (already accounted for by its own zoneTemp/co2_zone gap row,
  // if any) may or may not be the same physical unit being augmented with occupancy.
  occSensor: {
    defaultSku: 'ZS2-M-ALC',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: 'Occupancy/motion sensor — verify against existing zone wall sensor before ordering',
    whyNeeded:
      'Occupancy sensing lets the zone controller use unoccupied setback more aggressively than a schedule alone, cutting reheat and fan energy when a scheduled-occupied room is actually empty.',
    g36Section: '§5.2.1',
  },
  /* ── AHU actuators ── */
  oaDampCmd: {
    defaultSku: 'AFB24-MFT-06-A',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: '180 in-lb spring-return — verify torque',
    // PART 2: why-needed rationale + G36 reference
    whyNeeded:
      'Controls outdoor air volume for ventilation and free cooling; without it, economizer operation is not possible.',
    whyNotHardware:
      'This line prices a new damper actuator. If the air handling unit already has a modulating damper actuator, the gap is in the programming and this line does not apply.',
    g36Section: '§5.16.4 to 5.16.6',
  },
  raDampCmd: {
    defaultSku: 'AFB24-MFT-06-A',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: '180 in-lb spring-return — verify torque',
    // PART 2: why-needed rationale + G36 reference
    whyNeeded:
      'Works with the outdoor air damper to maintain airflow balance and prevent over-pressurization during free cooling.',
    whyNotHardware:
      'This line prices a new damper actuator. If the air handling unit already has a modulating damper actuator, the gap is in the programming and this line does not apply.',
    g36Section: '§5.16.4 to 5.16.6',
  },
  // damperPositionControl: consolidated report/summary line item for oaDampCmd + raDampCmd (Matt,
  // 2026-07-27: "Why would you split up damper position control? Don't do that in these kind of
  // reports and summaries.") — same SKU/price/install-hours as either individual key (they're the
  // same physical actuator part), just grouped under one label so a building missing both OA and
  // RA damper control shows ONE "damper actuators" line instead of two identically-priced rows.
  // See the merge logic in buildCatalogRows (search 'Damper Position Control consolidation').
  damperPositionControl: {
    defaultSku: 'AFB24-MFT-06-A',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: '180 in-lb spring-return — verify torque',
    whyNeeded:
      'Controls outdoor air and return air damper position together for economizer operation and free-cooling airflow balance; without it, economizer operation is not possible.',
    whyNotHardware:
      'This line prices new damper actuators. If the air handling unit already has modulating damper actuators, the gap is in the programming and this line does not apply.',
    g36Section: '§5.16.4 to 5.16.6',
  },
  /* ── VAV/FPB/DDVAV actuators ──
     dampCmd / coldDampCmd / hotDampCmd are classified ioOnly (Phase 2 programming, $0 hardware).
     Rationale: VAV/VVT terminal boxes have integral factory-installed actuators commanded over
     the internal bus. A missing dampCmd BACnet point is a control point-exposure gap, not
     missing hardware. Add an actuator SKU (AFRB24-MFT-06-A) only if field inspection confirms
     a pneumatic or failed actuator. (Investigation 2026-06-19: Client D Courthouse 378/378 VAVs
     are Carrier VVT — no dampCmd BACnet point; mapping to new ~$44 actuators overstated ~$16.6k.) */
  dampCmd: {
    defaultSku: null,
    qtyRule: 'perUnit',
    flags: ['ioOnly'],
    note: 'Phase 2 programming — not new hardware for VVT/integral-actuator boxes',
    whyNeeded:
      'Modulates conditioned air delivery to meet zone temperature setpoints and maintain minimum ventilation requirements.',
    whyNotHardware: 'Terminal unit actuator is integral; this is a programming task, not new hardware.',
    g36Section: '§5.6.5',
  },
  coldDampCmd: {
    defaultSku: null,
    qtyRule: 'perUnit',
    flags: ['ioOnly'],
    note: 'Phase 2 programming — not new hardware for dual-duct VVT/integral-actuator boxes',
    whyNeeded:
      'Controls cool air delivery in a dual-duct system; without it, simultaneous heating and cooling cannot be prevented.',
    whyNotHardware: 'Terminal unit actuator is integral; this is a programming task, not new hardware.',
    g36Section: '§5.11 to 5.14',
  },
  hotDampCmd: {
    defaultSku: null,
    qtyRule: 'perUnit',
    flags: ['ioOnly'],
    note: 'Phase 2 programming — not new hardware for dual-duct VVT/integral-actuator boxes',
    whyNeeded:
      'Controls warm air in a dual-duct system; both deck dampers must coordinate to prevent simultaneous heating and cooling.',
    whyNotHardware: 'Terminal unit actuator is integral; this is a programming task, not new hardware.',
    g36Section: '§5.11 to 5.14',
  },
  /* ── Plant valve actuators ── */
  chwIsoValveCmd: {
    defaultSku: 'AMB24-MFT-06-A',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: '180 in-lb non-fail-safe',
    whyNeeded:
      'Controls chilled water flow to individual chillers; required for safe staging, lead/lag rotation, and preventing recirculation.',
    g36Section: '§5.20.4 to 5.20.6',
  },
  cwIsoValveCmd: {
    defaultSku: 'AMB24-MFT-06-A',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: '180 in-lb non-fail-safe',
    whyNeeded:
      'Controls condenser water flow to individual cooling towers; required for safe tower staging and preventing recirculation.',
    g36Section: '§5.20.12',
  },
  makeupValveCmd: {
    defaultSku: 'AMB24-MFT-06-A',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: '180 in-lb non-fail-safe',
    whyNeeded:
      'Automatically refills the cooling tower basin when level drops; prevents pump cavitation and maintains water balance.',
    g36Section: '§5.20.13',
  },
  /* ── Coil valves (ENG-REVIEW — spec §3, §4 optimizer must skip) ── */
  clgValve: {
    defaultSku: 'B214+TFRB-3-06-A', // VERIFIED in catalog (Cv7.4 spring-return)
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: '0.75" 2-way Cv7.4 spring-return — ENG-REVIEW: verify Cv and pipe size',
    whyNeeded:
      'Controls chilled water flow through the cooling coil; required for temperature reset and economizer coordination.',
    g36Section: '§5.16.2',
  },
  htgValve: {
    defaultSku: 'B214+TFRB-3-06-A', // VERIFIED in catalog
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: '0.75" 2-way Cv7.4 spring-return — ENG-REVIEW: verify Cv and pipe size',
    whyNeeded:
      'Controls the heat output of the heating coil; required for morning warm-up, freeze protection and supply air control.',
    g36Section: '§5.16.2',
  },
  reheatValve: {
    defaultSku: 'B209+TFRB-3-06-A', // VERIFIED in catalog
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: '0.5" Cv0.8 spring-return — ENG-REVIEW: verify Cv',
    whyNeeded:
      'Controls the terminal reheat coil; without it, zone heating must come from the primary air system at higher cost.',
    g36Section: '§5.6.5',
  },
  /* ── VAV zone controller (discFlow/primaryFlow maps to controller, not sensor) ── */
  discFlow: {
    defaultSku: 'OF253A-E2',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: 'VAV zone controller w/ integral flow — ENG-REVIEW: verify if controller replacement or reprogramming only',
    whyNeeded:
      'Confirms minimum ventilation to each zone and enables the duct static pressure reset sequence; both require measured airflow.',
    g36Section: '§5.6.5',
  },
  primaryFlow: {
    defaultSku: 'OF253A-E2',
    qtyRule: 'perUnit',
    flags: ['engReview'],
    note: 'FPB zone controller w/ integral flow — ENG-REVIEW: verify if controller replacement or reprogramming only',
    whyNeeded:
      'Measures cold primary air delivered to the terminal, driving damper modulation and local fan operation.',
    g36Section: '§5.8.5',
  },
  /* ── I/O Only ($0) ── */
  sfStatus: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  sfSpeed: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  sfEnable: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  coolSP: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  htgSP: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  fanStatus: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  termFanStatus: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  termFanEnable: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  boilerStatus: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  boilerEnable: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  hwSetpoint: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  hwPumpStatus: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  hwPumpEnable: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  // Hot water pump drive (round 7 R4, 2026-11-14): a plant that shows no pump drive point (no speed, VFD status or VFD fault point)
  // has constant-speed pumps; the differential pressure reset needs a variable speed drive. Same rule as the supply fan drive: one
  // priced drive per pump (compliance.pumpCount; PRICE_POINT_MAP_DRIVE_IO, below, covers a plant that already has drive points: $0 controller point).
  hwPumpSpeed: {
    defaultSku: null,
    qtyRule: 'perUnit',
    flags: ['noSku'],
    coverPrice: 3000, // covering estimate, Manager 2026-11-14 (variable speed drive for a 1-5 hp pump; typical $1,200-$2,800, high side)
    note: 'Hot water pump variable speed drive — covering estimate $3,000 (typical $1,200-$2,800); a typed price replaces it',
    whyNeeded:
      'Lets the control system command and read the pump speed, so the pump can follow the ASHRAE 36 differential pressure reset sequence.',
    g36Section: '',
  },
  chillerStatus: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  chillerEnable: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  chwSetpoint: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  pchwpStatus: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  schwpStatus: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  schwpSpeed: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  chwIsoValveStatus: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  pchwpEnable: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  schwpEnable: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  ctFanStatus: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  cwPumpStatus: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  ctFanEnable: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  cwPumpEnable: { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' },
  /* ── NO-SKU (manual price) ── */
  // Covering estimates (coverPrice = material $ per unit; install labor is added by the install-hours
  // map below): covering estimate, Manager 2026-11-14, Matt: estimated guess that will cover us.
  // A typed manual price still wins. No NO-SKU hardware row may ever be left without a price.
  freezeStat: {
    defaultSku: null,
    qtyRule: 'perUnit',
    flags: ['noSku'],
    coverPrice: 250, // covering estimate, Manager 2026-11-14 (low-limit freezestat; typical $90-$200, high side)
    note: 'Mechanical freeze stat — covering estimate $250 (typical $90-$200); a typed price replaces it',
    whyNeeded:
      'Triggers air handler shutdown when coil temperatures approach freezing, preventing costly water coil damage.',
    g36Section: '§5.16.12',
  },
  oaFlow: {
    defaultSku: null,
    qtyRule: 'perUnit',
    flags: ['noSku'],
    coverPrice: 2500, // covering estimate, Manager 2026-11-14 (airflow measuring station; typical $1,200-$2,500, high side)
    note: 'OA flow station — covering estimate $2,500 (typical $1,200-$2,500); a typed price replaces it',
    whyNeeded:
      'Measures actual outdoor air volume; without it, code-required minimum ventilation rates cannot be confirmed.',
    g36Section: '§5.16.3 to 5.16.5',
  },
  // Supply fan drive (round 5 C5, 2026-11-14): a unit with no fan speed reading and no speed command has a
  // constant-speed fan. ASHRAE 36 speed control needs a variable speed drive (VFD or ECM motor controller).
  // One drive gives both the command and the speed reading, so only sfSpeedCmd carries the price; sfSpeed stays
  // $0 (one drive = one priced line). A unit that already reads its fan speed has the drive: its gap is I/O only
  // (PRICE_POINT_MAP_DRIVE_IO below), never priced.
  sfSpeedCmd: {
    defaultSku: null,
    qtyRule: 'perUnit',
    flags: ['noSku'],
    coverPrice: 3000, // covering estimate, Manager 2026-11-14 (VFD or ECM motor controller for a 1-5 hp supply fan; typical $1,200-$2,800, high side)
    note: 'Supply fan variable speed drive — covering estimate $3,000 (typical $1,200-$2,800); a typed price replaces it',
    whyNeeded:
      'Lets the control system command and read the supply fan speed, so the fan can follow the ASHRAE 36 speed control sequences.',
    g36Section: '',
  },
  // Heater enable relay (heater units, point key 'enable'): covering estimate, Manager 2026-11-14.
  enable: {
    defaultSku: null,
    qtyRule: 'perUnit',
    flags: ['noSku'],
    coverPrice: 75, // covering estimate, Manager 2026-11-14 (enable relay)
    note: 'Heater enable relay — covering estimate $75; a typed price replaces it',
    whyNeeded: 'Lets the control system turn the heater on and off, so the heater follows the control sequence.',
    g36Section: '',
  },
};

// A unit that already has the drive (fan: sfSpeed covered; pump: pump drive points shown) has a controller point gap only, $0
// (round 5 C5, round 7 R4). Used by buildCatalogRows for the keys of _pricingDriveIsPriced.
const PRICE_POINT_MAP_DRIVE_IO = { defaultSku: null, qtyRule: 'perUnit', flags: ['ioOnly'], note: 'Controller I/O' };

// A required point of the Equipment Matrix that has no PRICE_POINT_MAP entry (a missing mapping) is never dropped (Matt 2026-12-15: nothing is silently
// skipped). buildCatalogRows turns it into a row of the noSku pattern with no cover price: the row shows in the Cost Estimate as "price needed" and adds
// nothing to a total until a price is typed. mp = the missing point of compliance.missingPoints ({ categoryKey, categoryLabel, ashrae36Section }).
function _pricingUnpricedPointEntry(mp) {
  var section = String((mp && mp.ashrae36Section) || '').replace(/^[§\s]+/, '');
  return {
    defaultSku: null,
    qtyRule: 'perUnit',
    flags: ['noSku'],
    priceNeeded: true,
    label: (mp && (mp.categoryLabel || mp.categoryKey)) || '',
    note: 'Price needed: this required point has no catalog hardware or price yet',
    whyNeeded: 'This point is required by the control standard and no hardware or price is set for it yet.',
    g36Section: section ? '§' + section : '',
  };
}

/* ── CSV parser (spec §7)
   Handles: SKU, List Price, Net, Contract, Category, Short Description, Note
   Quoted fields with commas inside are supported (RFC 4180 subset).
   ─────────────────────────────────────────────────────────────────────────── */
function parsePricingCSV(text) {
  var lines = text.split(/\r?\n/);
  if (!lines.length) return null;

  // Find header row — first row with a cell that looks like "SKU"
  var headerIdx = -1;
  var colSKU = -1,
    colList = -1,
    colNet = -1,
    colContract = -1,
    colCat = -1,
    colDesc = -1,
    colNote = -1;

  for (var h = 0; h < Math.min(5, lines.length); h++) {
    var hcells = csvParseLine(lines[h], ',', { trim: true });
    for (var ci = 0; ci < hcells.length; ci++) {
      var hv = hcells[ci].replace(/﻿/g, '').toLowerCase().trim();
      if (hv === 'sku' || hv === 'part number' || hv === 'part no') {
        headerIdx = h;
        colSKU = ci;
        break;
      }
    }
    if (headerIdx >= 0) {
      // Map remaining columns
      hcells.forEach(function (cell, ci) {
        var v = cell.toLowerCase().replace(/[^a-z]/g, '');
        if (v === 'listprice' || v === 'list') colList = ci;
        else if (v === 'net' || v === 'netprice') colNet = ci;
        else if (v === 'contract' || v === 'contractprice') colContract = ci;
        else if (v === 'category' || v === 'cat') colCat = ci;
        else if (v === 'shortdescription' || v === 'description' || v === 'desc') colDesc = ci;
        else if (v === 'note' || v === 'notes') colNote = ci;
      });
      break;
    }
  }

  if (colSKU < 0) return null; // No SKU column found

  var catalog = {};
  var skuCount = 0;

  for (var r = headerIdx + 1; r < lines.length; r++) {
    var line = lines[r].trim();
    if (!line) continue;
    var cells = csvParseLine(line, ',', { trim: true });
    var sku = colSKU >= 0 ? (cells[colSKU] || '').trim() : '';
    if (!sku) continue;

    var listRaw = colList >= 0 ? cells[colList] || '' : '';
    var netRaw = colNet >= 0 ? cells[colNet] || '' : '';
    var contractRaw = colContract >= 0 ? cells[colContract] || '' : '';

    var list = parseBillNumber(listRaw);
    var netCSV = parseBillNumber(netRaw);
    var contract = parseBillNumber(contractRaw);

    if (list === null && netCSV === null && contract === null) continue; // skip non-priced rows

    skuCount++;
    catalog[sku] = {
      list: list,
      net: netCSV, // null if CSV Net absent or zero
      contract: contract,
      computed_net: null, // filled below
      category: colCat >= 0 ? (cells[colCat] || '').trim() : '',
      desc: colDesc >= 0 ? (cells[colDesc] || '').trim() : '',
      note: colNote >= 0 ? (cells[colNote] || '').trim() : '',
    };
  }

  // Apply net multiplier from config (spec §7)
  var cfg = _pricingGetConfig();
  Object.keys(catalog).forEach(function (sku) {
    var entry = catalog[sku];
    if (entry.list !== null) {
      entry.computed_net = parseFloat((cfg.netMultiplier * entry.list).toFixed(2));
      // If CSV Net is absent or 0, use computed net as canonical net
      if (!entry.net) entry.net = entry.computed_net;
    }
  });

  // Store
  sset('en_pricing_catalog', catalog);
  sset('en_pricing_meta', {
    importedAt: new Date().toISOString(),
    filename: '',
    skuCount: skuCount,
  });

  return { catalog: catalog, skuCount: skuCount };
}

/* ── Unit price for one catalog entry under the chosen price basis (the ONE resolver) ──
   contract = COST_CONTRACT_PCT x List (company standard, spec 1/7); list; net.
   Returns null when the entry or the needed price is missing → "No price". */
function _pricingUnitPriceFor(entry, cfg) {
  if (!entry) return null;
  var basis = (cfg && cfg.priceBasis) || 'contract';
  if (basis === 'list') return entry.list != null ? entry.list : null;
  if (basis === 'net') return entry.net != null ? entry.net : null;
  if (basis === 'contract') return entry.list != null ? parseFloat((COST_CONTRACT_PCT * entry.list).toFixed(2)) : null;
  return null;
}

/* ── Config helpers ── */
function _pricingGetConfig() {
  var stored = sget('en_pricing_config', null);
  var dflt = {
    netMultiplier: COST_NET_MULTIPLIER_DEFAULT,
    hourlyRate: COST_LABOR_RATE_DEFAULT,
    priceBasis: 'contract',
    perSequenceHours: Object.assign({}, COST_PER_SEQ_HOURS_DEFAULT),
    // installLaborRate removed (2026-07-28, unified labor rate) — install labor now reads the
    // same hourlyRate above as programming labor. A stale installLaborRate key left over in an
    // existing project's stored en_pricing_config from before this change is harmless — nothing
    // reads it anymore.
    installHoursByPoint: Object.assign({}, INSTALL_HOURS_BY_POINT_DEFAULT), // Deliverable E
  };
  if (!stored) return dflt;
  // Stored (user-saved) values always win. Keys the user never changed read the live default.
  // The two hours tables merge per key so a partial stored table never drops a default key.
  var merged = Object.assign(dflt, stored);
  merged.perSequenceHours = Object.assign({}, COST_PER_SEQ_HOURS_DEFAULT, stored.perSequenceHours || {});
  merged.installHoursByPoint = Object.assign({}, INSTALL_HOURS_BY_POINT_DEFAULT, stored.installHoursByPoint || {});
  return merged;
}
// Stores ONLY the fields the user changed (never the merged defaults), so a later change to a
// code default still reaches every user who never edited that field.
function _pricingSetConfig(updates) {
  var stored = sget('en_pricing_config', null) || {};
  sset('en_pricing_config', Object.assign(stored, updates));
}

/* ── Get estimate state (row toggles, manual prices) ── */
function _pricingGetEstimate(projId) {
  var stored = sget('en_pricing_estimate_' + projId, null);
  return (
    stored || {
      rowToggles: {},
      manualPrices: {},
      laborOverrides: {},
      installHoursOverrides: {}, // Deliverable E — per-point-key install-hours override, mirrors laborOverrides
      qtyOverrides: {},
      noteOverrides: {},
      tier: 'compliance',
    }
  );
}
function _pricingSetEstimate(projId, est) {
  sset('en_pricing_estimate_' + projId, est);
}

/* ── Top ROI card open/collapsed persistence (b771dec6 2a) — defaults collapsed ── */
function _pricingGetRoiOpen(projId) {
  var est = _pricingGetEstimate(projId);
  return !!est.roiOpen;
}
function _pricingSetRoiOpen(projId, open) {
  var est = _pricingGetEstimate(projId);
  est.roiOpen = !!open;
  _pricingSetEstimate(projId, est);
}

/* ── _pricingIsMonitoringOnlyZoneUnit(eq) ─────────────────────────────────────────────────────
   2026-07-27 (Matt, repeated — see the buildCatalogRows/buildOptionalPointRows call sites for the
   "we talked about this already" investigation note): "The units not having Zone cooling/heating
   setpoint still makes no sense and should not be included, we talked about this already, those
   are most likely locally controlled units and it's monitoring only."

   Signal used: eq.compliance.missingPoints containing BOTH 'coolSP' AND 'htgSP' — the SAME
   required-category-gap data buildCatalogRows already reads for every other hardware row (not a
   new detection mechanism, not a heuristic over free-text notes). Verified against EM_POINT_
   CATEGORIES (equipment-matrix.js): coolSP/htgSP are `required: true` for vav/fpb/ddvav/furnace/
   zone (the equip types this predicate actually fires for in practice — 'zone' terminal boxes) and
   `required: false` for fcu and a couple of other types, so those never populate missingPoints for
   these keys and this predicate never fires a false-positive exclusion for them; it only ever
   excludes equipment where the zone setpoint really is a required-but-absent point.

   A unit missing BOTH is a unit you cannot write a setpoint to at all — it is locally controlled
   (a local stat) and monitoring-only for BAS purposes; no zone-level ASHRAE-36 sequence
   (vav_zone_temp, vav_reheat, vav_dcv, damper write-back) can legitimately be sold for it, and
   installing new zone sensors for it would price hardware nobody can act on. Excluding it happens
   ONE LEVEL UP from any single hardware/sequence key — the equipment is dropped entirely from
   buildCatalogRows'/buildOptionalPointRows' per-building equipment list before any row is
   generated, so this interacts cleanly with the CO2 remap fix (2026-07-27, same branch): a
   monitoring-only unit that also happens to be missing CO2 gets NEITHER a CO2 hardware row NOR DCV
   programming labor, rather than one fix pricing hardware the other fix would have excluded, or
   vice versa — there is one filter, applied once, before both row-generation passes read the
   equipment list.

   PRIOR-FIX CHECK (per task instruction to determine whether "we talked about this already" was
   ever acted on): grepped this file's git history and the current source for any existing gate on
   coolSP/htgSP absence prior to this change — none exists. buildCatalogRows/buildRecommendedRows
   priced vav_zone_temp programming (and every other zone-level sequence) for these units
   unconditionally before this fix. This is a NEW fix, not a regression of a prior one — the
   "already talked about this" was 8ea3ca72 (2026-07-09), which is a DIFFERENT, narrower decision:
   it removed coolSP/htgSP from vav_zone_temp's own SEQUENCE READINESS requiredCats/keyCats in
   equipment-matrix.js (the Equipment Matrix audit view) specifically to stop a false "Not Ready"
   for ~219 of 719 VAV rows on Carrier VVT terminals, where the zone setpoint genuinely lives at
   the VVT master controller rather than exposed per-terminal — those terminals ARE still
   BAS-controlled (the master writes the setpoint), just not exposed at the granularity this
   equipment-matrix.js field tracks. That decision is intentionally left untouched here (this
   predicate does not read or change eq.seqReadiness/emComputeSequenceReadiness at all) so the
   Equipment Matrix audit view keeps its VVT fix. This predicate operates one layer up, in the
   PRICING/PROPOSAL generators only, using the raw missingPoints hardware-gap signal — a unit could
   in principle be a VVT terminal (audit view: vav_zone_temp shows "Ready") while ALSO genuinely
   lacking both coolSP and htgSP hardware-gap entries for other reasons; Matt's literal instruction
   is scoped to "not having zone cooling/heating setpoint", so this predicate follows that literally
   rather than trying to infer VVT-vs-local-stat from data this codebase does not capture. Flagged
   for Matt: if some of the excluded units turn out to be VVT terminals rather than local stats, the
   predicate may need a VVT-aware carve-out — not assumed here since no such signal exists in the
   real data today.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingIsMonitoringOnlyZoneUnit(eq) {
  var missing = {};
  ((eq && eq.compliance && eq.compliance.missingPoints) || []).forEach(function (mp) {
    missing[mp.categoryKey] = true;
  });
  return !!(missing.coolSP && missing.htgSP);
}

/* ── _pricingDetectZoneFeatures(eq) — fix/zone-sku-from-existing-points (2026-07-28) ─────────
   Reads eq.compliance.coveredPoints — the SAME already-computed point-match list
   buildOptionalPointRows already trusts as its source of truth for "is this category present
   on this equipment" (see that function's header comment) — and reports which zone-sensor
   features the zone's EXISTING points reveal. This does NOT re-implement point matching; it
   only reads emComputeCompliance's output, which is now reachable here because
   EM_POINT_CATEGORIES.vav/fpb/ddvav were widened (equipment-matrix.js, same commit) to track
   zoneHumidity/coolAdj/htgAdj as non-required categories. Before that widening, these raw BAS
   points existed in the data (EM_POINT_MAP already routes them — see 'zoneRelativeHumidity',
   'zoneCoolAdjust', 'zoneHtgAdjust' cats) but had no vav/fpb/ddvav category definition to match
   against, so coveredPoints never included them for these three equipment types.
   Returns { humidity, setpointAdjust, occupancy } — all booleans, all evidence-based (never a
   default/guess). occSensor is already tracked as a category on vav/ddvav (not fpb, which has
   no hasOccSensor config flag today — out of scope here).
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingDetectZoneFeatures(eq) {
  var covered = {};
  ((eq && eq.compliance && eq.compliance.coveredPoints) || []).forEach(function (cp) {
    covered[cp.categoryKey] = true;
  });
  return {
    humidity: !!covered.zoneHumidity,
    setpointAdjust: !!(covered.coolAdj || covered.htgAdj),
    occupancy: !!covered.occSensor,
  };
}

/* ── _pricingSelectZoneSensorSku(needCO2, features) — fix/zone-sku-from-existing-points ──────
   Picks a replacement zone sensor SKU from DETECTED existing-point evidence instead of a fixed
   default (Matt, 2026-07-28: "The points have to tell you which one they have existing. But
   yes, if you absolutely have to use the one you recommend[, use] Temp + occupant LED override
   + setpoint slide + CO2/Humidity ... occupancy sensor is not usually something recommended
   unless they already have it or want it").

   needCO2 — true only for the co2_zone COMBO gap (zoneTemp AND co2 both missing on the same
     zone): CO2 hardware is being installed as part of THIS gap, not detected evidence, so it is
     a requirement, not a feature to weigh. false for the zoneTemp-only gap (co2 already present
     via a separate/working device — nothing here replaces or duplicates that).
   features.humidity/setpointAdjust — real evidence from _pricingDetectZoneFeatures: the zone's
     OTHER points (not the one being replaced) already show these BAS-exposed capabilities.
   features.occupancy — real evidence the zone already has a matched occupancy/motion point.
     Per Matt, this is the ONLY thing that ever escalates to the motion-bearing SKU — it is never
     added speculatively "because it would be better."

   Catalog ladder actually used here (verified against en_pricing_catalog, list price):
     ZS2-ALC $155        temp only
     ZS2PL-ALC $183      temp + occupant LED override + setpoint slide
     ZS2-H-ALC $654      temp + humidity
     ZS2-HC-ALC $1,473   temp + humidity + CO2
     ZS2PL-HC-ALC $1,517 temp + humidity + CO2 + override + setpoint slide  (Matt's fallback)
     ZS2P-CM-ALC $1,645  + CO2 + motion (occupancy) — opt-in only, never a default upgrade

   No catalog SKU offers CO2 or humidity bundled WITHOUT the other (Viconics ships them as one
   "H+C" option together), so any branch that needs CO2 or humidity lands on the HC tier — the
   extra bundled feature (e.g. CO2 tagging along when only humidity evidence exists) is "better,
   never worse," matching the plan's explicit rule, not a fabricated upsell.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingSelectZoneSensorSku(needCO2, features) {
  var f = features || {};

  // Occupancy is opt-in only: never selected unless the zone's points already show it.
  if (f.occupancy) return 'ZS2P-CM-ALC';

  if (needCO2) {
    // co2_zone combo: CO2 (and therefore humidity, bundled) is being installed regardless of
    // what else the zone's other points reveal. When the zone's OTHER points reveal nothing
    // beyond the temp/CO2 gap itself (the common case — a zone missing both temp and CO2
    // usually has no live wall-sensor points at all), Matt's explicit fallback applies: use the
    // richer ZS2PL-HC-ALC, not the bare ZS2-HC-ALC. This also correctly covers the case where
    // setpointAdjust evidence DOES exist (ZS2PL-HC-ALC already carries it), so there is no
    // separate branch for f.setpointAdjust here — it can never demand less than this SKU already
    // provides.
    return 'ZS2PL-HC-ALC';
  }

  // zoneTemp-only gap (CO2 already present via a separate device) — genuine feature evidence
  // exists here (this is not the "nothing revealed" case), so pick the cheapest SKU that is
  // AT LEAST what the zone's other points show, never a default.
  if (f.humidity) {
    // No catalog SKU offers temp + humidity + setpoint-adjust without also bundling CO2, so
    // setpointAdjust evidence on top of humidity still resolves to the HC tier.
    return f.setpointAdjust ? 'ZS2PL-HC-ALC' : 'ZS2-H-ALC';
  }
  if (f.setpointAdjust) return 'ZS2PL-ALC';

  // No evidence of anything beyond temp — cheapest SKU that matches what was actually detected.
  return 'ZS2-ALC';
}

/* ── buildComplianceRows(projId) — spec §8, §3, §5 ─────────────────────────
   Produces the full row list for the Compliance tier from collectASHRAE36Data.
   Returns array of row objects:
   {
     id, building, item, type, equipLabel, qty, sku,
     engReview, noSku, ioOnly,
     unitPrice (from catalog + basis, or null), lineTotal (or null),
     note, phase (1=hardware|2=labor)
   }
   ─────────────────────────────────────────────────────────────────────────── */
// A zone terminal that is a dense room (emIsDenseOccupancyRoom, app/equipment-matrix.js): meeting, conference, program rooms and the like.
// The room CO2 option of Recommended and Compliance holds only these rooms (Matt 2026-11-19). The zone gap groups and sequence counts of
// buildCatalogRows carry how many of their zones are dense, so a priced row can be cut down to its dense share (_pricingDenseOptionalRows).
var PRICING_DENSE_ROOM_CATS = { vav: true, fpb: true, ddvav: true, zone: true };
// The equipment types that serve ONE space. A missing CO2 point on one of these is a wall CO2 sensor in the room (co2_zone); on any other type it is a duct sensor (co2_ahu).
// The one list every CO2 key remap reads (buildCatalogRows, the optional-gap pass, the DCV hardware-readiness count). A fan coil unit serves one space: wall sensor.
var PRICING_ZONE_CO2_CATS = ['vav', 'fpb', 'ddvav', 'zone', 'fcu'];
function _pricingIsDenseZone(eq) {
  return !!(eq && PRICING_DENSE_ROOM_CATS[eq.category] && typeof emIsDenseOccupancyRoom === 'function' && emIsDenseOccupancyRoom(eq.name));
}
function _pricingNoteDenseRoom(holder, eq) {
  if (!_pricingIsDenseZone(eq)) return;
  (holder.denseRooms = holder.denseRooms || []).push(_emSpaceTypeExtractLabel(eq.name) || eq.name);
}

/* ── buildCatalogRows(projId, buildingNames) ────────────────────────────────
   Single row-generation engine (c82cc354 REV 2, Step 1). Produces EVERY
   ASHRAE-36 hardware gap (phase 1) and EVERY applicable sequence-programming
   row (phase 2) for the project — the full catalog. Tiers (Compliance,
   Recommended, Full Scope) are membership FILTERS over this one function's
   output, not separate generators — row ids (hw_…/seq_…) are shared across
   tiers via _baseId so all user state (rowToggles, manualPrices,
   laborOverrides, qtyOverrides, noteOverrides) stays keyed consistently.
   Formerly named buildComplianceRows — byte-identical body, renamed only.

   buildingNames (optional): passed straight through to collectASHRAE36Data's own
   buildingNames filter (fix/ashrae36-cover-scope, 2026-09-25) — the SAME filter that
   scopes d.buildings/d.portfolio for the Generate Report modal's building selection.
   Omitted or empty = every building in the project (unchanged default). Every caller
   that needs the report's selected-building scope (report-engine.js's Audit/Proposal
   cover, callouts, per-building detail, executive summary) must pass its own scoped
   building-name list here rather than filtering buildCatalogRows' OUTPUT a second way —
   see _a36ScopedCatalogRows in report-engine.js, the one place that does this.

   A heating or chilled water plant stored as plumbing / other / controls is classified by name (emPlantCategoryByName,
   inside collectASHRAE36Data) for every caller, so the priced tiers and the reports count the same plants.
   ─────────────────────────────────────────────────────────────────────────── */
// Deliverable E: physical install labor. The one price path for a hardware gap row (required rows in
// buildCatalogRows and beyond-compliance rows in buildOptionalPointRows). Applies to every real
// (non-ioOnly) hardware gap, including noSku/SKU-missing rows, which have no parts price yet but still
// need a device installed once the user enters one (see _pricingComputeTotals's manual-price branch,
// which adds installLaborTotal back in at that point). ioOnly rows are existing controller I/O points,
// not new hardware, so they get 0 install hours/labor.
function _pricingWithInstallLabor(pointKey, ioOnly, unitPrice, lineTotal, count, installHoursMap, installLaborRate) {
  // The supply fan speed point comes with the new supply fan drive (one drive = one priced line, the comment of sfSpeedCmd): no hours of its own (Manager 2026-12-15).
  var hrs = ioOnly
    ? pointKey === 'sfSpeed'
      ? 0
      : /(SP|Setpoint)$/.test(pointKey)
        ? POINT_MAP_HOURS
        : POINT_ADD_HOURS
    : installHoursMap[pointKey] != null
      ? installHoursMap[pointKey]
      : INSTALL_HOURS_FALLBACK_DEFAULT;
  var laborTotal = parseFloat((hrs * count * installLaborRate).toFixed(2));
  var out = {
    installHours: hrs,
    installLaborTotal: laborTotal,
    partsUnitPrice: unitPrice, // raw parts-only unit price, pre-install (kept for the
    partsLineTotal: lineTotal, // optimizer substitution path and for transparency/debug)
    unitPrice: unitPrice != null ? parseFloat((unitPrice + hrs * installLaborRate).toFixed(2)) : null,
    lineTotal: lineTotal != null ? parseFloat((lineTotal + laborTotal).toFixed(2)) : null,
  };
  return out;
}

function buildCatalogRows(projId, buildingNames) {
  if (typeof collectASHRAE36Data !== 'function') return [];
  var ashData = collectASHRAE36Data(projId, null, buildingNames);
  if (!ashData || !ashData.buildings) return [];

  var catalog = sget('en_pricing_catalog', null);
  var cfg = _pricingGetConfig();
  var estimate = _pricingGetEstimate(projId);
  var rows = [];
  var rowIdx = 0;

  // Deliverable E: install-labor inputs — same cfg object every other rate/hours lookup in this
  // function reads, so a Table-Settings edit to either is picked up on the very next render.
  // Unified labor rate (2026-07-28): install labor now prices at the SAME shared hourlyRate as
  // programming labor — no separate installLaborRate source anymore (Matt: "$173/hr for all
  // labor costs not just EM").
  var installHoursMap = cfg.installHoursByPoint || INSTALL_HOURS_BY_POINT_DEFAULT;
  var installLaborRate = cfg.hourlyRate || COST_LABOR_RATE_DEFAULT;

  // Helper: get unit price from catalog for a given SKU and basis
  function getUnitPrice(sku) {
    if (!catalog || !sku) return null;
    return _pricingUnitPriceFor(catalog[sku], cfg);
  }

  // Helper: format equipment label for a group
  function equipLabel(count, catLabel, isBuilding) {
    if (isBuilding) return count + ' building' + (count !== 1 ? 's' : '');
    return count + ' ' + catLabel + (count !== 1 ? 's' : '');
  }

  // --- Phase 1: Hardware gaps ---
  // We need to group by building, then by (pointKey + equipType), NOT per-unit
  // to produce one row per point-type per equipment-type per building.
  // Special rules: oat → de-dup 1 per building; zoneTemp+co2 combo.

  ashData.buildings.forEach(function (bldgData) {
    var bName = bldgData.name;
    // Monitoring-only zone unit exclusion (2026-07-27) — see _pricingIsMonitoringOnlyZoneUnit's
    // header comment for the full rationale/citation. Filtered ONCE, before any row generation, so
    // it applies uniformly to hardware gaps, equipment-count labels, AND sequence-programming rows
    // below (a monitoring-only unit contributes NOTHING to buildCatalogRows' output at all).
    var equipResults = bldgData.equipResults.filter(function (eq) {
      return !_pricingIsMonitoringOnlyZoneUnit(eq);
    });
    // Map: pointKey → { equipType → { count, catLabel, engIds } }
    var hardwareGaps = {}; // pointKey → { equipType, count, catLabel, equipIds }
    var oatDeDupDone = false;
    var oaWetBulbDeDupDone = false;

    // Track per-zone which missing points exist (for combo logic)
    // equipId → set of missing required point keys
    var perEquipMissing = {};

    equipResults.forEach(function (eq) {
      var cat = eq.category;
      var eqId = eq.id;
      var missingKeys = {};
      eq.compliance.missingPoints.forEach(function (mp) {
        missingKeys[mp.categoryKey] = true;
      });
      perEquipMissing[eqId] = { keys: missingKeys, category: cat, name: eq.name };
    });

    // Now accumulate hardware gap rows
    // For oat: only 1 per building regardless of how many AHUs are missing it
    // For zoneTemp + co2 (zone): if both missing on same zone → one ZS2-HC-ALC instead of both
    // For oaWetBulb: 1 per building

    // First pass: accumulate all missing required points per equipment
    equipResults.forEach(function (eq) {
      var cat = eq.category;
      var catLabel = _pricingCatLabel(cat);
      // The units behind each gap row (Manager 2026-12-15, the Itemized List appendix: one row for each unit): the count of every gap before this unit, so the unit adds its own quantity to the
      // gap it raised. Display data only: no count, price or label changes.
      var gapBefore = {};
      Object.keys(hardwareGaps).forEach(function (gk) { gapBefore[gk] = hardwareGaps[gk].count || 0; });
      eq.compliance.missingPoints.forEach(function (mp) {
        var pointKey = mp.categoryKey;
        // P0 FIX (2026-07-27, fix/phase-table-diversity-and-grouping): For co2, distinguish AHU
        // duct CO2 from zone CO2 using category — this remap MUST run before the PRICE_POINT_MAP
        // lookup below. PRICE_POINT_MAP has no bare 'co2' entry (only co2_ahu/co2_zone), so looking
        // up 'co2' directly always returned undefined and hit the `if (!mapEntry) return;` guard
        // before this remap ever ran — every co2 gap on every project silently vanished from every
        // tier (Catalog/Compliance/Full Scope) while DCV programming labor (which reads
        // eq.seqReadiness, a completely separate code path) was still priced, so DCV programming
        // was being sold with zero CO2 hardware ever budgeted for it. On real Client D data: 754 of 899
        // VAV/AHU units are missing co2, 0 CO2 hardware rows existed in any tier before this fix.
        var effectiveKey = pointKey;
        if (pointKey === 'co2') {
          effectiveKey = PRICING_ZONE_CO2_CATS.indexOf(cat) !== -1 ? 'co2_zone' : 'co2_ahu';
        }
        // A required point with no PRICE_POINT_MAP entry is never dropped (Matt 2026-12-15: nothing is silently skipped): it becomes a row
        // that waits for a price (_pricingUnpricedPointEntry, the noSku pattern), so the gap shows in the Cost Estimate.
        var mapEntry = PRICE_POINT_MAP[effectiveKey] || _pricingUnpricedPointEntry(mp);

        // Skip I/O-only here (handled separately for display)
        // Actually include them so we can show the $0 rows

        // oat de-dup: 1 per building
        if (effectiveKey === 'oat') {
          if (oatDeDupDone) return;
          oatDeDupDone = true;
          var key = 'oat__building';
          if (!hardwareGaps[key])
            hardwareGaps[key] = {
              pointKey: effectiveKey,
              equipType: 'building',
              catLabel: 'Building',
              count: 0,
              mapEntry: mapEntry,
            };
          hardwareGaps[key].count = 1;
          return;
        }

        // oaWetBulb de-dup: 1 per building
        if (effectiveKey === 'oaWetBulb') {
          if (oaWetBulbDeDupDone) return;
          oaWetBulbDeDupDone = true;
          var key2 = 'oaWetBulb__building';
          if (!hardwareGaps[key2])
            hardwareGaps[key2] = {
              pointKey: effectiveKey,
              equipType: 'building',
              catLabel: 'Building',
              count: 0,
              mapEntry: mapEntry,
            };
          hardwareGaps[key2].count = 1;
          return;
        }

        // Damper Position Control consolidation (2026-07-27, fix/phase-table-diversity-and-
        // grouping — Matt: "Why would you split up damper position control? Don't do that in
        // these kind of reports and summaries."). oaDampCmd (OA Damper Actuator) and raDampCmd (RA
        // Damper Actuator) are the same physical actuator SKU/price, both needed for one
        // conceptual measure — economizer damper position control on one AHU — but were
        // previously grouped/priced as two separate line items (same as zoneTemp+co2_zone below
        // are merged for the same reason: one retrofit, one line item). Merges into a single
        // 'damperPositionControl' bucket per building+equipType, SUMMING both counts (no dollar
        // change — every physical actuator gap is still counted once) so the report shows "N
        // damper actuators" instead of an "OA Damper Actuator" row and a same-priced "RA Damper
        // Actuator" row side by side.
        if ((effectiveKey === 'oaDampCmd' || effectiveKey === 'raDampCmd') && !_pricingDriveIsPriced(eq, effectiveKey)) {
          // A unit with a damper or economizer point has the actuator: only a controller point, $0 (the one rule _pricingDriveIsPriced).
          var dampIoKey = effectiveKey + '__io__' + cat;
          if (!hardwareGaps[dampIoKey]) {
            hardwareGaps[dampIoKey] = {
              pointKey: effectiveKey,
              equipType: cat,
              catLabel: catLabel,
              count: 0,
              mapEntry: PRICE_POINT_MAP_DRIVE_IO,
            };
          }
          hardwareGaps[dampIoKey].count++;
          return;
        }
        if (effectiveKey === 'oaDampCmd' || effectiveKey === 'raDampCmd') {
          var dampKey = 'damperPositionControl__' + cat;
          if (!hardwareGaps[dampKey]) {
            hardwareGaps[dampKey] = {
              pointKey: 'damperPositionControl',
              equipType: cat,
              catLabel: catLabel,
              count: 0,
              mapEntry: PRICE_POINT_MAP['damperPositionControl'],
            };
          }
          hardwareGaps[dampKey].count++;
          return;
        }

        // co2_zone + zoneTemp combo: if BOTH are missing on the same zone,
        // one combo zone sensor covers both — de-dup qty. Which SKU: fix/zone-sku-from-
        // existing-points (2026-07-28) — derived per zone from the zone's OTHER existing points
        // (_pricingDetectZoneFeatures/_pricingSelectZoneSensorSku above) instead of a single fixed
        // ZS2-HC-ALC default. The grouping key now includes the resolved SKU so zones on the same
        // building+category that detect different feature sets land in separate priced rows.
        if (effectiveKey === 'co2_zone' || effectiveKey === 'zoneTemp') {
          var eqMissing = perEquipMissing[eq.id] ? perEquipMissing[eq.id].keys : {};
          if (effectiveKey === 'co2_zone' && eqMissing['zoneTemp'] && eqMissing['co2']) {
            // Both missing: charge one combo sensor once (covers both), skip separate zoneTemp
            var _comboFeatures = _pricingDetectZoneFeatures(eq);
            var _comboSku = _pricingSelectZoneSensorSku(true, _comboFeatures);
            var comboKey = 'co2_zone__' + cat + '__' + _comboSku;
            if (!hardwareGaps[comboKey]) {
              var _comboBaseEntry = PRICE_POINT_MAP['co2_zone'];
              hardwareGaps[comboKey] = {
                pointKey: 'co2_zone',
                equipType: cat,
                catLabel: catLabel,
                count: 0,
                // Shallow clone: same flags/whyNeeded/g36Section as the base co2_zone mapEntry,
                // defaultSku swapped to the per-zone-detected SKU.
                mapEntry: Object.assign({}, _comboBaseEntry, {
                  defaultSku: _comboSku,
                  note:
                    _comboSku === 'ZS2P-CM-ALC'
                      ? 'Zone Temp/Humidity/CO2/Motion sensor — zone points show an existing occupancy sensor'
                      : _comboBaseEntry.note,
                }),
              };
            }
            hardwareGaps[comboKey].count++;
            _pricingNoteDenseRoom(hardwareGaps[comboKey], eq);
            // Mark zoneTemp as "covered by combo" so we skip it in zoneTemp pass
            if (!hardwareGaps['zoneTemp__' + cat + '__comboed'])
              hardwareGaps['zoneTemp__' + cat + '__comboed'] = { count: 0 };
            hardwareGaps['zoneTemp__' + cat + '__comboed'].count++;
            return;
          }
          // CO2-only gap (zoneTemp already present) — P0 correction (2026-07-28, audit finding):
          // 658 of 685 real zone-side CO2 gaps in the Client D portfolio are this case (temp sensor
          // already installed, only CO2 missing). Before this branch existed, these fell through
          // to the general case below and were priced with the co2_zone COMBO mapEntry
          // (ZS2-HC-ALC, $589.20 contract) — replacing a working temperature sensor to add CO2,
          // a real overcharge (+$150K-ish portfolio-wide vs. pricing the correct part). The catalog
          // already carries the right standalone part for exactly this case (see
          // 'co2_zone_standalone' in PRICE_POINT_MAP, below) — a CO2-only room sensor, no temp
          // sensor replacement.
          if (effectiveKey === 'co2_zone' && !eqMissing['zoneTemp']) {
            var standaloneKey = 'co2_zone_standalone__' + cat;
            if (!hardwareGaps[standaloneKey])
              hardwareGaps[standaloneKey] = {
                pointKey: 'co2_zone_standalone',
                equipType: cat,
                catLabel: catLabel,
                count: 0,
                mapEntry: PRICE_POINT_MAP['co2_zone_standalone'],
              };
            hardwareGaps[standaloneKey].count++;
            _pricingNoteDenseRoom(hardwareGaps[standaloneKey], eq);
            return;
          }
          if (effectiveKey === 'zoneTemp') {
            var eqMissingZ = perEquipMissing[eq.id] ? perEquipMissing[eq.id].keys : {};
            // If co2 is also missing → this zone is handled in the co2_zone pass (combo)
            if (eqMissingZ['co2']) return;
            // Otherwise: standalone zoneTemp gap — CO2 already present via a separate/working
            // device (not being replaced here). fix/zone-sku-from-existing-points (2026-07-28):
            // derive the replacement SKU from the zone's OTHER detected points (humidity,
            // setpoint adjust, occupancy) instead of the fixed ZS2-ALC default.
            var _ztFeatures = _pricingDetectZoneFeatures(eq);
            var _ztSku = _pricingSelectZoneSensorSku(false, _ztFeatures);
            var ztKey = 'zoneTemp__' + cat + '__' + _ztSku;
            if (!hardwareGaps[ztKey]) {
              var _ztBaseEntry = PRICE_POINT_MAP['zoneTemp'];
              hardwareGaps[ztKey] = {
                pointKey: 'zoneTemp',
                equipType: cat,
                catLabel: catLabel,
                count: 0,
                // Shallow clone: same flags/whyNeeded/g36Section(ByCategory) as the base zoneTemp
                // mapEntry, defaultSku swapped to the per-zone-detected SKU.
                mapEntry: Object.assign({}, _ztBaseEntry, { defaultSku: _ztSku }),
              };
            }
            hardwareGaps[ztKey].count++;
            return;
          }
        }

        // Round 5 C5: the supply fan drive is priced only on a single-zone unit with no fan speed reading (a
        // constant-speed fan). A unit that reads its fan speed has the drive; a multiple-zone VAV unit cannot run
        // without one, so a missing speed point there is a controller point only. Both: $0 (own bucket).
        // Round 7 R4: the hot water pump drive follows the same rule (priced only where the plant shows no pump drive point).
        if ((effectiveKey === 'sfSpeedCmd' || effectiveKey === 'hwPumpSpeed') && !_pricingDriveIsPriced(eq, effectiveKey)) {
          var sfIoKey = effectiveKey + '__io__' + cat;
          if (!hardwareGaps[sfIoKey]) {
            hardwareGaps[sfIoKey] = {
              pointKey: effectiveKey,
              equipType: cat,
              catLabel: catLabel,
              count: 0,
              mapEntry: PRICE_POINT_MAP_DRIVE_IO,
            };
          }
          hardwareGaps[sfIoKey].count++;
          return;
        }

        // General case: group by (pointKey + equipType)
        var gKey = effectiveKey + '__' + cat;
        if (!hardwareGaps[gKey]) {
          hardwareGaps[gKey] = {
            pointKey: effectiveKey,
            equipType: cat,
            catLabel: catLabel,
            count: 0,
            mapEntry: mapEntry,
          };
        }
        // A priced pump drive: one per pump on the plant row (compliance.pumpCount, emPumpCount).
        hardwareGaps[gKey].count += effectiveKey === 'hwPumpSpeed' && eq.compliance && eq.compliance.pumpCount > 1 ? eq.compliance.pumpCount : 1;
      });
      Object.keys(hardwareGaps).forEach(function (gk) {
        var gapNow = hardwareGaps[gk];
        var added = (gapNow.count || 0) - (gapBefore[gk] || 0);
        if (added > 0 && gapNow.pointKey) (gapNow.unitQtys = gapNow.unitQtys || []).push({ unit: gapNow.equipType === 'building' ? 'Building' : eq.name || 'Unit', qty: added });
      });
    });

    // Build row objects from accumulated gaps
    var bldgEquipCount = {}; // category → total equip count in building
    equipResults.forEach(function (eq) {
      bldgEquipCount[eq.category] = (bldgEquipCount[eq.category] || 0) + 1;
    });

    Object.keys(hardwareGaps).forEach(function (gKey) {
      // Skip internal "comboed" tracking keys
      if (gKey.indexOf('__comboed') !== -1) return;

      var gap = hardwareGaps[gKey];
      if (gap.count <= 0) return;

      var mapEntry = gap.mapEntry;
      var sku = mapEntry.defaultSku;
      var engReview = mapEntry.flags.indexOf('engReview') !== -1;
      var noSku = mapEntry.flags.indexOf('noSku') !== -1;
      var ioOnly = mapEntry.flags.indexOf('ioOnly') !== -1;

      // Determine type label
      var typeName = _pricingPointType(gap.pointKey, mapEntry);

      // Equipment label — show gap count AND total for context ("1 of 33 FCUs")
      // If gap === total (all units missing the point), use the shorter "N FCUs" form.
      var totalForCat = bldgEquipCount[gap.equipType] || gap.count;
      var eqLabel;
      if (gap.pointKey === 'damperPositionControl') {
        // 2026-07-27: the merged OA+RA damper bucket sums TWO different point keys (one physical
        // actuator each) — its count is an actuator count, not a fraction of equipment in the
        // building, so "N of M [equip]" would misleadingly compare an actuator total against an
        // equipment count (e.g. 2 AHUs each missing both dampers reads as count=4, not "4 of 2
        // AHUs"). State it directly as an actuator count instead.
        eqLabel = gap.count + ' damper actuator' + (gap.count !== 1 ? 's' : '');
      } else if (gap.pointKey === 'hwPumpSpeed' && gap.mapEntry !== PRICE_POINT_MAP_DRIVE_IO) {
        // A priced pump drive counts pumps (one drive per pump), not plants: "2 hot water pumps", never "2 of 1 Hot Water Plant".
        eqLabel = gap.count + ' hot water pump' + (gap.count !== 1 ? 's' : '');
      } else if (gap.equipType === 'building') {
        eqLabel = '1 building';
      } else if (gap.count === totalForCat) {
        eqLabel = gap.count + ' ' + gap.catLabel + (gap.count !== 1 ? 's' : '');
      } else {
        eqLabel = gap.count + ' of ' + totalForCat + ' ' + gap.catLabel + (totalForCat !== 1 ? 's' : '');
      }

      var unitPrice = null;
      var lineTotal = null;
      if (ioOnly) {
        unitPrice = 0;
        lineTotal = 0;
      } else if (!noSku && sku) {
        unitPrice = getUnitPrice(sku);
        if (unitPrice !== null) {
          lineTotal = parseFloat((unitPrice * gap.count).toFixed(2));
        }
      } else if (noSku && mapEntry.coverPrice != null) {
        // covering estimate, Manager 2026-11-14, Matt: estimated guess that will cover us
        unitPrice = mapEntry.coverPrice;
        lineTotal = parseFloat((unitPrice * gap.count).toFixed(2));
      }

      var _inst = _pricingWithInstallLabor(gap.pointKey, ioOnly, unitPrice, lineTotal, gap.count, installHoursMap, installLaborRate);
      var _installHrsPerUnit = _inst.installHours;
      var _installLaborTotal = _inst.installLaborTotal;
      var _partsUnitPrice = _inst.partsUnitPrice;
      var _partsLineTotal = _inst.partsLineTotal;
      unitPrice = _inst.unitPrice;
      lineTotal = _inst.lineTotal;

      // Stamp list/net/contractPrice for the three-column display (FIX 2)
      var _catEntry = catalog && sku ? catalog[sku] : null;
      var _listPrice = _catEntry && _catEntry.list != null ? _catEntry.list : null;
      var _netPrice = _catEntry && _catEntry.net != null ? _catEntry.net : null;
      var _contractPrice = _pricingUnitPriceFor(_catEntry, { priceBasis: 'contract' });

      rows.push({
        id: 'hw_' + bName + '_' + gKey + '_' + rowIdx++,
        building: bName,
        // category (fix/per-building-sensor-reconcile, 2026-07-29): gap.equipType is already
        // computed above for every hardware-gap group (the raw category key, e.g. 'vav', or
        // 'building' for the oat/oaWetBulb building-wide dedup rows) — was never stamped onto
        // the row itself. Report-side per-building/per-category reconciliation (Per-Building
        // Detail summary table, app/report-engine.js _pushCatSummaryRow) needs it to filter
        // buildCatalogRows down to "priced qty for THIS building's THIS category," the same
        // buildCatalogRows-derived pattern commit 2cd25a7 established for the cover page.
        // Purely additive — no existing consumer reads this key, so no behavior change to
        // qty/price/lineTotal for any tier.
        category: gap.equipType,
        item: mapEntry.label || _pricingPointLabel(gap.pointKey),
        type: typeName,
        equipment: eqLabel,
        qty: gap.count,
        sku: sku || null,
        engReview: engReview,
        noSku: noSku,
        priceNeeded: mapEntry.priceNeeded === true, // a required point with no PRICE_POINT_MAP entry: shown, flagged, no price yet
        ioOnly: ioOnly,
        coveredByDevice: ioOnly && gap.pointKey === 'sfSpeed', // the speed point comes with the new drive: no line of its own (the Itemized List skips it)
        unitPrice: unitPrice, // parts + install (Deliverable E)
        partsUnitPrice: _partsUnitPrice, // raw parts-only, pre-install
        partsLineTotal: _partsLineTotal, // raw parts-only, pre-install
        installHours: _installHrsPerUnit,
        installLaborRate: installLaborRate,
        installLaborTotal: _installLaborTotal,
        listPrice: _listPrice,
        netPrice: _netPrice,
        contractPrice: _contractPrice,
        lineTotal: lineTotal, // parts + install (Deliverable E)
        note: mapEntry.note || '',
        whyNeeded: mapEntry.whyNeeded || '',
        whyNotHardware: mapEntry.whyNotHardware || '',
        g36Section:
          (mapEntry.g36SectionByCategory && mapEntry.g36SectionByCategory[gap.equipType]) || mapEntry.g36Section || '',
        phase: 1,
        _pointKey: gap.pointKey, // Fix 2: store resolved point key for reliable optimizer skip/class lookup
        // Zone CO2 gap rows: which of the rooms of this row are dense rooms (see _pricingNoteDenseRoom). Absent on every other row.
        _denseQty: gap.denseRooms ? gap.denseRooms.length : undefined,
        _denseRooms: gap.denseRooms ? gap.denseRooms.slice() : undefined,
        unitQtys: gap.unitQtys || [], // [{ unit, qty }]: the units that raise this gap (the Itemized List appendix)
      });
    });

    // --- Phase 2: Sequence labor rows ---
    // Count non-'na' blocked/partial sequences per key across all equipment in this building
    // Track blocked vs partial breakdown for Qty clarity (FIX 3)
    //
    // 2026-07-28 (fix/roi-no-hardware-first-per-unit) — per Matt: "we really should be
    // prioritizing sequences that don't require installing sensors first" (this REVISES the
    // earlier DCV priority-bonus direction, not the priorityBonus value itself — see
    // SEQUENCE_SAVINGS_IMPACT.demandCtrl's comment). Root cause this fixes: cost tier used to be
    // decided per BUILDING (see the old buildRecommendedRows comment this replaced) — a building
    // with 25 AHUs on an `ahu_dsp_reset` opportunity, 18 of which already have the duct static
    // pressure sensor and 7 of which don't, scored the ENTIRE 25-unit row at the expensive tier,
    // ranking 18 programming-only units as if they needed hardware. Every blocked/partial
    // instance is now classified per EQUIPMENT UNIT (using the same per-unit missingPoints data
    // already gathered above as `perEquipMissing`) into 'ready' (every SEQUENCE_BLOCKING_SENSORS
    // key for this seqKey is already present on THIS unit — programming-only) or 'gap' (this
    // unit is still missing at least one blocking sensor — hardware install required). Two
    // counters per group so the row-generation loop below can emit up to two rows per seqKey
    // instead of one row that silently mixes both groups' cost tiers. Sequences with no blocking
    // sensors at all (SEQUENCE_BLOCKING_SENSORS[seqKey] === []) always land in 'ready' — same as
    // the old effectiveCostTier=1 shortcut for those.
    var seqCounts = {}; // seqKey → { ready: n, gap: n } — count of blocked/partial instances per hw-readiness group
    var seqBlocked = {}; // seqKey → { ready: n, gap: n } — count of blocked-only instances
    var seqPartial = {}; // seqKey → { ready: n, gap: n } — count of partial-only instances
    var seqApplicable = {}; // seqKey → count of non-'na' instances (denominator, both groups combined)
    var seqDense = {}; // seqKey → { ready: n, gap: n } — how many of those instances are dense rooms (_pricingIsDenseZone)

    var seqUnits = {}; // seqKey -> group -> the names of the units counted in the row (the Itemized List appendix; display only)
    function _bumpSeqGroupCount(map, seqKey, group) {
      if (!map[seqKey]) map[seqKey] = { ready: 0, gap: 0 };
      map[seqKey][group]++;
    }

    // seqCatCounts (fix/per-building-sensor-reconcile, 2026-07-29): seqKey -> group -> category
    // -> count. A single seqKey (e.g. vav_dcv) can apply to several zone categories at once
    // (EM_SEQUENCE_DEFS.equipTypes, e.g. ['vav','fpb','ddvav']), so the seqCounts/seqBlocked/
    // seqPartial totals above are already a cross-category sum for the building. The
    // Per-Building Detail report table (app/report-engine.js _pushCatSummaryRow) prints ONE
    // "Sequences to Program" cell PER equipment category, so it needs the same total broken back
    // out by eq.category — which is already available in this exact loop below (per contributing
    // unit) and is captured here with zero effect on qty/lineTotal/pricing; report-only metadata,
    // stamped onto each row as `categoryQty` after the loop.
    var seqCatCounts = {};
    function _bumpSeqCatCount(seqKey, group, cat) {
      if (!seqCatCounts[seqKey]) seqCatCounts[seqKey] = { ready: {}, gap: {} };
      seqCatCounts[seqKey][group][cat] = (seqCatCounts[seqKey][group][cat] || 0) + 1;
    }

    // 2026-07-27: uses the SAME filtered `equipResults` as the hardware-gap pass above, so a
    // monitoring-only unit (excluded above) never contributes sequence-programming labor either —
    // e.g. it can no longer be counted as a vav_dcv/DCV-programming "blocked/partial" instance,
    // which is exactly the outcome that would otherwise price DCV programming with no zone
    // control path to act on it.
    equipResults.forEach(function (eq) {
      if (!eq.seqReadiness) return;
      var eqMissing = (perEquipMissing[eq.id] && perEquipMissing[eq.id].keys) || {};
      Object.keys(eq.seqReadiness).forEach(function (seqKey) {
        var entry = eq.seqReadiness[seqKey];
        if (entry.status === 'na') return;
        // Count all non-na as applicable (denominator)
        seqApplicable[seqKey] = (seqApplicable[seqKey] || 0) + 1;
        if (entry.status !== 'blocked' && entry.status !== 'partial') return;

        // Per-UNIT hardware-readiness classification — see header comment above. `eqMissing`
        // stores the RAW mp.categoryKey (pre co2_ahu/co2_zone remap), so co2_ahu/co2_zone
        // blocking keys need the same category-based remap buildCatalogRows' hardware-gap pass
        // applies, checked against this unit's own category (not the building's).
        var blocking = SEQUENCE_BLOCKING_SENSORS[seqKey] || [];
        var needsHw = blocking.some(function (sk) {
          if (sk === 'co2_ahu' || sk === 'co2_zone') {
            var isZoneCat = PRICING_ZONE_CO2_CATS.indexOf(eq.category) !== -1;
            if ((sk === 'co2_zone') !== isZoneCat) return false; // wrong category for this blocking key
            return !!eqMissing.co2;
          }
          // The fan drive blocks only where it is a priced device (single-zone unit, no fan speed reading); elsewhere
          // the missing speed command is a $0 controller point and the sequence is programming only (round 5 C5).
          if ((sk === 'sfSpeedCmd' || sk === 'hwPumpSpeed' || sk === 'oaDampCmd' || sk === 'raDampCmd') && !_pricingDriveIsPriced(eq, sk)) return false;
          return !!eqMissing[sk];
        });
        var group = needsHw ? 'gap' : 'ready';

        _bumpSeqGroupCount(seqCounts, seqKey, group);
        ((seqUnits[seqKey] = seqUnits[seqKey] || { ready: [], gap: [] })[group]).push(eq.name || 'Unit');
        if (_pricingIsDenseZone(eq)) _bumpSeqGroupCount(seqDense, seqKey, group);
        if (entry.status === 'blocked') _bumpSeqGroupCount(seqBlocked, seqKey, group);
        else _bumpSeqGroupCount(seqPartial, seqKey, group);
        _bumpSeqCatCount(seqKey, group, eq.category);
      });
    });

    var cfg2 = _pricingGetConfig();
    var perSeqHours = cfg2.perSequenceHours || COST_PER_SEQ_HOURS_DEFAULT;
    var hourlyRate = cfg2.hourlyRate || COST_LABOR_RATE_DEFAULT;

    // Use EM_SEQUENCE_DEFS for labels if available
    var seqLabels = {};
    if (typeof EM_SEQUENCE_DEFS !== 'undefined') {
      EM_SEQUENCE_DEFS.forEach(function (sd) {
        seqLabels[sd.key] = sd.label;
      });
    }

    // 2026-07-28 (fix/roi-no-hardware-first-per-unit): up to TWO rows per seqKey now — one per
    // hw-readiness group (see counting pass above) — instead of one row mixing both groups. Total
    // labor $ for a seqKey is unchanged (ready-count + gap-count === the old single count), only
    // the split changes; each split row carries its own group's blocked/partial breakdown and a
    // new `_hwGroup` field ('ready' | 'gap') consumed by buildRecommendedRows (cost-tier stamping)
    // and _pricingPairHwSeq (hardware claiming — a 'ready' row never claims a hardware gap row).
    Object.keys(seqCounts).forEach(function (seqKey) {
      ['ready', 'gap'].forEach(function (group) {
        var count = seqCounts[seqKey][group];
        if (!count || count <= 0) return;
        var hrs = perSeqHours[seqKey] != null ? perSeqHours[seqKey] : 2.0;
        var label = seqLabels[seqKey] || seqKey;
        // 2026-09-30: the ' (Occupancy Sensor Programming)' suffix is gone. The two ventilation
        // sequence labels already end in their own qualifier ("(Air Handling Units)" / "(Zone
        // Terminals)"), so the suffix printed a second parenthesis on the same label.
        var lineHours = count * hrs;
        var lineTotal = parseFloat((lineHours * hourlyRate).toFixed(2));

        // FIX 3: Equipment label — show "N of M [type]" or "N [type]" if all applicable
        var applicable = seqApplicable[seqKey] || count;
        var seqTypeLabel = label;
        var eqLabel2;
        if (count === applicable) {
          eqLabel2 = count + ' ' + seqTypeLabel + (count !== 1 ? 's' : '');
        } else {
          eqLabel2 = count + ' of ' + applicable + ' ' + seqTypeLabel + (applicable !== 1 ? 's' : '');
        }

        // Item 5a317ac7: blocked/partial breakdown folded into Equipment label (not Note).
        // hrs × $rate/hr was redundant with col 9 (hours spinner) and is removed entirely.
        var blockedN = (seqBlocked[seqKey] && seqBlocked[seqKey][group]) || 0;
        var partialN = (seqPartial[seqKey] && seqPartial[seqKey][group]) || 0;
        var statusBreakdown = '';
        if (blockedN > 0 && partialN > 0) {
          statusBreakdown = ' (' + blockedN + ' blocked, ' + partialN + ' partial)';
        } else if (blockedN > 0) {
          statusBreakdown = ' (' + blockedN + ' blocked)';
        } else if (partialN > 0) {
          statusBreakdown = ' (' + partialN + ' partial)';
        }

        rows.push({
          id: 'seq_' + bName + '_' + seqKey + '_' + group + '_' + rowIdx++,
          building: bName,
          item: label,
          type: 'Sequence',
          equipment: eqLabel2 + statusBreakdown,
          qty: count,
          // categoryQty (fix/per-building-sensor-reconcile, 2026-07-29): {category -> count} for
          // THIS seqKey+group row, taken verbatim from seqCatCounts (see counting-loop comment
          // above). Report-only breakdown of `qty` by equipment category — sums back to qty,
          // never affects pricing. Shallow-copied since seqCatCounts is a per-building loop
          // variable that keeps accumulating for later seqKeys in this same forEach.
          categoryQty: Object.assign({}, (seqCatCounts[seqKey] && seqCatCounts[seqKey][group]) || {}),
          sku: null,
          engReview: false,
          noSku: false,
          ioOnly: false,
          unitPrice: parseFloat((hrs * hourlyRate).toFixed(2)),
          listPrice: null,
          netPrice: null,
          contractPrice: null,
          lineTotal: lineTotal,
          note: '', // phase-2 rows have no static note; free-text override via est.noteOverrides
          phase: 2,
          seqKey: seqKey,
          hrsPerUnit: hrs,
          _hwGroup: group,
          _denseQty: seqDense[seqKey] && seqDense[seqKey][group] ? seqDense[seqKey][group] : undefined, // zones of this row that are dense rooms
          unitNames: ((seqUnits[seqKey] && seqUnits[seqKey][group]) || []).slice(), // the units of the row, one name each (the Itemized List appendix)
        });
      });
    });
  });

  return rows;
}

/* No sensor investigation or offline unit check rows (Manager 2026-12-15): they are not an opportunity of the sent Audit Report, and the proposal matches the Audit. */

/* ── buildTerminalStandardRows(projId, buildingNames) ──
   The Audit Report recommends upgrading the terminal unit programs to the Control Service Company standard terminal unit sequence where the
   programs it read are below it. ONE priced line per library: its terminal units (report-engine.js _a36TerminalStandardPlan, the one count)
   x TERMINAL_STANDARD_HOURS_PER_BOX x the project hourly rate. In Recommended and Full Scope. [] when no library has the opportunity. */
function buildTerminalStandardRows(projId, buildingNames) {
  if (typeof collectASHRAE36Data !== 'function' || typeof _a36TerminalStandardPlan !== 'function') return [];
  var ashData = collectASHRAE36Data(projId, null, buildingNames);
  if (!ashData || !ashData.buildings) return [];
  var plan = _a36TerminalStandardPlan(ashData);
  if (!(plan.boxes > 0)) return [];
  var hourlyRate = _pricingGetConfig().hourlyRate || COST_LABOR_RATE_DEFAULT;
  return plan.libs.map(function (lb) {
    var hours = TERMINAL_STANDARD_HOURS_PER_BOX * lb.boxes;
    return {
      id: 'tstd_' + lb.name,
      building: lb.name,
      item: 'Terminal Unit Program Upgrade',
      type: 'Programming',
      equipment: lb.boxes + ' zone terminal unit' + (lb.boxes !== 1 ? 's' : ''),
      qty: lb.boxes,
      sku: null,
      engReview: false,
      noSku: false,
      ioOnly: false,
      unitPrice: TERMINAL_STANDARD_HOURS_PER_BOX * hourlyRate,
      listPrice: null,
      netPrice: null,
      contractPrice: null,
      lineTotal: parseFloat((hours * hourlyRate).toFixed(2)),
      note: 'Upgrade the programs of the zone terminal units to the Control Service Company standard terminal unit sequence.',
      phase: 2,
      hrsPerUnit: TERMINAL_STANDARD_HOURS_PER_BOX,
      isTerminalStandard: true,
      oppKey: 'terminalStandard',
      unitNames: (lb.units || []).slice(), // every terminal unit of the library, one name each (the Itemized List appendix)
    };
  });
}

/* ── buildOpportunityLaborRows(projId, buildingNames) ──
   The priced line of every opportunity that had none (Matt 2026-11-18: 1 opportunity = 1 line in the cost estimate): a manual override to
   release, the exterior lighting photocell, the interior lighting occupancy sensors and the building power meter.
   One row per opportunity of the findings model (report-engine.js _a36OpportunityList, the one list), with the constants at the top of this
   file. Labor at the project hourly rate. In Recommended and Full Scope (not Compliance: none of these is an ASHRAE 36 requirement). */
function buildOpportunityLaborRows(projId, buildingNames) {
  if (typeof collectASHRAE36Data !== 'function' || typeof _a36OpportunityList !== 'function') return [];
  var ashData = collectASHRAE36Data(projId, null, buildingNames);
  if (!ashData || !ashData.buildings) return [];
  var rate = _pricingGetConfig().hourlyRate || COST_LABOR_RATE_DEFAULT;
  var rows = [];
  function labor(f, qty, hours, equipment, note) {
    var hrsPerUnit = hours / qty;
    rows.push({
      id: 'opp_' + f.key + '_' + f.bName,
      building: f.bName,
      item: f.label,
      type: 'Programming',
      equipment: equipment,
      qty: qty,
      sku: null,
      engReview: false,
      noSku: false,
      ioOnly: false,
      unitPrice: hrsPerUnit * rate,
      listPrice: null,
      netPrice: null,
      contractPrice: null,
      lineTotal: parseFloat((hours * rate).toFixed(2)),
      note: note,
      phase: 2,
      hrsPerUnit: hrsPerUnit,
      oppKey: f.key,
      unitNames: (f.affected || []).slice(), // the units of the opportunity (the Itemized List appendix)
    });
  }
  function device(f, qty, material, hours, equipment, note, deviceLabel, fixedPrice) {
    var install = parseFloat((hours * qty * rate).toFixed(2));
    var parts = parseFloat((material * qty).toFixed(2));
    rows.push({
      id: 'opp_' + f.key + '_' + f.bName,
      building: f.bName,
      item: f.label,
      type: 'Device',
      equipment: equipment,
      qty: qty,
      sku: null,
      engReview: false,
      noSku: false,
      ioOnly: false,
      unitPrice: parseFloat((material + hours * rate).toFixed(2)),
      partsUnitPrice: material,
      partsLineTotal: parts,
      installHours: hours,
      installLaborRate: rate,
      installLaborTotal: install,
      listPrice: null,
      netPrice: null,
      contractPrice: null,
      lineTotal: parseFloat((parts + install).toFixed(2)),
      note: note,
      phase: 1,
      oppKey: f.key,
      unitNames: (f.affected || []).slice(), // the units of the opportunity (the Itemized List appendix)
      deviceLabel: deviceLabel, // the plain name of the device in the lines of the Service Proposal
      fixedPrice: !!fixedPrice, // true = all-in price per unit that no workbook markup or share changes (see _pricingComputeTotals)
    });
  }
  function plural(n, word) {
    return n + ' ' + word + (n !== 1 ? 's' : '');
  }
  _a36OpportunityList(ashData).forEach(function (f) {
    if (typeof A36_DET_OVERRIDE_KEYS !== 'undefined' && A36_DET_OVERRIDE_KEYS.indexOf(f.key) > -1) {
      // One release for each place that holds the override (f.units = the units of the finding that hold it: RTU-1 and RTU-2 = 2 releases).
      var nHeld = Math.max(f.units || 0, 1);
      labor(f, nHeld, OVERRIDE_RELEASE_HOURS * nHeld, plural(nHeld, 'manual override'), 'Release the manual override so the reset runs.');
    } else if (f.key === 'disabledSequences') {
      var nDis = Math.max(f.disabledCount || 1, 1);
      labor(f, nDis, DISABLED_SEQUENCE_HOURS_EACH * nDis, plural(nDis, 'disabled sequence'), 'Enable the disabled sequences of the control program.');
      rows[rows.length - 1].disabledQty = nDis;
      rows[rows.length - 1].econDisabledQty = Math.min(f.disabledEconCount || 0, nDis); // the disabled economizers: the estimate of the economizer (msEconomizer) applies to them
    } else if (f.key === 'lightingPhotocell') {
      device(f, 1, PHOTOCELL_MATERIAL_PRICE, PHOTOCELL_HOURS, '1 photocell', 'Photocell for the exterior lighting.', 'Exterior Lighting Photocells');
    } else if (f.key === 'lightingOccupancy') {
      var n = Math.max(f.units || 0, 1);
      device(f, n, OCCUPANCY_SENSOR_MATERIAL_PRICE, OCCUPANCY_SENSOR_HOURS, plural(n, 'interior lighting unit'), 'Occupancy sensor for each interior lighting unit.', 'Occupancy Sensors for Interior Lighting');
    } else if (f.key === 'powerMeter') {
      device(f, 1, POWER_METER_PRICE, 0, '1 power meter', 'Building power meter on the building automation system.', 'Building Power Meters', true);
    } else if (f.key === 'zoneSetpoints') {
      var nZones = Math.max(f.units || 0, 1);
      labor(f, nZones, ZONE_SETPOINT_HOURS_EACH * nZones, plural(nZones, 'zone'), 'Set the zone setpoints to the Control Service Company standard setpoints.');
    } else if (f.key === 'schedules') {
      var nSched = Math.max((f.affected || []).length, f.units || 0, 1); // the units that the Audit lists (Lenexa: FCU-1 and EF-1 = 2), Manager 2026-12-15
      labor(f, nSched, SCHEDULE_HOURS_EACH * nSched, plural(nSched, 'scheduled unit'), 'Set the occupied schedule of each unit to the Control Service Company standard schedule.');
    } else if (f.key === 'lightingSchedule') {
      // Matt 2026-12-18 (C-2026-12-17-1): the lighting units with a control point and no schedule point get a schedule, the same half hour for each unit as the occupied schedule lines above (SCHEDULE_HOURS_EACH, v452).
      var nLight = Math.max((f.affected || []).length, f.units || 0, 1); // skip-ok: a finding with no affected list still prices one lighting unit (minimum 1)
      labor(f, nLight, SCHEDULE_HOURS_EACH * nLight, plural(nLight, 'lighting unit'), 'Add the occupied schedule of each lighting unit to the building automation system.');
    }
  });
  return rows;
}

/* ── buildSensorCheckRows(projId, buildingNames) ──
   Matt 2026-12-18 (decision C-2026-12-17-1, "Check, labor only"): one labor line for each out-of-range sensor reading the Audit lists as a reported
   deficiency (finding kind 'deficiency', the Facility Audit list; an offline unit is no finding). SENSOR_CHECK_HOURS_EACH hour for each sensor at the project
   hourly rate, no part cost. The row carries the label of the finding (oppLabel), so _pricingRowOpportunity maps it to the type the Audit numbers for that
   reading and the Proposal names the same type. In every option (Compliance, Recommended and Full Scope). The replacement of a failed sensor is the optional line of buildSensorReplacementRows. */
function buildSensorCheckRows(projId, buildingNames) {
  if (typeof collectASHRAE36Data !== 'function' || typeof _a36OpportunityList !== 'function') return [];
  var ashData = collectASHRAE36Data(projId, null, buildingNames);
  if (!ashData || !ashData.buildings) return [];
  var rate = _pricingGetConfig().hourlyRate || COST_LABOR_RATE_DEFAULT;
  var rows = [];
  _a36OpportunityList(ashData).forEach(function (f) {
    if (f.kind !== 'deficiency') return; // skip-ok: only deficiencies get a check or replacement line; every other finding has its own line
    var qty = Math.max((f.affected || []).length, 1); // skip-ok: a deficiency that names no sensor still gets one line, quantity 1
    rows.push({
      id: 'opp_sensorcheck_' + f.bName + '_' + (f.affected || []).join('+') + '_' + f.label, // skip-ok: no named sensor: the id has no sensor part; the building and label keep it unique
      building: f.bName,
      item: SENSOR_CHECK_LABEL,
      type: 'Check (labor)',
      equipment: qty + ' sensor' + (qty !== 1 ? 's' : '') + ': ' + (f.observed || f.label),
      qty: qty,
      sku: null,
      engReview: false,
      noSku: false,
      ioOnly: false,
      unitPrice: SENSOR_CHECK_HOURS_EACH * rate,
      listPrice: null,
      netPrice: null,
      contractPrice: null,
      lineTotal: parseFloat((qty * SENSOR_CHECK_HOURS_EACH * rate).toFixed(2)),
      note: 'Check the sensor that reads out of range. A failed sensor is priced after the check.',
      phase: 2,
      hrsPerUnit: SENSOR_CHECK_HOURS_EACH,
      oppKey: f.key,
      oppLabel: f.label, // the Audit type of a deficiency is its issue text: the line belongs to the finding with this label
      isSensorCheck: true,
      unitNames: (f.affected || []).slice(), // skip-ok: no named sensor: the line shows no sensor names
    });
  });
  return rows;
}

/* ── _pricingSensorReplacementKey(f) ── the PRICE_POINT_MAP key of the sensor a reported deficiency (Audit finding kind 'deficiency') reads, from the sensor named in its issue text
   and the equipment type of the unit; null when the sensor has no catalog part (the line is then flagged "Price needed"). The CO2 keys follow the Audit alias (zone sensor on a zone terminal, duct sensor elsewhere). */
function _pricingSensorReplacementKey(f) {
  var text = String(f.label || '');
  if (/carbon dioxide|co2/i.test(text)) return typeof _a36DetGapKey === 'function' ? _a36DetGapKey({ category: f.category }, 'co2', {}) : 'co2_ahu'; // the Audit alias: a zone terminal reads a zone sensor, any other unit a duct sensor (zone temperature present: standalone CO2)
  if (/relative humidity|humidity/i.test(text)) return /outside air|outdoor/i.test((f.affected || []).join(' ')) ? 'oaWetBulb' : null; // skip-ok: no affected list: it is not an outdoor humidity sensor, so no replacement key (null)
  if (/airflow/i.test(text)) return 'discFlow';
  if (/zone (air )?temp/i.test(text)) return 'zoneTemp';
  return null;
}

/* ── buildSensorReplacementRows(projId, buildingNames) ──
   Matt 2026-12-18: "If you don't know that something is actually wrong then you should always price it as a check and maybe optional replacement cost." The OPTIONAL
   replacement of the sensors that buildSensorCheckRows checks: one row for each reported deficiency, the catalog part of the sensor (contract price, the same
   _pricingUnitPriceFor as every device row) and its install hours (the same _pricingWithInstallLabor). A sensor with no catalog part or no catalog price is a row flagged
   priceNeeded with no price (never $0, never dropped). These rows are in NO option: _pricingOptionalSensorReplacement prices them on their own. */
function buildSensorReplacementRows(projId, buildingNames) {
  if (typeof collectASHRAE36Data !== 'function' || typeof _a36OpportunityList !== 'function') return [];
  var ashData = collectASHRAE36Data(projId, null, buildingNames);
  if (!ashData || !ashData.buildings) return [];
  var catalog = sget('en_pricing_catalog', null);
  var cfg = _pricingGetConfig();
  var installHoursMap = cfg.installHoursByPoint || INSTALL_HOURS_BY_POINT_DEFAULT;
  var rate = cfg.hourlyRate || COST_LABOR_RATE_DEFAULT;
  var rows = [];
  _a36OpportunityList(ashData).forEach(function (f) {
    if (f.kind !== 'deficiency') return; // skip-ok: only deficiencies get a check or replacement line; every other finding has its own line
    var qty = Math.max((f.affected || []).length, 1); // skip-ok: a deficiency that names no sensor still gets one line, quantity 1
    var key = _pricingSensorReplacementKey(f);
    var entry = key ? PRICE_POINT_MAP[key] : null;
    var sku = entry ? entry.defaultSku : null;
    var catEntry = catalog && sku ? catalog[sku] : null;
    var part = catEntry ? _pricingUnitPriceFor(catEntry, cfg) : null;
    var priced = part !== null && part !== undefined;
    var inst = _pricingWithInstallLabor(key || '', false, priced ? part : null, priced ? parseFloat((part * qty).toFixed(2)) : null, qty, installHoursMap, rate);
    rows.push({
      id: 'opt_sensrep_' + f.bName + '_' + (f.affected || []).join('+') + '_' + f.label, // skip-ok: no named sensor: the id has no sensor part; the building and label keep it unique
      building: f.bName,
      category: f.category,
      item: key === 'discFlow' || key === 'primaryFlow' ? CONTROLLER_REPLACEMENT_LABEL : SENSOR_REPLACEMENT_LABEL, // the airflow sensor is built into the zone controller: the label names the part priced
      type: 'Device',
      equipment: qty + ' sensor' + (qty !== 1 ? 's' : '') + ': ' + (f.observed || f.label),
      qty: qty,
      sku: sku || null,
      engReview: !!(entry && entry.flags && entry.flags.indexOf('engReview') !== -1),
      noSku: false,
      priceNeeded: !priced,
      ioOnly: false,
      unitPrice: inst.unitPrice,
      partsUnitPrice: inst.partsUnitPrice,
      partsLineTotal: inst.partsLineTotal,
      installHours: inst.installHours,
      installLaborRate: rate,
      installLaborTotal: inst.installLaborTotal,
      listPrice: catEntry && catEntry.list != null ? catEntry.list : null,
      netPrice: catEntry && catEntry.net != null ? catEntry.net : null,
      contractPrice: catEntry ? _pricingUnitPriceFor(catEntry, { priceBasis: 'contract' }) : null,
      lineTotal: inst.lineTotal,
      note: 'Replace the sensor only if the check finds it failed.',
      phase: 1,
      _pointKey: key || '',
      isSensorReplacement: true,
      unitNames: (f.affected || []).slice(), // skip-ok: no named sensor: the line shows no sensor names
    });
  });
  return rows;
}

/* ── _pricingOptionalSensorReplacement(projId, estimate) ── the optional section "Sensor replacement": the rows of buildSensorReplacementRows priced on their own with the same
   method as the options (_pricingComputeTotals: hourly, or workbook with overhead and profit). NOT in any option total. { label, rows, totals }; rows [] when the audit holds no reported deficiency. */
function _pricingOptionalSensorReplacement(projId, estimate) {
  var rows = buildSensorReplacementRows(projId);
  return { label: SENSOR_REPLACEMENT_LABEL, rows: rows, totals: rows.length ? _pricingComputeTotals(rows, estimate, projId) : null };
}

/* ── _pricingUnpricedItems(projId) ── Matt 2026-12-18: "Price needed ... in the Service Proposal is never acceptable, that kind of information needs to be in the site and pointed out to the user before they generate the
   Service Proposal." EVERY included row of any phase, in every option and in the optional sections, that has no resolved price (the pendingRows of _pricingComputeTotals, the one rule: no catalog part, no catalog price,
   no typed price). With no price catalog imported the list is the one item "No price catalog imported". Each item once, with the options that hold it. The Generate dialog lists them and keeps Generate off until each is priced in the site or turned off.
   Returns [{ id, item, building, unit, options: [label] }]. */
function _pricingUnpricedItems(projId) {
  var sd = _pricingComputeSummaryData(projId, _pricingGetEstimate(projId));
  var byId = {};
  var out = [];
  var firstTotals = sd.tierTotals.compliance || sd.tierTotals.recommended || sd.tierTotals['full-scope'];
  if (firstTotals && firstTotals.noCatalog) return [{ id: 'no-price-catalog', item: 'No price catalog imported', building: '', unit: '', options: ['All options'] }]; // no catalog: no part has a price; import it on the Cost Estimate tab
  function add(rows, label) {
    (rows || []).forEach(function (r) {
      var id = r._baseId || r.id;
      if (!byId[id]) {
        byId[id] = { id: id, item: r.item || r._pointKey || r.seqKey || 'Item', building: r.building || '', unit: (r.unitNames && r.unitNames.length ? r.unitNames.join(', ') : r.equipment) || '', options: [] };
        out.push(byId[id]);
      }
      if (byId[id].options.indexOf(label) === -1) byId[id].options.push(label);
    });
  }
  [['compliance', 'Compliance'], ['recommended', 'Recommended'], ['full-scope', 'Full Scope']].forEach(function (t) {
    add(sd.tierTotals[t[0]] && sd.tierTotals[t[0]].pendingRows, t[1]);
    var opt = sd.optional && sd.optional[t[0]];
    add(opt && opt.totals && opt.totals.pendingRows, 'Optional room CO2 sensors, ' + t[1]);
  });
  add(sd.optionalSensorReplacement && sd.optionalSensorReplacement.totals && sd.optionalSensorReplacement.totals.pendingRows, 'Optional sensor replacement');
  return out;
}

/* ── _pricingOptionalSensorReplacementHTML(projId, section) ── the section of the Cost Estimate tab under the options (not in the totals above). '' when it has no rows. */
function _pricingOptionalSensorReplacementHTML(projId, section) {
  var sec = section || _pricingComputeSummaryData(projId, _pricingGetEstimate(projId)).optionalSensorReplacement; // the kept summary: no second audit build per draw
  if (!sec || !sec.rows.length) return '';
  var th = 'background:var(--s1);color:var(--text2);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;padding:8px 10px;white-space:nowrap;border-right:1px solid var(--border);border-bottom:1px solid var(--border2);';
  var td = 'padding:6px 10px;border-right:1px solid var(--border);border-bottom:1px solid var(--border);font-size:11px;font-variant-numeric:tabular-nums;max-width:340px;';
  var tf = 'padding:6px 10px;background:var(--s1);font-weight:700;border-top:2px solid var(--border2);border-right:1px solid var(--border);font-variant-numeric:tabular-nums;white-space:nowrap;';
  var body = sec.rows
    .map(function (r) {
      return (
        '<tr><td style="' + td + '">' + _escHtml(r.building) + '</td><td style="' + td + '">' + _escHtml(r.equipment) + '</td>' +
        '<td style="' + td + 'text-align:right">' + (r.qty || 0) + '</td>' +
        '<td style="' + td + 'text-align:right">' + (r.lineTotal === null || r.lineTotal === undefined ? 'Price needed' : _pricingFmt(r.lineTotal)) + '</td></tr>'
      );
    })
    .join('');
  var t = sec.totals;
  var pending = t && t.pendingPriceCount ? ' (' + t.pendingPriceCount + ' price needed)' : '';
  return (
    '<div id="pricing-optional-sensor-replacement-' + projId + '" style="flex-shrink:0;margin:10px 14px 14px">' +
    '<div style="font-weight:700;color:var(--text2);margin-bottom:4px;font-size:11px;text-transform:uppercase;letter-spacing:0.5px">' + _escHtml(sec.label) + '</div>' +
    '<div style="font-size:10px;color:var(--text3);margin-bottom:6px">The sensor check is in every option. This replacement is only needed for a sensor the check finds failed. This work is not in any option total.</div>' +
    '<div class="ch-tbl-outer" style="border:1px solid var(--border);border-radius:6px;overflow:hidden"><div class="ch-tbl-scroll" style="overflow-x:auto">' +
    '<table class="ch-tbl" style="border-collapse:separate;border-spacing:0;width:100%;font-size:12px;color:var(--text)"><thead><tr>' +
    '<th style="' + th + 'text-align:left">Building</th><th style="' + th + 'text-align:left">Sensor</th><th style="' + th + 'text-align:right">Quantity</th><th style="' + th + 'text-align:right;border-right:none">Line Total</th></tr></thead>' +
    '<tbody>' + body + '</tbody><tfoot><tr><td style="' + tf + '" colspan="3">' + _escHtml(sec.label) + ' total (not in the totals above)' + pending + '</td><td style="' + tf + 'text-align:right">' +
    (t && t.grand !== null && t.grand !== undefined ? _pricingFmt(t.grand) : 'Price needed') + '</td></tr></tfoot></table></div></div></div>'
  );
}

/* ── _pricingProgramRows(projId) ── every programming line the findings add to Recommended and Full Scope: the
   terminal unit upgrade of each library, and the priced override, lighting, power meter, zone setpoint and schedule opportunities
   (Manager decision 2026-12-14: the setpoint and schedule opportunities are priced; they were left out by the rule of 2026-11-18). */
function _pricingProgramRows(projId) {
  return buildTerminalStandardRows(projId).concat(buildOpportunityLaborRows(projId)).concat(buildSensorCheckRows(projId));
}

/* ── _pricingRowOpportunity(row, opps) ── THE one rule that says which opportunity a priced row belongs to (Matt 2026-11-18: 1 opportunity = 1
   line in the cost estimate). opps = the opportunities (findings of report-engine.js _a36OpportunityList) of the row's library. Returns the
   opportunity, or null when the row is no opportunity (the optional status points, the FDD line, the sensor checks: they print as "Included").
   1. A row with oppKey (the terminal, override, lighting and power meter rows) is the opportunity with that key.
   2. A programming row of a sequence is the sequence opportunity of that key.
   3. A device row is, in this order: the sensor opportunity of its point; the sequence that the point is a blocking sensor of
      (SEQUENCE_BLOCKING_SENSORS: the CO2 sensors of occupancy-based ventilation, the pressure sensor and pump drive of the pump pressure reset);
      the sequence whose missing points name it. */
function _pricingRowOpportunity(row, opps) {
  if (!row || !opps || !opps.length) return null;
  if (/^(fso_|opt_|sinv_)/.test(row.id || '') || row.isFddAddon) return null;
  function byKey(key, kind) {
    var hits = opps.filter(function (o) {
      // An opportunity that folded a repeated cause (foldedKeys: report-engine.js _a36DetFoldRepeatedCauses) owns the rows of the folded one.
      return (o.key === key && (!kind || o.kind === kind)) || (!!o.foldedKeys && o.foldedKeys.indexOf(key) > -1);
    });
    // Several opportunities of one key (the reported deficiencies: one type for each issue text): the row names its own by label.
    if (row.oppLabel && hits.length > 1) {
      var named = hits.filter(function (o) {
        return o.label === row.oppLabel;
      });
      if (named.length) hits = named;
    }
    // The opportunity with the key itself comes before one that folded it.
    var own = hits.filter(function (o) {
      return o.key === key;
    });
    if (own.length) hits = own;
    if (hits.length > 1 && row.category) {
      var cat = hits.filter(function (o) {
        return o.category === row.category || (row.categoryQty && o.category && row.categoryQty[o.category]);
      });
      if (cat.length) return cat[0];
    }
    return hits[0] || null;
  }
  if (row.oppKey) return byKey(row.oppKey);
  if (row.phase === 2) return row.seqKey ? byKey(row.seqKey, 'seq') : null;
  var pk = row._pointKey;
  if (row.phase !== 1 || !pk) return null;
  // The outdoor and return air damper actuators are ONE damper position control in the Audit: the one alias is _a36DetGapKey (report-engine.js).
  if ((pk === 'oaDampCmd' || pk === 'raDampCmd') && typeof _a36DetGapKey === 'function') pk = _a36DetGapKey({}, pk, {});
  var sensor = byKey(pk, 'sensor');
  if (sensor) return sensor;
  var seqs = opps.filter(function (o) {
    return o.kind === 'seq';
  });
  var viaBlocking = seqs.filter(function (o) {
    return _hwRowKeyMatchesBlocking(pk, SEQUENCE_BLOCKING_SENSORS[o.key] || []);
  });
  if (viaBlocking.length) return viaBlocking[0];
  var norm = /^co2/.test(pk) ? 'co2' : pk;
  var viaMissing = seqs.filter(function (o) {
    return (o.missingKeys || []).some(function (k) {
      return (/^co2/.test(k) ? 'co2' : k) === norm;
    });
  });
  return viaMissing[0] || null;
}

/* ── _pricingOpportunityLines(rows, opps) ── groups priced rows into the cost lines of the estimate: one line per opportunity of one library
   (every row of an opportunity merges into its line), the rows of no opportunity apart. rows = the rows that count (switched on, base rows of
   the tier); opps = _a36OpportunityList. Returns { lines: [{ opp, rows }] in the order of opps, unmapped: [rows] }. */
function _pricingOpportunityLines(rows, opps) {
  var byLib = {};
  (opps || []).forEach(function (o) {
    (byLib[o.bName] = byLib[o.bName] || []).push(o);
  });
  var lineOf = [];
  var unmapped = [];
  (rows || []).forEach(function (r) {
    var o = _pricingRowOpportunity(r, byLib[r.building] || []);
    if (!o) {
      unmapped.push(r);
      return;
    }
    var i = (opps || []).indexOf(o);
    (lineOf[i] = lineOf[i] || { opp: o, rows: [] }).rows.push(r);
  });
  return {
    lines: lineOf.filter(function (l) {
      return !!l;
    }),
    unmapped: unmapped,
  };
}

// A row id inside a quoted JS argument of an inline handler: row ids carry building names (an apostrophe in "St. Mary's" broke the handler).
// Escape for the JS string first, then for the HTML attribute.
function _pricingIdArg(id) {
  return _escHtml(String(id == null ? '' : id).replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
}


/* ── buildComplianceRows(projId) ────────────────────────────────────────────
   Compliance tier (c82cc354 REV 2, Step 1) = the missing Guideline 36 devices (every phase-1
   required-point hardware gap), plus the programming of the sequence each device serves, plus
   the phase-2 sequence rows whose sequence type is 'safety' (currently only ahu_freeze_prot —
   G36 §5.16.12, a required Bucket-A point per EM_POINT_CATEGORIES, equipment-matrix.js).
   A device saves nothing until it is programmed (Manager 2026-12-15): the sequence a device is
   installed for is the sequence row that CLAIMS it (_pricingPairHwSeq: the same pairing rule of
   the Recommended units, _pricingBuildRoiUnits), taken from the same priced catalog rows that
   Full Scope uses (buildCatalogRows), so Compliance prices and saves the same rows as Full Scope
   for the same units. A device that no sequence claims (a monitoring point) stays device-only.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingComplianceRowsAll(projId) {
  var catRows = buildCatalogRows(projId);
  var pairedSeqIds = {};
  var buildings = [];
  catRows.forEach(function (row) {
    if (row.building && buildings.indexOf(row.building) < 0) buildings.push(row.building);
  });
  buildings.forEach(function (name) {
    var inBuilding = catRows.filter(function (row) {
      return row.building === name;
    });
    var pairs = _pricingPairHwSeq(
      inBuilding.filter(function (row) {
        return row.phase === 1;
      }),
      inBuilding.filter(function (row) {
        return row.phase === 2;
      }),
    );
    Object.keys(pairs.claimedSeqIds).forEach(function (id) {
      pairedSeqIds[id] = true;
    });
  });
  return catRows
    .filter(function (row) {
      if (row.phase === 1 || pairedSeqIds[row.id]) return true;
      var def = SEQUENCE_SAVINGS_IMPACT[row.seqKey];
      return !!(def && def.type === 'safety');
    })
    .concat(buildSensorCheckRows(projId)); // the sensor check is in every option (Matt 2026-12-18)
}

/* ── Optional zone CO2 scope (Matt, 2026-11-13) ──────────────────────────────────────────────
   Owner decision: "for G36 we call out the zones that lack CO2 sensors but in our proposal we
   show it as an optional scope to include." The ASHRAE 36 Audit Report still lists those zones
   (it reads buildCatalogRows and the Equipment Matrix, not these tier builders). In every cost
   tier (Compliance, Recommended, Full Scope) the zone CO2 scope is NOT in the base total; it is
   listed apart as the "Optional: Zone CO2 Sensors" section with its own quantity and cost.

   ONE rule decides what is optional: _pricingIsOptionalZoneCo2Row. Zone CO2 scope is
     - phase 1 hardware rows whose _pointKey is co2_zone or co2_zone_standalone (any zone
       category: vav, fpb, ddvav, fcu, ...; both the required-gap rows from buildCatalogRows and the
       beyond-compliance rows from buildOptionalPointRows), and
     - phase 2 vav_dcv programming rows of the 'gap' group (zones that still need the sensor).
       The 'ready' group (zones that already have the sensor) is base scope: nothing there waits
       for a sensor the client has to buy.
   Air handler CO2 (co2_ahu, demandCtrl) is not optional. Zones exempt by space type (restroom,
   corridor, mechanical) never reach buildCatalogRows as a CO2 gap (emComputeCompliance marks the
   category N/A), so they are in neither section.
   2026-11-18: Full Scope is whole. Its zone CO2 rows are base rows (_pricingTierRowsSplit); only Recommended and Compliance
   keep an optional section.
   The three public tier builders return the BASE rows. buildOptionalZoneCo2Rows returns the
   optional rows of the same tier. _pricingTierRowsSplit returns both from one build.
   ─────────────────────────────────────────────────────────────────────────── */
var PRICING_OPTIONAL_ZONE_CO2_LABEL = 'Optional: Zone CO2 Sensors';
var PRICING_OPTIONAL_ZONE_CO2_POINT_KEYS = { co2_zone: true, co2_zone_standalone: true };
function _pricingIsOptionalZoneCo2Row(row) {
  if (!row) return false;
  if (row.phase === 1) return !!PRICING_OPTIONAL_ZONE_CO2_POINT_KEYS[row._pointKey];
  return row.phase === 2 && row.seqKey === 'vav_dcv' && row._hwGroup === 'gap';
}
function _pricingSplitOptionalZoneCo2(rows) {
  var base = [];
  var optional = [];
  (rows || []).forEach(function (r) {
    (_pricingIsOptionalZoneCo2Row(r) ? optional : base).push(r);
  });
  return { base: base, optional: optional };
}
// tier: 'compliance' | 'recommended' | 'full-scope'. One build of the tier, split by the rule above.
function _pricingTierRowsSplit(projId, tier) {
  var all =
    tier === 'recommended'
      ? _pricingRecommendedRowsAll(projId)
      : tier === 'full-scope'
        ? _pricingFullScopeRowsAll(projId)
        : _pricingComplianceRowsAll(projId);
  // Full Scope includes the room CO2 sensors and the control sequences that use them (Matt 2026-11-18): its room CO2 rows stay in
  // the base rows, so every reader (Cost Estimate tab, Service Proposal, Excel export) gets one Full Scope total and no optional
  // section for Full Scope. Recommended and Compliance keep the split.
  if (tier === 'full-scope') return { base: all, optional: [], remainder: [] };
  // Recommended and Compliance: the optional room CO2 section holds only the dense rooms (Matt 2026-11-19). The room CO2 sensors of all other
  // rooms are in neither section (remainder = their sensor rows, kept only to say how many rooms the proposal does not recommend).
  var split = _pricingSplitOptionalZoneCo2(all);
  // One optional room CO2 scope for both options (Matt 2026-12-14: a CO2 sensor with no programming saves nothing): the sensors with their
  // demand control ventilation programming, so Compliance prints the same price, savings and payback as Recommended.
  var co2Rows = tier === 'compliance' ? _pricingSplitOptionalZoneCo2(_pricingRecommendedRowsAll(projId)).optional : split.optional;
  var dense = _pricingDenseOptionalRows(co2Rows);
  return { base: split.base, optional: dense.optional, remainder: dense.remainder };
}
// The label of a row cut down to qty zones: "2 of 19 Dual-Duct Terminals" / "5 of 18 Occupancy-Based Ventilation (Zone Terminals)s".
function _pricingRowLabelAtQty(label, qty) {
  var m = /^(\d+)(?: of (\d+))? (.+?)(?: \(\d+ (?:blocked|partial)(?:, \d+ partial)?\))?$/.exec(String(label || ''));
  if (!m) return label;
  var of = m[2] ? Number(m[2]) : Number(m[1]);
  return qty + (qty < of ? ' of ' + of : '') + ' ' + m[3];
}
// Cuts the optional room CO2 rows down to their dense rooms. A row stamped by buildCatalogRows (_denseQty = how many of its zones are dense
// rooms) is priced again at that quantity with the same unit price (_pricingScaleRowQty). optional = the dense rows; remainder = the
// sensor rows of the other rooms (phase 1), priced at their quantity.
function _pricingDenseOptionalRows(rows) {
  var optional = [];
  var remainder = [];
  (rows || []).forEach(function (r) {
    var total = r.qty || 0;
    var dense = Math.min(total, r._denseQty || 0);
    if (dense > 0) {
      var d = _pricingScaleRowQty(r, dense);
      d.equipment = _pricingRowLabelAtQty(r.equipment, dense);
      optional.push(d);
    }
    if (r.phase === 1 && total - dense > 0) remainder.push(_pricingScaleRowQty(r, total - dense));
  });
  return { optional: optional, remainder: remainder };
}
// The base rows of Compliance only: the split of its own build (the optional room CO2 rows, read from the Recommended build in _pricingTierRowsSplit, are not needed here, so
// building the Compliance rows never runs the Recommended build and its savings estimate).
function buildComplianceRows(projId) {
  return _pricingSplitOptionalZoneCo2(_pricingComplianceRowsAll(projId)).base;
}
function buildRecommendedRows(projId) {
  return _pricingTierRowsSplit(projId, 'recommended').base;
}
function buildFullScopeRows(projId) {
  return _pricingTierRowsSplit(projId, 'full-scope').base;
}
function buildOptionalZoneCo2Rows(projId, tier) {
  return _pricingTierRowsSplit(projId, tier).optional;
}

/* ── Label helpers ── */
// Plain-language rewrite (no-abbreviations pass, 2026-07-31): every value below was a raw
// building-automation acronym (AHU/RTU/VAV/FPB/DDVAV/DOAS/FCU/EF), unreadable to a client with no
// controls background. Wording matches report-engine.js's own CAT_LABELS/CAT_LABELS_PLURAL dicts
// (~line 12491/14204) so the same equipment type reads identically across the Audit Report and
// the Service Proposal/Cost Estimate. `cat` keys (ahu/rtu/vav/...) are unchanged -- they are
// equipment-matrix category keys matched elsewhere, not display text.
function _pricingCatLabel(cat) {
  var labels = {
    ahu: 'Air Handling Unit',
    rtu: 'Rooftop Unit',
    vav: 'Variable Air Volume Terminal',
    fpb: 'Fan-Powered Terminal',
    ddvav: 'Dual-Duct Terminal',
    hwp: 'Hot Water Plant',
    chwp: 'Chilled Water Plant',
    ct: 'Cooling Tower',
    doas: 'Dedicated Outdoor Air System',
    fcu: 'Fan Coil Unit',
    zone: 'Zone',
    furnace: 'Furnace',
    heater: 'Heater',
    ef: 'Exhaust Fan',
  };
  return labels[cat] || cat.toUpperCase();
}

// Plain-language rewrite (no-abbreviations pass, 2026-07-31): every value below is what a client
// reads in the Cost Estimate "Item" column and the Audit Report Sequences table's "Requires:"
// sub-line (via _a36SeqRequiredSensorLabels, report-engine.js). Raw acronyms (HW/CHW/CW/OA/RA/SF/
// CT/AHU/VAV/FPB/CO2) are spelled out; "Temp"/"Cmd"/"Setpoint" are left as-is (common, unambiguous
// shorthand, not building-automation jargon). `pointKey` values (the object keys: sat/rat/hwst/
// co2_ahu/...) are equipment-matrix/pricing category keys matched elsewhere and are UNCHANGED.
// Added three keys (co2, rfEnable, rfSpeedCmd) that previously had no entry here and silently fell
// through to EM_POINT_CATEGORIES' raw label (equipment-matrix.js) via _a36SeqRequiredSensorLabels'
// fallback chain.
function _pricingPointLabel(pointKey) {
  var labels = {
    sat: 'Supply Air Temp',
    rat: 'Return Air Temp',
    mat: 'Mixed Air Temp',
    oat: 'Outdoor Air Temp',
    dsp: 'Duct Static Pressure',
    co2_ahu: 'Carbon Dioxide Sensor (Air Handling Unit Duct)',
    // Renamed 2026-07-22 (Matt): the "CO2 (Zone)" label hid that this line item is the combined
    // ZS2-HC-ALC temp+humidity+CO2 zone sensor whenever the combo fires — see the PRICE_POINT_MAP
    // co2_zone entry above for the hardware-identity investigation behind this rename.
    co2_zone: 'Zone Temp/Humidity/Carbon Dioxide Sensor',
    // 2026-07-28: standalone CO2-only sensor (zone already has a working temp sensor) — distinct
    // from co2_zone above (the combo replacement) so a reader can't confuse the two SKUs/prices.
    co2_zone_standalone: 'Carbon Dioxide Sensor (Zone, Standalone)',
    dat: 'Discharge Air Temp',
    hwst: 'Hot Water Supply Temp',
    hwrt: 'Hot Water Return Temp',
    hwdp: 'Hot Water Differential Pressure',
    chwst: 'Chilled Water Supply Temp',
    chwrt: 'Chilled Water Return Temp',
    chwdp: 'Chilled Water Differential Pressure',
    cwst: 'Condenser Water Supply Temp',
    cwrt: 'Condenser Water Return Temp',
    oaWetBulb: 'Outdoor Air Wet Bulb',
    raEnthalpy: 'Return Air Enthalpy',
    zoneTemp: 'Zone Temp',
    oaDampCmd: 'Outdoor Air Damper Actuator',
    raDampCmd: 'Return Air Damper Actuator',
    // damperPositionControl: consolidated OA+RA damper actuator line item (2026-07-27) — see the
    // PRICE_POINT_MAP entry of the same name for the full rationale.
    damperPositionControl: 'Damper Position Control (Outdoor/Return Air Actuators)',
    dampCmd: 'Damper Actuator',
    coldDampCmd: 'Cold Deck Damper',
    hotDampCmd: 'Hot Deck Damper',
    chwIsoValveCmd: 'Chilled Water Isolation Valve',
    cwIsoValveCmd: 'Condenser Water Isolation Valve',
    makeupValveCmd: 'Makeup Valve',
    clgValve: 'Cooling Coil Valve',
    htgValve: 'Heating Coil Valve',
    reheatValve: 'Reheat Valve',
    discFlow: 'Terminal Airflow Sensor',
    primaryFlow: 'Fan-Powered Box Primary Airflow Sensor',
    sfStatus: 'Supply Fan Status',
    sfSpeed: 'Supply Fan Speed',
    sfEnable: 'Supply Fan Enable',
    sfSpeedCmd: 'Supply Fan Speed Command',
    rfEnable: 'Return Fan Enable',
    rfSpeedCmd: 'Return Fan Speed Command',
    coolSP: 'Cool Setpoint',
    htgSP: 'Heat Setpoint',
    fanStatus: 'Fan Status',
    termFanStatus: 'Terminal Fan Status',
    termFanEnable: 'Terminal Fan Enable',
    boilerStatus: 'Boiler Status',
    boilerEnable: 'Boiler Enable',
    hwSetpoint: 'Hot Water Setpoint',
    hwPumpStatus: 'Hot Water Pump Status',
    hwPumpEnable: 'Hot Water Pump Enable',
    hwPumpSpeed: 'Hot Water Pump Speed',
    chillerStatus: 'Chiller Status',
    chillerEnable: 'Chiller Enable',
    chwSetpoint: 'Chilled Water Setpoint',
    pchwpStatus: 'Primary Chilled Water Pump Status',
    schwpStatus: 'Secondary Chilled Water Pump Status',
    schwpSpeed: 'Secondary Chilled Water Pump Speed',
    chwIsoValveStatus: 'Chilled Water Isolation Valve Status',
    pchwpEnable: 'Primary Chilled Water Pump Enable',
    schwpEnable: 'Secondary Chilled Water Pump Enable',
    ctFanStatus: 'Cooling Tower Fan Status',
    cwPumpStatus: 'Condenser Water Pump Status',
    ctFanEnable: 'Cooling Tower Fan Enable',
    cwPumpEnable: 'Condenser Water Pump Enable',
    freezeStat: 'Freeze Status',
    oaFlow: 'Outdoor Air Flow Station',
    enable: 'Heater Enable Relay',
    co2: 'Carbon Dioxide Sensor',
  };
  return labels[pointKey] || pointKey;
}

function _pricingPointType(pointKey, mapEntry) {
  // dampCmd / coldDampCmd / hotDampCmd are ioOnly but represent Phase 2 programming
  // (integral VVT actuator — not a Controller I/O point), so label them "Programming"
  var dampCmdKeys = ['dampCmd', 'coldDampCmd', 'hotDampCmd'];
  if (mapEntry.flags.indexOf('ioOnly') !== -1 && dampCmdKeys.indexOf(pointKey) !== -1) return 'Programming';
  if (mapEntry.flags.indexOf('ioOnly') !== -1) return 'No hardware needed';
  if (mapEntry.flags.indexOf('noSku') !== -1) return 'Manual';
  // Categorize by SKU prefix / point type
  var sku = mapEntry.defaultSku || '';
  // Distinguish ZS2 variants — fix/zone-sku-from-existing-points (2026-07-28) widened SKU
  // selection beyond the original ZS2-ALC/ZS2-HC-ALC pair, so these are named explicitly rather
  // than falling through to the (less accurate) ZS2 catch-all below.
  if (sku === 'ZS2P-CM-ALC') return 'Temp/Hum/CO2/Motion';
  if (sku === 'ZS2PL-HC-ALC') return 'Temp/Hum/CO2 + Override';
  if (sku === 'ZS2-HC-ALC') return 'Temp/Hum/CO2';
  if (sku === 'ZS2-H-ALC') return 'Temp/Humidity';
  if (sku === 'ZS2PL-ALC') return 'Zone Temp + Override';
  if (sku === 'ZS2-ALC') return 'Zone Temp';
  if (sku.startsWith('ZS2')) return 'Temp/Hum/CO2'; // catch-all for future ZS2 variants
  if (sku.startsWith('N1-DCD') || pointKey.indexOf('co2') !== -1) return 'CO2';
  if (sku.startsWith('N1-') || sku.startsWith('N2-')) return 'Sensor';
  if (sku.startsWith('AF') || sku.startsWith('AM') || sku.startsWith('AFRB')) return 'Actuator';
  if (sku.startsWith('B2')) return 'Valve';
  if (sku === 'OF253A-E2') return 'Controller';
  return 'Sensor';
}

/* ── formatCurrency helper ── */
function _pricingFmt(val) {
  if (val === null || val === undefined) return '—';
  return '$' + Number(val).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/* ── CSC Price List (read-only browse view, 2026-10-29) ────────────────────────────────────────
   Shows the imported catalog (en_pricing_catalog) as a table: SKU, Description, Category, List,
   Net, CSC price. CSC price = _pricingUnitPriceFor(entry, {priceBasis:'contract'}) - the SAME
   resolver the estimate rows use, so there is no second price formula. Net = what CSC pays ALC
   for the item (the "net" column of the ALC list). Header values read _pricingGetConfig() live.
   Open/closed, search, category and sort live in memory only (never stored). */
var _pricingPLState = {};
function _pricingPLGetState(projId) {
  if (!_pricingPLState[projId]) _pricingPLState[projId] = { open: false, q: '', cat: '', sort: 'sku', asc: true };
  return _pricingPLState[projId];
}
/* Catalog object -> flat rows. Pure. */
function _pricingPriceListRows(catalog) {
  var out = [];
  Object.keys(catalog || {}).forEach(function (sku) {
    var e = catalog[sku];
    out.push({
      sku: sku,
      desc: (e && e.desc) || '',
      cat: (e && e.category) || '',
      list: e && e.list != null ? e.list : null,
      net: _pricingUnitPriceFor(e, { priceBasis: 'net' }),
      csc: _pricingUnitPriceFor(e, { priceBasis: 'contract' }),
    });
  });
  return out;
}
/* Search (SKU or description, case-insensitive), category filter, sort. Pure. */
function _pricingPriceListFilter(rows, q, cat, sortKey, asc) {
  var needle = String(q || '').trim().toLowerCase();
  var res = rows.filter(function (r) {
    if (cat && r.cat !== cat) return false;
    if (!needle) return true;
    return r.sku.toLowerCase().indexOf(needle) >= 0 || r.desc.toLowerCase().indexOf(needle) >= 0;
  });
  var numeric = sortKey === 'list' || sortKey === 'net' || sortKey === 'csc';
  res.sort(function (a, b) {
    var x = a[sortKey],
      y = b[sortKey],
      c;
    if (numeric) {
      if (x == null && y == null) c = 0;
      else if (x == null) return 1; // missing prices always last
      else if (y == null) return -1;
      else c = x - y;
    } else {
      c = String(x).localeCompare(String(y), 'en', { numeric: true, sensitivity: 'base' });
    }
    return asc ? c : -c;
  });
  return res;
}
/* Label next to the Import button: "Price list: 1,135 items, imported Jun 22, 2026" + toggle button. */
function _pricingImportStatusHTML(projId) {
  var catalog = sget('en_pricing_catalog', null);
  var meta = sget('en_pricing_meta', null);
  var n = catalog ? Object.keys(catalog).length : 0;
  if (!meta || !n) {
    return '<span style="font-size:11px;color:var(--warn);margin-left:8px">No pricing imported — unit prices will show as "—"</span>';
  }
  var st = _pricingPLGetState(projId);
  return (
    '<span style="font-size:11px;color:var(--text);margin-left:8px">Price list: ' +
    n.toLocaleString('en-US') +
    ' items, imported ' +
    new Date(meta.importedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) +
    '</span><button class="btn btn-ghost btn-sm" id="pricing-pl-btn-' +
    projId +
    '" onclick="_pricingTogglePriceList(\'' +
    projId +
    '\')" title="Browse the CSC price list" style="cursor:pointer;margin-left:6px">' +
    (st.open ? 'Hide price list' : 'Price list') +
    '</button>'
  );
}
/* Panel shell, placed right under the toolbar. */
function _pricingPriceListPanelHTML(projId) {
  var st = _pricingPLGetState(projId);
  if (st.open)
    setTimeout(function () {
      _pricingPriceListRefresh(projId);
    }, 0);
  return (
    '<div id="pricing-pl-' +
    projId +
    '" style="' +
    (st.open ? '' : 'display:none;') +
    'flex:0 0 auto;border-bottom:1px solid var(--border2);background:var(--s2);color:var(--text)">' +
    (st.open ? _pricingPriceListInnerHTML(projId) : '') +
    '</div>'
  );
}
function _pricingPriceListInnerHTML(projId) {
  var catalog = sget('en_pricing_catalog', null);
  var st = _pricingPLGetState(projId);
  if (!catalog || !Object.keys(catalog).length) {
    return '<div style="padding:10px 14px;font-size:12px;color:var(--text)">No price list loaded. Use Import Pricing CSV.</div>';
  }
  var cfg = _pricingGetConfig();
  var rows = _pricingPriceListRows(catalog);
  var cats = {};
  rows.forEach(function (r) {
    if (r.cat) cats[r.cat] = true;
  });
  var catOpts =
    '<option value="">All categories</option>' +
    Object.keys(cats)
      .sort()
      .map(function (c) {
        return '<option value="' + _escHtml(c) + '"' + (c === st.cat ? ' selected' : '') + '>' + _escHtml(c) + '</option>';
      })
      .join('');
  var ctl = 'font-size:12px;padding:3px 6px;background:var(--s3);color:var(--text);border:1px solid var(--border);border-radius:4px';
  return (
    '<div style="padding:8px 14px;font-size:12px;font-weight:600;color:var(--text)">CSC price = ' +
    Math.round(_pricingUnitPriceFor({ list: 100 }, { priceBasis: 'contract' })) +
    '% of list. Labor ' +
    _pricingFmt(cfg.hourlyRate).replace(/\.00$/, '') +
    '/hr.</div>' +
    '<div style="padding:0 14px 8px;display:flex;flex-wrap:wrap;gap:8px;align-items:center">' +
    '<input type="search" data-ch-filter id="pricing-pl-q-' +
    projId +
    '" placeholder="Search SKU or description" value="' +
    _escHtml(st.q) +
    '" oninput="_pricingPriceListSet(\'' +
    projId +
    '\',\'q\',this.value)" style="' +
    ctl +
    ';min-width:200px;flex:1 1 200px;max-width:360px">' +
    '<select id="pricing-pl-cat-' +
    projId +
    '" onchange="_pricingPriceListSet(\'' +
    projId +
    '\',\'cat\',this.value)" style="' +
    ctl +
    ';max-width:240px">' +
    catOpts +
    '</select>' +
    '<span id="pricing-pl-count-' +
    projId +
    '" style="font-size:12px;color:var(--text)"></span></div>' +
    '<div class="ch-tbl-outer" style="margin:0 14px 10px;border:1px solid var(--border);border-radius:6px;overflow:hidden">' +
    '<div class="ch-tbl-scroll" id="pricing-pl-scroll-' +
    projId +
    '" style="overflow:auto;max-height:min(50vh,420px)">' +
    '<table class="ch-tbl" style="border-collapse:separate;border-spacing:0;width:100%;min-width:0;font-size:12px;color:var(--text)">' +
    '<thead id="pricing-pl-head-' +
    projId +
    '"></thead><tbody id="pricing-pl-body-' +
    projId +
    '"></tbody></table></div></div>'
  );
}
var _PL_COLS = [
  { k: 'sku', label: 'SKU', num: false },
  { k: 'desc', label: 'Description', num: false },
  { k: 'cat', label: 'Category', num: false },
  { k: 'list', label: 'List price', num: true },
  { k: 'csc', label: 'CSC price', num: true, tip: function () { return 'What CSC charges: ' + Math.round(_pricingUnitPriceFor({ list: 100 }, { priceBasis: 'contract' })) + '% of list'; } },
  { k: 'net', label: 'Net (CSC cost)', num: true, tip: function () { return 'What CSC pays ALC'; } },
];
/* Fill head, body and count. Keeps the search box untouched so typing never loses focus. */
function _pricingPriceListRefresh(projId) {
  var body = document.getElementById('pricing-pl-body-' + projId);
  var head = document.getElementById('pricing-pl-head-' + projId);
  if (!body || !head) return;
  var st = _pricingPLGetState(projId);
  var all = _pricingPriceListRows(sget('en_pricing_catalog', null));
  var rows = _pricingPriceListFilter(all, st.q, st.cat, st.sort, st.asc);
  var th =
    'background:var(--s1);color:var(--text);font-size:11px;font-weight:700;padding:7px 10px;white-space:nowrap;position:sticky;top:0;z-index:var(--z-sticky-head);border-bottom:2px solid var(--border2);border-right:1px solid var(--border);cursor:pointer;user-select:none;';
  head.innerHTML =
    '<tr>' +
    _PL_COLS.map(function (c) {
      var arrow = st.sort === c.k ? (st.asc ? ' &#9650;' : ' &#9660;') : '';
      return (
        '<th onclick="_pricingPriceListSort(\'' + projId + "','" + c.k + '\')"' + (c.tip ? ' title="' + _escHtml(c.tip()) + '"' : '') + ' style="' + th + (c.num ? 'text-align:right;' : 'text-align:left;') + '">' +
        c.label + arrow + '</th>'
      );
    }).join('') +
    '</tr>';
  var td = 'padding:5px 10px;border-bottom:1px solid var(--border);border-right:1px solid var(--border);color:var(--text);';
  body.innerHTML = rows
    .map(function (r) {
      return (
        '<tr><td style="' + td + 'overflow-wrap:anywhere;min-width:70px">' + _escHtml(r.sku) + '</td>' +
        '<td style="' + td + 'min-width:200px">' + _escHtml(r.desc) + '</td>' +
        '<td style="' + td + '">' + _escHtml(r.cat) + '</td>' +
        '<td style="' + td + 'text-align:right;white-space:nowrap">' + _pricingFmt(r.list) + '</td>' +
        '<td style="' + td + 'text-align:right;white-space:nowrap;font-weight:700">' + _pricingFmt(r.csc) + '</td>' +
        '<td style="' + td + 'text-align:right;white-space:nowrap">' + _pricingFmt(r.net) + '</td></tr>'
      );
    })
    .join('');
  var cnt = document.getElementById('pricing-pl-count-' + projId);
  if (cnt) cnt.textContent = 'Showing ' + rows.length.toLocaleString('en-US') + ' of ' + all.length.toLocaleString('en-US');
}
function _pricingPriceListSet(projId, key, val) {
  _pricingPLGetState(projId)[key] = val;
  _pricingPriceListRefresh(projId);
}
function _pricingPriceListSort(projId, key) {
  var st = _pricingPLGetState(projId);
  if (st.sort === key) st.asc = !st.asc;
  else {
    st.sort = key;
    st.asc = true;
  }
  _pricingPriceListRefresh(projId);
}
function _pricingTogglePriceList(projId) {
  var st = _pricingPLGetState(projId);
  st.open = !st.open;
  var el = document.getElementById('pricing-pl-' + projId);
  if (el) {
    el.style.display = st.open ? '' : 'none';
    el.innerHTML = st.open ? _pricingPriceListInnerHTML(projId) : '';
    if (st.open) _pricingPriceListRefresh(projId);
  }
  var btn = document.getElementById('pricing-pl-btn-' + projId);
  if (btn) btn.textContent = st.open ? 'Hide price list' : 'Price list';
}

/* ── Workbook pricing for tiers (WP4, 2026-10-01) ─────────────────────────────────────────────
   Method switch and settings live in app/audit-estimate.js (key en_pricing_workbook_<projId>;
   method absent = workbook). In workbook mode _pricingComputeTotals prices the included rows with
   EstimateWorkbook.compute() instead of summing line totals:
     - materials: the parts part of every hardware row (line total minus install labor), one line
     - labor hours by role: hardware install hours (task install_per_point), sequence programming
       hours (bas_programming), sensor investigation hours (sensor_investigation, default role PE); role = project
       setting or the task default
     - OT, tax state, tax rate, bond from the project settings; no $100 round-up
   grand = compute() total. phase2 (programming) = the programming hours priced alone through the
   workbook (own labor + tools + overhead + profit); phase1 (hardware) = grand - phase2, so they add up
   to grand exactly and materials never land in phase 2.
   Pass projId as the third argument of _pricingComputeTotals; without it the Hourly sum is used. */
function _pricingWorkbookSettings(projId) {
  if (projId == null || typeof EstimateWorkbook === 'undefined' || typeof auditEstGetWorkbookSettings !== 'function')
    return null;
  var set = auditEstGetWorkbookSettings(projId);
  return set.method === 'workbook' ? set : null;
}
function _pricingWorkbookRole(set, taskId) {
  return set.roles[taskId] || EstimateWorkbook.DEFAULTS.taskRoleMap[taskId];
}
// The "How this total is built" steps with the fixed-price rows (Matt 2026-11-19) before the Total, so the steps add up to the tier total.
function _pricingChainWithFixed(chain, fixed) {
  if (!fixed) return chain;
  var total = chain[chain.length - 1];
  return chain.slice(0, -1).concat([
    { key: 'fixed', label: 'Fixed-price items (building power meters)', amount: fixed },
    { key: total.key, label: total.label, amount: total.amount + fixed, sub: total.sub },
  ]);
}
// agg: {partsC (cents), hours: {taskId: hours}, hours2: {taskId: hours} (programming only), p1C, p2C}
function _pricingWorkbookTotals(set, agg, base) {
  var roleC = {};
  var roleC2 = {};
  var tasks = [];
  Object.keys(agg.hours).forEach(function (id) {
    var role = _pricingWorkbookRole(set, id);
    var c = Math.round(agg.hours[id] * 100);
    roleC[role] = (roleC[role] || 0) + c;
    var c2 = Math.round((agg.hours2[id] || 0) * 100);
    if (c2) roleC2[role] = (roleC2[role] || 0) + c2;
    tasks.push({
      id: id,
      label: EstimateWorkbook.DEFAULTS.taskTypes.filter(function (t) {
        return t.id === id;
      })[0].label,
      hours: c / 100,
      role: role,
    });
  });
  var roleHours = {};
  Object.keys(roleC).forEach(function (k) {
    roleHours[k] = roleC[k] / 100;
  });
  var input = { hours: roleHours, ot: set.ot, state: set.state, taxRate: set.taxRate, bond: set.bond };
  // Company settings (changed fields only): base rates and percentage lines.
  if (Object.keys(set.baseRates).length) input.baseRates = set.baseRates;
  if (Object.keys(set.pct).length) input.pct = set.pct;
  if (agg.partsC) input.parts = [{ qty: 1, unit: agg.partsC / 100 }];
  var calc = EstimateWorkbook.compute(input);
  var total = calc.summary.total;
  // Fixed-price rows (Matt 2026-11-19): outside the workbook, added to the hardware total at their own price. THE one place that adds them.
  var fixed = (agg.fixedC || 0) / 100;
  // Phase split: Phase 2 = the programming labor priced alone through the same workbook (its labor,
  // tools, overhead, profit, tax, bond). Phase 1 = the rest of the total (all materials, install labor
  // and their overhead/profit/tax), so the two add up to the total exactly. One split for every consumer.
  var hours2 = {};
  Object.keys(roleC2).forEach(function (k) {
    hours2[k] = roleC2[k] / 100;
  });
  var p2Input = {};
  Object.keys(input).forEach(function (k) {
    p2Input[k] = input[k];
  });
  p2Input.hours = hours2;
  delete p2Input.parts;
  var p2 = agg.p2C ? Math.min(total, EstimateWorkbook.compute(p2Input).summary.total) : 0;
  var split = [total - p2 + fixed, p2];
  base.phase1 = split[0];
  base.phase2 = split[1];
  // Per-row display amounts: each included priced row's share of its phase's workbook total.
  base.rowShares = {};
  [
    [agg.rows1, split[0] - fixed], // the workbook part of the hardware total; the fixed rows keep their own price (added below)
    [agg.rows2, split[1]],
  ].forEach(function (g) {
    var sh = _auditEstAllocate(
      g[1],
      g[0].map(function (r) {
        return r.c;
      }),
    );
    g[0].forEach(function (r, i) {
      base.rowShares[r.id] = (base.rowShares[r.id] || 0) + sh[i];
    });
  });
  (agg.fixedRows || []).forEach(function (r) {
    base.rowShares[r.id] = (base.rowShares[r.id] || 0) + r.c / 100; // its own price, never a share of the workbook total
  });
  if (agg.fixedRows && agg.fixedRows.length) base.fixedRows = agg.fixedRows; // the lines of the Excel "Fixed-price" sheet
  base.grand = total + fixed;
  base.method = 'workbook';
  base.workbook = {
    input: input,
    summary: calc.summary,
    tasks: tasks,
    settings: set,
    chain: _pricingChainWithFixed(auditEstWorkbookChain(calc, set.pct), fixed),
  };
  return base;
}

/* One price for a row in every option (Matt 2026-12-15: "Why would the price of items change depending on what option it's in? ... Just put the higher number in
   for all of them. This is literally an estimate"). The workbook prices each option as one block and shares it over its rows, so the same row had a different share in each
   option. Here each row takes the HIGHEST of its shares over the options that hold it, and each option's phase 1, phase 2 and grand total become the sum of its rows.
   Workbook mode only; hourly totals are unchanged. Mutates tierTotals. The item pass (_pricingOnePricePerItem) then makes one unit price for each item. */
function _pricingOnePricePerRow(tierTotals, perTier) {
  var keys = Object.keys(tierTotals).filter(function (k) {
    return tierTotals[k] && tierTotals[k].method === 'workbook' && tierTotals[k].rowShares && perTier[k];
  });
  if (keys.length < 2) return;
  var highest = {};
  keys.forEach(function (k) {
    Object.keys(tierTotals[k].rowShares).forEach(function (rowKey) {
      var share = tierTotals[k].rowShares[rowKey];
      if (share != null && (highest[rowKey] == null || share > highest[rowKey])) highest[rowKey] = share;
    });
  });
  keys.forEach(function (k) {
    var totals = tierTotals[k];
    totals.onePriceBase = totals.grand;
    perTier[k].forEach(function (r) {
      var rowKey = r._baseId || r.id;
      if (totals.rowShares[rowKey] != null) totals.rowShares[rowKey] = highest[rowKey];
    });
    _pricingSumRowShares(totals, perTier[k]);
  });
}

/* Phase 1, phase 2 and grand total of a workbook total = the sum of the whole-cent shares of its rows (each row key once). */
function _pricingSumRowShares(totals, rows) {
  var phase1C = 0;
  var phase2C = 0;
  var counted = {};
  rows.forEach(function (r) {
    var rowKey = r._baseId || r.id;
    if (counted[rowKey] || totals.rowShares[rowKey] == null) return;
    counted[rowKey] = true;
    if (r.phase === 1) phase1C += Math.round(totals.rowShares[rowKey] * 100);
    else if (r.phase === 2) phase2C += Math.round(totals.rowShares[rowKey] * 100);
  });
  totals.phase1 = phase1C / 100;
  totals.phase2 = phase2C / 100;
  totals.grand = (phase1C + phase2C) / 100;
}

/* The item of a row: the label the Itemized List prints (_rptA36ItemName) and the sequence that makes it, so a label shared by different work (the demand control ventilation
   of an air handler and of a zone terminal) stays two items. */
function _pricingItemKey(r) {
  var label = typeof _rptA36ItemName === 'function' ? _rptA36ItemName(r) : r.item;
  // every manual override removal is one kind of work (same hours for each unit): one item key, so one unit price (Manager 2026-12-15)
  if (typeof A36_SCOPE_OVERRIDE_PLAIN !== 'undefined' && r.oppKey && A36_SCOPE_OVERRIDE_PLAIN[r.oppKey] && r.phase === 2 && !r.seqKey) return 'Remove override|override';
  return label + '|' + (r.seqKey || r.oppKey || '');
}

/* One unit price for each item in every option and in the optional room CO2 section (Matt 2026-12-15, "Just put the higher number in for all of them"). The unit price of an item is
   the highest share / quantity over all its rows in all options and the optional section, raised to the next whole dollar. Every row share = unit price x quantity (whole dollars), so the
   library prices, the option totals and the optional total add up with no rounding gap. A row with no quantity keeps its share. The totals, the chain step and the optional savings estimate are
   rebuilt from the new shares. Workbook mode only. Mutates tierTotals and optionalByTier. */
function _pricingOnePricePerItem(projId, estimate, optionalByTier, tierTotals, perTier) {
  var groups = [];
  Object.keys(tierTotals).forEach(function (k) {
    var t = tierTotals[k];
    if (t && t.method === 'workbook' && t.rowShares && perTier[k]) groups.push({ totals: t, rows: perTier[k], tier: k, optional: false });
  });
  Object.keys(optionalByTier || {}).forEach(function (k) {
    var sec = optionalByTier[k];
    var t = sec && sec.totals;
    if (t && t.method === 'workbook' && t.rowShares && sec.rows && sec.rows.length) groups.push({ totals: t, rows: sec.rows, tier: k, optional: true, section: sec });
  });
  if (!groups.length) return;
  var unitOf = {};
  groups.forEach(function (g) {
    g.rows.forEach(function (r) {
      var share = g.totals.rowShares[r._baseId || r.id];
      if (share == null || !(r.qty > 0)) return;
      var key = _pricingItemKey(r);
      var unit = share / r.qty;
      if (unitOf[key] == null || unit > unitOf[key]) unitOf[key] = unit;
    });
  });
  groups.forEach(function (g) {
    var done = {};
    g.rows.forEach(function (r) {
      var rowKey = r._baseId || r.id;
      if (done[rowKey] || g.totals.rowShares[rowKey] == null || !(r.qty > 0)) return;
      done[rowKey] = true;
      g.totals.rowShares[rowKey] = Math.ceil(unitOf[_pricingItemKey(r)] - 1e-6) * r.qty;
    });
    if (g.optional && g.totals.onePriceBase == null) g.totals.onePriceBase = g.totals.grand;
    _pricingSumRowShares(g.totals, g.rows);
    if (g.optional) g.section.estimate = _pricingZoneCo2SavingsEstimate(projId, g.section.rows, estimate, g.totals);
    else {
      var totals = g.totals;
      var base = totals.onePriceBase != null ? totals.onePriceBase : totals.grand;
      totals.onePriceAdded = Math.round((totals.grand - base) * 100) / 100;
      if (totals.workbook && totals.workbook.chain && totals.workbook.chain.length && totals.onePriceAdded) {
        var chain = totals.workbook.chain.filter(function (c) { return c.key !== 'onePrice'; });
        var last = chain[chain.length - 1];
        totals.workbook.chain = chain.slice(0, -1).concat([
          { key: 'onePrice', label: 'Same price for an item in every option (the highest, to the next whole dollar)', amount: totals.onePriceAdded },
          { key: last.key, label: last.label, amount: totals.grand, sub: last.sub },
        ]);
      }
    }
  });
}

/* ── Compute footer totals ── */
function _pricingComputeTotals(rows, estimate, projId) {
  var wbSet = _pricingWorkbookSettings(projId);
  var wbAgg = wbSet ? { partsC: 0, hours: {}, hours2: {}, p1C: 0, p2C: 0, rows1: [], rows2: [], fixedC: 0, fixedRows: [] } : null;
  var phase1 = 0,
    phase2 = 0;
  var included = 0,
    total = rows.length,
    engReviewCount = 0;
  var hasAnyPrice = false;
  var pendingPriceCount = 0; // included rows with no resolvable price (NO-SKU unpriced + SKU not in catalog)
  var pendingRows = []; // EVERY included row of any phase with no resolved price (the one list of "Fix before you generate", _pricingUnpricedItems). pendingPriceCount keeps its old meaning (phase 1 rows, catalog imported).
  var catalog = sget('en_pricing_catalog', null);
  var hasCatalog = !!(catalog && Object.keys(catalog).length > 0);

  rows.forEach(function (row) {
    if (row.engReview) engReviewCount++;
    // Fix 3: recommended rows carry _baseId (the compliance row id) so toggles
    // keyed by compliance ids apply consistently across both tiers.
    var toggleKey = row._baseId || row.id;
    var toggled = estimate.rowToggles[toggleKey];
    var isOn = toggled !== false; // default on
    if (!isOn) return;
    included++;

    if (row.ioOnly && !(row.lineTotal > 0)) return; // a controller point with no hours (comes with a new drive): $0, not pending. A point with hours is priced like an install (Manager 2026-12-15)

    var price = row.lineTotal;

    // Manual price override — blank/NaN/zero = MISSING (not $0)
    // Applies to: explicit noSku rows AND SKU rows not found in catalog (Fix: item 6f26cbfd)
    var _skuMissing = row.sku && hasCatalog && catalog && !catalog[row.sku];
    if (row.noSku || _skuMissing) {
      var manual = parseFloat(estimate.manualPrices[toggleKey]);
      // Deliverable E: install labor is already known at build time (device count doesn't change
      // just because the parts price was typed in manually) — fold it in once a real manual price
      // makes this row priced at all. Stays null/pending exactly as before when no manual price yet.
      if (!isNaN(manual) && manual !== 0) price = manual * row.qty + (row.installLaborTotal || 0);
      // No typed price: a NO-SKU row carries a covering estimate (PRICE_POINT_MAP coverPrice, built into
      // row.lineTotal with install labor) and is never dropped from the total. A SKU row missing from the
      // catalog still waits for a price (pending, excluded).
      else price = row.noSku && row.lineTotal != null ? row.lineTotal : null;
    }
    // Workbook mode: a typed unit price for this part line wins over the manual price and the catalog.
    if (wbSet && row.phase === 1 && !row.fixedPrice && wbSet.partPrices[toggleKey] != null) {
      price = wbSet.partPrices[toggleKey] * row.qty + (row.installLaborTotal || 0);
    }

    if (price === null) {
      // Count hardware rows as pending when catalog is loaded (SKU missing/unpriced).
      // Without a catalog, hardware rows can't be priced — tracked separately via noCatalog flag.
      if (hasCatalog && row.phase === 1) pendingPriceCount++;
      pendingRows.push(row); // any phase, with or without a catalog: a row with no price must never reach a client file (Matt 2026-12-18)
      return;
    }
    hasAnyPrice = true;
    if (row.phase === 1) phase1 += price;
    else if (row.phase === 2) phase2 += price;
    if (wbAgg && row.fixedPrice) {
      // A fixed-price row (Matt 2026-11-19) is priced outside the workbook: its price is added back in _pricingWorkbookTotals.
      wbAgg.fixedC += Math.round(price * 100);
      wbAgg.fixedRows.push({ id: toggleKey, c: Math.round(price * 100), building: row.building, item: row.deviceLabel || row.item, qty: row.qty, unit: row.qty ? price / row.qty : price });
    } else if (wbAgg) {
      var wbAdd = function (task, hrs) {
        if (hrs > 0) wbAgg.hours[task] = (wbAgg.hours[task] || 0) + hrs;
      };
      if (row.phase === 1) {
        var instC = Math.round((row.installLaborTotal || 0) * 100);
        wbAgg.partsC += Math.round(price * 100) - instC;
        wbAgg.p1C += Math.round(price * 100);
        wbAgg.rows1.push({ id: toggleKey, c: Math.round(price * 100) });
        wbAdd('install_per_point', (row.installHours || 0) * row.qty);
      } else if (row.phase === 2) {
        wbAgg.p2C += Math.round(price * 100);
        wbAgg.rows2.push({ id: toggleKey, c: Math.round(price * 100) });
        var _t2 = row.isSensorInvestigation ? 'sensor_investigation' : 'bas_programming';
        var _h2 =
          row.hrsPerUnit != null
            ? row.hrsPerUnit * row.qty
            : price / (_pricingGetConfig().hourlyRate || COST_LABOR_RATE_DEFAULT);
        wbAdd(_t2, _h2);
        if (_h2 > 0) wbAgg.hours2[_t2] = (wbAgg.hours2[_t2] || 0) + _h2;
      }
    }
  });

  // Bug B fix: grandTotal is null ONLY when zero included rows are priced.
  // Labor rows (phase 2) are always priced (qty × hrs × hourlyRate) regardless of
  // whether a pricing catalog is imported. Removing !hasCatalog from this condition
  // allows labor totals to display even when no catalog is loaded.
  var grandNull = !hasAnyPrice;

  // Round to cents once, here (float sums such as 0.1 + 0.2 must not leak out of the total).
  var p1 = Math.round(phase1 * 100) / 100;
  var p2 = Math.round(phase2 * 100) / 100;
  var out = {
    phase1: grandNull ? null : p1,
    phase2: grandNull ? null : p2,
    grand: grandNull ? null : Math.round((p1 + p2) * 100) / 100,
    included: included,
    total: total,
    engReviewCount: engReviewCount,
    pendingPriceCount: pendingPriceCount,
    pendingRows: pendingRows,
    hasAnyPrice: hasAnyPrice,
    noCatalog: !hasCatalog, // true when no pricing CSV imported; callers use to show "import CSV" note
  };
  if (wbAgg && !grandNull) return _pricingWorkbookTotals(wbSet, wbAgg, out);
  return out;
}

/* Workbook mode: the amounts of the footer are the sum of the shown rows' shares from the OWNER total of their option (tierKey; _pricingOwnerTotals: one price per item, the same shares the timeline,
   the Summary, the Service Proposal and the Excel export use), never a second workbook compute on the subset. With no tierKey (no owner option) a building filter sums the shares of the
   full-estimate rows priced alone. Counts and pending flags still come from the shown rows. Hourly returns the plain subset totals unchanged. The workbook breakdown stays the full estimate's. */
function _pricingComputeFilteredTotals(allRows, filteredRows, estimate, projId, tierKey, optionalSection) {
  var t = _pricingComputeTotals(filteredRows, estimate, projId);
  if (!_pricingWorkbookSettings(projId)) return t;
  // The workbook total of an option is the owner total: the one price per item in every option (_pricingBuildTierTotals), the number the Service Proposal and the Excel export print.
  // The footer never prices the rows of its option alone: it adds the owner shares of the rows it shows (a building filter, or "Include hardware" off, which leaves out the phase 1 rows).
  var full = tierKey ? _pricingOwnerTotals(projId, estimate, tierKey, optionalSection) : null;
  if (!full) {
    // No option key given: the plain subset total, or the shares of the full-estimate rows for a building filter.
    // No full-estimate rows given (cache absent): build them on demand, same builders the footer uses.
    if (!allRows) {
      var tr = estimate && estimate.tier;
      var bld =
        tr === 'recommended' ? buildRecommendedRows : tr === 'full-scope' ? buildFullScopeRows : buildComplianceRows;
      allRows = _pricingApplyQtyOverrides(projId, _pricingApplyLaborOverrides(projId, bld(projId)));
    }
    if (filteredRows.length === allRows.length) return t;
    full = _pricingComputeTotals(allRows, estimate, projId);
  }
  if (full.method !== 'workbook' || t.grand === null) return t;
  var p1C = 0,
    p2C = 0,
    shares = {};
  filteredRows.forEach(function (r) {
    var k = r._baseId || r.id;
    var sh = full.rowShares[k];
    if (sh == null || shares[k] != null) return;
    shares[k] = sh;
    if (r.phase === 1) p1C += Math.round(sh * 100);
    else if (r.phase === 2) p2C += Math.round(sh * 100);
  });
  t.phase1 = p1C / 100;
  t.phase2 = p2C / 100;
  t.grand = (p1C + p2C) / 100;
  t.rowShares = shares;
  t.method = 'workbook';
  t.workbook = full.workbook;
  return t;
}

// The build of the owner totals, kept for the length of ONE draw of the Cost Estimate tab or footer (never across draws: the data can change between them).
var _pricingOwnerMemo = null;
function _pricingWithOwnerMemo(fn) {
  if (_pricingOwnerMemo) return fn();
  _pricingOwnerMemo = { key: null, built: null };
  try {
    return fn();
  } finally {
    _pricingOwnerMemo = null;
  }
}
// The option a tab tier reads for its base rows: Compare ('both') and the plain Compliance tab read Compliance.
function _pricingTierKeyOf(tier) {
  return tier === 'recommended' || tier === 'full-scope' ? tier : 'compliance';
}
/* The owner totals of one option (or of its optional room CO2 section): what _pricingBuildTierTotals returns for it, with the one price per item. tierKey is
   'compliance', 'recommended' or 'full-scope' (the tab tier 'both' reads 'compliance' for its base rows, like _pricingTierRowsSplit). Null when the option has none. */
function _pricingOwnerTotals(projId, estimate, tierKey, optionalSection) {
  // Inside one draw (_pricingWithOwnerMemo) the options are built once for the same estimate: the footer, the top line, the timeline and the optional section read the one build.
  var memo = _pricingOwnerMemo;
  var memoKey = memo ? String(projId) + '|' + JSON.stringify(estimate) : null;
  var built = memo && memo.key === memoKey ? memo.built : null;
  if (!built) {
    // One compliance memo for the three options, like _pricingComputeSummaryData (every option reads the ASHRAE 36 compliance of the same rows).
    built =
      typeof emWithComplianceMemo === 'function'
        ? emWithComplianceMemo(projId, function () {
            return _pricingBuildTierTotals(projId, estimate);
          })
        : _pricingBuildTierTotals(projId, estimate);
    if (memo) {
      memo.key = memoKey;
      memo.built = built;
    }
  }
  if (optionalSection) {
    var sec = built.optionalByTier[tierKey];
    return sec && sec.totals ? sec.totals : null;
  }
  return built.tierTotals[tierKey] || null;
}

/* Compare tab "Rec. Total" amount for one matched recommended row. Hourly: the row's own line total.
   Workbook mode: the row's share of the recommended tier's workbook total (same shares the itemized
   table shows), so the column adds up to the recommended footer. */
function _pricingBothRecAmount(recRow, recTotals) {
  if (!recRow) return null;
  if (recTotals && recTotals.rowShares && !recRow.ioOnly) {
    var sh = recTotals.rowShares[recRow._baseId || recRow.id];
    return sh != null ? sh : null;
  }
  return recRow.lineTotal;
}

/* ── Optional zone CO2 section: quantity and cost (Matt, 2026-11-13) ──────────────────────────
   rows: the optional rows of one tier (labor and quantity overrides already applied; see
   _pricingIsOptionalZoneCo2Row for the rule). Returns the section's figures; every output (tab,
   proposal, Excel) reads these, none adds its own.
     sensorQty — zone CO2 sensors in the section (included phase 1 rows)
     totals    — _pricingComputeTotals of the optional rows priced on their own, same method
                 (hourly or workbook) as the tier total. Base + optional can differ from the old
                 single total only by workbook rounding and fixed workbook lines.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingOptionalZoneCo2Summary(projId, estimate, rows, remainderRows) {
  var toggles = (estimate && estimate.rowToggles) || {};
  var sensorQty = 0;
  rows.forEach(function (r) {
    if (r.phase === 1 && toggles[r._baseId || r.id] !== false) sensorQty += r.qty || 0;
  });
  // The sensors of the other rooms (not dense): in neither section; counted so the proposal can say how many rooms it does not recommend.
  var otherSensorQty = 0;
  (remainderRows || []).forEach(function (r) {
    if (toggles[r._baseId || r.id] !== false) otherSensorQty += r.qty || 0;
  });
  var totals = rows.length ? _pricingComputeTotals(rows, estimate, projId) : null;
  // The same sensors must show the same hardware figure in every tier. The workbook split is
  // phase1 = grand - phase2, so programming rows that join the pricing move the hardware figure by
  // a few dollars. Hardware here = the hardware rows priced alone (same method); programming = the
  // rest, so hardware + programming still equals the section total.
  if (totals && totals.method === 'workbook' && totals.grand !== null && totals.phase2) {
    var hwRows = rows.filter(function (r) {
      return r.phase === 1;
    });
    var hwAlone = hwRows.length ? _pricingComputeTotals(hwRows, estimate, projId) : null;
    if (hwAlone && hwAlone.grand !== null) {
      totals.phase1 = hwAlone.grand;
      totals.phase2 = Math.round((totals.grand - hwAlone.grand) * 100) / 100;
    }
  }
  return {
    label: PRICING_OPTIONAL_ZONE_CO2_LABEL,
    rows: rows,
    sensorQty: sensorQty,
    otherSensorQty: otherSensorQty,
    totals: totals,
    estimate: rows.length ? _pricingZoneCo2SavingsEstimate(projId, rows, estimate, totals) : null,
  };
}

/* ── Room CO2 savings estimate (Matt 2026-11-19) ─────────────────────────────────────────────────────────────
   ONE owner of the estimated energy savings and the simple payback of the optional room CO2 sensors with occupancy-based ventilation
   (the dense rooms of Recommended and Compliance). The Cost Estimate tab, the Service Proposal and any export read the object this returns.
   Everything here is an ESTIMATE: the site holds no floor area, design airflow or occupancy per room. Inputs and where each comes from:
     rooms           the dense rooms of the optional rows (phase 1 rows, _denseRooms)
     floor area      the building floor area (buildingAnnualUse .sqft) split over ALL zone units of the building by room use class
                     (emRoomUseClass) with the area weights below
     outdoor air     ASHRAE 62.1 style: area x (Ra + Rp x people per 1,000 ft2 / 1,000); only the per-person share can follow occupancy
     occupied window the mean BAS schedule of the building zones (existingSchedule), whole hours
     weather         typical year of the weather city (app/data/bas-weather-bins.js): heating below the balance point to the heating target,
                     cooling above the cooling target, in the occupied window only
     physics         dcvHourlySavings (app/ecm-calculators.js): the workbook hourly outdoor air model of the demand controlled ventilation template, on the
                     typical year in bins of the weather city, with the heating and the cooling load of the outdoor air (the moisture load is counted)
     rates           the building's own blended rate of its newest 12 complete bill months: fuel cost / fuel use (buildingAnnualUse). A building with
                     no gas meter takes the mean gas rate of the buildings of the project that have one. No utility data = no estimate.
     savings         energy x rate per fuel (never a dollar delta); annual values only
     years           simplePayback (computations/cost-lines.js), no incentive
   Returns { complete, year, weatherCity, buildings: [{ building, rooms, roomNames, price, kwh, therms, usd, years } or { building, rooms, roomNames, price, years: null }],
             total: { rooms, price, kwh, therms, usd: { likely }, years: { likely } },
             display: { likely, years } } with likely = the Estimated value (the only case; Matt 2026-12-08: no Low and High); display = the values rounded for
   a client text ($ to the nearest 100, years to a whole number). complete = every building with dense rooms has an estimate.
   Null when the section has no rooms.                                                                                                       */
var PRICING_ZONE_CO2_ESTIMATE = {
  // ESTIMATING ASSUMPTIONS, not measured values (see the header). Change a value here and every output follows.
  areaWeight: { dense: 0.7, public: 1.0, staff: 0.5, study: 0.25, exempt: 0.15 }, // share of the floor area per zone unit, by emRoomUseClass
  denseRoom: { ra: 0.06, rp: 5, peoplePer1000ft2: 50 }, // cfm per ft2, cfm per person, people per 1,000 ft2 (62.1 style default of a meeting room)
  heatBalanceF: 55, // heating counts below this outdoor temperature
  heatTargetF: 70, // ... to this indoor temperature
  coolTargetF: 72, // cooling counts above this outdoor temperature
  afue: 0.82, // heating plant efficiency
  cop: 3.5, // cooling plant efficiency
  // The Estimated case (the only case): average occupancy (share of design) during the occupied hours, and the incremental share of the
  // saving (an air handler CO2 reset already takes the building-average part)
  cases: {
    likely: { occupancy: 0.15, incremental: 0.55 },
  },
};
// The occupied window of a building: the mean start and stop of the BAS schedules of its zones (all-day schedules left out), whole hours.
function _pricingBuildingOccupiedWindow(equipResults) {
  var starts = [];
  var stops = [];
  (equipResults || []).forEach(function (eq) {
    var s = eq.existingSchedule;
    if (!s || s.startMin === undefined || s.stopMin === undefined || s.startMin === s.stopMin) return;
    starts.push(s.startMin);
    stops.push(s.stopMin);
  });
  if (!starts.length) return null;
  var mean = function (a) {
    return a.reduce(function (x, y) { return x + y; }, 0) / a.length;
  };
  var start = Math.round(mean(starts) / 60);
  var stop = Math.round(mean(stops) / 60);
  return stop > start ? { start: start, stop: Math.min(24, stop) } : null;
}
// _pricingWeatherCityName(): the name of the city of the typical weather year of every estimate (MS_WEATHER_CITY), without the state; null without the bins.
function _pricingWeatherCityName() {
  var city = typeof BAS_WEATHER_BINS !== 'undefined' ? BAS_WEATHER_BINS.cities[MS_WEATHER_CITY] : null;
  return city && city.name ? String(city.name).split(',')[0] : null;
}
function _pricingZoneCo2SavingsEstimate(projId, optionalRows, estimate, totals) {
  var K = PRICING_ZONE_CO2_ESTIMATE;
  var toggles = (estimate && estimate.rowToggles) || {};
  var shares = totals && totals.rowShares ? totals.rowShares : null;
  var byBuilding = {};
  var order = [];
  (optionalRows || []).forEach(function (r) {
    if (toggles[r._baseId || r.id] === false) return;
    var name = r.building || '';
    var B = byBuilding[name];
    if (!B) {
      B = byBuilding[name] = { building: name, roomNames: [], price: 0 };
      order.push(name);
    }
    if (r.phase === 1 && r._denseRooms) B.roomNames = B.roomNames.concat(r._denseRooms);
    var amt = shares && shares[r._baseId || r.id] != null ? shares[r._baseId || r.id] : r.lineTotal;
    B.price += amt || 0;
  });
  order = order.filter(function (n) {
    return byBuilding[n].roomNames.length > 0;
  });
  if (!order.length) return null;
  var ash = typeof collectASHRAE36Data === 'function' ? collectASHRAE36Data(projId) : null;
  var ashByName = {};
  ((ash && ash.buildings) || []).forEach(function (b) {
    ashByName[b.name] = b;
  });
  var scen = ['likely']; // the Estimated case only
  var buildings = order.map(function (name) {
    var B = byBuilding[name];
    var out = { building: name, rooms: B.roomNames.length, roomNames: B.roomNames, price: B.price, years: null };
    var ab = ashByName[name];
    var rt = psBuildingRates(projId, name); // the ONE rate reader (computations/project-savings.js)
    var use = rt ? rt.use : null;
    var zones = ab
      ? ab.equipResults.filter(function (eq) {
          return typeof EM_SPACE_TYPE_ZONE_TERMINAL_CATS !== 'undefined' && EM_SPACE_TYPE_ZONE_TERMINAL_CATS[eq.category];
        })
      : [];
    var win = ab ? _pricingBuildingOccupiedWindow(zones) : null;
    var weatherBins = typeof BAS_WEATHER_BINS !== 'undefined' ? BAS_WEATHER_BINS : null;
    var elecRate = rt ? rt.elec : null;
    var gasRate = rt ? rt.gas : null;
    var wsum = zones.reduce(function (s, eq) {
      return s + (K.areaWeight[emRoomUseClass(eq.name)] || 0);
    }, 0);
    if (!use || !(use.sqft > 0) || !win || !oaCityBinWeather(weatherBins, MS_WEATHER_CITY) || !elecRate || !gasRate || !(wsum > 0)) return out; // no data, no estimate
    // Matt 2026-12-13 (C-2026-12-13-1): the heating saving follows the heating fuel of the library, as in the other measures (msEstimate).
    var heatFuelRule = _pricingHeatFuel(projId, _pricingUtilityBuildingId(projId, name), use);
    out.heatFuel = heatFuelRule.fuel;
    out.heatFuelText = heatFuelRule.text;
    var d = K.denseRoom;
    var oaPerCfmDesign = d.ra + (d.rp * d.peoplePer1000ft2) / 1000; // cfm per ft2 at design occupancy
    var area = (use.sqft * K.areaWeight.dense) / wsum; // ft2 of one dense room
    out.kwh = {};
    out.therms = {};
    out.usd = {};
    out.byUse = {}; // per case: the saving of each end use (cooling kWh, heating in the heating fuel), for the overlap rule (psRollUp)
    scen.forEach(function (k) {
      var c = K.cases[k];
      var r = dcvHourlySavings({
        oa_cfm_design: area * oaPerCfmDesign,
        per_person_frac: ((d.rp * d.peoplePer1000ft2) / 1000) / oaPerCfmDesign,
        avg_occ_frac: c.occupancy,
        window: win,
        heat_cutoff_f: K.heatBalanceF,
        heat_setpoint_f: K.heatTargetF,
        cool_cutoff_f: K.coolTargetF,
        afue: K.afue,
        cop: K.cop,
        weather: weatherBins,
        city_id: MS_WEATHER_CITY,
      });
      var heatBtu = r.therms_saved * BTU_PER_THERM * K.afue * c.incremental * out.rooms; // the heat of the outdoor air not brought in
      out.therms[k] = out.heatFuel === 'gas' ? heatBtu / (BTU_PER_THERM * K.afue) : 0;
      out.kwh[k] = r.cool_kwh_saved * c.incremental * out.rooms + (out.heatFuel === 'gas' ? 0 : heatBtu / BTU_PER_KWH); // electric resistance, COP 1
      out.usd[k] = psDollars(out.kwh[k], out.therms[k], { elec: elecRate, gas: gasRate }); // the one pricing rule
      out.byUse[k] = { cool: r.cool_kwh_saved * c.incremental * out.rooms };
      out.byUse[k][out.heatFuel === 'gas' ? 'heatGas' : 'heatEl'] = out.heatFuel === 'gas' ? out.therms[k] : heatBtu / BTU_PER_KWH;
    });
    // The saving cuts outdoor air, so its months follow the heating and cooling hours of the occupied window, like the air handler CO2 measure (msOutdoorAirMonthly).
    out.monthly = msOutdoorAirMonthly(
      { binsByMonth: msOccupiedBinsByMonth(weatherBins, MS_WEATHER_CITY, win.start, win.stop), heatBalanceF: K.heatBalanceF, coolTargetF: K.coolTargetF },
      out.heatFuel === 'gas' ? 'heatGas' : 'heatEl',
    );
    out.year = use.label;
    return out;
  });
  buildings.forEach(function (b) {
    if (b.usd) b.years = simplePayback(b.price, 0, b.usd.likely).years;
  });
  // The total, the years and the display of the section: ONE function (computations/project-savings.js psRollUp), the same one the option
  // estimates and the Energy Savings tab read. The room CO2 lines of the buildings go in as co2 items; the section price is the workbook total
  // (totals.grand) or the sum of the building prices.
  var rolled = psRollUp(
    buildings.map(function (b) {
      return { co2: true, building: b.building, hasData: !!b.usd, kwh: b.kwh, therms: b.therms, usd: b.usd, heatFuel: b.heatFuel, heatFuelText: b.heatFuelText, useLabel: b.year || null, byUse: b.byUse || null, monthly: b.monthly || null };
    }),
    {
      totalPrice:
        totals && totals.grand != null
          ? totals.grand
          : buildings.reduce(function (s, b) {
              return s + b.price;
            }, 0),
    },
  );
  var total = rolled.total;
  total.rooms = buildings.reduce(function (s, b) {
    return s + b.rooms;
  }, 0);
  return {
    complete: rolled.complete,
    year: rolled.year,
    weatherCity: _pricingWeatherCityName(),
    yearlyBills: _pricingYearlyBillCounts(projId, buildings.map(function (b) { return b.building; })),
    buildings: buildings,
    total: total,
    display: rolled.display,
  };
}

// The client sentences of the estimate (the Cost Estimate tab and the Service Proposal print these, none words them again).
// est = the _pricingZoneCo2SavingsEstimate result; hasProgramming = the section holds the occupancy-based ventilation programming (Recommended);
// without it (Compliance) the sensors only prepare the rooms. Returns { savings, basis }; '' for a sentence that has no data. Every number is an estimate.
function _pricingZoneCo2EstimateText(est, hasProgramming, sensorQty) {
  var out = { savings: '', basis: '' };
  if (!est) return out;
  if (!hasProgramming) {
    out.savings = 'The sensors prepare these rooms for occupancy-based ventilation.';
    return out;
  }
  var d = est.display;
  if (!d || !(d.likely > 0)) return out;
  var usd = function (v) {
    return '$' + Math.round(v).toLocaleString('en-US');
  };
  // Recommended is the only option that holds the programming, so these figures are the Recommended option figures (the table above also shows Compliance prices).
  // The sentence names the optional sensors (not the whole Recommended option): the figures are of the sensors only.
  var subject = sensorQty > 0 ? 'The ' + sensorQty + ' optional CO2 ' + (sensorQty === 1 ? 'sensor' : 'sensors') : 'The optional CO2 sensors';
  out.savings =
    subject + ' (Recommended option): estimated savings ' + usd(d.likely) + ' per year' +
    (d.years ? '; estimated payback about ' + d.years + (d.years === 1 ? ' year' : ' years') : '') +
    '.';
  out.basis = _pricingEstimateBasisText(est.year, est.weatherCity, est.yearlyBills);
  return out;
}

/* ── Option savings estimate (Matt 2026-11-19: "Shouldn't we be able to estimate savings and payback? ... Make everything estimates.") ──
   THE one owner of the estimated annual savings and the simple payback of a set of priced rows (an option: Compliance, Recommended, Full Scope,
   or any part of one). The Cost Estimate tab, the Service Proposal and the Recommended membership rule read it; none computes its own.
   The room CO2 estimate (_pricingZoneCo2SavingsEstimate) stays the one source for the zone CO2 lines: this function calls it and never
   recomputes them. Estimates only: annual values, the Estimated value only (key 'likely').
     use           the building's newest 12 complete bill months (buildingAnnualUse): kWh, therms, electric cost, gas cost
     energy        the engineering formula of each measure (computations/measure-savings.js, msEstimate): quantities from the fan model, the
                   ECM Calculator physics and the typical-year weather bins; inputs and steps are returned with each item. No judged share saved.
     end uses      the base of each end use the formulas act on: fans from the fan model, cooling and heating from the HVAC Load Estimate Rules
                   of Thumb on the bill year (_pricingMeasureBuilding). A measure never saves more than the base of its end use.
     rates         the building's own blended rate per fuel (cost / use). A building with no gas meter takes the mean gas rate of the buildings of
                   the project that have one. No utility data = no estimate (the item stays as it is).
     savings       energy x rate per fuel, never a dollar delta
     overlap       per building and end use, what is left after several items = the product of (1 - saving / end-use base) over the items, not
                   the sum. An override item and its own sequence item in the same set count once.
     payback       simplePayback (computations/cost-lines.js), no incentive; price = the workbook share of the rows (totals.rowShares) or lineTotal
   Items with no owner in MS_OWNERS claim no energy (minimum outdoor air, freeze protection, offline check, boiler
   staging, discharge airflow, other devices): they stay in every option they are in today. The power meter has an owner since 2026-12-15 (msPowerMeter, demand limiting: dollars of billed kW);
   a building with no billed kW or no demand rate has no estimate for it (hasData false) and keeps its place. An item whose formula needs data the building
   does not have has no estimate (hasData false); an item with no formula (hot water reset) carries the reason and claims nothing.
   rows = priced rows of one option (labor and quantity overrides applied), estimate = _pricingGetEstimate, totals = _pricingComputeTotals of
   exactly these rows, ctx = optional object shared between calls (keeps the audit data of one build).
   Returns { claims, complete, year, items: [{ key, building, label, qty, price, claimed, exempt, hasData, years, over, kwh, therms, usd, rowIds,
             inputs: { likely }: [{ name, value, unit, level, source }], steps: { likely }: [{ name, formula, value }], reason }],
             buildings: [{ building, price, hasClaim, kwh, therms, usd, years }],
             total: { price, kwh, therms, usd: { likely }, years: { likely } },
             display: { likely, years } | null } with likely = the Estimated value (the only case).
   display = rounded for a client text ($ to the nearest 100, years whole). */
var PRICING_OPTION_SAVINGS_ESTIMATE = {
  // ESTIMATING ASSUMPTIONS, not measured values. Change a value here and every output follows. The energy of each measure is NOT here: it
  // comes from the engineering formulas of computations/measure-savings.js (Matt 2026-11-23, 8c5bfd4a: no judged "share saved").
  keepLimitYears: 10, // Matt 2026-11-19: Recommended keeps a savings unit only when its likely payback is this many years or less
  // Matt 2026-12-13 (a2b1cb35): "a constant monthly baseline not dependent on weather or month is a domestic water heater or kitchen not gas heating".
  // A building heats with gas when the weather part of its gas bills (total less the 3-lowest-month base load) is this many therms per 1,000 ft2 a year
  // or more; else electric. In the data of 2026-12-13 (months modeled from yearly totals): gas-heated buildings 85 to 198; a building with only water heating gas 8.2.
  gasHeatMinThermsPer1000Sqft: 30,
  // No real monthly split (annual bills only, months modeled from yearly totals, or meters the HVAC Load Estimate leaves out): the TOTAL gas per 1,000 ft2 decides.
  // 75 = 30 / 0.40: the weather part is about 40 percent of all gas in the weather-split months of the data (2026-12-13; those months were modeled, not real bills).
  gasHeatMinTotalThermsPer1000Sqft: 75,
};

// _pricingEstimateBuilding(projId, name, ctx): the building the savings estimates read: { use (psBuildingRates .use), unitCost { elec, gas }, m (_pricingMeasureBuilding) }, or null
// with no use or no audit data. ctx caches the audit data (ctx.ash, ctx.byName) and the buildings (ctx.bld) of one build. The ONE reader for the options and the baseline.
function _pricingEstimateBuilding(projId, name, ctx) {
  if (!ctx.ash) ctx.ash = typeof collectASHRAE36Data === 'function' ? collectASHRAE36Data(projId) || { buildings: [] } : { buildings: [] };
  if (!ctx.byName) {
    ctx.byName = {};
    (ctx.ash.buildings || []).forEach(function (b) {
      ctx.byName[b.name] = b;
    });
  }
  if (!ctx.bld) ctx.bld = {};
  if (ctx.bld[name] !== undefined) return ctx.bld[name];
  var rt = psBuildingRates(projId, name); // the ONE rate reader (computations/project-savings.js)
  var ab = ctx.byName[name];
  var out = null;
  if (rt && ab && rt.use.kwh > 0) {
    out = { use: rt.use, unitCost: { elec: rt.elec, gas: rt.gas || 0 }, m: _pricingMeasureBuilding(projId, name, rt.use, ab) };
    out.m.zoneConditioning = _pricingZoneConditioning(ctx, name);
  }
  ctx.bld[name] = out;
  return out;
}
// _pricingZoneConditioning(ctx, name): the facts the setpoint and schedule measures read (computations/measure-savings.js msZoneConditioning, B.zoneConditioning) for one library, from the
// Audit Report owners: _a36SetpointBuildingRows (average current setpoints and stored schedule of the zones, the standard setpoints, the zones that differ) and _a36OpportunityList (the units
// whose schedule runs around the clock or holds no occupied period). Windows are whole hours (start rounded down, stop rounded up); a library with no stored occupied period holds 0 to 24.
// Returns { current, proposed, currentWindow, scheduleCurrentWindow, proposedWindow, setpointShare, scheduleShare } or null with no setpoint reading.
function _pricingZoneConditioning(ctx, name) {
  if (typeof _a36SetpointBuildingRows !== 'function' || typeof _a36OpportunityList !== 'function' || !ctx.ash) return null;
  if (!ctx.setpointRows) ctx.setpointRows = _a36SetpointBuildingRows(ctx.ash).buildingRows || [];
  if (!ctx.opportunities) ctx.opportunities = _a36OpportunityList(ctx.ash) || [];
  var row = ctx.setpointRows.filter(function (r) { return r.name === name; })[0];
  var num = function (v) { return typeof v === 'number' && isFinite(v); };
  if (!row || row.singleZone || !num(row.avgHeat) || !num(row.avgCool) || !num(row.avgUnoccHeat) || !num(row.avgUnoccCool) || !num(row.unoccHeatDefault) || !num(row.unoccCoolDefault) || !num(row.recOccHeat) || !num(row.recOccCool)) return null;
  var window24 = { start: 0, stop: 24 };
  var fromMinutes = function (startMin, stopMin) {
    if (!num(startMin) || !num(stopMin) || !(stopMin > startMin)) return window24;
    return { start: Math.floor(startMin / 60), stop: Math.min(24, Math.ceil(stopMin / 60)) };
  };
  var clockMinutes = function (text) {
    var m = /^(\d+):(\d+)$/.exec(String(text || ''));
    return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
  };
  var scheduleOpp = ctx.opportunities.filter(function (o) { return o.bName === name && o.key === 'schedules'; })[0];
  return {
    current: { occHeat: row.avgHeat, occCool: row.avgCool, unoccHeat: row.avgUnoccHeat, unoccCool: row.avgUnoccCool },
    proposed: { occHeat: row.recOccHeat, occCool: row.recOccCool, unoccHeat: row.unoccHeatDefault, unoccCool: row.unoccCoolDefault },
    currentWindow: fromMinutes(row.avgEschStart, row.avgEschStop),
    scheduleCurrentWindow: window24,
    proposedWindow: fromMinutes(clockMinutes(row.recSchedStart), clockMinutes(row.recSchedStop)),
    setpointShare: { n: row.deviatorCount || 0, of: row.totalZones || 0 },
    scheduleShare: scheduleOpp ? { n: scheduleOpp.units || 0, of: scheduleOpp.total || 0 } : null,
  };
}
// _pricingBuildingHvac(B): the HVAC load of one building (B = _pricingEstimateBuilding) with the hours of each calendar month in which the heating and the cooling of the outdoor air work
// (msOutdoorAirMonthly: the occupied window of the typical year, the weights every weather part of the monthly savings split already uses). The yearly load is the base the overlap rule
// uses (_pricingMeasureBuilding .base: the HVAC Load Estimate, the Rules of Thumb only where it has no figure). svMonthlyHvacLoad lays it over the months. null with no building.
function _pricingBuildingHvac(B) {
  if (!B) return null;
  var hours = msOutdoorAirMonthly(B.m, 'heatEl');
  return {
    cool: B.m.base.cool,
    heatEl: B.m.base.heatEl,
    heatGas: B.m.base.heatGas,
    fan: B.m.endUse.fan && B.m.endUse.fan.annual > 0 ? B.m.endUse.fan.annual : 0,
    heatHours: hours.heatEl ? hours.heatEl.hours : null,
    coolHours: hours.cool ? hours.cool.hours : null,
  };
}
// _pricingProposalBaseline(projId, ctx): the ONE baseline of the Service Proposal: the 2025 use and cost by calendar month (buildingAnnualMonths, the same reader the monthly savings split uses)
// and the HVAC load of EVERY library with utility data, whatever option it is in. { libraries: [{ building, label, kwh[12], therms[12], cost[12], hvac }] } (hvac null when the building has no
// audit data). Libraries with no utility data (the WebCTRL server) are not in it.
function _pricingProposalBaseline(projId, ctx) {
  var libraries = [];
  var ash = ctx.ash || (typeof collectASHRAE36Data === 'function' ? collectASHRAE36Data(projId) : null);
  ((ash && ash.buildings) || []).forEach(function (b) {
    var id = _pricingUtilityBuildingId(projId, b.name);
    var use = id && typeof buildingAnnualMonths === 'function' ? buildingAnnualMonths(projId, id) : null;
    if (!use) return;
    libraries.push({ building: b.name, label: use.label, kwh: use.kwh, therms: use.therms, cost: use.cost, hvac: _pricingBuildingHvac(_pricingEstimateBuilding(projId, b.name, ctx)) });
  });
  return { libraries: libraries };
}
// Programs the estimate claims no energy for (the ranking puts them first; Recommended always keeps them): see the header.
function _pricingOptionClaims(key) {
  return msClaims(key);
}
// The utility building id of a building name (the id buildingAnnualUse reads), or null.
function _pricingUtilityBuildingId(projId, name) {
  var ud = typeof _a36UtilityBuilding === 'function' ? _a36UtilityBuilding({ project: { id: projId } }, { name: name }) : null;
  return ud ? ud.id : null;
}
// How many of the named buildings have bills that are only yearly totals (buildingAnnualUse .estimatedMonthly: every bill of the 12 months is an
// estimate split from the yearly total). The one reader of the flag for the proposal sentences. Returns { estimated, of } ('of' = buildings with a 12-month window).
function _pricingYearlyBillCounts(projId, names) {
  var counts = { estimated: 0, of: 0 };
  (names || []).forEach(function (name) {
    var use = typeof psBuildingUse === 'function' ? psBuildingUse(projId, name) : null;
    if (!use) return;
    counts.of++;
    if (use.estimatedMonthly) counts.estimated++;
  });
  return counts;
}
// The words after "utility bills (2025" or "utility use" that say the months of yearly bills are not real monthly bills; '' when every building has real monthly bills.
// counts = the _pricingYearlyBillCounts result.
var PRICING_YEARLY_BILLS_WORDS = 'yearly totals; the months are split from the yearly total by a weather model';
function _pricingYearlyBillsNote(counts) {
  if (!counts || !counts.estimated) return '';
  if (counts.estimated === counts.of) return PRICING_YEARLY_BILLS_WORDS;
  return 'for ' + counts.estimated + ' of the ' + counts.of + ' buildings the bills are ' + PRICING_YEARLY_BILLS_WORDS;
}
/* The fuel of the zone reheat of one building: ONE reader, the heating type of the zone terminals (equipResults[].heatingType, made by
   _emDeriveHeatingType, the Equipment Matrix owner; electric reheat and heat pump terminals = electric, hydronic = gas). A terminal with no known type does
   not vote. The larger group of known terminals decides; no known terminal (or a tie) takes the fuel of the bill rule (billHeat = _pricingHeatFuel).
   Returns { fuel: 'electric' | 'gas', source: { level, text } }. */
function _pricingReheatFuel(zones, billHeat) {
  var billHeatFuel = billHeat.fuel;
  var electricCount = 0;
  var gasCount = 0;
  zones.forEach(function (zone) {
    var type = zone.heatingType;
    if (!type || !type.known) return;
    if (type.key === 'hydronic') gasCount++;
    else electricCount++;
  });
  var known = electricCount + gasCount;
  if (electricCount === gasCount) {
    return { fuel: billHeatFuel, source: { level: 'bill', text: 'the bills: ' + billHeat.text + '; ' + (known ? 'the reheat points of the terminal units are split evenly' : 'no terminal unit shows a reheat point') } };
  }
  var fuel = electricCount > gasCount ? 'electric' : 'gas';
  var count = fuel === 'electric' ? electricCount : gasCount;
  return { fuel: fuel, source: { level: 'matrix', text: count + ' of ' + zones.length + ' terminal units have ' + (fuel === 'electric' ? 'electric' : 'hot water') + ' reheat points (Equipment Matrix heating type)' } };
}
/* The building facts every measure formula reads (computations/measure-savings.js): ONE reader for them. Returns the B of measure-savings.js.
   use = buildingAnnualUse (the stated bill year), ab = the audit building (collectASHRAE36Data: equipment counts and zone schedules).
   fan model     fanBuildingUnitModels (fan-savings.js; the same units and defaults the Fan Savings template and getEndUse use), total electricity = the
                 bill year kWh; the fan base is capped by the building kWh less cooling and electric heating (the rule of _fanEndUse)
   cooling, heat hvacRuleOfThumbEnduse (app/calculators.js): the Rules of Thumb of the HVAC Load Estimate on the bill year totals
   weather       the occupied window of the BAS zone schedules x the typical year of MS_WEATHER_CITY (computations/measure-savings.js) (msOccupiedBins; the air handler CO2
                 measure runs the hourly model on the same city: weatherCity, heatTargetF, coolTargetF)
   endUse        getEndUse (computations/end-use.js): the HVAC Load Estimate use of cooling, heating (electric, gas) and fans, the base each saving is scaled to (Matt 2026-12-09,
                 C-2026-12-09-2); { annual: null } when the building has no HVAC Load Estimate (the saving stays as modeled)
   reheatEquipment, satNow, fanSpeed   what the unit data shows (Matt 2026-12-09, C-2026-12-09-3): terminal units with a reheat coil or heating valve point (a dual-duct unit,
                 category ddvav, heats from the hot deck: its heating type read from a hot deck supply temperature does not count), the stored supply air setpoint of an enabled
                 override (en_auditseq sat_fixed_override; the mean of the air units that hold one), the supply fan speed readings of the air units */
/* The heating fuel of a building (the proposal rule, one place).
   Real monthly gas bills (_hvlGasHeatShare source 'baseload', app/calculators.js, and use.estimatedMonthly false): the heating gas = the bills less the base load of the
   3 lowest months (water heating and kitchen); gasHeatMinThermsPer1000Sqft therms per 1,000 ft2 or more = gas.
   No real monthly split (annual bills, months modeled from yearly totals (use.estimatedMonthly), or meters the HVAC Load Estimate leaves out): the total gas use
   (use.therms) of gasHeatMinTotalThermsPer1000Sqft per 1,000 ft2 or more = gas. No gas use = electric. No floor area: any gas = gas. Returns { fuel: 'gas' | 'electric', text } (the rule with the real values). */
function _pricingHeatFuel(projId, bid, use) {
  var K = PRICING_OPTION_SAVINGS_ESTIMATE;
  var therms = use.therms || 0;
  if (!(therms > 0)) return { fuel: 'electric', text: 'no gas use on the bills' };
  var share = bid ? _hvlGasHeatShare(projId, bid) : null;
  // The monthly split counts only when the months are real bills: a building whose months are modeled from yearly totals (use.estimatedMonthly) takes the total-gas test
  // (2026-12-14, C-2026-12-14-2 decision 5).
  var monthly = !!share && share.source === 'baseload' && !use.estimatedMonthly;
  var gas = monthly ? share.heatingTherms || 0 : therms;
  var lim = monthly ? K.gasHeatMinThermsPer1000Sqft : K.gasHeatMinTotalThermsPer1000Sqft;
  var per1000 = use.sqft > 0 ? (gas / use.sqft) * 1000 : null;
  var fuel = (per1000 === null ? gas > 0 : per1000 >= lim) ? 'gas' : 'electric';
  var perText = per1000 === null ? '' : ' = ' + per1000.toFixed(1) + ' therms per 1,000 ft\u00b2';
  if (monthly) {
    return { fuel: fuel, text: Math.round(gas).toLocaleString('en-US') + ' therms a year follow the weather: the gas bills less the base load of the 3 lowest months (water heating and kitchen)' + perText + '; a building heats with gas when ' + lim + ' or more therms per 1,000 ft\u00b2 a year follow the weather, otherwise electric' };
  }
  return { fuel: fuel, text: 'the gas bills give no monthly split: ' + Math.round(gas).toLocaleString('en-US') + ' therms a year in total' + perText + '; with no monthly split a building heats with gas when it uses ' + lim + ' or more therms per 1,000 ft\u00b2 a year, otherwise electric' };
}
/* The base of an end use for the overlap rule and the caps: ONE figure per building and end use, the HVAC Load Estimate (getEndUse, computations/end-use.js; 2026-12-14,
   C-2026-12-14-2 decision 4). The Rules of Thumb figure of the bill year (hvacRuleOfThumbEnduse) stands in only where the building has NO HVAC Load Estimate figure at all
   (hasEstimate false: no end use reads above 0). Once the building has an HVAC Load Estimate, a 0 of one end use is a real figure (the bills show no winter rise: no electric
   heating), never a missing one: the two models must not be mixed, or cooling + heating would exceed the HVAC kWh of the building. endUse = a readEndUse result of _pricingMeasureBuilding. */
function _pricingEndUseBase(endUse, ruleOfThumb, hasEstimate) {
  if (endUse && endUse.annual > 0) return endUse.annual;
  return hasEstimate && endUse && endUse.annual === 0 ? 0 : ruleOfThumb;
}
// The source words of an end use of the HVAC Load Estimate in the Service Proposal (review round 2, fix 5). Where every bill of the 12 months is a yearly total split into months
// (use.estimatedMonthly), the base is not "measured from the monthly bills": it says the yearly-bills words (PRICING_YEARLY_BILLS_WORDS). A part after a comma starts in lower case.
function _pricingEndUseSourceLabel(e, use) {
  if (use && use.estimatedMonthly && e.basis === 'measured') return 'HVAC Load Estimate: from the bills, ' + PRICING_YEARLY_BILLS_WORDS;
  return String(e.sourceLabel == null ? '' : e.sourceLabel).replace(/, From /, ', from ');
}
function _pricingMeasureBuilding(projId, name, use, ab) {
  var K = PRICING_ZONE_CO2_ESTIMATE;
  var c = ab.equipCounts || {};
  var bid = _pricingUtilityBuildingId(projId, name);
  var units = fanBuildingUnitModels(projId, bid, use.kwh);
  var heatFuelRule = _pricingHeatFuel(projId, bid, use);
  var heatFuel = heatFuelRule.fuel;
  var eu = hvacRuleOfThumbEnduse(projId, bid, use.kwh, use.therms || 0, heatFuel === 'electric') || { coolKwh: 0, heatKwh: 0, heatGasTherms: 0 };
  var readEndUse = function (endUseKey) {
    var e = typeof getEndUse === 'function' ? getEndUse(projId, bid, endUseKey) : null;
    return e ? { annual: e.annual, label: e.label, unit: e.unit, sourceLabel: _pricingEndUseSourceLabel(e, use), basis: e.basis } : null;
  };
  var endUse = { cool: readEndUse('cooling'), heatEl: readEndUse('heatingElectric'), heatGas: readEndUse('heatingGas'), fan: readEndUse('fans') };
  var hasEstimate = [endUse.cool, endUse.heatEl, endUse.heatGas].some(function (e) {
    return !!e && e.annual > 0;
  });
  var coolBase = _pricingEndUseBase(endUse.cool, eu.coolKwh, hasEstimate);
  var cap = use.kwh - coolBase - _pricingEndUseBase(endUse.heatEl, eu.heatKwh, hasEstimate);
  var zones = (ab.equipResults || []).filter(function (eq) {
    return typeof EM_SPACE_TYPE_ZONE_TERMINAL_CATS !== 'undefined' && EM_SPACE_TYPE_ZONE_TERMINAL_CATS[eq.category];
  });
  var reheat = _pricingReheatFuel(zones, heatFuelRule);
  // A reheat fuel other than the building heat fuel (a gas-heated building with electric reheat) needs the end-use base of its own fuel: the same Rules of
  // Thumb with that fuel (base.heatEl or base.heatGas below), so the reheat saving is capped by a base of its own fuel.
  var euReheat = reheat.fuel === heatFuel ? eu : hvacRuleOfThumbEnduse(projId, bid, use.kwh, use.therms || 0, reheat.fuel === 'electric') || { coolKwh: 0, heatKwh: 0, heatGasTherms: 0 };
  // the schedules of the zone terminals; a building with air handler schedules only takes those
  var win = _pricingBuildingOccupiedWindow(zones) || _pricingBuildingOccupiedWindow(ab.equipResults);
  var reheatEquipment = zones.length
    ? { terminals: zones.length, withReheat: zones.filter(function (zone) { return zone.heatingType && zone.heatingType.known && zone.category !== 'ddvav'; }).length }
    : null;
  var satValues = [];
  if (typeof _a36DetSequenceIds === 'function' && typeof _a36DisplayName === 'function') {
    (ab.equipResults || []).forEach(function (eq) {
      if (['ahu', 'rtu', 'doas'].indexOf(eq.category) < 0) return;
      _a36DetSequenceIds(eq.name, _a36DisplayName(ab), projId).forEach(function (seqRow) {
        if (seqRow.id === 'sat_fixed_override' && seqRow.status === 'enabled' && seqRow.value > 0) satValues.push(seqRow.value);
      });
    });
  }
  var satNow = satValues.length
    ? { value: satValues.reduce(function (s, v) { return s + v; }, 0) / satValues.length, units: satValues.length, source: 'the WebCTRL program screen of ' + satValues.length + (satValues.length === 1 ? ' air unit' : ' air units') + ': the supply air setpoint override is enabled' }
    : null;
  var speedReading = typeof fanBuildingSpeedReading === 'function' ? fanBuildingSpeedReading(projId, bid) : null; // computations/fan-savings.js: the one reader of the fan rows
  var fanSpeed = speedReading
    ? { share: speedReading.share, units: speedReading.units, source: 'Equipment Matrix: the supply fan speed reading of ' + speedReading.units + (speedReading.units === 1 ? ' air unit' : ' air units') + ', one stored snapshot' }
    : null;
  // No BAS schedule: the default window (70 hours a week, MS_DEFAULT_WINDOW); the estimate is never left empty for a missing schedule
  var windowInfo = win
    ? { start: win.start, stop: win.stop, level: 'matrix', source: 'the mean start and stop of the BAS schedules of the building' }
    : { start: MS_DEFAULT_WINDOW.start, stop: MS_DEFAULT_WINDOW.stop, level: 'default', source: 'default: 70 hours a week (3,640 h a year) = 10 hours a day, every day; the building has no BAS schedule' };
  win = { start: windowInfo.start, stop: windowInfo.stop };
  return {
    sqft: use.sqft || 0,
    heatFuel: heatFuel,
    heatFuelText: heatFuelRule.text,
    reheatFuel: reheat.fuel,
    reheatFuelSource: reheat.source,
    afue: K.afue,
    cop: K.cop,
    heatBalanceF: K.heatBalanceF,
    counts: {
      ahu: Math.max(1, (c.ahu || 0) + (c.rtu || 0) + (c.doas || 0)),
      box: (c.vav || 0) + (c.ddvav || 0) + (c.fpb || 0) + (c.fcu || 0), // 0 = the Equipment Matrix lists none (unknown, not proof of none)
      fcu: c.fcu || 0, // the fan coil units inside box (the Audit Report terminal unit count leaves them out); display only
    },
    fanUnits: units,
    fanCapKwh: cap > 0 ? cap : null,
    endUse: endUse,
    reheatEquipment: reheatEquipment,
    satNow: satNow,
    fanSpeed: fanSpeed,
    base: {
      cool: coolBase,
      heatEl: _pricingEndUseBase(endUse.heatEl, reheat.fuel === 'electric' ? euReheat.heatKwh : eu.heatKwh, hasEstimate),
      heatGas: _pricingEndUseBase(endUse.heatGas, reheat.fuel === 'gas' ? euReheat.heatGasTherms : eu.heatGasTherms, hasEstimate),
    },
    window: windowInfo,
    demand: typeof buildingMonthDemand === 'function' ? buildingMonthDemand(projId, bid) : null, // the billed kW of the 12 months (the power meter: demand limiting)
    bins: msOccupiedBins(BAS_WEATHER_BINS, MS_WEATHER_CITY, win.start, win.stop),
    binsByMonth: msOccupiedBinsByMonth(BAS_WEATHER_BINS, MS_WEATHER_CITY, win.start, win.stop),
    heatTargetF: K.heatTargetF,
    coolTargetF: K.coolTargetF,
    weatherCity: MS_WEATHER_CITY,
  };
}
// Kept (_pricingKeep) when no ctx is given: ctx is an in/out object (the building facts the caller reads afterwards), so a call with a ctx always computes.
function _pricingOptionSavingsEstimate(projId, rows, estimate, totals, ctx) {
  if (ctx) return _pricingOptionSavingsEstimateUncached(projId, rows, estimate, totals, ctx);
  return _pricingKeep('optionSavings', projId, [rows, estimate, totals], function () {
    return _pricingOptionSavingsEstimateUncached(projId, rows, estimate, totals, null);
  });
}
function _pricingOptionSavingsEstimateUncached(projId, rows, estimate, totals, ctx) {
  var K = PRICING_OPTION_SAVINGS_ESTIMATE;
  ctx = ctx || {};
  var toggles = (estimate && estimate.rowToggles) || {};
  var shares = totals && totals.rowShares ? totals.rowShares : null;
  var priceOf = function (r) {
    var k = r._baseId || r.id;
    var v = shares && shares[k] != null ? shares[k] : r.lineTotal;
    return v || 0;
  };
  var active = (rows || []).filter(function (r) {
    return toggles[r._baseId || r.id] !== false;
  });
  // The items: a unit (a savings sequence and the hardware it claims, _pricingBuildRoiUnits) or one row.
  var items = [];
  var inUnit = {};
  _pricingBuildRoiUnits(active).forEach(function (u) {
    var rs = [u.seqRow].concat(u.hwRows);
    rs.forEach(function (r) {
      inUnit[r.id] = true;
    });
    items.push({ key: u.seqRow.seqKey, building: u.seqRow.building, qty: u.seqRow.qty || 0, rows: rs, label: u.seqRow.item, unit: true, hwGroup: u.seqRow._hwGroup });
  });
  active.forEach(function (r) {
    if (inUnit[r.id]) return;
    // The disabled economizers of a library (the row "Enable the disabled sequences"): the one economizer model (msEconomizer, key ahu_economizer) for those units,
    // with their share of the row price. The other disabled sequences (freeze protection, pump run on a safety trip, plant lockout) claim no energy.
    if (r.oppKey === 'disabledSequences' && r.econDisabledQty > 0) {
      items.push({ key: 'ahu_economizer', building: r.building, qty: r.econDisabledQty, rows: [r], label: 'Economizer', unit: false, priceShare: r.econDisabledQty / Math.max(r.disabledQty || r.econDisabledQty, 1) });
      return;
    }
    items.push({ key: r.oppKey || r.seqKey || '', building: r.building, qty: r.qty || 0, rows: [r], label: r.item, unit: false });
  });
  var bldOf = function (name) {
    return _pricingEstimateBuilding(projId, name, ctx);
  };
  var zero = function () {
    return { low: 0, likely: 0, high: 0 };
  };
  // Each item alone: its own energy and dollars.
  items.forEach(function (it) {
    it.price = it.rows.reduce(function (s, r) {
      return s + priceOf(r);
    }, 0) * (it.priceShare || 1);
    it.rowIds = it.rows.map(function (r) {
      return r.id;
    });
    it.claimed = _pricingOptionClaims(it.key);
    it.exempt = it.key === 'vav_dcv'; // priced by the room CO2 estimate, never by the payback rule
    it.hasData = false;
    it.kwh = zero();
    it.therms = zero();
    it.usd = zero();
    var B = it.claimed && !it.exempt ? bldOf(it.building) : null;
    if (!B) return;
    var est = msEstimate(it.key, B.m, it.qty);
    if (!est) return; // no floor area or no weather: no estimate (kept)
    if (est.none) {
      it.reason = est.reason; // no formula: nothing claimed
      return;
    }
    if (est.reason) it.reason = est.reason; // does not apply: saving 0 with the reason (hasData, so the 10-year rule treats it)
    it.hasData = true;
    it.ms = est;
    it.inputs = {};
    it.steps = {};
    MS_CASES.forEach(function (k) {
      it.kwh[k] = est[k].kwh;
      it.therms[k] = est[k].therms;
      it.usd[k] = psDollars(est[k].kwh, est[k].therms, B.unitCost) + (est[k].demandUsd || 0); // the one pricing rule; the demand limiting dollars of a power meter (msPowerMeter) are billed kW, no energy
      it.inputs[k] = est[k].inputs;
      it.steps[k] = est[k].steps;
    });
  });
  // The room CO2 lines (dense rooms), from their own owner.
  var co2 = null;
  var co2Rows = active.filter(_pricingIsOptionalZoneCo2Row);
  if (co2Rows.length) {
    var dense = _pricingDenseOptionalRows(co2Rows).optional;
    if (dense.length) co2 = _pricingZoneCo2SavingsEstimate(projId, dense, estimate, _pricingComputeTotals(dense, estimate, projId));
  }
  var co2Of = function (name) {
    var hit = null;
    ((co2 && co2.buildings) || []).forEach(function (b) {
      if (b.building === name) hit = b;
    });
    return hit;
  };
  items.forEach(function (it) {
    if (it.key !== 'vav_dcv' || it.hwGroup !== 'gap') return;
    var cb = co2Of(it.building);
    if (!cb || !cb.usd) return;
    it.hasData = true;
    MS_CASES.forEach(function (k) {
      it.kwh[k] = cb.kwh[k];
      it.therms[k] = cb.therms[k];
      it.usd[k] = cb.usd[k];
    });
  });
  items.forEach(function (it) {
    it.years = it.hasData ? simplePayback(it.price, 0, it.usd.likely).years : null;
    it.over = it.claimed && !it.exempt && it.hasData && it.price > 0 && (it.years === null || it.years > K.keepLimitYears);
  });
  // Per building: price, overlap, totals: ONE function (computations/project-savings.js psRollUp), the same one the Energy Savings tab reads.
  var rollItems = items.map(function (it) {
    var bb = bldOf(it.building);
    return {
      key: it.key, building: it.building, price: it.price, claimed: it.claimed, exempt: it.exempt, hasData: it.hasData, ms: it.ms,
      bldOk: !!bb, unitCost: bb ? bb.unitCost : null, useLabel: bb ? bb.use.label : null,
    };
  });
  ((co2 && co2.buildings) || []).forEach(function (cb) {
    // The saving of the room CO2 sensors goes through the overlap rule with the other measures of the building (Manager, review round 2, M1): its end-use parts (byUse),
    // the base of each end use (the same base as the measures: _pricingMeasureBuilding .base) and its months (monthly).
    var coBld = bldOf(cb.building);
    rollItems.push({ co2: true, building: cb.building, hasData: !!cb.usd, kwh: cb.kwh, therms: cb.therms, usd: cb.usd, rooms: cb.rooms, heatFuel: cb.heatFuel, heatFuelText: cb.heatFuelText, useLabel: cb.year || null, byUse: cb.byUse || null, baseByUse: coBld ? coBld.m.base : null, monthly: cb.monthly || null });
  });
  var names = [];
  rollItems.forEach(function (it) {
    if (it.building && names.indexOf(it.building) === -1) names.push(it.building);
  });
  var rolled = psRollUp(rollItems, {
    totalPrice: totals && totals.grand != null ? totals.grand : null,
    external: _pricingExternalUse(projId, names),
  });
  return {
    claims: rolled.claims,
    complete: rolled.complete,
    year: rolled.year,
    items: items.map(function (it) {
      return {
        key: it.key, building: it.building, label: it.label, qty: it.qty, price: it.price, claimed: it.claimed, exempt: it.exempt,
        unit: it.unit, hasData: it.hasData, years: it.years, over: it.over, kwh: it.kwh, therms: it.therms, usd: it.usd, rowIds: it.rowIds,
        inputs: it.inputs || null, steps: it.steps || null, reason: it.reason || null,
        // for the derived measure list (_pricingDerivedMeasures): what psRollUp needs
        ms: it.ms || null, bldOk: !!bldOf(it.building), unitCost: bldOf(it.building) ? bldOf(it.building).unitCost : null,
        useLabel: bldOf(it.building) ? bldOf(it.building).use.label : null, hwGroup: it.hwGroup || null,
      };
    }),
    co2: rollItems.filter(function (it) {
      return it.co2;
    }), // the room CO2 lines of the option (per building), for the derived measure list
    weatherCity: _pricingWeatherCityName(),
    yearlyBills: _pricingYearlyBillCounts(projId, names),
    buildings: rolled.buildings,
    total: rolled.total,
    display: rolled.display,
  };
}

/* The saving of the optional room CO2 sensors of Recommended AFTER the overlap with the Recommended measures (review round 3, fix 21; the Manager's rule, the same as Full Scope):
   both cut the outdoor air of the same units, so the sensors take their share of the same end-use base as the measures (psRollUp). optionalEst = the standalone estimate of the
   sensors (_pricingZoneCo2SavingsEstimate); optionEst = the estimate of the Recommended rows alone; combinedEst = the estimate of the Recommended rows plus the optional rows
   (the same owner, _pricingOptionSavingsEstimate). The saving of the sensors = combined less Recommended alone, per building and in total; the price and the years rule are unchanged. */
function _pricingOptionalCo2AfterOverlap(optionalEst, optionEst, combinedEst) {
  if (!optionalEst || !optionalEst.total || !optionEst || !optionEst.total || !combinedEst || !combinedEst.total) return optionalEst;
  var diff = function (a, b) {
    return { likely: (a ? a.likely : 0) - (b ? b.likely : 0) };
  };
  var byName = function (list, name) {
    return (list || []).filter(function (x) { return x.building === name; })[0] || null;
  };
  var out = {};
  Object.keys(optionalEst).forEach(function (k) {
    out[k] = optionalEst[k];
  });
  out.buildings = optionalEst.buildings.map(function (b) {
    var c = byName(combinedEst.buildings, b.building);
    if (!b.usd || !c) return b;
    var r = byName(optionEst.buildings, b.building);
    var nb = {};
    Object.keys(b).forEach(function (k) {
      nb[k] = b[k];
    });
    nb.kwh = diff(c.kwh, r && r.kwh);
    nb.therms = diff(c.therms, r && r.therms);
    nb.usd = diff(c.usd, r && r.usd);
    nb.years = simplePayback(b.price, 0, nb.usd.likely).years;
    return nb;
  });
  var total = {};
  Object.keys(optionalEst.total).forEach(function (k) {
    total[k] = optionalEst.total[k];
  });
  total.kwh = diff(combinedEst.total.kwh, optionEst.total.kwh);
  total.therms = diff(combinedEst.total.therms, optionEst.total.therms);
  total.usd = diff(combinedEst.total.usd, optionEst.total.usd);
  total.years = { likely: simplePayback(total.price, 0, total.usd.likely).years };
  out.total = total;
  out.display = optionalEst.display ? { likely: psRound100(total.usd.likely), years: psYears(total.years.likely) } : optionalEst.display;
  return out;
}

// The end-use quantities of the hand-entered ECM measures of the Energy Savings matrix, by building NAME (names = the buildings of the estimate):
// they act on the same end uses first (psRollUp, external), so a measure in the matrix and the same work in the proposal count once. A project
// with a contract is left alone (decision 2026-11-30, 9202bf53): its matrix measures are installed work, and the end-use base of the estimate
// (buildingAnnualUse) is the last 12 months of bills, which already hold their savings; netting them again would count them twice.
function _pricingExternalUse(projId, names) {
  if (typeof projHasContract === 'function' && projHasContract(projId)) return [];
  var sd = typeof getProjSavingsData === 'function' ? getProjSavingsData(projId) : null;
  var out = [];
  ((sd && sd.measures) || []).forEach(function (m) {
    if (m.selected === false) return;
    var x = psExternalUse(m, typeof ECM_MEASURE_FIELD_MAP !== 'undefined' ? ECM_MEASURE_FIELD_MAP : null);
    if (!x) return;
    names.forEach(function (n) {
      if (_pricingUtilityBuildingId(projId, n) === x.building) out.push({ building: n, byUse: x.byUse });
    });
  });
  return out;
}

// The display rounding of every estimate: dollars to the nearest $100, payback to whole years (at least 1). The option line and the
// per-item cells of the Cost Estimate table both use these two (Matt 2026-11-23, 5df0a14e).
function _pricingEstimateRound100(v) {
  return psRound100(v);
}
function _pricingEstimateYears(y) {
  return psYears(y);
}
// The payback of one item or line as the tables print it: whole years, "<1" under one year (not 1), null when there is none.
function _pricingEstimateYearsText(years) {
  var yrs = _pricingEstimateYears(years);
  return yrs === null ? null : years < 1 ? '<1' : String(yrs);
}
// The estimated savings and payback of one cost line of the Service Proposal (an opportunity line of the Itemized Measures tables): the sum of the
// items of _pricingOptionSavingsEstimate (est) that start on one of the rows of the line (the rule of the Cost Estimate tab, which shows an item on its
// first row), shown with the same rounding and years text as the tab. Returns { savings: '$28,700', years: '4' } or null when no item of the line
// has an estimate (a line with no energy claim, no utility data, or no saving).
function _pricingLineSavingsText(est, rows) {
  var line = _pricingLineSavings(est, rows);
  if (!line || !(_pricingEstimateRound100(line.usd) > 0)) return null;
  return { savings: '$' + Math.round(_pricingEstimateRound100(line.usd)).toLocaleString('en-US'), years: _pricingEstimateYearsText(line.years) };
}
// The ONE value of the estimated saving of one cost line: { usd (per year, signed), years (simple payback, null when none), price } or null when no item of the line has an estimate. The Cost
// Estimate tab prints it as whole years rounded to $100 (_pricingLineSavingsText, Matt 2026-11-23); the Service Proposal prints the same value as whole dollars with one decimal of payback
// (Manager 2026-12-14, report-engine.js _rptA36ItemizedSavingsCells).
function _pricingLineSavings(est, rows) {
  var ids = {};
  (rows || []).forEach(function (r) { // skip-ok: no rows: no line ids to mark, so the saving is null (the result for a line with no item)
    ids[r.id] = true;
  });
  var price = 0;
  var likely = 0;
  var any = false;
  ((est && est.items) || []).forEach(function (it) {
    if (!it.hasData || !it.rowIds || !it.rowIds.length || !ids[it.rowIds[0]]) return;
    any = true;
    price += it.price;
    likely += it.usd.likely;
  });
  if (!any) return null;
  return { usd: likely, years: simplePayback(price, 0, likely).years, price: price };
}
// One item of _pricingOptionSavingsEstimate(...).items as the table shows it (the Cost Estimate tab; the Service Proposal prints _pricingLineSavingsText).
// Returns { savings, years, title }: cell HTML, and a dash when the item has no energy claim or no formula result.
// projId (optional): the savings and the payback open the formula trace of the item (lib/calc-trace.js; the trace is svMeasureTrace of app/energy-savings.js,
// the one the Energy Savings tab shows for the same measure).
function _pricingItemSavingsCellsHTML(it, projId) {
  var dash = '<span style="color:var(--text3)">—</span>';
  if (!it) return { savings: dash, years: dash, title: '' };
  if (!it.hasData) return { savings: dash, years: dash, title: it.reason ? it.reason : '' };
  var usd = function (v) {
    return '$' + Math.round(v).toLocaleString('en-US');
  };
  var yt = _pricingEstimateYearsText(it.years);
  var savings = usd(_pricingEstimateRound100(it.usd.likely));
  var years = yt === null ? dash : _escHtml(yt);
  if (projId) {
    var key = 'item:' + projId + ':' + it.rowIds[0];
    var m = it.ms ? it : Object.assign({}, it, { co2: true }); // an item without a formula estimate is a room CO2 line
    calcTraceRegister(key, function () {
      return svMeasureTrace(m, typeof PRICING_ZONE_CO2_ESTIMATE !== 'undefined' ? PRICING_ZONE_CO2_ESTIMATE : null, projId);
    });
    savings = calcTraceLink(savings, key);
    if (yt !== null) {
      calcTraceRegister(key + ':payback', function () {
        return _pricingItemCostTrace(it, m, projId);
      });
      years = calcTraceLink(years, key + ':payback');
    }
  }
  return { savings: savings, years: years, title: it.reason ? it.reason : '' };
}
// The trace of the payback cell of one item: the payback block first (cost, savings per year, cost / savings, the rounding of the cell), then the trace of the
// savings. Every value is read from the item: price and years from _pricingOptionSavingsEstimate (simplePayback), usd from psDollars; the text of the cell
// from _pricingEstimateYearsText. Nothing is calculated here.
function _pricingItemCostTrace(it, m, projId) {
  var trace = svMeasureTrace(m, typeof PRICING_ZONE_CO2_ESTIMATE !== 'undefined' ? PRICING_ZONE_CO2_ESTIMATE : null, projId);
  var yt = _pricingEstimateYearsText(it.years);
  trace.lead = [
    { kind: 'heading', text: 'Payback of this item' },
    {
      kind: 'table',
      headers: ['Value', 'Amount', 'Basis'],
      rows: [
        ['Item cost', _svUsdCents(it.price), 'the price of the item in the Cost Estimate'],
        ['Estimated savings per year', _svUsdCents(it.usd.likely), 'from the savings trace below'],
        ['Simple payback = cost / yearly savings', _svUsdCents(it.price) + ' / ' + _svUsdCents(it.usd.likely) + ' = <b>' + _svNum(it.years, 4) + ' years</b>', 'shown in the cell as <b>' + _escHtml(yt) + '</b> (' + (it.years < 1 ? 'under one year shows as &lt;1' : 'whole years, at least 1') + '). No incentive is taken off.'],
      ],
      right: [1],
    },
  ];
  return trace;
}
// The option result as svOptionTrace reads it: the estimate of _pricingOptionSavingsEstimate plus its members (the items with an energy claim and data, and
// the room CO2 lines), the same list _pricingDerivedMeasures builds for the Energy Savings tab.
function _pricingOptionTraceInput(est) {
  var members = (est.items || []).filter(function (it) {
    return it.claimed && it.hasData;
  });
  (est.co2 || []).forEach(function (c) {
    members.push({ co2: true, key: 'vav_dcv', building: c.building, label: _pricingZoneCo2Label(c.rooms), kwh: c.kwh, therms: c.therms, usd: c.usd });
  });
  return Object.assign({}, est, { members: members });
}
// The label of the room CO2 line of a building (the derived measure list and the option trace print this one text).
function _pricingZoneCo2Label(rooms) {
  return 'Room CO2 sensors: occupancy-based ventilation (' + rooms + ' room' + (rooms === 1 ? '' : 's') + ')';
}

// The item a merged row (hardware row + sequence row) of the Cost Estimate table shows. A sequence that claims several hardware rows is merged once per
// hardware row, so its item (it starts on the sequence row) would show on each of those rows; it shows on the first merged row the draw reaches and is
// null on the others (a dash). itemByRowId: first row id -> item; shownOn: item first row id -> hardware row id (one object per draw, filled here).
function _pricingItemOfMergedRow(itemByRowId, shownOn, hwRow, seqRow) {
  var it = itemByRowId[seqRow.id] || itemByRowId[hwRow.id];
  if (!it) return null;
  var k = it.rowIds[0];
  if (shownOn[k] === undefined) shownOn[k] = hwRow.id;
  return shownOn[k] === hwRow.id ? it : null;
}
// The client sentence under the cost of an option (Cost Estimate tab and Service Proposal print this one text). tier = the option key.
// Returns '' when the estimate has no data (no sentence is better than a wrong one).
function _pricingOptionEstimateText(est, tier) {
  var d = est && est.display;
  if (!d || !(d.likely > 0)) return '';
  var usd = function (v) {
    return '$' + Math.round(v).toLocaleString('en-US');
  };
  return (
    'Estimated savings ' + usd(d.likely) + ' per year' +
    (d.years ? '; estimated payback about ' + d.years + (d.years === 1 ? ' year' : ' years') : '') + '.'
  );
}
// The estimated savings and payback of a whole option as table cells (the total row of the Service Proposal Itemized Measures tables): the same
// display values as _pricingOptionEstimateText. Returns { savings: '$28,700', years: '4' } or null when the estimate has no data.
function _pricingOptionTotalCells(est) {
  var d = est && est.display;
  if (!d || !(d.likely > 0)) return null;
  return { savings: '$' + Math.round(d.likely).toLocaleString('en-US'), years: d.years ? String(d.years) : null };
}
// The top line of the Cost Estimate tab (Matt 2026-11-23, 5df0a14e): the same display values as _pricingOptionEstimateText, in short form.
// Returns '' when the estimate has no data.
function _pricingOptionTopLineText(est, tier) {
  var d = est && est.display;
  if (!d || !(d.likely > 0)) return '';
  var usd = function (v) {
    return '$' + Math.round(v).toLocaleString('en-US');
  };
  return (
    'Estimated savings ' + usd(d.likely) + ' per year' +
    (d.years ? ' · payback about ' + d.years + (d.years === 1 ? ' year' : ' years') : '')
  );
}
// The one basis sentence of every estimate (the room CO2 estimate and the options print this one text).
function _pricingEstimateBasisText(year, weatherCity, yearlyBills) {
  var yearlyNote = _pricingYearlyBillsNote(yearlyBills);
  return (
    'Savings are estimated with engineering formulas for each measure (fan and pump laws, airflow and heat transfer' +
    (weatherCity ? ' with typical ' + weatherCity + ' weather' : '') +
    ") from each building's " + (year ? year + ' ' : '') + 'utility use' + (yearlyNote ? ' (' + yearlyNote + ')' : '') + ' and its equipment.'
  );
}

/* The membership rule of Recommended (Matt 2026-11-19): a savings item stays only when its likely payback is
   PRICING_OPTION_SAVINGS_ESTIMATE.keepLimitYears or less. Items with no energy claim (minimum outdoor air, freeze protection,
   the offline check, ...), a power meter with no billed kW, and items with no utility data always stay. recRows = the candidate rows of Recommended (ids are final). Workbook shares
   depend on the set, so the rule runs again after every removal until nothing is left to remove. Returns { rows, notNow, scores }:
   rows = the kept rows (each item row carries _rankScore: the estimated payback ranking, 1000 for an item with no energy claim, else 100 /
   likely years), notNow = [{ building, key, label, years }] the removed items. */
function _pricingApplyEstimateMembership(projId, recRows, estimate) {
  var ctx = {};
  var removed = [];
  var rows = recRows;
  var est = null;
  // The programs a repeated cause folded into the root of an opportunity (foldedKeys, report-engine.js _a36DetFoldRepeatedCauses: the minimum outdoor air
  // under the supply air temperature reset) follow their root: when the rule removes the root item, the rows of the folded programs of the same library go with it.
  var opps = typeof collectASHRAE36Data === 'function' && typeof _a36OpportunityList === 'function' ? _a36OpportunityList(collectASHRAE36Data(projId, null, null)) : [];
  var foldedKeysOf = function (it) {
    var keys = [];
    opps.forEach(function (o) {
      if (o.key === it.key && o.bName === it.building && o.foldedKeys) keys = keys.concat(o.foldedKeys);
    });
    return keys;
  };
  for (var pass = 0; pass < 12; pass++) {
    var work = _pricingApplyQtyOverrides(projId, _pricingApplyLaborOverrides(projId, rows)).filter(function (r) {
      return !_pricingIsOptionalZoneCo2Row(r);
    });
    est = _pricingOptionSavingsEstimate(projId, work, estimate, _pricingComputeTotals(work, estimate, projId), ctx);
    var out = est.items.filter(function (it) {
      return it.over;
    });
    if (!out.length) break;
    var drop = {};
    out.forEach(function (it) {
      it.rowIds.forEach(function (id) {
        drop[id] = true;
      });
      removed.push({ building: it.building, key: it.key, label: it.label, years: it.years });
      var folded = foldedKeysOf(it);
      if (folded.length) {
        rows.forEach(function (r) {
          if (r.building === it.building && r.phase === 2 && r.seqKey && folded.indexOf(r.seqKey) > -1) drop[r.id] = true;
        });
      }
    });
    rows = rows.filter(function (r) {
      return !drop[r.id];
    });
  }
  var score = {};
  ((est && est.items) || []).forEach(function (it) {
    if (!it.unit && !it.claimed) return; // a single row with no claim keeps its place (power meter, offline check, ...)
    var s = it.claimed && !it.exempt ? (it.hasData && it.years ? 100 / it.years : null) : 1000;
    if (s === null) return;
    it.rowIds.forEach(function (id) {
      score[id] = s;
    });
  });
  rows.forEach(function (r) {
    if (score[r.id] !== undefined) r._rankScore = score[r.id];
  });
  return { rows: rows, notNow: removed };
}
// The items Recommended does not hold because their estimated payback is over the limit: [{ building, key, label, years }], set when
// the rows of Recommended were built (_pricingRecommendedRowsAll).
var _pricingNotRecommendedCache = {};
/* Recommended holds NO work because every savings item is over the payback limit (Matt 2026-11-19): the one predicate every output reads
   (the Cost Summary and Cost Estimate pages, the Recommended scope and plan, the Cost Estimate tab; summary data field recommendedNone).
   baseRows = the base rows of Recommended, notNow = the items left out on payback. False for a project with no priced catalog (no notNow). */
function _pricingRecommendedNoneNow(baseRows, notNow) {
  return (!baseRows || !baseRows.length) && !!notNow && notNow.length > 0;
}
// The one client sentence of an empty Recommended option.
function _pricingRecommendedNoneText(withReason) {
  if (withReason === false) return 'No work is recommended now.';
  return 'No work is recommended now: the estimated payback of each item is over ' + PRICING_OPTION_SAVINGS_ESTIMATE.keepLimitYears + ' years.';
}

/* Cost Estimate tab: the "Optional: Zone CO2 Sensors" section. Read-only. rawRows = the optional rows of
   the tier the tab shows (from _pricingTierRowsSplit, the same build that gave the base rows).
   Quantity and cost come from _pricingOptionalZoneCo2Summary / _pricingComputeFilteredTotals, the same
   functions the proposal and the Excel export read. Returns '' when the tier has no optional rows. */
function _pricingOptionalZoneCo2HTML(projId, rawRows, remainderRows, tierKey) {
  if (!rawRows || !rawRows.length) return '';
  var estimate = _pricingGetEstimate(projId);
  var all = _pricingApplyQtyOverrides(projId, _pricingApplyLaborOverrides(projId, rawRows));
  var filterBldg = _pricingBldgFilter[projId] || '';
  var shown = filterBldg
    ? all.filter(function (r) {
        return r.building === filterBldg;
      })
    : all;
  if (!shown.length) return '';
  var toggles = estimate.rowToggles || {};
  var totals = _pricingComputeFilteredTotals(all, shown, estimate, projId, tierKey, true);
  var shares = totals.rowShares || null;
  var included = shown.filter(function (r) {
    return toggles[r._baseId || r.id] !== false;
  });
  var sensorQty = included.reduce(function (n, r) {
    return r.phase === 1 ? n + (r.qty || 0) : n;
  }, 0);
  // The other rooms (not dense): not recommended. And the estimated savings of the dense rooms shown (same owner as the proposal).
  var otherQty = (remainderRows || []).reduce(function (n, r) {
    return (!filterBldg || r.building === filterBldg) && toggles[r._baseId || r.id] !== false ? n + (r.qty || 0) : n;
  }, 0);
  // The estimated savings of the optional sensors: the ONE estimate the proposal prints (_pricingComputeSummaryData optional[tier].estimate; for Recommended it is after the
  // overlap with the Recommended measures, _pricingOptionalCo2AfterOverlap). It covers every building: with a building filter on, Recommended shows no estimate (the part of
  // the building after the overlap is not computed here) and any other tier shows the estimate of the rooms shown.
  var optionalEstimate = null;
  if (!filterBldg && tierKey) {
    var summaryOptional = _pricingComputeSummaryData(projId, estimate).optional[tierKey];
    optionalEstimate = summaryOptional ? summaryOptional.estimate : null;
  } else if (tierKey !== 'recommended') {
    optionalEstimate = _pricingZoneCo2SavingsEstimate(projId, shown, estimate, totals);
  }
  var estText = _pricingZoneCo2EstimateText(
    optionalEstimate,
    shown.some(function (r) {
      return r.phase === 2;
    }),
    sensorQty,
  );
  var th =
    'background:var(--s1);color:var(--text2);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;' +
    'padding:8px 10px;white-space:nowrap;border-right:1px solid var(--border);border-bottom:1px solid var(--border2);';
  var td =
    'padding:6px 10px;border-right:1px solid var(--border);border-bottom:1px solid var(--border);font-size:11px;' +
    'font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:260px;';
  var num = td + 'text-align:right;';
  var money = function (v) {
    return v === null || v === undefined || isNaN(v) ? '—' : _pricingFmt(v);
  };
  var body = included
    .map(function (r) {
      var amt = shares ? shares[r._baseId || r.id] : r.lineTotal;
      return (
        '<tr><td style="' + td + '">' + _escHtml(r.building) + '</td>' +
        '<td style="' + td + '">' + _escHtml(r.item) + '</td>' +
        '<td style="' + td + '">' + _escHtml(r.equipment) + '</td>' +
        '<td style="' + td + '">' + (r.phase === 1 ? 'Hardware and installation' : 'Programming') + '</td>' +
        '<td style="' + num + '">' + (r.qty || 0) + '</td>' +
        '<td style="' + num + '">' + money(amt) + '</td></tr>'
      );
    })
    .join('');
  var tf =
    'padding:6px 10px;background:var(--s1);font-weight:700;border-top:2px solid var(--border2);border-right:1px solid var(--border);' +
    'font-variant-numeric:tabular-nums;white-space:nowrap;';
  var foot =
    '<tr><td style="' + tf + '" colspan="4">Hardware and installation</td><td style="' + tf + 'text-align:right">' + sensorQty +
    ' sensors</td><td style="' + tf + 'text-align:right">' + money(totals.phase1) + '</td></tr>' +
    '<tr><td style="' + tf + '" colspan="5">Programming' + (totals.phase2 ? '' : ' (this optional work has none)') + '</td><td style="' + tf + 'text-align:right">' + money(totals.phase2) + '</td></tr>' +
    '<tr><td style="' + tf + '" colspan="5">' + _escHtml(PRICING_OPTIONAL_ZONE_CO2_LABEL) + ' total (not in the totals above)</td>' +
    '<td style="' + tf + 'text-align:right">' + money(totals.grand) + '</td></tr>';
  return (
    '<div id="pricing-optional-zone-co2-' + projId + '" style="flex-shrink:0;margin:10px 14px 14px">' +
    '<div style="font-weight:700;color:var(--text2);margin-bottom:4px;font-size:11px;text-transform:uppercase;letter-spacing:0.5px">' +
    _escHtml(PRICING_OPTIONAL_ZONE_CO2_LABEL) + '</div>' +
    '<div style="font-size:10px;color:var(--text3);margin-bottom:6px">Meeting, conference, program and other crowded rooms with no carbon dioxide sensor. The audit report lists every room without one. ' +
    'This work is not in the tier total. The client can add it.' +
    (otherQty > 0
      ? ' Not recommended: carbon dioxide sensors in the other ' + otherQty + (otherQty === 1 ? ' room' : ' rooms') + '. They are not part of the recommended scope.'
      : '') +
    '</div>' +
    (estText.savings
      ? '<div id="pricing-optional-zone-co2-estimate-' + projId + '" style="font-size:11px;color:var(--text2);margin-bottom:6px">' +
        _escHtml(estText.savings + (estText.basis ? ' ' + estText.basis : '')) + '</div>'
      : '') +
    '<div class="ch-tbl-outer" style="border:1px solid var(--border);border-radius:6px;overflow:hidden"><div class="ch-tbl-scroll" style="overflow-x:auto">' +
    '<table class="ch-tbl" style="border-collapse:separate;border-spacing:0;width:100%;font-size:12px;color:var(--text)">' +
    '<thead><tr><th style="' + th + 'text-align:left">Building</th><th style="' + th + 'text-align:left">Item</th>' +
    '<th style="' + th + 'text-align:left">Equipment</th><th style="' + th + 'text-align:left">Work</th>' +
    '<th style="' + th + 'text-align:right">Quantity</th><th style="' + th + 'text-align:right;border-right:none">Line Total</th></tr></thead>' +
    '<tbody>' + body + '</tbody><tfoot>' + foot + '</tfoot></table></div></div></div>'
  );
}

/* ── Main Tab Renderer ── */
function initCostEstimateTab(projId) {
  var el = document.getElementById('ptab-cost-estimate-body-' + projId);
  if (!el) return;

  var cfg = _pricingGetConfig();
  var catalog = sget('en_pricing_catalog', null);
  var estimate = _pricingGetEstimate(projId);
  var rows = buildComplianceRows(projId);
  _pricingRowCache[projId] = rows;
  var totals = _pricingComputeTotals(rows, estimate, projId);
  var hasCatalog = !!(catalog && Object.keys(catalog).length > 0);

  // ── Toolbar HTML (price-list label, button and panel live in the Estimate type bar)
  var toolbarHTML = [
    '<div class="ch-panel-header" style="padding:10px 14px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:var(--s1);border-bottom:1px solid var(--border2)">',
    '<label class="btn btn-ghost btn-sm" style="cursor:pointer;position:relative">',
    '<input type="file" accept=".csv" id="pricing-csv-input-' +
      projId +
      '" style="position:absolute;opacity:0;width:0;height:0" onchange="handlePricingCSVImport(event,' +
      projId +
      ')">',
    (hasCatalog ? '' : '<span style="color:var(--warn)">⚠ </span>') + 'Import Pricing CSV',
    '</label>',
    '<span style="flex:1"></span>',
    '<label style="font-size:11px;color:var(--text2);display:flex;align-items:center;gap:4px">',
    'Price Basis:',
    '<select id="pricing-basis-' +
      projId +
      '" style="font-size:11px;padding:2px 6px;background:var(--s3);color:var(--text);border:1px solid var(--border);border-radius:4px" onchange="updatePricingConfig(' +
      projId +
      ",'priceBasis',this.value)\">",
    '<option value="contract"' + (cfg.priceBasis === 'contract' ? ' selected' : '') + '>Contract (40% List)</option>',
    '<option value="net"' + (cfg.priceBasis === 'net' ? ' selected' : '') + '>Net</option>',
    '<option value="list"' + (cfg.priceBasis === 'list' ? ' selected' : '') + '>List</option>',
    '</select>',
    '</label>',
    '<label style="font-size:11px;color:var(--text2);display:flex;align-items:center;gap:4px">',
    'Net Multiplier:',
    '<input type="number" id="pricing-net-mult-' +
      projId +
      '" min="0.01" max="1.0" step="0.01" value="' +
      cfg.netMultiplier +
      '"',
    ' style="width:56px;font-size:11px;padding:2px 6px;background:var(--s3);color:var(--text);border:1px solid var(--border);border-radius:4px"',
    ' onchange="updatePricingConfig(' + projId + ",'netMultiplier',parseFloat(this.value))\">",
    '</label>',
    '<label style="font-size:11px;color:var(--text2);display:flex;align-items:center;gap:4px">',
    'Hourly Rate:',
    '<input type="number" id="pricing-rate-' + projId + '" min="1" max="999" step="1" value="' + cfg.hourlyRate + '"',
    ' style="width:56px;font-size:11px;padding:2px 6px;background:var(--s3);color:var(--text);border:1px solid var(--border);border-radius:4px"',
    ' onchange="updatePricingConfig(' + projId + ",'hourlyRate',parseFloat(this.value))\">",
    '</label>',
    '</div>',
  ].join('');

  // ── Table rows HTML, grouped by building → Phase 1 / Phase 2
  var buildings = [];
  var bldgSet = {};
  rows.forEach(function (row) {
    if (!bldgSet[row.building]) {
      bldgSet[row.building] = true;
      buildings.push(row.building);
    }
  });

  function renderRow(row) {
    var toggleOn = estimate.rowToggles[row.id] !== false;
    var manualVal = estimate.manualPrices[row.id] || '';

    var skuCell = '';
    if (row.ioOnly) {
      skuCell = '<span style="color:var(--text3);font-size:10px">—</span>';
    } else if (row.phase === 2) {
      skuCell = '<span style="color:var(--text3);font-size:10px">—</span>';
    } else if (!row.sku) {
      skuCell = '<span style="color:var(--warn);font-size:10px">Manual Price</span>';
    } else {
      skuCell =
        (row.engReview
          ? '<span title="Engineering review required before ordering" style="color:var(--warn);margin-right:3px;font-size:11px">⚠</span>'
          : '') +
        '<span style="font-family:monospace;font-size:10px">' +
        row.sku +
        '</span>';
    }

    var unitPriceCell = '';
    if (row.ioOnly) {
      unitPriceCell = '<span style="color:var(--text3)" title="No part needed. Uses existing wiring.">—</span>';
    } else if (row.phase === 2) {
      // Labor: show hours × rate
      unitPriceCell = row.unitPrice !== null ? _pricingFmt(row.unitPrice) : '—';
    } else if (row.noSku) {
      // Manual price input
      unitPriceCell =
        '<input type="number" min="0" step="0.01" value="' +
        manualVal +
        '" placeholder="Enter price"' +
        ' style="width:80px;font-size:11px;padding:2px 5px;background:var(--s3);color:var(--text);border:1px solid var(--warn);border-radius:4px;text-align:right"' +
        ' onchange="_pricingManualPrice(event,\'' +
        projId +
        "','" +
        _pricingIdArg(row.id) +
        '\')">';
    } else if (!hasCatalog) {
      unitPriceCell = '<span style="color:var(--text3)">—</span>';
    } else if (row.sku && catalog && !catalog[row.sku]) {
      unitPriceCell = '<span style="color:var(--warn)" title="SKU not found in imported pricing">⚠ No price</span>';
    } else {
      unitPriceCell = row.unitPrice !== null ? _pricingFmt(row.unitPrice) : '<span style="color:var(--text3)">—</span>';
    }

    var lineTotalCell = '';
    if (row.ioOnly) {
      lineTotalCell = '<span style="color:var(--text3)">—</span>';
    } else if (row.noSku) {
      var mv = parseFloat(estimate.manualPrices[row.id] || 0);
      var lt = isNaN(mv) ? null : mv * row.qty;
      if (!(lt > 0) && row.lineTotal != null) lt = row.lineTotal; // covering estimate (PRICE_POINT_MAP coverPrice)
      lineTotalCell =
        lt !== null && lt > 0 ? _pricingFmt(lt) : '<span style="color:var(--warn);font-size:10px">⚠ Enter price</span>';
    } else {
      lineTotalCell =
        row.lineTotal !== null
          ? '<span' + (!toggleOn ? ' style="color:var(--text3)"' : '') + '>' + _pricingFmt(row.lineTotal) + '</span>'
          : '<span style="color:var(--text3)">—</span>';
    }

    var rowStyle = !toggleOn ? 'font-style:italic;' : '';
    if (row.ioOnly) rowStyle += 'background:var(--s1);';

    return [
      '<tr style="' + rowStyle + '">',
      // col 1: Include checkbox (frozen)
      '<td class="ch-frozen" style="width:36px;text-align:center;padding:4px 6px">',
      '<input type="checkbox"' +
        (toggleOn ? ' checked' : '') +
        (row.ioOnly ? ' title="Uses existing wiring — no new part needed"' : '') +
        ' onchange="_pricingToggleRow(\'' +
        projId +
        "','" +
        _pricingIdArg(row.id) +
        '\',this.checked)"' +
        ' style="cursor:pointer">',
      '</td>',
      // col 2: Building (frozen)
      '<td class="ch-frozen" style="max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;padding:5px 8px">' +
        _escHtml(row.building) +
        '</td>',
      // col 3: Item
      '<td style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;padding:5px 8px">' +
        _escHtml(row.item) +
        '</td>',
      // col 4: Type
      '<td style="font-size:10px;color:var(--text2);white-space:nowrap;padding:5px 8px">' + _escHtml(row.type) + '</td>',
      // col 5: Equipment
      '<td style="font-size:10px;color:var(--text2);white-space:nowrap;padding:5px 8px">' +
        _escHtml(row.equipment) +
        '</td>',
      // col 6: Qty
      '<td style="text-align:right;font-variant-numeric:tabular-nums;font-size:11px;padding:5px 8px">' +
        row.qty +
        '</td>',
      // col 7: SKU
      '<td style="white-space:nowrap;padding:5px 8px">' + skuCell + '</td>',
      // col 8: Unit Price
      '<td style="text-align:right;font-variant-numeric:tabular-nums;font-size:11px;padding:5px 8px">' +
        unitPriceCell +
        '</td>',
      // col 9: Line Total
      '<td style="text-align:right;font-variant-numeric:tabular-nums;font-size:11px;padding:5px 8px">' +
        lineTotalCell +
        '</td>',
      // col 10: Notes — visible text = note + G36 §; tooltip = whyNeeded (or whyNotHardware for programming rows)
      (function () {
        var noteText = row.note || '';
        if (row.g36Section) noteText += (noteText ? ' · ' : '') + _escHtml(row.g36Section);
        // Build tooltip: for ioOnly Programming rows (integral VVT dampers), surface whyNotHardware;
        // for all others surface whyNeeded; phase-2 sequence rows have no rationale field.
        var tooltipText = '';
        if (row.whyNotHardware) {
          tooltipText = row.whyNotHardware;
          if (row.g36Section) tooltipText += ' (' + row.g36Section + ')';
        } else if (row.whyNeeded) {
          tooltipText = row.whyNeeded;
          if (row.g36Section) tooltipText += ' (' + row.g36Section + ')';
        }
        var titleAttr = tooltipText ? ' title="' + _escHtml(tooltipText) + '"' : '';
        var cursorStyle = tooltipText ? 'cursor:help;' : '';
        return (
          '<td style="font-size:10px;color:var(--text3);max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:5px 8px;' +
          cursorStyle +
          '"' +
          titleAttr +
          '>' +
          _escHtml(noteText) +
          '</td>'
        );
      })(),
      '</tr>',
    ].join('');
  }

  var tableBodyHTML = '';

  if (rows.length === 0) {
    tableBodyHTML =
      '<tr><td colspan="10" style="text-align:center;padding:40px;color:var(--text3);font-size:13px">No compliance gaps found. Run the Equipment Matrix audit first.</td></tr>';
  } else {
    buildings.forEach(function (bName) {
      var bRows = rows.filter(function (r) {
        return r.building === bName;
      });
      var hw = bRows.filter(function (r) {
        return r.phase === 1;
      });
      var lb = bRows.filter(function (r) {
        return r.phase === 2;
      });

      // Building group header — only include toggled-on rows (mirrors footer logic)
      var bHw1 = hw.reduce(function (s, r) {
        return estimate.rowToggles[r.id] !== false ? s + (r.lineTotal || 0) : s;
      }, 0);
      var bLab2 = lb.reduce(function (s, r) {
        return estimate.rowToggles[r.id] !== false ? s + (r.lineTotal || 0) : s;
      }, 0);
      var bTotal = bHw1 + bLab2;

      tableBodyHTML += [
        '<tr>',
        '<td colspan="10" style="background:var(--s1);padding:6px 10px;font-size:11px;font-weight:700;color:var(--text2);border-bottom:1px solid var(--border2)">',
        _escHtml(bName),
        bTotal > 0 && hasCatalog
          ? ' <span style="font-weight:400;color:var(--text3)">— ' + _pricingFmt(bTotal) + ' est.</span>'
          : '',
        '</td>',
        '</tr>',
      ].join('');

      if (hw.length > 0) {
        tableBodyHTML += [
          '<tr>',
          '<td colspan="10" style="background:var(--s3);padding:3px 10px 3px 18px;font-size:10px;font-weight:600;color:var(--text2);text-transform:uppercase;letter-spacing:0.4px;border-bottom:1px solid var(--border)">',
          'Phase 1 — Hardware',
          '</td>',
          '</tr>',
        ].join('');
        hw.forEach(function (row) {
          tableBodyHTML += renderRow(row);
        });
      }

      if (lb.length > 0) {
        tableBodyHTML += [
          '<tr>',
          '<td colspan="10" style="background:var(--s3);padding:3px 10px 3px 18px;font-size:10px;font-weight:600;color:var(--text2);text-transform:uppercase;letter-spacing:0.4px;border-bottom:1px solid var(--border)">',
          'Phase 2 — Programming Labor',
          '</td>',
          '</tr>',
        ].join('');
        lb.forEach(function (row) {
          tableBodyHTML += renderRow(row);
        });
      }
    });
  }

  // ── Footer totals
  var _p2CaveatParts = [];
  if (totals.pendingPriceCount > 0) {
    _p2CaveatParts.push(totals.pendingPriceCount + ' item(s) pending price (excluded)');
  }
  if (totals.engReviewCount > 0) {
    _p2CaveatParts.push(totals.engReviewCount + ' eng-review at typical sizing');
  }
  _p2CaveatParts.push('Basis: ' + (cfg.priceBasis || 'contract'));
  var _p2CaveatLine = _p2CaveatParts.join(' · ');

  var footerHTML = [
    '<div class="ch-panel-footer" style="display:flex;flex-wrap:wrap;gap:10px 20px;align-items:center;padding:10px 14px;background:var(--s1);border-top:2px solid var(--border2);flex-shrink:0">',
    '<span style="font-size:12px;font-weight:700;color:var(--text2)">Phase 1 Hardware:</span>',
    '<span style="font-size:13px;font-weight:700;color:var(--text);font-variant-numeric:tabular-nums">' +
      (totals.grand !== null ? _pricingFmt(totals.phase1) : '—') +
      '</span>',
    '<span style="font-size:12px;font-weight:700;color:var(--text2)">Phase 2 Programming:</span>',
    '<span style="font-size:13px;font-weight:700;color:var(--text);font-variant-numeric:tabular-nums">' +
      (totals.grand !== null ? _pricingFmt(totals.phase2) : '—') +
      '</span>',
    '<span style="flex:1"></span>',
    '<span style="font-size:11px;color:var(--text3)">' + totals.included + ' of ' + totals.total + ' items</span>',
    '<span style="font-size:11px;color:var(--text3)">' + _p2CaveatLine + '</span>',
    '</div>',
  ].join('');

  // ── Assemble full panel
  el.innerHTML = [
    '<div class="ch-panel" style="display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden;height:100%">',
    toolbarHTML,
    '<div class="ch-panel-body" style="flex:1;min-height:0;overflow-y:auto;overflow-x:auto">',
    '<div class="ch-tbl-outer" style="margin:0">',
    '<div class="ch-tbl-scroll" style="overflow:auto">',
    '<table class="ch-tbl" style="border-collapse:separate;border-spacing:0;width:100%;min-width:860px">',
    '<thead>',
    '<tr>',
    '<th class="ch-frozen" style="background:var(--s1);color:var(--text2);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;padding:8px 6px;white-space:nowrap;position:sticky;top:0;z-index:12;left:0;width:36px;text-align:center">Incl</th>',
    '<th class="ch-frozen" style="background:var(--s1);color:var(--text2);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;padding:8px 10px;white-space:nowrap;position:sticky;top:0;z-index:11;left:36px;min-width:120px;max-width:130px">Building</th>',
    '<th style="background:var(--s1);color:var(--text2);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;padding:8px 10px;white-space:nowrap;position:sticky;top:0;z-index:11;min-width:140px">Item</th>',
    '<th style="background:var(--s1);color:var(--text2);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;padding:8px 10px;white-space:nowrap;position:sticky;top:0;z-index:11">Type</th>',
    '<th style="background:var(--s1);color:var(--text2);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;padding:8px 10px;white-space:nowrap;position:sticky;top:0;z-index:11">Equipment</th>',
    '<th style="background:var(--s1);color:var(--text2);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;padding:8px 10px;white-space:nowrap;position:sticky;top:0;z-index:11;text-align:center">Quantity</th>',
    '<th style="background:var(--s1);color:var(--text2);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;padding:8px 10px;white-space:nowrap;position:sticky;top:0;z-index:11;min-width:150px">SKU</th>',
    '<th style="background:var(--s1);color:var(--text2);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;padding:8px 10px;white-space:nowrap;position:sticky;top:0;z-index:11;text-align:center">Unit Price</th>',
    '<th style="background:var(--s1);color:var(--text2);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;padding:8px 10px;white-space:nowrap;position:sticky;top:0;z-index:11;text-align:right">Line Total</th>',
    '<th style="background:var(--s1);color:var(--text2);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;padding:8px 10px;white-space:nowrap;position:sticky;top:0;z-index:11;min-width:180px">Notes</th>',
    '</tr>',
    '</thead>',
    '<tbody id="pricing-tbody-' + projId + '">',
    tableBodyHTML,
    '</tbody>',
    '</table>',
    '</div>',
    '</div>',
    '</div>',
    '<div id="pricing-footer-' + projId + '">',
    footerHTML,
    '</div>',
    '</div>',
  ].join('');
}

/* ── Event handlers (called from inline HTML) ── */

function handlePricingCSVImport(event, projId) {
  var file = event.target.files && event.target.files[0];
  if (!file) return;
  var reader = new FileReader();
  reader.onload = function (e) {
    var result = parsePricingCSV(e.target.result);
    if (!result) {
      if (typeof showToast === 'function') showToast('Could not parse pricing CSV — check column headers');
      return;
    }
    // Update meta with filename
    var meta = sget('en_pricing_meta', {});
    meta.filename = file.name;
    sset('en_pricing_meta', meta);
    if (typeof showToast === 'function') showToast(result.skuCount + ' SKUs imported from ' + file.name + ' ✓');
    // Re-render tab
    initCostEstimateTab(projId);
  };
  reader.readAsText(file);
}

function _pricingToggleRow(projId, rowId, checked) {
  var est = _pricingGetEstimate(projId);
  est.rowToggles[rowId] = checked;
  _pricingSetEstimate(projId, est);
  _pricingRefreshFooter(projId);
  // Dim the row
  var row = document.querySelector('[data-row-id="' + rowId + '"]');
  // We use a simpler approach: re-render footer and update row opacity
  _pricingRefreshRowState(projId, rowId, checked);
}

function _pricingToggleAllRows(projId, checked) {
  // Select-all checkbox in the Incl column header (mirrors _pricingToggleRow above,
  // but applies to every currently-visible/filtered row at once — item b771dec6 1d).
  var est = _pricingGetEstimate(projId);
  var rows = _pricingRowCache[projId] || [];
  rows.forEach(function (row) {
    var key = row._baseId || row.id;
    est.rowToggles[key] = checked;
  });
  _pricingSetEstimate(projId, est);
  initCostEstimateTab(projId);
}

function _pricingToggleCombinedRow(projId, hwKey, seqKey, checked) {
  // b771dec6 5c (Finding 7): a merged sensor+sequence row shows ONE checkbox controlling TWO
  // underlying toggle keys — the phase-1 hardware row's and its paired phase-2 sequence row's.
  // Both are set together so the single visible control always reflects one consistent
  // include/exclude state for the whole combined line. A full re-render (not the single-row
  // opacity patch _pricingToggleRow uses) is required because two independent rowToggles keys
  // change at once and the footer/building-subtotal totals must reflect both — those totals are
  // recomputed by the untouched _pricingComputeTotals/buildXRows pipeline on every render.
  var est = _pricingGetEstimate(projId);
  est.rowToggles[hwKey] = checked;
  est.rowToggles[seqKey] = checked;
  _pricingSetEstimate(projId, est);
  initCostEstimateTab(projId);
}

function _pricingRefreshRowState(projId, rowId, checked) {
  // Find all tds in this row via the checkbox
  var cb = document.querySelector('#ptab-cost-estimate-body-' + projId + ' input[onchange*="' + rowId + '"]');
  if (cb) {
    var tr = cb.closest('tr');
    if (tr) tr.style.opacity = checked ? '' : '0.45';
  }
  _pricingRefreshFooter(projId);
}

function _pricingManualPrice(event, projId, rowId) {
  var val = parseFloat(event.target.value);
  var est = _pricingGetEstimate(projId);
  est.manualPrices[rowId] = isNaN(val) ? '' : val;
  _pricingSetEstimate(projId, est);
  _pricingRefreshFooter(projId);
  // Update line total cell
  var input = event.target;
  var tr = input.closest ? input.closest('tr') : null;
  if (tr) {
    var tds = tr.querySelectorAll('td');
    if (tds.length >= 9) {
      var row = _pricingFindRow(projId, rowId);
      if (row) {
        // same formula as _pricingComputeTotals: manual parts price x qty + install labor
        var lt = isNaN(val) || val <= 0 ? row.lineTotal : val * row.qty + (row.installLaborTotal || 0);
        if (lt === undefined) lt = null;
        tds[8].innerHTML =
          lt !== null ? _pricingFmt(lt) : '<span style="color:var(--warn);font-size:10px">⚠ Enter price</span>';
      }
    }
  }
}

// Cache rows per projId for quick lookup
var _pricingRowCache = {};
// Bug A: optimizer substitution stats per projId — populated by buildRecommendedRows
var _pricingOptimizerStats = {}; // projId → { subCount: N }
function _pricingFindRow(projId, rowId) {
  var rows = _pricingRowCache[projId];
  if (!rows) return null;
  return (
    rows.find(function (r) {
      return r.id === rowId;
    }) || null
  );
}

function _pricingRefreshFooter(projId) {
  var footerEl = document.getElementById('pricing-footer-' + projId);
  if (!footerEl) return;
  var rows = _pricingRowCache[projId] || buildComplianceRows(projId);
  var est = _pricingGetEstimate(projId);
  var cfg = _pricingGetConfig();
  var catalog = sget('en_pricing_catalog', null);
  var totals = _pricingComputeTotals(rows, est, projId);
  var hasCatalog = !!(catalog && Object.keys(catalog).length > 0);

  var _rfCaveatParts = [];
  if (totals.pendingPriceCount > 0) {
    _rfCaveatParts.push(totals.pendingPriceCount + ' item(s) pending price (excluded)');
  }
  if (totals.engReviewCount > 0) {
    _rfCaveatParts.push(totals.engReviewCount + ' eng-review at typical sizing');
  }
  _rfCaveatParts.push('Basis: ' + (cfg.priceBasis || 'contract'));
  var _rfCaveatLine = _rfCaveatParts.join(' · ');

  footerEl.innerHTML = [
    '<div class="ch-panel-footer" style="display:flex;flex-wrap:wrap;gap:10px 20px;align-items:center;padding:10px 14px;background:var(--s1);border-top:2px solid var(--border2);flex-shrink:0">',
    '<span style="font-size:12px;font-weight:700;color:var(--text2)">Phase 1 Hardware:</span>',
    '<span style="font-size:13px;font-weight:700;color:var(--text);font-variant-numeric:tabular-nums">' +
      (totals.grand !== null ? _pricingFmt(totals.phase1) : '—') +
      '</span>',
    '<span style="font-size:12px;font-weight:700;color:var(--text2)">Phase 2 Programming:</span>',
    '<span style="font-size:13px;font-weight:700;color:var(--text);font-variant-numeric:tabular-nums">' +
      (totals.grand !== null ? _pricingFmt(totals.phase2) : '—') +
      '</span>',
    '<span style="flex:1"></span>',
    '<span style="font-size:11px;color:var(--text3)">' + totals.included + ' of ' + totals.total + ' items</span>',
    '<span style="font-size:11px;color:var(--text3)">' + _rfCaveatLine + '</span>',
    '</div>',
  ].join('');

  // Workbook mode: the settings panel shows the same total, so rebuild it with the footer
  // (keeps its open/closed state).
  var wbPanelEl = document.getElementById('pricing-wb-panel-' + projId);
  var wbSet = wbPanelEl ? _pricingWorkbookSettings(projId) : null;
  if (wbPanelEl && wbSet) {
    var wasOpen = wbPanelEl.open;
    var tmp = document.createElement('div');
    tmp.innerHTML = _pricingWorkbookPanelHTML(projId, wbSet);
    var fresh = tmp.firstChild;
    if (fresh) {
      if (wasOpen) fresh.open = true;
      wbPanelEl.parentNode.replaceChild(fresh, wbPanelEl);
    }
  }
}

function updatePricingConfig(projId, key, val) {
  _pricingSetConfig({ [key]: val });
  initCostEstimateTab(projId);
}

/* ── 174ad49a: budget field onchange handler — same shape as updatePricingConfig ── */
function _pricingUpdateBudget(projId, key, val) {
  _pricingSetBudget(projId, { [key]: val });
  initCostEstimateTab(projId);
}

/* ══════════════════════════════════════════════════════════════════════════════
   PHASE 3 — Three-tier model (Recommended/Compliance/Full Scope), optimizer,
              COMBO de-dup, tier toggle (spec §4, §8, §10, §11)
   ══════════════════════════════════════════════════════════════════════════════ */

/* ── Optimizer qualifying classes (spec §4) ──────────────────────────────────
   Maps each optimizable pointKey class to a catalog category keyword filter
   (case-insensitive substring match on catalog entry .category or .desc).
   The optimizer finds the lowest-price SKU from the catalog that matches the
   class filter, then substitutes it for the curated default.

   SKIP LIST (use curated default + engReview, do NOT optimize):
     immersion temp: hwst, hwrt, chwst, chwrt, cwst, cwrt (thermowell sizing)
     DP sensors: dsp, hwdp, chwdp (range unknown)
     coil valves: clgValve, htgValve, reheatValve (Cv/pipe size)
     OA/RA damper actuators: oaDampCmd, raDampCmd (torque/spring-return safety)
     VAV zone controllers: discFlow, primaryFlow (I/O count)
   ─────────────────────────────────────────────────────────────────────────── */
var OPTIMIZER_SKIP_KEYS = {
  hwst: true,
  hwrt: true,
  chwst: true,
  chwrt: true,
  cwst: true,
  cwrt: true,
  dsp: true,
  hwdp: true,
  chwdp: true,
  clgValve: true,
  htgValve: true,
  reheatValve: true,
  oaDampCmd: true,
  raDampCmd: true,
  // damperPositionControl (2026-07-27): the consolidated OA+RA damper row's _pointKey — same
  // skip rationale as oaDampCmd/raDampCmd above (torque/spring-return safety, never auto-swapped).
  damperPositionControl: true,
  discFlow: true,
  primaryFlow: true,
};

/* Catalog class filters per optimizable point key.
   Value = {catMatch, descMatch} — one or both may be provided.
   Optimizer finds catalog[sku] where category.toLowerCase() contains catMatch
   (if set) AND desc.toLowerCase() does NOT contain descExclude (if set).
   The combo class (co2_zone) prefers ZS2-HC-ALC specifically; optimizer picks
   within ZS CO2 options. */
var OPTIMIZER_CLASS_FILTERS = {
  sat: { descMatch: 'duct temperature', descExclude: 'averaging' },
  rat: { descMatch: 'duct temperature', descExclude: 'averaging' },
  mat: { descMatch: 'duct temperature', descExclude: 'averaging' },
  oat: { descMatch: 'outdoor temperature', descExclude: null },
  co2_ahu: { descMatch: 'duct co2', descExclude: null },
  co2_zone: { descMatch: 'zone', descExclude: null, skuPrefix: 'ZS2' },
  dat: { descMatch: 'duct temperature', descExclude: 'averaging' },
  zoneTemp: { descMatch: 'zone', descExclude: 'co2', skuPrefix: 'ZS2' },
  // dampCmd/coldDampCmd/hotDampCmd removed (2026-06-19): classified ioOnly in PRICE_POINT_MAP;
  // _pricingFindCheapestSku is never called for ioOnly rows (guard at line ~1689), making
  // these entries unreachable dead code.
  chwIsoValveCmd: { descMatch: 'non-fail-safe', descExclude: null, skuPrefix: 'AMB' },
  cwIsoValveCmd: { descMatch: 'non-fail-safe', descExclude: null, skuPrefix: 'AMB' },
  makeupValveCmd: { descMatch: 'non-fail-safe', descExclude: null, skuPrefix: 'AMB' },
};

/* FDD add-on SKU (spec §11 build #3) — 1 per system (WebCTRL license, not per-building) */
var FDD_SKU = 'ADD-FDD-RPT';

/* ── _pricingFindCheapestSku(pointKey, catalog, basis) ──────────────────────
   Searches catalog for the cheapest qualifying SKU for the given point key.
   Returns { sku, unitPrice } or null if no qualifying entry found.
   Falls back to curated default if no cheaper match exists.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingFindCheapestSku(pointKey, catalog, cfg) {
  if (!catalog || OPTIMIZER_SKIP_KEYS[pointKey]) return null;

  var classFilter = OPTIMIZER_CLASS_FILTERS[pointKey];
  if (!classFilter) return null; // no filter defined → cannot optimize

  function getPrice(entry) {
    return _pricingUnitPriceFor(entry, cfg);
  }

  var bestSku = null;
  var bestPrice = Infinity;

  Object.keys(catalog).forEach(function (sku) {
    var entry = catalog[sku];
    var desc = (entry.desc || '').toLowerCase();
    var cat = (entry.category || '').toLowerCase();

    // SKU prefix filter (if specified)
    if (classFilter.skuPrefix && sku.indexOf(classFilter.skuPrefix) !== 0) return;

    // Description match
    if (classFilter.descMatch && desc.indexOf(classFilter.descMatch.toLowerCase()) === -1) return;

    // Description exclusion
    if (classFilter.descExclude && desc.indexOf(classFilter.descExclude.toLowerCase()) !== -1) return;

    var price = getPrice(entry);
    if (price === null || price <= 0) return;

    if (price < bestPrice) {
      bestPrice = price;
      bestSku = sku;
    }
  });

  if (!bestSku) return null;
  return { sku: bestSku, unitPrice: bestPrice };
}

/* ── buildRecommendedRows(projId) ───────────────────────────────────────────
   Produces the row list for the Recommended tier — c82cc354 REV 2 (Step 2b):
   DYNAMIC, BUDGET-DRIVEN membership over the full catalog, per Matt's fork-1
   answer ("it should probably not be a static logic"). No longer a static
   savings-tier filter of Compliance; Recommended is NOT a subset of
   Compliance (measures are not compliance items — tier-analysis §2/§7).

   1. Clone every buildCatalogRows(projId) row; optimizer substitutes the
      lowest-price qualifying SKU for safe classes (unchanged); stamp
      savings-impact fields + dynamic _effectiveCostTier on phase-2 rows
      (unchanged). NO static tier filter — every sequence type is stamped and
      candidate for membership, not just high/med-high/med.
   2. Bundle every SAVINGS-type sequence with all its claimed blocking
      hardware into one "unit" (_pricingBuildRoiUnits) — a measure is never
      sold without the sensors it needs; standalone hardware and
      enabler/safety/null-impact sequences never form a unit and can never
      appear in Recommended.
   3. Ceiling = _pricingComputeBudgetTotal(budget) when a recurring budget is
      set — membership is the ranked (2026-07-28: no-hardware-required units
      first, _pricingEquipRowScore/best ROI-per-dollar as the tie-break within
      each group — see _pricingSortUnitsByScore) greedy prefix that fits
      (_pricingGreedyPrefix, the shipped v631 Fit-to-Budget engine, reused
      verbatim). No budget (or Mode A financing, or an invalid term) →
      membership = HIGH-impact units only (Matt's specified fallback).
   4. Kept rows (sequence + its claimed hardware) are returned in the
      existing building-grouped / phase-sorted order.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingRecommendedRowsAll(projId) {
  // Start from the FULL catalog (every hardware gap + every applicable
  // sequence), not the Compliance-restricted subset — Recommended candidates
  // include savings sequences Compliance no longer carries.
  var catRows = buildCatalogRows(projId);
  if (!catRows.length) return _pricingProgramRows(projId); // no device or sequence gap: only the programming lines of the findings can remain

  var catalog = sget('en_pricing_catalog', null);
  var cfg = _pricingGetConfig();
  var estimate = _pricingGetEstimate(projId);

  var recRows = [];
  var _optimizerSubCount = 0; // Bug A: track substitutions made

  // Process each catalog row and apply optimizer + savings-impact stamping
  catRows.forEach(function (row) {
    // Clone the row so catalog rows are unaffected
    var rec = Object.assign({}, row);

    // Only optimize Phase 1 hardware rows with a real SKU
    if (rec.phase === 1 && rec.sku && !rec.ioOnly && !rec.noSku) {
      if (OPTIMIZER_SKIP_KEYS[rec._pointKey || _extractPointKeyFromRowId(row.id)]) {
        // SKIP: keep curated default, preserve engReview
        rec.optimizerSkipped = true;
      } else {
        // Try to find a cheaper qualifying SKU
        var pointKey = rec._pointKey || _extractPointKeyFromRowId(row.id);
        var cheaper = _pricingFindCheapestSku(pointKey, catalog, cfg);
        if (cheaper && cheaper.sku !== rec.sku) {
          // Optimizer found a cheaper option
          rec.optimizerOriginalSku = rec.sku;
          rec.sku = cheaper.sku;
          rec.partsUnitPrice = cheaper.unitPrice;
          rec.partsLineTotal = rec.qty > 0 ? parseFloat((cheaper.unitPrice * rec.qty).toFixed(2)) : null;
          // Deliverable E: re-add install labor on top of the substituted parts price. rec's
          // installHours/installLaborRate/installLaborTotal were already stamped by
          // buildCatalogRows (keyed by pointKey, not SKU — a cheaper SKU for the same device
          // class needs the SAME install effort) and don't change with the SKU swap.
          rec.unitPrice = parseFloat(
            (
              cheaper.unitPrice +
              (rec.installHours || 0) * (rec.installLaborRate || cfg.hourlyRate || COST_LABOR_RATE_DEFAULT)
            ).toFixed(2),
          );
          rec.lineTotal =
            rec.partsLineTotal != null
              ? parseFloat((rec.partsLineTotal + (rec.installLaborTotal || 0)).toFixed(2))
              : null;
          rec.optimized = true;
          _optimizerSubCount++;
          // Recompute three-column price fields for the substituted SKU (FIX 2)
          var _optEntry = catalog ? catalog[cheaper.sku] : null;
          rec.listPrice = _optEntry && _optEntry.list != null ? _optEntry.list : null;
          rec.netPrice = _optEntry && _optEntry.net != null ? _optEntry.net : null;
          rec.contractPrice = _pricingUnitPriceFor(_optEntry, { priceBasis: 'contract' });
        }
      }
    }

    // Fix 3: store the catalog row id as _baseId BEFORE re-keying,
    // so toggle state (keyed by catalog ids) is shared between tiers.
    rec._baseId = row.id;

    // Re-key the row ID so it's distinct from the catalog row ID
    rec.id = rec.id.replace(/^hw_/, 'rch_').replace(/^seq_/, 'rcs_');

    // ── Phase 5: stamp savings impact fields onto phase-2 sequence rows ──
    if (rec.phase === 2 && rec.seqKey) {
      var impactDef = SEQUENCE_SAVINGS_IMPACT[rec.seqKey];
      if (impactDef) {
        rec.savingsImpact = impactDef.tier;
        rec.savingsRationale = impactDef.savingsRationale;
        rec.clientSummary = impactDef.clientSummary || null;
        rec.savingsSource = impactDef.source;
        rec.sourceType = impactDef.sourceType;
        rec._savingsWeight = impactDef.weight;
        rec._enablesLabel = impactDef.enablesLabel || null;

        // Dynamic effectiveCostTier — 2026-07-28 (fix/roi-no-hardware-first-per-unit): now read
        // directly from the PER-UNIT hw-readiness group buildCatalogRows already computed
        // (rec._hwGroup: 'ready' = every blocking sensor this seqKey needs is already present on
        // every unit this row represents, 'gap' = at least one unit still needs hardware) instead
        // of re-deriving it from a building-wide scan of catRows' hardware-gap rows. The old scan
        // flagged an ENTIRE building's row as "needs hardware" the moment ANY ONE unit in that
        // building lacked the sensor — e.g. Courthouse ahu_dsp_reset: 18 of 25 AHUs already have
        // the duct static pressure sensor, but the whole 25-unit row scored at the expensive tier.
        // buildCatalogRows now emits a separate row per group, so this is just a direct read.
        // Default to nominalTier (not 1) if _hwGroup is ever missing — never silently under-price.
        var nominalTier = impactDef.nominalCostTier || 2;
        rec._effectiveCostTier = rec._hwGroup === 'ready' ? 1 : nominalTier;
      } else {
        // No impact definition — leave unlabeled
        rec.savingsImpact = null;
        rec._effectiveCostTier = 2;
      }
    }

    // c82cc354 REV 2: the static phase-2 savings-tier filter (high/med-high/med
    // only) is REMOVED — every sequence type is stamped and kept here; actual
    // Recommended membership is decided by the budget-driven greedy/HIGH-only
    // rule below, not by a fixed impact-tier cutoff.
    recRows.push(rec);
  });

  // ── c82cc354 REV 2 (Step 2b.2-3): budget-driven dynamic membership ──
  // Apply the same labor/qty overrides the shipped Fit-to-Budget plan used
  // before ranking, and exclude rows the user already manually toggled off
  // (never re-enter the pool — mirrors the shipped 3357-3360 behavior) so the
  // greedy ranking/ceiling math reflects the user's current, real numbers.
  var pooled = _pricingApplyLaborOverrides(projId, recRows);
  pooled = _pricingApplyQtyOverrides(projId, pooled);
  var poolRows = pooled.filter(function (r) {
    var toggleKey = r._baseId || r.id;
    return estimate.rowToggles[toggleKey] !== false;
  });

  var units = _pricingBuildRoiUnits(poolRows);

  // ── Membership ceiling REMOVED (2026-07-28, fix/pricing-phases-and-sensor-hours, backlog
  //    8d7911c1) ─────────────────────────────────────────────────────────────────────────────
  // History: this used to cap Recommended-tier membership to a Fit-to-Budget greedy prefix of the
  // fixed 3-phase/29-month program ceiling (_pricingGreedyPrefix against
  // _pricingComputeProgramCostModel(projId).programMeasuresAvailable, or a HIGH-impact-only
  // fallback with no budget configured) — see git history for the full ceiling-netting story
  // (2026-07-26 double-count fix, etc.), all of which is now moot. Matt's explicit correction:
  // "Why would you do anything per building? We are not doing all work at each individual
  // building... Everything should be based on line item roi" combined with the indefinite-phase
  // architecture (8d7911c1) means every unit the ROI scorer builds is now a Recommended-tier
  // member — nothing is silently excluded from the tier for not fitting one budget window.
  // _pricingComputeRecommendedTimeline schedules every member into an ROI-ordered phase, generating
  // as many calendar phases as needed (indefinitely) until no unit is left pending; a unit that
  // doesn't fit THIS phase's envelope is scheduled into a LATER phase, never dropped. The
  // Fit-to-Budget button (_pricingComputeBudgetFitPlan/_pricingOpenBudgetFitPreview) remains
  // available as a separate, explicit, user-invoked action for anyone who wants to manually narrow
  // the tier to what fits inside a single budget window — see the updated comment near that
  // feature's toolbar entry point for why it's no longer a no-op here.
  var keepUnitToggleKeys = {};
  units.forEach(function (u) {
    u.toggleKeys.forEach(function (k) {
      keepUnitToggleKeys[k] = true;
    });
  });

  // A row survives in Recommended only if it's the sequence half or a claimed
  // hardware half of a KEPT unit. Standalone hardware (never formed a unit)
  // and non-kept sequences/hardware are absent from the tier entirely — not
  // merely unchecked (tier-analysis §7: "rows outside the prefix are simply
  // not in the tier"). Their toggle/override state is preserved by id and
  // reappears intact if the budget later grows to include them again.
  recRows = recRows.filter(function (r) {
    var toggleKey = r._baseId || r.id;
    return !!keepUnitToggleKeys[toggleKey];
  });

  // Sensor Investigation rows (2026-07-28, fix/pricing-phases-and-sensor-hours): re-added AFTER
  // the unit-membership filter above. These are standalone phase-2 labor rows with no seqKey, so
  // _pricingBuildRoiUnits never forms a "unit" for them and the membership filter just removed
  // them along with every other never-claimed row — correct for a real un-bundled sequence, but
  // NOT what we want for investigation labor, which should always be priced here regardless of
  // ROI-unit bundling. buildCatalogRows() already appended these once (recRows above included a
  // pass-through clone of them that the filter just discarded); fetch a fresh copy here instead of
  // trying to rescue the discarded clone. _pricingComputeRecommendedTimeline's existing "unclaimed
  // row" safety net (see that function's header comment) picks these up as their own single-row
  // units for phase scheduling, same as any other unbundled row.
  recRows = recRows.concat(_pricingProgramRows(projId));

  // Membership by estimated payback (Matt 2026-11-19): a savings item stays only when its likely simple payback is
  // PRICING_OPTION_SAVINGS_ESTIMATE.keepLimitYears or less; items with no energy claim always stay. The removed items stay in Full Scope.
  var _member = _pricingApplyEstimateMembership(projId, recRows, estimate);
  recRows = _member.rows;
  _pricingNotRecommendedCache[projId] = _member.notNow;

  // ── Phase 5: Two-key sort for phase-2 rows within each building group (correction #3)
  // Apply sort within building groups, preserve building order and phase-1/phase-2 structure.
  // Non-phase-2 rows are unaffected.
  var allBuildings = [];
  var bldgSet = {};
  recRows.forEach(function (r) {
    if (r.building && !bldgSet[r.building]) {
      bldgSet[r.building] = true;
      allBuildings.push(r.building);
    }
  });

  // 0ae36950 (979fd1af sort control): Batch 2c's hardcoded descending-ROI building sort has been
  // REMOVED from here — Matt asked for a user-facing sort control ("sort by best building return
  // and by best equipment return"), not a fixed default order he never asked for. allBuildings
  // now stays in natural/source order (the order buildings first appear walking recRows, which
  // itself follows buildComplianceRows' project-data order). The "Best building return first"
  // mode of the new toolbar sort control (initCostEstimateTab, tier==='recommended') reproduces
  // the exact same score formula at render time — see _pricingComputeBldgRoiScores below.
  // Per plan constraint: sorting must live in the RENDER layer only, so this function's output
  // array stays byte-identical for ce-totals-check (which fingerprints per-row by id anyway, so
  // building order was never actually gate-relevant — but other future consumers of this
  // function's return order should see the natural order, not a baked-in ranking).

  var sortedRows = [];
  allBuildings.forEach(function (bName) {
    var bPhase1 = recRows.filter(function (r) {
      return r.building === bName && r.phase === 1;
    });
    var bPhase2 = recRows.filter(function (r) {
      return r.building === bName && r.phase === 2;
    });
    // Apply two-key sort to phase-2 rows only
    bPhase2 = _pricingSortRecommendedRows(bPhase2);
    bPhase1.forEach(function (r) {
      sortedRows.push(r);
    });
    bPhase2.forEach(function (r) {
      sortedRows.push(r);
    });
  });
  // Any rows without a building (shouldn't happen) appended at end
  recRows.forEach(function (r) {
    if (!r.building) sortedRows.push(r);
  });

  // Bug A: store substitution count so initCostEstimateTab can show a notice
  _pricingOptimizerStats[projId] = { subCount: _optimizerSubCount };

  return sortedRows;
}

// True when the unit's matched points include the point category (the same coveredPoints list every row builder reads).
function _pricingUnitCoversPoint(eq, categoryKey) {
  var cps = eq && eq.compliance && eq.compliance.coveredPoints ? eq.compliance.coveredPoints : [];
  for (var i = 0; i < cps.length; i++) if (cps[i].categoryKey === categoryKey) return true;
  return false;
}
// The one rule for a variable speed drive: is the missing speed point of this unit a priced drive (true) or only a controller point, $0 (false)?
//  Supply fan (sfSpeed, sfSpeedCmd; round 5 C5): priced on a single-zone unit that reads no fan speed (a constant-speed fan); a unit that
//    reads its fan speed has the drive, and a multiple-zone VAV unit cannot run without one.
//  Hot water pump (hwPumpSpeed; round 7 R4): priced where the plant shows no pump drive point (compliance.pumpDrive, emPumpDriveEvidence).
// buildCatalogRows prices by this rule; the audit text ("Install a variable speed drive on ...") reads it, so the text says "drive" exactly
// where the price is a drive.
function _pricingDriveIsPriced(eq, pointKey) {
  var comp = eq && eq.compliance;
  // 2026-12-03: a missing point does not prove a missing drive. A VFD or speed point (compliance.fanDrive) is drive evidence; a fan current (amps) point is not (pumps only).
  if (pointKey === 'sfSpeed' || pointKey === 'sfSpeedCmd') return !!(comp && comp.singleZone) && !_pricingUnitCoversPoint(eq, 'sfSpeed') && !(comp && comp.fanDrive);
  // 2026-12-03: a damper or economizer point on the unit shows the damper actuator exists; the missing damper command is then a controller point, $0.
  if (pointKey === 'oaDampCmd' || pointKey === 'raDampCmd') return !(comp && comp.airDamper);
  if (pointKey === 'hwPumpSpeed') return !(comp && comp.pumpDrive);
  return false;
}
/* ── buildFullScopeRows(projId) ─────────────────────────────────────────────
   Produces the row list for the Full Scope tier — "the complete per-building
   modernization" (c82cc354 REV 2, Step 4): every required-point hardware gap
   + ALL applicable G36 sequences (the full catalog, not Compliance's
   safety-restricted subset) + every optional (required:false) point with a
   catalogued hardware mapping + the FDD Reporting add-on.
   Row IDs: fsc_/fsl_ prefix (catalog clone), fso_ prefix (optional-point
   clone). Each row carries _baseId so toggle state transfers/shares with the
   other tiers (fso_ rows share state only among themselves — their _baseId
   is their own opt_ id, since optional points have no Compliance/Recommended
   counterpart).
   Ordering: Full Scope >= Compliance in every building (structural
   guarantee); Full Scope ⊇ Compliance and ⊇ Recommended's _baseId sets.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingFullScopeRowsAll(projId) {
  var catRows = buildCatalogRows(projId);
  if (!catRows.length) return _pricingProgramRows(projId); // no device or sequence gap: only the programming lines of the findings can remain

  var catalog = sget('en_pricing_catalog', null);
  var cfg = _pricingGetConfig();
  var fsRows = [];
  var rowIdx = 20000; // offset to avoid ID collision with compliance + recommended rows

  // Clone all catalog rows with fsc_/fsl_ ID prefix and _baseId linkage
  catRows.forEach(function (row) {
    var fs = Object.assign({}, row);
    // Store catalog row id for shared toggle state
    fs._baseId = row.id;
    // Re-key the row ID with full-scope prefix
    fs.id = fs.id.replace(/^hw_/, 'fsc_').replace(/^seq_/, 'fsl_');
    fsRows.push(fs);
  });

  _pricingProgramRows(projId).forEach(function (row) {
    fsRows.push(row); // the terminal unit upgrade and the priced override, lighting and power meter opportunities (Recommended and Full Scope, Matt 2026-11-18)
  });

  // No beyond-compliance point rows (zone and duct temperature sensors, isolation valves, cool and heat setpoint points, fan status; Manager 2026-12-15): none is an opportunity of the sent Audit Report,
  // and the proposal matches the Audit (_pricingRowOpportunity returns no opportunity for these rows).

  // No equipment fault report (FDD) add-on row (Manager 2026-12-15, Matt: "what is this???"): it is not an opportunity of the sent Audit Report, and the proposal matches the Audit.

  return fsRows;
}

/* ── Helper: extract pointKey from a row id produced by buildComplianceRows ──
   Compliance row IDs have the form: hw_{building}_{effectiveKey}__{cat}_{idx}
   This is a best-effort extraction used by the optimizer.
   ─────────────────────────────────────────────────────────────────────────── */
function _extractPointKeyFromRowId(rowId) {
  // Strip prefix and trailing _idx
  var s = rowId.replace(/^hw_[^_]+_/, '').replace(/_\d+$/, '');
  // s is now like "sat__ahu" or "co2_ahu__ahu" — extract the part before __
  var parts = s.split('__');
  return parts[0] || '';
}

/* ── Tier toggle: render the tier selector buttons ──────────────────────────
   Order (left→right): Recommended | Compliance | Full Scope | Compare
   c82cc354 REV 2: the old "cost-ascending" guarantee no longer holds — Recommended
   is a budget-fit ranked selection of measures, NOT a subset of Compliance, so its
   $ total is independent of Compliance's and can be higher OR lower depending on
   the client's budget/term. The only guaranteed set relations are: Compliance ⊆
   Full Scope, Recommended ⊆ Full Scope (by _baseId), and Recommended's total is
   bounded by its budget ceiling (or the HIGH-impact-only total with no budget).
   'both' stored tier value preserved for saved-state compatibility; label → 'Compare'.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingTierToggleHTML(projId, currentTier) {
  function btn(tier, label) {
    var active = currentTier === tier;
    return (
      '<button onclick="_pricingSetTier(\'' +
      projId +
      "','" +
      tier +
      '\')"' +
      ' style="font-size:11px;padding:3px 10px;border-radius:4px;cursor:pointer;border:1px solid var(--border);' +
      (active ? 'background:var(--accent);color:#fff;font-weight:700;' : 'background:var(--s3);color:var(--text2);') +
      '">' +
      label +
      '</button>'
    );
  }
  return (
    // 098fd49c: "Tier:" label removed — the active toggle button's own styling (filled accent
    // background) already makes the current tier obvious without a redundant text label.
    '<div style="display:flex;gap:4px;align-items:center">' +
    btn('recommended', 'Recommended') +
    btn('compliance', 'Compliance') +
    btn('full-scope', 'Full Scope') +
    btn('both', 'Compare') +
    '</div>'
  );
}

function _pricingSetTier(projId, tier) {
  var est = _pricingGetEstimate(projId);
  est.tier = tier;
  _pricingSetEstimate(projId, est);
  initCostEstimateTab(projId);
}

/* ── "Both" side-by-side mode: render two Line-Total columns ────────────────
   When tier='both', the table shows:
   - All compliance rows, with an extra "Recommended" total column
   - A footer showing Compliance total vs Recommended total side by side
   Implementation: render compliance rows; for each row, also look up the
   matching recommended row by pointKey+building+phase to show its lineTotal.
   ─────────────────────────────────────────────────────────────────────────── */
function _buildBothModeIndex(recRows) {
  // Index recommended rows by their row ID base (strip the rch_/rcs_ prefix back
  // to the compliance base key for matching)
  var idx = {};
  recRows.forEach(function (r) {
    // ID format: rch_{building}_{gKey}_{rowIdx} or rcs_{building}_{seqKey}_{rowIdx}
    // We want to match against the compliance row which has id like hw_{building}_{gKey}_{rowIdx}
    // Since rowIdx differs we match on (building + gKey portion)
    var base = r.id.replace(/^rch_/, '').replace(/^rcs_/, '').replace(/_\d+$/, ''); // strip trailing index
    idx[base] = r;
  });
  return idx;
}

/* Phase 3 render body removed 2026-06-19 — superseded by Phase 4 (below); never called after Phase 4 introduced. Recover from git history if needed. */

/* ══════════════════════════════════════════════════════════════════════════════
   PHASE 4 — Per-sequence labor-hour overrides, column resize/sort/hide
              persistence, freeze-pane confirmation, building filter
   Spec §11 Phase 4 + §8 + ui-standards.md "Tables"
   Storage keys (suffixed per ui-standards persistence pattern):
     sget('ch_tbl_col_widths_pricing_tbl_' + projId)  — col width map {colIdx: px}
     sget('ch_tbl_hidden_pricing_tbl_' + projId)       — hidden col set [colIdx,...]
   Sort state: module-level _pricingSortState per projId — NOT persisted (per spec).
   Labor overrides: stored in en_pricing_estimate_{projId}.laborOverrides[seqKey] = hrs
   ══════════════════════════════════════════════════════════════════════════════ */

/* ── Per-project sort state (module-level; resets on page reload per spec) ── */
var _pricingSortState = {}; // projId → { col: colIdx, dir: 'asc'|'desc'|null }

/* ── Per-project building filter state (module-level) ── */
var _pricingBldgFilter = {}; // projId → building name or '' for All

/* ── Column definitions (indices 0-13 for 14-col default layout)
   col 0:  Include (checkbox) — frozen, no-sort
   col 1:  Building — frozen, sortable
   col 2:  Item — sortable
   col 3:  Type — sortable
   col 4:  Equipment — sortable
   col 5:  Qty — sortable (numeric)
   col 6:  SKU — sortable
   col 7:  List — sortable (numeric) — entry.list from catalog
   col 8:  Net — sortable (numeric) — entry.net (multiplier×list or CSV net)
   col 9:  Contract (40%) — sortable (numeric) — COST_CONTRACT_PCT×list, always live-computed
   col 10: Hours — sortable (numeric) — labor hours, phase-2 rows only
   col 11: Rate — sortable (numeric) — cc78ac9e: the $/hr labor rate applied to phase-2 Hours to
           produce Line Total (en_pricing_config.hourlyRate, fallback COST_LABOR_RATE_DEFAULT).
           Display-only — never affects unitPrice/lineTotal math, which _pricingApplyLaborOverrides
           already computes upstream of rendering.
   col 12: Line Total — sortable (numeric) — driven by basis selector
   col 13: Est. savings ($/yr, likely) — no-sort — per item, from _pricingOptionSavingsEstimate (site only; Recommended and Full Scope)
   col 14: Payback (yr) — no-sort — per item, same source
   col 15: Impact — no-sort — Phase 5 savings badge
   col 16: Notes — sortable
   ─────────────────────────────────────────────────────────────────────────── */
var PRICING_TBL_COLS = [
  { label: 'Incl', noSort: true, noHide: true, numeric: false, minWidth: 36 }, // 0
  { label: 'Building', noSort: false, noHide: false, numeric: false, minWidth: 110 }, // 1
  { label: 'Item', noSort: false, noHide: false, numeric: false, minWidth: 190 }, // 2
  { label: 'Type', noSort: false, noHide: false, numeric: false, minWidth: 90 }, // 3
  { label: 'Equipment', noSort: false, noHide: false, numeric: false, minWidth: 190 }, // 4 — widened for "(N blocked, N partial)" suffix (item 5a317ac7)
  { label: 'Quantity', noSort: false, noHide: false, numeric: true, minWidth: 40 }, // 5
  { label: 'SKU', noSort: false, noHide: false, numeric: false, minWidth: 100 }, // 6
  { label: 'List', noSort: false, noHide: false, numeric: true, minWidth: 70 }, // 7
  { label: 'Net', noSort: false, noHide: false, numeric: true, minWidth: 70 }, // 8
  { label: 'Contract', noSort: false, noHide: false, numeric: true, minWidth: 110 }, // 9 — widened (0ae36950) to fit the merged-row side-by-side sensor-price + hours-input layout
  { label: 'Hours', noSort: false, noHide: false, numeric: true, minWidth: 70 }, // 10 — labor hours, split out of Contract (phase 4923ca9b/75827077)
  { label: 'Rate', noSort: false, noHide: false, numeric: true, minWidth: 70 }, // 11 — cc78ac9e: labor $/hr rate, restored between Hours and Line Total
  { label: 'Line Total', noSort: false, noHide: false, numeric: true, minWidth: 80 }, // 12 — label overridden at render time with active basis
  // 13, 14 — the estimated savings and payback of each item (Matt 2026-11-23, 5df0a14e). Site only: no report or export reads PRICING_TBL_COLS.
  { label: 'Estimated savings per year', noSort: true, noHide: false, noHideEmpty: true, numeric: true, minWidth: 110, isItemSavingsCol: true },
  { label: 'Payback (years)', noSort: true, noHide: false, noHideEmpty: true, numeric: true, minWidth: 80, isItemSavingsCol: true },
  {
    label: 'Impact',
    noSort: true,
    noHide: false,
    numeric: false,
    minWidth: 170, // 15 — Phase 5 savings-tier badge + (0ae36950) the $-savings-range chip moved here from Notes
    isImpactCol: true,
  },
  { label: 'Notes', noSort: false, noHide: false, numeric: false, minWidth: 150 }, // 16
];

/* ── Apply labor overrides to a cloned row list ──────────────────────────── */
function _pricingApplyLaborOverrides(projId, rows) {
  var est = _pricingGetEstimate(projId);
  var overrides = est.laborOverrides || {};
  var installOverrides = est.installHoursOverrides || {}; // Deliverable E, keyed by _pointKey — same
  // "per device TYPE, not per row instance" design as laborOverrides/seqKey above.
  var cfg = _pricingGetConfig();
  var hourlyRate = cfg.hourlyRate || COST_LABOR_RATE_DEFAULT;
  return rows.map(function (row) {
    if (row.phase === 2 && row.seqKey) {
      var overrideHrs = overrides[row.seqKey];
      if (overrideHrs == null) return row; // no override → keep original
      var hrs = parseFloat(overrideHrs);
      if (isNaN(hrs) || hrs < 0) return row;
      var cloned = Object.assign({}, row);
      cloned.hrsPerUnit = hrs;
      cloned.unitPrice = parseFloat((hrs * hourlyRate).toFixed(2));
      cloned.lineTotal = parseFloat((hrs * row.qty * hourlyRate).toFixed(2));
      cloned.note = ''; // hrs displayed in col 9 spinner; no static note needed (item 5a317ac7)
      return cloned;
    }
    // Deliverable E: install-hours override for Phase 1 hardware rows. Recomputes on top of the
    // row's own partsUnitPrice/partsLineTotal (raw parts, pre-install — stamped by buildCatalogRows
    // and preserved through the optimizer substitution path) so an override never double-counts
    // the DEFAULT install labor that's already baked into unitPrice/lineTotal.
    if (row.phase === 1 && !row.ioOnly && row._pointKey) {
      var overrideInstHrs = installOverrides[row._pointKey];
      if (overrideInstHrs == null) return row;
      var instHrs = parseFloat(overrideInstHrs);
      if (isNaN(instHrs) || instHrs < 0) return row;
      var instRate = row.installLaborRate != null ? row.installLaborRate : cfg.hourlyRate || COST_LABOR_RATE_DEFAULT;
      var newInstallTotal = parseFloat((instHrs * row.qty * instRate).toFixed(2));
      var instCloned = Object.assign({}, row);
      instCloned.installHours = instHrs;
      instCloned.installLaborTotal = newInstallTotal;
      instCloned.unitPrice =
        row.partsUnitPrice != null ? parseFloat((row.partsUnitPrice + instHrs * instRate).toFixed(2)) : null;
      instCloned.lineTotal =
        row.partsLineTotal != null ? parseFloat((row.partsLineTotal + newInstallTotal).toFixed(2)) : null;
      return instCloned;
    }
    return row;
  });
}

/* ── Save labor-hour override for one sequence key ── */
function _pricingSeqHrsChange(projId, seqKey, newHrsStr) {
  var hrs = parseFloat(newHrsStr);
  var est = _pricingGetEstimate(projId);
  if (!est.laborOverrides) est.laborOverrides = {};
  if (isNaN(hrs) || hrs < 0) {
    delete est.laborOverrides[seqKey];
  } else {
    est.laborOverrides[seqKey] = hrs;
  }
  _pricingSetEstimate(projId, est);
  // Recompute and re-render
  initCostEstimateTab(projId);
}

/* ── Reset one (or all) labor-hour overrides to default ── */
function _pricingSeqHrsReset(projId, seqKey) {
  var est = _pricingGetEstimate(projId);
  if (!est.laborOverrides) est.laborOverrides = {};
  if (seqKey) {
    delete est.laborOverrides[seqKey];
  } else {
    est.laborOverrides = {};
  }
  _pricingSetEstimate(projId, est);
  initCostEstimateTab(projId);
}

/* ── Save install-hours override for one device point key — Deliverable E, mirrors
   _pricingSeqHrsChange above exactly (same per-TYPE-not-per-row storage design,
   _pricingApplyLaborOverrides reads both maps side by side). ── */
function _pricingInstallHrsChange(projId, pointKey, newHrsStr) {
  var hrs = parseFloat(newHrsStr);
  var est = _pricingGetEstimate(projId);
  if (!est.installHoursOverrides) est.installHoursOverrides = {};
  if (isNaN(hrs) || hrs < 0) {
    delete est.installHoursOverrides[pointKey];
  } else {
    est.installHoursOverrides[pointKey] = hrs;
  }
  _pricingSetEstimate(projId, est);
  initCostEstimateTab(projId);
}

/* ── Reset one (or all) install-hours overrides to default — mirrors _pricingSeqHrsReset ── */
function _pricingInstallHrsReset(projId, pointKey) {
  var est = _pricingGetEstimate(projId);
  if (!est.installHoursOverrides) est.installHoursOverrides = {};
  if (pointKey) {
    delete est.installHoursOverrides[pointKey];
  } else {
    est.installHoursOverrides = {};
  }
  _pricingSetEstimate(projId, est);
  initCostEstimateTab(projId);
}

/* ── Qty override handlers (Fix: item 6f26cbfd) ──────────────────────────── */
function _pricingQtyOverride(projId, rowId, valStr) {
  var val = parseFloat(valStr);
  var est = _pricingGetEstimate(projId);
  if (!est.qtyOverrides) est.qtyOverrides = {};
  if (isNaN(val) || val <= 0) {
    delete est.qtyOverrides[rowId];
  } else {
    est.qtyOverrides[rowId] = val;
  }
  _pricingSetEstimate(projId, est);
  initCostEstimateTab(projId);
}

function _pricingQtyReset(projId, rowId) {
  var est = _pricingGetEstimate(projId);
  if (!est.qtyOverrides) est.qtyOverrides = {};
  delete est.qtyOverrides[rowId];
  _pricingSetEstimate(projId, est);
  initCostEstimateTab(projId);
}

/* ── Apply qty overrides to a cloned row list ────────────────────────────── */
function _pricingApplyQtyOverrides(projId, rows) {
  var est = _pricingGetEstimate(projId);
  var overrides = est.qtyOverrides || {};
  return rows.map(function (row) {
    var key = row._baseId || row.id;
    var overrideQty = overrides[key];
    if (overrideQty == null) return row;
    var qty = parseFloat(overrideQty);
    if (isNaN(qty) || qty <= 0) return row;
    return _pricingScaleRowQty(row, qty);
  });
}
// The ONE way to price a row at another quantity (a typed quantity override, and the dense-room share of a room CO2 row).
function _pricingScaleRowQty(row, qty) {
  var cloned = Object.assign({}, row);
  cloned.qty = qty;
  // Recompute lineTotal with overridden qty (unitPrice is already set by labor/catalog logic)
  if (cloned.unitPrice != null) {
    cloned.lineTotal = parseFloat((cloned.unitPrice * qty).toFixed(2));
  }
  // Deliverable E: installLaborTotal/partsLineTotal scale with qty too — otherwise a qty
  // override on a noSku row (unitPrice stays null until a manual price is typed in) would leave
  // installLaborTotal computed against the OLD qty when _pricingComputeTotals's manual-price
  // branch later reads it.
  if (cloned.phase === 1 && !cloned.ioOnly && cloned.installHours != null) {
    var _qtyOvInstRate =
      cloned.installLaborRate != null
        ? cloned.installLaborRate
        : _pricingGetConfig().hourlyRate || COST_LABOR_RATE_DEFAULT;
    cloned.installLaborTotal = parseFloat((cloned.installHours * qty * _qtyOvInstRate).toFixed(2));
    if (cloned.partsUnitPrice != null) {
      cloned.partsLineTotal = parseFloat((cloned.partsUnitPrice * qty).toFixed(2));
    }
  }
  return cloned;
}

/* ── Typed part price (workbook mode, WP5) ────────────────────────────────────────────────
   Stored per project as partPrices[rowKey] in en_pricing_workbook_<projId> (see audit-estimate.js).
   Typed price wins over manualPrices, which wins over the catalog price. Blank = reset. */
function _pricingPartPriceCellHTML(projId, rowKey, row, typed) {
  var on = typed != null;
  var catalogPrice = row.partsUnitPrice != null ? row.partsUnitPrice : row.contractPrice;
  var shown = on ? typed : catalogPrice != null ? Math.round(catalogPrice * 100) / 100 : '';
  var tip = on
    ? 'Typed price. The catalog price is ' + (catalogPrice != null ? _pricingFmt(catalogPrice) : 'not set')
    : 'Catalog price. Type a price to replace it';
  return (
    '<div style="display:flex;align-items:center;gap:4px">' +
    '<input type="number" min="0" step="0.01" value="' +
    shown +
    '"' +
    ' placeholder="Enter price" aria-label="Part price" title="' +
    tip +
    '"' +
    ' style="width:100%;min-width:0;box-sizing:border-box;font-size:11px;padding:2px 5px;background:var(--s3);color:var(--text);border-radius:4px;text-align:right;font-variant-numeric:tabular-nums;border:1px solid ' +
    (on ? 'var(--accent)' : 'var(--border)') +
    '"' +
    ' onchange="_pricingPartPriceChange(\'' +
    projId +
    "','" +
    rowKey +
    '\',this.value)">' +
    (on
      ? '<button type="button" onclick="_pricingPartPriceChange(\'' +
        projId +
        "','" +
        rowKey +
        "','')\"" +
        ' title="Reset to the catalog price' +
        (catalogPrice != null ? ' (' + _pricingFmt(catalogPrice) + ')' : '') +
        '"' +
        ' style="font-size:9px;padding:1px 4px;background:var(--s4);color:var(--text2);border:1px solid var(--border);border-radius:3px;cursor:pointer;line-height:1.2">&#8634;</button>'
      : '') +
    '</div>'
  );
}
function _pricingPartPriceChange(projId, rowKey, val) {
  auditEstSaveWorkbook(projId, 'partPrice', { row: rowKey, price: val });
}

/* ── Unit-price override for any row (extends existing manualPrices) ─────── */
// The typed unit price box of a part whose SKU is not in the imported price list (est.manualPrices[key]); one owner for renderRow and renderMergedRow.
function _pricingSkuManualPriceHTML(projId, key, value) {
  return (
    '<input type="number" min="0" step="0.01" value="' + (value || '') + '" placeholder="Enter price"' +
    ' title="SKU not found in imported pricing — enter unit price manually"' +
    ' style="width:100%;box-sizing:border-box;font-size:11px;padding:2px 5px;background:var(--s3);color:var(--text);border:1px solid var(--warn);border-radius:4px;text-align:right"' +
    ' onchange="_pricingUnitPriceOverride(event,\'' + projId + "','" + key + '\')">'
  );
}

function _pricingUnitPriceOverride(event, projId, rowId) {
  var val = parseFloat(event.target.value);
  var est = _pricingGetEstimate(projId);
  if (!est.manualPrices) est.manualPrices = {};
  est.manualPrices[rowId] = isNaN(val) ? '' : val;
  _pricingSetEstimate(projId, est);
  initCostEstimateTab(projId);
}

/* ── Note override handlers ──────────────────────────────────────────────── */
function _pricingNoteOverride(projId, rowId, val) {
  var est = _pricingGetEstimate(projId);
  if (!est.noteOverrides) est.noteOverrides = {};
  if (!val || !val.trim()) {
    delete est.noteOverrides[rowId];
  } else {
    est.noteOverrides[rowId] = val.trim();
  }
  _pricingSetEstimate(projId, est);
  // No full re-render needed — note is self-contained; footer not affected
}

/* ── Column width helpers (persistence per ui-standards) ─────────────────── */
function _pricingGetColWidths(projId) {
  return sget('ch_tbl_col_widths_pricing_tbl_' + projId, {});
}
function _pricingSetColWidths(projId, widths) {
  sset('ch_tbl_col_widths_pricing_tbl_' + projId, widths);
  _pricingStampColSchemaVersion(projId);
}

/* ── Column hidden set helpers ─────────────────────────────────────────────── */
function _pricingGetHiddenCols(projId) {
  return sget('ch_tbl_hidden_pricing_tbl_' + projId, []);
}
function _pricingSetHiddenCols(projId, hiddenArr) {
  sset('ch_tbl_hidden_pricing_tbl_' + projId, hiddenArr);
  _pricingStampColSchemaVersion(projId);
}

/* ── Column-schema migration (review-phase4.md #2; extended cc78ac9e) ──────
   PRICING_TBL_COLS gained a new "Hours" column at index 10 in Phase 4, which
   shifted every column previously at index >=10 up by one (old 10 = Line
   Total → new 11, old 11 = Impact → new 12, old 12 = Notes → new 13). cc78ac9e
   (2026-07-10) then restored the "Rate" column at index 11, shifting the
   Phase-4 schema's columns >=11 up by one again (v2's 11 = Line Total → v3's
   12, v2's 12 = Impact → v3's 13, v2's 13 = Notes → v3's 14). Both column
   widths (ch_tbl_col_widths_pricing_tbl_<id>) and hidden columns
   (ch_tbl_hidden_pricing_tbl_<id>) are persisted keyed by raw PRICING_TBL_COLS
   index with no migration, so any state saved before either deploy silently
   misapplies to the wrong column afterward.
   PRICING_COL_SCHEMA_VERSION bump the schema below your PRICING_TBL_COLS
   change if you insert/remove a column again, and extend SHIFT_STEPS to
   match. Migration now runs as a CHAIN of per-version shift steps (one entry
   per version bump, keyed by the threshold index that version's insertion
   used) so a project's marker can be at ANY earlier version (1, 2, ...) and
   still land on the exact current schema — not just the most recent bump.
   The stored per-project version marker keeps this idempotent — it only
   shifts once, never re-shifts an already-migrated or fresh map, and never
   deletes the user's saved widths/hidden set, only relocates them to the
   column they were originally set for. */
var PRICING_COL_SCHEMA_VERSION = 5; // 3 = cc78ac9e (Rate column inserted at index 11); 5 = the two item-savings columns inserted at index 13 (5df0a14e)
// One entry per version bump: shifting FROM (entry index + 1) TO (entry index + 2) inserted a
// column at `threshold` — every existing index >= threshold moves up by one.
var _PRICING_COL_SCHEMA_SHIFT_STEPS = [
  { fromVer: 1, threshold: 10 }, // v1 -> v2: Hours column inserted at index 10 (Phase 4)
  { fromVer: 2, threshold: 11 }, // v2 -> v3: Rate column inserted at index 11 (cc78ac9e)
  { fromVer: 3, threshold: 13 }, // v3 -> v4: Est. savings column inserted at index 13 (5df0a14e)
  { fromVer: 4, threshold: 13 }, // v4 -> v5: Payback column inserted at index 14 (shifts Impact and Notes again; 5df0a14e)
];
function _pricingGetColSchemaVersion(projId) {
  return sget('ch_tbl_colschema_ver_pricing_tbl_' + projId, 1); // 1 = pre-Phase-4 (no marker ever written)
}
function _pricingSetColSchemaVersion(projId, ver) {
  sset('ch_tbl_colschema_ver_pricing_tbl_' + projId, ver);
}
// Called only from the user-edit setters above: a user-saved width/hidden set is always in the
// current schema, so mark it. Never called on render (nothing is saved without a user edit).
function _pricingStampColSchemaVersion(projId) {
  if (_pricingGetColSchemaVersion(projId) < PRICING_COL_SCHEMA_VERSION) {
    _pricingSetColSchemaVersion(projId, PRICING_COL_SCHEMA_VERSION);
  }
}
function _pricingMigrateColSchema(projId) {
  var storedVer = _pricingGetColSchemaVersion(projId);
  if (storedVer >= PRICING_COL_SCHEMA_VERSION) return; // already migrated (or fresh) — idempotent no-op

  var widths = _pricingGetColWidths(projId);
  var hidden = _pricingGetHiddenCols(projId);
  // Nothing stored = defaults. A missing value is not saved on render (no write without a user edit).
  if (!Object.keys(widths).length && !hidden.length) return;

  _PRICING_COL_SCHEMA_SHIFT_STEPS.forEach(function (step) {
    if (storedVer > step.fromVer) return; // already past this step
    var newWidths = {};
    Object.keys(widths).forEach(function (k) {
      var ki = parseInt(k, 10);
      if (isNaN(ki)) {
        newWidths[k] = widths[k]; // preserve any non-numeric marker key untouched
      } else {
        newWidths[ki >= step.threshold ? ki + 1 : ki] = widths[k];
      }
    });
    widths = newWidths;
    hidden = hidden.map(function (ci) {
      return ci >= step.threshold ? ci + 1 : ci;
    });
  });

  // Only reached when the user has stored prefs from an older schema: relocate them once.
  _pricingSetColWidths(projId, widths);
  _pricingSetHiddenCols(projId, hidden);
  _pricingSetColSchemaVersion(projId, PRICING_COL_SCHEMA_VERSION);
}

/* ── Sort rows by column index ─────────────────────────────────────────────── */
function _pricingSortRows(rows, colIdx, dir) {
  if (!dir || colIdx == null) return rows;
  var col = PRICING_TBL_COLS[colIdx];
  var sorted = rows.slice();
  sorted.sort(function (a, b) {
    var av = _pricingRowColValue(a, colIdx);
    var bv = _pricingRowColValue(b, colIdx);
    var cmp = 0;
    if (col && col.numeric) {
      var an = parseFloat(av);
      var bn = parseFloat(bv);
      cmp =
        (isNaN(an) ? -Infinity : an) < (isNaN(bn) ? -Infinity : bn)
          ? -1
          : (isNaN(an) ? -Infinity : an) > (isNaN(bn) ? -Infinity : bn)
            ? 1
            : 0;
    } else {
      var as = String(av || '').toLowerCase();
      var bs = String(bv || '').toLowerCase();
      cmp = as < bs ? -1 : as > bs ? 1 : 0;
    }
    return dir === 'desc' ? -cmp : cmp;
  });
  return sorted;
}

/* ── Extract a sortable value from a row for a given column ─────────────────
   Group header and phase header rows have no colIdx values — they sort last. ── */
function _pricingRowColValue(row, colIdx) {
  // Only real data rows have these fields; group headers won't reach here
  switch (colIdx) {
    case 1:
      return row.building || '';
    case 2:
      return row.item || '';
    case 3:
      return row.type || '';
    case 4:
      return row.equipment || '';
    case 5:
      return row.qty != null ? row.qty : 0;
    case 6:
      return row.sku || '';
    case 7:
      return row.listPrice != null ? row.listPrice : -1;
    case 8:
      return row.netPrice != null ? row.netPrice : -1;
    case 9:
      return row.contractPrice != null ? row.contractPrice : -1;
    case 10:
      // Hours (phase 4923ca9b/75827077) — sortable/hide-empty value is the row's base
      // hrsPerUnit, same "raw field, not live override" convention already used by case 9
      // (Contract sorts by contractPrice, not a typed-in manualPrice override either).
      return row.hrsPerUnit != null ? row.hrsPerUnit : -1;
    case 11:
      // Rate (cc78ac9e) — the single global labor $/hr rate, only meaningful for phase-2 rows
      // that actually carry hours (same "row has this column's thing" convention as case 10).
      return row.phase === 2 && row.seqKey ? _pricingGetConfig().hourlyRate || COST_LABOR_RATE_DEFAULT : -1;
    case 12:
      return row.lineTotal != null ? row.lineTotal : -1;
    case 16:
      return row.note || '';
    default:
      return '';
  }
}

/* ── Building filter handler ─────────────────────────────────────────────── */
function _pricingBldgFilterChange(projId, val) {
  _pricingBldgFilter[projId] = val;
  initCostEstimateTab(projId);
}

/* ── Row sort control (979fd1af, item 0ae36950) ──────────────────────────────
   Matt's ask: "the user should have the ability to sort by best building return and by
   best equipment return." Module-level, per-project, resets on reload — same persistence
   rule as _pricingSortState/_pricingBldgFilter above (ui-standards.md: "Sort persists per
   session; resets on page reload — do NOT persist sort across sessions").
   Recommended tier ONLY — it's the only tier with savings-weight fields (_savingsWeight/
   _effectiveCostTier) to score against; Compliance/Full-Scope never show this control.
     'default'   — natural/source order (buildRecommendedRows' own order; see 0ae36950 note
                   there — this is NOT the old hardcoded descending-ROI order, which has been
                   removed; Matt said he never asked for that default).
     'building'  — group headers ordered by descending building ROI score (lifted verbatim
                   from the removed Batch 2c logic — see _pricingComputeBldgRoiScores).
     'equipment' — flat ranked list of equipment rows (merged + standalone) by the same
                   savings-per-cost ratio, across ALL buildings; no building grouping/subtotal
                   rows in this mode (subtotals only make sense grouped) — Building stays a
                   visible per-row column. See the tier==='recommended' && sortMode==='equipment'
                   branch in initCostEstimateTab's table-body assembly.
   ─────────────────────────────────────────────────────────────────────────── */
var _pricingRowSortMode = {}; // projId → 'default' | 'building' | 'equipment'
function _pricingGetRowSortMode(projId) {
  return _pricingRowSortMode[projId] || 'default';
}
function _pricingRowSortModeChange(projId, val) {
  _pricingRowSortMode[projId] = val;
  initCostEstimateTab(projId);
}

/* ── Score a building for the 'building' sort mode — same ratio Batch 2c used:
   max over the building's phase-2 rows of (savings weight / effective cost tier). ── */
function _pricingComputeBldgRoiScores(rows) {
  var scores = {};
  rows.forEach(function (r) {
    if (r.phase !== 2 || !r.building) return;
    var s = (r._savingsWeight || 0) / Math.max(r._effectiveCostTier || 1, 1);
    if (scores[r.building] == null || s > scores[r.building]) scores[r.building] = s;
  });
  return scores;
}

/* ── Score a single equipment row for the 'equipment' flat-rank sort mode. Standalone
   hardware-only rows (no seqKey — a sensor with no blocking sequence in this project) carry
   no savings data, so they sink to the bottom of the ranking (score -1, below any real
   sequence's 0). Merged rows are scored from their sequence half. ── */
function _pricingEquipRowScore(row) {
  // Recommended rows carry the estimated payback ranking (_pricingApplyEstimateMembership: shortest payback = highest score, 1000 = no energy
  // claimed) (Matt 2026-11-19). Rows of the other options keep the weight ratio: no bonus (the DCV priorityBonus and the no-hardware bonus are
  // removed; the order of work is the estimated payback).
  if (row._rankScore != null) return row._rankScore;
  // phase-1 standalone hw rows (no blocking sequence) never have _savingsWeight stamped: they sink below any real sequence.
  if (row.phase !== 2) return -1;
  return (row._savingsWeight || 0) / Math.max(row._effectiveCostTier || 1, 1);
}

/* ── Pair phase-1 hardware rows with the phase-2 sequence row they block, within ONE
   building's row set (b771dec6 Batch 5 pairing logic, factored out so both the grouped
   render loop and the flat 'equipment' sort mode share one implementation instead of two
   copies drifting apart). Sequences with no blocking sensors, or whose blocking sensors
   are absent/already claimed, stay standalone.
   c82cc354 REV 2 (Step 2a): a sequence now claims ALL of its blocking hardware rows in
   the building, not just the first match — the shipped one-hw-per-sequence `break`
   stranded additional blocking sensors (e.g. economizer's second sensor, OAT) outside
   the bundle. A measure is never sold without every sensor it needs, and a blocking
   sensor never appears standalone once its sequence claims it. Shared by the grouped
   render loop, the flat 'equipment' sort mode, and (new) the Recommended/Fit-to-Budget
   membership engine (_pricingBuildRoiUnits) — one implementation, upgraded once.
   Client D $ effect of this change: +$160 (7 previously-stranded OAT rows) vs the old
   claim-one behavior — logged in dashboardlogic.md. ── */
function _pricingPairHwSeq(hw, lb) {
  var claimedHwIds = {};
  var claimedSeqIds = {};
  var pairedSeqByHwId = {};
  lb.forEach(function (seqRow) {
    // 2026-07-28 (fix/roi-no-hardware-first-per-unit): a 'ready' split row's units already have
    // every blocking sensor this seqKey needs (see buildCatalogRows' _hwGroup stamping) — it must
    // never claim a hardware gap row that belongs to this building's separate 'gap' split row for
    // the same seqKey. Without this guard, row order inside `lb` (ready row is generated before
    // the gap row for the same seqKey) would let the ready row claim the shared building-level
    // hardware gap row first, leaving the gap row — the one that actually needs it — unpaired.
    if (seqRow._hwGroup === 'ready') return;
    var blocking = (seqRow.seqKey && SEQUENCE_BLOCKING_SENSORS[seqRow.seqKey]) || [];
    if (!blocking.length) return; // no blocking sensors → standalone
    hw.forEach(function (_hwCandidate) {
      if (claimedHwIds[_hwCandidate.id]) return; // already claimed by another sequence
      // _hwRowKeyMatchesBlocking (see _HW_ROW_KEY_ALIASES above) — a hardware row's _pointKey can
      // differ from the blocking-sensor key that requires it (co2_zone_standalone/
      // damperPositionControl re-pricing splits) — not a plain equality check.
      if (_hwCandidate._pointKey && _hwRowKeyMatchesBlocking(_hwCandidate._pointKey, blocking)) {
        claimedHwIds[_hwCandidate.id] = true;
        claimedSeqIds[seqRow.id] = true;
        pairedSeqByHwId[_hwCandidate.id] = seqRow;
      }
    });
  });
  return { claimedHwIds: claimedHwIds, claimedSeqIds: claimedSeqIds, pairedSeqByHwId: pairedSeqByHwId };
}

/* ── _pricingBuildRoiUnits(rows) ─────────────────────────────────────────────
   c82cc354 REV 2 (Step 2a) — shared membership-candidate builder. Walks
   buildings in row order (the order they appear in `rows`); for each phase-2
   sequence row whose SEQUENCE_SAVINGS_IMPACT type === 'savings', builds ONE
   unit = that sequence row + every phase-1 hardware row _pricingPairHwSeq
   claims for it (a measure is never sold without the hardware it needs).
   cost = sum of the unit's row lineTotals (override-applied by the caller
   BEFORE calling this); score = _pricingEquipRowScore(seqRow) — the SAME
   ranking the 'equipment' sort mode and the shipped Fit-to-Budget engine use.
   Standalone hardware (no blocking sequence) and enabler/safety/null-impact
   sequences NEVER create a unit — they are not "measures" to rank/sell, so
   they never enter Recommended-tier membership or the Fit-to-Budget pool.
   Used by buildRecommendedRows (the new budget-driven membership engine) and
   by _pricingComputeBudgetFitPlan (retained for backcompat/non-Recommended
   callers — see Step 2c).
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingBuildRoiUnits(rows) {
  var order = [];
  var bldgSeen = {};
  rows.forEach(function (r) {
    if (r.building && !bldgSeen[r.building]) {
      bldgSeen[r.building] = true;
      order.push(r.building);
    }
  });

  var units = [];
  order.forEach(function (bName) {
    var bRows = rows.filter(function (r) {
      return r.building === bName;
    });
    var hw = bRows.filter(function (r) {
      return r.phase === 1;
    });
    var lb = bRows.filter(function (r) {
      return r.phase === 2;
    });
    var pairs = _pricingPairHwSeq(hw, lb);

    // Invert pairedSeqByHwId (hwId -> seqRow) into seqId -> [hwRow, ...] so a
    // sequence that claimed multiple hardware rows becomes ONE unit, not one
    // per claimed hw row (which would double-count the sequence's lineTotal).
    var hwBySeqId = {};
    hw.forEach(function (hwRow) {
      var seqRow = pairs.pairedSeqByHwId[hwRow.id];
      if (!seqRow) return;
      if (!hwBySeqId[seqRow.id]) hwBySeqId[seqRow.id] = [];
      hwBySeqId[seqRow.id].push(hwRow);
    });

    lb.forEach(function (seqRow) {
      if (!seqRow.seqKey) return;
      var def = SEQUENCE_SAVINGS_IMPACT[seqRow.seqKey];
      if (!def || def.type !== 'savings') return; // enabler/safety/null-impact never create units

      var claimedHw = hwBySeqId[seqRow.id] || [];
      var cost = seqRow.lineTotal || 0;
      var toggleKeys = [seqRow._baseId || seqRow.id];
      claimedHw.forEach(function (hwRow) {
        cost += hwRow.lineTotal || 0;
        toggleKeys.push(hwRow._baseId || hwRow.id);
      });

      // Unit-atomicity invariant (2026-07-28, fix/roi-no-hardware-first-per-unit) — a sequence
      // is never supposed to be sold without the hardware it needs (header comment above). This
      // was always true implicitly but had no guard; now that Change 2 sorts on "needs hardware"
      // as a primary key, a silent violation here (a 'gap'-group row with real blocking sensors
      // but zero claimed hardware) would make a unit LOOK like a no-hardware unit and jump the
      // queue incorrectly. Non-fatal — logs so it's visible without breaking rendering.
      var _seqBlocking = (seqRow.seqKey && SEQUENCE_BLOCKING_SENSORS[seqRow.seqKey]) || [];
      if (seqRow._hwGroup === 'gap' && _seqBlocking.length > 0 && claimedHw.length === 0) {
        console.warn(
          '[pricing-estimator] unit atomicity violation: ' +
            seqRow.building +
            '/' +
            seqRow.seqKey +
            ' is flagged as needing hardware but claimed none',
        );
      }

      units.push({
        toggleKeys: toggleKeys,
        cost: cost,
        score: _pricingEquipRowScore(seqRow),
        seqRow: seqRow,
        hwRows: claimedHw,
      });
    });
    // Standalone hardware rows (no blocking sequence) never create a unit —
    // they are not membership candidates for Recommended/Fit-to-Budget.
  });
  return units;
}

/* ── _pricingSortUnitsByScore(units) ── best score first, the units of equal score spread by measure family (_pricingDiversifyTiedUnits).
   The score of a Recommended unit is its estimated payback ranking (_pricingEquipRowScore), so the shortest payback is first and the items that
   claim no energy (minimum outdoor air, safety) are first of all (Matt 2026-11-19). The no-hardware bonus is removed. */
function _pricingSortUnitsByScore(units) {
  var sorted = units.slice().sort(function (a, b) {
    return b.score - a.score;
  });
  return _pricingDiversifyTiedUnits(sorted);
}

/* ── _pricingGreedyPrefix(units, ceiling) ────────────────────────────────────
   c82cc354 REV 2 (Step 2a) — the shipped v631 Fit-to-Budget greedy walk,
   extracted so buildRecommendedRows can reuse it as THE membership engine.
   Sort units score-desc (STABLE — Array#sort in this engine preserves
   relative order of equal-score elements, same tie-break the shipped Fit
   preview always produced) then walk keeping every unit that still fits under
   `ceiling`, skipping (never stopping at) ones that don't — a cheaper
   lower-ranked unit later in the list can still fit even after a pricier
   higher-ranked one was skipped. Returns kept/excluded toggle keys, the kept
   running total, and the kept unit objects themselves (rows can be recovered
   from unit.seqRow/unit.hwRows without re-deriving toggle keys).

   2026-07-27 (fix/phase-table-diversity-and-grouping): runs the SAME measure-family diversity
   tie-break the calendar-phase packer uses (_pricingDiversifyTiedUnits) before the greedy walk
   below. Without this, a family that ties on score with a much larger candidate pool (e.g. DCV
   tied with dsp/sat-reset after the 2026-07-27 priorityBonus fix) could still have the greedy
   MEMBERSHIP walk (not just phase placement) fill the whole ceiling with the larger pool before
   ever reaching the smaller one — real-data verification found exactly this on Client D before this
   line was added. See _pricingDiversifyTiedUnits' header comment for the full diagnosis.

   2026-07-28 (fix/roi-no-hardware-first-per-unit): sort/diversify replaced with
   _pricingSortUnitsByScore — see its header comment. No-hardware units now fill the ceiling
   before any hardware-needing unit is offered, at every ceiling size (Recommended-tier
   membership AND any smaller Fit-to-Budget ceiling a caller passes in).
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingGreedyPrefix(units, ceiling) {
  var sorted = _pricingSortUnitsByScore(units);

  var running = 0;
  var keepKeys = [];
  var excludeKeys = [];
  var keptUnits = [];
  sorted.forEach(function (u) {
    if (running + u.cost <= ceiling) {
      running += u.cost;
      keepKeys = keepKeys.concat(u.toggleKeys);
      keptUnits.push(u);
    } else {
      excludeKeys = excludeKeys.concat(u.toggleKeys);
    }
  });

  return { keepKeys: keepKeys, excludeKeys: excludeKeys, total: running, keptUnits: keptUnits };
}

/* ── _pricingDiversifyTiedUnits(sortedUnits) ─────────────────────────────────────────────────
   Bug 2744e688 (2026-07-27, fix/phase-table-diversity-and-grouping): measure-family diversity
   tie-break for the calendar-phase packer (_pricingComputeRecommendedTimeline).

   Diagnosis (already established, not re-derived here): 24 real Client D units tie at score 3 — 19
   ahu_sat_reset + 5 ahu_dsp_reset (both 'high' tier, weight 3, effectiveCostTier 1 — see
   SEQUENCE_SAVINGS_IMPACT above). Because Array#sort is stable, a plain score-desc sort left every
   sat-reset unit ahead of every dsp-reset unit within that tie (sat-reset units simply occur first
   in buildRecommendedRows' natural building order). The greedy first-fit walk then offered all 19
   sat-reset units to Phase 1 before ever reaching a dsp-reset unit, so Phase 1's 5-month envelope
   was exhausted by sat-reset alone — none of the 5 fan (dsp-reset) line items ($432.50-$1,730 each)
   ever got a chance to compete for the remaining slack, even though they scored identically. The
   same starvation pattern then propagated: whatever didn't fit Phase 1 fed Phase 2 next, in the
   SAME lopsided order, so fan energy was also starved out of Phase 3 ("remaining ventilation and
   fan optimization" per the client's base document).

   Fix: within a contiguous run of EXACTLY-tied scores (post score-desc sort), reorder by
   round-robin across seqKey ("measure family") — round 1 offers the first not-yet-offered unit of
   EVERY distinct family in the tie group (in their original relative order), round 2 offers the
   second of each, etc. This guarantees at least one instance of every tied family is offered to the
   greedy walk before a SECOND instance of any other tied family, so a family that fits the
   envelope even once is never crowded out purely by volume of an equally-scored sibling family.

   Constraints preserved:
     - Cross-score ranking is untouched — this function never reorders across a score boundary, so
       a higher-scoring unit can never be displaced by a lower-scoring one (only same-score units
       are ever reordered relative to each other).
     - This changes OFFER ORDER only, not the envelope/fit test — a family that genuinely cannot
       fit a phase (even offered first) still does not land there; nothing is force-fit by evicting
       better-scoring work.

   2026-07-27 (same day, DCV-priority composability fix): within a tie group, families carrying a
   SEQUENCE_SAVINGS_IMPACT.priorityBonus (today: demandCtrl/vav_dcv — see those entries' comments)
   are moved to the FRONT of the round-robin order, so they win every round's first pick — "highest
   priority" expressed WITHIN the tie, not by strictly outranking the tie into its own bracket
   (which was tried first and starved every other tied family out of Fit-to-Budget membership
   entirely — see the priorityBonus sizing note on demandCtrl). A priority family still only gets
   ONE extra pick per round, same as everyone else — round 2 still reaches every family that has a
   second instance — so this composes with (does not replace) the round-robin fairness for the
   remaining tied families. Generalizes automatically: any future measure flagged with
   priorityBonus gets the same front-of-round-robin treatment, no seqKey-specific branch here.

   2026-07-29 (fix/pricing-phases-and-sensor-hours): takes an optional `scoreFn` accessor so
   _pricingSortUnitsByScore can tie-group on its bonused effective score (raw score +
   PRICING_NO_HW_SCORE_BONUS) instead of the raw `.score` field — defaults to reading `.score`
   directly, so every other/pre-existing caller is unaffected.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingDiversifyTiedUnits(sortedUnits, scoreFn) {
  var getScore =
    scoreFn ||
    function (u) {
      return u.score;
    };
  var out = [];
  var i = 0;
  while (i < sortedUnits.length) {
    var j = i;
    while (j < sortedUnits.length && Math.abs(getScore(sortedUnits[j]) - getScore(sortedUnits[i])) < 0.0001) j++;
    var tieGroup = sortedUnits.slice(i, j);
    if (tieGroup.length <= 1) {
      out.push(tieGroup[0]);
    } else {
      var byFamily = {};
      var familyOrder = [];
      tieGroup.forEach(function (u) {
        var fam = (u.seqRow && u.seqRow.seqKey) || '__none__';
        if (!byFamily[fam]) {
          byFamily[fam] = [];
          familyOrder.push(fam);
        }
        byFamily[fam].push(u);
      });
      var maxLen = 0;
      familyOrder.forEach(function (fam) {
        if (byFamily[fam].length > maxLen) maxLen = byFamily[fam].length;
      });
      for (var r = 0; r < maxLen; r++) {
        familyOrder.forEach(function (fam) {
          if (byFamily[fam][r]) out.push(byFamily[fam][r]);
        });
      }
    }
    i = j;
  }
  return out;
}

/* ── Fit-to-Budget plan (174ad49a Phase 3, Mode B only) ───────────────────────
   Computes which Recommended-tier "units" (hw+seq pairs, or standalone rows — the
   SAME units _pricingEquipRowScore/_pricingPairHwSeq already rank for the existing
   'equipment' sort mode) to keep vs. exclude so the tier's grand total fits inside
   the Mode-B ceiling. Ranks best-ROI-per-dollar first (reusing _pricingEquipRowScore
   verbatim — not a new scoring formula), then walks the ranked list keeping every
   unit that still fits, skipping (not stopping at) ones that don't. Returns a full
   plan — kept/excluded toggle keys, before/after totals — WITHOUT writing anything,
   so the caller can show the user the exact effect before an explicit Apply.
   c82cc354 REV 2 (Step 2a/2c): reimplemented on top of the shared
   _pricingBuildRoiUnits/_pricingGreedyPrefix helpers (verbatim math, no new
   formula) instead of its own copy of the unit-build + greedy loop. The
   Recommended tier no longer has a UI entry point to this function — Recommended
   membership is now computed the SAME way directly inside buildRecommendedRows
   (Step 2b), so this function is effectively superseded there. It is RETAINED,
   unchanged in contract/return shape, for any non-Recommended caller and for
   backward compatibility with the stored budget.fitToBudget/fitExcludedIds/
   fitPrevToggleValues fields a past Apply may have written.
   ─────────────────────────────────────────────────────────────────────────── */
// The most owner builds (_pricingBuildTierTotals) one Fit to Budget plan makes (2026-12-17): the before total, the greedy pick, the pick with no unit kept and a short binary search.
var PRICING_FIT_OWNER_CALLS = 8;
// The cheap first half of the Fit plan: the budget ceiling, the estimate and the greedy pick (no owner call, no _pricingBuildTierTotals).
// Shared by _pricingComputeBudgetFitPlan (the owner-checked plan) and _pricingFitButtonNeeded (the popover test).
function _pricingFitGreedyStage(projId) {
  var budget = _pricingGetBudget(projId);
  var comp = _pricingComputeBudgetTotal(budget);
  if (!comp || budget.mode !== 'recurring') return null;

  var estimate = _pricingGetEstimate(projId);
  var rows = buildRecommendedRows(projId);
  rows = _pricingApplyLaborOverrides(projId, rows);
  rows = _pricingApplyQtyOverrides(projId, rows);

  // Fix (174ad49a Phase B3 review-phase-b3.md Check C / required fix 1): a row the user
  // already manually excluded (rowToggles[key] === false) before ever opening Fit is not
  // Fit's to re-enable -- _pricingApplyBudgetFit only ever DEMOTES (writes false for
  // excludeKeys); it never promotes a keepKeys row back to true. So an already-off row must
  // never enter the candidate pool or the running/afterTotal math here, or Preview can
  // promise a total Apply will never actually deliver. Mirrors the exact `toggled !== false`
  // test _pricingComputeTotals already uses (line ~1934-1936) so afterTotal truthfully
  // predicts what _pricingComputeTotals will show after Apply, in every case. beforeTotal
  // below still uses the full, unfiltered `rows` via _pricingComputeTotals, which already
  // honors toggles correctly on its own -- only the units/greedy pool needed this filter.
  var poolRows = rows.filter(function (r) {
    var toggleKey = r._baseId || r.id;
    return estimate.rowToggles[toggleKey] !== false;
  });

  var units = _pricingBuildRoiUnits(poolRows);
  return { comp: comp, estimate: estimate, plan: _pricingGreedyPrefix(units, comp.total) };
}

// Does the Fit to Budget button show (2026-12-18)? The owner-checked plan always excludes every key the greedy pick excludes (it only adds
// exclusions), so a greedy pick that excludes something proves the full plan excludes something: no owner call. Only when the greedy pick
// excludes nothing can the owner total (workbook mode) still be above the ceiling, so then the full plan decides (never hides a valid Fit).
function _pricingFitButtonNeeded(projId) {
  var stage = _pricingFitGreedyStage(projId);
  if (!stage) return false;
  if (stage.plan.excludeKeys.length > 0) return true;
  var full = _pricingComputeBudgetFitPlan(projId);
  return !!(full && full.excludedCount > 0);
}

function _pricingComputeBudgetFitPlan(projId) {
  var stage = _pricingFitGreedyStage(projId);
  if (!stage) return null;
  var comp = stage.comp;
  var estimate = stage.estimate;
  var plan = stage.plan;

  // The totals are the owner totals of the Recommended option (_pricingBuildTierTotals, the one price per item: the number the footer, the
  // Service Proposal and the Excel export print), never the raw _pricingComputeTotals of the rows alone (2026-12-17, 0fc1dcd8, Q5).
  // One owner build costs seconds on a large project, so the owner is called at most PRICING_FIT_OWNER_CALLS times (2026-12-17). Hourly mode:
  // _pricingGreedyPrefix above sums hourly line totals, so the after total of the greedy pick is that sum (one owner call, the before total).
  // Workbook mode: the workbook total is not a sum of row prices, so the greedy pick (by the row line totals) is confirmed with the owner:
  //   1. before total; 2. the greedy pick: when it is <= the ceiling it is the plan; 3. otherwise the pick with no unit kept: when that is still above
  //   the ceiling the ceiling cannot be met (proven); 4. otherwise a binary search over how many of the ranked units stay kept, in the calls that remain.
  // The plan is always an owner total that was checked: the largest checked pick that fits (it can keep a few units less than the best fit when the
  // calls run out).
  var ownerCalls = 0;
  var ownerGrand = function (toggles) {
    ownerCalls++;
    var build = function () {
      return _pricingBuildTierTotals(projId, Object.assign({}, estimate, { rowToggles: toggles })).tierTotals.recommended;
    };
    return typeof emWithComplianceMemo === 'function' ? emWithComplianceMemo(projId, build) : build();
  };
  var totals = ownerGrand(estimate.rowToggles || {});
  var afterTotal = plan.total;
  if (totals.method === 'workbook') {
    var kept = plan.keptUnits.slice();
    var excludedWith = function (keptCount) {
      return kept.slice(keptCount).reduce(function (acc, u) {
        return acc.concat(u.toggleKeys);
      }, plan.excludeKeys);
    };
    var checkedTotal = function (keptCount) {
      var tg = {};
      Object.keys(estimate.rowToggles || {}).forEach(function (k) {
        tg[k] = estimate.rowToggles[k];
      });
      excludedWith(keptCount).forEach(function (k) {
        tg[k] = false;
      });
      var t = ownerGrand(tg);
      return t.grand === null ? 0 : t.grand;
    };
    var keptCount = kept.length;
    afterTotal = checkedTotal(keptCount);
    if (afterTotal > comp.total && keptCount > 0) {
      var noneKept = checkedTotal(0);
      if (noneKept > comp.total) {
        keptCount = 0; // the ceiling cannot be met: every unit that can be unchecked is unchecked
        afterTotal = noneKept;
      } else {
        var fitCount = 0; // checked: fits
        var fitTotal = noneKept;
        var overCount = keptCount; // checked: above the ceiling
        while (overCount - fitCount > 1 && ownerCalls < PRICING_FIT_OWNER_CALLS) {
          var mid = Math.floor((fitCount + overCount) / 2);
          var midTotal = checkedTotal(mid);
          if (midTotal > comp.total) overCount = mid;
          else {
            fitCount = mid;
            fitTotal = midTotal;
          }
        }
        keptCount = fitCount;
        afterTotal = fitTotal;
      }
    }
    plan.excludeKeys = excludedWith(keptCount);
    plan.keepKeys = kept.slice(0, keptCount).reduce(function (acc, u) {
      return acc.concat(u.toggleKeys);
    }, []);
  }
  // The ceiling cannot be met when the total is still above it after every unit is unchecked (the fixed-price rows, such as the building power
  // meters and the program rows, are never unchecked): the plan says so and is never shown as a fit (2026-12-17, 0fc1dcd8, Q5).
  return {
    ceiling: comp.total,
    ceilingLabel: comp.basisLabel,
    beforeTotal: totals.grand,
    afterTotal: afterTotal,
    fits: afterTotal <= comp.total,
    keepKeys: plan.keepKeys,
    excludeKeys: plan.excludeKeys,
    excludedCount: plan.excludeKeys.length,
    totalCount: plan.keepKeys.length + plan.excludeKeys.length,
  };
}

function _pricingOpenBudgetFitPreview(projId, btn) {
  _pricingCloseSettingsPopover(projId);
  // cost-estimate-toolbar-2026-07-10: this action can now also be triggered from the standalone
  // toolbar Budget popover (same "Fit to Budget…" button, shared markup) — close it too so it
  // doesn't sit open behind this preview popover.
  _pricingCloseBudgetPopover(projId);
  var plan = _pricingComputeBudgetFitPlan(projId);
  if (!plan) {
    if (typeof showToast === 'function') showToast('Set a Recurring Services Budget amount first.');
    return;
  }
  var pop = document.createElement('div');
  pop.id = 'pricing-budgetfit-popover-' + projId;
  pop.style.cssText = [
    'position:absolute',
    'background:var(--s2)',
    'border:1px solid var(--border)',
    'border-radius:6px',
    'padding:10px 12px',
    'z-index:900',
    'min-width:260px',
    'max-width:320px',
    'box-shadow:0 4px 16px rgba(0,0,0,0.4)',
    'font-size:11px',
  ].join(';');
  pop.innerHTML =
    '<div style="font-weight:700;color:var(--text2);margin-bottom:6px;font-size:10px;text-transform:uppercase;letter-spacing:0.5px">Fit to Budget — Preview</div>' +
    '<div style="color:var(--text2);line-height:1.6;margin-bottom:8px">' +
    'Ceiling: <strong style="color:var(--text)">' +
    plan.ceilingLabel +
    '</strong><br>' +
    'Current Recommended total: <strong style="color:var(--text)">' +
    _pricingFmt(plan.beforeTotal) +
    '</strong><br>' +
    (plan.fits ? 'After fitting: ' : 'After unchecking every item that can be unchecked: ') +
    '<strong style="color:var(--text)">' +
    _pricingFmt(plan.afterTotal) +
    '</strong><br>' +
    (plan.fits
      ? '<strong style="color:var(--warn)">' +
        plan.excludedCount +
        ' of ' +
        plan.totalCount +
        ' item(s)</strong> would be unchecked (kept items are ranked best ROI-per-dollar first) — ' +
        'excluded items are NOT deleted, just unchecked; re-check any of them individually afterward, ' +
        'or use Clear to restore all of them at once.'
      : '<strong style="color:var(--warn)">The ceiling cannot be met.</strong> The total stays ' +
        _pricingFmt(plan.afterTotal - plan.ceiling) +
        ' above the ceiling after all ' +
        plan.excludedCount +
        ' item(s) that can be unchecked are unchecked. The fixed-price items (for example the building power meters) are never unchecked. Nothing is changed.') +
    '</div>' +
    '<div style="display:flex;gap:6px;justify-content:flex-end">' +
    '<button class="btn btn-ghost btn-sm" onclick="_pricingCloseBudgetFitPopover(\'' +
    projId +
    '\')" style="cursor:pointer">' +
    (plan.fits ? 'Cancel' : 'Close') +
    '</button>' +
    (plan.fits
      ? '<button class="btn btn-sm" onclick="_pricingApplyBudgetFit(\'' +
        projId +
        '\')" style="cursor:pointer;background:var(--accent);color:#fff;border:none;border-radius:4px;padding:4px 10px">Apply</button>'
      : '') +
    '</div>';
  var rect = btn.getBoundingClientRect();
  var container = document.getElementById('ptab-cost-estimate-body-' + projId);
  if (container) {
    var cRect = container.getBoundingClientRect();
    pop.style.top = rect.bottom - cRect.top + 4 + 'px';
    pop.style.left = rect.left - cRect.left + 'px';
    pop.style.position = 'absolute';
    container.style.position = 'relative';
    container.appendChild(pop);
  }
}
function _pricingCloseBudgetFitPopover(projId) {
  var pop = document.getElementById('pricing-budgetfit-popover-' + projId);
  if (pop) pop.remove();
}
function _pricingApplyBudgetFit(projId) {
  var plan = _pricingComputeBudgetFitPlan(projId);
  if (!plan || !plan.fits) return; // a plan that does not reach the ceiling is never applied
  var estimate = _pricingGetEstimate(projId);
  estimate.rowToggles = estimate.rowToggles || {};
  var prevValues = {};
  plan.excludeKeys.forEach(function (k) {
    prevValues[k] = estimate.rowToggles[k] !== undefined ? estimate.rowToggles[k] : null;
    estimate.rowToggles[k] = false;
  });
  _pricingSetEstimate(projId, estimate);
  _pricingSetBudget(projId, {
    fitToBudget: true,
    fitExcludedIds: plan.excludeKeys,
    fitPrevToggleValues: prevValues,
    fitAppliedAt: Date.now(),
  });
  _pricingCloseBudgetFitPopover(projId);
  if (typeof showToast === 'function') {
    showToast('Fit to Budget applied — ' + plan.excludedCount + ' item(s) unchecked to fit ' + plan.ceilingLabel);
  }
  initCostEstimateTab(projId);
}
function _pricingClearBudgetFit(projId) {
  var budget = _pricingGetBudget(projId);
  var estimate = _pricingGetEstimate(projId);
  var prevValues = budget.fitPrevToggleValues || {};
  (budget.fitExcludedIds || []).forEach(function (k) {
    // Fix (174ad49a Phase B3 review-phase-b3.md Check D / Clear ruling (a), required fix 2):
    // only restore a key if its CURRENT value still equals exactly what Apply set (always
    // `false` for every key in fitExcludedIds) -- i.e. nothing has touched it since Apply.
    // If the user manually re-checked (or otherwise changed) it after Apply, that's their
    // most recent deliberate action; Clear must never silently overwrite it ("never destroy
    // user state"). No new stored state is needed -- "still false" IS the untouched-since-
    // Apply signal, since Apply is the only thing that ever wrote false to these specific keys.
    if (estimate.rowToggles[k] !== false) return; // touched since Apply -- leave it alone
    if (prevValues[k] === null || prevValues[k] === undefined) delete estimate.rowToggles[k];
    else estimate.rowToggles[k] = prevValues[k];
  });
  _pricingSetEstimate(projId, estimate);
  _pricingSetBudget(projId, { fitToBudget: false, fitExcludedIds: [], fitPrevToggleValues: {}, fitAppliedAt: null });
  if (typeof showToast === 'function') showToast('Fit to Budget cleared — Recommended items restored.');
  initCostEstimateTab(projId);
}

/* ── Toggle column visibility ─────────────────────────────────────────────── */
function _pricingToggleCol(projId, colIdx) {
  var hidden = _pricingGetHiddenCols(projId);
  var i = hidden.indexOf(colIdx);
  if (i !== -1) {
    hidden.splice(i, 1);
  } else {
    hidden.push(colIdx);
  }
  _pricingSetHiddenCols(projId, hidden);
  initCostEstimateTab(projId);
}

/* ── Hide empty columns (all visible rows have no value in that col) ─────── */
function _pricingHideEmptyCols(projId, rows) {
  // The rows come from the cache. The Hide Empty button used to inline them as JSON in a double-quoted attribute; that broke the click (S6).
  if (!rows) rows = _pricingRowCache[projId] || [];
  // Find cols where every data row has empty/zero value
  var hidden = _pricingGetHiddenCols(projId);
  for (var ci = 2; ci < PRICING_TBL_COLS.length; ci++) {
    if (PRICING_TBL_COLS[ci].noHide || PRICING_TBL_COLS[ci].noHideEmpty) continue; // noHideEmpty: values come from the estimate, not the row
    if (hidden.indexOf(ci) !== -1) continue; // already hidden
    var allEmpty = rows.every(function (r) {
      var v = _pricingRowColValue(r, ci);
      return v === '' || v === null || v === undefined || v === 0 || v === -1;
    });
    if (allEmpty) hidden.push(ci);
  }
  _pricingSetHiddenCols(projId, hidden);
  initCostEstimateTab(projId);
}

/* ── Close Table Settings popover when clicking outside ───────────────────
   Renamed from _pricingCloseColPopover (b771dec6 3a) — the popover now holds
   pricing config too, not just the column checklist.
   Also removes the tracked outside-click listener (see _pricingSettingsPopoverOutsideHandler
   below) — found during functional verify: any Pricing Config field change re-renders the
   whole panel via initCostEstimateTab, which destroys the popover DOM node but NOT the
   document-level outside-click listener from the previous open(). Since the popover element
   id is the same on every open (keyed by projId, not per-instance), that stale listener would
   otherwise immediately close the NEXT popover the user opens (same id match) — reopening
   Table Settings after any config edit would silently fail. Explicit listener bookkeeping
   fixes it (was a latent bug in the pre-3a col-only popover too, now much more visible since
   Table Settings is reopened far more often).
   ─────────────────────────────────────────────────────────────────────────── */
var _pricingSettingsPopoverOutsideHandler = {};
function _pricingCloseSettingsPopover(projId) {
  var pop = document.getElementById('pricing-settings-popover-' + projId);
  if (pop) pop.remove();
  if (_pricingSettingsPopoverOutsideHandler[projId]) {
    document.removeEventListener('click', _pricingSettingsPopoverOutsideHandler[projId]);
    delete _pricingSettingsPopoverOutsideHandler[projId];
  }
}

/* ── Legend popover (Phase 1, cost-estimate-ux-2026-07-06) ────────────────
   Plain-language explanation of every icon/color/label in the table that
   otherwise has no on-page explanation (closes 82463b0f, 0fe8312b, 5ea71e75,
   7497271f). Same open/close/outside-click pattern as _pricingOpenSettingsPopover
   above — separate tracker map so the two popovers don't clobber each other's
   outside-click listeners.
   ─────────────────────────────────────────────────────────────────────────── */
var _pricingLegendPopoverOutsideHandler = {};
function _pricingCloseLegendPopover(projId) {
  var pop = document.getElementById('pricing-legend-popover-' + projId);
  if (pop) pop.remove();
  if (_pricingLegendPopoverOutsideHandler[projId]) {
    document.removeEventListener('click', _pricingLegendPopoverOutsideHandler[projId]);
    delete _pricingLegendPopoverOutsideHandler[projId];
  }
}

function _pricingOpenLegendPopover(projId, btn) {
  // Close any open popover first (all four kinds — only one popover open at a time)
  _pricingCloseLegendPopover(projId);
  _pricingCloseSettingsPopover(projId);
  _pricingCloseBudgetPopover(projId);
  _pricingCloseRatePopover(projId);

  var pop = document.createElement('div');
  pop.id = 'pricing-legend-popover-' + projId;
  pop.style.cssText = [
    'position:absolute',
    'background:var(--s2)',
    'border:1px solid var(--border)',
    'border-radius:6px',
    'padding:10px 12px',
    'z-index:800',
    'min-width:280px',
    'max-width:340px',
    'box-shadow:0 4px 16px rgba(0,0,0,0.4)',
    'font-size:11px',
  ].join(';');

  var items = [
    {
      icon: '<span style="color:var(--warn);font-size:11px">⚠</span>',
      text: 'next to a part number — needs an on-site check before ordering (probe length, pressure range, etc.). The price shown is still correct.',
    },
    {
      icon: '<span style="color:var(--accent);font-size:11px">✓</span>',
      text: 'next to a part number — a cheaper qualifying part was substituted here. Hover to see the original part.',
    },
    {
      icon: '<span style="color:var(--warn)">Manual Price</span>',
      text: 'no catalog part exists for this item; a price is typed in by hand.',
    },
    { icon: 'Dimmed rows', text: 'no new part is needed; existing wiring/points are reused.' },
    {
      icon: 'Shaded first columns',
      text: 'these stay visible while you scroll sideways; the shading is just so scrolled content can’t show through them.',
    },
    {
      icon: 'Default order',
      text: 'rows and buildings appear in the order they were generated, not sorted by size, cost, or savings.',
    },
  ];

  var html =
    '<div style="font-weight:700;color:var(--text2);margin-bottom:6px;font-size:10px;text-transform:uppercase;letter-spacing:0.5px">Table Legend</div>';
  html += '<div style="display:flex;flex-direction:column;gap:8px">';
  items.forEach(function (it) {
    html +=
      '<div style="display:flex;gap:6px;align-items:baseline">' +
      '<span style="flex-shrink:0;font-weight:600;color:var(--text)">' +
      it.icon +
      '</span>' +
      '<span style="color:var(--text2);line-height:1.4">' +
      it.text +
      '</span>' +
      '</div>';
  });
  html += '</div>';
  pop.innerHTML = html;

  // Position relative to the ⓘ Legend button (same pattern as Table Settings popover)
  var rect = btn.getBoundingClientRect();
  var container = document.getElementById('ptab-cost-estimate-body-' + projId);
  if (container) {
    var cRect = container.getBoundingClientRect();
    pop.style.top = rect.bottom - cRect.top + 4 + 'px';
    pop.style.left = rect.left - cRect.left + 'px';
    pop.style.position = 'absolute';
    container.style.position = 'relative';
    container.appendChild(pop);
  }

  setTimeout(function () {
    function handler(e) {
      if (!pop.contains(e.target) && e.target !== btn) {
        _pricingCloseLegendPopover(projId);
      }
    }
    _pricingLegendPopoverOutsideHandler[projId] = handler;
    document.addEventListener('click', handler);
  }, 10);
}

/* ── Standalone Budget popover (cost-estimate-toolbar-2026-07-10, discoverability fix) ────
   Opened from the new always-visible "Budget" toolbar chip. Renders the exact same section
   markup as Table Settings' Budget section (_pricingBuildBudgetSectionHTML) — same ids,
   same _pricingUpdateBudget onchange wiring, same en_pricing_budget_{id} storage key, same
   Fit-to-Budget action. This is a second entry point to the SAME control, not a fork: Budget
   still also lives inside Table Settings for anyone already in that flow. Same open/close/
   outside-click/positioning pattern as the Legend and Table Settings popovers above — own
   tracker map so all three popovers' outside-click listeners stay independent. Any budget
   field change re-renders the whole tab via _pricingUpdateBudget -> initCostEstimateTab,
   which destroys this popover's DOM node the same way it already does to the Table Settings
   popover (see the comment above _pricingCloseSettingsPopover) — expected, not a new bug.
   ─────────────────────────────────────────────────────────────────────────── */
var _pricingBudgetPopoverOutsideHandler = {};
function _pricingCloseBudgetPopover(projId) {
  var pop = document.getElementById('pricing-budget-popover-' + projId);
  if (pop) pop.remove();
  if (_pricingBudgetPopoverOutsideHandler[projId]) {
    document.removeEventListener('click', _pricingBudgetPopoverOutsideHandler[projId]);
    delete _pricingBudgetPopoverOutsideHandler[projId];
  }
}

function _pricingOpenBudgetPopover(projId, btn) {
  // Close any open popover first (all four kinds — only one popover open at a time)
  _pricingCloseBudgetPopover(projId);
  _pricingCloseSettingsPopover(projId);
  _pricingCloseLegendPopover(projId);
  _pricingCloseRatePopover(projId);

  var estimate = _pricingGetEstimate(projId);
  var tier = estimate.tier || 'compliance';

  var pop = document.createElement('div');
  pop.id = 'pricing-budget-popover-' + projId;
  pop.style.cssText = [
    'position:absolute',
    'background:var(--s2)',
    'border:1px solid var(--border)',
    'border-radius:6px',
    'padding:10px 12px',
    'z-index:800',
    'min-width:220px',
    'max-width:280px',
    'box-shadow:0 4px 16px rgba(0,0,0,0.4)',
    'font-size:11px',
  ].join(';');
  pop.innerHTML = _pricingBuildBudgetSectionHTML(projId, tier);

  // Position relative to the Budget button (same pattern as the other toolbar popovers)
  var rect = btn.getBoundingClientRect();
  var container = document.getElementById('ptab-cost-estimate-body-' + projId);
  if (container) {
    var cRect = container.getBoundingClientRect();
    pop.style.top = rect.bottom - cRect.top + 4 + 'px';
    pop.style.left = rect.left - cRect.left + 'px';
    pop.style.position = 'absolute';
    container.style.position = 'relative';
    container.appendChild(pop);
  }

  setTimeout(function () {
    function handler(e) {
      if (!pop.contains(e.target) && e.target !== btn) {
        _pricingCloseBudgetPopover(projId);
      }
    }
    _pricingBudgetPopoverOutsideHandler[projId] = handler;
    document.addEventListener('click', handler);
  }, 10);
}

/* ── Rate section HTML (1476aedd) ─────────────────────────────────────────
   Shared by the Table Settings popover (Section 1a, the existing "Hourly Rate:" row,
   unchanged) and the new standalone toolbar Rate popover below — same id
   (pricing-rate-{projId}), same updatePricingConfig(projId,'hourlyRate',...) onchange
   wiring, same en_pricing_config storage key, exact same input markup as the Table
   Settings copy (mirrors the _pricingBuildBudgetSectionHTML precedent: one storage path,
   two entry points, no forked logic). Reusing the same element id is safe because only
   one of the two popovers is ever in the DOM at a time (Table Settings and Rate close
   each other on open, same as every other toolbar popover pair here).
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingBuildRateSectionHTML(projId, cfg) {
  return (
    '<div style="font-weight:700;color:var(--text2);margin-bottom:6px;font-size:10px;text-transform:uppercase;letter-spacing:0.5px">Labor Rate</div>' +
    '<label style="display:flex;align-items:center;justify-content:space-between;gap:6px;color:var(--text2);margin-bottom:6px">' +
    'Hourly Rate:' +
    '<span style="display:flex;align-items:center;gap:4px">' +
    '<input type="number" id="pricing-rate-' +
    projId +
    '" min="1" max="999" step="1" value="' +
    cfg.hourlyRate +
    '"' +
    ' style="width:52px;font-size:11px;padding:2px 6px;background:var(--s3);color:var(--text);border:1px solid var(--border);border-radius:4px"' +
    ' onchange="updatePricingConfig(' +
    projId +
    ",'hourlyRate',parseFloat(this.value))\">" +
    '<span style="font-size:10px;color:var(--text3)">$/hr</span>' +
    '</span></label>' +
    '<div style="font-size:10px;color:var(--text3);line-height:1.4">' +
    'Single rate for ALL labor — programming-labor row Hours (see the Rate column) AND every hardware row’s physical install hours (per device type — edit in the Hours column), folded into Phase 1 "Hardware &amp; Installation". Unified 2026-07-28 (was two separate rates).' +
    '</div>'
  );
}

/* ── Standalone Rate popover (1476aedd, discoverability fix) ──────────────────────────
   Same "buried in Table Settings, nothing in the toolbar hints it exists" problem the
   Budget control had (174ad49a) and the same fix: an always-visible toolbar chip
   (_pricingBuildToolbarHTML's rateBtnHTML) opens this small dedicated popover instead of
   requiring a trip through "⚙ Table Settings". Same open/close/outside-click/positioning
   pattern as _pricingOpenBudgetPopover — own tracker map so all four popovers' outside-click
   listeners stay independent.
   ─────────────────────────────────────────────────────────────────────────── */
var _pricingRatePopoverOutsideHandler = {};
function _pricingCloseRatePopover(projId) {
  var pop = document.getElementById('pricing-rate-popover-' + projId);
  if (pop) pop.remove();
  if (_pricingRatePopoverOutsideHandler[projId]) {
    document.removeEventListener('click', _pricingRatePopoverOutsideHandler[projId]);
    delete _pricingRatePopoverOutsideHandler[projId];
  }
}

function _pricingOpenRatePopover(projId, btn) {
  // Close any open popover first (only one popover open at a time)
  _pricingCloseRatePopover(projId);
  _pricingCloseSettingsPopover(projId);
  _pricingCloseLegendPopover(projId);
  _pricingCloseBudgetPopover(projId);

  var cfg = _pricingGetConfig();

  var pop = document.createElement('div');
  pop.id = 'pricing-rate-popover-' + projId;
  pop.style.cssText = [
    'position:absolute',
    'background:var(--s2)',
    'border:1px solid var(--border)',
    'border-radius:6px',
    'padding:10px 12px',
    'z-index:800',
    'min-width:220px',
    'max-width:280px',
    'box-shadow:0 4px 16px rgba(0,0,0,0.4)',
    'font-size:11px',
  ].join(';');
  pop.innerHTML = _pricingBuildRateSectionHTML(projId, cfg);

  // Position relative to the Rate button (same pattern as the other toolbar popovers)
  var rect = btn.getBoundingClientRect();
  var container = document.getElementById('ptab-cost-estimate-body-' + projId);
  if (container) {
    var cRect = container.getBoundingClientRect();
    pop.style.top = rect.bottom - cRect.top + 4 + 'px';
    pop.style.left = rect.left - cRect.left + 'px';
    pop.style.position = 'absolute';
    container.style.position = 'relative';
    container.appendChild(pop);
  }

  setTimeout(function () {
    function handler(e) {
      if (!pop.contains(e.target) && e.target !== btn) {
        _pricingCloseRatePopover(projId);
      }
    }
    _pricingRatePopoverOutsideHandler[projId] = handler;
    document.addEventListener('click', handler);
  }, 10);
}

/* ── Column-visibility checklist HTML (b771dec6 3a) ───────────────────────
   Factored out of the old col-popover so _pricingOpenSettingsPopover can compose
   it as one section of the combined Table Settings popover. Same storage keys
   (_pricingGetHiddenCols/_pricingSetHiddenCols) and same buttons — markup only.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingBuildColVisibilityHTML(projId) {
  var hidden = _pricingGetHiddenCols(projId);
  var rows = _pricingRowCache[projId] || [];

  var html =
    '<div style="font-weight:700;color:var(--text2);margin-bottom:6px;font-size:10px;text-transform:uppercase;letter-spacing:0.5px">Columns</div>';
  var _wbOn = !!_pricingWorkbookSettings(projId);
  PRICING_TBL_COLS.forEach(function (col, ci) {
    if (col.noHide) return;
    if (_wbOn && ci === 11) return; // Rate does not apply to workbook pricing
    var isHidden = hidden.indexOf(ci) !== -1;
    html +=
      '<label style="display:flex;align-items:center;gap:6px;cursor:pointer;padding:2px 0;color:var(--text)">' +
      '<input type="checkbox"' +
      (isHidden ? '' : ' checked') +
      ' onchange="_pricingToggleCol(\'' +
      projId +
      "'," +
      ci +
      ')">' +
      col.label +
      '</label>';
  });
  html +=
    '<div style="border-top:1px solid var(--border);margin-top:6px;padding-top:6px;display:flex;gap:6px;flex-wrap:wrap">';
  html +=
    '<button onclick="_pricingHideEmptyCols(\'' +
    projId +
    '\')" style="font-size:10px;padding:2px 8px;background:var(--s3);color:var(--text2);border:1px solid var(--border);border-radius:3px;cursor:pointer">Hide Empty</button>';
  html +=
    '<button onclick="_pricingSetHiddenCols(\'' +
    projId +
    "',[]);initCostEstimateTab('" +
    projId +
    '\')" style="font-size:10px;padding:2px 8px;background:var(--s3);color:var(--text2);border:1px solid var(--border);border-radius:3px;cursor:pointer">Show All</button>';
  html += '</div>';
  return html;
}

/* ── Budget section HTML (174ad49a; factored out cost-estimate-toolbar-2026-07-10) ───────
   Shared by the Table Settings popover (Section 1b, below) and the standalone toolbar Budget
   popover (_pricingOpenBudgetPopover, below) — same _pricingGetBudget/_pricingUpdateBudget/
   _pricingComputeBudgetTotal read/write path either way; this function only builds markup, it
   does not fork budget logic. `tier` is needed because the Fit-to-Budget action only applies
   while viewing Recommended. Do not duplicate this markup elsewhere — add a third caller here
   instead of copy-pasting the block again.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingBuildBudgetSectionHTML(projId, tier) {
  var budget = _pricingGetBudget(projId); // 174ad49a
  var html =
    '<div style="font-weight:700;color:var(--text2);margin-bottom:6px;font-size:10px;text-transform:uppercase;letter-spacing:0.5px">Budget</div>';
  html +=
    '<label style="display:flex;align-items:center;justify-content:space-between;gap:6px;color:var(--text2);margin-bottom:6px">' +
    'Mode:' +
    '<select id="pricing-budget-mode-' +
    projId +
    '" style="font-size:11px;padding:2px 6px;background:var(--s3);color:var(--text);border:1px solid var(--border);border-radius:4px" onchange="_pricingUpdateBudget(' +
    projId +
    ",'mode',this.value)\">" +
    '<option value="recurring"' +
    (budget.mode === 'recurring' ? ' selected' : '') +
    '>Recurring Services Budget</option>' +
    '<option value="financing"' +
    (budget.mode === 'financing' ? ' selected' : '') +
    '>Project Financing</option>' +
    '</select></label>';
  html +=
    '<label style="display:flex;align-items:center;justify-content:space-between;gap:6px;color:var(--text2);margin-bottom:6px">' +
    'Amount:' +
    '<span style="display:flex;gap:4px">' +
    '<input type="number" min="0" step="1" id="pricing-budget-amount-' +
    projId +
    '" value="' +
    (budget.amount != null ? budget.amount : '') +
    '" placeholder="0"' +
    ' style="width:76px;font-size:11px;padding:2px 6px;background:var(--s3);color:var(--text);border:1px solid var(--border);border-radius:4px;text-align:right"' +
    ' onchange="_pricingUpdateBudget(' +
    projId +
    ",'amount',parseFloat(this.value)||null)\">" +
    '<select id="pricing-budget-denom-' +
    projId +
    '" style="font-size:11px;padding:2px 6px;background:var(--s3);color:var(--text);border:1px solid var(--border);border-radius:4px" onchange="_pricingUpdateBudget(' +
    projId +
    ",'denomination',this.value)\">" +
    ['lump', 'monthly', 'quarterly', 'annual']
      .map(function (d) {
        var lbl = d === 'lump' ? 'Lump sum' : d.charAt(0).toUpperCase() + d.slice(1);
        return '<option value="' + d + '"' + (budget.denomination === d ? ' selected' : '') + '>' + lbl + '</option>';
      })
      .join('') +
    '</select></span></label>';
  if (budget.denomination !== 'lump') {
    html +=
      '<label style="display:flex;align-items:center;justify-content:space-between;gap:6px;color:var(--text2);margin-bottom:6px" ' +
      'title="' +
      (budget.mode === 'financing'
        ? 'How many months the financing plan spans'
        : 'How many months to compare the recurring budget against — a horizon you choose, not one this feature assumes') +
      '">' +
      (budget.mode === 'financing' ? 'Financing term (months):' : 'Compare over (months):') +
      '<input type="number" min="1" step="1" id="pricing-budget-term-' +
      projId +
      '" value="' +
      budget.termMonths +
      '"' +
      ' style="width:52px;font-size:11px;padding:2px 6px;background:var(--s3);color:var(--text);border:1px solid var(--border);border-radius:4px;text-align:right"' +
      ' onchange="_pricingUpdateBudget(' +
      projId +
      ",'termMonths',parseInt(this.value,10)||12)\">" +
      '</label>';
  }
  var _budgetComp = _pricingComputeBudgetTotal(budget);
  if (_budgetComp) {
    html +=
      '<div style="font-size:10px;color:var(--text3);margin-bottom:2px">' +
      (budget.mode === 'financing' ? 'Affords: ' : 'Ceiling: ') +
      _budgetComp.basisLabel +
      '</div>';
  }
  // 174ad49a Phase 3: Fit-to-Budget action — Mode B only, and only meaningful while viewing
  // Recommended (the tier the "measure list" refers to). Shown (not hidden) on other tiers with
  // an explanatory note, so the control isn't a mystery the user can't find.
  if (budget.mode === 'recurring' && _budgetComp) {
    if (tier !== 'recommended') {
      html +=
        '<div style="font-size:10px;color:var(--text3);font-style:italic;margin-top:4px">Switch to the Recommended tier to use Fit to Budget.</div>';
    } else if (budget.fitToBudget) {
      html +=
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:4px">' +
        '<span style="color:var(--accent);font-weight:700">Fit to Budget: ON (' +
        (budget.fitExcludedIds || []).length +
        ' excluded)</span>' +
        '<button class="btn btn-ghost btn-sm" onclick="_pricingClearBudgetFit(\'' +
        projId +
        '\')" style="cursor:pointer">Clear</button>' +
        '</div>';
    } else {
      // STALE as of 2026-07-28 (fix/pricing-phases-and-sensor-hours, backlog 8d7911c1): this used
      // to say Recommended membership was "intrinsically budget-fit by construction" because
      // buildRecommendedRows ran a greedy-ceiling walk before any row reached the table. That
      // ceiling is now REMOVED — buildRecommendedRows keeps every unit the ROI scorer builds, and
      // _pricingComputeRecommendedTimeline schedules the (now likely much larger) full scope into
      // as many ROI-ordered calendar phases as it takes, indefinitely, rather than capping
      // membership to what fits one budget window. So this Fit-to-Budget preview — which still
      // computes its OWN one-window greedy-ceiling plan against the full (unbounded) Recommended
      // row set — will now typically find real work to exclude (excludedCount > 0) and show the
      // action button below; it stays available as a separate, explicit, user-invoked way to see
      // "what fits in a single budget window right now," distinct from the phased schedule, which
      // always shows the complete indefinite scope.
      if (_pricingFitButtonNeeded(projId)) {
        html +=
          '<button class="btn btn-ghost btn-sm" onclick="_pricingOpenBudgetFitPreview(\'' +
          projId +
          '\',this)" style="cursor:pointer;margin-top:4px;width:100%">Fit to Budget…</button>';
      } else {
        html +=
          '<div style="font-size:10px;color:var(--text3);font-style:italic;margin-top:4px">Recommended is already budget-fit.</div>';
      }
    }
  }
  // ── Monthly Service Agreement (2026-07-20) ──────────────────────────────────────
  // Additive block: editable hours/month, computed monthly figure (hours × shared global
  // hourlyRate), the existing budget.amount shown as the not-to-exceed allowance, and an
  // under/over indicator. Same silent-until-configured convention as the Ceiling/Affords line
  // above — renders nothing until a budget.amount is set (_pricingComputeMonthlyService).
  var _svc = _pricingComputeMonthlyService(projId);
  if (_svc) {
    var _svcMonthlyStr = '$' + Math.round(_svc.monthlyService).toLocaleString('en-US');
    var _svcAllowanceStr = '$' + Math.round(_svc.allowance).toLocaleString('en-US');
    var _svcDiffStr = '$' + Math.round(Math.abs(_svc.diff)).toLocaleString('en-US');
    var _svcColor = _svc.underCap ? '#86efac' : 'var(--warn)';
    html +=
      '<div style="font-weight:700;color:var(--text2);margin:10px 0 6px;font-size:10px;text-transform:uppercase;letter-spacing:0.5px;border-top:1px solid var(--border);padding-top:8px">Monthly Service Agreement</div>' +
      '<label style="display:flex;align-items:center;justify-content:space-between;gap:6px;color:var(--text2);margin-bottom:6px">' +
      'Hours/month:' +
      '<input type="number" min="0" step="0.5" id="pricing-budget-svchours-' +
      projId +
      '" value="' +
      _svc.hours +
      '"' +
      ' style="width:52px;font-size:11px;padding:2px 6px;background:var(--s3);color:var(--text);border:1px solid var(--border);border-radius:4px;text-align:right"' +
      ' onchange="_pricingUpdateBudget(' +
      projId +
      ",'serviceHoursPerMonth',parseFloat(this.value)||36)\">" +
      '</label>' +
      '<div style="font-size:10px;color:var(--text3);line-height:1.4;margin-bottom:2px">' +
      _svcMonthlyStr +
      '/month (' +
      _svc.hours +
      ' hrs × $' +
      _svc.hourlyRate +
      '/hr)' +
      '</div>' +
      '<div style="font-size:10px;color:var(--text3);line-height:1.4;margin-bottom:4px">' +
      _svcAllowanceStr +
      '/month allowance (not-to-exceed)' +
      '</div>' +
      '<div style="font-size:10px;font-weight:700;color:' +
      _svcColor +
      '">' +
      (_svc.underCap ? _svcDiffStr + ' under cap' : _svcDiffStr + ' OVER cap') +
      '</div>';
  }
  return html;
}

/* ── Table Settings popover (b771dec6 3a) ─────────────────────────────────
   Renamed/extended from _pricingToggleColPopover. Replaces the old Notes-header
   gear icon (deleted — documented exception to ui-standards.md's gear-in-
   rightmost-header convention, recorded there per Matt's instruction) as the
   single entry point for pricing config (Price Basis/Net×/Contract%/Hourly
   Rate/Fan energy% — moved VERBATIM, same ids/onchange/updatePricingConfig)
   plus the column-visibility checklist. Same positioning/outside-click/
   appendChild pattern as the old col popover.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingOpenSettingsPopover(projId, btn) {
  // Close any open popover first (all four kinds — only one popover open at a time;
  // cost-estimate-toolbar-2026-07-10 added the Legend/Budget closes for full symmetry with
  // the other two open functions, which already close this one; 1476aedd added Rate)
  _pricingCloseSettingsPopover(projId);
  _pricingCloseLegendPopover(projId);
  _pricingCloseBudgetPopover(projId);
  _pricingCloseRatePopover(projId);

  var cfg = _pricingGetConfig();
  var estimate = _pricingGetEstimate(projId);
  var tier = estimate.tier || 'compliance';

  var pop = document.createElement('div');
  pop.id = 'pricing-settings-popover-' + projId;
  pop.style.cssText = [
    'position:absolute',
    'background:var(--s2)',
    'border:1px solid var(--border)',
    'border-radius:6px',
    'padding:10px 12px',
    'z-index:800',
    'min-width:220px',
    'max-width:280px',
    'box-shadow:0 4px 16px rgba(0,0,0,0.4)',
    'font-size:11px',
  ].join(';');

  // Section 1: pricing config — moved verbatim from the old toolbar (same ids/onchange)
  var html =
    '<div style="font-weight:700;color:var(--text2);margin-bottom:6px;font-size:10px;text-transform:uppercase;letter-spacing:0.5px">Pricing Config</div>';
  html +=
    '<label style="display:flex;align-items:center;justify-content:space-between;gap:6px;color:var(--text2);margin-bottom:6px">' +
    'Price Basis:' +
    '<select id="pricing-basis-' +
    projId +
    '" style="font-size:11px;padding:2px 6px;background:var(--s3);color:var(--text);border:1px solid var(--border);border-radius:4px" onchange="updatePricingConfig(' +
    projId +
    ",'priceBasis',this.value)\">" +
    '<option value="contract"' +
    (cfg.priceBasis === 'contract' ? ' selected' : '') +
    '>Contract (40% List)</option>' +
    '<option value="net"' +
    (cfg.priceBasis === 'net' ? ' selected' : '') +
    '>Net</option>' +
    '<option value="list"' +
    (cfg.priceBasis === 'list' ? ' selected' : '') +
    '>List</option>' +
    '</select></label>';
  html +=
    '<label style="display:flex;align-items:center;justify-content:space-between;gap:6px;color:var(--text2);margin-bottom:6px">' +
    'Net ×:' +
    '<input type="number" id="pricing-net-mult-' +
    projId +
    '" min="0.01" max="1.0" step="0.01" value="' +
    cfg.netMultiplier +
    '"' +
    ' style="width:52px;font-size:11px;padding:2px 6px;background:var(--s3);color:var(--text);border:1px solid var(--border);border-radius:4px"' +
    ' onchange="updatePricingConfig(' +
    projId +
    ",'netMultiplier',parseFloat(this.value))\">" +
    '</label>';
  html +=
    /* Unified labor rate (2026-07-28): single Hourly Rate for ALL labor — programming/sequence
       (Phase 2) AND physical install hours on every Phase-1 hardware row (per-device-type,
       editable in the Hours column), folded into Phase 1 "Hardware & Installation". Was two
       separate rates (Hourly Rate + Install Rate) 2026-07-19→2026-07-28; Matt: "we need to be
       using the $173/hr for all labor costs not just EM." */
    '<label style="display:flex;align-items:center;justify-content:space-between;gap:6px;color:var(--text2);margin-bottom:6px" ' +
    'title="Labor $ per Hour — applies to programming/sequence Hours (Phase 2) AND physical install Hours (Phase 1)">' +
    'Hourly Rate:' +
    '<input type="number" id="pricing-rate-' +
    projId +
    '" min="1" max="999" step="1" value="' +
    cfg.hourlyRate +
    '"' +
    ' style="width:52px;font-size:11px;padding:2px 6px;background:var(--s3);color:var(--text);border:1px solid var(--border);border-radius:4px"' +
    ' onchange="updatePricingConfig(' +
    projId +
    ",'hourlyRate',parseFloat(this.value))\">" +
    '</label>';
  // Section 1b (174ad49a): Budget input — dual mode (Mode A "Project Financing" spreads a
  // one-time total over a term; Mode B "Recurring Services Budget" is a periodic ceiling the
  // measure list must fit inside), lump/annual/quarterly/monthly denominations, per Matt's
  // 2026-07-03 spec. cost-estimate-toolbar-2026-07-10: Budget also now has its own always-
  // visible toolbar chip (_pricingOpenBudgetPopover) because this popover location alone wasn't
  // discoverable — this copy stays here too so Budget is still reachable from Table Settings
  // for anyone already in that flow. Markup factored into _pricingBuildBudgetSectionHTML so
  // both copies share one source of truth (same ids/onchange/storage key).
  html += '<div style="border-top:1px solid var(--border);margin:8px 0 6px;padding-top:8px">';
  html += _pricingBuildBudgetSectionHTML(projId, tier);
  html += '</div>';

  // Section 2: column-visibility checklist
  html += '<div style="border-top:1px solid var(--border);margin:8px 0 6px;padding-top:8px">';
  html += _pricingBuildColVisibilityHTML(projId);
  html += '</div>';

  pop.innerHTML = html;

  // Position relative to the Table Settings button (same pattern as the old col popover)
  var rect = btn.getBoundingClientRect();
  var container = document.getElementById('ptab-cost-estimate-body-' + projId);
  if (container) {
    var cRect = container.getBoundingClientRect();
    pop.style.top = rect.bottom - cRect.top + 4 + 'px';
    pop.style.left = rect.left - cRect.left + 'px';
    pop.style.position = 'absolute';
    container.style.position = 'relative';
    container.appendChild(pop);
  }

  // Close on outside click. Tracked in _pricingSettingsPopoverOutsideHandler (by projId)
  // so _pricingCloseSettingsPopover can explicitly remove this exact listener — prevents a
  // stale listener from a previous open() (destroyed by a config-change re-render) from
  // closing the NEXT popover instance the moment it opens (see comment above the tracker var).
  setTimeout(function () {
    function handler(e) {
      if (!pop.contains(e.target) && e.target !== btn) {
        _pricingCloseSettingsPopover(projId);
      }
    }
    _pricingSettingsPopoverOutsideHandler[projId] = handler;
    document.addEventListener('click', handler);
  }, 10);
}

/* ── Compute sticky left offsets for frozen columns ─────────────────────── */
function _pricingUpdateStickyOffsets(projId) {
  var tableEl = document.querySelector('#ptab-cost-estimate-body-' + projId + ' table.ch-tbl');
  if (!tableEl) return;
  var widths = _pricingGetColWidths(projId);
  var hidden = _pricingGetHiddenCols(projId);
  if (_pricingWorkbookSettings(projId) && hidden.indexOf(11) === -1) hidden = hidden.concat([11]);
  // col 0 = Incl (frozen), col 1 = Building (frozen)
  // col 0 starts at left:0
  var col0w = widths[0] || PRICING_TBL_COLS[0].minWidth;
  // col 1 starts at left:col0w
  // Update all th/td for col 0 and col 1
  var allRows = tableEl.querySelectorAll('tr');
  allRows.forEach(function (tr) {
    var cells = tr.querySelectorAll('th, td');
    if (cells.length < 2) return;
    // col 0
    var c0 = cells[0];
    if (c0) {
      c0.style.left = '0px';
      c0.style.zIndex = c0.tagName === 'TH' ? '12' : '10';
    }
    // col 1
    var c1 = cells[1];
    if (c1) {
      c1.style.left = col0w + 'px';
      c1.style.zIndex = c1.tagName === 'TH' ? '12' : '10';
    }
  });
}

/* ── Attach column resize handlers (post-render) ────────────────────────── */
// B2 FIX: use data-col-idx attribute (set by buildTH) so the correct PRICING_TBL_COLS
// index is used even when some columns are hidden (DOM forEach index ≠ col index).
function _pricingAttachResizeHandlers(projId) {
  var tableEl = document.querySelector('#ptab-cost-estimate-body-' + projId + ' table.ch-tbl');
  if (!tableEl) return;
  var ths = tableEl.querySelectorAll('thead th');
  if (!ths.length) return;

  ths.forEach(function (th) {
    // Read actual column index from data attribute stamped by buildTH
    var colIdx = parseInt(th.getAttribute('data-col-idx'), 10);
    if (isNaN(colIdx)) return;
    var handle = th.querySelector('.ch-col-resize-handle');
    if (!handle) return;

    // DOM cell index for body cells: count visible ths before this one
    var domIdx = Array.prototype.indexOf.call(ths, th);

    var startX, startW;
    handle.addEventListener('mousedown', function (e) {
      e.preventDefault();
      e.stopPropagation();
      handle.classList.add('dragging');
      startX = e.clientX;
      startW = th.offsetWidth;

      function onMove(ev) {
        var dx = ev.clientX - startX;
        var newW = Math.max(PRICING_TBL_COLS[colIdx] ? PRICING_TBL_COLS[colIdx].minWidth : 40, startW + dx);
        th.style.width = newW + 'px';
        th.style.minWidth = newW + 'px';
        // Apply same width to all body cells in this column (use DOM cell index)
        var rows = tableEl.querySelectorAll('tbody tr, tfoot tr');
        rows.forEach(function (tr) {
          var td = tr.cells[domIdx];
          if (td) {
            td.style.width = newW + 'px';
            td.style.minWidth = newW + 'px';
          }
        });
        // Recompute sticky offsets if this is a frozen col (cols 0 or 1)
        if (colIdx <= 1) _pricingUpdateStickyOffsets(projId);
      }

      function onUp() {
        handle.classList.remove('dragging');
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        // Persist by col index (not DOM index) so widths survive hide/show
        var widths = _pricingGetColWidths(projId);
        widths[colIdx] = th.offsetWidth;
        _pricingSetColWidths(projId, widths);
      }

      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  });
}

/* ── Attach sort click handlers (post-render) ───────────────────────────── */
// B2 FIX: use data-col-idx attribute so sort targets correct column when cols are hidden.
function _pricingAttachSortHandlers(projId) {
  var tableEl = document.querySelector('#ptab-cost-estimate-body-' + projId + ' table.ch-tbl');
  if (!tableEl) return;
  var ths = tableEl.querySelectorAll('thead th');

  ths.forEach(function (th) {
    // Read actual column index from data attribute stamped by buildTH
    var colIdx = parseInt(th.getAttribute('data-col-idx'), 10);
    if (isNaN(colIdx)) return;
    var col = PRICING_TBL_COLS[colIdx];
    if (!col || col.noSort) return;
    var label = th.querySelector('.ch-sort-label');
    if (!label) return;

    label.style.cursor = 'pointer';
    label.addEventListener('click', function (e) {
      e.stopPropagation();
      var state = _pricingSortState[projId] || { col: null, dir: null };
      var newDir;
      if (state.col === colIdx) {
        // Cycle: asc → desc → null (reset)
        if (state.dir === 'asc') newDir = 'desc';
        else if (state.dir === 'desc') newDir = null;
        else newDir = 'asc';
      } else {
        newDir = 'asc';
      }
      _pricingSortState[projId] = { col: newDir ? colIdx : null, dir: newDir };
      // Re-render — initCostEstimateTab picks up _pricingSortState
      initCostEstimateTab(projId);
    });
  });
}

/* ── Apply saved column widths (post-render) ────────────────────────────── */
// FIX 1: use data-col-idx attribute (stamped by buildTH) so the correct
// PRICING_TBL_COLS column gets the saved width even when some columns are
// hidden.  The old code used the saved key as a DOM array index into the
// visible TH NodeList, which pointed to the wrong TH whenever any column
// to the left of the resized column was hidden.
function _pricingApplyColWidths(projId) {
  var tableEl = document.querySelector('#ptab-cost-estimate-body-' + projId + ' table.ch-tbl');
  if (!tableEl) return;
  var widths = _pricingGetColWidths(projId);
  if (!Object.keys(widths).length) return;

  var ths = tableEl.querySelectorAll('thead th');
  ths.forEach(function (th) {
    var colIdx = th.getAttribute('data-col-idx');
    var w = widths[colIdx];
    if (!w) return;
    var domIdx = Array.prototype.indexOf.call(ths, th);
    th.style.width = w + 'px';
    th.style.minWidth = w + 'px';
    var bodyRows = tableEl.querySelectorAll('tbody tr, tfoot tr');
    bodyRows.forEach(function (tr) {
      var td = tr.cells[domIdx];
      if (td) {
        td.style.width = w + 'px';
        td.style.minWidth = w + 'px';
      }
    });
  });
}

/* ── d5286981: shared Cost Estimate toolbar builder ────────────────────────
   Used by every Cost Estimate view — Recommended/Compliance/Full Scope/Compare
   (initCostEstimateTab) AND Summary (_pricingRenderSummaryTab) — so a control that appears
   on more than one view renders at the exact same screen position on all of them
   (ui-standards.md "Stable control placement rule", 2026-07-08, binding). Origin bug: Summary
   built its own, much shorter toolbarHTML (just a title span before the Tier toggle), so the
   Tier toggle's left edge differed from the other 4 views, which all share the same fixed-width
   Import CSV/Table Settings/Legend content before Tier.

   Controls that don't apply on the current tier (Import CSV/Table Settings/Legend/Building
   filter on Summary; Sort on every tier except Recommended) are hidden IN PLACE via
   visibility:hidden + pointer-events:none + aria-hidden — never display:none — so the reserved
   layout box stays in the DOM flow and no sibling control can slide into the gap. The Tier
   toggle itself is NEVER hidden/wrapped — it is the one control this whole rule protects.

   opts.allBuildings (optional — Summary's call passes none, since the Building-filter slot is
   always hidden there): the list of distinct building names for the CURRENT tier's row set.
   Deliberately NOT re-derived inside this function: it depends on tier-specific row-building
   state (buildRecommendedRows/buildComplianceRows/buildFullScopeRows) that only
   initCostEstimateTab already computes — recomputing it here would mean a second row-build call
   per render, duplicating row-building logic this item's plan puts off-limits ("What NOT to
   touch"). Safe to omit/leave empty for Summary: the Building <select> now has a fixed width
   (d5286981 Change 2) so an empty option list doesn't change the reserved slot's width.

   hasCatalog/importStatus (catalog-import status) and filterBldg (the current Building-filter
   selection) ARE re-derived inside this function on every call, deliberately — both are simple,
   side-effect-free reads (sget('en_pricing_catalog'/'en_pricing_meta'), _pricingBldgFilter[projId])
   that are the SAME regardless of which tier is rendering, not row-building-derived. Passing them
   in via opts (an earlier draft of this function did) meant Summary's caller — which has no
   catalog/meta values of its own to pass — defaulted them to hasCatalog=false/importStatus='',
   giving Summary's reserved-but-hidden Import CSV slot a DIFFERENT (shorter) width than the
   other 4 views' real value ("N SKUs imported <date>" vs empty string). Because the toolbar row
   is flex-wrap:wrap, that width difference changed where the row wrapped onto a second line
   between Summary and the other 4 tiers — reproducing a subtler version of the exact bug this
   item exists to fix. Self-deriving these three values, identically on every tier including
   Summary, closes that gap.

   2026-07-22 update: the "Summary" sub-tab described above was REMOVED entirely (Matt: "The
   Cost Estimate per building I do not like and it honestly gives no information. Just remove
   completely.") — see the removed _pricingRenderSummaryTab. `opts.middleHTML` (below) replaces
   Summary's old caption slot as a generic reserved-elastic-space passthrough any caller may use
   (e.g. the Compliance/Full-Scope condensed-view toggle — see _pricingRenderCondensedTab).
   ─────────────────────────────────────────────────────────────────────────── */
/* Per-project on-screen preference: show the condensed view's Hardware & Installation section.
   Default OFF. Display only — never touches totals or proposal output. */
function _pricingGetShowHardware(projId) {
  try {
    return sget('en_pricing_show_hw_' + projId, false) === true;
  } catch (e) {
    return false;
  }
}
function _pricingToggleShowHardware(projId) {
  try {
    var p = sset('en_pricing_show_hw_' + projId, !_pricingGetShowHardware(projId));
    if (p && p.catch) p.catch(function () {});
  } catch (e) {
    /* storage unavailable — preference not saved */
  }
  if (typeof initCostEstimateTab === 'function') initCostEstimateTab(projId);
}

function _pricingBuildToolbarHTML(projId, tier, opts) {
  opts = opts || {};
  var isRecommended = tier === 'recommended';
  var catalog = sget('en_pricing_catalog', null);
  var hasCatalog = !!(catalog && Object.keys(catalog).length > 0);
  var allBuildings = opts.allBuildings || [];
  var filterBldg = _pricingBldgFilter[projId] || '';

  var rowFilterActive = true; // Import CSV, Table Settings, Legend, Building filter — always on now that Summary (the one tier that hid these) is removed
  var sortActive = isRecommended; // Sort: Recommended-only, unchanged from the existing rule

  // visibility:hidden (not display:none) reserves the exact layout box so sibling controls never
  // slide into the gap when this slot doesn't apply to the current tier. pointer-events:none +
  // aria-hidden stop stray interaction/AT announcement of a control that can't act on this view.
  function slot(html, active) {
    return (
      '<span style="display:inline-flex;align-items:center;' +
      (active ? '' : 'visibility:hidden;pointer-events:none;') +
      '"' +
      (active ? '' : ' aria-hidden="true"') +
      '>' +
      html +
      '</span>'
    );
  }

  var importCsvHTML =
    '<label class="btn btn-ghost btn-sm" style="cursor:pointer;position:relative">' +
    '<input type="file" accept=".csv" id="pricing-csv-input-' +
    projId +
    '" style="position:absolute;opacity:0;width:0;height:0" onchange="handlePricingCSVImport(event,' +
    projId +
    ')">' +
    (hasCatalog ? '' : '<span style="color:var(--warn)">⚠ </span>') +
    'Import Pricing CSV' +
    '</label>';

  var tableSettingsBtnHTML =
    '<button class="btn btn-ghost btn-sm" onclick="_pricingOpenSettingsPopover(\'' +
    projId +
    '\',this)" title="Pricing configuration + column visibility" style="cursor:pointer">⚙ Table Settings</button>';

  var legendBtnHTML =
    '<button class="btn btn-ghost btn-sm" onclick="_pricingOpenLegendPopover(\'' +
    projId +
    '\',this)" title="What the icons and colors in this table mean" style="cursor:pointer">ⓘ Legend</button>';

  // Budget toolbar chip (174ad49a discoverability fix, cost-estimate-toolbar-2026-07-10) — Budget
  // used to live ONLY inside Table Settings (Section 1b, still there for the full Mode/Amount/
  // Denomination/Term fields) with nothing in the toolbar hinting it existed. This button opens a
  // dedicated small popover (_pricingOpenBudgetPopover) built from _pricingBuildBudgetSectionHTML —
  // the exact same markup/onchange wiring as the Table Settings copy, same storage key, same
  // Fit-to-Budget action, just surfaced. Label shows the current amount so the toolbar itself
  // answers "is a budget set" without opening anything.
  var _budgetForBtn = _pricingGetBudget(projId);
  var _budgetBtnLabel =
    _budgetForBtn.amount != null && !isNaN(_budgetForBtn.amount) && Number(_budgetForBtn.amount) > 0
      ? _pricingFmt(Number(_budgetForBtn.amount)) +
        ({ monthly: '/mo', quarterly: '/qtr', annual: '/yr', lump: '' }[_budgetForBtn.denomination] || '')
      : 'Not set';
  // Hardware & Install toggle (2026-10-01) — shows the condensed view's Hardware & Installation
  // section; default OFF, remembered per project. Only active on the condensed view (opts.hwToggle).
  var _hwOn = _pricingGetShowHardware(projId);
  var hwBtnHTML =
    '<button class="btn btn-ghost btn-sm" onclick="_pricingToggleShowHardware(\'' +
    projId +
    '\')" aria-pressed="' +
    (_hwOn ? 'true' : 'false') +
    '" title="Show or hide the Hardware &amp; Installation section (display only — totals and the proposal do not change)" style="cursor:pointer' +
    (_hwOn ? ';border-color:var(--accent);color:var(--accent)' : '') +
    '">Hardware &amp; Install</button>';

  var budgetBtnHTML =
    '<button class="btn btn-ghost btn-sm" onclick="_pricingOpenBudgetPopover(\'' +
    projId +
    '\',this)" title="Client budget — drives Recommended-tier measure selection and Fit to Budget" style="cursor:pointer">' +
    (_budgetForBtn.amount == null ? '<span style="color:var(--warn)">⚠ </span>' : '') +
    'Budget: ' +
    _budgetBtnLabel +
    '</button>';

  // Rate toolbar chip (1476aedd discoverability fix) — mirrors the Budget chip immediately above
  // markup-for-markup (same "btn btn-ghost btn-sm" class, same cursor:pointer, same "Label: value"
  // text pattern): the hourly labor rate used to live ONLY inside Table Settings with nothing in
  // the toolbar hinting it existed. This button opens a dedicated small popover
  // (_pricingOpenRatePopover) built from _pricingBuildRateSectionHTML — the exact same
  // markup/onchange wiring as the Table Settings "Hourly Rate:" row, same en_pricing_config
  // storage key. Label shows the current $/hr so the toolbar itself answers "what rate is this
  // estimate using" without opening anything.
  // Workbook mode prices labor by role, so the single hourly Rate does not apply: the button is
  // hidden (slot keeps its box so the Tier toggle does not move).
  var _rateApplies = !_pricingWorkbookSettings(projId);
  var cfgForRateBtn = _pricingGetConfig();
  var rateBtnHTML =
    '<button class="btn btn-ghost btn-sm" onclick="_pricingOpenRatePopover(\'' +
    projId +
    '\',this)" title="Labor rate — the $ per Hour applied to every programming-labor row\'s Hours to compute its Line Total" style="cursor:pointer">' +
    'Rate: ' +
    _pricingFmt(cfgForRateBtn.hourlyRate || COST_LABOR_RATE_DEFAULT) +
    '/hr' +
    '</button>';

  // Building filter dropdown — width:150px added (d5286981 Change 2) so a reserved-but-hidden
  // instance (Summary) always matches a visible instance's width regardless of how long building
  // names in this project happen to be (previously auto-sized to the widest <option> text).
  var bldgFilterHTML =
    '<label style="font-size:11px;color:var(--text2);display:flex;align-items:center;gap:4px">' +
    'Building:' +
    '<select onchange="_pricingBldgFilterChange(\'' +
    projId +
    '\',this.value)"' +
    ' style="font-size:11px;padding:2px 6px;width:150px;background:var(--s3);color:var(--text);border:1px solid var(--border);border-radius:4px">' +
    '<option value=""' +
    (!filterBldg ? ' selected' : '') +
    '>All Buildings</option>' +
    allBuildings
      .map(function (b) {
        return (
          '<option value="' +
          _escHtml(b) +
          '"' +
          (filterBldg === b ? ' selected' : '') +
          '>' +
          _escHtml(b) +
          '</option>'
        );
      })
      .join('') +
    '</select></label>';

  // 979fd1af: row sort control — Recommended tier only (the only tier with savings-weight fields
  // to score by; Compliance/Full-Scope never stamp _savingsWeight/_effectiveCostTier so there is
  // nothing meaningful to sort them by). d5286981: the STRING is now always built (un-gated) so
  // the reserved slot always has real content/width to reserve on every tier — the
  // Recommended-only GATING moved to the sortActive/slot() wrapper below (see plan.md step 2).
  var _curSortMode = _pricingGetRowSortMode(projId);
  var rowSortHTML =
    '<span style="color:var(--text)">|</span>' +
    '<label style="font-size:11px;color:var(--text2);display:flex;align-items:center;gap:4px" ' +
    'title="Choose how buildings and equipment are ordered in this table">' +
    'Sort:' +
    '<select onchange="_pricingRowSortModeChange(\'' +
    projId +
    '\',this.value)"' +
    ' style="font-size:11px;padding:2px 6px;width:170px;overflow:hidden;text-overflow:ellipsis;background:var(--s3);color:var(--text);border:1px solid var(--border);border-radius:4px">' +
    '<option value="default" title="Rows appear in the order they were generated — not sorted by ' +
    'size, cost, or savings"' +
    (_curSortMode === 'default' ? ' selected' : '') +
    '>Default order (unsorted)</option>' +
    '<option value="building"' +
    (_curSortMode === 'building' ? ' selected' : '') +
    '>Best building return first</option>' +
    '<option value="equipment"' +
    (_curSortMode === 'equipment' ? ' selected' : '') +
    '>Best equipment return first</option>' +
    '</select></label>';

  // 2026-07-22: generic reserved-elastic-space slot (formerly Summary's caption only — Summary
  // is removed). Content sits INSIDE the existing flex:1 spacer (not a separate element) — empty
  // string unless the caller passes opts.middleHTML, preserving today's visual output exactly on
  // every tier that doesn't use it. Because the spacer is the ELASTIC region between the
  // fixed-width "before Tier" group and the fixed-width "after spacer" group, putting content
  // here cannot move either neighbor; it only consumes some of the spacer's free space.
  var middleHTML = opts.middleHTML || '';

  return [
    '<div class="ch-panel-header" style="padding:10px 14px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:var(--s1);border-bottom:1px solid var(--border2)">',
    slot(importCsvHTML, rowFilterActive),
    slot(tableSettingsBtnHTML, rowFilterActive),
    slot(legendBtnHTML, rowFilterActive),
    slot(hwBtnHTML, !!opts.hwToggle),
    slot(budgetBtnHTML, rowFilterActive),
    slot(rateBtnHTML, rowFilterActive && _rateApplies),
    // Tier toggle — 35742dd5 (Phase 2) established that the flex:1 spacer must sit AFTER Tier,
    // not before it, so Tier's left edge is just the natural width of the fixed left-side
    // content (now IDENTICAL on all 5 views) — never wrapped in slot(): this is the one control
    // the whole binding rule (ui-standards.md "Stable control placement rule") protects.
    '<div style="flex:0 0 auto;display:flex;align-items:center">',
    _pricingTierToggleHTML(projId, tier),
    '</div>',
    // cost-estimate-toolbar-2026-07-10: Building/Sort moved out of the far-right flex:1-pushed
    // group (Matt reported them stranded at the right edge of the toolbar) and into this left-
    // side control group, immediately after Tier and BEFORE the "|" + flex:1 spacer below —
    // keeps Tier's own preceding-content dependency (Import CSV/Table Settings/Legend/Budget,
    // identical on every tier) unchanged, per ui-standards.md's Stable control placement rule.
    slot(bldgFilterHTML, rowFilterActive),
    slot(rowSortHTML, sortActive),
    '<span style="color:var(--text)">|</span>',
    '<span style="flex:1">' + middleHTML + '</span>',
    '</div>',
  ].join('');
}

/* ── Condensed view toggle persistence (Task 1c, 2026-07-22) ─────────────────────────────────
   `estimate.condensedTier` is a per-project { compliance: bool, 'full-scope': bool } map; a
   missing/undefined entry means "condensed" (the new default) — only an explicit `false` means
   the user asked to see the full per-building itemization. Mirrors the read-with-`|| {}`-guard
   convention every other post-hoc estimate field in this file uses (installHoursOverrides,
   qtyOverrides, ...) so existing saved estimates from before this change need no migration.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingSetCondensedView(projId, tier, condensed) {
  var est = _pricingGetEstimate(projId);
  est.condensedTier = est.condensedTier || {};
  est.condensedTier[tier] = !!condensed;
  _pricingSetEstimate(projId, est);
  initCostEstimateTab(projId);
}

// Full Itemization view = Compliance/Full-Scope tier with the condensed view switched off.
function _pricingFullItemizationTier(tier) {
  return tier === 'compliance' || tier === 'full-scope';
}

function _pricingSetIncludeHardware(projId, on) {
  var est = _pricingGetEstimate(projId);
  est.includeHardware = !!on;
  _pricingSetEstimate(projId, est);
  initCostEstimateTab(projId);
}

function _pricingIncludeHardwareHTML(projId, estimate) {
  return (
    '<label class="btn btn-ghost btn-sm" style="cursor:pointer;display:inline-flex;align-items:center;gap:4px;margin-left:6px" ' +
    'title="Show or hide hardware lines in this view. Hiding them also removes them from this view totals.">' +
    '<input type="checkbox" id="pricing-include-hw-' +
    projId +
    '"' +
    (estimate.includeHardware === false ? '' : ' checked') +
    ' onchange="_pricingSetIncludeHardware(\'' +
    projId +
    '\',this.checked)" style="cursor:pointer"> Include hardware</label>'
  );
}

function _pricingCondensedToggleHTML(projId, tier, isCondensed) {
  return isCondensed
    ? '<button class="btn btn-ghost btn-sm" onclick="_pricingSetCondensedView(\'' +
        projId +
        "','" +
        tier +
        '\',false)" title="Show every row, one per building, with full edit controls" ' +
        'style="cursor:pointer">Show Full Itemization (by building)</button>'
    : '<button class="btn btn-ghost btn-sm" onclick="_pricingSetCondensedView(\'' +
        projId +
        "','" +
        tier +
        '\',true)" title="Collapse back to one row per item, summed across all buildings" ' +
        'style="cursor:pointer">Show Condensed Summary</button>';
}

/* ── Condensed-view row aggregation (Task 1c, 2026-07-22) ─────────────────────────────────────
   Groups a tier's rows by distinct item name PER PHASE (1=Hardware & Installation, 2=Programming
   & Commissioning), summing qty/lineTotal across every building carrying that same item — the
   exact same aggregate-by-item-name shape report-engine.js's _rptA36TierDetailAggByPhase already
   uses for the Proposal's collapsible detail panel, so a reader sees the identical grouping in
   both places. unitPrice is DERIVED (lineTotal/qty), never a separately-tracked field, so
   qty × unitPrice always foots exactly to lineTotal — this is a read-only summary, no new
   pricing math, no changes to the underlying row objects.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingComputeCondensedRows(rows, estimate) {
  var toggles = (estimate && estimate.rowToggles) || {};
  function agg(phaseNum) {
    var byItem = {};
    var order = [];
    rows.forEach(function (r) {
      if (r.phase !== phaseNum) return;
      var toggleKey = r._baseId || r.id;
      if (toggles[toggleKey] === false) return;
      var name = r.item || '(unnamed)';
      if (!byItem[name]) {
        byItem[name] = { item: name, qty: 0, lineTotal: 0, buildings: {}, hasAnyPrice: false, fixedPrice: !!r.fixedPrice };
        order.push(name);
      }
      byItem[name].qty += r.qty || 0;
      if (r.lineTotal != null) {
        byItem[name].lineTotal += r.lineTotal;
        byItem[name].hasAnyPrice = true;
      }
      if (r.building) byItem[name].buildings[r.building] = true;
    });
    return order.map(function (k) {
      var it = byItem[k];
      return {
        item: it.item,
        qty: it.qty,
        buildingCount: Object.keys(it.buildings).length,
        lineTotal: it.hasAnyPrice ? it.lineTotal : null,
        unitPrice: it.hasAnyPrice && it.qty > 0 ? it.lineTotal / it.qty : null,
        fixedPrice: it.fixedPrice,
      };
    });
  }
  return { hw: agg(1), lb: agg(2) };
}

/* ── Condensed tab render (Task 1c, 2026-07-22) ────────────────────────────────────────────────
   Read-only grouped-summary render for Compliance/Full-Scope (see the initCostEstimateTab
   short-circuit above). Self-contained (mirrors the removed _pricingRenderSummaryTab's own
   self-containment) — recomputes rows/building filter independently rather than threading state
   through the big shared render path, since this view has none of that path's per-row edit
   affordances (no toggle checkboxes, manual-price inputs, hours overrides, column resize/hide,
   sort). Building filter + toolbar controls still apply (same _pricingBldgFilter module state,
   same _pricingBuildToolbarHTML), so switching Condensed <-> Full Itemization mid-filter is
   seamless. 2026-07-28: footer "Grand Total" removed — this is a monthly ongoing
   service-allowance, not a capital project with a one-time total; each section (Hardware &
   Installation / Programming) still shows its own Subtotal row in the table itself.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingRenderCondensedTab(projId, el, estimate, tier) {
  var _tierSplit = _pricingTierRowsSplit(projId, tier === 'full-scope' ? 'full-scope' : 'compliance');
  var baseRows = _tierSplit.base;
  baseRows = _pricingApplyLaborOverrides(projId, baseRows);
  baseRows = _pricingApplyQtyOverrides(projId, baseRows);

  var allBuildings = [];
  var bSetAll = {};
  baseRows.forEach(function (r) {
    if (r.building && !bSetAll[r.building]) {
      bSetAll[r.building] = true;
      allBuildings.push(r.building);
    }
  });

  var filterBldg = _pricingBldgFilter[projId] || '';
  var filteredRows = filterBldg
    ? baseRows.filter(function (r) {
        return r.building === filterBldg;
      })
    : baseRows;

  _pricingRowCache[projId] = filteredRows;
  _pricingRowCache[projId + '_all'] = baseRows;
  var agg = _pricingComputeCondensedRows(filteredRows, estimate);
  // Workbook mode: line totals are shares of the workbook Hardware / Programming totals (so the
  // subtotals match the footer figures) and the hourly Unit Price column is not shown.
  var condWb = _pricingComputeFilteredTotals(baseRows, filteredRows, estimate, projId, tier === 'full-scope' ? 'full-scope' : 'compliance');
  var condWbOn = condWb.method === 'workbook';
  if (condWbOn) {
    agg = { hw: _auditEstShareLines(agg.hw, condWb.phase1), lb: _auditEstShareLines(agg.lb, condWb.phase2) };
  }
  var itemCount = agg.hw.length + agg.lb.length;

  var toolbarHTML = _pricingBuildToolbarHTML(projId, tier, {
    allBuildings: allBuildings,
    hwToggle: true,
    middleHTML:
      '<span style="font-size:11px;color:var(--text2)">Condensed — ' +
      itemCount +
      ' item' +
      (itemCount !== 1 ? 's' : '') +
      ' grouped across ' +
      allBuildings.length +
      ' building' +
      (allBuildings.length !== 1 ? 's' : '') +
      '</span> ' +
      _pricingCondensedToggleHTML(projId, tier, true),
  });

  var thBase =
    'background:var(--s1);color:var(--text2);font-size:10px;font-weight:700;text-transform:uppercase;' +
    'letter-spacing:0.5px;padding:8px 10px;white-space:nowrap;border-bottom:1px solid var(--border2)';
  var tdBase =
    'padding:6px 10px;border-right:1px solid var(--border);border-bottom:1px solid var(--border);' +
    'font-variant-numeric:tabular-nums';

  function section(title, items) {
    if (!items.length) return '';
    var head =
      '<tr>' +
      '<th style="' +
      thBase +
      ';text-align:left">Item</th>' +
      '<th style="' +
      thBase +
      ';text-align:right">Quantity</th>' +
      (condWbOn ? '' : '<th style="' + thBase + ';text-align:right">Unit Price</th>') +
      '<th style="' +
      thBase +
      ';text-align:center" title="Number of buildings this item is needed at">Buildings</th>' +
      '<th style="' +
      thBase +
      ';text-align:right">Line Total</th>' +
      '</tr>';
    var body = items
      .map(function (it) {
        return (
          '<tr>' +
          '<td style="' +
          tdBase +
          ';white-space:normal;word-break:break-word;color:var(--text)">' +
          _escHtml(it.item) +
          '</td>' +
          '<td style="' +
          tdBase +
          ';text-align:right">' +
          it.qty +
          '</td>' +
          (condWbOn
            ? ''
            : '<td style="' +
              tdBase +
              ';text-align:right">' +
              (it.unitPrice ? _pricingFmt(it.unitPrice) : '—') +
              '</td>') +
          '<td style="' +
          tdBase +
          ';text-align:center">' +
          it.buildingCount +
          '</td>' +
          '<td style="' +
          tdBase +
          ';text-align:right;font-weight:700">' +
          (it.lineTotal ? _pricingFmt(it.lineTotal) : '—') +
          '</td>' +
          '</tr>'
        );
      })
      .join('');
    var sum = items.reduce(function (s, it) {
      return s + (it.lineTotal || 0);
    }, 0);
    var foot =
      '<tr><td colspan="' +
      (condWbOn ? 3 : 4) +
      '" style="padding:6px 10px;font-weight:700;background:var(--s1);border-top:2px solid var(--border2)">Subtotal</td>' +
      '<td style="padding:6px 10px;text-align:right;font-weight:700;background:var(--s1);border-top:2px solid var(--border2);font-variant-numeric:tabular-nums">' +
      _pricingFmt(sum) +
      '</td></tr>';
    return (
      '<div style="margin:0 14px 14px">' +
      '<div style="font-weight:700;color:var(--text2);margin-bottom:6px;font-size:11px;text-transform:uppercase;letter-spacing:0.5px">' +
      _escHtml(title) +
      '</div>' +
      '<div class="ch-tbl-outer" style="margin:0"><div class="ch-tbl-scroll" style="overflow:auto">' +
      '<table class="ch-tbl" style="border-collapse:separate;border-spacing:0;width:100%">' +
      '<thead>' +
      head +
      '</thead><tbody>' +
      body +
      '</tbody><tfoot>' +
      foot +
      '</tfoot>' +
      '</table></div></div></div>'
    );
  }

  var emptyState = itemCount
    ? ''
    : '<div style="padding:40px;text-align:center;color:var(--text3);font-size:13px">No items in this scope.</div>';

  el.innerHTML = [
    '<div class="ch-panel" style="display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden;height:100%">',
    toolbarHTML,
    '<div class="ch-panel-body" style="flex:1;min-height:220px;overflow:auto;padding-top:10px">',
    _pricingGetShowHardware(projId)
      ? section('Hardware & Installation', agg.hw)
      : condWb.phase1 > 0
        ? '<div style="margin:0 14px 10px;font-size:11px;color:var(--text2)">Hardware and installation (' + _pricingFmt(condWb.phase1) + ') is hidden. Use the Hardware &amp; Install button to show it.</div>'
        : '',
    section('Programming', agg.lb),
    _pricingOptionalZoneCo2HTML(projId, _tierSplit.optional, _tierSplit.remainder, tier === 'full-scope' ? 'full-scope' : 'compliance'),
    _pricingOptionalSensorReplacementHTML(projId),
    emptyState,
    '</div>',
    '<div class="ch-panel-footer" style="display:flex;flex-wrap:wrap;gap:10px 20px;align-items:center;padding:10px 14px;background:var(--s1);border-top:2px solid var(--border2);flex-shrink:0">',
    _pricingTierLabelHTML(tier),
    condWb.grand !== null && condWb.grand !== undefined
      ? '<span style="font-size:12px;font-weight:700;color:var(--text2)">Hardware and installation:</span><span style="font-size:13px;font-weight:700;color:var(--text);font-variant-numeric:tabular-nums">' +
        _pricingFmt(condWb.phase1) +
        '</span><span style="font-size:12px;font-weight:700;color:var(--text2)">Programming:</span><span style="font-size:13px;font-weight:700;color:var(--text);font-variant-numeric:tabular-nums">' +
        _pricingFmt(condWb.phase2) +
        '</span>'
      : '',
    '</div>',
    '</div>',
  ].join('');
}

/* ── Calendar-phase date definitions (2026-07-26 fix/phase-cost-budget-model; REBUILT 2026-07-28
   fix/pricing-phases-and-sensor-hours, backlog 8d7911c1) ──────────────────────────────────────
   The Recommended tier's rollout calendar is INDEFINITE — Phase 1 is the literal, fixed program
   start date (Aug 1 – Dec 31 2026, Matt's actual near-term commitment); every phase after that is
   ONE CALENDAR YEAR, generated on demand by _pricingPhaseDateRangeAt(i) rather than pre-declared
   in a fixed-length array, because the service is an ongoing monthly allowance with no fixed
   phase count or end date (Matt: "there is no total ever" — a fixed 3-element array baked in a
   promised stop date the system cannot actually compute). The months-in-phase count and the "Aug
   2026 – Dec 2026" display label are still DERIVED from each phase's two endpoints, never a
   separately hand-typed number, so editing the start rule here changes the downstream cost math
   and the label text together (task requirement carried over from the original 2026-07-26 fix:
   "Derive the month counts from the phase date ranges, don't hardcode 5/12/12").
   Callers that need a BOUNDED view (the Service Proposal, a client-facing sales document that
   must not run to infinity on the page — shows only Phase 1-3, through 2028) pass an explicit
   count; callers that need the full indefinite schedule (the internal Cost Estimate tab) generate
   phases one at a time inside _pricingComputeRecommendedTimeline's packing loop until no
   recommended work remains pending, with no upper bound baked in here.
   ─────────────────────────────────────────────────────────────────────────── */
var _PRICING_MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function _pricingMonthsBetween(startYear, startMonth, endYear, endMonth) {
  // Inclusive whole-month count, e.g. Aug 2026 -> Dec 2026 = 5 (Aug, Sep, Oct, Nov, Dec).
  return (endYear - startYear) * 12 + (endMonth - startMonth) + 1;
}
// _pricingPhaseDateRangeAt(i) — the ONLY place the program's literal start date is hand-typed.
// i is 0-based: i===0 is the fixed Aug-Dec 2026 start; every i>=1 is the full calendar year
// (2026+i), so i===1 -> CY2027, i===2 -> CY2028, i===3 -> CY2029, indefinitely.
function _pricingPhaseDateRangeAt(i) {
  if (i === 0) return { label: 'Phase 1', start: [2026, 8], end: [2026, 12] };
  var year = 2026 + i;
  return { label: 'Phase ' + (i + 1), start: [year, 1], end: [year, 12] };
}
// _pricingPhaseDateDefs(count) — generates the first `count` phase defs (default 3, preserving
// every pre-existing caller's behavior — the Proposal's near-term-rollout copy, the "through
// 2028" client-facing tables, and the Monthly Service Agreement widget all still see exactly
// Phase 1-3 unless they explicitly ask for more). The indefinite Cost Estimate view asks for as
// many as it actually needs — see _pricingComputeRecommendedTimeline.
function _pricingPhaseDateDefs(count) {
  var n = count == null ? 3 : count;
  var out = [];
  for (var i = 0; i < n; i++) {
    var p = _pricingPhaseDateRangeAt(i);
    var months = _pricingMonthsBetween(p.start[0], p.start[1], p.end[0], p.end[1]);
    var dateRange =
      _PRICING_MONTH_ABBR[p.start[1] - 1] +
      ' ' +
      p.start[0] +
      ' – ' +
      _PRICING_MONTH_ABBR[p.end[1] - 1] +
      ' ' +
      p.end[0];
    out.push({ label: p.label, months: months, dateRange: dateRange });
  }
  return out;
}
// Total calendar months across the near-term (default 3-phase, 29-month) program — used by the
// Proposal's recIntro copy for "the program funds approximately $X over its initial N-month
// phased rollout" language. NOT the indefinite program's total (there isn't one — see Grand Total
// removal, 2026-07-28) — this is specifically the bounded near-term commitment.
function _pricingRecommendedProgramMonths() {
  return _pricingPhaseDateDefs().reduce(function (s, p) {
    return s + p.months;
  }, 0);
}

/* ── Monthly allowance $/mo, independent of term (2026-07-26) ─────────────────────────────────
   _pricingComputeBudgetTotal (above) converts a budget entry into "the total this budget affords
   over its configured term" — useful for the general Budget-vs-Total feature (174ad49a), but the
   calendar-phase cost model below needs the underlying $/MONTH figure on its own, decoupled from
   termMonths (the phase calendar supplies its own month counts). Returns null for a 'lump'
   denomination (no natural monthly figure) or when no amount is set — same silent convention as
   every other function in this budget feature.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingMonthlyAllowanceAmount(budget) {
  if (!budget || budget.amount == null || isNaN(budget.amount) || Number(budget.amount) <= 0) return null;
  if (budget.denomination === 'lump') return null;
  var monthsPerPeriod = { monthly: 1, quarterly: 3, annual: 12 }[budget.denomination] || 1;
  return Number(budget.amount) / monthsPerPeriod;
}

/* ── Calendar-phase cost model (2026-07-26 fix/phase-cost-budget-model; REBUILT 2026-07-26 same
   branch, later commit, to stop double-counting programming labor and stop force-filling the
   allowance — see _pricingComputeMonthlyLaborBreakdown's header comment for the full defect
   writeup) ────────────────────────────────────────────────────────────────────────────────────
   Matt's complaint: "$74.xk is not the amount we should be showing. It should be the cost for
   August 1, 2026 - December 31st, 2026 as Phase 1 shows, then Phase 2 should show the full 2027
   annual cost." The OLD phase "Cost" column was a dollar-cumulative SLICE of the Recommended
   tier's priced-MEASURES total (itself fit against a 12-month budget ceiling) stretched across a
   29-calendar-month rollout — never the actual calendar-period cost of the monthly service
   allowance. This computes the real calendar cost: months-in-phase (from _pricingPhaseDateDefs)
   x the monthly allowance (_pricingMonthlyAllowanceAmount) — e.g. Client D $6,250/mo: Phase 1 (5 mo)
   = $31,250, Phase 2/3 (12 mo each) = $75,000, program total (29 mo) = $181,250. This part was
   already correct and is UNCHANGED by the 2026-07-26 rebuild below.

   Also surfaces, per phase, the RECURRING EM labor cost that draws against the SAME monthly
   allowance — REBUILT to sum real per-calendar-month dollars from
   _pricingRecurringEMLaborHoursForMonth/_pricingComputeMonthlyLaborBreakdown (Alarm/Report/Trend/
   Bill Entry ramped over the first 3 months + a constant Ongoing Monitoring allocation), NOT the
   flat `hours/month x hourlyRate` `_pricingComputeMonthlyService` headline (that figure —
   `budget.serviceHoursPerMonth`, e.g. 36 hrs — is the all-labor-no-parts EXTREME shown in the
   "Monthly Service Agreement" widget, never a fixed monthly floor; using it here is exactly what
   consumed ~99.6% of the allowance before this rebuild). Program & Sequence Setup hours are
   deliberately EXCLUDED from this recurring figure — they are one-time project labor already
   priced as "Programming" line items inside the measures total this same function nets against,
   so including them here would double-count the same dollars (see wiki: joco-monthly-allowance-
   vs-em-labor-overlap.md). `measuresAvailable` = allowanceTotal − emLaborTotal, floored at 0;
   `overCommitted` flags when EM labor alone would exceed that phase's calendar allowance.

   Returns null when no budget.amount is configured (same silent-until-configured convention as
   the rest of this feature) — callers fall back to the pre-existing measures-total-only view.
   ─────────────────────────────────────────────────────────────────────────── */
// phaseCount (2026-07-28, indefinite-phase rebuild): defaults to 3, so every pre-existing caller
// (recIntro's near-term-rollout copy, the Monthly Service Agreement widget, the Fit-to-Budget
// ceiling context) is byte-unchanged. _pricingComputeRecommendedTimeline is the only caller that
// passes a larger count, requesting as many phases as its indefinite packing loop actually needs.
function _pricingComputeProgramCostModel(projId, phaseCount) {
  var budget = _pricingGetBudget(projId);
  var monthlyAllowance = _pricingMonthlyAllowanceAmount(budget);
  if (monthlyAllowance == null) return null;
  var svc = _pricingComputeMonthlyService(projId); // {hours, hourlyRate, monthlyService, allowance, diff, underCap} — used here only for hourlyRate
  var hourlyRate = svc
    ? svc.hourlyRate
    : typeof _pricingGetConfig === 'function'
      ? _pricingGetConfig().hourlyRate || COST_LABOR_RATE_DEFAULT
      : COST_LABOR_RATE_DEFAULT;
  var bd = _pricingComputeMonthlyLaborBreakdown(projId); // recurring EM labor breakdown — Program & Sequence Setup deliberately excluded (priced in measures instead)

  var absoluteMonth = 0; // climbs across phase boundaries so the Month-1..3 ramp only ever applies once, at the true start of the program
  var phases = _pricingPhaseDateDefs(phaseCount).map(function (p) {
    var allowanceTotal = Math.round(p.months * monthlyAllowance * 100) / 100;
    var emLaborHours = 0;
    // verifyReserve (2026-08-03, verification-first month — Matt: the FIRST month of the program
    // is setup + sequence identification/verification, NOT programming): absolute program month
    // 1's entire net-of-labor room (monthlyAllowance − that month's own recurring EM labor cost)
    // is RESERVED for identifying and verifying the term's sequences — real investigation labor
    // (the same labor class an existing point's 1hr investigation line prices), scheduled before
    // any programming begins. That room is therefore EXCLUDED from this phase's measuresAvailable
    // envelope, so the phase-level admission walk (_pricingComputeRecommendedTimeline) and the
    // month-level allocation (_pricingComputeTermMonthlyAllocation, which independently zeroes
    // month 1's packing envelope with this same rule) can never disagree about the term's real
    // programming capacity. Only the phase containing absolute month 1 (always phase index 0) is
    // affected; a genuinely smaller term simply defers the excess units to the next phase (Future
    // Work) — never force-fit, never hand-edited counts.
    var verifyReserve = 0;
    for (var i = 0; i < p.months; i++) {
      absoluteMonth++;
      var mHrs = _pricingRecurringEMLaborHoursForMonth(bd, absoluteMonth);
      emLaborHours += mHrs;
      if (absoluteMonth === 1)
        verifyReserve = Math.max(0, Math.round((monthlyAllowance - mHrs * hourlyRate) * 100) / 100);
    }
    var emLaborTotal = Math.round(emLaborHours * hourlyRate * 100) / 100;
    var measuresAvailable = Math.round(Math.max(0, allowanceTotal - emLaborTotal - verifyReserve) * 100) / 100;
    return {
      label: p.label,
      dateRange: p.dateRange,
      months: p.months,
      allowanceTotal: allowanceTotal,
      emLaborTotal: emLaborTotal,
      verifyReserve: verifyReserve,
      measuresAvailable: measuresAvailable,
      overCommitted: emLaborTotal > allowanceTotal,
    };
  });

  var programMonths = phases.reduce(function (s, p) {
    return s + p.months;
  }, 0);
  var programAllowanceTotal =
    Math.round(
      phases.reduce(function (s, p) {
        return s + p.allowanceTotal;
      }, 0) * 100,
    ) / 100;
  var programEmLaborTotal =
    Math.round(
      phases.reduce(function (s, p) {
        return s + p.emLaborTotal;
      }, 0) * 100,
    ) / 100;
  // programMeasuresAvailable (2026-07-26, buildRecommendedRows netting): sum of each phase's own
  // measuresAvailable (allowanceTotal − that phase's emLaborTotal, floored at 0) — NOT
  // programAllowanceTotal − programEmLaborTotal computed at the program level, so a phase that is
  // over-committed (emLaborTotal > allowanceTotal, floored to 0 measures) never lets its shortfall
  // be silently offset by a DIFFERENT phase's surplus. Used by buildRecommendedRows as the
  // Recommended-tier Fit-to-Budget membership ceiling.
  var programMeasuresAvailable =
    Math.round(
      phases.reduce(function (s, p) {
        return s + p.measuresAvailable;
      }, 0) * 100,
    ) / 100;

  return {
    monthlyAllowance: monthlyAllowance,
    // emMonthlyCost: informational only (no external caller reads it as of this rebuild — grepped
    // before changing) — steady-state (Month 4+) recurring EM labor $/mo, i.e. the number this
    // model settles to once the Month 1-3 setup ramp has tapered off.
    emMonthlyCost: bd ? Math.round(_pricingRecurringEMLaborHoursForMonth(bd, 4) * hourlyRate * 100) / 100 : 0,
    phases: phases,
    programMonths: programMonths,
    programAllowanceTotal: programAllowanceTotal,
    programEmLaborTotal: programEmLaborTotal,
    programMeasuresAvailable: programMeasuresAvailable,
  };
}

/* ── Recommended tier INDEFINITE implementation timeline (Task 2, 2026-07-22; rebuilt 2026-07-26
   fix/phase-cost-budget-model; rebuilt AGAIN 2026-07-26 same branch — global ROI ranking; rebuilt
   AGAIN 2026-07-28 fix/pricing-phases-and-sensor-hours, backlog 8d7911c1 — indefinite phases) ────
   Matt's ask: a calendar-phase rollout plan for the RECOMMENDED tier specifically — Phase 1
   Aug-Dec 2026, every phase after that one full calendar year, CONTINUING INDEFINITELY until every
   recommended unit has a phase (Matt: "This is literally a monthly ongoing service… there is no
   total ever" — a fixed phase count would silently cap the schedule the same way the old
   membership ceiling silently capped tier membership, which this same task removed from
   buildRecommendedRows above). No calendar-phase concept existed anywhere in this file before the
   original 2026-07-22 version — the pre-existing row `phase:1`/`phase:2` fields mean
   Hardware-install vs Labor-programming (a WITHIN-a-year categorization), unrelated to this.
   Display is bounded ONLY at the render layer: the Service Proposal (a client-facing sales
   document) shows the first 3 phases only (through 2028) — see report-engine.js's
   _rptA36PhaseTableInnerHTML/_rptA36VisionInnerHTML/_rptA36RecommendedTimelineHTML, each of which
   slices `tl.phases` to 3 before rendering. The Cost Estimate tab (_pricingRecommendedTimelineHTML,
   Matt's internal planning tool) renders every phase this function returns, unbounded.

   Two DIFFERENT dollar figures are now tracked per phase, deliberately, because they answer two
   different questions (see item 4 of the task spec — "give them clear, distinct labels so no
   reader thinks they contradict"):
     - `allowanceTotal` — the CALENDAR cost of the monthly service allowance for this phase's date
       range (months x monthly allowance). This is the number Matt asked for ("the cost for
       Aug 1 - Dec 31 2026"). Comes from _pricingComputeProgramCostModel; null if no budget.amount
       is configured.
     - `measuresTotal` — the priced dollar total of the hardware/sequence rows actually assigned to
       this phase (the pre-existing "cost of the stuff being installed" figure, still computed via
       _pricingComputeTotals on this phase's own row subset, still drift-folded to foot exactly to
       measuresGrandTotal). This is NOT the same number as allowanceTotal and is never presented as
       if it were — see _pricingRecommendedTimelineHTML/_rptA36RecommendedTimelineHTML below for
       how each is labeled.

   Row assignment rule (REBUILT 2026-07-26, same branch — Matt: "Why not make phase 1 based on best
   ROI instead of building?" He's right, and it matches the proposal's own copy: "Rather than
   pursuing a large one-time capital project, Control Service Company recommends a phased
   optimization program focused on the highest-value opportunities first." The PRIOR version of
   this function (see the row-level-walk defect writeup preserved in git history) walked
   buildRecommendedRows()' building-by-building "natural/source" order — Phase 1 got whatever
   happened to be in the first buildings encountered, not the best-return measures in the
   portfolio, directly contradicting that promise.

   New rule: rank every priced row across the WHOLE portfolio (2026-07-28: no-hardware-required
   units first, then by ROI within each group — see _pricingSortUnitsByScore), then fill Phase 1
   with the best-ranked measures regardless of building, Phase 2 the next tier, Phase 3 the rest —
   each phase still bounded by its own measures envelope (allowance − that phase's own recurring EM
   labor). Concretely:
     1. buildRecommendedRows() membership IS unit membership — Step 2/3 of that function's own
        header comment: every surviving row is either the sequence half or a claimed-hardware half
        of a unit _pricingBuildRoiUnits() built and kept via the Fit-to-Budget ranking. So
        re-running _pricingBuildRoiUnits() against THIS function's own (override-applied) `rows`
        recovers the identical hw+seq bundles with nothing left unclaimed — verified by the
        `leftover` safety net below, which would non-silently pick up any row that ISN'T a unit
        member (defensive; expected to be a no-op on every real project).
     2. Each unit is scored by _pricingEquipRowScore(seqRow) — the SAME return-per-dollar ranking
        buildRecommendedRows() already uses for tier membership (do not invent a second scoring
        scheme). Units are sorted best-score-first ACROSS THE WHOLE PORTFOLIO, not grouped by
        building.
     3. A single multi-round greedy first-fit walk (same bin-pack-with-carry mechanics the prior
        per-building version used, just operating on the global ranked list instead of one
        building's rows at a time): each round offers every still-pending unit, in ROI order, to
        the CURRENT phase's own REAL envelope (2026-07-28: no more Infinity safety-valve phase —
        every phase's envelope, including the last one generated, is its own real
        measuresAvailable); a unit too big to fit is deferred to the next round, which GENERATES a
        new phase on demand (_pricingPhaseDateDefs/_pricingComputeProgramCostModel called with an
        increasing count) rather than reading from a fixed 3-element array — never bumping a
        smaller, lower-ranked unit that DOES fit out of the way. phaseIdx only advances forward and
        is capped at PRICING_MAX_RECOMMENDED_PHASES purely as a runaway-loop safety valve (should
        never be reached on real data — see that constant's own comment); anything still pending at
        the cap is placed in the final generated phase rather than lost. Ranking at UNIT (not
        raw-row) granularity also keeps a sequence and the hardware it needs together in the same
        phase — a measure is never sold half-installed across two phases.
     4. A building can now legitimately appear in more than one phase's list far more often than
        before (its measures are scattered across the ROI ranking, not walked as one contiguous
        block) — `phases[i].buildings` still collects each building name at most once per phase.
     5. Presentation order within a phase is then RESTORED to buildRecommendedRows' own natural
        building-grouped/hw-before-seq order (via `naturalRank`) so ROI decides WHICH phase a row
        lands in, but a phase's row list still reads coherently instead of as a scattered ROI-pick
        jumble (task constraint).
     6. REPAIR PASS (added 2026-07-27, same branch — the single-pass greedy above has no
        backtracking, so it strands whatever slack is left in an earlier phase once a later phase
        runs over: on real Client D data Phase 1 finished +$138.20 under, Phase 2 +$59.70 under, Phase
        3 -$168.50 OVER, and the smallest unit anywhere ($259.50) is bigger than either individual
        gap, so no single relocate could ever close it). After the greedy walk, every phase over
        its OWN real envelope (not the Infinity placeholder step 3 used for phase index 2) is
        repaired by (a) relocating its smallest unit to any other phase with enough slack to
        absorb it outright, then (b) if that doesn't resolve it, the least-ROI-disruptive pairwise
        swap with a unit in any other phase that brings both phases' totals back within their own
        envelopes. Repeated pass over pass (a relocate/swap in one phase can free up the slack a
        DIFFERENT phase's own repair needs) until no phase is over or a full pass finds no
        improving move, capped at `REPAIR_MAX_PASSES` (scales with unit count, not a flat
        constant) so it can't loop unboundedly on a larger portfolio. Every relocate/swap is
        logged (`repairs` on the return value) and checked for ROI inversion (a lower-scored unit
        ending up in an earlier phase than a higher-scored one it swapped with) — inversions are
        reported, never silently hidden. If total portfolio demand exceeds total portfolio
        capacity, or no relocate/swap exists that satisfies both phases' envelopes, the residual
        overage is left in place and is still visible in the invariant check — this pass never
        forces a fit that isn't real.
   When no budget is configured (envelope unavailable for any phase), falls back to an even
   1/3-of-measures-grand split (the pre-existing behavior) so the timeline still renders something
   coherent — the repair pass runs against that same even split too, since it operates on
   `phaseShare` regardless of where it came from.

   2026-07-28 ADDENDUM (comprehensive-monthly-cap task — Matt verbatim: "Why would you check labor
   only when this is a monthly allowance for all parts and labor?… Quit trying to check only one
   thing, this is a comprehensive cost estimate and should be checked that way."): the repair pass
   above (step 6) is a best-effort bin-pack — its own header comment already says plainly that a
   residual overage can be "left in place" when no relocate/swap can close it. Before this task,
   NOTHING downstream ever looked at that residual: the phase-level `overCommitted` flag returned
   below compared EM labor alone (`emLaborTotal`) against `allowanceTotal`, never `measuresTotal` —
   so a phase whose priced measures alone blew through `measuresAvailable` reported `overCommitted:
   false`. Measured on real Client D data at the commit this branch forked from (e3a5538):
   Phase 3 priced measures $41,945 against a $41,784 `measuresAvailable` envelope, $161 over, with
   `overCommitted` still `false`. Fixed below: `overCommitted` is now computed AFTER the drift-fold
   (so it reflects each phase's FINAL `measuresTotal`) as `(emLaborTotal + measuresTotal) >
   allowanceTotal` — every dollar this phase actually draws against the allowance, not just the
   labor slice. The old labor-only signal is preserved as `emLaborOverCommitted` (read only by the
   facilitiesText fallback-copy branch above, which is answering a different, narrower question —
   see that field's own comment). Surfaced non-silently in `_pricingRecommendedTimelineHTML`
   (var(--warn) cell + caption naming every over-allowance phase and its overage) — never fixed by
   silently trimming/deferring measures out of an over-allowance phase; a genuine overage stays
   visible so Matt can act on it, per this task's explicit instruction not to hide the symptom.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingComputeRecommendedTimeline(projId) {
  var estimate = _pricingGetEstimate(projId);
  var rows = buildRecommendedRows(projId);
  rows = _pricingApplyLaborOverrides(projId, rows);
  rows = _pricingApplyQtyOverrides(projId, rows);
  if (!rows.length) return null;

  var grandTotals = _pricingComputeFilteredTotals(rows, rows, estimate, projId, 'recommended'); // the owner total of Recommended (one price per item), the number the footer and the proposal print
  if (grandTotals.grand === null) return null; // nothing priced yet — same silent-until-priced convention as the rest of this file

  // naturalRank: buildRecommendedRows' own natural/source row order (building-grouped,
  // hw-before-seq — see the 0ae36950 comment above that function) — used ONLY to restore a
  // coherent within-phase presentation order after ROI ranking decides phase membership (step 5
  // above), never to decide which phase a row lands in.
  var naturalRank = {};
  rows.forEach(function (r, i) {
    naturalRank[r.id] = i;
  });

  var grand = grandTotals.grand;
  // hasBudget: cheap 1-phase presence check — avoids computing the (potentially many-phase) cost
  // model twice just to learn whether a budget.amount is configured at all.
  var hasBudget = _pricingComputeProgramCostModel(projId, 1) !== null;

  // defs/phaseShare/phaseUnits are grown ON DEMAND by _pricingEnsureTimelinePhase below, as the
  // greedy walk needs another phase — never pre-declared to a fixed length (2026-07-28, indefinite
  // rebuild, backlog 8d7911c1). Each phase's OWN envelope is measuresAvailable specifically (the
  // calendar allowance net of that phase's own EM labor cost), not the gross allowanceTotal — when
  // a budget is configured, since allowanceTotal includes dollars already committed to EM labor and
  // is not itself an envelope for hardware/programming measures (task item 2: "assign measures per
  // phase against that phase's own budget envelope"). With no budget configured, every phase falls
  // back to an even grand/3 share (pre-existing behavior for the no-budget case, unchanged) — since
  // any 3 phases' grand/3 shares sum to exactly `grand`, the backlog is mathematically guaranteed to
  // drain in a finite number of phases even in that fallback.
  // NON-cumulative deliberately (2026-07-26 bin-pack rebuild, unchanged by this indefinite rebuild):
  // each phase is checked against ITS OWN phaseShare[i], never a running cumulative ceiling — a
  // cumulative ceiling let unused slack in an earlier phase silently roll forward and inflate a
  // LATER phase's admission budget (Phase 1 finishing $6.7k under its envelope let Phase 2
  // over-admit by the same ~$6.7k under a cumulative check), which is exactly the kind of silent
  // cross-phase borrowing the invariant forbids.
  var defs = [];
  var phaseShare = [];
  var phaseUnits = [];
  function _pricingEnsureTimelinePhase(i) {
    if (defs[i]) return;
    defs[i] = _pricingPhaseDateDefs(i + 1)[i];
    phaseShare[i] = hasBudget ? _pricingComputeProgramCostModel(projId, i + 1).phases[i].measuresAvailable : grand / 3;
    phaseUnits[i] = [];
  }

  // ── Global ROI-ranked units ────────────────────────────────────────────────────────────────
  // _pricingBuildRoiUnits (the SAME pairing/scoring engine buildRecommendedRows uses for tier
  // membership) bundles every savings-type sequence with the hardware it needs into one unit
  // scored by _pricingEquipRowScore. Re-run here against this function's own override-applied
  // `rows` — see step 1 of the header comment above for why this recovers the identical bundles
  // buildRecommendedRows already committed to.
  var units = _pricingBuildRoiUnits(rows).map(function (u) {
    var unitRows = u.hwRows.concat([u.seqRow]);
    return {
      rows: unitRows,
      building: u.seqRow.building,
      score: u.score,
      total: _pricingComputeTotals(unitRows, estimate, projId).grand || 0,
    };
  });
  // Defensive safety net (expected no-op — see step 1 above): if any row from `rows` is NOT a
  // member of any unit _pricingBuildRoiUnits formed (should never happen given buildRecommendedRows'
  // own membership rule, but a silently-dropped row would violate the "nothing dropped" constraint),
  // fold it in as its own single-row unit, scored the same way the 'equipment' flat-sort mode
  // scores unpaired rows, rather than losing it from the timeline entirely.
  var claimedIds = {};
  units.forEach(function (u) {
    u.rows.forEach(function (r) {
      claimedIds[r.id] = true;
    });
  });
  rows.forEach(function (r) {
    if (claimedIds[r.id]) return;
    units.push({
      rows: [r],
      building: r.building,
      score: _pricingEquipRowScore(r),
      total: _pricingComputeTotals([r], estimate, projId).grand || 0,
    });
  });
  // 2026-07-28 (fix/roi-no-hardware-first-per-unit): no-hardware-first primary key, ROI score
  // (stable sort, best first) secondary key within each group — see _pricingSortUnitsByScore's
  // header comment for the full rationale (this REVISES the pure ROI-score ordering DCV's
  // priorityBonus previously relied on, per Matt: "we really should be prioritizing sequences
  // that don't require installing sensors first").
  // Bug 2744e688 (2026-07-27): measure-family diversity tie-break — reorders ONLY within
  // exactly-tied score groups so an already-represented family (e.g. 19 tied ahu_sat_reset units)
  // never crowds an equally-scored sibling family (e.g. 5 tied ahu_dsp_reset/fan-energy units) out
  // of the phase it would otherwise fit. See _pricingDiversifyTiedUnits' header comment for the
  // full diagnosis/design. Never changes cross-score ranking; now run separately within each
  // hardware-readiness group (see _pricingSortUnitsByScore) so it can never cross that boundary.
  units = _pricingSortUnitsByScore(units);

  // phaseUnits (built by _pricingEnsureTimelinePhase above, one entry per generated phase): the
  // UNIT-granularity working set for the greedy walk + repair pass below (kept separate from the
  // final `phases` rows/buildings/total view, which is derived once at the end — see step 6 of the
  // header comment). Tracking whole units (never individual rows) here is what keeps a sequence and
  // the hardware it needs together through every relocate/swap.
  //
  // PRICING_MAX_RECOMMENDED_PHASES (2026-07-28, indefinite rebuild): a runaway-loop safety valve
  // ONLY — should never be reached on real data (every real unit is a few hundred to a few thousand
  // dollars; a monthly/annual measures envelope in the tens of thousands admits many units per
  // phase, so the backlog drains in a handful of phases in practice). If a single unit's total
  // genuinely exceeds every phase's envelope forever (pathological data), whatever is still pending
  // at this cap is placed in the LAST generated phase rather than looping forever — that phase's
  // overCommitted flag (computed later in this function) then surfaces the residual non-silently,
  // the same "never hide a genuine overage" convention as the rest of this file.
  var PRICING_MAX_RECOMMENDED_PHASES = 500;
  // Multi-round greedy first-fit walk over the GLOBAL ROI-ranked unit list — see step 3 of the
  // header comment above. Replaces the prior per-building walk (preserved in git history) with the
  // same bin-pack-with-carry mechanics, just operating on ranked units across the whole portfolio
  // instead of one building's rows at a time; there is no "per building" boundary to reset
  // phaseIdx against anymore — phaseIdx only ever advances forward, generating a new calendar phase
  // on demand each time it does (2026-07-28: no more fixed 3-element array, no more Infinity
  // safety-valve phase — every phase's envelope is its own real measuresAvailable).
  // Oversized-unit guard (2026-07-28, found during verification against real Client D data): a single
  // "unit" can legitimately be larger than one whole calendar phase's measures envelope — e.g. a
  // consolidated multi-device row (buildCatalogRows groups by point-type + equipment-type PER
  // BUILDING, so "44 AHUs needing a duct-static sensor at this building" can be ONE row/unit whose
  // total is well into six figures, far above a single year's ~$41.8k steady-state envelope). Since
  // every phase from index 1 onward shares the same steady-state envelope (constant monthly
  // allowance, constant recurring EM labor), such a unit can NEVER satisfy `runningTotal + item.total
  // <= envelope` in ANY phase, however many are generated — without this guard the walk would spin
  // through phase after phase forever (empty phases, since nothing else fits either once smaller
  // units are exhausted) until PRICING_MAX_RECOMMENDED_PHASES's safety valve finally dumped it,
  // wasting hundreds of phantom empty phases. Fix: a unit that would not fit even a completely EMPTY
  // phase (item.total > envelope) is admitted into the current phase anyway THE FIRST TIME that
  // phase is empty (runningTotal === 0) — it becomes that phase's one deliberate, real, surfaced
  // overage (via overCommitted/overageAmount below) rather than being deferred to a future phase
  // that can never help. Never splits a unit across phases — that invariant ("a measure is never
  // sold half-installed") is preserved; this only changes WHICH single phase absorbs it.
  var pending = units;
  var phaseIdx = 0;
  while (pending.length && phaseIdx < PRICING_MAX_RECOMMENDED_PHASES) {
    _pricingEnsureTimelinePhase(phaseIdx);
    var envelope = phaseShare[phaseIdx];
    var runningTotal = 0;
    var stillPending = [];
    pending.forEach(function (item) {
      var fits = runningTotal + item.total <= envelope;
      var forceAdmitOversized = !fits && runningTotal === 0 && item.total > envelope;
      if (fits || forceAdmitOversized) {
        phaseUnits[phaseIdx].push(item);
        runningTotal += item.total;
      } else {
        stillPending.push(item);
      }
    });
    pending = stillPending;
    if (pending.length) phaseIdx++;
  }
  if (pending.length) {
    // Safety valve reached (see PRICING_MAX_RECOMMENDED_PHASES comment above) — should never
    // happen on real data. Non-silent: logged, and the residual is visible via the last phase's
    // overCommitted flag rather than dropped.
    var _lastCreatedIdx = phaseIdx > 0 ? phaseIdx - 1 : 0;
    _pricingEnsureTimelinePhase(_lastCreatedIdx);
    phaseUnits[_lastCreatedIdx] = phaseUnits[_lastCreatedIdx].concat(pending);
    console.error(
      '[_pricingComputeRecommendedTimeline] SAFETY VALVE: ' +
        pending.length +
        ' unit(s) still pending after ' +
        PRICING_MAX_RECOMMENDED_PHASES +
        ' generated phases — placed in the final phase (' +
        defs[_lastCreatedIdx].label +
        ') rather than looped forever. Should never happen on real data — investigate if seen.',
    );
  }

  // ── Repair pass — step 6 of the header comment above ──────────────────────────────────────
  // realEnvelope: the TRUE per-phase envelope for every generated phase (2026-07-28: no more
  // Infinity-envelope safety-valve phase to special-case here — every phaseShare entry already IS
  // each phase's real envelope).
  var realEnvelope = phaseShare.slice();
  var repairLog = []; // every relocate/swap actually performed — surfaced on the return value for verification/reporting, not rendered anywhere
  // REPAIR_MAX_PASSES: scales with portfolio size (6 full relocate-then-swap passes per unit,
  // floored at 50) instead of a flat constant tuned to Client D's ~49-unit portfolio, so this can't
  // loop unboundedly on a much larger one. Each pass itself does O(unitsInPhase^2) work across
  // phaseUnits.length phases (2026-07-28: no longer a fixed 3 — however many phases the greedy
  // walk actually generated, bounded by PRICING_MAX_RECOMMENDED_PHASES), so total work stays
  // polynomial in unit count.
  var REPAIR_MAX_PASSES = Math.max(50, units.length * 6);
  var _repairPhaseTotal = function (i) {
    return phaseUnits[i].reduce(function (s, u) {
      return s + u.total;
    }, 0);
  };
  var repairPass = 0;
  var repairStalled = false;
  while (!repairStalled && repairPass < REPAIR_MAX_PASSES) {
    repairPass++;
    repairStalled = true;
    for (var pi = 0; pi < phaseUnits.length; pi++) {
      var overage = Math.round((_repairPhaseTotal(pi) - realEnvelope[pi]) * 100) / 100;
      if (overage <= 0.005) continue; // at/under envelope already (penny epsilon)

      // (a) relocate — try this phase's own units smallest-total-first (least disruptive move)
      var ordered = phaseUnits[pi].slice().sort(function (a, b) {
        return a.total - b.total;
      });
      var didRelocate = false;
      for (var ci = 0; ci < ordered.length && !didRelocate; ci++) {
        var cand = ordered[ci];
        for (var pj = 0; pj < phaseUnits.length; pj++) {
          if (pj === pi) continue;
          var slackJ = realEnvelope[pj] - _repairPhaseTotal(pj);
          if (cand.total <= slackJ + 0.005) {
            phaseUnits[pi].splice(phaseUnits[pi].indexOf(cand), 1);
            phaseUnits[pj].push(cand);
            repairLog.push({
              type: 'relocate',
              rowIds: cand.rows.map(function (r) {
                return r.id;
              }),
              building: cand.building,
              score: cand.score,
              total: cand.total,
              from: pi,
              to: pj,
            });
            didRelocate = true;
            repairStalled = false;
            break;
          }
        }
      }
      if (didRelocate) continue;

      // (b) swap — search every other phase's units for a valid pair. A single 2-phase swap can
      // only fully resolve pi's overage when the RECEIVING phase's own slack is >= pi's entire
      // overage (slack(pj) >= overage(pi)) — algebraically, u.total - v.total must sit in
      // [overage(pi), slack(pj)] simultaneously, which is only possible when slack(pj) is that
      // big. When NO phase individually holds enough slack (e.g. Client D: Phase 1 slack $138.20 and
      // Phase 2 slack $59.70 are each smaller than Phase 3's $168.50 overage), fully resolving in
      // ONE swap is mathematically impossible no matter which units are chosen — this is a
      // property of the envelope numbers, not of this algorithm's search depth. In that case the
      // best available move is a swap that reduces pi's overage as much as slack(pj) allows
      // WITHOUT fully closing it (v.total >= u.total − slack(pj)), so a SECOND swap against a
      // DIFFERENT phase on a later pass can close what's left — chaining slack across phases the
      // way a single 2-party swap cannot.
      // Candidates are ranked in tiers, evaluated in this order (task's explicit instructions,
      // in priority order): (1) fully resolves pi this step > only makes partial progress;
      // (2) does NOT invert ROI order (the unit ending up in the earlier-indexed phase scores >=
      // the unit ending up in the later-indexed phase) > DOES invert — an inverting swap is only
      // ever taken when every non-inverting candidate in the same resolve-tier was exhausted,
      // i.e. inversion is used strictly to satisfy the envelopes, never merely to minimize
      // disruption; (3) within the same (resolves, non-inverting) group: least ROI-score
      // disruption for a fully-resolving swap, or the largest overage reduction for a
      // partial-progress swap (ties broken by least disruption).
      var candidates = [];
      for (var pj2 = 0; pj2 < phaseUnits.length; pj2++) {
        if (pj2 === pi) continue;
        for (var ui = 0; ui < phaseUnits[pi].length; ui++) {
          var u = phaseUnits[pi][ui];
          for (var vi = 0; vi < phaseUnits[pj2].length; vi++) {
            var v = phaseUnits[pj2][vi];
            if (v.total >= u.total) continue; // swap must actually reduce phase pi's total
            var newPiTotal = _repairPhaseTotal(pi) - u.total + v.total;
            var newPjTotal = _repairPhaseTotal(pj2) - v.total + u.total;
            if (newPjTotal > realEnvelope[pj2] + 0.005) continue; // never push the OTHER phase over its own envelope
            var earlierPhaseC = Math.min(pi, pj2);
            var scoreInEarlier = pi === earlierPhaseC ? v.score : u.score; // after the swap, u leaves pi/enters pj2 and v leaves pj2/enters pi
            var scoreInLater = pi === earlierPhaseC ? u.score : v.score;
            candidates.push({
              u: u,
              v: v,
              from: pi,
              to: pj2,
              resolves: newPiTotal <= realEnvelope[pi] + 0.005,
              inverted: scoreInEarlier < scoreInLater,
              disruption: Math.abs(u.score - v.score),
              reduction: u.total - v.total,
            });
          }
        }
      }
      candidates.sort(function (a, b) {
        if (a.resolves !== b.resolves) return a.resolves ? -1 : 1; // fully-resolving swaps first
        if (a.inverted !== b.inverted) return a.inverted ? 1 : -1; // non-inverting swaps first, within the same resolve tier
        return a.resolves ? a.disruption - b.disruption : b.reduction - a.reduction;
      });
      var best = candidates.length ? candidates[0] : null;
      if (best) {
        phaseUnits[best.from].splice(phaseUnits[best.from].indexOf(best.u), 1);
        phaseUnits[best.to].splice(phaseUnits[best.to].indexOf(best.v), 1);
        phaseUnits[best.from].push(best.v);
        phaseUnits[best.to].push(best.u);
        // Inversion (already computed above, before the swap was chosen — whichever unit ends up
        // in the EARLIER-indexed calendar phase should score >= the unit ending up in the
        // LATER-indexed phase; the sort above already deprioritized inverting candidates whenever
        // a non-inverting one existed in the same resolve tier, so `best.inverted === true` here
        // means every non-inverting option was exhausted, i.e. this inversion WAS strictly
        // required to satisfy the envelopes) — logged, never hidden.
        repairLog.push({
          type: 'swap',
          outRowIds: best.u.rows.map(function (r) {
            return r.id;
          }),
          outBuilding: best.u.building,
          outScore: best.u.score,
          outTotal: best.u.total,
          inRowIds: best.v.rows.map(function (r) {
            return r.id;
          }),
          inBuilding: best.v.building,
          inScore: best.v.score,
          inTotal: best.v.total,
          phaseA: best.from,
          phaseB: best.to,
          inverted: best.inverted,
        });
        repairStalled = false;
      }
    }
  }

  // costModel (2026-07-28, indefinite rebuild): computed ONCE here, now that the greedy walk +
  // repair pass have settled on the final phase count (phaseUnits.length) — every downstream
  // costModel.phases[i] lookup below (allowanceTotal/emLaborTotal/measuresAvailable per phase,
  // programAllowanceTotal/programEmLaborTotal/monthlyAllowance on the return value) now covers
  // every generated phase, not just a fixed first 3.
  var costModel = hasBudget ? _pricingComputeProgramCostModel(projId, phaseUnits.length) : null;

  // Flatten the repaired unit assignment into the rows/buildings/total shape the rest of this
  // function (and every downstream caller) expects — buildings is rebuilt from `naturalRank` order
  // immediately below, so an unsorted dedup pass here is fine.
  var phases = phaseUnits.map(function (list) {
    var p = { rows: [], buildings: [], total: 0 };
    list.forEach(function (item) {
      item.rows.forEach(function (r) {
        p.rows.push(r);
      });
      if (p.buildings.indexOf(item.building) === -1) p.buildings.push(item.building);
      p.total += item.total;
    });
    return p;
  });

  // Restore coherent within-phase presentation order (step 5 above) — ROI decided WHICH phase a
  // row lands in; this restores buildRecommendedRows' own building-grouped/hw-before-seq order for
  // the rows that actually landed in phase i, and derives `buildings` from that same restored
  // order instead of the scattered ROI pick-order buildings were first encountered in.
  phases.forEach(function (p) {
    p.rows.sort(function (a, b) {
      return naturalRank[a.id] - naturalRank[b.id];
    });
    var seen = {};
    p.buildings = [];
    p.rows.forEach(function (r) {
      if (r.building && !seen[r.building]) {
        seen[r.building] = true;
        p.buildings.push(r.building);
      }
    });
  });

  // ── Bug 3306c189 (2026-07-27): building dedup / cross-phase description ──────────────────────
  // Point 4 of the header comment above is real and intentional — a building can legitimately have
  // measures scattered across phases (a sensor in one phase, the sequence depending on it in a
  // later one) — but every phase's `buildings` array previously listed EVERY building with ANY row
  // that phase independently, so a building with work in 2-3 phases was named 2-3 times in the
  // Proposal's "Facilities Included" row/column with no indication of what each occurrence meant
  // (Phase 2 showed 21 buildings, Phase 3 showed 13, heavily overlapping — the client's own base
  // document lists each building exactly once: 5, then 9, then 8).
  //
  // Fix is presentation-only — the optimization/phase assignment above is untouched. Each building
  // is named ONCE, in the earliest phase it has work; that occurrence is annotated with which
  // later phase(s) its work continues into (never silently hidden — just not repeated as a bare
  // duplicate name). A phase whose only building involvement is "continuing" work from an earlier
  // phase gets its own sentence naming those buildings and where they were introduced, so it never
  // reads as if nothing is happening there.
  //
  // bldgPhaseIndices: building name -> ascending array of every phase index (0/1/2) that has at
  // least one row for that building, derived from the SAME final p.rows/p.buildings computed above
  // (post repair-pass, post natural-order restore) — not a re-derivation of phase membership.
  var bldgPhaseIndices = {};
  phases.forEach(function (p, i) {
    p.buildings.forEach(function (bName) {
      (bldgPhaseIndices[bName] = bldgPhaseIndices[bName] || []).push(i);
    });
  });
  phases.forEach(function (p, i) {
    var _cmForFallback = costModel ? costModel.phases[i] : null;
    var newNames = p.buildings.filter(function (bName) {
      return bldgPhaseIndices[bName][0] === i;
    });
    var continuingNames = p.buildings.filter(function (bName) {
      return bldgPhaseIndices[bName][0] !== i;
    });
    // Dedup: `buildings` now names a building ONLY in its earliest phase — never again later.
    p.buildings = newNames;

    var pieces = [];
    if (newNames.length) {
      var annotated = newNames.map(function (bName) {
        var laterLabels = bldgPhaseIndices[bName]
          .slice(1)
          .map(function (pi) {
            return defs[pi] ? defs[pi].label : null;
          })
          .filter(Boolean);
        return laterLabels.length ? bName + ' (continues in ' + laterLabels.join(', ') + ')' : bName;
      });
      pieces.push(annotated.join('; ') + '.');
    }
    if (continuingNames.length) {
      var byOrigin = {};
      var originOrder = [];
      continuingNames.forEach(function (bName) {
        var originIdx = bldgPhaseIndices[bName][0];
        if (!byOrigin[originIdx]) {
          byOrigin[originIdx] = [];
          originOrder.push(originIdx);
        }
        byOrigin[originIdx].push(bName);
      });
      originOrder.sort(function (a, b) {
        return a - b;
      });
      originOrder.forEach(function (originIdx) {
        var originLabel = defs[originIdx] ? defs[originIdx].label : 'Phase ' + (originIdx + 1);
        pieces.push(
          'Continued work at facilities introduced in ' + originLabel + ': ' + byOrigin[originIdx].join(', ') + '.',
        );
      });
    }
    if (!pieces.length) {
      pieces.push(
        _cmForFallback && _cmForFallback.overCommitted
          ? "Ongoing Energy Management Services labor only — this period's allowance is fully committed to recurring service."
          : 'Ongoing Energy Management Services only for this period.',
      );
    }
    // facilitiesText: single ready-to-display plain-text string (no HTML) — every "Facilities
    // Included" render site (report-engine.js's Phase Table page AND Cost Estimate page,
    // pricing-estimator.js's own Recommended timeline table) reads this ONE field instead of each
    // independently re-deriving a dedup/fallback string from the raw `buildings` array, so the
    // wording can never drift between the 3 places it's shown.
    p.facilitiesText = pieces.join(' ');
  });

  var out = phases.map(function (p, i) {
    var cm = costModel ? costModel.phases[i] : null;
    return {
      label: defs[i].label,
      dateRange: defs[i].dateRange,
      months: defs[i].months,
      // buildings (Bug 3306c189, 2026-07-27): deduped — a building name appears here ONLY in the
      // earliest phase it has work, so this can legitimately be empty for a later phase whose
      // buildings were all already introduced earlier (that phase still has real `rows`/
      // `measuresTotal` — see `facilitiesText` below for the client-facing description of that
      // continuing work). Callers should prefer `facilitiesText` over re-deriving a summary from
      // this array.
      buildings: p.buildings,
      // facilitiesText (Bug 3306c189): ready-to-display plain-text "Facilities Included" string —
      // see the dedup/cross-phase-description block above this map for the full derivation.
      facilitiesText: p.facilitiesText,
      // rows (2026-07-26, Service Proposal rebuild): exposes the raw priced rows backing this
      // phase so callers can derive a live "what's included" summary without re-deriving the
      // phase split themselves.
      rows: p.rows,
      // measuresTotal (renamed from `total` 2026-07-26 — see item 4 above): priced dollar cost of
      // the rows assigned to this phase, drift-folded below to foot to measuresGrandTotal.
      measuresTotal: Math.round(p.total * 100) / 100,
      // allowanceTotal (new 2026-07-26): the calendar cost of the service allowance for this
      // phase's date range — the number Matt asked to see as "the cost for [date range]". null
      // when no budget.amount is configured.
      allowanceTotal: cm ? cm.allowanceTotal : null,
      emLaborTotal: cm ? cm.emLaborTotal : null,
      measuresAvailable: cm ? cm.measuresAvailable : null,
      // emLaborOverCommitted (renamed 2026-07-28 from `overCommitted` — see comprehensive-monthly-
      // cap task): the OLD labor-only signal (EM labor alone > allowanceTotal), preserved under its
      // own name only because the fallback-copy branch above (facilitiesText, "labor only — this
      // period's allowance is fully committed to recurring service") reads costModel's own
      // per-phase `overCommitted` directly (not this field) to answer a narrower question — whether
      // a phase has zero buildings because EM labor alone ate the whole allowance. Not read as the
      // "is this phase over budget" signal anywhere anymore; `overCommitted` below (computed after
      // the drift-fold, once measuresTotal is final) is that signal now.
      emLaborOverCommitted: cm ? cm.overCommitted : false,
    };
  });

  var sumMeasures = out.reduce(function (s, p) {
    return s + p.measuresTotal;
  }, 0);
  var drift = Math.round((grand - sumMeasures) * 100) / 100;
  if (grandTotals.method === 'workbook') {
    // Workbook mode: a phase's amount is the sum of its rows' shares (rowShares, the one allocator
    // shared with the row table and the Summary), so phases add up to the tier total exactly.
    out.forEach(function (p) {
      var c = 0;
      p.rows.forEach(function (r) {
        c += grandTotals.rowShares[r._baseId || r.id] || 0;
      });
      p.measuresTotal = c;
    });
  } else if (drift !== 0) {
    for (var i = out.length - 1; i >= 0; i--) {
      // Bug 3306c189 fix note: this used to check `out[i].buildings.length`, which broke once
      // `buildings` became deduped (a phase can have real rows/measuresTotal but zero NEWLY-named
      // buildings if every building in it was already introduced earlier) — check the actual row
      // membership instead, which is unaffected by the dedup.
      if (out[i].rows.length) {
        out[i].measuresTotal = Math.round((out[i].measuresTotal + drift) * 100) / 100;
        break;
      }
    }
  }

  // 2026-07-28 (comprehensive-monthly-cap task, item 1 — Matt verbatim: "Why would you check labor
  // only when this is a monthly allowance for all parts and labor?… Quit trying to check only one
  // thing, this is a comprehensive cost estimate and should be checked that way."): THE
  // comprehensive over-commit check. Runs AFTER the drift-fold above so it evaluates each phase's
  // FINAL measuresTotal (drift-folding can shift the last-with-rows phase's measuresTotal by a few
  // cents to a few dollars — checking before the fold could miss/misreport a violation on that
  // phase). totalCommitted = emLaborTotal + measuresTotal — every dollar this phase actually draws
  // against the allowance, parts AND labor together, never labor alone. Measured defect this
  // replaced, on real Client D data at the commit this branch forked from (e3a5538, projId
  // 1779664753271): Phase 3 priced $41,945.00 in measures against a $41,784.00 measuresAvailable
  // envelope — $161.00 over — with the old labor-only `overCommitted` still reporting `false`,
  // because measuresTotal was never part of that comparison. (The dispatch that opened this task
  // cited a larger $5,531.50 example from an earlier pricing-data snapshot; this is the actual
  // figure measured on the current e3a5538 data — real numbers change as the underlying priced
  // rows change, the defect itself does not.)
  out.forEach(function (p) {
    if (p.allowanceTotal == null) {
      p.totalCommitted = null;
      p.overCommitted = false;
      p.overageAmount = 0;
      return;
    }
    var totalCommitted = Math.round(((p.emLaborTotal || 0) + p.measuresTotal) * 100) / 100;
    p.totalCommitted = totalCommitted;
    p.overCommitted = totalCommitted > p.allowanceTotal;
    p.overageAmount = p.overCommitted ? Math.round((totalCommitted - p.allowanceTotal) * 100) / 100 : 0;
    if (p.overCommitted) {
      console.warn(
        '[_pricingComputeRecommendedTimeline] PHASE OVER ALLOWANCE (labor + measures combined): ' +
          p.label +
          ' — EM labor ' +
          _pricingFmt(p.emLaborTotal) +
          ' + priced measures ' +
          _pricingFmt(p.measuresTotal) +
          ' = ' +
          _pricingFmt(totalCommitted) +
          ' committed vs. ' +
          _pricingFmt(p.allowanceTotal) +
          ' calendar allowance, over by ' +
          _pricingFmt(p.overageAmount) +
          '. Surfaced in the Cost Estimate UI, not silently trimmed — see _pricingRecommendedTimelineHTML.',
      );
    }
  });

  return {
    phases: out,
    measuresGrandTotal: grand, // renamed from `grandTotal` 2026-07-26 — the priced-measures total (old $74,826-style figure)
    programAllowanceTotal: costModel ? costModel.programAllowanceTotal : null, // NEW headline figure — sum of calendar phase costs (e.g. $181,250)
    programEmLaborTotal: costModel ? costModel.programEmLaborTotal : null,
    programMonths: _pricingRecommendedProgramMonths(),
    monthlyAllowance: costModel ? costModel.monthlyAllowance : null,
    // repairs/repairPasses (2026-07-27, this task): diagnostic-only — the relocate/swap log and
    // pass count from step 6's repair pass above. Not read by any render function; exists so
    // verification tooling can inspect what the repair pass actually did without re-deriving it.
    repairs: repairLog,
    repairPasses: repairPass,
  };
}

/**
 * _pricingComputeTermMonthlyAllocation(projId, termRows, monthCount, monthlyAllowance) — 2026-07-30
 * (Service Proposal months-table rebuild, Matt verbatim: "the months table in the Service Proposal
 * is supposed to be a column per month not just a separation in the months row"). Re-partitions the
 * TERM PHASE'S ALREADY-COMMITTED rows (termRows — exactly `termPhases[*].rows` from
 * _pricingComputeRecommendedTimeline, never re-derived/re-priced) across the term's individual
 * calendar months, so the Proposal's month columns can carry real per-month content instead of one
 * merged cell.
 *
 * THIS DOES NOT RE-PRICE OR RE-RANK ANYTHING. It re-runs the SAME two building blocks
 * _pricingComputeRecommendedTimeline itself uses to decide phase membership — _pricingBuildRoiUnits
 * (hardware+sequence bundling) and _pricingSortUnitsByScore (the no-hardware-first, ROI-score-
 * secondary ordering, PRICING_NO_HW_SCORE_BONUS included, untouched) — over the term's own rows
 * only, then bin-packs the SAME greedy first-fit walk _pricingComputeRecommendedTimeline uses for
 * phases (see that function's "Multi-round greedy first-fit walk" section, ~L7480) at MONTH
 * granularity instead of PHASE granularity.
 *
 * Per-month envelope fix (2026-08-02, Matt verbatim: "How can we have no work scheduled? We
 * started with there are at least 29 months worth of work, so how can we not have a concrete
 * first 5 months of work?"). DIAGNOSIS: this function previously used the flat GROSS
 * `monthlyAllowance` (e.g. $6,250) as every month's packing envelope. But the term phase's own
 * committed rows (termRows) were never priced against that gross figure — they were admitted by
 * _pricingComputeRecommendedTimeline's phase-level walk against `measuresAvailable`
 * (allowanceTotal minus that phase's EM labor cost, ~7414/~7193), which for Client D's real Phase 1
 * is only $12,566 across the whole 5-month term (measured 2026-08-02: allowanceTotal $31,250 −
 * emLaborTotal $18,684). Sub-allocating that already-labor-netted $12,566 total across 5 months
 * using a flat $6,250/month GROSS envelope mathematically drains in ~2 months
 * ($12,566 / $6,250 ≈ 2.0) and leaves the rest empty — not a genuine backlog shortfall (the
 * program has 29 months and 299 units of real backlog; term Phase 1 alone still has 13 real
 * priced units), just a unit mismatch between the phase-level admission envelope (net of labor)
 * and this function's own month-level packing envelope (gross of labor).
 *
 * FIX: compute each calendar month's own real net-of-labor envelope the SAME way
 * _pricingComputeProgramCostModel already does at phase granularity — monthlyAllowance minus that
 * SPECIFIC absolute month's recurring EM labor cost (_pricingRecurringEMLaborHoursForMonth's own
 * Month-1/2/3/4+-steady-state ramp, hourlyRate from _pricingComputeMonthlyService/
 * _pricingGetConfig — the exact same building blocks, no new labor formula). termRows/monthCount
 * always describe the FIRST N phases from program month 1 (_pricingProposalTermAndFuture always
 * slices tl.phases from index 0), so absolute month = monthIdx+1 here is correct without any
 * offset parameter. Falls back to the flat monthlyAllowance (old behavior) when no budget is
 * configured or the labor breakdown is unavailable, so the no-budget case is unchanged.
 *
 * A unit whose own total exceeds ITS month's real envelope (item.total > envelope[monthIdx]) is force-admitted
 * into the first month it's tried against when that month is otherwise empty (same "oversized unit"
 * escape hatch _pricingComputeRecommendedTimeline already has) rather than looping forever — flagged
 * back to the caller via `spansMonths` (Math.ceil(item.total / envelope), informational only) so the
 * render layer can note "spans multiple months of allowance" in that unit's STARTING month. It is
 * deliberately NOT duplicated into the months it conceptually spans (Matt's explicit instruction:
 * "don't duplicate it into every month it touches as if it were delivered five times") — subsequent
 * units simply continue filling the following months' envelopes normally, which is realistic (a
 * large item's work can run in parallel with smaller items elsewhere) rather than fabricated.
 *
 * Never touches dollar totals shown anywhere else: the returned `total` per item is the SAME
 * per-unit dollar figure _pricingComputeRecommendedTimeline itself computes for phase-level
 * bin-packing (identical `_pricingBuildRoiUnits` + `_pricingComputeTotals` call shape) — this
 * function only decides WHICH MONTH BUCKET each already-priced unit's row set is grouped under for
 * display. No dollar figure from this function is intended to ever be rendered to the client
 * (category names/labels only) — see _rptA36PhaseTableInnerHTML's month-cell builder.
 *
 * Returns { months: [{ items: [{rows, building, score, total, spansMonths}] }, ...], envelope }.
 * `envelope` is now an ARRAY, one real net-of-labor dollar figure per month index (was a single
 * scalar before the 2026-08-02 fix above) — informational/diagnostic only, nothing currently
 * renders it. `months.length === monthCount` always (even if some entries end up with an empty
 * `items` array — e.g. the term simply has fewer ROI units than months once big items front-load
 * early months).
 */
function _pricingComputeTermMonthlyAllocation(projId, termRows, monthCount, monthlyAllowance) {
  var months = [];
  for (var mi = 0; mi < monthCount; mi++) months.push({ items: [] });
  if (!termRows || !termRows.length || !monthCount) return { months: months, envelope: [monthlyAllowance || 0] };

  var estimate = _pricingGetEstimate(projId);

  // Same unit construction _pricingComputeRecommendedTimeline uses ("Global ROI-ranked units"
  // section, ~L7400) — re-run over termRows only, never over the full portfolio's `rows`.
  var units = _pricingBuildRoiUnits(termRows).map(function (u) {
    var unitRows = u.hwRows.concat([u.seqRow]);
    return {
      rows: unitRows,
      building: u.seqRow.building,
      score: u.score,
      total: _pricingComputeTotals(unitRows, estimate, projId).grand || 0,
    };
  });
  // Defensive fold-in — identical safety net to _pricingComputeRecommendedTimeline's own (~L7414):
  // any termRow _pricingBuildRoiUnits didn't bundle into a savings-type unit (enabler/safety/
  // null-impact rows) becomes its own single-row unit so it can never be silently missing from every
  // month's content.
  var claimedIds = {};
  units.forEach(function (u) {
    u.rows.forEach(function (r) {
      claimedIds[r.id] = true;
    });
  });
  termRows.forEach(function (r) {
    if (claimedIds[r.id]) return;
    units.push({
      rows: [r],
      building: r.building,
      score: _pricingEquipRowScore(r),
      total: _pricingComputeTotals([r], estimate, projId).grand || 0,
    });
  });
  units = _pricingSortUnitsByScore(units);

  // envelopes[monthIdx]: the REAL net-of-labor dollar room for NEW measures in that specific
  // calendar month — 2026-08-02 fix (see this function's header comment for the full diagnosis).
  // When a budget is configured, each month's own envelope = monthlyAllowance MINUS that
  // absolute month's real recurring EM labor cost (_pricingRecurringEMLaborHoursForMonth's own
  // Month-1/2/3/4+-steady ramp × hourlyRate — the SAME building blocks
  // _pricingComputeProgramCostModel already uses per-phase, ~L7186-7193, just resolved per month
  // instead of summed over a whole phase). termRows/monthCount always describe the term starting
  // at absolute program month 1 (_pricingProposalTermAndFuture always slices tl.phases from index
  // 0), so absolute month = monthIdx+1 needs no offset parameter here.
  // Falls back to an even split of the term's own already-priced total ONLY as an internal
  // bin-packing input (never displayed) when no budget.amount is configured, so the walk still
  // has a real stopping rule (pre-existing fallback, unchanged).
  var termGrand = units.reduce(function (s, u) {
    return s + u.total;
  }, 0);
  var envelopes = [];
  if (monthlyAllowance != null) {
    var bdBreak = _pricingComputeMonthlyLaborBreakdown(projId);
    var svcRate = _pricingComputeMonthlyService(projId);
    var hourlyRate = svcRate
      ? svcRate.hourlyRate
      : typeof _pricingGetConfig === 'function'
        ? _pricingGetConfig().hourlyRate || COST_LABOR_RATE_DEFAULT
        : COST_LABOR_RATE_DEFAULT;
    for (var ei = 0; ei < monthCount; ei++) {
      // Verification-first month (2026-08-03, Matt: the FIRST month of the term is setup +
      // sequence identification/verification, never programming): absolute month 1's packing
      // envelope is 0 — its net-of-labor room is reserved for identifying and verifying the
      // term's sequences, the SAME reservation _pricingComputeProgramCostModel's verifyReserve
      // already subtracts from Phase 1's measuresAvailable (see that field's comment), so the
      // phase-level admission capacity and this function's month-level packing capacity stay the
      // identical number and every admitted unit still fits months 2..N without the safety valve.
      // Guarded on monthCount > 1 so a degenerate 1-month term can still schedule its work.
      if (ei === 0 && monthCount > 1) {
        envelopes.push(0);
        continue;
      }
      var envHrs = bdBreak ? _pricingRecurringEMLaborHoursForMonth(bdBreak, ei + 1) : 0;
      var envLabor = Math.round(envHrs * hourlyRate * 100) / 100;
      envelopes.push(Math.max(0, Math.round((monthlyAllowance - envLabor) * 100) / 100));
    }
  } else {
    // No-budget fallback: same verification-first rule — month 1 packs nothing, so the even split
    // spreads the term's own priced total across months 2..N (still an internal bin-packing input
    // only, never displayed).
    var evenShare = monthCount > 1 ? termGrand / (monthCount - 1) : termGrand;
    for (var ej = 0; ej < monthCount; ej++) envelopes.push(ej === 0 && monthCount > 1 ? 0 : evenShare);
  }
  // Defensive: never leave every month's envelope at 0 (would force EVERY unit into the oversized
  // escape hatch, one per month) — same "never divide by zero" guard the old flat-scalar code had.
  // Month 1 stays reserved (0) in this fallback too when the term has more than one month.
  var envelopeSum = envelopes.reduce(function (s, e) {
    return s + e;
  }, 0);
  if (!envelopeSum)
    envelopes = envelopes.map(function (_e, ei2) {
      if (ei2 === 0 && monthCount > 1) return 0;
      return termGrand / (monthCount > 1 ? monthCount - 1 : monthCount) || 1;
    });

  // Globally-oversized placement fix (2026-08-02, same diagnosis as the header comment above):
  // with per-month envelopes now varying (the labor ramp makes Aug's real room, e.g. $541, far
  // smaller than a steady-state month's, e.g. $3,482), the OLD escape hatch — force-admit an
  // oversized unit into whichever round is CURRENT when first tried — always landed a big unit in
  // the earliest, TIGHTEST-capacity month (since ROI order tries top-priority units first, and
  // Aug is round 0). That one placement alone consumed more real capacity than Aug's entire real
  // envelope, and because the round-based walk always fills forward, the arithmetic that should
  // have reached month 5 got exhausted by month 4 instead — a real month left with zero
  // scheduled work despite adequate real capacity existing across the rest of the term. Fix: a
  // unit whose total exceeds EVERY month's own envelope (can never fit anywhere) is placed into
  // the month with the LARGEST real envelope (best able to absorb it) BEFORE the normal walk
  // runs, instead of wherever it happens to be encountered first — same "never split a unit"
  // invariant, same spansMonths flag, only WHICH month absorbs it changes. Normal-sized units
  // (fit at least one month whole) are untouched by this and still walk in pure ROI order exactly
  // as before.
  var maxEnvelope = envelopes.reduce(function (m, e) {
    return e > m ? e : m;
  }, 0);
  var preConsumed = [];
  for (var pi = 0; pi < monthCount; pi++) preConsumed.push(0);
  var stillUnits = [];
  units.forEach(function (item) {
    if (item.total > maxEnvelope && maxEnvelope > 0) {
      // best-fit target: the month with the most remaining room after any earlier oversized
      // placements this same pass (so two oversized units don't both pile onto the identical
      // month if a second-largest month is available).
      var bestIdx = 0;
      for (var bi = 1; bi < monthCount; bi++) {
        if (envelopes[bi] - preConsumed[bi] > envelopes[bestIdx] - preConsumed[bestIdx]) bestIdx = bi;
      }
      item.spansMonths = Math.max(1, Math.ceil(item.total / envelopes[bestIdx]));
      months[bestIdx].items.push(item);
      preConsumed[bestIdx] += item.total;
    } else {
      stillUnits.push(item);
    }
  });
  units = stillUnits;

  // Multi-round greedy first-fit walk, ROI order — identical shape to
  // _pricingComputeRecommendedTimeline's own phase-level walk (~L7480-7516), at month granularity,
  // now against EACH month's own real envelope instead of one flat figure, and starting each
  // round's running total from that month's preConsumed amount (0 for every month with no
  // globally-oversized placement above).
  //
  // No mid-round force-admit here (2026-08-02 fix — see header comment above): the phase-level
  // walk this was copied from needs a force-admit escape hatch because EVERY future phase shares
  // the identical envelope (steady state), so an item that doesn't fit now can NEVER fit later —
  // without forcing it, the walk would spin forever. That assumption is false at MONTH
  // granularity: envelopes vary (the labor ramp), and every unit still in `units` at this point
  // already fits within at least one month's envelope somewhere (the globally-oversized pre-pass
  // above removed every unit that does not). So an item that doesn't fit THIS round is deferred to
  // `stillPending` and simply retried next round — guaranteed to terminate in <= monthCount
  // rounds (no dynamic phase growth here, unlike the phase-level walk), and guaranteed to find a
  // fitting round before the walk ends. Only the pre-existing safety valve below (unchanged) still
  // force-places a unit if it somehow reaches the end still unplaced.
  var pending = units;
  var monthIdx = 0;
  while (pending.length && monthIdx < monthCount) {
    var envelope = envelopes[monthIdx];
    var runningTotal = preConsumed[monthIdx];
    var stillPending = [];
    pending.forEach(function (item) {
      var fits = runningTotal + item.total <= envelope + 0.005;
      if (fits) {
        item.spansMonths = 1;
        months[monthIdx].items.push(item);
        runningTotal += item.total;
      } else {
        stillPending.push(item);
      }
    });
    pending = stillPending;
    if (pending.length) monthIdx++;
  }
  if (pending.length) {
    // Safety valve — should not happen given the term's own rows already fit within the term's
    // total allowance envelope by construction, but never silently drop a unit: whatever is left
    // lands in the LAST month rather than vanishing (same non-silent convention as the phase-level
    // walk's own safety valve, ~L7500-7516).
    var lastIdx = monthCount - 1;
    pending.forEach(function (item) {
      item.spansMonths = item.spansMonths || 1;
      months[lastIdx].items.push(item);
    });
  }

  return { months: months, envelope: envelopes };
}

/* ── Recommended tier timeline table (Task 2, 2026-07-22; rebuilt 2026-07-26
   fix/phase-cost-budget-model) ─────────────────────────────────────────────────────────────────
   Renders _pricingComputeRecommendedTimeline as a plain table — no boxes/cards, following the
   site's ch-tbl conventions (same --s1 header / grid-line cell pattern as
   _pricingLaborBreakdownHTML immediately below this). Returns '' when the Recommended tier has no
   priced rows yet, same silent-until-priced convention used throughout this file.

   Two distinct dollar columns, per item 4 of the task spec (never let one "Total" row silently
   mean two different things):
     - "Phase Service Allowance" = the calendar cost of the monthly service allowance for that
       phase's date range (allowanceTotal — the number Matt asked for). Falls back to the priced
       measures total with an explicit "(no budget configured)" suffix when no budget.amount is
       set, so the column never silently goes blank/— for an unconfigured project.
     - "Priced Measures This Phase" = the dollar cost of the hardware/sequence rows assigned to
       this phase (measuresTotal — the pre-existing figure), always shown so a reader can see both
       numbers side by side and is never left assuming they're the same thing.
   A caption line beneath the table surfaces the EM-labor-vs-measures split (verify requirement:
   "prove measures don't consume the whole allowance") using emLaborTotal/measuresAvailable from
   the compute function — silent (omitted) when no budget is configured.
   ─────────────────────────────────────────────────────────────────────────── */
function _pricingRecommendedTimelineHTML(projId) {
  var tl = _pricingComputeRecommendedTimeline(projId);
  if (!tl) return '';

  var hasBudget = tl.programAllowanceTotal != null;

  var thBase =
    'background:var(--s1);color:var(--text2);font-size:10px;font-weight:700;text-transform:uppercase;' +
    'letter-spacing:0.5px;padding:8px 10px;white-space:nowrap;border-bottom:1px solid var(--border2)';
  var tdBase =
    'padding:8px 10px;border-right:1px solid var(--border);border-bottom:1px solid var(--border);' +
    'font-variant-numeric:tabular-nums;vertical-align:top';

  var headerCells =
    '<th style="' +
    thBase +
    ';text-align:left">Phase</th>' +
    '<th style="' +
    thBase +
    ';text-align:left">Date Range</th>' +
    '<th style="' +
    thBase +
    ';text-align:left">Scope Summary</th>' +
    '<th style="' +
    thBase +
    ';text-align:right">Phase Service Allowance</th>' +
    '<th style="' +
    thBase +
    ';text-align:right">Priced Measures This Phase</th>';

  var bodyRows = tl.phases
    .map(function (p) {
      // Scope Summary (Bug 3306c189, 2026-07-27): reads the shared `facilitiesText` field computed
      // once in _pricingComputeRecommendedTimeline (dedup — a building is named only in its
      // earliest phase, with later-phase continuation described rather than repeated) instead of
      // re-deriving a "N buildings: ..." string from the raw (now-deduped) `buildings` array here,
      // which would otherwise undercount buildings with real work this phase that were merely
      // introduced earlier. Already includes the "no additional scope this period" fallback text.
      var scope = _escHtml(p.facilitiesText);
      var allowanceCell = hasBudget
        ? _pricingFmt(p.allowanceTotal)
        : _pricingFmt(p.measuresTotal) +
          ' <span style="font-weight:400;color:var(--text3);font-size:10px">(no budget configured)</span>';
      // 2026-07-28 (comprehensive-monthly-cap task, item 3 — surface violations loudly/visibly in
      // the Cost Estimate UI, not just console.error): p.overCommitted is now the COMPREHENSIVE
      // check (labor + measures combined vs. allowanceTotal — see
      // _pricingComputeRecommendedTimeline). No new box/card — same var(--warn) text-color +
      // inline tag convention already used for the monthly cap cells in
      // _pricingLaborBreakdownHTML, applied to the existing "Priced Measures This Phase" cell.
      var measuresCell =
        _pricingFmt(p.measuresTotal) +
        (p.overCommitted
          ? ' <span style="font-size:9px;font-weight:700;color:var(--warn)">OVER ALLOWANCE by ' +
            _pricingFmt(p.overageAmount) +
            '</span>'
          : '');
      return (
        '<tr>' +
        '<td style="' +
        tdBase +
        ';font-weight:700;color:var(--text)">' +
        _escHtml(p.label) +
        '</td>' +
        '<td style="' +
        tdBase +
        ';white-space:nowrap;color:var(--text2)">' +
        _escHtml(p.dateRange) +
        '</td>' +
        '<td style="' +
        tdBase +
        ';white-space:normal;word-break:break-word;color:var(--text2)">' +
        scope +
        '</td>' +
        '<td style="' +
        tdBase +
        ';text-align:right;font-weight:700;color:var(--text)">' +
        allowanceCell +
        '</td>' +
        '<td style="' +
        tdBase +
        ';text-align:right;' +
        (p.overCommitted ? 'color:var(--warn);font-weight:700' : 'color:var(--text2)') +
        '">' +
        measuresCell +
        '</td>' +
        '</tr>'
      );
    })
    .join('');

  // EM-labor-vs-measures caption (task verify requirement: prove measures don't consume the
  // whole allowance) — silent when no budget is configured (same convention as the rest of this
  // feature).
  var laborCaption = '';
  if (hasBudget) {
    var overCommittedPhases = tl.phases.filter(function (p) {
      return p.overCommitted;
    });
    // 2026-07-28: wording corrected — p.overCommitted is the COMPREHENSIVE check (EM labor +
    // priced measures together vs. allowanceTotal), not a labor-only signal, so the note naming a
    // violation must say what actually exceeded the allowance, not just "EM labor alone" (that was
    // the exact defect this task fixed — see _pricingComputeRecommendedTimeline's header comment).
    laborCaption =
      '<div style="font-size:10.5px;color:var(--text3);margin:6px 14px 0;line-height:1.5">' +
      'Phase Service Allowance already includes Ongoing Energy Management Services labor for that ' +
      'period (' +
      tl.phases
        .map(function (p) {
          return _escHtml(p.label) + ': ' + _pricingFmt(p.emLaborTotal);
        })
        .join(' · ') +
      ') — the dollar amount left over for hardware/programming measures after that labor is ' +
      tl.phases
        .map(function (p) {
          return _escHtml(p.label) + ': ' + _pricingFmt(p.measuresAvailable);
        })
        .join(' · ') +
      '.' +
      (overCommittedPhases.length
        ? ' <span style="color:var(--warn);font-weight:700">Over allowance (labor + measures combined): ' +
          overCommittedPhases
            .map(function (p) {
              return _escHtml(p.label) + ' by ' + _pricingFmt(p.overageAmount);
            })
            .join(' · ') +
          '.</span>'
        : '') +
      '</div>';
  }

  // 2026-10-01 (fix/cost-estimate-layout): the 220px max-height box below is gone — the Cost
  // Estimate tab body is now the ONE vertical scroller (energy-department.html), so the
  // timeline flows at natural height instead of being a nested scroll box. The historic note
  // that follows explains why the bound existed under the old fixed-height panel.
  // Bounded max-height + its own overflow:auto scroll region (same "multi-zone-scroll" pattern
  // ui-standards.md documents for the Top ROI card and _pricingLaborBreakdownHTML immediately
  // above) — without this, an unbounded table stacked as a flex-shrink:0 sibling under the
  // fixed-height, overflow:hidden `.ch-panel` gets silently CLIPPED past the panel's bottom edge
  // (verified: `.ch-panel` scrollHeight 965 vs clientHeight 815 before this fix — later rows were
  // invisible with no way to scroll to them). 220px comfortably shows several phase rows for a
  // typical portfolio; a longer indefinite phase list just scrolls within this box instead of
  // pushing the whole panel past its layout budget — same reasoning as before, just no longer
  // bounded to "3 phases" specifically now that the schedule is indefinite.
  //
  // No footer total row (2026-07-28, fix/pricing-phases-and-sensor-hours, backlog 8d7911c1): this
  // used to close with a "Program Total (Service Allowance)" tfoot summing every phase's allowance/
  // measures together — the exact "grand total" category error Matt rejected for an indefinite
  // ongoing service ("there is no total ever"), now made literally unbounded once phases stopped
  // being capped at 3. Removed rather than renamed; each phase row already shows its own Phase
  // Service Allowance / Priced Measures This Phase figures.
  return (
    '<div style="margin:10px 14px 0;flex-shrink:0">' +
    '<div style="font-weight:700;color:var(--text2);margin-bottom:6px;font-size:11px;text-transform:uppercase;' +
    'letter-spacing:0.5px">Recommended Tier — Phased Implementation Timeline</div>' +
    '<div class="ch-tbl-outer" style="margin:0 0 4px;display:flex;flex-direction:column">' +
    '<div class="ch-tbl-scroll" style="overflow:auto">' +
    '<table class="ch-tbl" style="border-collapse:separate;border-spacing:0;width:100%">' +
    '<thead><tr>' +
    headerCells +
    '</tr></thead>' +
    '<tbody>' +
    bodyRows +
    '</tbody>' +
    '</table>' +
    '</div>' +
    laborCaption +
    '</div>' +
    '</div>'
  );
}

/* ── Phase 4: save Phase 3 version of initCostEstimateTab ─────────────────── */
var _initCostEstimateTabPhase3 = initCostEstimateTab;

/* ── Phase 4: shadow initCostEstimateTab ───────────────────────────────────
   Adds:
     1. Per-sequence hour overrides applied before render
     2. Building filter (module-level state + toolbar dropdown)
     3. Column sort (applied to data rows, group structure preserved)
     4. Column resize handles in header (CSS per ui-standards.md)
     5. Column visibility toggle (gear icon)
     6. Post-render: apply saved widths, attach resize + sort handlers
   ─────────────────────────────────────────────────────────────────────────── */
initCostEstimateTab = function initCostEstimateTab(projId) {
  var el = document.getElementById('ptab-cost-estimate-body-' + projId);
  if (!el) return;

  // review-phase4.md #2: migrate any pre-Phase-4 saved column widths/hidden-cols to the
  // new post-Hours-column indices before anything reads them. Must run before the first
  // _pricingGetHiddenCols/_pricingGetColWidths call below — idempotent, safe to call every render.
  _pricingMigrateColSchema(projId);

  // ── 1. Get state
  var estimate = _pricingGetEstimate(projId);
  var tier = estimate.tier || 'compliance';

  // 2026-07-22: "Summary" (the per-building aggregate sub-tab, formerly rendered by
  // _pricingRenderSummaryTab) was REMOVED entirely per Matt's explicit request ("The Cost
  // Estimate per building I do not like and it honestly gives no information. Just remove
  // completely."). Any project with a PRE-EXISTING saved `tier: 'summary'` (from before this
  // change) falls back to Compliance here rather than reaching a tier value none of the toggle
  // buttons / row-builder branches below recognize.
  if (tier === 'summary') tier = 'compliance';

  // 2026-07-22 (Task 1c — "Compliance and Full Scope is huge"): Compliance/Full-Scope default to
  // a CONDENSED grouped-summary view (one row per distinct item, aggregated across every
  // building, qty/unit-price/line-total all visible) instead of the full per-building/per-row
  // table — same "collapse repetitive rows, itemize on demand" pattern.
  // The full editable per-building table is unchanged and still one
  // click away via the toggle rendered inside _pricingRenderCondensedTab. Recommended/Compare are
  // NOT condensed by default — Recommended is already a small budget-fit selection; Compare needs
  // the side-by-side per-row view to be useful. `estimate.condensedTier[tier] === false` is the
  // explicit "user chose full itemization" escape hatch — undefined/missing defaults to condensed.
  var _condensedApplicable = tier === 'compliance' || tier === 'full-scope';
  var _condensedOn = _condensedApplicable && !(estimate.condensedTier && estimate.condensedTier[tier] === false);
  if (_condensedOn) {
    _pricingRenderCondensedTab(projId, el, estimate, tier);
    return;
  }

  var hidden = _pricingGetHiddenCols(projId);
  // Workbook mode prices labor by role: the single hourly Rate column (11) is not shown. Display
  // only; the saved hidden-column choice is not changed.
  if (_pricingWorkbookSettings(projId) && hidden.indexOf(11) === -1) hidden = hidden.concat([11]);
  var sortState = _pricingSortState[projId] || { col: null, dir: null };
  var filterBldg = _pricingBldgFilter[projId] || '';
  // Phase 5 (d284e714): fetched once, up-front, so renderRow/renderMergedRow (called below,
  // before the later `var widths` used for header sizing) can clip label spans to the column's
  // CURRENT width (resized or default) instead of forcing the table wider than its declared
  // width — see _pricingClipSpanMaxW.
  var _colWidthsForClip = _pricingGetColWidths(projId);
  function _pricingClipSpanMaxW(ci) {
    var w = _colWidthsForClip[ci] || _colWidthsForClip[String(ci)] || PRICING_TBL_COLS[ci].minWidth;
    return Math.max(20, w - 16); // 16 = cell's own horizontal padding (5px 8px × 2 sides)
  }
  // 979fd1af: row sort control — Recommended tier only (the only tier with savings-weight
  // fields to score by). See _pricingGetRowSortMode for mode definitions.
  var _rowSortMode = tier === 'recommended' ? _pricingGetRowSortMode(projId) : 'default';

  // ── 2. Build base rows (Phase 3 row builder)
  var catalog = sget('en_pricing_catalog', null);
  var cfg = _pricingGetConfig();
  var hasCatalog = !!(catalog && Object.keys(catalog).length > 0);

  // Issue 4 fix: auto-hide the Impact column when tier cannot produce impact badges.
  // savingsImpact is only stamped on Recommended/Both phase-2 rows; Compliance/Full Scope blank.
  // We clone the hidden array so we don't mutate the user's saved preferences.
  // Phase-4-fix (review-phase4.md #1): look up the Impact column by its isImpactCol flag
  // instead of a hardcoded index — Phase 4's Hours column insertion shifted Impact from 11 to
  // 12 and a literal `11` here was left stale, which hid Line Total (the new col 11) instead of
  // Impact on Compliance/Full Scope. Deriving the index from PRICING_TBL_COLS means the next
  // column insertion can't silently break this again.
  var _impactColIdx = -1;
  for (var _ci = 0; _ci < PRICING_TBL_COLS.length; _ci++) {
    if (PRICING_TBL_COLS[_ci].isImpactCol) {
      _impactColIdx = _ci;
      break;
    }
  }
  var _tierHasImpact = tier === 'recommended' || tier === 'both';
  if (!_tierHasImpact && _impactColIdx !== -1 && hidden.indexOf(_impactColIdx) === -1) {
    hidden = hidden.concat([_impactColIdx]);
  }

  // The per-item savings columns (5df0a14e) show only where the option claims energy savings: Recommended and Full Scope.
  // Compliance claims none and Compare holds two options at once (its top line shows each). Derived, never saved.
  if (tier !== 'recommended' && tier !== 'full-scope') {
    PRICING_TBL_COLS.forEach(function (c, ci) {
      if (c.isItemSavingsCol && hidden.indexOf(ci) === -1) hidden = hidden.concat([ci]);
    });
  }

  // Phase 6 (5ff6c401): auto-hide the Building column (index 1) when a single building is
  // selected in the Building filter — every visible row shows the identical value once the
  // group-header divider rows are removed below, so the column is pure redundant width in that
  // state. Re-shown automatically when "All Buildings" is selected (still needed for scanning/
  // sorting since there's no group header to identify a building anymore). Derived from filter
  // state, not a saved user preference — mirrors the Impact-column auto-hide above, not written
  // to _pricingGetHiddenCols storage.
  if (filterBldg && hidden.indexOf(1) === -1) {
    hidden = hidden.concat([1]);
  }

  // Phase 8 (3ee6b754): seqKey → display-item-name map, built once per render from the same
  // global EM_SEQUENCE_DEFS source (and the same DCV suffix rule) buildBaseRows already uses to
  // label phase-2 rows — so a standalone $0 ioOnly row can say "Enables: <name>" below without
  // depending on that sequence's own row being present in the CURRENT tier/filter's row list
  // (render-time lookup only, no new stored field — see renderRow col 12).
  var _seqItemLabelByKey = {};
  if (typeof EM_SEQUENCE_DEFS !== 'undefined') {
    EM_SEQUENCE_DEFS.forEach(function (sd) {
      var _lbl = sd.label;
      _seqItemLabelByKey[sd.key] = _lbl;
    });
  }

  var _tierSplit = _pricingTierRowsSplit(projId, _pricingTierKeyOf(tier));
  var baseRows = _tierSplit.base;
  var optionalZoneCo2Rows = _tierSplit.optional; // shown apart by _pricingOptionalZoneCo2HTML, never in the totals
  var recRows = null;
  if (tier === 'both') {
    recRows = buildRecommendedRows(projId);
  }

  // ── 3. Apply labor + qty overrides (Phase 4 + Fix 6f26cbfd)
  baseRows = _pricingApplyLaborOverrides(projId, baseRows);
  if (recRows) recRows = _pricingApplyLaborOverrides(projId, recRows);
  baseRows = _pricingApplyQtyOverrides(projId, baseRows);
  if (recRows) recRows = _pricingApplyQtyOverrides(projId, recRows);

  // ── 4. Apply building filter
  var allBuildings = [];
  var bldgSet = {};
  baseRows.forEach(function (r) {
    if (r.building && !bldgSet[r.building]) {
      bldgSet[r.building] = true;
      allBuildings.push(r.building);
    }
  });

  // "Include hardware" (Full Itemization view only): OFF drops every phase-1 hardware row before
  // totals, so the table and the footer both exclude hardware. Per-project, saved on the estimate.
  if (_pricingFullItemizationTier(tier) && estimate.includeHardware === false) {
    baseRows = baseRows.filter(function (r) {
      return r.phase !== 1;
    });
  }

  var filteredRows = filterBldg
    ? baseRows.filter(function (r) {
        return r.building === filterBldg;
      })
    : baseRows;
  var recRowsAll = recRows;
  if (filterBldg && recRows) {
    recRows = recRows.filter(function (r) {
      return r.building === filterBldg;
    });
  }

  // Update cache with labor-override-applied, filtered rows
  _pricingRowCache[projId] = filteredRows;
  _pricingRowCache[projId + '_all'] = baseRows;
  if (recRows) {
    _pricingRowCache[projId + '_rec'] = recRows;
    _pricingRowCache[projId + '_recall'] = recRowsAll; // the top line of the tab (_pricingTopSavingsHTML) prices Compare with the same rows as the footer
  }

  var totals = _pricingComputeFilteredTotals(baseRows, filteredRows, estimate, projId, _pricingTierKeyOf(tier));
  var recTotals = recRows ? _pricingComputeFilteredTotals(recRowsAll, recRows, estimate, projId, 'recommended') : null;

  var buildings = [];
  var bSet2 = {};
  filteredRows.forEach(function (r) {
    if (r.building && !bSet2[r.building]) {
      bSet2[r.building] = true;
      buildings.push(r.building);
    }
  });

  // 979fd1af "Best building return first": lifted verbatim from the removed Batch 2c logic in
  // buildRecommendedRows (see the 0ae36950 note there). Only reorders which building group
  // renders first — does not flatten rows across buildings (that's the 'equipment' mode below).
  if (tier === 'recommended' && _rowSortMode === 'building') {
    var _bldgRoiScores = _pricingComputeBldgRoiScores(filteredRows);
    buildings = buildings.slice().sort(function (a, b) {
      return (_bldgRoiScores[b] || 0) - (_bldgRoiScores[a] || 0);
    });
  }

  var isBothMode = tier === 'both';
  // Effective column count (both mode adds 1 extra col)
  var totalColCount = PRICING_TBL_COLS.length + (isBothMode ? 1 : 0);
  // Visible column count (accounting for hidden cols)
  // Note: Both-mode extra col not toggleable — always shown
  var visibleColSpan = totalColCount - hidden.length;

  // ── 5. Sort data rows (only within their phase group; group headers stay in place)
  //       Sort is applied at render time per phase group, building group intact.

  // d5286981: toolbar HTML assembly now delegates to the shared _pricingBuildToolbarHTML
  // (defined above initCostEstimateTab) so every Cost Estimate view — including the (removed)
  // Summary sub-tab — renders the toolbar's shared controls (Import CSV, Table Settings, Legend,
  // Tier toggle, Building filter, Sort) at the exact same screen position.
  // Previously this block built its own inline toolbarHTML array (Import CSV/status/Settings/
  // Legend, Tier toggle, spacer, Building filter, Recommended-only Sort) — that fixed left-side
  // content differed from Summary's much shorter title-span toolbar, shifting the Tier toggle's
  // position between views (ui-standards.md "Stable control placement rule", 2026-07-08 binding;
  // origin bug logged as d5286981). See _pricingBuildToolbarHTML's own header comment for the
  // 35742dd5 Phase-2 spacer-placement history this extraction preserves verbatim, and for why
  // hasCatalog/importStatus/filterBldg are re-derived INSIDE that function now rather than
  // passed in (only `allBuildings` remains tier-dependent enough to need passing).
  // 2026-07-22 (Task 1c): when the user has explicitly opted OUT of the condensed view for
  // Compliance/Full-Scope (est.condensedTier[tier] === false — the only way this full render
  // path runs for those two tiers at all), surface a "Show Condensed Summary" button here so
  // there's a way BACK to condensed without it, the user would be stuck on full itemization
  // forever once opted out, since condensedTier is a persisted per-project preference.
  var _condensedToggleBackHTML =
    (tier === 'compliance' || tier === 'full-scope') && estimate.condensedTier && estimate.condensedTier[tier] === false
      ? _pricingCondensedToggleHTML(projId, tier, false) + _pricingIncludeHardwareHTML(projId, estimate)
      : '';
  var toolbarHTML = _pricingBuildToolbarHTML(projId, tier, {
    allBuildings: allBuildings,
    middleHTML: _condensedToggleBackHTML,
  });

  // ── 8. Render row function (Phase 4: adds hours-override input for labor rows)
  var recRowIdxByBase = isBothMode ? _buildBothModeIndex(recRows || []) : {};

  // The estimated savings of the option on screen (the one owner, _pricingOptionSavingsEstimate): the footer line and the per-item cells read this one result.
  var _optEst = _pricingOptionSavingsEstimate(
    projId,
    tier === 'both' && recRows ? recRows : filteredRows,
    estimate,
    tier === 'both' && recTotals ? recTotals : totals,
  );
  // Each item shows on its first row (a unit: its sequence row, which also leads the merged hardware + sequence row), so the column adds up to the option.
  var _itemByRowId = {};
  _optEst.items.forEach(function (it) {
    if (it.rowIds && it.rowIds.length) _itemByRowId[it.rowIds[0]] = it;
  });
  var _mergedItemShownOn = {}; // item first row id -> the hardware row of the merged row that shows it (one draw)
  function _itemSavingsTds(it) {
    var c = _pricingItemSavingsCellsHTML(it, projId);
    var t = c.title ? ' title="' + _escHtml(c.title) + '"' : '';
    return ['<span' + t + '>' + c.savings + '</span>', '<span' + t + '>' + c.years + '</span>'];
  }

  var workbookPartPrices = totals.rowShares ? auditEstGetWorkbookSettings(projId).partPrices : {};
  function renderRow(row, isBothMd, matchedRecRow, hiddenCols) {
    var toggleKey = row._baseId || row.id;
    var toggleOn = estimate.rowToggles[toggleKey] !== false;
    var manualVal = estimate.manualPrices[toggleKey] || '';
    var laborOverrides = estimate.laborOverrides || {};
    var installOverrides = estimate.installHoursOverrides || {}; // Deliverable E

    // Build per-column cell content
    var cells = [];

    // col 0: Include
    cells.push(
      '<input type="checkbox"' +
        (toggleOn ? ' checked' : '') +
        (row.ioOnly ? ' title="Uses existing wiring — no new part needed"' : '') +
        ' onchange="_pricingToggleRow(\'' +
        projId +
        "','" +
        toggleKey +
        '\',this.checked)"' +
        ' style="cursor:pointer">',
    );

    // col 1: Building — Phase 5 (d284e714): clip overflow instead of forcing the table wider
    // than its declared column widths; title carries the untruncated value.
    // DEVIATION FROM PLAN TEXT (measured, see phase5 verify results-before/after.json): the
    // plan's literal instruction (only overflow:hidden;text-overflow:ellipsis;white-space:nowrap
    // on the span) does nothing on a plain inline element — browsers report clientWidth/
    // scrollWidth as 0 for non-block inline boxes, so no clipping occurs and the column still
    // grows to fit content (measured: Building TH/TD width unchanged at 430px vs its declared
    // 90px minWidth, before AND after the literal-only change, seeded long-building-name test).
    // Minimal correct variant: display:inline-block + an explicit max-width (tied to the
    // column's current width, resized or default) actually bounds the box so ellipsis clipping
    // takes effect — this is the same pattern already used elsewhere in this file for the
    // savings-range chip (~line 3868-3870, `display:inline-block;max-width:120px;overflow:hidden`).
    cells.push(
      '<span style="font-size:11px;display:inline-block;vertical-align:middle;max-width:' +
        _pricingClipSpanMaxW(1) +
        'px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' +
        _escHtml(row.building) +
        '">' +
        _escHtml(row.building) +
        '</span>',
    );

    // col 2: Item — Phase 5: same clipping pattern
    cells.push(
      '<span style="font-size:11px;display:inline-block;vertical-align:middle;max-width:' +
        _pricingClipSpanMaxW(2) +
        'px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' +
        _escHtml(row.item) +
        '">' +
        _escHtml(row.item) +
        '</span>',
    );

    // col 3: Type — Phase 5: same clipping pattern
    cells.push(
      '<span style="font-size:10px;color:var(--text2);display:inline-block;vertical-align:middle;max-width:' +
        _pricingClipSpanMaxW(3) +
        'px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' +
        _escHtml(row.type) +
        '">' +
        _escHtml(row.type) +
        '</span>',
    );

    // col 4: Equipment — Phase 5: same clipping pattern
    cells.push(
      '<span style="font-size:10px;color:var(--text2);display:inline-block;vertical-align:middle;max-width:' +
        _pricingClipSpanMaxW(4) +
        'px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' +
        _escHtml(row.equipment) +
        '">' +
        _escHtml(row.equipment) +
        '</span>',
    );

    // col 5: Qty — editable override (Fix: item 6f26cbfd)
    var _qtyOverrides = estimate.qtyOverrides || {};
    var _qtyKey = toggleKey;
    var _qtyIsOverridden = _qtyOverrides[_qtyKey] != null;
    var _qtyDisplay = row.qty != null ? row.qty : 0;
    cells.push(
      '<div style="display:flex;align-items:center;gap:3px;justify-content:flex-end">' +
        '<input type="number" min="1" step="1" value="' +
        _qtyDisplay +
        '"' +
        ' title="' +
        (_qtyIsOverridden
          ? 'Qty override (default: auto-derived from equipment counts)'
          : 'Qty (auto-derived; edit to override)') +
        '"' +
        (_qtyIsOverridden ? '' : ' class="ch-soft-input"') +
        ' style="width:44px;font-size:11px;padding:2px 4px;background:var(--s3);color:var(--text);border-radius:4px;text-align:right;font-variant-numeric:tabular-nums' +
        (_qtyIsOverridden ? ';border:1px solid var(--accent)' : '') +
        '"' +
        ' onchange="_pricingQtyOverride(\'' +
        projId +
        "','" +
        _qtyKey +
        '\',this.value)">' +
        (_qtyIsOverridden
          ? '<button onclick="_pricingQtyReset(\'' +
            projId +
            "','" +
            _qtyKey +
            '\')" title="Reset to auto-derived quantity"' +
            ' style="font-size:9px;padding:1px 3px;background:var(--s4);color:var(--text2);border:1px solid var(--border);border-radius:3px;cursor:pointer;line-height:1.2">↺</button>'
          : '') +
        '</div>',
    );

    // col 6: SKU
    var skuContent = '';
    if (row.ioOnly) {
      skuContent = '<span style="color:var(--text3);font-size:10px">—</span>';
    } else if (row.phase === 2) {
      skuContent = '<span style="color:var(--text3);font-size:10px">—</span>';
    } else if (!row.sku) {
      skuContent = '<span style="color:var(--warn);font-size:10px">Manual Price</span>';
    } else {
      var optNote = row.optimized
        ? '<span title="Optimizer: was ' +
          _escHtml(row.optimizerOriginalSku || '') +
          '" style="color:var(--accent);margin-right:3px;font-size:10px">✓</span>'
        : '';
      skuContent =
        (row.engReview
          ? '<span title="Engineering review required" style="color:var(--warn);margin-right:3px;font-size:11px">⚠</span>'
          : '') +
        optNote +
        '<span style="font-family:monospace;font-size:10px">' +
        _escHtml(row.sku) +
        '</span>';
    }
    cells.push(skuContent);

    // col 7: List price
    var listContent = '';
    if (row.phase === 2) {
      listContent = '<span style="color:var(--text3);font-size:10px">—</span>';
    } else if (row.ioOnly) {
      listContent = '<span style="color:var(--text3);font-size:10px">—</span>';
    } else if (!hasCatalog || row.noSku) {
      listContent = '<span style="color:var(--text3)">—</span>';
    } else {
      listContent = row.listPrice != null ? _pricingFmt(row.listPrice) : '<span style="color:var(--text3)">—</span>';
    }
    cells.push(listContent);

    // col 8: Net price
    var netContent = '';
    if (row.phase === 2) {
      netContent = '<span style="color:var(--text3);font-size:10px">—</span>';
    } else if (row.ioOnly) {
      netContent = '<span style="color:var(--text3);font-size:10px">—</span>';
    } else if (!hasCatalog || row.noSku) {
      netContent = '<span style="color:var(--text3)">—</span>';
    } else {
      netContent = row.netPrice != null ? _pricingFmt(row.netPrice) : '<span style="color:var(--text3)">—</span>';
    }
    cells.push(netContent);

    // col 9: Contract (40%) — dollar-price branches only (Phase 4 923ca9b/75827077: labor-hour
    // input moved to its own Hours column below, so Contract never mixes parts price + hours).
    var contractContent = '';
    if (row.ioOnly) {
      contractContent = '<span style="color:var(--text3)" title="No part needed. Uses existing wiring.">—</span>';
    } else if (row.noSku) {
      contractContent =
        '<input type="number" min="0" step="0.01" value="' +
        manualVal +
        '" placeholder="Enter price"' +
        ' style="width:100%;box-sizing:border-box;font-size:11px;padding:2px 5px;background:var(--s3);color:var(--text);border:1px solid var(--warn);border-radius:4px;text-align:right"' +
        ' onchange="_pricingManualPrice(event,\'' +
        projId +
        "','" +
        row.id +
        '\')">';
    } else if (!hasCatalog) {
      // Issue 8 fix: priceable rows (phase-1, not ioOnly, not noSku) get a manual price input even
      // without a catalog loaded, so the user can enter a unit price and include the row in the estimate.
      if (row.phase === 1 && !row.ioOnly && !row.noSku) {
        var _noCatManualVal = estimate.manualPrices[toggleKey] || '';
        contractContent =
          '<input type="number" min="0" step="0.01" value="' +
          _noCatManualVal +
          '" placeholder="Enter price"' +
          ' title="No catalog loaded — enter unit price manually"' +
          ' style="width:100%;box-sizing:border-box;font-size:11px;padding:2px 5px;background:var(--s3);color:var(--text);border:1px solid var(--warn);border-radius:4px;text-align:right"' +
          ' onchange="_pricingUnitPriceOverride(event,\'' +
          projId +
          "','" +
          toggleKey +
          '\')">';
      } else {
        contractContent = '<span style="color:var(--text3)">—</span>';
      }
    } else if (row.sku && catalog && !catalog[row.sku]) {
      // SKU not in catalog — allow manual price entry (reuses est.manualPrices, Fix: item 6f26cbfd)
      contractContent = _pricingSkuManualPriceHTML(projId, toggleKey, estimate.manualPrices[toggleKey]);
    } else if (totals.rowShares && row.phase === 1 && !row.fixedPrice) {
      // Workbook mode: the part price can be typed over the catalog price (typed marker + reset).
      contractContent = _pricingPartPriceCellHTML(projId, toggleKey, row, workbookPartPrices[toggleKey]);
    } else {
      contractContent =
        row.contractPrice != null ? _pricingFmt(row.contractPrice) : '<span style="color:var(--text3)">—</span>';
    }
    cells.push(contractContent);

    // col 10: Hours — labor-hour override input, split out of Contract (Phase 4 923ca9b/75827077).
    // Moved, not rewritten: identical markup/onchange/override-detection/reset-button that used to
    // live in the Contract cell for row.phase===2 && row.seqKey rows.
    var hoursContent = '<span style="color:var(--text3)">—</span>';
    if (row.phase === 2 && row.seqKey) {
      var defaultHrs = COST_PER_SEQ_HOURS_DEFAULT[row.seqKey] != null ? COST_PER_SEQ_HOURS_DEFAULT[row.seqKey] : 2.0;
      var currentHrs = laborOverrides[row.seqKey] != null ? parseFloat(laborOverrides[row.seqKey]) : row.hrsPerUnit;
      var isOverridden = laborOverrides[row.seqKey] != null;
      hoursContent =
        '<div style="display:flex;align-items:center;gap:4px">' +
        '<input type="number" min="0" step="0.25" value="' +
        currentHrs +
        '"' +
        ' title="Hours per instance (default: ' +
        defaultHrs +
        ')"' +
        (isOverridden ? '' : ' class="ch-soft-input"') +
        ' style="width:52px;font-size:11px;padding:2px 5px;background:var(--s3);color:var(--text);border-radius:4px;text-align:right;font-variant-numeric:tabular-nums' +
        (isOverridden ? ';border:1px solid var(--accent)' : '') +
        '"' +
        ' onchange="_pricingSeqHrsChange(\'' +
        projId +
        "','" +
        row.seqKey +
        '\',this.value)">' +
        '<span style="font-size:10px;color:var(--text3)">hrs</span>' +
        (isOverridden
          ? '<button onclick="_pricingSeqHrsReset(\'' +
            projId +
            "','" +
            row.seqKey +
            '\')"' +
            ' title="Reset to default (' +
            defaultHrs +
            ' hrs)"' +
            ' style="font-size:9px;padding:1px 4px;background:var(--s4);color:var(--text2);border:1px solid var(--border);border-radius:3px;cursor:pointer;line-height:1.2">↺</button>'
          : '') +
        '</div>';
    } else if (row.phase === 1 && !row.ioOnly && row._pointKey) {
      // Deliverable E: install-hours override input for hardware rows — same markup/onchange/
      // override-detection/reset-button pattern as the phase-2 branch above, wired to
      // _pricingInstallHrsChange/_pricingInstallHrsReset (installHoursOverrides, keyed by
      // _pointKey — a device TYPE setting, same design as laborOverrides/seqKey).
      var defaultInstHrs =
        INSTALL_HOURS_BY_POINT_DEFAULT[row._pointKey] != null
          ? INSTALL_HOURS_BY_POINT_DEFAULT[row._pointKey]
          : INSTALL_HOURS_FALLBACK_DEFAULT;
      var currentInstHrs =
        installOverrides[row._pointKey] != null ? parseFloat(installOverrides[row._pointKey]) : row.installHours;
      var isInstOverridden = installOverrides[row._pointKey] != null;
      hoursContent =
        '<div style="display:flex;align-items:center;gap:4px">' +
        '<input type="number" min="0" step="0.25" value="' +
        currentInstHrs +
        '"' +
        ' title="Install hours per unit (default: ' +
        defaultInstHrs +
        ')"' +
        (isInstOverridden ? '' : ' class="ch-soft-input"') +
        ' style="width:52px;font-size:11px;padding:2px 5px;background:var(--s3);color:var(--text);border-radius:4px;text-align:right;font-variant-numeric:tabular-nums' +
        (isInstOverridden ? ';border:1px solid var(--accent)' : '') +
        '"' +
        ' onchange="_pricingInstallHrsChange(\'' +
        projId +
        "','" +
        row._pointKey +
        '\',this.value)">' +
        '<span style="font-size:10px;color:var(--text3)">hrs</span>' +
        (isInstOverridden
          ? '<button onclick="_pricingInstallHrsReset(\'' +
            projId +
            "','" +
            row._pointKey +
            '\')"' +
            ' title="Reset to default (' +
            defaultInstHrs +
            ' hrs)"' +
            ' style="font-size:9px;padding:1px 4px;background:var(--s4);color:var(--text2);border:1px solid var(--border);border-radius:3px;cursor:pointer;line-height:1.2">↺</button>'
          : '') +
        '</div>';
    }
    cells.push(hoursContent);

    // col 11: Rate — cc78ac9e ("Rate column never built"): display-only $/hr labor rate applied
    // to this row's Hours to produce Line Total. Read-only (no input — the rate itself is edited
    // in Table Settings/the toolbar Rate chip, both of which write en_pricing_config.hourlyRate;
    // this cell never writes anything, so it cannot drift from the value _pricingApplyLaborOverrides
    // already used to compute unitPrice/lineTotal upstream). Phase-2 labor rows AND Phase-1
    // hardware rows now show the SAME unified rate (2026-07-28) — both read-only for the same
    // reason. ioOnly rows show the same em-dash placeholder as non-priced rows.
    var rateContent = '<span style="color:var(--text3)">—</span>';
    if (totals.rowShares) {
      rateContent = ''; // workbook mode: the Rate column is hidden, this cell is never shown
    } else if (row.phase === 2 && row.seqKey) {
      var _rowRate = cfg.hourlyRate || COST_LABOR_RATE_DEFAULT;
      rateContent =
        '<span style="font-size:11px">' +
        _pricingFmt(_rowRate) +
        '<span style="font-size:10px;color:var(--text3)">/hr</span></span>';
    } else if (row.phase === 1 && !row.ioOnly && row._pointKey) {
      var _instRowRate =
        row.installLaborRate != null ? row.installLaborRate : cfg.hourlyRate || COST_LABOR_RATE_DEFAULT;
      rateContent =
        '<span style="font-size:11px">' +
        _pricingFmt(_instRowRate) +
        '<span style="font-size:10px;color:var(--text3)">/hr</span></span>';
    }
    cells.push(rateContent);

    // col 12: Line Total
    var lineTotalContent = '';
    if (row.ioOnly) {
      lineTotalContent = '<span style="color:var(--text3);font-size:10px">$0</span>';
    } else if (totals.rowShares) {
      // Workbook mode: this row's share of its phase's workbook total (rows add up to the footer).
      lineTotalContent =
        toggleOn && totals.rowShares[toggleKey] != null
          ? '<span>' + _pricingFmt(totals.rowShares[toggleKey]) + '</span>'
          : '<span style="color:var(--text3)">—</span>';
    } else if (row.noSku) {
      var mv = parseFloat(estimate.manualPrices[toggleKey] || 0);
      // Deliverable E: fold install labor in once a real manual parts price has been entered —
      // mirrors _pricingComputeTotals's manual-price branch exactly so this cell can never disagree
      // with the totals footer/report.
      var lt = isNaN(mv) || mv <= 0 ? row.lineTotal : mv * row.qty + (row.installLaborTotal || 0);
      if (lt === undefined) lt = null;
      lineTotalContent =
        lt !== null && lt > 0 ? _pricingFmt(lt) : '<span style="color:var(--warn);font-size:10px">⚠ Enter price</span>';
    } else {
      lineTotalContent =
        row.lineTotal !== null
          ? '<span' + (!toggleOn ? ' style="color:var(--text3)"' : '') + '>' + _pricingFmt(row.lineTotal) + '</span>'
          : '<span style="color:var(--text3)">—</span>';
    }
    cells.push(lineTotalContent);

    // cols 13, 14: estimated savings and payback of the item that starts on this row
    _itemSavingsTds(_itemByRowId[row.id]).forEach(function (h) {
      cells.push(h);
    });

    // col 15: Impact — savings-tier badge (correction #4 / Phase 5). Single-line inline-block span,
    // so this cell never grows the row taller than any other row's baseline height.
    var impactCellContent = '';
    if (tier === 'recommended' && row.phase === 2 && row.savingsImpact) {
      impactCellContent = _a36ImpactChip(row);
    }
    // Phase 8 (3ee6b754): a standalone $0 ioOnly row (renderRow only ever sees ioOnly rows that
    // were NOT claimed by _pricingPairHwSeq — claimed ones render via renderMergedRow instead,
    // which already shows the paired sequence's real Impact chip) never gets savingsImpact
    // stamped (only phase-2 seqKey rows do, buildRecommendedRows), so impactCellContent is always
    // '' here for it — it reads as "no impact" instead of "named prerequisite for a sequence".
    // Render-time-only lookup against the existing SEQUENCE_BLOCKING_SENSORS map (no new field
    // stamped on the row, can't drift from _pricingPairHwSeq's own pairing logic).
    if ((tier === 'recommended' || tier === 'both') && row.ioOnly && !impactCellContent) {
      var _enablesLabels = [];
      Object.keys(SEQUENCE_BLOCKING_SENSORS).forEach(function (_sk) {
        var _blocking = SEQUENCE_BLOCKING_SENSORS[_sk] || [];
        if (row._pointKey && _blocking.indexOf(row._pointKey) !== -1 && _seqItemLabelByKey[_sk]) {
          _enablesLabels.push(_seqItemLabelByKey[_sk]);
        }
      });
      if (_enablesLabels.length) {
        impactCellContent =
          '<span title="This point has no cost of its own — it unblocks the listed sequence(s)" ' +
          'style="font-size:9px;color:var(--text3);font-style:italic">Enables: ' +
          _escHtml(_enablesLabels.join(', ')) +
          '</span>';
      }
    }
    cells.push(impactCellContent);

    // col 14: Notes — visible text = note + G36 §. Truncate + hover everywhere (b771dec6 2d):
    // superseding the earlier "Fuller-preference" decision (full rationale always visible in-cell)
    // because it made Recommended phase-2 rows taller than every other row in the table —
    // Matt rejected that height-inconsistency tradeoff. The rationale/clientSummary sentence now
    // lives in the hover tooltip (_tooltipText12 below) instead of a second visible line.
    var _noteText12 = row.note || '';
    if (row.g36Section) _noteText12 += (_noteText12 ? ' \xb7 ' : '') + row.g36Section;

    var _tooltipText12 = '';
    if (row.whyNotHardware) {
      _tooltipText12 = row.whyNotHardware + (row.g36Section ? ' (' + row.g36Section + ')' : '');
    } else if (row.whyNeeded) {
      _tooltipText12 = row.whyNeeded + (row.g36Section ? ' (' + row.g36Section + ')' : '');
    }
    // b771dec6 2d: Recommended phase-2 clientSummary/savingsRationale (formerly a second visible
    // line in-cell) now prefixes the hover tooltip so no content is lost, just relocated.
    if (tier === 'recommended' && row.phase === 2 && (row.clientSummary || row.savingsRationale)) {
      var _rationalePrefix12 = row.clientSummary || row.savingsRationale;
      _tooltipText12 = _rationalePrefix12 + (_tooltipText12 ? ' \xb7 ' + _tooltipText12 : '');
    }
    var _titleAttr12 = _tooltipText12 ? ' title="' + _escHtml(_tooltipText12) + '"' : '';
    var _cursorStyle12 = _tooltipText12 ? 'cursor:help;' : '';

    // Editable note override (Fix: item 6f26cbfd) — persists to est.noteOverrides[rowId]
    // Input is the sole element in every row (no stacked span) so all rows stay one line tall
    // (b771dec6 2d: uniform truncate + hover pattern, replacing the old multi-line exception).
    var _noteOverrides = estimate.noteOverrides || {};
    var _noteOverrideVal = _noteOverrides[toggleKey] || '';
    // Combine row's static note text with override; static text shown as placeholder when no override
    var _notePlaceholder = _noteText12 || 'Add note…';
    // Build tooltip from static text + any G36/tooltip text (for plain rows)
    var _noteTitleAttr = _noteText12
      ? ' title="' + _escHtml(_noteText12) + (_tooltipText12 ? ' \xb7 ' + _escHtml(_tooltipText12) : '') + '"'
      : _titleAttr12;
    var _noteInputHTML =
      '<input type="text" value="' +
      _escHtml(_noteOverrideVal) +
      '" placeholder="' +
      _escHtml(_notePlaceholder) +
      '"' +
      _noteTitleAttr +
      ' style="width:100%;font-size:10px;padding:2px 4px;background:' +
      (_noteOverrideVal ? 'var(--s3)' : 'transparent') +
      ';color:var(--text);' +
      'border:1px solid ' +
      (_noteOverrideVal ? 'var(--accent)' : 'transparent') +
      ';border-radius:3px;box-sizing:border-box"' +
      ' onfocus="this.style.cssText+=\';background:var(--s3);border-color:var(--border)\'"' +
      " onblur=\"var v=this.value;this.style.background=v?'var(--s3)':'';this.style.borderColor=v?'var(--accent)':''\"" +
      ' onchange="_pricingNoteOverride(\'' +
      projId +
      "','" +
      toggleKey +
      '\',this.value)">';

    // Single-line branch always used (b771dec6 2d) — rationale/clientSummary text now lives in the
    // hover tooltip (_tooltipText12 above), not as a second visible line, so every row is one line
    // tall. (0ae36950: the $-savings-range chip that used to be appended here now renders in the
    // Impact column instead — see col 12 above — so this cell is never anything but the input.)
    cells.push(_noteInputHTML);

    // Build TR
    var rowStyle = !toggleOn ? 'font-style:italic;' : '';
    if (row.ioOnly) rowStyle += 'background:var(--s1);';

    var tds = '';
    cells.forEach(function (cellContent, ci) {
      if (hiddenCols.indexOf(ci) !== -1) return; // skip hidden columns
      var col = PRICING_TBL_COLS[ci] || {};
      // col 16 (Notes) may contain wrapped rationale text — allow wrap; other cols nowrap
      var isNotesCol = ci === 16;
      var isImpactCol = ci === 15;
      var tdStyle = isNotesCol
        ? 'overflow:hidden;padding:5px 8px;border-right:1px solid var(--border2);border-bottom:1px solid var(--border2);vertical-align:top;'
        : 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:5px 8px;border-right:1px solid var(--border2);border-bottom:1px solid var(--border2);';
      if (ci === 0) tdStyle += 'text-align:center;width:36px;border-right:1px solid var(--border2);';
      // col 10 (Hours) for Phase 2 sequence rows: smaller padding for the hrs input (Phase 4:
      // moved here from Contract, which no longer carries this branch since Hours is its own col)
      // MUST be before the generic numeric right-align block (which also matches ci===10)
      else if (ci === 10 && row.phase === 2 && row.seqKey) tdStyle += 'padding:3px 6px;';
      // cols 5 (Qty), 7 (List), 8 (Net), 9 (Contract), 10 (Hours), 11 (Rate), 12 (Line Total) are right-aligned numerics
      else if (ci === 5 || ci === 7 || ci === 8 || ci === 9 || ci === 10 || ci === 11 || ci === 12 || ci === 13 || ci === 14)
        tdStyle += 'text-align:right;font-variant-numeric:tabular-nums;';
      else if (isImpactCol) tdStyle += 'text-align:center;vertical-align:middle;';
      var cls = ci === 0 || ci === 1 ? ' class="ch-frozen"' : '';
      tds += '<td' + cls + ' style="' + tdStyle + '">' + cellContent + '</td>';
    });

    // Both-mode extra col (Recommended Line Total)
    if (isBothMd) {
      var recLt = _pricingBothRecAmount(matchedRecRow, recTotals);
      if (hiddenCols.indexOf(-1) === -1) {
        // extra col always visible
        tds +=
          '<td style="text-align:right;font-variant-numeric:tabular-nums;font-size:11px;padding:5px 8px;border-left:2px solid var(--border2);border-bottom:1px solid var(--border);color:var(--accent)">' +
          (recLt !== null ? _pricingFmt(recLt) : '<span style="color:var(--text3)">—</span>') +
          '</td>';
      }
    }

    var trClass = row.ioOnly ? ' class="ch-tbl-row-io"' : '';
    return '<tr' + trClass + ' style="' + rowStyle + '">' + tds + '</tr>';
  }

  // b771dec6 Batch 5 (Finding 7): renderMergedRow — combines a phase-1 hardware (sensor) row
  // with its paired phase-2 sequence row into one visible <tr>. Presentation-only: does NOT
  // read/write anything the five build/compute functions produced beyond what renderRow already
  // reads; lineTotal is recomputed fresh here (hw.lineTotal + seq.lineTotal), never written back
  // to either row object, so buildComplianceRows/buildRecommendedRows/buildFullScopeRows/
  // _pricingComputeTotals/collectPricingEstimate remain byte-identical to their pre-Batch-5
  // output (verified by ce-totals-check, which fingerprints those functions' output, not the
  // DOM). Deliberately duplicates a small amount of column-rendering logic from renderRow above
  // instead of modifying it, per the plan's explicit scope ("Only the table-body HTML-assembly
  // loop... changes"; the five build functions AND renderRow itself were left untouched).
  function renderMergedRow(hwRow, seqRow, isBothMd, matchedRecRow, hiddenCols) {
    var hwToggleKey = hwRow._baseId || hwRow.id;
    var seqToggleKey = seqRow._baseId || seqRow.id;
    var hwOn = estimate.rowToggles[hwToggleKey] !== false;
    var seqOn = estimate.rowToggles[seqToggleKey] !== false;
    // b771dec6 5c: two toggles become one — the combined checkbox reads "on" only when BOTH
    // underlying rows are on; clicking it forces both to the same new value (see
    // _pricingToggleCombinedRow). Deliberate UX change, recorded in dashboardlogic.md.
    var combinedOn = hwOn && seqOn;
    var laborOverrides = estimate.laborOverrides || {};

    var cells = [];

    // col 0: single combined Include checkbox
    cells.push(
      '<input type="checkbox"' +
        (combinedOn ? ' checked' : '') +
        ' title="Sensor + blocking sequence — one control for both"' +
        ' onchange="_pricingToggleCombinedRow(\'' +
        projId +
        "','" +
        hwToggleKey +
        "','" +
        seqToggleKey +
        '\',this.checked)"' +
        ' style="cursor:pointer">',
    );

    // col 1: Building — Phase 5 (d284e714): clip overflow instead of forcing the table wider
    // than its declared column widths; title carries the untruncated value. Same measured
    // deviation as renderRow's col 1 above (display:inline-block + explicit max-width required —
    // plain overflow:hidden on an inline <span> is a no-op).
    cells.push(
      '<span style="font-size:11px;display:inline-block;vertical-align:middle;max-width:' +
        _pricingClipSpanMaxW(1) +
        'px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' +
        _escHtml(hwRow.building) +
        '">' +
        _escHtml(hwRow.building) +
        '</span>',
    );

    // col 2: Item — concatenated (5c: implementer's call = inline, keeps row height uniform
    // with every other row per the Batch 2d one-line convention; full text in title for the
    // case it truncates at narrow viewports). Phase 5: added overflow clipping to the span.
    var _combinedItemFull = hwRow.item + ' + ' + seqRow.item;
    cells.push(
      '<span style="font-size:11px;display:inline-block;vertical-align:middle;max-width:' +
        _pricingClipSpanMaxW(2) +
        'px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' +
        _escHtml(_combinedItemFull) +
        '">' +
        _escHtml(hwRow.item) +
        ' <span style="color:var(--text3)">+</span> ' +
        _escHtml(seqRow.item) +
        '</span>',
    );

    // col 3: Type — Phase 5: same clipping pattern
    var _combinedTypeFull = hwRow.type + ' + Sequence';
    cells.push(
      '<span style="font-size:10px;color:var(--text2);display:inline-block;vertical-align:middle;max-width:' +
        _pricingClipSpanMaxW(3) +
        'px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' +
        _escHtml(_combinedTypeFull) +
        '">' +
        _escHtml(_combinedTypeFull) +
        '</span>',
    );

    // col 4: Equipment — Phase 5: same clipping pattern
    var _combinedEquipFull = hwRow.equipment + ' \xb7 ' + seqRow.equipment;
    cells.push(
      '<span style="font-size:10px;color:var(--text2);display:inline-block;vertical-align:middle;max-width:' +
        _pricingClipSpanMaxW(4) +
        'px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' +
        _escHtml(_combinedEquipFull) +
        '">' +
        _escHtml(_combinedEquipFull) +
        '</span>',
    );

    // col 5: Qty — Phase 9 (13b52e14): two independently-editable inputs, one per underlying
    // qtyOverride key (hw's and seq's), same control/handler/storage as renderRow's standalone
    // Qty input above — never collapsed to one input even when the two values match, so the
    // display doesn't reintroduce the original ambiguity the next time they diverge.
    var _qtyOverridesM = estimate.qtyOverrides || {};
    var _hwQtyKey = hwToggleKey;
    var _seqQtyKey = seqToggleKey;
    var _hwQtyOverridden = _qtyOverridesM[_hwQtyKey] != null;
    var _seqQtyOverridden = _qtyOverridesM[_seqQtyKey] != null;
    function _mergedQtyInput(qty, key, isOverridden, label) {
      return (
        '<input type="number" min="1" step="1" value="' +
        qty +
        '"' +
        ' title="' +
        label +
        ' qty ' +
        (isOverridden
          ? '(overridden; default: auto-derived from equipment counts)'
          : '(auto-derived; edit to override)') +
        '"' +
        (isOverridden ? '' : ' class="ch-soft-input"') +
        ' style="width:32px;font-size:10px;padding:1px 2px;background:var(--s3);color:var(--text);border-radius:4px;text-align:right;font-variant-numeric:tabular-nums' +
        (isOverridden ? ';border:1px solid var(--accent)' : '') +
        '"' +
        ' onchange="_pricingQtyOverride(\'' +
        projId +
        "','" +
        key +
        '\',this.value)">' +
        (isOverridden
          ? '<button onclick="_pricingQtyReset(\'' +
            projId +
            "','" +
            key +
            '\')" title="Reset ' +
            label +
            ' qty to auto-derived"' +
            ' style="font-size:8px;padding:0 2px;background:var(--s4);color:var(--text2);border:1px solid var(--border);border-radius:3px;cursor:pointer;line-height:1.3">↺</button>'
          : '')
      );
    }
    cells.push(
      '<div style="display:flex;align-items:center;gap:2px;justify-content:flex-end" title="Sensor qty ' +
        hwRow.qty +
        ' / Sequence qty ' +
        seqRow.qty +
        '">' +
        _mergedQtyInput(hwRow.qty != null ? hwRow.qty : 0, _hwQtyKey, _hwQtyOverridden, 'Sensor') +
        '<span style="color:var(--text3);font-size:10px">/</span>' +
        _mergedQtyInput(seqRow.qty != null ? seqRow.qty : 0, _seqQtyKey, _seqQtyOverridden, 'Sequence') +
        '</div>',
    );

    // col 6: SKU — from the hardware row (sequence rows never have a SKU)
    var _skuContent = '';
    if (hwRow.ioOnly) {
      _skuContent = '<span style="color:var(--text3);font-size:10px">—</span>';
    } else if (!hwRow.sku) {
      _skuContent = '<span style="color:var(--warn);font-size:10px">Manual Price</span>';
    } else {
      var _optNote = hwRow.optimized
        ? '<span title="Optimizer: was ' +
          _escHtml(hwRow.optimizerOriginalSku || '') +
          '" style="color:var(--accent);margin-right:3px;font-size:10px">✓</span>'
        : '';
      _skuContent =
        (hwRow.engReview
          ? '<span title="Engineering review required" style="color:var(--warn);margin-right:3px;font-size:11px">⚠</span>'
          : '') +
        _optNote +
        '<span style="font-family:monospace;font-size:10px">' +
        _escHtml(hwRow.sku) +
        '</span>';
    }
    cells.push(_skuContent);

    // col 7: List — from the hardware row
    var _listContent =
      hwRow.ioOnly || !hasCatalog || hwRow.noSku
        ? '<span style="color:var(--text3);font-size:10px">—</span>'
        : hwRow.listPrice != null
          ? _pricingFmt(hwRow.listPrice)
          : '<span style="color:var(--text3)">—</span>';
    cells.push(_listContent);

    // col 8: Net — from the hardware row
    var _netContent =
      hwRow.ioOnly || !hasCatalog || hwRow.noSku
        ? '<span style="color:var(--text3);font-size:10px">—</span>'
        : hwRow.netPrice != null
          ? _pricingFmt(hwRow.netPrice)
          : '<span style="color:var(--text3)">—</span>';
    cells.push(_netContent);

    // col 9: Contract — hw's per-unit contract price, own cell (Phase 4 923ca9b/75827077: split
    // from the sequence's hours input, which now lives in its own Hours column below — no more
    // "+" glue text needed since price and hours are independent cells).
    var _hwContractText = hwRow.ioOnly ? '—' : hwRow.contractPrice != null ? _pricingFmt(hwRow.contractPrice) : '—';
    if (hwRow.sku && !hwRow.noSku && hasCatalog && catalog && !catalog[hwRow.sku]) {
      // SKU not in the price list: the same typed unit price box as renderRow (est.manualPrices), also when a sequence is paired with the part.
      _hwContractText = _pricingSkuManualPriceHTML(projId, hwToggleKey, estimate.manualPrices[hwToggleKey]);
    } else if (totals.rowShares && !hwRow.ioOnly && !hwRow.noSku && hwRow.phase === 1 && hasCatalog) {
      // Workbook mode: typed part price over the catalog price (same cell as renderRow).
      _hwContractText = _pricingPartPriceCellHTML(projId, hwToggleKey, hwRow, workbookPartPrices[hwToggleKey]);
    }
    cells.push(_hwContractText);

    // col 10: Hours — sequence's editable hours-override input (same control/onchange as
    // renderRow's phase-2 branch — labor-hour editing is preserved unchanged on the merged row),
    // now its own cell instead of glued to Contract with a "+".
    var _defaultHrs =
      COST_PER_SEQ_HOURS_DEFAULT[seqRow.seqKey] != null ? COST_PER_SEQ_HOURS_DEFAULT[seqRow.seqKey] : 2.0;
    var _currentHrs =
      laborOverrides[seqRow.seqKey] != null ? parseFloat(laborOverrides[seqRow.seqKey]) : seqRow.hrsPerUnit;
    var _hrsOverridden = laborOverrides[seqRow.seqKey] != null;
    var _hoursContent =
      '<div style="display:flex;align-items:center;gap:4px;justify-content:flex-end;white-space:nowrap">' +
      '<input type="number" min="0" step="0.25" value="' +
      _currentHrs +
      '"' +
      ' title="Hours per instance (default: ' +
      _defaultHrs +
      ')"' +
      (_hrsOverridden ? '' : ' class="ch-soft-input"') +
      ' style="width:44px;font-size:10px;padding:1px 3px;background:var(--s3);color:var(--text);border-radius:3px;text-align:right;font-variant-numeric:tabular-nums' +
      (_hrsOverridden ? ';border:1px solid var(--accent)' : '') +
      '"' +
      ' onchange="_pricingSeqHrsChange(\'' +
      projId +
      "','" +
      seqRow.seqKey +
      '\',this.value)">' +
      '<span style="font-size:9px;color:var(--text3)">hrs</span>' +
      (_hrsOverridden
        ? '<button onclick="_pricingSeqHrsReset(\'' +
          projId +
          "','" +
          seqRow.seqKey +
          '\')"' +
          ' title="Reset to default (' +
          _defaultHrs +
          ' hrs)"' +
          ' style="font-size:9px;padding:1px 3px;background:var(--s4);color:var(--text2);border:1px solid var(--border);border-radius:3px;cursor:pointer;line-height:1.2">↺</button>'
        : '') +
      '</div>';
    cells.push(_hoursContent);

    // col 11: Rate — cc78ac9e ("Rate column never built"): same read-only $/hr display as
    // renderRow's col 11, sourced from the sequence half of the pair (the merged row's Hours
    // cell edits seqRow.seqKey's hours, so the rate that applies to it is the same one).
    var _rateContent = '<span style="color:var(--text3)">—</span>';
    if (totals.rowShares) {
      _rateContent = ''; // workbook mode: the Rate column is hidden
    } else if (seqRow.phase === 2 && seqRow.seqKey) {
      var _mergedRowRate = cfg.hourlyRate || COST_LABOR_RATE_DEFAULT;
      _rateContent =
        '<span style="font-size:10px">' +
        _pricingFmt(_mergedRowRate) +
        '<span style="font-size:9px;color:var(--text3)">/hr</span></span>';
    }
    cells.push(_rateContent);

    // col 12: Line Total — hw.lineTotal + seq.lineTotal, computed fresh here every render
    // (5c: "never written back") — the underlying row objects and their lineTotal fields are
    // never mutated, so toggling this row on/off moves the grand total by exactly this combined
    // amount and back (footer total comes from _pricingComputeTotals summing the SAME unmerged
    // per-row lineTotal fields keyed by rowToggles, untouched by this function).
    var _combinedLineTotal = (hwRow.lineTotal || 0) + (seqRow.lineTotal || 0);
    if (totals.rowShares) {
      _combinedLineTotal =
        (totals.rowShares[hwRow._baseId || hwRow.id] || 0) + (totals.rowShares[seqRow._baseId || seqRow.id] || 0);
    }
    var _lineTotalContent =
      totals.rowShares && !combinedOn
        ? '<span style="color:var(--text3)">—</span>'
        : '<span' +
          (!combinedOn ? ' style="color:var(--text3)"' : '') +
          '>' +
          _pricingFmt(_combinedLineTotal) +
          '</span>';
    cells.push(_lineTotalContent);

    // cols 13, 14: estimated savings and payback of the item (its first row is the sequence row of this pair; once per item, see _pricingItemOfMergedRow)
    _itemSavingsTds(_pricingItemOfMergedRow(_itemByRowId, _mergedItemShownOn, hwRow, seqRow)).forEach(function (h) {
      cells.push(h);
    });

    // col 15: Impact — same rule as renderRow (Recommended tier phase-2 only), sourced from the
    // sequence half of the pair.
    var _impactCellContent = '';
    if (tier === 'recommended' && seqRow.savingsImpact) {
      _impactCellContent = _a36ImpactChip(seqRow);
    }
    cells.push(_impactCellContent);

    // col 14: Notes — combined tooltip (5d): sensor whyNeeded + sequence clientSummary, no info
    // lost. clientSummary/savingsRationale are read from the module-level SEQUENCE_SAVINGS_IMPACT
    // constant directly (not only from seqRow's own stamped fields, which buildRecommendedRows
    // only sets for the Recommended tier) so the combined tooltip carries the sequence's benefit
    // sentence on EVERY tier, not just Recommended.
    var _seqImpactDef = SEQUENCE_SAVINGS_IMPACT[seqRow.seqKey];
    var _seqSummaryText =
      seqRow.clientSummary ||
      seqRow.savingsRationale ||
      (_seqImpactDef && (_seqImpactDef.clientSummary || _seqImpactDef.savingsRationale)) ||
      '';
    var _hwWhy = hwRow.whyNeeded || '';
    var _combinedTooltipParts = [];
    if (_hwWhy) _combinedTooltipParts.push(_hwWhy + (hwRow.g36Section ? ' (' + hwRow.g36Section + ')' : ''));
    if (_seqSummaryText) _combinedTooltipParts.push(_seqSummaryText);
    var _combinedTooltip = _combinedTooltipParts.join(' \xb7 ');

    var _noteText12 = hwRow.note || '';
    if (hwRow.g36Section) _noteText12 += (_noteText12 ? ' \xb7 ' : '') + hwRow.g36Section;
    var _notePlaceholder = _noteText12 || 'Add note…';
    var _noteOverrides = estimate.noteOverrides || {};
    // Combined row shares ONE note-input, keyed by the hw row's toggle key by default (stable —
    // matches the "one control" pattern already used for the checkbox). 2b8edc03: that default
    // used to HIDE a pre-existing override stored under the sequence's key while merged (not
    // lost — just invisible/uneditable until unmerged). Fall back to the sequence's key only
    // when the hw key has no override of its own, so a sequence-side note is visible and
    // editable while merged too; edits keep writing to whichever key already had content, so
    // unmerging still shows the same value on the same row it always lived on.
    var _noteKey = _noteOverrides[hwToggleKey]
      ? hwToggleKey
      : _noteOverrides[seqToggleKey]
        ? seqToggleKey
        : hwToggleKey;
    var _noteOverrideVal = _noteOverrides[_noteKey] || '';
    var _noteTitleAttr = _combinedTooltip
      ? ' title="' + _escHtml(_noteText12 ? _noteText12 + ' \xb7 ' + _combinedTooltip : _combinedTooltip) + '"'
      : _noteText12
        ? ' title="' + _escHtml(_noteText12) + '"'
        : '';
    var _noteInputHTML =
      '<input type="text" value="' +
      _escHtml(_noteOverrideVal) +
      '" placeholder="' +
      _escHtml(_notePlaceholder) +
      '"' +
      _noteTitleAttr +
      ' style="width:100%;font-size:10px;padding:2px 4px;background:' +
      (_noteOverrideVal ? 'var(--s3)' : 'transparent') +
      ';color:var(--text);' +
      'border:1px solid ' +
      (_noteOverrideVal ? 'var(--accent)' : 'transparent') +
      ';border-radius:3px;box-sizing:border-box"' +
      ' onfocus="this.style.cssText+=\';background:var(--s3);border-color:var(--border)\'"' +
      " onblur=\"var v=this.value;this.style.background=v?'var(--s3)':'';this.style.borderColor=v?'var(--accent)':''\"" +
      ' onchange="_pricingNoteOverride(\'' +
      projId +
      "','" +
      _noteKey +
      '\',this.value)">';
    cells.push(_noteInputHTML);

    // Build TR — same column layout/CSS as renderRow
    var rowStyle = !combinedOn ? 'font-style:italic;' : '';
    var tds = '';
    cells.forEach(function (cellContent, ci) {
      if (hiddenCols.indexOf(ci) !== -1) return;
      var isNotesCol = ci === 16;
      var isImpactCol = ci === 15;
      var tdStyle = isNotesCol
        ? 'overflow:hidden;padding:5px 8px;border-right:1px solid var(--border2);border-bottom:1px solid var(--border2);vertical-align:top;'
        : 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:5px 8px;border-right:1px solid var(--border2);border-bottom:1px solid var(--border2);';
      if (ci === 0) tdStyle += 'text-align:center;width:36px;border-right:1px solid var(--border2);';
      else if (ci === 5 || ci === 7 || ci === 8 || ci === 9 || ci === 10 || ci === 11 || ci === 12 || ci === 13 || ci === 14)
        tdStyle += 'text-align:right;font-variant-numeric:tabular-nums;';
      else if (isImpactCol) tdStyle += 'text-align:center;vertical-align:middle;';
      var cls = ci === 0 || ci === 1 ? ' class="ch-frozen"' : '';
      tds += '<td' + cls + ' style="' + tdStyle + '">' + cellContent + '</td>';
    });

    if (isBothMd) {
      var recLt = _pricingBothRecAmount(matchedRecRow, recTotals);
      if (hiddenCols.indexOf(-1) === -1) {
        tds +=
          '<td style="text-align:right;font-variant-numeric:tabular-nums;font-size:11px;padding:5px 8px;border-left:2px solid var(--border2);border-bottom:1px solid var(--border);color:var(--accent)">' +
          (recLt !== null ? _pricingFmt(recLt) : '<span style="color:var(--text3)">—</span>') +
          '</td>';
      }
    }

    return (
      '<tr class="ch-tbl-row-merged" data-merged-hw="' +
      _escHtml(hwRow.id) +
      '" data-merged-seq="' +
      _escHtml(seqRow.id) +
      '" style="' +
      rowStyle +
      '">' +
      tds +
      '</tr>'
    );
  }

  // ── 9. Build table body HTML
  var tableBodyHTML = '';
  if (filteredRows.length === 0) {
    tableBodyHTML =
      '<tr><td colspan="' +
      visibleColSpan +
      '" style="text-align:center;padding:40px;color:var(--text3);font-size:13px">' +
      (tier === 'recommended' && _pricingRecommendedNoneNow(baseRows, _pricingNotRecommendedCache[projId])
        ? 'No work is in Recommended now (see the list above).'
        : 'No compliance gaps found. Run the Equipment Matrix audit first.') +
      '</td></tr>';
  } else if (tier === 'recommended' && _rowSortMode === 'equipment') {
    // 979fd1af "Best equipment return first": flat ranked list across ALL buildings by
    // savings-per-cost (same ratio as the 'building' mode / the removed Batch 2c default) —
    // no per-building grouping or subtotal header rows in this mode (subtotals only make sense
    // grouped; Building stays a visible column on every row, same as always). Standalone
    // hardware-only rows (no blocking sequence) sink to the bottom — see _pricingEquipRowScore.
    var _flatItems = [];
    buildings.forEach(function (bName) {
      var bRows = filteredRows.filter(function (r) {
        return r.building === bName;
      });
      var hw = bRows.filter(function (r) {
        return r.phase === 1;
      });
      var lb = bRows.filter(function (r) {
        return r.phase === 2;
      });
      if (sortState.col != null && sortState.dir) {
        hw = _pricingSortRows(hw, sortState.col, sortState.dir);
        lb = _pricingSortRows(lb, sortState.col, sortState.dir);
      }
      var _pairs = _pricingPairHwSeq(hw, lb);
      var claimedSeqIds = _pairs.claimedSeqIds;
      var pairedSeqByHwId = _pairs.pairedSeqByHwId;

      hw.forEach(function (row) {
        var matchedRec = null;
        if (isBothMode) {
          var base = row.id.replace(/^hw_/, '').replace(/_\d+$/, '');
          matchedRec = recRowIdxByBase[base] || null;
        }
        var pairedSeq = pairedSeqByHwId[row.id];
        if (pairedSeq) {
          _flatItems.push({
            score: _pricingEquipRowScore(pairedSeq),
            hwGroup: pairedSeq._hwGroup, // 2026-07-28 (fix/roi-no-hardware-first-per-unit)
            html: renderMergedRow(row, pairedSeq, isBothMode, matchedRec, hidden),
          });
        } else {
          // A standalone (unpaired) hardware row IS the hardware install — always the 'gap'
          // side regardless of _hwGroup (which this row type never carries; see the fallback
          // below), same as the merged/lb cases.
          _flatItems.push({
            score: _pricingEquipRowScore(row),
            hwGroup: 'gap',
            html: renderRow(row, isBothMode, matchedRec, hidden),
          });
        }
      });
      lb.forEach(function (row) {
        if (claimedSeqIds[row.id]) return; // already rendered combined with its paired hw row
        _flatItems.push({
          score: _pricingEquipRowScore(row),
          hwGroup: row._hwGroup,
          html: renderRow(row, isBothMode, null, hidden),
        });
      });
    });
    // 2026-07-28 (fix/roi-no-hardware-first-per-unit) — same primary/secondary discipline as
    // _pricingSortRecommendedRows/_pricingSortUnitsByScore: no-hardware-required rows first
    // (hwGroup 'ready'), ROI score as the secondary/tie-break within each group. Missing hwGroup
    // (standalone hw rows, defensive fallback) treated as needing hardware, never as the easy case.
    _flatItems.sort(function (a, b) {
      var aHw = a.hwGroup === 'ready' ? 0 : 1;
      var bHw = b.hwGroup === 'ready' ? 0 : 1;
      if (aHw !== bHw) return aHw - bHw;
      return b.score - a.score;
    });
    tableBodyHTML = _flatItems
      .map(function (it) {
        return it.html;
      })
      .join('');
  } else {
    buildings.forEach(function (bName) {
      var bRows = filteredRows.filter(function (r) {
        return r.building === bName;
      });
      var hw = bRows.filter(function (r) {
        return r.phase === 1;
      });
      var lb = bRows.filter(function (r) {
        return r.phase === 2;
      });

      // Sort within each phase group
      if (sortState.col != null && sortState.dir) {
        hw = _pricingSortRows(hw, sortState.col, sortState.dir);
        lb = _pricingSortRows(lb, sortState.col, sortState.dir);
      }

      // Phase 6 (5ff6c401, cost-estimate-ux-2026-07-06): the building group-header <tr>
      // (building name + subtotal, "— $X est.") that used to render here is REMOVED — the data
      // table now renders buildings' rows back-to-back with no divider row. Building totals then
      // moved to a "Summary" sub-tab (_pricingRenderSummaryTab), which was ITSELF removed
      // 2026-07-22 per Matt's explicit request ("gives no information") — there is no per-building
      // dollar breakdown anywhere in this tool anymore by design; only the condensed-view's
      // per-item "Buildings" COUNT column (_pricingComputeCondensedRows) shows building context.
      // The bHw1/bLab2/bTotal/recBTotal calc that used to feed this <tr> is not needed here
      // (nothing else in this scope reads those vars — verified by grep before removal).
      //
      // b771dec6 5a/5b (Finding 7): Phase divider rows removed — hardware sensors and their
      // blocking sequences now render as merged same-row lines where paired, in a single
      // building group (no more "Phase 1 — Hardware" / "Phase 2 — Programming Labor" dividers).
      // Each phase-1 hw row is claimed by AT MOST one phase-2 seq row (first match wins,
      // in current sort order); sequences with no blocking sensors, or whose blocking sensors
      // are absent/already claimed, render standalone exactly as before.
      // 0ae36950: factored into _pricingPairHwSeq so the 'equipment' flat-sort mode below
      // shares this exact pairing logic instead of a second drifting copy.
      var _pairs = _pricingPairHwSeq(hw, lb);
      var claimedSeqIds = _pairs.claimedSeqIds;
      var pairedSeqByHwId = _pairs.pairedSeqByHwId;

      if (hw.length > 0) {
        hw.forEach(function (row) {
          var matchedRec = null;
          if (isBothMode) {
            var base = row.id.replace(/^hw_/, '').replace(/_\d+$/, '');
            matchedRec = recRowIdxByBase[base] || null;
          }
          var pairedSeq = pairedSeqByHwId[row.id];
          if (pairedSeq) {
            tableBodyHTML += renderMergedRow(row, pairedSeq, isBothMode, matchedRec, hidden);
          } else {
            tableBodyHTML += renderRow(row, isBothMode, matchedRec, hidden);
          }
        });
      }

      if (lb.length > 0) {
        lb.forEach(function (row) {
          if (claimedSeqIds[row.id]) return; // already rendered combined with its paired hw row
          tableBodyHTML += renderRow(row, isBothMode, null, hidden);
        });
      }
    });
  }

  // ── 10. Footer
  // Phase 3 (32521b08, cost-estimate-ux-2026-07-06): Tier: label moved to the FRONT of the
  // footer row (was last, easy to miss per the investigation) so it's the first thing read in
  // every tier, before the Phase1/Phase2/Total figures — same field-order rule applies to both
  // the isBothMode (Compare) and else (single-tier) branches below since this sits before the
  // branch split.
  var recTierLabel = tier === 'recommended' ? 'Recommended' : 'Compliance';
  // 45ceb14f: extracted to _pricingTierLabelHTML (byte-identical output) so
  // _pricingRefreshFooter's partial-refresh path can render the same Tier label without a
  // second copy of this ternary. recTierLabel above is pre-existing/unused — left as-is,
  // out of scope for this fix.
  var _tierLabelHTML = _pricingTierLabelHTML(tier);
  var footerParts = [
    '<div class="ch-panel-footer" style="display:flex;flex-wrap:wrap;gap:10px 20px;align-items:center;padding:10px 14px;background:var(--s1);border-top:2px solid var(--border2);flex-shrink:0">',
    _tierLabelHTML,
    '<span style="color:var(--text)">|</span>',
  ];

  if (isBothMode && recTotals) {
    var _hwPending = '<span style="color:var(--text3);font-size:11px;font-weight:400">CSV needed</span>';
    footerParts.push(
      '<span style="font-size:11px;font-weight:700;color:var(--text2)">Compliance — Hardware: </span>',
      '<span style="font-size:12px;font-weight:700;font-variant-numeric:tabular-nums">' +
        (totals.noCatalog ? _hwPending : totals.grand !== null ? _pricingFmt(totals.phase1) : '—') +
        '</span>',
      '<span style="font-size:11px;font-weight:700;color:var(--text2)">Programming: </span>',
      '<span style="font-size:12px;font-weight:700;font-variant-numeric:tabular-nums">' +
        (totals.grand !== null ? _pricingFmt(totals.phase2) : '—') +
        '</span>',
      '<span style="color:var(--text)">|</span>',
      '<span style="font-size:11px;font-weight:700;color:var(--text2)">Recommended — Hardware: </span>',
      '<span style="font-size:12px;font-weight:700;font-variant-numeric:tabular-nums;color:var(--accent)">' +
        (recTotals.noCatalog ? _hwPending : recTotals.grand !== null ? _pricingFmt(recTotals.phase1) : '—') +
        '</span>',
      '<span style="font-size:11px;font-weight:700;color:var(--text2)">Programming: </span>',
      '<span style="font-size:12px;font-weight:700;font-variant-numeric:tabular-nums;color:var(--accent)">' +
        (recTotals.grand !== null ? _pricingFmt(recTotals.phase2) : '—') +
        '</span>',
    );
  } else {
    footerParts.push(
      '<span style="font-size:12px;font-weight:700;color:var(--text2)">Phase 1 Hardware:</span>',
      '<span style="font-size:13px;font-weight:700;color:var(--text);font-variant-numeric:tabular-nums">' +
        (totals.noCatalog
          ? '<span style="color:var(--text3);font-size:11px;font-weight:400">Import pricing CSV</span>'
          : totals.grand !== null
            ? _pricingFmt(totals.phase1)
            : '—') +
        '</span>',
      '<span style="font-size:12px;font-weight:700;color:var(--text2)">Phase 2 Programming:</span>',
      '<span style="font-size:13px;font-weight:700;color:var(--text);font-variant-numeric:tabular-nums">' +
        (totals.grand !== null ? _pricingFmt(totals.phase2) : '—') +
        '</span>',
    );
  }

  if (filterBldg) {
    footerParts.push(
      '<span style="font-size:11px;color:var(--accent);font-weight:600">Filter: ' + _escHtml(filterBldg) + '</span>',
    );
  }

  var _p4CaveatParts = [];
  if (totals.noCatalog) _p4CaveatParts.push('Hardware pending — import pricing CSV to see full estimate');
  if (totals.pendingPriceCount > 0) _p4CaveatParts.push(totals.pendingPriceCount + ' item(s) pending price (excluded)');
  if (totals.engReviewCount > 0) _p4CaveatParts.push(totals.engReviewCount + ' eng-review');
  _p4CaveatParts.push('Basis: ' + (cfg.priceBasis || 'contract'));

  footerParts.push(
    '<span style="flex:1"></span>',
    '<span style="font-size:11px;color:var(--text3)">' + totals.included + ' of ' + totals.total + ' items</span>',
    '<span style="font-size:11px;color:var(--text3)">' + _p4CaveatParts.join(' · ') + '</span>',
  );
  // (Tier: label now rendered at the front of footerParts, see Phase 3 comment above.)

  // Savings line: read from the Energy Savings matrix (single owner), never computed here.
  footerParts.push(
    _pricingSavingsLineHTML(projId, {
      est: _optEst,
      tier: tier === 'both' ? 'recommended' : tier,
    }),
  );

  // b771dec6 3b: M&V disclaimer moved from here into the Top ROI card
  // (see _pricingTopRoiCallout's `showDisclaimer` param / call site below).

  // 174ad49a Phase 2: budget-vs-total indicator — Compliance/Full-Scope only as of 2026-07-28
  // (fix/pricing-phases-and-sensor-hours, backlog 8d7911c1). This used to also compare the
  // Recommended tier's total against the program-wide net-of-labor ceiling (the same ceiling
  // buildRecommendedRows used to cap membership against) — that ceiling is REMOVED (Recommended
  // now schedules its full, unbounded scope across as many ROI-ordered phases as it takes,
  // indefinitely), so comparing an ever-growing indefinite total against a bounded near-term
  // figure would always read "OVER budget" and is no longer a meaningful signal — see the phased
  // Implementation Timeline table instead, which shows exactly what fits each real period. Kept
  // for Compliance/Full-Scope, which remain genuine one-time capital-project totals a budget
  // ceiling comparison still makes sense for.
  var _budgetForFooter = _pricingGetBudget(projId);
  var _budgetCompareTotal = tier === 'recommended' || isBothMode ? null : totals.grand;
  footerParts.push(
    _pricingBudgetVsTotalHTML(_budgetForFooter, _budgetCompareTotal, isBothMode ? 'vs Recommended' : '', null),
  );

  footerParts.push('</div>');
  var footerHTML = footerParts.join('');

  // ── 11. Build table header HTML with sort labels + resize handles + gear icon
  var widths = _pricingGetColWidths(projId);
  var sSt = _pricingSortState[projId] || { col: null, dir: null };

  function thStyle(ci, extraStyle) {
    // 0ae36950: fall back to the column's declared minWidth as the explicit default width
    // when the user hasn't drag-resized (widths[ci] falsy). Previously an unset width meant
    // NO width style at all, so auto table-layout sized each column to its own render's
    // content (different rows/content per tier), producing different widths for the same
    // logical column across Compliance/Recommended/Full-Scope (b771dec6 column-width-invest).
    // Explicit per-column defaults make shared columns pixel-identical across tiers at a
    // given viewport, while drag-resize (widths[ci] truthy) still always wins.
    var col = PRICING_TBL_COLS[ci];
    var w = widths[ci] || (col ? col.minWidth : null);
    var wStyle = w ? 'width:' + w + 'px;min-width:' + w + 'px;' : '';
    return (
      'background:var(--s1);color:var(--text2);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;padding:8px 6px 8px 10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;position:sticky;top:0;user-select:none;border-right:1px solid var(--border);border-bottom:2px solid var(--border2);' +
      wStyle +
      (extraStyle || '')
    );
  }

  function sortIndicator(ci) {
    if (sSt.col !== ci) return '';
    return sSt.dir === 'asc' ? ' ▲' : ' ▼';
  }

  function buildTH(ci, extraStyle, frozen) {
    var col = PRICING_TBL_COLS[ci];
    if (!col) return '';
    if (hidden.indexOf(ci) !== -1) return ''; // skip hidden

    var frozenStyle = '';
    if (frozen) {
      frozenStyle = 'position:sticky;top:0;';
      if (ci === 0) frozenStyle += 'left:0;z-index:12;';
      else if (ci === 1) frozenStyle += 'left:' + (widths[0] || PRICING_TBL_COLS[0].minWidth) + 'px;z-index:12;';
    } else {
      frozenStyle = 'z-index:11;';
    }

    // col 12 (Line Total) label shows active basis in parens, e.g. "Line Total (Contract)"
    var colLabel = col.label;
    if (ci === 12) {
      var basisLabels = { contract: 'Contract', net: 'Net', list: 'List' };
      colLabel = 'Total (' + (basisLabels[cfg.priceBasis] || 'Contract') + ')';
    }

    var labelHTML;
    if (ci === 0) {
      // col 0 (Incl): header-level select-all checkbox replaces the "INCL" text label
      var _allOn =
        filteredRows.length > 0 &&
        filteredRows.every(function (r) {
          return estimate.rowToggles[r._baseId || r.id] !== false;
        });
      labelHTML =
        '<input type="checkbox"' +
        (_allOn ? ' checked' : '') +
        ' onclick="event.stopPropagation();_pricingToggleAllRows(\'' +
        projId +
        '\',this.checked)" title="Select/deselect all rows" style="cursor:pointer;vertical-align:middle">';
    } else {
      labelHTML = col.noSort
        ? '<span style="pointer-events:none">' + colLabel + '</span>'
        : '<span class="ch-sort-label" style="cursor:pointer">' + colLabel + sortIndicator(ci) + '</span>';
    }

    var resizeHandle =
      ci < PRICING_TBL_COLS.length - 1
        ? '<div class="ch-col-resize-handle" style="position:absolute;right:0;top:0;bottom:0;width:6px;cursor:col-resize;background:transparent;z-index:1"></div>'
        : '';

    // b771dec6 3a: gear icon removed from the header — column visibility now lives in
    // the "⚙ Table Settings" toolbar popover alongside pricing config (see
    // _pricingOpenSettingsPopover). Documented exception recorded in ui-standards.md.

    // data-col-idx carries the PRICING_TBL_COLS index so sort/resize handlers can
    // find the correct column even when some columns are hidden (fixing defect B2).
    return (
      '<th' +
      (frozen ? ' class="ch-frozen"' : '') +
      ' data-col-idx="' +
      ci +
      '"' +
      ' style="position:relative;' +
      thStyle(ci, frozenStyle) +
      '">' +
      labelHTML +
      resizeHandle +
      '</th>'
    );
  }

  // Build each visible TH
  var headerCols = '';
  PRICING_TBL_COLS.forEach(function (col, ci) {
    if (hidden.indexOf(ci) !== -1) return;
    var isFrozen = ci <= 1;
    headerCols += buildTH(ci, null, isFrozen);
  });
  // Both mode extra header
  var extraRecHeader = isBothMode
    ? '<th style="background:var(--s1);color:var(--accent);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;padding:8px 10px;white-space:nowrap;position:sticky;top:0;z-index:11;text-align:right;border-left:2px solid var(--border2);border-bottom:2px solid var(--border2)">Rec. Total</th>'
    : '';

  // Phase 5 (d284e714): the old hardcoded `min-width:1006px` predated the Hours column (Phase 4)
  // and other column widenings, so it drifted out of sync with the real column-width sum. Compute
  // it live from PRICING_TBL_COLS + the current hidden-cols set so it can never drift again when
  // columns change.
  var _tblMinWidth = PRICING_TBL_COLS.reduce(function (sum, col, ci) {
    return sum + (hidden.indexOf(ci) !== -1 ? 0 : col.minWidth);
  }, 0);

  // ── 12. Assemble full panel
  // Top-ROI callout (Recommended + Both tiers, item d60f455f)
  // In Both mode, feed recRows (recommended rows carry savingsImpact); baseRows in Both = compliance rows.
  var topRoiCallout = '';
  if (tier === 'recommended' || tier === 'both') {
    var _allRecRows = tier === 'both' ? recRows || [] : baseRows;
    // M&V disclaimer shows only when the Energy Savings matrix holds a savings total.
    topRoiCallout = _pricingTopRoiCallout(projId, _allRecRows, getProjMatrixSavingsTotal(projId) !== null);
  }

  // Recommended tier: budget-state prompt + "no substitutions" notice + empty-state guard
  // c82cc354 REV 2 (Step 2c/Step 3): Recommended is now DYNAMIC and budget-driven, not a
  // static high/med-high/med subset of Compliance — the copy below reflects that.
  var recNoSubsNotice = '';
  if (tier === 'recommended') {
    var _recBudget = _pricingGetBudget(projId);
    var _recBudgetComp = _pricingComputeBudgetTotal(_recBudget);
    var _recHasBudget = !!(_recBudgetComp && _recBudget.mode === 'recurring');

    // No-budget plain-language prompt (Matt's exact-intent copy, Step 2c) — shown whenever the
    // tier is running on the HIGH-impact-only fallback (no recurring budget entered/valid).
    var recBudgetPrompt = '';
    if (!_recHasBudget) {
      recBudgetPrompt =
        '<div style="margin:8px 14px 0;padding:8px 12px;background:var(--s3);border:1px solid var(--border);' +
        'border-left:3px solid var(--accent);border-radius:4px;font-size:11px;color:var(--text2);line-height:1.5">' +
        'Showing the highest-impact measures only. Enter the client’s budget (Table Settings → Budget) ' +
        'to tailor this tier to what they can spend.' +
        '</div>';
    }

    // Empty-state: filter removed all rows (no budget-fit units at all — e.g. a ceiling too
    // small to fit even the cheapest measure, or no HIGH-impact measures exist for this project).
    var _recNotNow = _pricingNotRecommendedCache[projId] || [];
    if (_pricingRecommendedNoneNow(baseRows, _recNotNow)) {
      // Every item is over the payback limit (Matt 2026-11-19): one line and the list of the items left out, never an empty table.
      recNoSubsNotice =
        '<div style="margin:8px 14px 0;padding:8px 12px;background:var(--s3);border:1px solid var(--border);' +
        'border-left:3px solid var(--accent);border-radius:4px;font-size:11px;color:var(--text2);line-height:1.5">' +
        '<strong style="color:var(--text)">' + _escHtml(_pricingRecommendedNoneText()) + '</strong>' +
        '<table style="margin-top:6px;border-collapse:collapse;font-size:11px"><thead><tr>' +
        '<th style="text-align:left;padding:3px 10px;border:1px solid var(--border);background:var(--s1)">Item</th>' +
        '<th style="text-align:left;padding:3px 10px;border:1px solid var(--border);background:var(--s1)">Building</th>' +
        '<th style="text-align:right;padding:3px 10px;border:1px solid var(--border);background:var(--s1)">Estimated payback (years)</th></tr></thead><tbody>' +
        _recNotNow
          .map(function (x) {
            return (
              '<tr><td style="padding:3px 10px;border:1px solid var(--border)">' + _escHtml(x.label || x.key) + '</td>' +
              '<td style="padding:3px 10px;border:1px solid var(--border)">' + _escHtml(x.building || '') + '</td>' +
              '<td style="padding:3px 10px;border:1px solid var(--border);text-align:right">' +
              (x.years ? Math.round(x.years) : '') + '</td></tr>'
            );
          })
          .join('') +
        '</tbody></table></div>';
    } else if (filteredRows.length === 0) {
      recNoSubsNotice =
        recBudgetPrompt +
        '<div style="margin:8px 14px 0;padding:8px 12px;background:var(--s3);border:1px solid var(--border);' +
        'border-left:3px solid var(--accent);border-radius:4px;font-size:11px;color:var(--text2);line-height:1.5">' +
        '<strong style="color:var(--text)">No measures fit this tier</strong> — ' +
        (_recHasBudget
          ? 'no measure (with its required hardware) fits inside the current budget ceiling. Raise the budget or term to include measures.'
          : 'this project has no HIGH-impact measures identified. Enter the client’s budget to include lower-impact measures instead.') +
        ' Switch to Compliance or Full Scope to view required/complete scope.' +
        '</div>';
    } else {
      var _optStats = _pricingOptimizerStats[projId];
      var _subCount = _optStats ? _optStats.subCount : 0;
      var _subsNotice = '';
      if (_subCount === 0) {
        _subsNotice =
          '<div style="margin:8px 14px 0;padding:8px 12px;background:var(--s3);border:1px solid var(--border);' +
          'border-left:3px solid var(--accent);border-radius:4px;font-size:11px;color:var(--text2);line-height:1.5">' +
          '<strong style="color:var(--text)">No lower-cost substitutions found</strong> — ' +
          (hasCatalog
            ? 'the imported catalog contains no cheaper qualifying alternatives for the hardware in this project. '
            : 'no pricing catalog is loaded, so the optimizer could not search for alternatives. ' +
              'Import a pricing CSV to enable substitution analysis. ') +
          '<br><span style="color:var(--text3)">' +
          'Recommended is a budget-fit ranked selection of measures (not a fixed subset of Compliance). ' +
          'FDD Reporting add-on is in Full Scope tier.' +
          '</span>' +
          '</div>';
      }
      recNoSubsNotice = recBudgetPrompt + _subsNotice;
    }
  }

  // 2026-07-22: Monthly labor breakdown — same silent-until-configured convention as the rest of
  // the Monthly Service Agreement feature (returns '' until budget.amount is set). Placed as its
  // own flex-shrink:0 sibling after the footer, its own bounded-height scroll region (max-height:
  // 240px inside _pricingLaborBreakdownHTML), same documented multi-zone-scroll pattern already
  // used by the Top ROI card (ui-standards.md "Cost Estimate tab — Top ROI card + pricing table").
  var laborBreakdownHTML = _pricingLaborBreakdownHTML(projId);

  // Task 2 (2026-07-22): Recommended-tier-only phased implementation timeline (Aug-Dec 2026 /
  // CY2027 / CY2028). Same silent-until-priced convention as the labor breakdown above — renders
  // '' until the Recommended tier has at least one priced row. Not shown for 'both' (Compare) —
  // that view is about comparing tiers side-by-side, not planning one tier's rollout.
  var timelineHTML = tier === 'recommended' ? _pricingRecommendedTimelineHTML(projId) : '';

  // 2026-07-22 fix: laborBreakdownHTML + timelineHTML were each individually flex-shrink:0
  // siblings under the fixed-height, overflow:hidden `.ch-panel` — stacking BOTH (a project with
  // real sequences/budget AND a priced Recommended tier) could push their combined height past
  // whatever slack remained after the toolbar/table/footer, silently CLIPPING the bottom of the
  // timeline table with no way to scroll to it (verified: `.ch-panel` scrollHeight 959 vs
  // clientHeight 815 before this fix). Wrapping both in one flex:1/min-height:0/overflow:auto
  // container — a sibling of `.ch-panel-body` (also flex:1, with its own min-height:220 floor
  // that wins first) — means this combined "extra info" region absorbs whatever slack is left and
  // scrolls internally if it doesn't fit, instead of anything above it being invisibly cut off.
  // Each table's own bounded max-height/scroll (240px / 220px) is unchanged.
  var optionalZoneCo2HTML = _pricingOptionalZoneCo2HTML(projId, optionalZoneCo2Rows, _tierSplit.remainder, _pricingTierKeyOf(tier)) + _pricingOptionalSensorReplacementHTML(projId);
  var extraInfoHTML =
    optionalZoneCo2HTML || laborBreakdownHTML || timelineHTML
      ? '<div style="flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column">' +
        optionalZoneCo2HTML +
        laborBreakdownHTML +
        timelineHTML +
        '</div>'
      : '';

  el.innerHTML = [
    '<div class="ch-panel" style="display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden;height:100%">',
    toolbarHTML,
    topRoiCallout,
    recNoSubsNotice,
    '<div class="ch-panel-body" style="flex:1;min-height:220px;display:flex;flex-direction:column;overflow:hidden">',
    '<div class="ch-tbl-outer" style="margin:0;flex:1;min-height:220px;display:flex;flex-direction:column;overflow:hidden">',
    '<div class="ch-tbl-scroll" style="flex:1;min-height:220px;overflow:auto;border:1px solid var(--border);border-radius:6px">',
    // 0ae36950: dropped `width:100%` — with per-column default widths now always set (see
    // thStyle), a table wider than the sum of its own column widths (any viewport past ~1280px)
    // was being stretched by width:100% to fill the scroll container, and CSS auto table-layout
    // redistributes that extra width proportionally across ALL columns by their existing width
    // share. Recommended has one more column (Impact) than Compliance/Full-Scope, so its total
    // specified width differs, and the SAME shared column rendered at a different absolute px
    // width per tier at wide viewports even though thStyle gives them identical explicit widths.
    // Dropping width:100% makes the table render at its natural (column-sum) width in every case
    // — extra container space just shows as blank space to the right inside .ch-tbl-scroll,
    // which already provides the horizontal scrollbar for narrower viewports.
    '<table class="ch-tbl" style="border-collapse:separate;border-spacing:0;min-width:' + _tblMinWidth + 'px">',
    '<thead><tr>',
    headerCols,
    extraRecHeader,
    '</tr></thead>',
    '<tbody id="pricing-tbody-' + projId + '">',
    tableBodyHTML,
    '</tbody>',
    '</table>',
    '</div>',
    '</div>',
    '</div>',
    '<div id="pricing-footer-' + projId + '">',
    footerHTML,
    '</div>',
    extraInfoHTML,
    '</div>',
  ].join('');
  // Audit Estimate section append lives in the post-hoc initCostEstimateTab wrapper below
  // (search "feat/audit-estimate-proposal") — it must run regardless of which render branch
  // this function takes (this full path, OR the earlier `_condensedOn` early return above,
  // which is the DEFAULT for Compliance/Full Scope tiers and never reaches this line).

  // ── 13. Post-render: apply saved widths, attach handlers, update sticky offsets
  setTimeout(function () {
    _pricingApplyColWidths(projId);
    _pricingUpdateStickyOffsets(projId);
    _pricingAttachResizeHandlers(projId);
    _pricingAttachSortHandlers(projId);
  }, 0);
};

/* ── Estimate type (2026-10-01) ─────────────────────────────────────────────────────────────
   The Cost Estimate tab shows ONE kind of estimate at a time, chosen by the "Estimate type"
   select at the top left: 'bas' (BAS Audit), 'full' (Full Facility Audit) or 'retrofit'
   (Material / Programming / Install pricing tiers). Rendering only: hiding a type never changes
   any computed total, saved data, or proposal output of another type.
   Saved per project in en_pricing_est_type_<projId> (en_pricing_ prefix, so it syncs). Nothing
   is written until the user changes the select. Unset default: 'retrofit' when the project
   already has saved retrofit pricing state (en_pricing_estimate_<projId>: tier, row toggles,
   overrides, condensed view; or en_pricing_budget_<projId>), else 'bas'.            */
var PRICING_EST_TYPES = [
  { key: 'bas', label: 'BAS Audit' },
  { key: 'full', label: 'Full Facility Audit' },
  { key: 'retrofit', label: 'Retrofit (Material / Programming / Install)' },
];
function _pricingGetEstimateType(projId) {
  try {
    var v = sget('en_pricing_est_type_' + projId, null);
    if (v === 'bas' || v === 'full' || v === 'retrofit') return v;
    var hasRetrofit = sget('en_pricing_estimate_' + projId, null) || sget('en_pricing_budget_' + projId, null);
    return hasRetrofit ? 'retrofit' : 'bas';
  } catch (e) {
    return 'bas';
  }
}
function _pricingSetEstimateType(projId, type) {
  try {
    var p = sset('en_pricing_est_type_' + projId, type);
    if (p && p.catch) p.catch(function () {});
  } catch (e) {
    /* storage unavailable — choice not saved */
  }
  initCostEstimateTab(projId);
}
function _pricingEstimateTypeBarHTML(projId, type) {
  var wbSet = _pricingWorkbookSettings(projId);
  // Rate chip: Hourly method only (the workbook prices labor by role). The method switch comes
  // first so it keeps its place in both modes.
  var rateBtn = '';
  if (type !== 'retrofit' && !wbSet) {
    // Audits use the same labor rate as the retrofit estimate (auditEstGetHourlyRate), so the
    // rate chip stays visible here; the retrofit-only controls (pricing import, Table Settings,
    // Legend, Budget, tier, building filter, sort, Hardware & Install) are not rendered.
    rateBtn =
      '<button class="btn btn-ghost btn-sm" onclick="_pricingOpenRatePopover(\'' +
      projId +
      '\',this)" title="Labor rate — the $ per hour used by the Hourly audit method and the retrofit estimate" style="cursor:pointer">Rate: ' +
      _pricingFmt(_pricingGetConfig().hourlyRate || COST_LABOR_RATE_DEFAULT) +
      '/hr</button>';
  }
  var switchHTML = typeof auditEstMethodSwitchHTML === 'function' ? auditEstMethodSwitchHTML(projId, type) : '';
  return (
    (typeof AUDIT_EST_TABLE_CSS === 'string' && type === 'retrofit' ? AUDIT_EST_TABLE_CSS : '') +
    '<div id="estTypeBar-' +
    projId +
    '" style="flex-shrink:0;padding:10px 14px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:var(--s1);border-bottom:1px solid var(--border2)">' +
    '<label style="font-size:11px;color:var(--text2);display:flex;align-items:center;gap:4px">Estimate type:' +
    '<select id="estTypeSelect-' +
    projId +
    '" onchange="_pricingSetEstimateType(\'' +
    projId +
    '\',this.value)" style="font-size:11px;padding:2px 6px;background:var(--s3);color:var(--text);border:1px solid var(--border);border-radius:4px">' +
    PRICING_EST_TYPES.map(function (t) {
      return '<option value="' + t.key + '"' + (t.key === type ? ' selected' : '') + '>' + t.label + '</option>';
    }).join('') +
    '</select></label>' +
    switchHTML +
    rateBtn +
    _pricingImportStatusHTML(projId) +
    (type === 'retrofit'
      ? '<button type="button" class="btn btn-ghost btn-sm" id="estExportExcel-' +
        projId +
        '" onclick="pricingExportExcel(\'' +
        projId +
        '\')"' +
        (wbSet ? '' : ' disabled') +
        ' title="' +
        (wbSet
          ? 'Download this estimate as an Excel file, one sheet set per tier'
          : 'Switch to the Workbook method to export') +
        '" style="cursor:' +
        (wbSet ? 'pointer' : 'not-allowed') +
        '">Export to Excel</button>' +
        (wbSet && _pricingBldgFilter[projId]
          ? '<span id="estExportNote-' +
            projId +
            '" title="The Excel file always holds the whole estimate, not only the building chosen in the filter" style="font-size:11px;color:var(--text2)">Exports all buildings</span>'
          : '')
      : '') +
    '</div>' +
    _pricingPriceListPanelHTML(projId) +
    (type === 'retrofit' && wbSet ? _pricingWorkbookPanelHTML(projId, wbSet) : '') +
    (type === 'retrofit' ? _pricingTopSavingsHTML(projId) : '')
  );
}

// Retrofit Cost Estimate, workbook mode: pricing settings (overtime, tax, bond, role per task)
// and the "How this total is built" steps for the tier on screen (same rows as the footer).
function _pricingWorkbookPanelHTML(projId, wbSet) {
  var est = _pricingGetEstimate(projId);
  var rows = _pricingRowCache[projId];
  var totals = rows ? _pricingComputeFilteredTotals(_pricingRowCache[projId + '_all'], rows, est, projId, _pricingTierKeyOf(est.tier)) : null;
  var wb = totals && totals.workbook ? totals.workbook : null;
  var ids = ['install_per_point', 'bas_programming', 'sensor_investigation'];
  var D = EstimateWorkbook.DEFAULTS;
  var tasks = ids.map(function (id) {
    var t = wb
      ? wb.tasks.filter(function (x) {
          return x.id === id;
        })[0]
      : null;
    return {
      id: id,
      label: D.taskTypes.filter(function (x) {
        return x.id === id;
      })[0].label,
      hours: t ? t.hours : 0,
      role: _pricingWorkbookRole(wbSet, id),
    };
  });
  return (
    '<details id="pricing-wb-panel-' +
    projId +
    '" style="flex-shrink:0;padding:6px 14px;background:var(--s1);border-bottom:1px solid var(--border2)">' +
    '<summary style="font-size:11px;color:var(--text2);cursor:pointer">Pricing settings and how this total is built' +
    (totals && totals.grand != null
      ? ' (hardware and installation ' + _auditEstFmtWhole(totals.phase1) + ' + programming ' + _auditEstFmtWhole(totals.phase2) + ' = ' + _auditEstFmtWhole(totals.grand) + ')'
      : '') +
    '</summary>' +
    auditEstWorkbookPanelHTML(projId, { settings: wbSet, chain: wb ? wb.chain : [], tasks: tasks }, 'Labor by task') +
    '</details>'
  );
}

/* ── Excel export of the Cost Estimate (WP6, 2026-10-01) ─────────────────────────────────────
   Workbook mode only. One file, one sheet set per priced tier (Compliance, Recommended, Full
   Scope), then one "Opt CO2 <tier>" set per tier for the Optional: Zone CO2 Sensors scope (not in the
   tier sets). Each set is filled with the same EstimateWorkbook input _pricingComputeTotals priced the
   tier with, so the sheet totals equal the tier footer total. Parts price order is the page's
   (typed manualPrices -> catalog) because the input comes from _pricingComputeTotals itself. */
var PRICING_EXPORT_TIERS = [
  { key: 'compliance', label: 'Compliance' },
  { key: 'recommended', label: 'Recommended' },
  { key: 'full-scope', label: 'Full Scope' },
];
// The fixed-price lines of a tier for the Excel export (Matt 2026-11-19): the fixedPrice rows _pricingComputeTotals found, no second price.
// The one price per item (Matt 2026-12-15) raises the total above what the workbook of the rows computes: that rise is one more fixed line of the sheet, so the sheet total is the owner total.
function _pricingExportFixed(tt) {
  var lines = (tt.fixedRows || []).map(function (r) {
    return { building: r.building, item: r.item, qty: r.qty, unit: r.unit, total: r.c / 100 };
  });
  var onePrice = tt.onePriceBase != null ? Math.round((tt.grand - tt.onePriceBase) * 100) / 100 : 0;
  if (onePrice) lines.push({ building: 'All', item: 'Same price for an item in every option (the highest, to the next whole dollar)', qty: 1, unit: 'lump sum', total: onePrice });
  return lines;
}
function _pricingExportSets(projId) {
  var data = _pricingComputeSummaryData(projId, _pricingGetEstimate(projId));
  var sets = [];
  PRICING_EXPORT_TIERS.forEach(function (t) {
    var tt = data.tierTotals[t.key];
    if (!tt || tt.method !== 'workbook' || tt.grand == null) return;
    var input = JSON.parse(JSON.stringify(tt.workbook.input));
    (input.parts || []).forEach(function (p) {
      p.desc = 'Materials, ' + t.label + ' tier';
    });
    var set = { name: t.label, input: input, grand: tt.grand, meta: { title: t.label + ' Cost Estimate' } };
    var fixedLines = _pricingExportFixed(tt);
    if (fixedLines.length) set.fixed = fixedLines;
    sets.push(set);
  });
  // Optional: Zone CO2 Sensors, one set per tier (priced alone through the same workbook). Not in the
  // tier sets above. The sheet name prefix has room for 19 characters.
  PRICING_EXPORT_TIERS.forEach(function (t) {
    var ot = data.optional[t.key] && data.optional[t.key].totals;
    if (!ot || ot.method !== 'workbook' || ot.grand == null) return;
    var oInput = JSON.parse(JSON.stringify(ot.workbook.input));
    (oInput.parts || []).forEach(function (p) {
      p.desc = 'Zone CO2 sensors, ' + t.label + ' tier (optional)';
    });
    var optSet = {
      name: 'Opt CO2 ' + t.label,
      input: oInput,
      grand: ot.grand,
      meta: { title: PRICING_OPTIONAL_ZONE_CO2_LABEL + ', ' + t.label },
    };
    var optFixed = _pricingExportFixed(ot);
    if (optFixed.length) optSet.fixed = optFixed;
    sets.push(optSet);
  });
  // Optional sensor replacement (Matt 2026-12-18): priced alone through the same workbook, like the optional room CO2 sensors; in no option set above.
  var rt = data.optionalSensorReplacement && data.optionalSensorReplacement.totals;
  if (rt && rt.method === 'workbook' && rt.grand != null) {
    var rInput = JSON.parse(JSON.stringify(rt.workbook.input));
    (rInput.parts || []).forEach(function (p) { // skip-ok: an input with no part lines has nothing to describe; the set still exports its labor and total
      p.desc = 'Sensor replacement, only if the check finds a sensor failed (optional)';
    });
    var rSet = { name: 'Opt Sensor Replace', input: rInput, grand: rt.grand, meta: { title: data.optionalSensorReplacement.label } };
    var rFixed = _pricingExportFixed(rt);
    if (rFixed.length) rSet.fixed = rFixed;
    sets.push(rSet);
  }
  return sets;
}
async function pricingExportExcel(projId) {
  if (!_pricingWorkbookSettings(projId)) {
    showToast('Switch to the Workbook method to export to Excel', 'error');
    return;
  }
  var sets = _pricingExportSets(projId);
  if (!sets.length) {
    showToast('Nothing priced yet to export', 'error');
    return;
  }
  var proj = (typeof projects !== 'undefined' ? projects : []).find(function (x) {
    return String(x.id) === String(projId);
  });
  var projName = proj ? proj.client || proj.name || 'Project' : 'Project';
  var d = new Date();
  var pad = function (n) {
    return (n < 10 ? '0' : '') + n;
  };
  var meta = {
    customer: projName,
    project: projName + ' Cost Estimate',
    title: 'Cost Estimate',
    date: d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()),
    preparedBy: 'Control Service Company',
  };
  var p;
  try {
    await chLoadLib('exceljs'); // Matt 2026-11-19 d184cc83: load on first use
    p = EstimateWorkbookExport.exportSetsBlob(sets, meta);
  } catch (e) {
    showToast('Excel export is not available: ' + (e && e.message ? e.message : e), 'error');
    return;
  }
  p.then(function (blob) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = EstimateWorkbookExport.fileName({ date: meta.date, project: projName + ' Cost' });
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 1000);
    showToast('Exported ' + a.download, 'success');
  }).catch(function (e) {
    showToast('Excel export failed: ' + (e && e.message ? e.message : e), 'error');
  });
}

/* ── Estimate type wrapper (replaces the 2026-09-25 Audit Estimate append) ───────────────────
   Wraps the retrofit initCostEstimateTab above (which has TWO branches that each fully replace
   el.innerHTML — the condensed early return and the full table). 'retrofit' runs it unchanged
   and prepends the type bar. 'bas' / 'full' skip it entirely (no retrofit row building) and
   render the bar plus that one audit section. The tab body is the one scroll region. */
(function () {
  var _origInitCostEstimateTab = initCostEstimateTab;
  initCostEstimateTab = function (projId) {
    return _pricingWithOwnerMemo(function () {
      return _pricingDrawCostEstimateTab(projId, _origInitCostEstimateTab);
    });
  };
  function _pricingDrawCostEstimateTab(projId, _origInitCostEstimateTab) {
    var el = document.getElementById('ptab-cost-estimate-body-' + projId);
    if (!el) return;
    var type = _pricingGetEstimateType(projId);
    var costRollup = _pricingMeasureCostRollupHTML(projId);
    if (type === 'retrofit' || typeof auditEstRenderHTML !== 'function') {
      _origInitCostEstimateTab(projId);
      type = 'retrofit';
      el.insertAdjacentHTML('afterbegin', _pricingEstimateTypeBarHTML(projId, type) + costRollup);
    } else {
      el.innerHTML =
        _pricingEstimateTypeBarHTML(projId, type) +
        costRollup +
        '<div id="auditEstWrap-' +
        projId +
        '" style="flex-shrink:0;padding:0 14px 128px">' +
        auditEstRenderHTML(projId, type) +
        '</div>';
    }
    el.style.overflowY = 'auto';
    _pricingWarmKeep(projId);
  }
})();

/* ── The ONE keep of results derived from the store (Matt 2026-12-17, backlog c617b430) ────────────────────────────────────────────────
   _pricingKeep(slot, projId, args, compute): returns compute() for the same slot, project and args, kept until a stored value changes.
   Key = DB.dataVersion() (app/db.js: +1 on every change of the in-memory data cache) + window._emActivePid (app/equipment-matrix.js emGetNormalizedPoints reads the custom point names of
   the active project) + today's date (the owners read "today": collectASHRAE36Data, normalizePropaneDeliveries) + slot + project + the JSON of args. No time limit.
   The kept value is a structuredClone and every read returns its own clone (callers add fields, for example app/report-engine.js _rptA36ProposalSummaryData). A compute that writes data
   (the version changes while it runs) is not kept. Uncached when DB.dataVersion or structuredClone is missing, or window._pricingKeepOff = true (tests compare both).
   A remote change (chDropStoreCaches) empties it. Used by: _pricingComputeSummaryData, _pricingBuildTierTotals, _pricingOptionSavingsEstimate (without a ctx). */
var _pricingKept = { sig: '', map: {}, count: 0 };
function _pricingKeep(slot, projId, args, compute) {
  var dataVer = window.DB && typeof window.DB.dataVersion === 'function' ? window.DB.dataVersion() : null;
  if (dataVer === null || window._pricingKeepOff || typeof structuredClone !== 'function') return compute();
  var sig = dataVer + '|' + String(window._emActivePid || '') + '|' + new Date().toDateString();
  if (_pricingKept.sig !== sig || _pricingKept.count > 80) _pricingKept = { sig: sig, map: {}, count: 0 };
  var key;
  try {
    key = slot + '|' + projId + '|' + JSON.stringify(args);
  } catch (e) {
    return compute(); // an argument that has no JSON form (a loop): no key, no keep
  }
  var hit = _pricingKept.map[key];
  if (hit) return structuredClone(hit.v);
  var result = compute();
  if (window.DB.dataVersion() === dataVer && _pricingKept.sig === sig) {
    _pricingKept.map[key] = { v: structuredClone(result) };
    _pricingKept.count++;
  }
  return result;
}
/* Warm-up (backlog 9ecb0fc8): after the Cost Estimate tab of a project is drawn, the summary is computed right after the draw (setTimeout 0 chained to the end of the draw) so the Service Proposal options dialog
   (app/report-engine.js a36RuleOfThumbFill -> _a36RuleOfThumbData) reads the kept value. Same owner function, no second compute path. Not while a write is pending; not with no DB. */
var _pricingWarmTimer = {};
function _pricingWarmKeep(projId, tries) {
  if (typeof window === 'undefined' || !window.DB || typeof window.DB.dataVersion !== 'function' || window._pricingKeepOff) return;
  if (_pricingWarmTimer[projId]) return;
  var run = function () {
    _pricingWarmTimer[projId] = null;
    try {
      if (!window.DB.isReady()) return;
      if (typeof window.DB.hasPendingWrites === 'function' && window.DB.hasPendingWrites()) {
        if ((tries || 0) < 5) {
          _pricingWarmKeep(projId, (tries || 0) + 1);
        }
        return;
      }
      _pricingComputeSummaryData(projId, _pricingGetEstimate(projId));
    } catch (e) {
      console.warn('Cost Estimate warm-up failed (the options dialog computes it when opened):', e); // only a speed-up
    }
  };
  _pricingWarmTimer[projId] = true;
  // Right after the draw that called it (the page is busy at that moment anyway); never later in an idle callback, where a long compute would freeze typing at a random time.
  setTimeout(run, tries ? 2000 : 0);
}

/* ══════════════════════════════════════════════════════════════════════════════
   _pricingComputeSummaryData — per-building / per-tier aggregate data
   Formerly also fed a "Summary" sub-tab UI (5ff6c401, 2026-07-06) that rendered this data as its
   own peer tab next to Recommended/Compliance/Full Scope/Compare. That UI (_pricingRenderSummaryTab,
   plus its _pricingSummaryEsc/_pricingSummaryBldgCellHTML helpers) was REMOVED 2026-07-22 per
   Matt's explicit request ("The Cost Estimate per building I do not like and it honestly gives no
   information. Just remove completely.") — see the removed "Summary" tier button in
   _pricingTierToggleHTML and the tier==='summary' fallback in initCostEstimateTab.
   This function itself is UNCHANGED and still load-bearing: report-engine.js's
   rptPageASHRAE36ProposalPricing (both the cover Cost Summary strip and the Cost Estimate
   page's tier-detail panels) calls it directly — do not delete it.
   ══════════════════════════════════════════════════════════════════════════════ */
// Aggregates per-building / per-tier totals. Returns:
//   { buildings: [{ building, tiers: { recommended: {items,hw,lb,total}, compliance: {...},
//                    'full-scope': {...} } }, ...],
//     tierTotals: { recommended: <totals from _pricingComputeTotals>, compliance: {...},
//                   'full-scope': {...} },
//     perTier: { <tier>: base rows (no optional zone CO2 rows) },
//     optional: { <tier>: _pricingOptionalZoneCo2Summary(...) } }
function _pricingComputeSummaryData(projId, estimate) {
  return _pricingKeep('summary', projId, [estimate], function () {
    return _pricingWithCollectMemo(projId, function () {
      return _pricingComputeSummaryDataUncached(projId, estimate);
    });
  });
}
// One pass of the summary or of the owner totals reads the audit data (collectASHRAE36Data) once per distinct input, not once per option and per section (app/report-engine.js a36WithCollectMemo).
function _pricingWithCollectMemo(projId, fn) {
  return typeof a36WithCollectMemo === 'function' ? a36WithCollectMemo(projId, fn) : fn();
}
function _pricingComputeSummaryDataUncached(projId, estimate) {
  // Every option reads the ASHRAE 36 compliance of the same rows: one memo for the whole summary (equipment-matrix.js emWithComplianceMemo).
  return typeof emWithComplianceMemo === 'function'
    ? emWithComplianceMemo(projId, function () {
        return _pricingComputeSummaryDataBody(projId, estimate);
      })
    : _pricingComputeSummaryDataBody(projId, estimate);
}
/* The rows and the totals of the three options and of the optional room CO2 sections, with the one price per item applied (Matt 2026-12-15). The ONE owner of the option
   totals: the Service Proposal, the Excel export, the Summary and the Cost Estimate footer all read what this returns (the footer through _pricingOwnerTotals).
   Returns { perTier, optionalByTier, tierTotals, bldgOrder }. */
function _pricingBuildTierTotals(projId, estimate) {
  return _pricingKeep('tierTotals', projId, [estimate], function () {
    return _pricingWithCollectMemo(projId, function () {
      return _pricingBuildTierTotalsUncached(projId, estimate);
    });
  });
}
function _pricingBuildTierTotalsUncached(projId, estimate) {
  var tierDefs = [
    { key: 'compliance' },
    { key: 'recommended' },
    { key: 'full-scope' },
  ];
  var perTier = {};
  var bldgOrder = [];
  var bldgSeen = {};

  var optionalByTier = {};
  tierDefs.forEach(function (t) {
    // One build per tier, split by the one optional-zone-CO2 rule: perTier = base rows only,
    // optional[tier] = the "Optional: Zone CO2 Sensors" section (own quantity and cost).
    var split = _pricingTierRowsSplit(projId, t.key);
    var rows = split.base;
    rows = _pricingApplyLaborOverrides(projId, rows);
    rows = _pricingApplyQtyOverrides(projId, rows);
    perTier[t.key] = rows;
    optionalByTier[t.key] = _pricingOptionalZoneCo2Summary(
      projId,
      estimate,
      _pricingApplyQtyOverrides(projId, _pricingApplyLaborOverrides(projId, split.optional)),
      split.remainder,
    );
    rows.forEach(function (r) {
      if (r.building && !bldgSeen[r.building]) {
        bldgSeen[r.building] = true;
        bldgOrder.push(r.building);
      }
    });
  });

  var tierTotals = {};
  tierDefs.forEach(function (t) {
    tierTotals[t.key] = _pricingComputeTotals(perTier[t.key], estimate, projId);
  });
  _pricingOnePricePerRow(tierTotals, perTier);
  _pricingOnePricePerItem(projId, estimate, optionalByTier, tierTotals, perTier);
  // The optional sensor replacement (Matt 2026-12-18) is in no option: its rows are not in perTier and its totals are not in tierTotals.
  return { perTier: perTier, optionalByTier: optionalByTier, tierTotals: tierTotals, bldgOrder: bldgOrder, optionalSensorReplacement: _pricingOptionalSensorReplacement(projId, estimate) };
}
function _pricingComputeSummaryDataBody(projId, estimate) {
  var tierDefs = [
    { key: 'compliance' },
    { key: 'recommended' },
    { key: 'full-scope' },
  ];
  var built = _pricingBuildTierTotals(projId, estimate);
  var perTier = built.perTier;
  var bldgOrder = built.bldgOrder;
  var optionalByTier = built.optionalByTier;
  var tierTotals = built.tierTotals;

  // The estimated savings and payback of each option (the one owner, _pricingOptionSavingsEstimate) and the items Recommended does not hold.
  var optionEstimate = {};
  var optionCtx = {};
  tierDefs.forEach(function (t) {
    optionEstimate[t.key] = _pricingOptionSavingsEstimate(projId, perTier[t.key], estimate, tierTotals[t.key], optionCtx);
  });

  // The optional room CO2 sensors of Recommended count after the overlap with the Recommended measures (review round 3, fix 21).
  var optRec = optionalByTier.recommended;
  if (optRec && optRec.estimate && optRec.rows && optRec.rows.length) {
    var combinedEst = _pricingOptionSavingsEstimate(projId, perTier.recommended.concat(optRec.rows), estimate, tierTotals.recommended, optionCtx);
    optRec.estimate = _pricingOptionalCo2AfterOverlap(optRec.estimate, optionEstimate.recommended, combinedEst);
  }

  var buildings = bldgOrder.map(function (bName) {
    var tiers = {};
    tierDefs.forEach(function (t) {
      var bRows = perTier[t.key].filter(function (r) {
        return r.building === bName;
      });
      var wbT = tierTotals[t.key];
      if (wbT.method === 'workbook') {
        // Workbook mode: a building's amount is the sum of its rows' shares (rowShares, the one
        // allocator the row table and the Recommended timeline also use) - no separate split.
        var hwSum = 0,
          lbSum = 0;
        bRows.forEach(function (r) {
          var sh = wbT.rowShares[r._baseId || r.id] || 0;
          if (r.phase === 1) hwSum += sh;
          else if (r.phase === 2) lbSum += sh;
        });
        tiers[t.key] = { items: bRows.length, hw: hwSum, lb: lbSum, total: hwSum + lbSum };
        return;
      }
      var bt = _pricingComputeTotals(bRows, estimate, projId);
      var hwH = bt.phase1 || 0;
      var lbH = bt.phase2 || 0;
      tiers[t.key] = { items: bRows.length, hw: hwH, lb: lbH, total: hwH + lbH };
    });
    return { building: bName, tiers: tiers };
  });

  // perTier exposed so the client proposal's optional "Itemized Measures" sub-option can
  // aggregate measures across the portfolio without recomputing any pricing. Rows carry the
  // final lineTotal / item name / clientSummary only; no cost build-up. (No new math here.)
  return {
    buildings: buildings,
    tierTotals: tierTotals,
    perTier: perTier,
    optional: optionalByTier,
    optionalSensorReplacement: built.optionalSensorReplacement,
    option: optionEstimate,
    baseline: _pricingProposalBaseline(projId, optionCtx),
    notNow: _pricingNotRecommendedCache[projId] || [],
    recommendedNone: _pricingRecommendedNoneNow(perTier.recommended, _pricingNotRecommendedCache[projId]),
  };
}

/* _pricingDerivedMeasures(projId): the DERIVED measures of the Energy Savings list (2026-11-27): the savings items of the Service Proposal estimate,
   computed on read from the Cost Estimate rows (never stored). One entry per item (key, building, quantity) with its option membership
   { compliance, recommended, fullScope, optional } and its price in each option, plus the room CO2 line of each building (optional).
   Returns { measures, optionPrice, external } for psSavings (computations/project-savings.js); the Energy Savings tab (getProjSavings) reads it.
   Each measure: { id, source: 'proposal:<key>', key, building, label, qty, claimed, exempt, hasData, reason, kwh, therms, usd, options, prices,
   + what psRollUp needs: ms, bldOk, unitCost, useLabel }. The total of an option is psSavings(derived, option) = the estimate of the option
   (summaryData.option[tier]) the Cost Estimate tab and the Service Proposal read: both are psRollUp. */
function _pricingDerivedMeasures(projId) {
  var estimate = _pricingGetEstimate(projId);
  var sum = _pricingComputeSummaryData(projId, estimate);
  var tiers = { compliance: 'compliance', recommended: 'recommended', 'full-scope': 'fullScope' };
  var byId = {};
  var measures = [];
  var optionPrice = {};
  Object.keys(tiers).forEach(function (t) {
    var opt = tiers[t];
    var est = sum.option[t];
    var tt = sum.tierTotals[t];
    optionPrice[opt] = tt && tt.grand != null ? tt.grand : null;
    var seen = {};
    ((est && est.items) || []).forEach(function (it) {
      var base = 'proposal:' + it.key + '|' + it.building + '|' + it.qty + '|' + it.label;
      seen[base] = (seen[base] || 0) + 1;
      var id = base + '#' + seen[base];
      var m = byId[id];
      if (!m) {
        m = byId[id] = {
          id: id, source: 'proposal:' + it.key, key: it.key, building: it.building, label: it.label, qty: it.qty, claimed: it.claimed,
          exempt: it.exempt, hasData: it.hasData, reason: it.reason, kwh: it.kwh, therms: it.therms, usd: it.usd, ms: it.ms, bldOk: it.bldOk,
          unitCost: it.unitCost, useLabel: it.useLabel, options: {}, prices: {},
        };
        measures.push(m);
      }
      m.options[opt] = true;
      m.prices[opt] = it.price;
    });
    // the room CO2 lines inside this option (its rows hold the optional zone CO2 rows)
    ((est && est.co2) || []).forEach(function (c) {
      var cid = 'proposal:vav_dcv|' + c.building + '|zone-co2|' + opt;
      measures.push({
        id: cid, source: 'proposal:vav_dcv', key: 'vav_dcv', co2: true, building: c.building,
        label: _pricingZoneCo2Label(c.rooms), qty: c.rooms, claimed: true,
        exempt: false, hasData: c.hasData, kwh: c.kwh || { low: 0, likely: 0, high: 0 }, therms: c.therms || { low: 0, likely: 0, high: 0 },
        usd: c.usd || { low: 0, likely: 0, high: 0 }, bldOk: true, useLabel: c.useLabel, options: (function () { var o = {}; o[opt] = true; return o; })(), prices: {},
        byUse: c.byUse || null, baseByUse: c.baseByUse || null, monthly: c.monthly || null, // the overlap parts and months of the room CO2 line (psRollUp)
      });
    });
  });
  // The room CO2 lines of the optional sections (dense rooms): ONE option key per section that holds the programming (phase 2 rows), 'optional:<tier>',
  // at the price of that section (the same estimate and price the Cost Estimate tab and the Service Proposal print for it).
  var optionalSections = [];
  ['recommended', 'full-scope', 'compliance'].forEach(function (t) {
    var sec = sum.optional && sum.optional[t];
    if (!sec || !sec.estimate || !sec.rows.some(function (r) { return r.phase === 2; })) return;
    var key = 'optional:' + t;
    optionalSections.push({ key: key, tier: t });
    optionPrice[key] = sec.estimate.total.price; // the section price the estimate itself used (workbook total, else the sum of its rows)
    sec.estimate.buildings.forEach(function (b) {
      var flags = { optional: true };
      flags[key] = true;
      var prices = {};
      prices[key] = b.price;
      measures.push({
        id: 'proposal:vav_dcv|' + b.building + '|zone-co2|' + key, source: 'proposal:vav_dcv', key: 'vav_dcv', co2: true, building: b.building,
        label: _pricingZoneCo2Label(b.rooms), qty: b.rooms, claimed: true,
        exempt: false, hasData: !!b.usd, kwh: b.kwh || { low: 0, likely: 0, high: 0 }, therms: b.therms || { low: 0, likely: 0, high: 0 },
        usd: b.usd || { low: 0, likely: 0, high: 0 }, bldOk: true, useLabel: b.year || null, options: flags, prices: prices, optionalTier: t,
      });
    });
  });
  var names = [];
  measures.forEach(function (m) {
    if (m.building && names.indexOf(m.building) === -1) names.push(m.building);
  });
  // summaryData: the one summary this list was made from (_pricingComputeSummaryData), so a caller that needs its option estimates (the Energy Savings tab: Monthly Estimated Savings) does not compute the whole summary a second time.
  return { measures: measures, optionPrice: optionPrice, optionalSections: optionalSections, external: _pricingExternalUse(projId, names), summaryData: sum };
}

/* ── Phase 4: patch _pricingRefreshFooter to apply labor overrides ──────── */
(function () {
  var _origRefreshFooter = _pricingRefreshFooter;
  _pricingRefreshFooter = function (projId) {
    return _pricingWithOwnerMemo(function () {
      return _pricingRefreshFooterDraw(projId);
    });
  };
  function _pricingRefreshFooterDraw(projId) {
    var est = _pricingGetEstimate(projId);
    var tier = est.tier || 'compliance';

    // Secondary fix: Both/full-scope modes have footers that cannot be reproduced
    // here cheaply. Delegate to full re-render to keep them consistent. ('summary' removed
    // 2026-07-22 — see initCostEstimateTab's tier==='summary' fallback.)
    if (tier === 'both' || tier === 'full-scope') {
      initCostEstimateTab(projId);
      return;
    }

    // Use labor+qty-override-applied rows from cache if available. Fallback (cache miss)
    // must use the tier-CORRECT builder — 'recommended' is no longer a filtered subset of
    // buildComplianceRows (c82cc354 REV 2), so this must call buildRecommendedRows for that
    // tier or the footer would show the wrong (Compliance) total while labeled Recommended.
    var rows = _pricingRowCache[projId];
    if (!rows) {
      var _fallbackRows = tier === 'recommended' ? buildRecommendedRows(projId) : buildComplianceRows(projId);
      rows = _pricingApplyQtyOverrides(projId, _pricingApplyLaborOverrides(projId, _fallbackRows));
    }
    var cfg = _pricingGetConfig();
    var catalog = sget('en_pricing_catalog', null);
    var totals = _pricingComputeFilteredTotals(_pricingRowCache[projId + '_all'], rows, est, projId, _pricingTierKeyOf(tier));
    var filterBldg = _pricingBldgFilter[projId] || '';

    var _rfCaveatParts = [];
    if (totals.noCatalog) _rfCaveatParts.push('Hardware pending — import pricing CSV');
    if (totals.pendingPriceCount > 0)
      _rfCaveatParts.push(totals.pendingPriceCount + ' item(s) pending price (excluded)');
    if (totals.engReviewCount > 0) _rfCaveatParts.push(totals.engReviewCount + ' eng-review');
    _rfCaveatParts.push('Basis: ' + (cfg.priceBasis || 'contract'));

    var topEl = document.getElementById('pricing-top-savings-' + projId);
    if (topEl) topEl.outerHTML = _pricingTopSavingsHTML(projId);

    var footerEl = document.getElementById('pricing-footer-' + projId);
    if (!footerEl) return;

    var filterNote = filterBldg
      ? '<span style="font-size:11px;color:var(--accent);font-weight:600">Filter: ' + filterBldg + '</span>'
      : '';

    footerEl.innerHTML = [
      '<div class="ch-panel-footer" style="display:flex;flex-wrap:wrap;gap:10px 20px;align-items:center;padding:10px 14px;background:var(--s1);border-top:2px solid var(--border2);flex-shrink:0">',
      _pricingTierLabelHTML(tier), // 45ceb14f: was missing entirely from this path
      '<span style="color:var(--text)">|</span>', // 45ceb14f: separator to match full-render field order
      '<span style="font-size:12px;font-weight:700;color:var(--text2)">Phase 1 Hardware:</span>',
      '<span style="font-size:13px;font-weight:700;color:var(--text);font-variant-numeric:tabular-nums">' +
        (totals.noCatalog
          ? '<span style="color:var(--text3);font-size:11px;font-weight:400">Import pricing CSV</span>'
          : totals.grand !== null
            ? _pricingFmt(totals.phase1)
            : '—') +
        '</span>',
      '<span style="font-size:12px;font-weight:700;color:var(--text2)">Phase 2 Programming:</span>',
      '<span style="font-size:13px;font-weight:700;color:var(--text);font-variant-numeric:tabular-nums">' +
        (totals.grand !== null ? _pricingFmt(totals.phase2) : '—') +
        '</span>',
      filterNote,
      '<span style="flex:1"></span>',
      '<span style="font-size:11px;color:var(--text3)">' + totals.included + ' of ' + totals.total + ' items</span>',
      '<span style="font-size:11px;color:var(--text3)">' + _rfCaveatParts.join(' · ') + '</span>',
      _pricingSavingsLineHTML(projId, { est: _pricingOptionSavingsEstimate(projId, rows, est, totals), tier: tier }),
      // 2026-07-28 (fix/pricing-phases-and-sensor-hours, backlog 8d7911c1): Compliance/Full-Scope
      // only, same as the full-render footer above — the program-wide net-of-labor ceiling
      // Recommended used to compare against is REMOVED (Recommended is now an unbounded,
      // indefinite scope), so this widget no longer renders anything for tier === 'recommended'.
      _pricingBudgetVsTotalHTML(_pricingGetBudget(projId), tier === 'recommended' ? null : totals.grand, '', null), // 174ad49a Phase 2
      '</div>',
    ].join('');
  };
})();

/* ── Phase 4 CSS (injected once into document head) ─────────────────────── */
(function () {
  var styleId = 'pricing-phase4-styles';
  if (document.getElementById(styleId)) return; // already injected
  var style = document.createElement('style');
  style.id = styleId;
  style.textContent = [
    /* Resize handle */
    '.ch-tbl .ch-col-resize-handle:hover,',
    '.ch-tbl .ch-col-resize-handle.dragging {',
    '  background: var(--accent); opacity: 0.4;',
    '}',
    /* Sort label hover */
    '.ch-tbl .ch-sort-label:hover { color: var(--text); }',
    /* Frozen cells (Freeze-panes spec: opaque background + z-index so scrolled */
    /* content cannot bleed through; per-row-state overrides below) */
    '.ch-tbl .ch-frozen { position: sticky; z-index: 10; background: var(--s2); }',
    '.ch-tbl tbody tr.ch-tbl-row-io td.ch-frozen { background: var(--s1); }',
    '.ch-tbl tbody tr.ch-tbl-row-io:hover td.ch-frozen { background: var(--s4); }',
    /* Cell grid lines (ui-standards §Tables §Cell grid lines) */
    '.ch-tbl td { border-right: 1px solid var(--border2); border-bottom: 1px solid var(--border2); }',
    '.ch-tbl td:last-child { border-right: none; }',
    '.ch-tbl tbody tr:last-child td { border-bottom: none; }',
    /* Row hover */
    '.ch-tbl tbody tr:hover td { background: var(--s4); }',
    /* Tabular nums for numeric cells */
    '.ch-tbl td { font-variant-numeric: tabular-nums; }',
    /* Phase 1 (cost-estimate-ux-2026-07-06): soften optional editable-cell borders — */
    /* non-overridden Qty/Hours inputs get the .ch-soft-input class with a transparent */
    /* border (background still signals "editable"); reveal the border on hover/focus */
    /* so the edit affordance is not lost. Deviation from the plan's literal selector */
    /* (".ch-tbl input:hover") — that selector alone can never win against the inline */
    /* border-color already set on overridden (var(--accent)) and required-manual-price */
    /* (var(--warn)) inputs (inline style beats any non-!important stylesheet rule, */
    /* pseudo-class or not), so a blanket rule would either do nothing on those inputs */
    /* or require !important, which WOULD incorrectly flatten their border to grey on */
    /* hover. Scoping to .ch-soft-input (only added when NOT overridden/required) keeps */
    /* those meaningful borders on regardless of hover, per the constraint above. */
    '.ch-tbl input.ch-soft-input { border: 1px solid transparent; }',
    '.ch-tbl input.ch-soft-input:hover, .ch-tbl input.ch-soft-input:focus { border-color: var(--border); }',
  ].join('\n');
  if (document.head) document.head.appendChild(style);
})();

// Remote change: the pricing rows and the optimizer counts are built from the store. Drop them so the next
// draw builds them from the new records. (app/core.js sends chDropStoreCaches; this only clears memory.)
if (typeof window.addEventListener === 'function') window.addEventListener('chDropStoreCaches', function () {
  _pricingRowCache = {};
  _pricingOptimizerStats = {};
  _pricingKept = { sig: '', map: {}, count: 0 };
});
