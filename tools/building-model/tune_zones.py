#!/usr/bin/env python
"""
Daily heat balance of each zone, from the measured data and from one model run, and the zone values that make the two agree.

Usage : python tune_zones.py <data folder> duct-rise                     -> <data>/model/duct-rise.json
        python tune_zones.py <data folder> start                         -> <data>/model/zone-tuning.json, round 0 (values of assumptions.json)
        python tune_zones.py <data folder> update <run> [--step 1.0] [--only-own-values | --keep-loss]     -> the next round in zone-tuning.json, from the differences of that run
        python tune_zones.py <data folder> check  <run>                  -> prints the two fits, writes nothing

Heat balance of a day (mean W):
    heat of the air system to the zone = UA x (zone - outdoor temperature) + L x (zone - outdoor temperature)^2 in the hours with the fan on - gains of a weekday or of a weekend day - A x sun on the horizontal + C x change of the zone temperature from the day before
    heat of the air system, measured   = 1.08 x box airflow x (box supply air temperature - zone temperature), 0 with the fan off
UA, L (air through doors and leaks: its flow grows with the temperature difference; 0 when the fit gives a value below 0), the two gains, A and C come from a least squares fit over the days. The same fit reads the model run, with the zone temperature and the air system heat of the model. The differences of UA, L and of the
gains go to the model: more or less outside air leak of the zone (in the hours with the fan on), more or less power of equipment, and less power of lights when the
measured gains of weekdays and weekend days differ by less than the lights of the model. The fit of the measured data uses the EVEN weeks only: calibrate.py shows the
agreement for the odd weeks too, which were not used here.

Duct rise: box supply air temperature - air handler supply air temperature in the hours with the heating valve closed and the fan on. For each air handler and month: median of the boxes, each box weighted
with its airflow.
"""
import sys, os, json, csv, argparse
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import twin_data

W_PER_BTUH = 1.0 / 3.412142
CLEAR_FIT_R2 = 0.8                     # rule for the glass share and the inside mass of one zone: a clear fit only
WINDOW_MIN_GAP_M2 = 1.0                # and a sun gain that is at least this much larger than the gain of the model
MASS_MIN_RATIO = 1.5                   # inside mass of one zone: the measured storage is at least this many times the storage of the model
MASS_W_PER_F_DAY_M2 = 0.62             # storage of 1 m2 of the inside mass (0.15 m wood: 0.96 W per F per day at full depth, 65 % of it in a day: assumption). The next round corrects it
MASS_MAX_FACTOR = 8.0                  # m2 of inside mass for each m2 of floor
LESS_GLASS_LOSS_GAP_W_F = 20.0         # less glass for one zone: the model loses at least this much more heat than the measured data, with no extra loss left to take away
LEAST_GLASS_SHARE = 0.02               # and at least this share of glass stays
COLD_DIFFERENCE_F = 36.0               # difference of room and outdoor temperature at which a loss in W/F and a leak in W/F2 give the same heat
WALL_SUN_SHARE = 0.35                  # engineering assumption: sun on a wall / sun on the horizontal, as a mean of the year. Only the first step uses it; the next round corrects it
MIN_LIGHTS_W_FT2 = 0.3                 # engineering assumption: not below the lights of a new office with LED lights
ROOM_AIR_J_M3K = 1.168 * 1006.0        # 98.2 kPa, 20 C


