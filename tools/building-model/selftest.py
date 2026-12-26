"""Tests of the building model scripts with made-up data (no building data, no EnergyPlus). Run by tools/test-building-model-scripts-2026-12-25.js"""
import sys, os, io, zipfile
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True
import trend_store
import twin_data
import tune_zones
import build_model
import extract_floorplans

failed = []


def check(name, ok, detail=''):
    print('%s  %s%s' % ('PASS' if ok else 'FAIL', name, '' if ok else '  ' + str(detail)))
    if not ok:
        failed.append(name)


def stops(call):
    try:
        call()
    except SystemExit:
        return True
    return False


# ---- extra loss and extra leak of a zone
zone = {'extra_outside_loss_w_per_f': 10.0, 'extra_outside_leak_w_per_f2': 2.0}
measured, model = np.array([5.0, 0, 0, 0, 0, 3.0]), np.array([51.0, 0, 0, 0, 0, 3.0])
check('the loss gap comes off the extra loss first and the rest off the extra leak', tune_zones.loss_update(zone, measured, model, 1.0, 1.0) == (0.0, 1.0))
check('no change of the extra leak when the extra loss can take the gap', tune_zones.loss_update(dict(zone, extra_outside_loss_w_per_f=60.0), measured, model, 1.0, 1.0) == (5.0, 2.0))
check('the extra loss stays with --keep-loss', tune_zones.loss_update(zone, measured, model, 1.0, 1.0, True) == (10.0, 2.0))

# ---- airflow sensor that reads air with a shut damper
on, room, supply = np.ones(1000), np.full(1000, 72.0), np.full(1000, 55.0)
shut = np.where(np.arange(1000) < 700, 0.0, 40.0)
reading, set_point = np.where(shut < 1, 610.0, 800.0), np.where(shut < 1, 300.0, 1200.0)
check('a sensor with a zero error is found: shut damper, high reading, room air in the box', twin_data.airflow_zero_error(reading, shut, set_point, np.full(1000, 70.0), supply, room, on) == 610.0)
check('a damper that leaks is not a sensor error: supply air in the box', twin_data.airflow_zero_error(reading, shut, set_point, np.full(1000, 56.0), supply, room, on) is None)
check('a box with a good sensor has no zero error', twin_data.airflow_zero_error(np.where(shut < 1, 5.0, 800.0), shut, set_point, np.full(1000, 70.0), supply, room, on) is None)
check('the zero error is taken off the square of the airflow', abs(float(twin_data.true_airflow(1000.0, 600.0)) - 800.0) < 1e-6 and float(twin_data.true_airflow(500.0, 600.0)) == 0.0)
check('no reading of a box with a zero error is used', np.isnan(twin_data.usable_airflow(np.full(3, 100.0), {'unit_ref': '#box'}, {'#box': {}})).all() and not np.isnan(twin_data.usable_airflow(np.full(3, 100.0), {'unit_ref': '#other'}, {'#box': {}})).any())

# ---- heat of the supply fan
fan = {'c': [0.0, 1.0, 0.0, 0.0], 'w_cfm': 0.5, 'fmin': 0.2}
check('the fan heat gives the air temperature rise of the fan power', abs(float(build_model.fan_heat_rise_f(fan, np.array([5000.0]), 10000.0)[0]) - 2500 * 3.412142 / (1.08 * 5000)) < 1e-9)
check('the fan power does not go below its smallest flow share', abs(float(build_model.fan_heat_rise_f(fan, np.array([1000.0]), 10000.0)[0]) - 1000 * 3.412142 / (1.08 * 1000)) < 1e-9)

# ---- file names from the backup
folder = os.path.join('data', 'samples')
check('a unit reference cannot name another folder', all(os.path.dirname(trend_store.sample_file('data', r)) == folder for r in ('#../../x', '#C:\\x', '#/x', '#a/b')))
check('a usual unit reference keeps its name', trend_store.sample_file('data', '#ahu-1_x').endswith('ahu-1_x.npz'))
check('two units with the same file name stop the read', stops(lambda: trend_store.check_names(['#a/b', '#a_b'])) and stops(lambda: trend_store.check_names(['#A', '#a'])))
check('the same unit two times is not an error', not stops(lambda: trend_store.check_names(['#a', '#a', '#b'])))


# ---- floor plan XML
class Backup(object):
    def __init__(self, xml):
        b = io.BytesIO()
        with zipfile.ZipFile(b, 'w') as z:
            z.writestr('source.cjv', xml)
        self.bytes = b.getvalue()

    def read(self, name):
        return self.bytes


ENTITY = '<?xml version="1.0" encoding="%s"?><!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>'
check('a plain floor plan is read', extract_floorplans.view_xml(Backup(b'<a><b/></a>'), 'plan')[1].tag == 'a')
check('a DOCTYPE is refused in UTF-8 and UTF-16', all(stops(lambda e=e: extract_floorplans.view_xml(Backup((ENTITY % e).encode(e)), 'plan')) for e in ('utf-8', 'utf-16')))

# ---- model year
hours = twin_data.model_hours()
check('the model year has 8,760 hours, January to November, then December of the year before', len(hours) == 8760 and hours[0].month == 1 and hours[-1].month == 12 and hours[-1].year == hours[0].year - 1)

