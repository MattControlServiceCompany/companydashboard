"""tools/test-project/answers.py: the KNOWN ANSWERS of the Test Project, calculated from the SEED VALUES by the written formulas.
It never calls site code and never reads a page. Input: the seed JSON that `node tools/test-project/build.js --out <file>` writes.
Run:  python -I tools/test-project/answers.py <seed.json> [<answers.json>]      (default output: tools/test-project/answers.json)

WRITTEN FORMULAS USED (registry _context/research/2026-11-10-calculation-registry.md, rows S1, S1a, S1b, S3b, E1, E2, E6, U1):
  S1  savings of a meter-month = (baseline use of that calendar month - actual use) x actual rate of the month, plus for an electric meter
      (baseline kW of the month - actual kW) x actual kW rate of the month; summed per meter, building, project. Never cost deltas.
  S1a baseline use of a calendar month = the baseline year (2025) use of that month (the Test Project data is exactly linear in the weather,
      so the weather fit gives the raw value; see build.js).
  S1b kW = Actual kW (bill demandKW) for every month (computations/rates.js header 2026-12-01; the registry row still says Billed before 2026-07: stale).
  rates: kWh rate = kWh dollars / kWh; kW rate = demand dollars / Billed kW + facilities dollars / facilities kW; gas rate = gas charge / therms;
         propane rate = delivery cost / gallons (all-in).
  M-PRO propane: a delivery pays for the month before it (build.js), so the use of month M is on the delivery of the 1st of M+1.
  S3b quarter floor: a quarter below zero bills 0 at project level.
  E1  kBtu = kWh x 3.412 + therms x 100 + propane gal x 91.452.   E2  EUI = kBtu / square feet.
  U11 a period with a missing bill has no figure and blocks the report (Q2 and the year: the G2 bill of 2026-05 is missing).
"""
import json, sys, os, datetime

HERE = os.path.dirname(os.path.abspath(__file__))
seed_path = sys.argv[1]
out_path = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, 'answers.json')
seed = json.load(open(seed_path, encoding='utf8'))
PID = seed['en_projects'][0]['id']
util = seed['en_utility_' + seed['en_projects'][0]['customerId']]
BASE_YEAR = [f'2025-{m:02d}' for m in range(1, 13)]
CONTRACT = [f'2026-{m:02d}' for m in range(1, 13)]
QUARTERS = {'Q1': CONTRACT[0:3], 'Q2': CONTRACT[3:6], 'Q3': CONTRACT[6:9], 'Q4': CONTRACT[9:12]}

def num(x): return float(x) if x not in (None, '') else 0.0
def prev_ym(ym):
    y, m = int(ym[:4]), int(ym[5:])
    return f'{y-1}-12' if m == 1 else f'{y}-{m-1:02d}'
def next_ym(ym):
    y, m = int(ym[:4]), int(ym[5:])
    return f'{y+1}-01' if m == 12 else f'{y}-{m+1:02d}'

meters = {}
for b in util['buildings']:
    for m in b['meters']:
        meters[m['id']] = (b, m)

def use_by_month(meter):
    """actual use per calendar month (electric kWh, gas therms) from the bill of that month; propane: the delivery of the NEXT month pays for it."""
    out = {}
    for bill in meter['bills']:
        ym = bill['start'][:7]
        if meter['commodity'] == 'Electric': out[ym] = bill
        elif meter['commodity'] == 'Gas': out[ym] = bill
        elif meter['commodity'] == 'Propane': out[prev_ym(ym)] = bill
    return out