def even_week_days(hours):
    return np.array([(hours[d * 24].timetuple().tm_yday // 7) % 2 == 0 for d in range(365)])


class Data(object):
    def __init__(self, data):
        self.data = data
        self.md = os.path.join(data, 'model')
        self.Z = json.load(open(os.path.join(self.md, 'zones.json'), encoding='utf-8'))
        self.S = json.load(open(os.path.join(self.md, 'systems.json'), encoding='utf-8'))
        self.A = json.load(open(os.path.join(self.md, 'assumptions.json'), encoding='utf-8'))
        self.H = twin_data.Hourly(os.path.join(data, 'trends'))
        self.hours = twin_data.model_hours()
        self.zero_errors = json.load(open(os.path.join(self.md, 'measured-systems.json'), encoding='utf-8'))['box_airflow_sensor_zero_error']['boxes']
        self.month = np.array([t.month for t in self.hours])
        w = list(csv.DictReader(open(os.path.join(data, 'weather', 'weather-hourly.csv'), encoding='utf-8')))
        self.out_f = np.array([float(r['dry_bulb_c']) for r in w]) * 1.8 + 32
        self.sun = np.array([float(r['sun_global_horizontal_wh_m2']) for r in w])
        self.weekday = np.array([self.hours[d * 24].weekday() < 5 for d in range(365)])
        self.ahu = {s['unit_ref']: s for s in self.S['air_handlers']}

    def series(self, ref, trend, role):
        return twin_data.model_series(self.H, self.H.get(ref, trend[role]['point_path'])) if role in trend else None

    def fan_share(self, z):
        """Share of the degree hours below 65 F with the fan of the air handler on: the extra loss of the model acts in these hours only (build_model.py)."""
        s = self.ahu[z['air_handler_ref']]
        on = np.nan_to_num(self.series(s['unit_ref'], s['trend'], 'fan_enable')) >= 0.5
        cold = np.maximum(65.0 - self.out_f, 0.0)
        return max(0.2, float((cold * on).sum() / cold.sum()))

    def boxes(self):
        """Plain boxes with supply air temperature, airflow and zone temperature: (box, supply air F, airflow cfm with the fan on, zone F, air handler supply F, fan on, heating valve % or None)."""
        part = self.Z['unzoned_parts'][0]
        for z in self.Z['zones'] + [dict(b, kind='vav') for b in part['boxes_without_polygon']]:
            t, s = z.get('trend', {}), self.ahu.get(z.get('air_handler_ref'))
            if z['kind'] != 'vav' or not s or not all(k in t for k in ('supply_temp', 'airflow', 'zone_temp')):
                continue
            on = self.series(s['unit_ref'], s['trend'], 'fan_enable')
            c = twin_data.usable_airflow(self.series(z['unit_ref'], t, 'airflow'), z, self.zero_errors)
            yield (z, self.series(z['unit_ref'], t, 'supply_temp'), np.where(on < 0.5, 0.0, np.where(np.isnan(on), np.nan, c)), self.series(z['unit_ref'], t, 'zone_temp'),
                   self.series(s['unit_ref'], s['trend'], 'supply_temp'), on, self.series(z['unit_ref'], t, 'heating_valve_percent'))

    def fit(self, q_w, zone_f, fan_on, days=None, leak=True):
        """[UA W/F, gains weekday W, gains weekend W, sun m2, storage W per (F per day), leak W/F2], R2, days"""
        dt = (zone_f - self.out_f).reshape(365, 24)
        q = q_w.reshape(365, 24)
        tz = zone_f.reshape(365, 24).mean(1)
        change = np.r_[np.nan, tz[1:] - tz[:-1]]
        ok = ~np.isnan(q).any(1) & ~np.isnan(dt).any(1) & ~np.isnan(change)
        if days is not None:
            ok &= days
        if ok.sum() < 100:
            return None
        a = np.c_[dt.mean(1), -self.weekday.astype(float), -(~self.weekday).astype(float), -self.sun.reshape(365, 24).mean(1), change,
                  (dt * np.abs(dt) * np.nan_to_num(fan_on).reshape(365, 24)).mean(1) * (1.0 if leak else 0.0)][ok]
        y = q.mean(1)[ok]
        x = np.linalg.lstsq(a, y, rcond=None)[0]
        if x[5] < 0:
            return self.fit(q_w, zone_f, fan_on, days, False)
        return x, float(1 - ((y - a @ x) ** 2).sum() / ((y - y.mean()) ** 2).sum()), int(ok.sum())


def weighted_median(v, w):
    o = np.argsort(v)
    c = np.cumsum(w[o])
    return float(v[o][np.searchsorted(c, c[-1] / 2.0)])


def duct_rise(D):
    by = {}
    boxes = []
    for z, dat, cfm, tz, sat, on, valve in D.boxes():
        if valve is None:
            continue
        ok = ~(np.isnan(valve) | np.isnan(dat) | np.isnan(cfm) | np.isnan(sat) | np.isnan(on)) & (on >= 1) & (cfm > 20) & (valve <= 0.01)
        if ok.sum() < 500:
            continue
        r = {'box': z['name'], 'unit_ref': z['unit_ref'], 'air_handler_ref': z['air_handler_ref'], 'hours': int(ok.sum()), 'rise_f_by_month': []}
        for m in range(1, 13):
            k = ok & (D.month == m)
            r['rise_f_by_month'].append(round(float(np.median((dat - sat)[k])), 2) if k.sum() >= 20 else None)
            if k.sum() >= 20:
                by.setdefault((z['air_handler_ref'], m), []).append((float(np.median((dat - sat)[k])), float(cfm[k].mean())))
        r['rise_f'] = round(float(np.median((dat - sat)[ok])), 2)
        r['rise_f_by_month'] = [r['rise_f'] if v is None else v for v in r['rise_f_by_month']]
        boxes.append(r)
    out = {'rule': __doc__.split('Duct rise:')[1].strip(), 'boxes': boxes, 'air_handlers': {}}
    for ref in D.ahu:
        v = [weighted_median(np.array([x[0] for x in by[(ref, m)]]), np.array([x[1] for x in by[(ref, m)]])) if (ref, m) in by else None for m in range(1, 13)]
        if all(x is not None for x in v):
            out['air_handlers'][ref] = {'name': D.ahu[ref]['name'], 'boxes': len([b for b in boxes if b['air_handler_ref'] == ref]), 'rise_f_by_month': [round(x, 2) for x in v]}
    out['mean_of_air_handlers_f_by_month'] = [round(float(np.mean([a['rise_f_by_month'][m] for a in out['air_handlers'].values()])), 2) for m in range(12)]
    json.dump(out, open(os.path.join(D.md, 'duct-rise.json'), 'w', encoding='utf-8'), indent=1)
    for ref, a in out['air_handlers'].items():
        print(a['name'], a['boxes'], 'boxes, F by month', a['rise_f_by_month'])
    print('mean', out['mean_of_air_handlers_f_by_month'])


def weekday_use(D, z):
    """Mean of the typical week of the occupied state on weekdays and on weekend days (the shape of the equipment power, build_model.py)."""
    occ = D.series(z['unit_ref'], z['trend'], 'occupied')
    if occ is None:
        return 1.0, 1.0
    how = np.array([t.weekday() * 24 + t.hour for t in D.hours])
    use = np.array([np.nan_to_num(np.nanmedian(occ[how == k])) for k in range(168)])
    return float(use[:120].mean()), float(use[120:].mean())


def start(D):
    v = lambda k: D.A[k]['value']
    W = v('equipment_w_m2') * 0.09290304
    L = v('lights_w_m2') * 0.09290304
    out = {'rule': __doc__.split('Heat balance of a day')[1].split('Duct rise:')[0].strip(), 'round': 0, 'rounds': [], 'zones': {}}
    for b in D.boxes():
        z = b[0]
        meas = D.fit(1.08 * b[2] * (b[1] - b[3]) * W_PER_BTUH, b[3], b[5], even_week_days(D.hours))
        if meas is None:
            print('not enough days:', z['name'])
            continue
        area = z.get('floor_area_ft2')
        out['zones'][z['unit_ref']] = {'name': z['name'], 'area_ft2': area, 'days': meas[2], 'measured_r2': round(meas[1], 2), 'measured_loss_w_per_f': round(float(meas[0][0]), 1),
                                       'measured_gains_weekday_w': round(float(meas[0][1])), 'measured_gains_weekend_w': round(float(meas[0][2])), 'measured_sun_m2': round(float(meas[0][3]), 2),
                                       'extra_outside_loss_w_per_f': 0.0, 'extra_outside_leak_w_per_f2': 0.0, 'lights_w': None if area is None else round(L * area, 1), 'equipment_base_w': None if area is None else round(v('equipment_fraction_unoccupied') * W * area, 1),
                                       'equipment_use_w': None if area is None else round((v('equipment_fraction_occupied') - v('equipment_fraction_unoccupied')) * W * area, 1)}
    json.dump(out, open(os.path.join(D.md, 'zone-tuning.json'), 'w', encoding='utf-8'), indent=1)
    print('round 0:', len(out['zones']), 'zones with a measured heat balance')


def compare(D, run):
    R = json.load(open(os.path.join(D.md, 'runs', run, 'run.json'), encoding='utf-8'))
    hz = np.load(os.path.join(D.md, 'runs', run, 'hourly.npz'))
    rid = {z['unit_ref']: z for z in R['zones'] if z['unit_ref']}
    for b in D.boxes():
        z = b[0]
        if z['unit_ref'] not in rid:
            continue
        q = 1.08 * b[2] * (b[1] - b[3]) * W_PER_BTUH
        zid = rid[z['unit_ref']]['id'].upper()
        kc = 'Zone Air System Sensible Cooling Energy|' + zid
        qm = (hz[kc.replace('Cooling', 'Heating')].astype(float) - hz[kc].astype(float)) / 3600.0
        tm = hz['Zone Mean Air Temperature|' + zid].astype(float) * 1.8 + 32
        even = even_week_days(D.hours)
        f1 = D.fit(q, b[3], b[5], even)
        f2 = f1 and D.fit(np.where(np.isnan(q) | np.isnan(b[3]), np.nan, qm), tm, b[5], even, f1[0][5] > 0)      # the same terms as the measured fit
        if f1 is not None and f2 is not None:
            yield z, rid[z['unit_ref']], f1, f2


def table(rows):
    print('%-42s %6s | %7s %7s | %7s %7s | %7s %7s | %5s %5s' % ('zone', 'ft2', 'UA W/F', 'model', 'weekday', 'model', 'weekend', 'model', 'R2', 'model'))
    s = np.zeros((2, 6))
    for z, rz, f1, f2 in rows:
        s[0] += f1[0]
        s[1] += f2[0]
        print('%-42s %6d | %7.1f %7.1f | %7.0f %7.0f | %7.0f %7.0f | %5.2f %5.2f' % (z['name'][-42:], rz['floor_area_ft2'], f1[0][0], f2[0][0], f1[0][1], f2[0][1], f1[0][2], f2[0][2], f1[1], f2[1]))
    print('sum: UA W/F %.0f model %.0f; weekday gains W %.0f model %.0f; weekend gains W %.0f model %.0f; sun m2 %.1f model %.1f; storage %.0f model %.0f; leak W/F2 %.1f model %.1f' % (
        s[0][0], s[1][0], s[0][1], s[1][1], s[0][2], s[1][2], s[0][3], s[1][3], s[0][4], s[1][4], s[0][5], s[1][5]))


def window_update(z, t, f1, f2, A, step):
    """New glass share of the outside wall of one zone, or None.
    The glass share is an assumption for all zones (no drawing). A zone whose measured heat follows the sun clearly more than the model gets more glass:
    fit R2 of CLEAR_FIT_R2 or better and a gap of WINDOW_MIN_GAP_M2 or more. A zone that has its own glass share already is always corrected again.
    A zone that loses clearly less heat than the model and follows the sun no more than the model gets less glass (LESS_GLASS_LOSS_GAP_W_F)."""
    wall_m2 = z.get('exterior_wall_ft', 0) * 0.3048 * A['zone_height_m']['value']
    if wall_m2 <= 0:
        return None
    gap = float(f1[0][3] - f2[0][3])
    usual, now = A['window_to_wall_ratio']['value'], t.get('window_share') or A['window_to_wall_ratio']['value']
    too_much_loss = float(f2[0][0] - f1[0][0])
    if now <= usual and f1[1] >= CLEAR_FIT_R2 and gap <= 0 and too_much_loss >= LESS_GLASS_LOSS_GAP_W_F and t['extra_outside_loss_w_per_f'] <= 0:
        glass_w_per_f_m2 = (A['window_u']['value'] - 1.0 / (A['wall_insulation_r']['value'] + 0.17)) / 1.8      # glass in place of wall; 0.17 m2 K/W = the two air films
        return round(max(LEAST_GLASS_SHARE, now - step * too_much_loss / (wall_m2 * glass_w_per_f_m2)), 3)
    if now < usual:
        return now
    if t.get('window_share') is None and (f1[1] < CLEAR_FIT_R2 or gap < WINDOW_MIN_GAP_M2):
        return None
    most = 0.9 * (A['zone_height_m']['value'] - 1.0) / A['zone_height_m']['value']      # the glass starts 0.9 m above the floor and ends below the roof (build_model.py)
    return round(min(most, max(usual, now + step * gap / (wall_m2 * A['window_shgc']['value'] * WALL_SUN_SHARE))), 3)


def mass_update(area_ft2, t, f1, f2, A, step):
    """New inside mass of one zone (m2 for each m2 of floor), or None. The inside mass is an assumption for all zones.
    A zone that stores clearly more heat in the measured data than in the model (MASS_MIN_RATIO) gets more mass. A zone with its own value is always corrected again."""
    measured, model = float(f1[0][4]), float(f2[0][4])
    if t.get('inside_mass_factor') is None and (f1[1] < CLEAR_FIT_R2 or model <= 0 or measured / model < MASS_MIN_RATIO):
        return None
    usual = A['internal_mass_area_factor']['value']
    now = t.get('inside_mass_factor') or usual
    return round(min(MASS_MAX_FACTOR, max(usual, now + step * (measured - model) / (area_ft2 * 0.09290304 * MASS_W_PER_F_DAY_M2))), 2)


def loss_update(t, measured, model, fan_share, step, keep_loss=False):
    """New extra loss (W/F) and new extra leak (W/F2) of one zone. A part of the loss gap that cannot come off the extra loss, because that is 0 already,
    comes off the extra leak at COLD_DIFFERENCE_F: the walls and the glass of the model lose that heat."""
    loss, rest = t['extra_outside_loss_w_per_f'], 0.0
    if not keep_loss:
        wanted = loss + step * float(measured[0] - model[0]) / fan_share
        rest = min(0.0, wanted)
        loss = min(max(0.0, wanted), max(0.0, float(measured[0])) / fan_share)      # not more than the full measured loss
    leak = t.get('extra_outside_leak_w_per_f2', 0.0) + step * float(measured[5] - model[5]) + rest / COLD_DIFFERENCE_F
    return round(loss, 1), round(min(max(0.0, leak), max(0.0, float(measured[5]))), 3)


def update(D, run, step, only_own_values=False, keep_loss=False):
    p = os.path.join(D.md, 'zone-tuning.json')
    T = json.load(open(p, encoding='utf-8'))
    rows = list(compare(D, run))
    table(rows)
    A = D.A
    for ref in set(D.zero_errors) & set(T['zones']):
        print('no own values for %s: its airflow sensor reads %d cfm with no airflow' % (T['zones'].pop(ref)['name'], D.zero_errors[ref]['reading_with_no_airflow_cfm']))
    W = A['equipment_w_m2']['value'] * 0.09290304
    for z, rz, f1, f2 in rows:
        t = T['zones'][z['unit_ref']]
        area = rz['floor_area_ft2']
        share = window_update(z, t, f1, f2, A, step)
        if share is not None:
            print('glass share of the outside wall of %s: %.3f -> %.3f (sun gain measured %.2f m2, model %.2f m2)' % (z['name'], t.get('window_share') or A['window_to_wall_ratio']['value'], share, f1[0][3], f2[0][3]))
            t['window_share'] = share
        mass = mass_update(area, t, f1, f2, A, step)
        if mass is not None:
            print('inside mass of %s: %.2f -> %.2f m2 for each m2 of floor (storage measured %.0f W per F per day, model %.0f)' % (z['name'], t.get('inside_mass_factor') or A['internal_mass_area_factor']['value'], mass, f1[0][4], f2[0][4]))
            t['inside_mass_factor'] = mass
        t['measured_sun_m2'], t['measured_storage_w_per_f_day'] = round(float(f1[0][3]), 2), round(float(f1[0][4]), 1)
        if only_own_values:
            continue      # loss, gains and equipment stay: one more step of them made the reheat heat of version 3 worse
        if t['equipment_base_w'] is None:
            t['area_ft2'] = round(area, 1)
            t['lights_w'] = round(A['lights_w_m2']['value'] * 0.09290304 * area, 1)
            t['equipment_base_w'] = round(A['equipment_fraction_unoccupied']['value'] * W * area, 1)
            t['equipment_use_w'] = round((A['equipment_fraction_occupied']['value'] - A['equipment_fraction_unoccupied']['value']) * W * area, 1)
        d = (f1[0] - f2[0]) * step
        t['extra_outside_loss_w_per_f'], t['extra_outside_leak_w_per_f2'] = loss_update(t, f1[0], f2[0], D.fan_share(z), step, keep_loss)
        t['measured_loss_w_per_f'], t['measured_leak_w_per_f2'], t['measured_r2'] = round(float(f1[0][0]), 1), round(float(f1[0][5]), 2), round(f1[1], 2)
        t['measured_gains_weekday_w'], t['measured_gains_weekend_w'] = round(float(f1[0][1])), round(float(f1[0][2]))
        wd, we = weekday_use(D, z)
        # equipment power = base + use x typical week: two gains (weekday, weekend day) give the two values
        day = t['equipment_base_w'] + t['equipment_use_w'] * wd + float(d[1])
        end = t['equipment_base_w'] + t['equipment_use_w'] * we + float(d[2])
        use = (day - end) / (wd - we) if wd - we > 0.05 else 0.0
        if use < 0:
            lo, lu = A['lights_fraction_occupied']['value'], A['lights_fraction_unoccupied']['value']
            less = min(t['lights_w'] - MIN_LIGHTS_W_FT2 * area, -use / (lo - lu))
            t['lights_w'] = round(t['lights_w'] - less, 1)
            day += less * (lu + (lo - lu) * wd)
            end += less * (lu + (lo - lu) * we)
            use = (day - end) / (wd - we)
        use = max(0.0, use)
        base = max(0.0, (5 * (day - use * wd) + 2 * (end - use * we)) / 7.0)
        t['equipment_base_w'], t['equipment_use_w'] = round(base, 1), round(use, 1)
    T['round'] += 1
    T['rounds'].append({'round': T['round'], 'from_run': run, 'step': step, 'changed': 'glass share and inside mass' if only_own_values else 'all but the loss at all temperatures' if keep_loss else 'all',
                        'sum_measured': [round(float(x), 1) for x in sum(r[2][0] for r in rows)], 'sum_model': [round(float(x), 1) for x in sum(r[3][0] for r in rows)]})
    json.dump(T, open(p, 'w', encoding='utf-8'), indent=1)
    print('round %d written: extra outside loss %.0f W/F in %d zones, lights %.0f W, equipment base %.0f W, use %.0f W' % (T['round'], sum(t['extra_outside_loss_w_per_f'] for t in T['zones'].values()),
          sum(1 for t in T['zones'].values() if t['extra_outside_loss_w_per_f'] > 0), sum(t['lights_w'] or 0 for t in T['zones'].values()), sum(t['equipment_base_w'] or 0 for t in T['zones'].values()), sum(t['equipment_use_w'] or 0 for t in T['zones'].values())))


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('data')
    ap.add_argument('what', choices=['duct-rise', 'start', 'update', 'check'])
    ap.add_argument('run', nargs='?')
    ap.add_argument('--step', type=float, default=1.0)
    ap.add_argument('--keep-loss', action='store_true', help='the loss at all temperatures stays: the fit cannot part it well from the loss that grows with the difference, and a full step of both goes too far')
    ap.add_argument('--only-own-values', action='store_true', help='change only the glass share and the inside mass; loss, gains and equipment stay')
    a = ap.parse_args()
    D = Data(a.data)
    if a.what == 'duct-rise':
        duct_rise(D)
    elif a.what == 'start':
        start(D)
    elif a.what == 'update':
        update(D, a.run, a.step, a.only_own_values, a.keep_loss)
    else:
        table(list(compare(D, a.run)))
