#!/usr/bin/env python
"""
One local HTML file that shows the building, the measured data and the model results. No network, no outside file.

Usage : python build_viewer.py <data folder> <base run> <out html> [--what-if <run> ...]
Reads : <data>/model/zones.json, <data>/geometry/footprint.npy, <data>/weather/weather-hourly.csv,
        <data>/model/runs/<run>/run.json, calibration.json, compare-hourly.npz (calibrate.py)
Time  : the page shows the hours in date order, 2025-12-01 to 2026-11-30, Central Standard Time.
"""
import sys, os, re, json, base64, csv, argparse, datetime
from html import escape
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
DEC_FIRST = list(range(8016, 8760)) + list(range(0, 8016))      # model year order -> date order


def checked_year_totals(data, run, base=None):
    """Year totals of a run. Stops when calibrate.py did not run after the last model run, or when the base run is newer than the what-if run."""
    folder = os.path.join(data, 'model', 'runs', run)
    made = {n: os.path.getmtime(os.path.join(folder, n)) for n in ('results.json', 'calibration.json')}
    if made['calibration.json'] < made['results.json']:
        sys.exit('STOP: calibration.json of %s is older than its model run. Run calibrate.py for this run first.' % run)
    if base and made['results.json'] < os.path.getmtime(os.path.join(data, 'model', 'runs', base, 'results.json')):
        sys.exit('STOP: the what-if run %s is older than the base run %s. Run it again first.' % (run, base))
    return json.load(open(os.path.join(folder, 'calibration.json'), encoding='utf-8'))['annual']