# ---- heat balance of a day: the fit finds the values that made the data
rng = np.random.default_rng(1)
D = tune_zones.Data.__new__(tune_zones.Data)
D.hours = hours
D.out_f = 55 + 25 * np.sin(np.arange(8760) / 8760.0 * 2 * np.pi - 1.6) + 8 * np.sin(np.arange(8760) / 24.0 * 2 * np.pi) + np.repeat(rng.normal(0, 6, 365), 24)
D.sun = np.repeat(rng.uniform(50, 300, 365), 24)
D.weekday = np.array([hours[d * 24].weekday() < 5 for d in range(365)])
zone_f = 71 + np.repeat(rng.normal(0, 1.0, 365), 24)
day_mean = zone_f.reshape(365, 24).mean(1)
change = np.r_[0.0, np.diff(day_mean)]
UA, GAIN_WEEKDAY, GAIN_WEEKEND, SUN, STORE = 40.0, 1500.0, 700.0, 3.0, 200.0
heat = UA * (zone_f - D.out_f) - np.repeat(np.where(D.weekday, GAIN_WEEKDAY, GAIN_WEEKEND), 24) - SUN * D.sun + np.repeat(STORE * change, 24)
x, r2, days = D.fit(heat, zone_f, np.ones(8760), leak=False)
check('the daily fit finds loss, gains, sun and storage again', np.allclose(x[:5], [UA, GAIN_WEEKDAY, GAIN_WEEKEND, SUN, STORE], rtol=1e-6) and r2 > 0.999, x)
check('too few days give no fit', D.fit(np.where(np.arange(8760) < 90 * 24, heat, np.nan), zone_f, np.ones(8760)) is None)
even = tune_zones.even_week_days(hours)
check('about half of the days are kept out of the tuning', 0.45 < even.mean() < 0.56, even.mean())

# ---- glass share and inside mass of one zone
A = {'zone_height_m': {'value': 4.0}, 'window_to_wall_ratio': {'value': 0.15}, 'window_shgc': {'value': 0.4}, 'internal_mass_area_factor': {'value': 5.0}}
zone = {'exterior_wall_ft': 50.0}


def fit(sun=0.0, store=100.0, r2=0.9):
    return np.array([0, 0, 0, sun, store, 0.0]), r2, 180


glass = lambda t, m, o, z=zone: tune_zones.window_update(z, t, m, o, A, 1.0)
mass = lambda t, m, o: tune_zones.mass_update(1000.0, t, m, o, A, 1.0)
check('more glass for a room whose heat follows the sun', glass({}, fit(sun=3.0), fit(sun=0.5)) > 0.15)
check('no own glass share: small gap, poor fit or no outside wall', glass({}, fit(sun=1.0), fit(sun=0.5)) is None and glass({}, fit(sun=3.0, r2=0.6), fit()) is None and glass({}, fit(sun=3.0), fit(), {}) is None)
check('the glass share stays between the usual share and the wall', glass({}, fit(sun=99.0), fit()) <= 0.9 * 3.0 / 4.0 and glass({'window_share': 0.3}, fit(sun=0.0), fit(sun=9.0)) == 0.15)
A.update({'window_u': {'value': 3.2}, 'wall_insulation_r': {'value': 1.8}})


def loss(w_per_f, sun=0.0, r2=0.9):
    return np.array([w_per_f, 0, 0, sun, 100.0, 0.0]), r2, 180


NO_EXTRA, EXTRA = {'extra_outside_loss_w_per_f': 0.0}, {'extra_outside_loss_w_per_f': 5.0}
check('less glass for a room that loses clearly less heat than the model', 0.02 <= glass(NO_EXTRA, loss(5.0), loss(40.0, 0.5)) < 0.15)
check('the usual glass share stays: small loss gap, poor fit, extra loss still there or more sun than the model', glass(NO_EXTRA, loss(30.0), loss(40.0, 0.5)) is None and glass(NO_EXTRA, loss(5.0, r2=0.6), loss(40.0, 0.5)) is None and glass(EXTRA, loss(5.0), loss(40.0, 0.5)) is None and glass(NO_EXTRA, loss(5.0, 0.6), loss(40.0, 0.5)) is None)
check('a room with less glass keeps it when the loss gap is closed', glass(dict(NO_EXTRA, window_share=0.05), loss(30.0), loss(35.0, 0.5)) == 0.05)
check('a room with its own glass share is corrected again for a small gap', 0.3 < glass({'window_share': 0.3}, fit(sun=1.2), fit(sun=1.0)) < 0.35)
check('more inside mass for a room that stores more heat', mass({}, fit(store=250.0), fit(store=100.0)) > 5.0)
check('no own inside mass: small ratio or poor fit', mass({}, fit(store=140.0), fit(store=100.0)) is None and mass({}, fit(store=250.0, r2=0.6), fit(store=100.0)) is None)
check('the inside mass has a limit', mass({}, fit(store=9000.0), fit(store=100.0)) == tune_zones.MASS_MAX_FACTOR and mass({'inside_mass_factor': 6.0}, fit(store=10.0), fit(store=900.0)) == 5.0)

print('RESULT  %d failed' % len(failed))
sys.exit(1 if failed else 0)
