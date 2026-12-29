"""Tests of the building model scripts with made-up data (no building data, no EnergyPlus). Run by tools/test-building-model-scripts-2026-12-25.js"""
import sys, os, io, json, tempfile, zipfile
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True
import trend_store
import twin_data
import tune_zones
import build_model
import extract_floorplans
import description_tools as described
import system_rooftop
import build_model_page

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

# ---- building description file
square, left, right = [(0, 0), (40, 0), (40, 20), (0, 20)], [(0, 0), (20, 0), (20, 20), (0, 20)], [(20, 0), (40, 0), (40, 20), (20, 20)]
check('a zone edge on the outside line is an outside wall, an edge between two zones is not', len(described.outside_walls(left, square)) == 3 and ((20, 0), (20, 20)) not in described.outside_walls(left, square))
check('two zones share the length of their common edge', abs(described.shared_length(left, right) - 20.0) < 0.01)
check('a polygon of any direction becomes counterclockwise', described.polygon_area(described.counterclockwise(left[::-1])) == 400.0)
curve = described.part_load_curve(3.39, 17.3, 0.02)
check('the part load curve is 1 at full load and is the standby share at no load', abs(sum(curve) - 1.0) < 1e-9 and curve[0] == 0.02)
check('a higher printed part load efficiency gives less power at half load', sum(c * 0.5 ** i for i, c in enumerate(described.part_load_curve(3.39, 18.0, 0.02))) < sum(c * 0.5 ** i for i, c in enumerate(curve)) < 0.5)
check('a part load efficiency that no curve can give stops the program', stops(lambda: described.part_load_curve(3.39, 60.0, 0.02)))
heat = described.heating_outdoor_curve(3.2, 2.1)
check('the heating curve gives the two printed efficiencies', abs(described.biquadratic(heat, 21.1, 6.1) - 1.0) < 1e-6 and abs(described.biquadratic(heat, 21.1, -9.4) - 3.2 / 2.1) < 1e-6)
at = described.datetime.datetime
check('daylight saving time starts and ends on the correct Sundays', [described.dst(at(2026, 3, 8, 1)), described.dst(at(2026, 3, 8, 2)), described.dst(at(2026, 11, 1, 0)), described.dst(at(2026, 11, 1, 1))] == [False, True, True, False])
loads = {'staff_hours_before_after': [1, 1], 'business_hours': {'mon': [9, 17]}, 'light_hours': {'value': [6, 22]}}
is_open, staff, lit = described.business_hours(loads, [at(2026, 1, 5, h) for h in range(24)] + [at(2026, 1, 6, h) for h in range(24)])
check('open, staff and light hours of an open day and a closed day', [is_open[:24].sum(), staff[:24].sum(), lit[:24].sum(), is_open[24:].sum(), staff[24:].sum(), lit[24:].sum()] == [8, 10, 16, 0, 0, 16])
check('it is dark at midnight and light at noon, in June and in December', [described.is_dark(at(2026, m, 21, h), 39.0, -94.7, -6) for m, h in ((6, 0), (6, 12), (12, 0), (12, 12))] == [True, False, True, False])

edges = described.zone_edges({'left': left, 'right': right})
check('each part of a zone edge knows the zone behind it', sorted(n or 'outdoors' for _, _, n in edges['left']) == ['outdoors'] * 3 + ['right'] and abs(sum(described.math.dist(p, q) for p, q, _ in edges['left']) - 80.0) < 0.01)
check('the compass direction of a wall', [round(described.azimuth(p, q)) for p, q in (((0, 0), (20, 0)), ((20, 0), (20, 20)), ((20, 20), (0, 20)), ((0, 20), (0, 0)))] == [180, 90, 0, 270])
shares = {kind: {'people': [v] * 24} for kind, v in (('school', 1.0), ('work', 0.4), ('closed', 0.0))}
days = described.day_profiles({'closed': ['2026-01-07'], 'no_school': ['2026-01-06'], 'school': [('2026-01-05', '2026-05-20')]}, shares, [at(2026, 1, d, 12) for d in (5, 6, 7, 10)])
check('school day, day without school, closed day and Saturday use their own load profile', list(days['people']) == [1.0, 0.4, 0.0, 0.0])
schedule, fan = np.array([0, 0, 0, 0, 0, 1, 1, 0.0]), np.array([0, 1, 0, 1, 1, 1, 1, 0.0])
check('the hours of an early fan start use the occupied set points, a night cycle does not', list(system_rooftop.occupied_hours(schedule, fan)) == [0, 0, 0, 1, 1, 1, 1, 0])
check('a schedule window follows the clock of the building in winter and in summer', [list(system_rooftop.inside_window([at(2026, m, 21, h) for h in (3, 4, 5, 15, 16, 17)], (5, 17))) for m in (1, 7)] == [[0, 0, 1, 1, 1, 0], [0, 1, 1, 1, 0, 0]])
check('a box of two zones is divided by floor area', [[share for _, share in v] for v in system_rooftop.zone_boxes([{'zones': ['a', 'b']}], {'a': 300.0, 'b': 100.0}).values()] == [[0.75], [0.25]])
check('the efficiency without the supply fan is higher than the printed efficiency', 11.0 / 3.412142 < system_rooftop.cooling_cop(11.0) < 4.5)
check('a name with a comma stops the program', stops(lambda: build_model.Model.add(build_model.Model.__new__(build_model.Model), 'Zone', 'Room 1, north')))
check('the page gets short numbers and no source text', build_model_page.round_off({'at': [1.23456, 2], 'source': 'sheet', 'class': 'drawing', 'cfm': None, 'kind': 'duct'}) == {'at': [1.23, 2], 'kind': 'duct'})
check('mean of each month and hour, empty without data', build_model_page.average_days(np.array([70.0, 71.0, np.nan]), np.array([1, 1, 2]), np.array([0, 0, 5]))[0:2] == [705, None])