rows = []   # one per meter-month
for mid, (b, m) in meters.items():
    if m['commodity'] == 'Water': continue  # water is not a savings commodity of this project (calcCommodities)
    by = use_by_month(m)
    for ym in CONTRACT:
        base = by.get(BASE_YEAR[int(ym[5:]) - 1])
        act = by.get(ym)
        if act is None or base is None: continue
        r = {'meter': mid, 'building': b['name'], 'commodity': m['commodity'], 'ym': ym}
        if m['commodity'] == 'Electric':
            kwh_rate = num(act['kwhCost']) / num(act['kwh'])
            kw_rate = num(act['demandCharge']) / num(act['billedKW']) + num(act['facilitiesCharge']) / num(act['facKW'])
            r['kwh_dollars'] = (num(base['kwh']) - num(act['kwh'])) * kwh_rate
            r['kw_dollars'] = (num(base['demandKW']) - num(act['demandKW'])) * kw_rate if num(base['demandKW']) > 0 else 0.0
            r['dollars'] = r['kwh_dollars'] + r['kw_dollars']
            r['units'] = {'kwh': num(base['kwh']) - num(act['kwh']), 'kw': num(base['demandKW']) - num(act['demandKW'])}
        elif m['commodity'] == 'Gas':
            rate = num(act['gasCharge']) / num(act['therms'])
            r['dollars'] = (num(base['therms']) - num(act['therms'])) * rate
            r['units'] = {'therms': num(base['therms']) - num(act['therms'])}
        else:
            gal_b, gal_a = num(base['gallonsDelivered']), num(act['gallonsDelivered'])
            rate = num(act['totalCost']) / gal_a
            r['dollars'] = (gal_b - gal_a) * rate
            r['units'] = {'gallons': gal_b - gal_a}
        rows.append(r)

def total(sel): return sum(r['dollars'] for r in rows if sel(r))
ans = []
def add(id, what, formula, value, unit, rounding, appears, strings=None, extra=None):
    a = {'id': id, 'what': what, 'formula': formula, 'value': value, 'unit': unit, 'rounding': rounding, 'appears': appears}
    if strings: a['strings'] = strings
    if extra: a.update(extra)
    ans.append(a)
def usd(v, nd=0):
    """candidate renderings of a dollar value as the site shows it (whole dollars; cents)"""
    r = round(abs(v) + 1e-9, nd)
    body = f'{r:,.{nd}f}'
    return [('-' if v < 0 else '') + '$' + body, ('\u2212' if v < 0 else '') + '$' + body, '($' + body + ')'] if v < 0 else ['$' + body]
def num_str(v, nd=0):
    return [f'{round(v + 1e-9 * (1 if v >= 0 else -1), nd):,.{nd}f}']

# ---- savings per meter-month (the Meter Performance table of Utility Data) ----
for r in rows:
    f = f"({r['commodity']} baseline use of calendar month {r['ym'][5:]} 2025 - actual use of {r['ym']}) x rate of {r['ym']}"
    add(f"sav.{r['meter']}.{r['ym']}", f"Savings of {r['building']} {r['commodity']} meter {r['meter']} in {r['ym']}", f, r['dollars'], 'USD', 'cents', ['utility-meter-performance'],
        usd(r['dollars'], 2) if r['dollars'] >= 0 else usd(r['dollars'], 2), {'units': r['units']})

# ---- building and project quarters ----
bld_names = sorted({r['building'] for r in rows})
for q, yms in QUARTERS.items():
    blocked = any(not any(r['meter'] == mid and r['ym'] == ym for r in rows) for mid, (b, m) in meters.items() if m['commodity'] != 'Water'
                  for ym in yms if not (m['commodity'] == 'Propane' and ym == '2026-12'))
    if blocked:
        add(f'blocked.{q}', f'Quarterly report {q} 2026 is blocked: a bill is missing', 'G2 gas bill of 2026-05 is not in the data (U11, M-NEG)', True, 'flag', 'none', ['report-quarterly-q2'], ['No bills yet', 'missing', 'Missing'])
        continue
    for bn in bld_names:
        v = total(lambda r: r['building'] == bn and r['ym'] in yms)
        add(f'sav.{q}.{bn}', f'Savings of {bn} in {q} 2026 (net of its meters)', 'sum of the meter-month savings of the quarter', v, 'USD', 'whole dollars', ['report-quarterly-pdf', 'report-quarterly-word', 'preview'], usd(v, 0))
    raw = total(lambda r: r['ym'] in yms)
    v = max(0.0, raw)
    add(f'sav.{q}.project', f'Billed project savings {q} 2026', f'max(0, sum of the building savings of the quarter) = max(0, {raw:.4f})', v, 'USD', 'whole dollars', ['report-quarterly-pdf', 'report-quarterly-word', 'preview', 'home', 'scorecard'], usd(v, 0))
    for com in ('Electric', 'Gas', 'Propane'):
        cv = total(lambda r: r['commodity'] == com and r['ym'] in yms)
        add(f'sav.{q}.{com}', f'Savings of {com} meters in {q} 2026', 'sum of the meter-month savings', cv, 'USD', 'whole dollars', ['report-quarterly-pdf'], usd(cv, 0))

