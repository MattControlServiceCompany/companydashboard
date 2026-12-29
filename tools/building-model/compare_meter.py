#!/usr/bin/env python
"""
Compare one model run with the measured electric power of the whole building (building.json, "meters").

Usage : python compare_meter.py <data folder> <run name>
Reads : <data>/building.json, <data>/trends, <data>/weather/weather-hourly.csv, <data>/model/runs/<run>/hourly.npz
Writes: <data>/model/runs/<run>/meter-calibration.json, meter-by-month.csv
Only hours with a measured value are used, for the meter and for the model. Statistics: ASHRAE Guideline 14 (calibrate.stats).
Even weeks are for the tuning, odd weeks are the check with data that the tuning did not use.
"""
import sys, os, json, csv
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import twin_data
from calibrate import stats

J_PER_KWH = 3.6e6


def main():
    data, run = sys.argv[1:3]
    rd = os.path.join(data, 'model', 'runs', run)
    B = json.load(open(os.path.join(data, 'building.json'), encoding='utf-8'))
    H = twin_data.Hourly(os.path.join(data, 'trends'))
    meter = B['meters']['electric_kw']
    meas = np.array(twin_data.model_series(H, H.get(meter['unit_ref'], meter['path'])), dtype=float)
    hz = np.load(os.path.join(rd, 'hourly.npz'))
    names = {k.split('|')[0]: k for k in hz.files if ':Electricity' in k.split('|')[0] or k.startswith('Electricity:Facility')}
    use = {k: hz[v].astype(float) / J_PER_KWH for k, v in names.items()}
    model = use.pop('Electricity:Facility')
    heater = {k: hz[k].astype(float) / J_PER_KWH for k in hz.files if k.startswith('Heating Coil Electricity Energy|')}
    oa_heat = sum((v for k, v in heater.items() if B['outdoor_air_unit']['unit'].upper() in k.upper()), np.zeros(8760))
    hours = twin_data.model_hours()
    month = np.array([t.month for t in hours])
    hod = np.array([t.hour for t in hours])
    week = np.arange(8760) // 168
    ok = np.isfinite(meas)
    rows = []
    for mo in range(1, 13):
        s = ok & (month == mo)
        rows.append([mo, int(s.sum()), meas[s].sum(), model[s].sum()] + [use[k][s].sum() for k in sorted(use)] + [oa_heat[s].sum()])
    head = ['month', 'hours', 'measured kWh', 'model kWh'] + sorted(use) + ['outdoor air heater']
    out = {'run': run, 'measured_kwh': float(meas[ok].sum()), 'model_kwh': float(model[ok].sum()), 'model_year_kwh': float(model.sum())}
    out['month_nmbe'], out['month_cvrmse'] = stats([r[2] for r in rows], [r[3] for r in rows])
    out['hour_nmbe'], out['hour_cvrmse'] = stats(meas[ok], model[ok])
    for label, side in (('even_weeks', 0), ('odd_weeks', 1)):
        s = ok & (week % 2 == side)
        m = [mo for mo in range(1, 13) if (s & (month == mo)).any()]
        out[label + '_month_nmbe'], out[label + '_month_cvrmse'] = stats([meas[s & (month == mo)].sum() for mo in m], [model[s & (month == mo)].sum() for mo in m])
    out['passes_guideline_14_months'] = bool(abs(out['month_nmbe']) <= 5 and out['month_cvrmse'] <= 15)
    out['passes_guideline_14_hours'] = bool(abs(out['hour_nmbe']) <= 10 and out['hour_cvrmse'] <= 30)
    json.dump(out, open(os.path.join(rd, 'meter-calibration.json'), 'w', encoding='utf-8'), indent=1)
    with open(os.path.join(rd, 'meter-by-month.csv'), 'w', encoding='utf-8', newline='') as f:
        w = csv.writer(f)
        w.writerow(head)
        w.writerows([r[:2] + ['%.0f' % x for x in r[2:]] for r in rows])
    print(' '.join('%9s' % h.split(':')[0][:9] for h in head))
    for r in rows + [['all', sum(r[1] for r in rows)] + [sum(r[i] for r in rows) for i in range(2, len(head))]]:
        print(' '.join('%9s' % (x if isinstance(x, (str, int)) else '%.0f' % x) for x in r))
    print({k: (round(v, 1) if isinstance(v, float) else v) for k, v in out.items()})
    wx = list(csv.DictReader(open(os.path.join(data, 'weather', 'weather-hourly.csv'), encoding='utf-8')))
    if len(wx) == 8760:
        t = np.array([float(r['dry_bulb_c']) if r['dry_bulb_c'] else np.nan for r in wx]) * 1.8 + 32
        on = np.array(twin_data.model_series(H, H.get(B['outdoor_air_unit']['unit_ref'], B['outdoor_air_unit']['trend']['on'])), dtype=float)
        print('kW measured/model by outdoor temperature; outdoor air unit off | on')
        for lo in range(0, 100, 10):
            line = '%3d F' % lo
            for state in (0, 1):
                s = ok & (t >= lo) & (t < lo + 10) & (np.round(on) == state)
                line += ' | %5.1f %5.1f (%4d h)' % (meas[s].mean(), model[s].mean(), s.sum()) if s.sum() > 5 else ' |     -'
            print(line)
    print('hour of day, Apr to Oct: measured', np.round([meas[ok & (hod == h) & (month > 3) & (month < 11)].mean() for h in range(0, 24, 2)], 1))
    print('hour of day, Apr to Oct: model   ', np.round([model[ok & (hod == h) & (month > 3) & (month < 11)].mean() for h in range(0, 24, 2)], 1))


if __name__ == '__main__':
    main()