with tempfile.TemporaryDirectory(dir=os.path.dirname(os.path.abspath(__file__))) as folder:
    os.makedirs(os.path.join(folder, 'site'))
    import clean_site
    box = lambda x0, y0, x1, y1: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
    json.dump({'outside_line': box(0, 0, 100, 60)}, open(os.path.join(folder, 'building.json'), 'w'))
    json.dump({'site': [{'kind': 'drive', 'polygon': box(-300, -40, 400, -10)}, {'kind': 'drive', 'polygon': box(-300, 400, 400, 430)}, {'kind': 'tree', 'at': [50, 100], 'height_ft': 20}, {'kind': 'tree', 'at': [50, 300], 'height_ft': 20}, {'kind': 'track', 'polygon': box(0, 100, 30, 130)}],
               'neighbors': [{'polygon': box(120, 0, 160, 25), 'height_ft': 20, 'roof': 'gable'}, {'polygon': box(300, 0, 340, 25), 'height_ft': 20, 'roof': 'flat'}]}, open(os.path.join(folder, 'site', '2026-01-01-site.json'), 'w'))
    cleaned = clean_site.clean(folder)
    streets = [s for s in cleaned['site'] if s['kind'] == 'street']
    xs = [p[0] for s in streets for p in s['polygon']]
    check('clean_site: only the area around the building stays (street cut at 60 ft + margin, far street, far tree, far neighbor and the track are gone)', len(streets) == 1 and min(xs) > -90 and max(xs) < 190 and len(cleaned['trees']) == 1 and len(cleaned['neighbors']) == 1 and cleaned['neighbors'][0]['roof'] == 'gable' and all(s['kind'] in ('street', 'street edge', 'sidewalk', 'pavement') for s in cleaned['site']) and cleaned['area_margin_ft'] == 60, [(s['kind'], min(p[0] for p in s['polygon']), max(p[0] for p in s['polygon'])) for s in cleaned['site']])
    check('without a cleaned file the page gets no surroundings and no aerial photo', build_model_page.read_surroundings(folder, {}) == {})
    json.dump(cleaned, open(os.path.join(folder, 'site', '2026-02-02-clean-site.json'), 'w'))
    found = build_model_page.read_surroundings(folder, {})
    check('the page gets the cleaned site: shapes, the tree, the neighbor and the margin, no source text', any(s['kind'] == 'street' for s in found['site']) and any(s['kind'] == 'tree' for s in found['site']) and found['neighbors'][0]['roof'] == 'gable' and found['area_margin_ft'] == 60 and 'aerial' not in found and 'source' not in json.dumps(found), [s['kind'] for s in found['site']])
steps = [[x, x % 2] for x in range(0, 41)] + [[40, 40], [0, 40]]
check('a traced outline with steps gets few points and keeps its area (four corners are cut by 18 ft2 each)', len(build_model_page.smooth(steps)) < 12 and abs(abs(build_model_page.polygon_area(build_model_page.smooth(steps))) - 1600) < 100, build_model_page.smooth(steps))

print('RESULT  %d failed' % len(failed))
sys.exit(1 if failed else 0)