# ---- baseline use (the Baseline tab; frozen 2025) ----
for mid, (b, m) in meters.items():
    f = {'Electric': ('kwh', 'kWh'), 'Gas': ('therms', 'therms'), 'Propane': ('gallonsDelivered', 'gallons'), 'Water': ('waterUsage', 'gallons')}[m['commodity']]
    vals = [num(x[f[0]]) for x in m['bills'] if x['start'][:7] in BASE_YEAR] if m['commodity'] != 'Propane' else \
           [num(x['gallonsDelivered']) for x in m['bills'] if prev_ym(x['start'][:7]) in BASE_YEAR]
    add(f'baseline.{mid}', f"Baseline-year (2025) {f[1]} of meter {mid}", 'sum of the 12 baseline months (propane: the 12 deliveries that pay for 2025)', sum(vals), f[1], 'whole number', ['utility-baseline'], num_str(sum(vals), 0))

# ---- EUI (E1, E2): baseline year per building, kBtu / sq ft ----
for b in util['buildings']:
    kwh = therms = gal = 0.0
    for m in b['meters']:
        for bill in m['bills']:
            ym = bill['start'][:7]
            if m['commodity'] == 'Electric' and ym in BASE_YEAR: kwh += num(bill['kwh'])
            if m['commodity'] == 'Gas' and ym in BASE_YEAR: therms += num(bill['therms'])
            if m['commodity'] == 'Propane' and prev_ym(ym) in BASE_YEAR: gal += num(bill['gallonsDelivered'])
    kbtu = kwh * 3.412 + therms * 100 + gal * 91.452
    add(f"eui.baseline.{b['id']}", f"Baseline EUI of {b['name']}", f"({kwh:,.0f} kWh x 3.412 + {therms:,.0f} therms x 100 + {gal:,.0f} gal x 91.452) / {b['sqft']} sq ft", kbtu / b['sqft'], 'kBtu/sq ft', '1 decimal', ['utility-baseline', 'scorecard'], num_str(kbtu / b['sqft'], 1), {'kbtu': kbtu})

# ---- use per quarter and building (Quarterly report: Building Summaries tables) and quarter EUI (E1, E2; not annualized: eui.js:89-90) ----
def quarter_use(b, yms, baseline):
    kwh = therms = gal = kw = 0.0
    for m in b['meters']:
        by = use_by_month(m)
        for ym in yms:
            bill = by.get(BASE_YEAR[int(ym[5:]) - 1] if baseline else ym)
            if bill is None: continue
            if baseline and by.get(ym) is None: continue  # matched months: a baseline month counts only when the same meter has the bill of that 2026 month (the page does this; no written rule found: reported)
            if m['commodity'] == 'Electric': kwh += num(bill['kwh']); kw += num(bill['demandKW'])
            if m['commodity'] == 'Gas': therms += num(bill['therms'])
            if m['commodity'] == 'Propane': gal += num(bill['gallonsDelivered'])
    return kwh, therms, gal, kw
