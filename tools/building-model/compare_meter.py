#!/usr/bin/env python
"""
Compare one model run with the measured electric power of the whole building (building.json, "meters").

Usage : python compare_meter.py <data folder> <run name> [--all-weeks]
Reads : <data>/building.json, <data>/trends, <data>/weather/weather-hourly.csv, <data>/model/runs/<run>/hourly.npz
Writes: <data>/model/runs/<run>/meter-calibration.json, meter-by-month.csv
Only hours with a measured value are used, for the meter and for the model. Statistics: ASHRAE Guideline 14 (calibrate.stats).
Even weeks are for the tuning, odd weeks are the check with data that the tuning did not use: without --all-weeks the
screen shows only the even weeks. The files always hold all weeks.
"""
import sys, os, json, csv
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import twin_data
from calibrate import stats

J_PER_KWH = 3.6e6
J_PER_THERM = 1.05506e8


def main():
    data, run = sys.argv[1:3]
    all_weeks = '--all-weeks' in sys.argv
    rd = os.path.join(data, 'model', 'runs', run)
    B = json.load(open(os.path.join(data, 'building.json'), encoding='utf-8'))
    H = twin_data.Hourly(os.path.join(data, 'trends'))
    meter = B['meters']['electric_kw']
    meas = np.array(twin_data.model_series(H, H.get(meter['unit_ref'], meter['path'])), dtype=float)
    if meter.get('fill_path'):
        meas = np.where(np.isfinite(meas), meas, np.array(twin_data.model_series(H, H.get(meter['unit_ref'], meter['fill_path'])), dtype=float))
    hz = np.load(os.path.join(rd, 'hourly.npz'))
    names = {k.split('|')[0]: k for k in hz.files if ':Electricity' in k.split('|')[0] or k.startswith('Electricity:Facility')}
    use = {k: hz[v].astype(float) / J_PER_KWH for k, v in names.items()}
    model = use.pop('Electricity:Facility')
    heater = {k: hz[k].astype(float) / J_PER_KWH for k in hz.files if k.startswith('Heating Coil Electricity Energy|')}
    oa_unit = B.get('outdoor_air_unit')
    if oa_unit:
        use['outdoor air heater'] = sum((v for k, v in heater.items() if oa_unit['unit'].upper() in k.upper()), np.zeros(8760))
    hours = twin_data.model_hours()
    month = np.array([t.month for t in hours])
    hod = np.array([t.hour for t in hours])
    week = np.arange(8760) // 168
    ok = np.isfinite(meas)

    def month_row(mo, hours_used):
        s = hours_used & (month == mo)
        return [mo, int(s.sum()), meas[s].sum(), model[s].sum()] + [use[k][s].sum() for k in sorted(use)]

    rows = [month_row(mo, ok) for mo in range(1, 13)]
    head = ['month', 'hours', 'measured kWh', 'model kWh'] + sorted(use)
    out = {'run': run, 'measured_kwh': float(meas[ok].sum()), 'model_kwh': float(model[ok].sum()), 'model_year_kwh': float(model.sum())}
    out['month_nmbe'], out['month_cvrmse'] = stats([r[2] for r in rows], [r[3] for r in rows])
    out['hour_nmbe'], out['hour_cvrmse'] = stats(meas[ok], model[ok])
    for label, side in (('even_weeks', 0), ('odd_weeks', 1)):
        s = ok & (week % 2 == side)
        m = [mo for mo in range(1, 13) if (s & (month == mo)).any()]
        out[label + '_hour_nmbe'], out[label + '_hour_cvrmse'] = stats(meas[s], model[s])
        out[label + '_month_nmbe'], out[label + '_month_cvrmse'] = stats([meas[s & (month == mo)].sum() for mo in m], [model[s & (month == mo)].sum() for mo in m])
    out['passes_guideline_14_months'] = bool(abs(out['month_nmbe']) <= 5 and out['month_cvrmse'] <= 15)
    out['passes_guideline_14_hours'] = bool(abs(out['hour_nmbe']) <= 10 and out['hour_cvrmse'] <= 30)
    json.dump(out, open(os.path.join(rd, 'meter-calibration.json'), 'w', encoding='utf-8'), indent=1)
    with open(os.path.join(rd, 'meter-by-month.csv'), 'w', encoding='utf-8', newline='') as f:
        w = csv.writer(f)
        w.writerow(head)
        w.writerows([r[:2] + ['%.0f' % x for x in r[2:]] for r in rows])
    print(' '.join('%9s' % h.split(':')[0][:9] for h in head))
    shown = rows if all_weeks else [month_row(mo, ok & (week % 2 == 0)) for mo in range(1, 13)]
    for r in shown + [['all', sum(r[1] for r in shown)] + [sum(r[i] for r in shown) for i in range(2, len(head))]]:
        print(' '.join('%9s' % (x if isinstance(x, (str, int)) else '%.0f' % x) for x in r))
    print({k: (round(v, 1) if isinstance(v, float) else v) for k, v in out.items() if all_weeks or k == 'run' or k.startswith('even')})
    wx = list(csv.DictReader(open(os.path.join(data, 'weather', 'weather-hourly.csv'), encoding='utf-8')))
    if len(wx) == 8760:
        # the even weeks only: the odd weeks stay unseen until the tuning is complete
        t = np.array([float(r['dry_bulb_c']) if r['dry_bulb_c'] else np.nan for r in wx]) * 1.8 + 32
        if oa_unit:
            state = np.round(np.array(twin_data.model_series(H, H.get(oa_unit['unit_ref'], oa_unit['trend']['on'])), dtype=float))
            groups = [('outdoor air unit off', state == 0), ('on', state == 1)]
        else:
            weekday = np.array([x.weekday() < 5 for x in hours])
            groups = [('weekday 5-8', weekday & (hod >= 5) & (hod < 8)), ('weekday 8-16', weekday & (hod >= 8) & (hod < 16)), ('weekday 16-22', weekday & (hod >= 16) & (hod < 22)), ('night', (hod >= 22) | (hod < 5)), ('weekend day', ~weekday & (hod >= 5) & (hod < 22))]
        print('even weeks, kW measured/model by outdoor temperature: ' + ' | '.join(g[0] for g in groups))
        for lo in range(0, 100, 10):
            line = '%3d F' % lo
            for _, group in groups:
                s = ok & (week % 2 == 0) & (t >= lo) & (t < lo + 10) & group
                line += ' | %5.1f %5.1f (%4d h)' % (meas[s].mean(), model[s].mean(), s.sum()) if s.sum() > 5 else ' |     -'
            print(line)
    bills = B['meters'].get('gas_bills_therms')
    if bills:
        gas = hz[next(k for k in hz.files if k.startswith('Heating:NaturalGas'))].astype(float) / J_PER_THERM
        day = np.array([x.strftime('%Y-%m-%d') for x in hours])
        gas_rows = []
        for start, end, therms in bills:
            inside = (day >= start) & (day < end)
            gas_rows.append([start, end, therms, round(float(gas[inside].sum()), 1)])
        out['gas_bill_therms'], out['gas_model_therms'] = sum(r[2] for r in gas_rows), round(sum(r[3] for r in gas_rows), 1)
        out['gas_nmbe'], out['gas_cvrmse'] = stats([r[2] for r in gas_rows], [r[3] for r in gas_rows])
        json.dump(out, open(os.path.join(rd, 'meter-calibration.json'), 'w', encoding='utf-8'), indent=1)
        print('gas, therms bill/model:', ' '.join('%s %.0f/%.0f' % (r[0][2:7], r[2], r[3]) for r in gas_rows), 'NMBE %.1f CV(RMSE) %.1f' % (out['gas_nmbe'], out['gas_cvrmse']))
    print('even weeks, hour of day, Apr to Oct: measured', np.round([meas[ok & (week % 2 == 0) & (hod == h) & (month > 3) & (month < 11)].mean() for h in range(0, 24, 2)], 1))
    print('even weeks, hour of day, Apr to Oct: model   ', np.round([model[ok & (week % 2 == 0) & (hod == h) & (month > 3) & (month < 11)].mean() for h in range(0, 24, 2)], 1))


if __name__ == '__main__':
    main()
