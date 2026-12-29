#!/usr/bin/env python
"""
One HTML page of a building model for a phone or a PC: 3D view of the real building, zone temperatures, model against the electric meter, uses, what-if runs.

Usage : python build_model_page.py <data folder> <run> <out html>
Reads : <data>/building.json, the newest <data>/scene/*scene-architecture.json and *scene-services.json, <data>/model/page.json (title, notes, what-if runs, cost of one kWh), <data>/trends,
        <data>/model/runs/<run>/hourly.npz, meter-calibration.json, meter-by-month.csv
The page shows only values from these files. It holds no user data and no BAS address.
"""
import sys, os, csv, json
from html import escape
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import twin_data
from description_tools import polygon_area

J_PER_KWH = 3.6e6
USES = {'Cooling:Electricity': 'Cooling', 'Heating:Electricity': 'Heating', 'Fans:Electricity': 'Fans', 'InteriorEquipment:Electricity': 'Equipment', 'InteriorLights:Electricity': 'Inside lights',
        'ExteriorLights:Electricity': 'Outside lights', 'ExteriorEquipment:Electricity': 'Exhaust fan of the outdoor air unit', 'HeatRecovery:Electricity': 'Heat recovery wheel', 'Pumps:Electricity': 'Pumps', 'HeatRejection:Electricity': 'Cooling tower'}


def zone_trends(B):
    """Unit reference with the measured temperature of each zone."""
    out = {u['zone']: u['unit_ref'] for u in B.get('vrf', {}).get('units', [])}
    for box in B.get('vav_boxes', []):
        for z in box['zones']:
            out.setdefault(z, box['unit_ref'])
    out.update({u['zone']: u['unit_ref'] for u in B.get('rooftop_units', []) if 'zone' in u})
    out.update({u['zone']: u['unit_ref'] for u in B.get('unit_heaters', [])})
    return out


def average_days(series, month, hour):
    """Mean of each month and hour of the day, in tenths; None without data."""
    out = []
    for mo in range(1, 13):
        for h in range(24):
            x = series[(month == mo) & (hour == h)]
            x = x[np.isfinite(x)]
            out.append(int(round(float(x.mean()) * 10)) if len(x) else None)
    return out


def round_off(x, digits=2):
    """Shorter numbers for the page: the drawings are not more exact than 0.01 ft."""
    if isinstance(x, float):
        return round(x, digits)
    if isinstance(x, list):
        return [round_off(v, digits) for v in x]
    if isinstance(x, dict):
        return {k: round_off(v, digits) for k, v in x.items() if k not in ('source', 'class') and v not in (None, '', [])}
    return x


def read_scene(load, data, B, page):
    """Architecture and services of the 3D view. Positions and sizes go to the page; the source of each value stays in the scene file."""
    scene = {name: load('scene', sorted(f for f in os.listdir(os.path.join(data, 'scene')) if f.endswith('scene-%s.json' % name))[-1]) for name in ('architecture', 'services')}
    for part in scene.values():
        part.pop('notes', None)
        part.pop('frames', None)
    outside_line = scene['architecture'].pop('outside_line', None) or B['outside_line']
    return round_off(dict(scene, outside_line=outside_line, latitude=B['latitude'], longitude=B['longitude'], utc_offset=B['utc_offset'], **page.get('scene', {})))


def main():
    data, run, out = sys.argv[1:4]
    rd = os.path.join(data, 'model', 'runs', run)
    load = lambda *p: json.load(open(os.path.join(data, *p), encoding='utf-8'))
    B, page, meter = load('building.json'), load('model', 'page.json'), load('model', 'runs', run, 'meter-calibration.json')
    H = twin_data.Hourly(os.path.join(data, 'trends'))
    hz = np.load(os.path.join(rd, 'hourly.npz'))
    hours = twin_data.model_hours()
    month, hour = np.array([t.month for t in hours]), np.array([t.hour for t in hours])
    trends = zone_trends(B)
    zones = []
    for z in B['zones']:
        p = z['polygon']
        measured = H.get(trends[z['id']], 'setpoint/zone_temp_trend_log') if z['id'] in trends else None
        zones.append({'name': z['name'], 'unit': z['unit'], 'area': round(abs(polygon_area(p))), 'polygon': p, 'middle': [round(sum(v[i] for v in p) / len(p), 1) for i in (0, 1)],
                      'model': average_days(hz['Zone Mean Air Temperature|' + z['id'].upper()] * 1.8 + 32, month, hour), 'measured': None if measured is None else average_days(np.array(twin_data.model_series(H, measured), dtype=float), month, hour)})
    rows = list(csv.DictReader(open(os.path.join(rd, 'meter-by-month.csv'), encoding='utf-8')))
    uses = {}
    for k in hz.files:
        name = k.split('|')[0]
        if name in USES:
            uses[page.get('use_names', {}).get(name, USES[name])] = float(hz[k].sum()) / J_PER_KWH
    year = meter['model_year_kwh']
    if abs(sum(uses.values()) - year) > 0.005 * year:
        sys.exit('STOP: the uses add up to %.0f kWh, the model year is %.0f kWh' % (sum(uses.values()), year))
    rate = np.broadcast_to(page['dollars_per_kwh'], 12)      # one number, or one for each month January to December
    electricity = lambda z: z[next(k for k in z.files if k.startswith('Electricity:Facility'))] / J_PER_KWH
    whats = []
    for w in page['what_if']:
        saved = electricity(hz) - electricity(np.load(os.path.join(data, 'model', 'runs', w['run'], 'hourly.npz')))
        whats.append({'t': w['text'], 'v': round(float(saved.sum())), 'd': round(float((saved * rate[month - 1]).sum())), 'key': w.get('all', False)})
    D = {'text': page['text'], 'notes': page['notes'], 'years': [next(t.year for t in hours if t.month == m) for m in range(1, 13)], 'start': next(i for i, z in enumerate(B['zones']) if z['id'] == page['first_zone']),
         'facts': [['%s kWh' % format(round(meter['measured_kwh']), ','), 'Electric meter, %s of 8,760 hours' % format(sum(int(r['hours']) for r in rows), ',')], ['%s kWh' % format(round(meter['model_kwh']), ','), 'Model, the same hours'],
                   ['%.1f %%' % meter['month_cvrmse'], 'Monthly error, CV(RMSE). Limit of ASHRAE Guideline 14: 15 %'], ['%.1f %%' % meter['hour_cvrmse'], 'Hourly error, CV(RMSE). Limit of ASHRAE Guideline 14: 30 %']],
         'zones': zones, 'scene': read_scene(load, data, B, page), 'months': [[int(r['measured kWh']), int(r['model kWh'])] for r in rows], 'uses': [{'t': k, 'v': round(v)} for k, v in sorted(uses.items(), key=lambda x: -x[1]) if v >= 1], 'year': year, 'whats': whats}
    html = open(os.path.join(HERE, 'model-page-template.html'), encoding='utf-8').read()
    html = html.replace('<title>Building model</title>', '<title>%s</title>' % escape(page['title'])).replace('SEARCH_TEXT', escape(page['search'], quote=True))
    html = html.replace('/*VIEWER*/', open(os.path.join(HERE, 'building-viewer.js'), encoding='utf-8').read())
    html = html.replace('/*DATA*/null', json.dumps(D, separators=(',', ':'), ensure_ascii=False).replace('</', '<\\/'))
    open(out, 'w', encoding='utf-8', newline='\n').write(html)
    print('written', out, '%.0f KB' % (os.path.getsize(out) / 1e3), [(w['t'], w['v'], w['d']) for w in whats], uses)


if __name__ == '__main__':
    main()