# ---- annualized EUI of the report page "Energy Use Intensity": year-to-date to the end of the quarter, kBtu x (12 / months) / sq ft (computePeriodEUI) ----
for qi, q in enumerate(('Q1', 'Q3')):
    qn = 0 if q == 'Q1' else 2
    ytd = CONTRACT[:3 * (qn + 1)]
    for b in util['buildings']:
        for baseline in (True, False):
            kwh, therms, gal, kw = quarter_use(b, ytd, baseline)
            kbtu = kwh * 3.412 + therms * 100 + gal * 91.452
            label = 'baseline' if baseline else 'actual'
            add(f"eui.annualized.{q}.{b['name']}.{label}", f"Annualized EUI of {b['name']}, {label}, January to end of {q}", f"(kBtu of {len(ytd)} months {kbtu:,.0f} x 12 / {len(ytd)}) / {b['sqft']} sq ft", kbtu * 12 / len(ytd) / b['sqft'], 'kBtu/sq ft/yr', '2 decimals', ['report-quarterly-pdf', 'report-quarterly-word'], num_str(kbtu * 12 / len(ytd) / b['sqft'], 2))

for q in ('Q1', 'Q3'):
    yms = QUARTERS[q]
    tot_kw = {True: 0.0, False: 0.0}
    for b in util['buildings']:
        for baseline in (True, False):
            kwh, therms, gal, kw = quarter_use(b, yms, baseline)
            tot_kw[baseline] += kw
            label = 'baseline' if baseline else 'actual'
            kbtu = kwh * 3.412 + therms * 100 + gal * 91.452
            add(f"use.{q}.{b['name']}.{label}", f"{label.title()} use of {b['name']} in {q} 2026", 'sum of the three calendar months: kWh, therms, propane gallons; EUI = (kWh x 3.412 + therms x 100 + gal x 91.452) / sq ft',
                {'kwh': kwh, 'therms': therms, 'gallons': gal}, 'kWh, therms, gal', 'whole number', ['report-quarterly-pdf', 'report-quarterly-word'],
                num_str(kwh) + num_str(therms) + num_str(gal), {'eui': kbtu / b['sqft'], 'eui_strings': num_str(kbtu / b['sqft'], 2)})
    for baseline in (True, False):
        label = 'baseline' if baseline else 'actual'
        add(f'kw.{q}.project.{label}', f'Sum of the three monthly Actual kW of all meters, {label}, {q} 2026', 'sum of demandKW of each electric meter-month', tot_kw[baseline], 'kW', 'whole number', ['report-quarterly-pdf'], num_str(tot_kw[baseline]))

# ---- Home: savings to date = billed quarters that are complete (floored per quarter), rows of all meter-months of 2026 ----
ans_total = sum(r['dollars'] for r in rows)
add('sum.allrows', 'Sum of all meter-month savings of 2026 (not floored, Q2 included)', 'sum of the 58 meter-months', ans_total, 'USD', 'cents', ['utility-meter-performance'], usd(ans_total, 0))
for mid in meters:
    mv = sum(r['dollars'] for r in rows if r['meter'] == mid)
    add(f'sum.{mid}', f'Total savings of meter {mid} over 2026', 'sum of its meter-months (the Total row of the Meter Performance table)', mv, 'USD', 'cents', ['utility-meter-performance'], usd(mv, 2))

# ---- measures: quarterly targets and payback (S5, S12): quantity x seasonal rate; summer = June to September; payback = client cost / annual savings;
# CQ-D1 (2026-12-31): the client pays a contractor quote + overhead, then + profit on (quote + overhead); other cost lines count as they are.
# The Test Project has its own Cost Estimate percentages: 12% overhead and 25% profit (part-audit.js, en_pricing_workbook_config) ----
msr = seed['en_projects'][0]['savingsData']['measures'][0]
def msr_month(mo):  # mo 0-11
    r = msr['rates']; summer = 5 <= mo <= 8
    return msr['kwh'][mo] * (r['kwhSummer'] if summer else r['kwhWinter']) + msr['kw'][mo] * (r['kwSummer'] if summer else r['kwWinter']) + msr['gas'][mo] * r['thermRate'] + msr['propane'][mo] * r['gallonRate']