def pack(a, scale):
    v = np.where(np.isnan(a), -32768, np.clip(np.round(a * scale), -32000, 32000)).astype('<i2')
    return base64.b64encode(v.tobytes()).decode('ascii')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('data')
    ap.add_argument('run')
    ap.add_argument('out')
    ap.add_argument('--what-if', nargs='*', default=[])
    a = ap.parse_args()
    data = a.data
    Z = json.load(open(os.path.join(data, 'model', 'zones.json'), encoding='utf-8'))
    zin = {z['unit_ref']: z for z in Z['zones'] + [dict(b, polygons=[], area_name='No zone in the WebCTRL graphics', tag='', room='') for b in Z['unzoned_parts'][0]['boxes_without_polygon']]}
    rd = os.path.join(data, 'model', 'runs', a.run)
    R = json.load(open(os.path.join(rd, 'run.json'), encoding='utf-8'))
    C = json.load(open(os.path.join(rd, 'calibration.json'), encoding='utf-8'))
    cmp_ = np.load(os.path.join(rd, 'compare-hourly.npz'))
    fp = np.load(os.path.join(data, 'geometry', 'footprint.npy')).astype(bool)
    f = Z['feet_per_key_plan_pixel']
    KH = fp.shape[0]
    runs = []
    for y in range(KH):
        xs = np.nonzero(fp[y])[0]
        if len(xs):
            brk = np.nonzero(np.diff(xs) > 1)[0]
            st = [xs[0]] + [xs[i + 1] for i in brk]
            en = [xs[i] for i in brk] + [xs[-1]]
            for s0, e0 in zip(st, en):
                runs.append([round(float(s0) * f, 1), round(float(KH - y - 1) * f, 1), round(float(e0 + 1) * f, 1), round(float(KH - y) * f, 1)])
    ahu_name = {x['id']: '%s (%s)' % (x['name'], x['area_name']) for x in R['air_handlers']}
    zones = []
    for rz in R['zones']:
        z = zin.get(rz['unit_ref'])
        d = {'id': rz['id'], 'name': rz['name'], 'kind': rz['kind'], 'area': round(rz['floor_area_ft2']), 'ahu': ahu_name.get(rz['air_handler'], 'None (own cooling unit)' if z else ''),
             'ideal': rz['ideal_air'], 'polys': [], 'set': {}, 'tag': '', 'room': '', 'part': ''}
        if z:
            d.update({'tag': z['tag'], 'room': z['room'], 'part': z['area_name'], 'polys': [p['points'] for p in z['polygons']],
                      'set': {k: [v['value'], v['source']] for k, v in z['settings'].items()}})
        else:
            d['boxes'] = rz['boxes']
            d['part'] = 'No zone in the WebCTRL graphics'
        zones.append(d)
    w = list(csv.DictReader(open(os.path.join(data, 'weather', 'weather-hourly.csv'), encoding='utf-8')))
    oat = np.array([float(r['dry_bulb_c']) for r in w]) * 1.8 + 32
    series = {k: pack(cmp_[k][:, DEC_FIRST], 10) for k in ('temp_measured_f', 'temp_model_f', 'flow_measured_cfm', 'flow_model_cfm', 'cool_setpoint_f', 'heat_setpoint_f')}
    series['outdoor_f'] = pack(oat[DEC_FIRST], 10)
    mo = [C['months']['month'].index(m) for m in sorted(C['months']['month'])]          # date order of the months
    months = {k: [v[i] for i in mo] for k, v in C['months'].items()}
    pp = os.path.join(data, 'model', 'special-periods.json')          # times when the building did not run in its normal way (written by hand, with the sources)
    periods = json.load(open(pp, encoding='utf-8')) if os.path.exists(pp) else []
    what = [{'run': a.run, 'label': R['label'], 'base': True, 'annual': checked_year_totals(data, a.run)}]
    for wr in a.what_if:
        wd = os.path.join(data, 'model', 'runs', wr)
        name = json.load(open(os.path.join(wd, 'run.json'), encoding='utf-8'))['label']
        name = name[len(R['label']) + 2:] if name.startswith(R['label'] + ': ') else name          # "Version 3: typical week" -> "typical week"
        name = re.sub(r'(\d) F\b', '\\1 °F', name)
        annual = checked_year_totals(data, wr, a.run)
        run_months = json.load(open(os.path.join(wd, 'calibration.json'), encoding='utf-8'))['months']
        assert run_months['month'] == C['months']['month']
        change = [v - b for v, b in zip(run_months['model_electricity_kwh'], C['months']['model_electricity_kwh'])]
        in_period = [round(sum(c for c, m in zip(change, run_months['month']) if p['first_month'] <= m <= p['last_month'])) for p in periods]
        what.append({'run': wr, 'label': name[:1].upper() + name[1:], 'base': False, 'annual': annual, 'electricity_change_in_period_kwh': in_period})
    gas = None
    gp = os.path.join(rd, 'gas-account.json')
    if os.path.exists(gp):
        g = json.load(open(gp, encoding='utf-8'))
        mh = g['measured_heat_on_the_hot_water']
        gas = {'site_therms': g['site_record']['therms'], 'site_year': g['site_record']['year'], 'measured_heat_kwh': mh['sum_kwh'], 'measured_heat_therms': mh['sum_therms_of_heat'],
               'gas_for_measured_heat_therms': [v for k, v in mh.items() if k.startswith('gas_for_this_heat')][0], 'share_percent': mh['share_of_site_record_percent'], 'model_therms': g['model']['gas_therms']}
    D = {'building': Z['building'], 'backup': Z['backup']['backupLocal'], 'built': datetime.datetime.now().strftime('%Y-%m-%d %H:%M'), 'gross': Z['gross_area_ft2'], 'systems': R['systems'],
         'zones': zones, 'footprint': runs, 'series': series, 'months': months, 'stats': C['statistics'], 'zone_temperature': C['zone_temperature'], 'what_if': what, 'chiller_check': C.get('chiller_check'), 'box_airflow': C.get('box_airflow_fan_on'), 'gas': gas,
         'periods': [{k: p[k] for k in ('name', 'first_month', 'last_month', 'text')} for p in periods],
         'unused_weeks': C['weeks_not_used_in_the_tuning'], 'site_electricity': [[int(y), v['kwh']] for y, v in sorted(json.load(open(os.path.join(data, 'model', 'site-utility-years.json'), encoding='utf-8'))['years'].items())]}
    html = open(os.path.join(HERE, 'viewer-template.html'), encoding='utf-8').read()
    html = html.replace('<title>Building model</title>', '<title>Building model, %s</title>' % escape(R['label'][:1].lower() + R['label'][1:]))          # the site shows this name in its list
    html = html.replace('/*DATA*/null', json.dumps(D, separators=(',', ':')).replace('</', '<\\/'))
    open(a.out, 'w', encoding='utf-8').write(html)
    print('written', a.out, '%.1f MB' % (os.path.getsize(a.out) / 1e6), 'zones', len(zones), 'what-if runs', len(what) - 1)


if __name__ == '__main__':
    main()