for qi, q in enumerate(QUARTERS):
    v = sum(msr_month(mo) for mo in range(qi * 3, qi * 3 + 3))
    add(f'target.{q}', f'Allocated target of {q} 2026 (measure dollars of its three months)', 'sum over months of kWh x seasonal kWh rate + therms x therm rate', v, 'USD', 'whole dollars', ['report-quarterly-pdf', 'report-quarterly-word'], usd(v, 0))
annual = sum(msr_month(mo) for mo in range(12))
cost_net = sum(c['amount'] * (1.12 * 1.25 if c['kind'] == 'thirdParty' else 1) for c in msr['costLines'])
add('measures.annual', 'Annual savings of the selected measure', 'sum of the 12 months', annual, 'USD', 'whole dollars', ['tab-savings'], usd(annual, 0))
add('measures.payback', 'Simple payback of the measure', f'client cost {cost_net:,.0f} (quote + 12% overhead, then + 25% profit) / annual savings {annual:,.0f}', cost_net / annual, 'years', '2 decimals', ['tab-savings'], num_str(cost_net / annual, 1) + num_str(cost_net / annual, 2))

# ---- BAS trend file planted by tools/section-s10-common.js trendCsv: 14 days from Monday 2026-02-02, one AHU, 15-minute rows ----
# weekday (06:00-18:00 occupied): fan runs 05:00-20:00 = 3.0 h after hours; heating and cooling valves both 50 for 10:00-12:00 = 2.0 h;
# supply 70 against set point 55 for 12:00-13:00 = 1.0 h; damper 10 + cooling 30 for 14:00-16:00 = 2.0 h economizer.
# Saturday and Sunday: fan 05:00-20:00 = 15.0 h after hours, 2.0 h simultaneous heating and cooling.
d0 = datetime.date(2026, 2, 2)
days = [d0 + datetime.timedelta(days=i) for i in range(14)]
wk = [d for d in days if d.weekday() < 5]; we = [d for d in days if d.weekday() >= 5]
hours = {'afterHours': 3 * len(wk) + 15 * len(we), 'shc': 2 * len(days), 'economizer': 2 * len(wk), 'setpointDeviation': 1 * len(wk)}
for k, v in hours.items():
    add(f'trend.AHU-1.{k}', f'Planted {k} hours in the 14-day trend file of AHU-1', f'{len(wk)} weekdays and {len(we)} weekend days x the hours per day above', float(v), 'hours', 'whole hours', ['bas-trends-import-result', 'bas-trends-faults'], [str(v)])
add('trend.AHU-1.days', 'Days in the trend file', '14 days of 96 rows', 14, 'days', 'none', ['bas-trends-import-result'], ['14 days imported', '1,344 rows'])

# ---- planted cases ----
add('planted.estimated', 'The bill of E2 in 2026-03 carries estimated = true (a utility estimated read); its use and rates count like any bill', 'sav.mTpElec2.2026-03 is computed from that bill like the others', True, 'flag', 'none', ['utility-meter-performance'], [])
add('planted.missing', 'The gas bill of G2 in 2026-05 is missing', 'no bill in the seed', True, 'flag', 'none', ['utility-bills'], [])
add('planted.rate', 'kWh rate steps from 0.060 to 0.066 at 2026-07', 'rate = kWh dollars / kWh', {'before': 0.06, 'after': 0.066}, 'USD/kWh', '3 decimals', ['utility-meter-performance'], ['0.060', '0.066'])
add('planted.demand', 'E1 Actual kW steps up from 2026-08 (baseline kW + 20)', 'kW saving of 2026-08 = (baseline kW - actual kW) x 8.50', None, 'kW', 'none', ['utility-meter-performance'], [])

json.dump({'project_id': PID, 'answers': ans, 'rows': rows}, open(out_path, 'w', encoding='utf8'), indent=1)
print(f'{len(ans)} answers written to {out_path}')
for q in QUARTERS:
    for a in ans:
        if a['id'] == f'sav.{q}.project': print(q, 'project', round(a['value'], 4))
