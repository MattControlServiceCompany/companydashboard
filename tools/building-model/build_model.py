#!/usr/bin/env python
"""
EnergyPlus input of one building from the structured data files.

Usage : python build_model.py <data folder> <energyplus folder> <run name> --systems ideal|real
                              [--cooling-setpoint-shift-f N] [--heating-setpoint-shift-f N] [--typical-week-operation] [--label "text"]
Reads : <data>/model/zones.json, systems.json, assumptions.json (build_inputs.py), measured-systems.json (measure_systems.py), duct-rise.json and zone-tuning.json (tune_zones.py), <data>/trends, <data>/weather/weather-hourly.csv
Writes: <data>/model/runs/<run name>/in.epJSON      the model (each key checked against the EnergyPlus schema)
        <data>/model/runs/<run name>/schedules.csv  measured hourly values that drive the model (8,760 hours of the model year)
        <data>/model/runs/<run name>/model-inputs.csv  each model value with its source
        <data>/model/runs/<run name>/run.json       run label, options, zone ids
--systems ideal : every zone has an ideal air system (no fans, no plant): the heat and the cooling that the rooms need.
--systems real  : four variable volume air handlers with the boxes of WebCTRL, chilled water plant, hot water boiler.
"""
import sys, os, json, csv, math, re, argparse, datetime
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import twin_data
import trend_store
import copy_run_with_hourly_outputs
import tune_zones

FT = 0.3048
FT2 = FT * FT
CFM = 0.00047194745


NO_HEAT_F = 50.0
MIN_HEAT_AIR = 0.05                     # share of the maximum airflow, for a box with an occupied minimum of 0 cfm
REHEAT_COIL_MARGIN = 1.3


def f_to_c(v):
    return (v - 32.0) / 1.8


def typical_week_fill(v, hours):
    """Fill hours without a value with the median of the same hour of the week of the same series. Returns (values, hours filled)."""
    v = v.copy()
    bad = np.isnan(v)
    if not bad.any():
        return v, 0
    how = np.array([t.weekday() * 24 + t.hour for t in hours])
    for k in np.unique(how[bad]):
        good = v[(how == k) & ~bad]
        v[(how == k) & bad] = np.median(good) if len(good) else np.nan
    if np.isnan(v).any():
        v[np.isnan(v)] = np.nanmedian(v)
    return v, int(bad.sum())


def typical_week(v, hours):
    """The median value of each hour of the week, laid out on all hours."""
    how = np.array([t.weekday() * 24 + t.hour for t in hours])
    out = np.zeros(len(v))
    for k in range(168):
        out[how == k] = np.nanmedian(v[how == k])
    return out


class Model(object):
    def __init__(self, schema):
        self.schema = schema['properties']
        self.d = {}
        self.errors = []

    def add(self, kind, name, **fields):
        if any(sign in name for sign in ',;!'):
            raise SystemExit('STOP: the name "%s" has a comma, a semicolon or an exclamation mark; the input file cannot hold it' % name)
        if kind not in self.schema:
            self.errors.append('object type %s is not in the schema' % kind)
            return
        spec = list(self.schema[kind]['patternProperties'].values())[0]
        for k in fields:
            if k not in spec['properties']:
                self.errors.append('%s: field %s is not in the schema. Fields: %s' % (kind, k, ' '.join(spec['properties'])))
        for k in spec.get('required', []):
            if k not in fields:
                self.errors.append('%s "%s": required field %s is missing' % (kind, name, k))
        if name in self.d.setdefault(kind, {}):
            self.errors.append('%s "%s" is there twice' % (kind, name))
        self.d[kind][name] = fields


def fan_heat_rise_f(fan, cfm, max_cfm):
    """Rise of the air temperature in the supply fan (F): the fan power goes into the air. fan = curve of the fan power (c, w_cfm, fmin)."""
    f = np.maximum(cfm / max_cfm, fan['fmin'])
    watts = fan['w_cfm'] * max_cfm * sum(c * f ** i for i, c in enumerate(fan['c']))
    return watts * 3.412142 / (1.08 * cfm)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('data')
    ap.add_argument('eplus')
    ap.add_argument('run')
    ap.add_argument('--systems', choices=['ideal', 'real'], required=True)
    ap.add_argument('--cooling-setpoint-shift-f', type=float, default=0.0)
    ap.add_argument('--heating-setpoint-shift-f', type=float, default=0.0)
    ap.add_argument('--typical-week-operation', action='store_true', help='what-if: set points and air handler run hours follow the typical week of the year in all weeks')
    ap.add_argument('--supply-air-reset', action='store_true', help='what-if: the air handlers cool the supply air to 55 F with 70 F outdoor air or more, to 65 F with 60 F or less, and in a straight line between (ASHRAE Guideline 36, 5.16.2.2)')
    ap.add_argument('--label', default='')
    a = ap.parse_args()
    data = a.data
    out = os.path.join(data, 'model', 'runs', a.run)
    os.makedirs(out, exist_ok=True)
    Z = json.load(open(os.path.join(data, 'model', 'zones.json'), encoding='utf-8'))
    S = json.load(open(os.path.join(data, 'model', 'systems.json'), encoding='utf-8'))
    A = json.load(open(os.path.join(data, 'model', 'assumptions.json'), encoding='utf-8'))
    H = twin_data.Hourly(os.path.join(data, 'trends'))
    hours = twin_data.model_hours()
    MS = json.load(open(os.path.join(data, 'model', 'measured-systems.json'), encoding='utf-8'))      # measure_systems.py
    DR = json.load(open(os.path.join(data, 'model', 'duct-rise.json'), encoding='utf-8'))              # tune_zones.py duct-rise
    edits = []          # [object type, object name, field label, value] for the expanded file (values that the HVAC templates cannot hold)
    m = Model(json.load(open(os.path.join(a.eplus, 'Energy+.schema.epJSON'), encoding='utf-8')))
    rows = []

    def rec(item, value, unit, cls, where):
        rows.append([item, value, unit, cls, where])

    def asm(key):
        x = A[key]
        if not any(r[0] == 'assumption: ' + key for r in rows):
            rec('assumption: ' + key, x['value'], x['unit'], 'engineering assumption' + (' (tuned; before %s: %s)' % (x['before'], x['reason']) if 'before' in x else ''), x['reference'])
        return x['value']

    def series(ref, role_dict, role):
        if role not in role_dict:
            return None
        v = H.get(ref, role_dict[role]['point_path'])
        return twin_data.model_series(H, v)

    sched = []          # (name, values) in file order

    def add_schedule(name, values, limits):
        sched.append((name, values))
        m.add('Schedule:File', name, schedule_type_limits_name=limits, file_name='schedules.csv', column_number=len(sched), rows_to_skip_at_top=1,
              number_of_hours_of_data=8760, column_separator='Comma', interpolate_to_timestep='No', minutes_per_item=60)
        return name

    # ---------------- general
    m.add('Version', 'Version 1', version_identifier='26.2')
    m.add('SimulationControl', 'SimulationControl 1', do_zone_sizing_calculation='Yes' if a.systems == 'real' else 'No', do_system_sizing_calculation='Yes' if a.systems == 'real' else 'No',
          do_plant_sizing_calculation='Yes' if a.systems == 'real' else 'No', run_simulation_for_sizing_periods='No', run_simulation_for_weather_file_run_periods='Yes')
    m.add('Building', Z['building'], north_axis=0.0, terrain='City', solar_distribution='FullExterior', loads_convergence_tolerance_value=0.5, maximum_number_of_warmup_days=50)
    rec('numeric setting: warm-up load tolerance', 0.5, 'fraction', 'engineering assumption', 'EnergyPlus default is 0.04. With the default, 6 zones did not pass the warm-up test with a load difference of 0.2 to 0.3 W between two warm-up days; the setting has an effect on the warm-up days only')
    m.add('Timestep', 'Timestep 1', number_of_timesteps_per_hour=4)
    m.add('RunPeriod', 'Model year', begin_month=1, begin_day_of_month=1, end_month=12, end_day_of_month=31, day_of_week_for_start_day='Thursday',
          use_weather_file_holidays_and_special_days='No', use_weather_file_daylight_saving_period='No', apply_weekend_holiday_rule='No',
          use_weather_file_rain_indicators='No', use_weather_file_snow_indicators='No')
    m.add('GlobalGeometryRules', 'GlobalGeometryRules 1', starting_vertex_position='UpperLeftCorner', vertex_entry_direction='Counterclockwise', coordinate_system='World')
    g = asm('ground_temperature_c')
    m.add('Site:GroundTemperature:BuildingSurface', 'Site:GroundTemperature:BuildingSurface 1', **{'%s_ground_temperature' % mo: g for mo in ('january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december')})
    m.add('ScheduleTypeLimits', 'Temperature', lower_limit_value=-60, upper_limit_value=200, numeric_type='Continuous')
    m.add('ScheduleTypeLimits', 'Fraction', lower_limit_value=0, upper_limit_value=1, numeric_type='Continuous')
    m.add('ScheduleTypeLimits', 'Any', numeric_type='Continuous')
    m.add('Schedule:Constant', 'People heat', schedule_type_limits_name='Any', hourly_value=asm('people_heat_w'))
    m.add('Schedule:Constant', 'Always on', schedule_type_limits_name='Fraction', hourly_value=1.0)

    # ---------------- constructions (all are assumptions)
    m.add('Material', 'Outside finish', roughness='Smooth', thickness=0.0253, conductivity=0.6918, density=1858.0, specific_heat=837.0)
    m.add('Material', 'Gypsum board', roughness='Smooth', thickness=0.0127, conductivity=0.16, density=784.9, specific_heat=830.0)
    m.add('Material', 'Roof deck', roughness='MediumSmooth', thickness=0.0015, conductivity=45.006, density=7680.0, specific_heat=418.4)
    m.add('Material', 'Concrete slab', roughness='MediumRough', thickness=0.1016, conductivity=1.311, density=2240.0, specific_heat=836.8)
    m.add('Material', 'Wood 0.15 m', roughness='MediumSmooth', thickness=0.15, conductivity=0.12, density=540.0, specific_heat=1210.0)
    m.add('Material:NoMass', 'Wall insulation', roughness='MediumRough', thermal_resistance=asm('wall_insulation_r'))
    m.add('Material:NoMass', 'Roof insulation', roughness='MediumRough', thermal_resistance=asm('roof_insulation_r'))
    m.add('Material:NoMass', 'Carpet', roughness='MediumRough', thermal_resistance=0.2165)
    m.add('WindowMaterial:SimpleGlazingSystem', 'Glass', u_factor=asm('window_u'), solar_heat_gain_coefficient=asm('window_shgc'))
    m.add('Construction', 'Outside wall', outside_layer='Outside finish', layer_2='Wall insulation', layer_3='Gypsum board')
    m.add('Construction', 'Roof', outside_layer='Roof insulation', layer_2='Roof deck')
    m.add('Construction', 'Floor', outside_layer='Concrete slab', layer_2='Carpet')
    m.add('Construction', 'Window', outside_layer='Glass')
    m.add('Construction', 'Inside mass', outside_layer='Wood 0.15 m')

    # ---------------- zones: geometry
    Hm = asm('zone_height_m')
    trend_store.check_names(z['unit_ref'] for z in Z['zones'] if z.get('unit_ref'))
    ZT = json.load(open(os.path.join(data, 'model', 'zone-tuning.json'), encoding='utf-8'))            # tune_zones.py start / update
    glass = {ref: t['window_share'] for ref, t in ZT['zones'].items() if t.get('window_share')}      # zones whose measured heat follows the sun (tune_zones.py)
    own_mass = {ref: t['inside_mass_factor'] for ref, t in ZT['zones'].items() if t.get('inside_mass_factor')}      # zones that store more heat than the model
    wwr = asm('window_to_wall_ratio')
    zones = []
    for z in Z['zones']:
        zones.append(dict(z, id=trend_store.safe_name(z['unit_ref']), lump=False))
    lump = Z['unzoned_parts'][0]
    n_plan = len(zones)

    def add_part(pid, name, area, share, **more):
        # a square beside the building with its share of the outside wall that no zone of the graphics has
        k = sum(1 for z in zones if z['id'] in ('no_zone_part', 'no_box_part') or z.get('part'))
        side = math.sqrt(area)
        left = -1000.0 * (k + 1)
        z = dict({'id': pid, 'lump': False, 'part': True, 'name': name, 'unit_ref': '', 'kind': 'vav', 'floor_area_ft2': area,
                  'polygons': [{'points': [[left, 0.0], [left + side, 0.0], [left + side, side], [left, side]]}], 'exterior_walls': [], 'trend': {}, 'settings': {}, 'air_handler_ref': ''}, **more)
        for wn, az, (dx, dy) in (('north', 0.0, (-1, 0)), ('east', 90.0, (0, 1)), ('south', 180.0, (1, 0)), ('west', 270.0, (0, -1))):
            L = lump['wall_ft'][wn] * share
            if L >= 3:
                x0, y0 = {'north': (left + L, side), 'east': (left + side, 0.0), 'south': (left, 0.0), 'west': (left, L)}[wn]
                z['exterior_walls'].append({'x1': x0, 'y1': y0, 'x2': x0 + dx * L, 'y2': y0 + dy * L, 'length_ft': L, 'azimuth_deg': az})
        zones.append(z)
        return z

    # floor area of a box without a polygon = its cooling maximum airflow / (cooling maximum airflow per ft2 of the plain boxes with a polygon on the same air handler)
    per_ft2 = {}
    for ref in set(b['air_handler_ref'] for b in lump['boxes_without_polygon']):
        pl = [z for z in zones if z['air_handler_ref'] == ref and z['kind'] == 'vav' and 'max_cool' in z['settings']]
        per_ft2[ref] = sum(z['settings']['max_cool']['value'] for z in pl) / sum(z['floor_area_ft2'] for z in pl)
    own = [b for b in lump['boxes_without_polygon'] if 'zone_temp' in b.get('trend', {}) and np.isfinite(series(b['unit_ref'], b['trend'], 'zone_temp')).sum() > 8000]
    grouped = [b for b in lump['boxes_without_polygon'] if b not in own]
    box_area = lambda b: b['settings']['max_cool']['value'] / per_ft2[b['air_handler_ref']]
    for b in own:
        add_part(trend_store.safe_name(b['unit_ref']), b['name'], box_area(b), box_area(b) / lump['area_ft2'], **{k: b[k] for k in ('unit_ref', 'trend', 'settings', 'air_handler_ref')})
        rec('%s: floor area' % b['name'], round(box_area(b)), 'ft2', 'engineering assumption', 'the box is not on the floor plan graphic: its cooling maximum airflow / %.2f cfm per ft2 (plain boxes with a polygon on the same air handler)' % per_ft2[b['air_handler_ref']])
    area = sum(box_area(b) for b in grouped)
    lz = add_part('no_zone_part', 'Building part of the %d boxes without a zone in the graphics' % len(grouped), area, area / lump['area_ft2'], lump=True, boxes=grouped)
    rec('%s: floor area' % lz['name'], round(area), 'ft2', 'engineering assumption', 'cooling maximum airflow of these boxes / %.2f cfm per ft2 (plain boxes with a polygon on the same air handler). Before (version 2): all %d ft2 without a zone, so the model gave these boxes about three times the measured airflow' % (
        per_ft2[grouped[0]['air_handler_ref']], round(lump['area_ft2'])))
    rest = lump['area_ft2'] - sum(z['floor_area_ft2'] for z in zones[n_plan:])
    add_part('no_box_part', 'Building part without a box in WebCTRL', rest, rest / lump['area_ft2'], kind='none')
    rec('Building part without a box in WebCTRL: floor area', round(rest), 'ft2', 'derived', 'gross area - zones of the floor plan graphic - boxes without a polygon. No unit of WebCTRL is known for this area: the model gives it no heat and no cooling')
    rec('zones in the model', len(zones), 'zones', 'floor plan graphic', '%d zones with a polygon + %d parts for the building area without a zone' % (n_plan, len(zones) - n_plan))
    surf_n = 0
    for z in zones:
        zid = z['id']
        area = z['floor_area_ft2'] * FT2
        m.add('Zone', zid, volume=round(area * Hm, 2))
        for pi, p in enumerate(z['polygons']):
            pts = [(x * FT, y * FT) for x, y in p['points']]
            m.add('BuildingSurface:Detailed', '%s floor %d' % (zid, pi + 1), surface_type='Floor', construction_name='Floor', zone_name=zid, outside_boundary_condition='Ground',
                  sun_exposure='NoSun', wind_exposure='NoWind', vertices=[{'vertex_x_coordinate': round(x, 3), 'vertex_y_coordinate': round(y, 3), 'vertex_z_coordinate': 0.0} for x, y in reversed(pts)])
            m.add('BuildingSurface:Detailed', '%s roof %d' % (zid, pi + 1), surface_type='Roof', construction_name='Roof', zone_name=zid, outside_boundary_condition='Outdoors',
                  sun_exposure='SunExposed', wind_exposure='WindExposed', vertices=[{'vertex_x_coordinate': round(x, 3), 'vertex_y_coordinate': round(y, 3), 'vertex_z_coordinate': Hm} for x, y in pts])
            surf_n += 2
        for wi, w in enumerate(z['exterior_walls']):
            ax, ay, bx, by = w['x1'] * FT, w['y1'] * FT, w['x2'] * FT, w['y2'] * FT
            wname = '%s wall %d' % (zid, wi + 1)
            m.add('BuildingSurface:Detailed', wname, surface_type='Wall', construction_name='Outside wall', zone_name=zid, outside_boundary_condition='Outdoors',
                  sun_exposure='SunExposed', wind_exposure='WindExposed',
                  vertices=[{'vertex_x_coordinate': round(x, 3), 'vertex_y_coordinate': round(y, 3), 'vertex_z_coordinate': zz} for x, y, zz in ((ax, ay, Hm), (ax, ay, 0.0), (bx, by, 0.0), (bx, by, Hm))])
            surf_n += 1
            L = math.hypot(bx - ax, by - ay)
            if L >= 2.0:
                hw = glass.get(z.get('unit_ref'), wwr) * Hm / 0.9
                p0 = (ax + (bx - ax) * 0.05, ay + (by - ay) * 0.05)
                p1 = (ax + (bx - ax) * 0.95, ay + (by - ay) * 0.95)
                v = ((p0[0], p0[1], 0.9 + hw), (p0[0], p0[1], 0.9), (p1[0], p1[1], 0.9), (p1[0], p1[1], 0.9 + hw))
                fld = {}
                for i, (x, y, zz) in enumerate(v, 1):
                    fld['vertex_%d_x_coordinate' % i] = round(x, 3)
                    fld['vertex_%d_y_coordinate' % i] = round(y, 3)
                    fld['vertex_%d_z_coordinate' % i] = round(zz, 3)
                m.add('FenestrationSurface:Detailed', wname + ' window', surface_type='Window', construction_name='Window', building_surface_name=wname, number_of_vertices=4, **fld)
        m.add('InternalMass', zid + ' inside mass', construction_name='Inside mass', zone_or_zonelist_name=zid, surface_area=round(area * own_mass.get(z.get('unit_ref'), asm('internal_mass_area_factor')), 2))

    # ---------------- air handlers: measured run hours, supply air temperature, outdoor air
    ahu = {}
    for s in S['air_handlers']:
        ref = s['unit_ref']
        if not s['zones_with_polygon']:
            continue
        sid = trend_store.safe_name(ref)
        on = series(ref, s['trend'], 'fan_enable')
        on, nf = typical_week_fill(on, hours)
        sat = series(ref, s['trend'], 'supply_temp')
        ahu[ref] = {'id': sid, 'name': s['name'], 'on_measured': (on >= 0.5).astype(float), 'sat_f': sat, 's': s}
        rec('air handler %s (%s): run hours' % (s['name'], s['area_name']), int((on >= 0.5).sum()), 'hours of 8,760', 'measured in a trend', '%s %s; hour = on when the fan command is on half the hour or more; %d hours filled from the typical week' % (ref, s['trend']['fan_enable']['point_path'], nf))
    occ_by_ahu = {}
    hw_on = cw_on = None
    if a.systems == 'real':
        bl = S['plant']['boiler']
        spd2 = np.array([series(bl['unit_ref'], bl['trend'], r) for r in ('pump_1_speed', 'pump_2_speed')])
        nodata = np.isnan(spd2).all(axis=0)
        hw_on = (np.nansum(spd2, axis=0) > 1.0).astype(float)
        for i in np.nonzero(nodata)[0]:
            hw_on[i] = hw_on[i - 1] if i else 0.0
        rec('hot water plant: hours on', int(hw_on.sum()), 'hours of 8,760', 'measured in a trend', '%s hp1reference and hp2reference: on when the speed reference of a hot water pump is above 1 %% as a mean of the hour; %d hours without data take the hour before' % (bl['unit_ref'], int(nodata.sum())))
        cvs = np.array([series(ref, x['s']['trend'], 'cooling_valve') for ref, x in ahu.items() if 'cooling_valve' in x['s']['trend']])
        nodata = np.isnan(cvs).all(axis=0)
        cw_on = (np.nanmax(np.nan_to_num(cvs), axis=0) > 1.0).astype(float)
        for i in np.nonzero(nodata)[0]:
            cw_on[i] = cw_on[i - 1] if i else 0.0
        rec('chilled water plant: hours on', int(cw_on.sum()), 'hours of 8,760', 'measured in a trend', 'on when the cooling valve of one of the %d air handlers is more than 1 %% open as a mean of the hour (cv1ptrend); %d hours without data take the hour before. Before (version 1): all hours. The chiller status trends are not used: they read 0 from September to November 2026 while the cooling valves are open' % (len(cvs), int(nodata.sum())))

    # ---------------- zones: measured schedules, loads
    gap = asm('minimum_setpoint_gap_k')
    zone_sched = {}
    for z in zones:
        if z['lump'] or z['kind'] == 'none':
            continue
        zid, ref, t, st = z['id'], z['unit_ref'], z['trend'], z['settings']
        occ = series(ref, t, 'occupied')
        if occ is None:
            occ = np.ones(8760)
            rec('%s: occupied hours' % z['name'], 8760, 'hours', 'engineering assumption', 'no schedule trend; the room is taken as in use all hours')
        else:
            occ, nf = typical_week_fill(occ, hours)
            rec('%s: occupied hours' % z['name'], round(float(occ.sum())), 'hours of 8,760', 'measured in a trend', '%s %s; %d hours filled' % (ref, t['occupied']['point_path'], nf))
        sp = {}
        for role, key_occ, key_un in (('cooling_setpoint', 'occupied_cooling', 'unoccupied_cooling'), ('heating_setpoint', 'occupied_heating', 'unoccupied_heating')):
            v = series(ref, t, role)
            if v is not None:
                v, nf = typical_week_fill(v, hours)
                rec('%s: %s' % (z['name'], role.replace('_', ' ') + ' by hour'), '%.1f to %.1f' % (v.min(), v.max()), 'F', 'measured in a trend', '%s %s; %d hours filled from the typical week' % (ref, t[role]['point_path'], nf))
            elif key_occ in st:
                v = np.full(8760, st[key_occ]['value'])
                rec('%s: %s' % (z['name'], role.replace('_', ' ')), st[key_occ]['value'], 'F', st[key_occ]['source'], 'no trend of this set point; the occupied setting is used for all hours')
            else:
                raise SystemExit('STOP: %s has no %s trend and no setting' % (z['name'], role))
            sp[role] = v
        zone_sched[zid] = {'occ': occ, 'use': typical_week(occ, hours), 'cool_f': sp['cooling_setpoint'], 'heat_f': sp['heating_setpoint']}
        if z['air_handler_ref']:
            occ_by_ahu.setdefault(z['air_handler_ref'], []).append(occ)
    # the building part without a zone: median of the zones of its air handler (assumption)
    lump_ahu = max(set(b['air_handler_ref'] for b in lz['boxes']), key=lambda r: sum(1 for b in lz['boxes'] if b['air_handler_ref'] == r))
    peers = [zz['id'] for zz in zones if zz['id'] in zone_sched and zz['air_handler_ref'] == lump_ahu]
    for pid in ('no_zone_part', 'no_box_part'):
        zone_sched[pid] = {k: np.median(np.array([zone_sched[p][k] for p in peers]), axis=0) for k in ('occ', 'use', 'cool_f', 'heat_f')}
    lz['air_handler_ref'] = lump_ahu
    rec('%s: set points and occupied hours' % lz['name'], 'median of %d zones' % len(peers), '', 'engineering assumption', 'median by hour of the zones with a polygon on the same air handler (%s)' % (ahu[lump_ahu]['name'] if lump_ahu in ahu else 'all zones'))

    for ref, x in ahu.items():
        x['on'] = x['on_measured']
        if a.typical_week_operation:
            x['on'] = (typical_week(x['on_measured'], hours) >= 0.5).astype(float)
            rec('WHAT-IF air handler %s: run hours' % x['name'], int(x['on'].sum()), 'hours of 8,760', 'what-if', 'typical week of the measured run hours in all weeks (measured: %d hours)' % int(x['on_measured'].sum()))
    if a.typical_week_operation:
        for zs in zone_sched.values():
            zs['cool_f'] = typical_week(zs['cool_f'], hours)
            zs['heat_f'] = typical_week(zs['heat_f'], hours)
            zs['occ'] = zs['use']
        rec('WHAT-IF zone set points', 'typical week of each zone in all weeks', 'F', 'what-if', 'median of the measured set point for each hour of the week')

    rec('people, lights and equipment: hours of use', 'typical week of each zone', '', 'derived', 'median of the measured occupied state of the zone for each hour of the week. The measured state itself is not used for the loads: from the middle of August to the end of October 2026 the schedules were occupied in all hours (occupied share 0.79, 1.00, 1.00), and the lights and the people do not follow the BAS state')
    lf = (asm('lights_fraction_occupied'), asm('lights_fraction_unoccupied'))
    tuned = {z['id']: ZT['zones'][z['unit_ref']] for z in zones if z['unit_ref'] in ZT['zones']}
    med = {k: float(np.median([t[k] / t['area_ft2'] for t in tuned.values() if t['area_ft2'] and t['equipment_base_w'] is not None])) for k in ('equipment_base_w', 'equipment_use_w', 'lights_w')}
    eq0 = asm('equipment_w_m2') * FT2
    rec('equipment power and outside air leak of a zone', 'round %d, %d zones' % (ZT['round'], len(tuned)), '', 'measured in a trend',
        'zone-tuning.json (tune_zones.py): the daily heat balance of the zone, measured (box airflow, box supply air temperature, zone temperature, outdoor temperature), gives its heat loss to the outside and its gains on '
        'weekdays and on weekend days. The loss above the normal walls and windows acts in the hours with the air handler fan on only: with the fan off the measured zones cool two to five times slower than this loss would give (November to March). The outside air leak and the equipment power of the model are set so that the same balance of the model gives the same loss and gains. Zones without this measurement take the median of '
        'the measured zones for each ft2: equipment base %.2f W/ft2, equipment with use %.2f W/ft2, lights %.2f W/ft2' % (med['equipment_base_w'], med['equipment_use_w'], med['lights_w']))
    LEAK_K = 20.0                                  # the leak airflow is given at this difference of zone and outdoor temperature, K
    pf = asm('people_fraction_occupied')
    inf_on = asm('infiltration_fraction_fan_on')
    if hw_on is not None:
        rec('zone heating set point in the hours with the hot water plant off', NO_HEAT_F, 'F', 'measured in a trend',
            'model rule: a box has no heat in these hours, so the model must not open the box for heating. Measured in September 2026 (hot water off): 34 boxes, 6,351 hours with the zone below its heating set point, mean airflow 8,838 cfm against 8,260 cfm occupied minimum and 22,730 cfm heating maximum: the boxes stay at the minimum airflow')
    for z in zones:
        zid = z['id']
        zs = zone_sched[zid]
        cool = zs['cool_f'].copy()
        heat = zs['heat_f'].copy()
        occd = zs['occ'] >= 0.5
        cool[occd] += a.cooling_setpoint_shift_f
        heat[occd] += a.heating_setpoint_shift_f
        if hw_on is not None:
            heat[hw_on < 0.5] = np.minimum(heat[hw_on < 0.5], NO_HEAT_F)
        cool_c, heat_c = f_to_c(cool), f_to_c(heat)
        narrow = cool_c < heat_c + gap
        cool_c[narrow] = heat_c[narrow] + gap
        if narrow.any():
            rec('%s: hours with the cooling set point moved up' % z['name'], int(narrow.sum()), 'hours', 'derived', 'the measured cooling set point was less than %.1f K above the heating set point' % gap)
        has_air = z['kind'] != 'none'
        if has_air:
            add_schedule(zid + ' cool', cool_c, 'Temperature')
            add_schedule(zid + ' heat', heat_c, 'Temperature')
        add_schedule(zid + ' lights', lf[1] + (lf[0] - lf[1]) * zs['use'], 'Fraction')
        tz = tuned.get(zid)
        if tz and tz['equipment_base_w'] is not None:
            eq_base, eq_use, li = tz['equipment_base_w'], tz['equipment_use_w'], tz['lights_w']
        else:
            eq_base, eq_use, li = (med[k] * z['floor_area_ft2'] for k in ('equipment_base_w', 'equipment_use_w', 'lights_w'))
        eq_max = max(1.0, eq_base + eq_use)
        add_schedule(zid + ' equipment', (eq_base + eq_use * zs['use']) / eq_max, 'Fraction')
        leak = tz['extra_outside_loss_w_per_f'] if tz else 0.0
        leak2 = tz.get('extra_outside_leak_w_per_f2', 0.0) if tz else 0.0
        if z.get('unit_ref') in glass:
            why = 'the daily heat of the room follows the sun: %.2f m2 of full sun' % tz['measured_sun_m2'] if glass[z['unit_ref']] > wwr else 'the room loses %.1f W/F, less than with the usual glass share' % tz['measured_loss_w_per_f']
            rec('%s: glass share of the outside wall' % z['name'], glass[z['unit_ref']], 'fraction', 'derived', why + ' (tune_zones.py). No drawing or photo of the windows is on file')
        if z.get('unit_ref') in own_mass:
            rec('%s: inside mass for each m2 of floor' % z['name'], own_mass[z['unit_ref']], 'm2/m2', 'derived', 'the room stores %.0f W for a change of 1 F in one day (tune_zones.py)' % tz['measured_storage_w_per_f_day'])
        if tz:
            rec('%s: measured daily heat balance' % z['name'], 'loss %.1f W/F + %.2f W/F2 (fan on), gains %d W on weekdays and %d W on weekend days' % (tz['measured_loss_w_per_f'], tz.get('measured_leak_w_per_f2', 0.0), tz['measured_gains_weekday_w'], tz['measured_gains_weekend_w']), '', 'measured in a trend',
                'fit of %d days, R2 %.2f. Model input from it: equipment %.0f W at all hours + %.0f W with use; extra outside air in the hours with the air handler fan on: %.0f cfm at all temperatures and %.0f cfm at a difference of 36 F to the outdoor air (this part grows with the difference)' % (tz['days'], tz['measured_r2'], eq_base, eq_use, leak * 1.8 / tune_zones.ROOM_AIR_J_M3K / CFM, leak2 * 3.24 * LEAK_K / tune_zones.ROOM_AIR_J_M3K / CFM))
        add_schedule(zid + ' people', pf * zs['use'], 'Fraction')
        fan_on = ahu[z['air_handler_ref']]['on'] if z['air_handler_ref'] in ahu else np.ones(8760)
        add_schedule(zid + ' infiltration', 1.0 - (1.0 - inf_on) * fan_on, 'Fraction')
        if has_air:
            m.add('HVACTemplate:Thermostat', zid + ' thermostat', heating_setpoint_schedule_name=zid + ' heat', cooling_setpoint_schedule_name=zid + ' cool')
        m.add('Lights', zid + ' lights', zone_or_zonelist_or_space_or_spacelist_name=zid, schedule_name=zid + ' lights', design_level_calculation_method='LightingLevel', lighting_level=round(li, 1), fraction_radiant=0.7, fraction_visible=0.2)
        m.add('ElectricEquipment', zid + ' equipment', zone_or_zonelist_or_space_or_spacelist_name=zid, schedule_name=zid + ' equipment', design_level_calculation_method='EquipmentLevel', design_level=round(eq_max, 1), fraction_radiant=0.5)
        if z['kind'] not in ('room cooling unit', 'none'):
            m.add('People', zid + ' people', zone_or_zonelist_or_space_or_spacelist_name=zid, number_of_people_schedule_name=zid + ' people', number_of_people_calculation_method='Area/Person',
                  floor_area_per_person=asm('people_m2_per_person'), fraction_radiant=0.3, activity_level_schedule_name='People heat')
        if z['exterior_walls']:
            m.add('ZoneInfiltration:DesignFlowRate', zid + ' infiltration', zone_or_zonelist_or_space_or_spacelist_name=zid, schedule_name=zid + ' infiltration',
                  design_flow_rate_calculation_method='Flow/ExteriorWallArea', flow_rate_per_exterior_surface_area=asm('infiltration_m3_s_m2'))
        if leak > 0 or leak2 > 0:
            add_schedule(zid + ' fan on', fan_on, 'Fraction')
        if leak2 > 0:
            m.add('ZoneInfiltration:DesignFlowRate', zid + ' extra outside leak', zone_or_zonelist_or_space_or_spacelist_name=zid, schedule_name=zid + ' fan on',
                  design_flow_rate_calculation_method='Flow/Zone', design_flow_rate=round(leak2 * 3.24 * LEAK_K / tune_zones.ROOM_AIR_J_M3K, 6),
                  constant_term_coefficient=0.0, temperature_term_coefficient=1.0 / LEAK_K, velocity_term_coefficient=0.0, velocity_squared_term_coefficient=0.0)
        if leak > 0:
            m.add('ZoneInfiltration:DesignFlowRate', zid + ' extra outside loss', zone_or_zonelist_or_space_or_spacelist_name=zid, schedule_name=zid + ' fan on',
                  design_flow_rate_calculation_method='Flow/Zone', design_flow_rate=round(leak * 1.8 / tune_zones.ROOM_AIR_J_M3K, 6))

    # ---------------- air systems
    ideal_zones = []
    if a.systems == 'ideal':
        ideal_zones = [z['id'] for z in zones if z['kind'] != 'none']
    else:
        w = list(csv.DictReader(open(os.path.join(data, 'weather', 'weather-hourly.csv'), encoding='utf-8')))
        db = np.array([float(r['dry_bulb_c']) for r in w]).reshape(365, 24).mean(axis=1)
        for nm, di, kind in (('Coldest day of the weather file', int(db.argmin()), 'WinterDesignDay'), ('Hottest day of the weather file', int(db.argmax()), 'SummerDesignDay')):
            t = hours[di * 24]
            m.add('SizingPeriod:WeatherFileDays', nm, begin_month=t.month, begin_day_of_month=t.day, end_month=t.month, end_day_of_month=t.day, day_of_week_for_start_day=kind,
                  use_weather_file_daylight_saving_period='No', use_weather_file_rain_and_snow_indicators='No')
            rec('size of coils, plant and fans without a known size: ' + nm.lower(), t.strftime('%Y-%m-%d'), '', 'engineering assumption', 'no equipment schedule in the drawings; EnergyPlus sizes the equipment for this day (mean %.1f C)' % db[di])
        fe = asm('fan_total_efficiency')
        w_db_f = np.array([float(r['dry_bulb_c']) for r in w]) * 1.8 + 32.0
        fits = {ref: r['supply_fan'] for ref, r in MS['air_handlers'].items() if 'supply_fan' in r}
        norm = {ref: {'c': [c / f['fit_kw_at_fraction_1'] for c in f['fit_kw_cubic_in_flow_fraction']], 'w_cfm': 1000.0 * f['fit_kw_at_fraction_1'] / MS['air_handlers'][ref]['cooling_maximum_of_all_boxes_cfm'],
                      'fmin': f['flow_fraction_p1_p50_p99'][0]} for ref, f in fits.items()}
        mean_fan = {'c': [float(np.mean([n['c'][i] for n in norm.values()])) for i in range(4)], 'w_cfm': float(np.mean([n['w_cfm'] for n in norm.values()])), 'fmin': float(np.mean([n['fmin'] for n in norm.values()]))}
        for ref, x in ahu.items():
            sid, s = x['id'], x['s']
            served = [z for z in zones if z['air_handler_ref'] == ref]
            flow = 0.0
            for z in served:
                for b in ([b for b in z['boxes'] if b['air_handler_ref'] == ref] if z['lump'] else [z]):
                    flow += b['settings']['max_cool']['value']
            sat = x['sat_f'].copy()
            sat[x['on_measured'] < 0.5] = np.nan
            sat, nf = typical_week_fill(sat, hours)
            sat = np.clip(sat, 50.0, 80.0)
            rec('air handler %s: supply air temperature by hour' % x['name'], '%.1f mean' % sat.mean(), 'F', 'measured in a trend', '%s %s, hours with the fan on; other hours (%d) from the typical week; kept inside 50 to 80 F' % (ref, s['trend']['supply_temp']['point_path'], nf))
            rec('air handler %s: supply air temperature for the design of its heating coil' % x['name'], round(float(np.percentile(sat, 90)), 1), 'F', 'measured in a trend', '90th percentile of the supply air temperature by hour')
            # the supply air is warmer at the boxes than at the air handler: the model cools to the temperature that the boxes get
            dr = DR['air_handlers'].get(ref)
            rise_month = dr['rise_f_by_month'] if dr else DR['mean_of_air_handlers_f_by_month']
            rise = np.array([rise_month[t.month - 1] for t in hours])
            rec('air handler %s: rise of the supply air temperature from the air handler to the boxes' % x['name'], '%.1f to %.1f by month' % (min(rise_month), max(rise_month)), 'F', 'measured in a trend' if dr else 'engineering assumption',
                ('%d boxes, hours with the heating valve closed (duct-rise.json)' % dr['boxes']) if dr else 'no plain box with a usable record on this air handler: mean of the other air handlers')
            # measured mixed air in the hours with the heating valve open: the real unit mixes to a temperature below its supply air and heats the air again
            sat_cool = np.clip(sat + rise, 50.0, 82.0)
            if a.supply_air_reset:
                reset_f = 55.0 + 10.0 * np.clip((70.0 - w_db_f) / 10.0, 0.0, 1.0)
                warmer = reset_f > sat
                sat_cool = np.maximum(sat_cool, np.clip(reset_f + rise, 50.0, 82.0))
                rec('WHAT-IF air handler %s: supply air temperature reset' % x['name'], '55 to 65 by outdoor temperature', 'F', 'what-if', '%d of %d fan hours get a warmer cooling target than the measured supply air. The heating coil keeps the measured target' % (int((warmer & (x['on_measured'] >= 0.5)).sum()), int((x['on_measured'] >= 0.5).sum())))
            hv, mat = series(ref, s['trend'], 'heating_valve'), series(ref, s['trend'], 'mixed_temp')
            coil_on = np.ones(8760)
            kh = np.zeros(8760, bool)
            if hv is not None and mat is not None:
                cvv = series(ref, s['trend'], 'cooling_valve')
                cv_closed = np.ones(8760, bool) if cvv is None else (np.nan_to_num(cvv) < 1.0)
                kh = (x['on_measured'] >= 0.5) & (hv >= 5.0) & ~np.isnan(mat) & (w_db_f < mat - 2.0) & (mat < sat) & cv_closed
                # EnergyPlus takes the heat of the supply fan off the target of the mixed air, so the target is the measured mixed air temperature + this heat
                fan_rise_f = fan_heat_rise_f(norm.get(ref, mean_fan), np.array(MS['air_handlers'][ref]['airflow_mean_fan_on_cfm_by_month'])[[(t.month % 12) for t in hours]], flow)
                sat_cool[kh] = np.clip(mat[kh] + fan_rise_f[kh], 45.0, 80.0)
                coil_on[kh] = 0.0          # measured: cooling valve closed in these hours; only the outdoor air damper cools the mixed air
                rec('air handler %s: mixed air temperature in the hours with the heating valve open' % x['name'], '%.1f mean in %d hours' % (float(sat_cool[kh].mean()) if kh.any() else float('nan'), int(kh.sum())), 'F', 'measured in a trend',
                    '%s %s and %s: in the hours with the fan on, the heating valve 5 %% open or more, the cooling valve closed and the outdoor air 2 F or more below the mixed air, the outdoor air damper of the model mixes to the measured mixed air temperature; the heating coil then heats to the measured supply air temperature. Before (version 1): the model mixed to the supply air temperature and had no heat at the air handler. Limit: a mixed air sensor can read low when the air streams do not mix fully' % (ref, s['trend']['mixed_temp']['point_path'], s['trend']['heating_valve']['point_path']))
            add_schedule(sid + ' on', x['on'], 'Fraction')
            add_schedule(sid + ' supply cool', f_to_c(sat_cool), 'Temperature')
            add_schedule(sid + ' cooling coil on', coil_on, 'Fraction')
            sat_heat = sat.copy()
            if hv is not None:
                shut = (x['on_measured'] >= 0.5) & (hv < 1.0)          # measured: heating valve shut
                sat_heat[shut] = 45.0
                rec('air handler %s: heating coil off' % x['name'], int(shut.sum()), 'fan hours', 'measured in a trend', '%s %s below 1 %%: the heating coil of the model stays off in these hours (target 45 F)' % (ref, s['trend']['heating_valve']['point_path']))
            add_schedule(sid + ' supply heat', f_to_c(sat_heat) - np.where(kh, 0.0, 0.5), 'Temperature')      # 0.5 K below the cooling target, so that the two coils do not work against each other; the cooling coil is off in the hours kh
            if 'outdoor_air_flow' in s['trend']:
                oa = series(ref, s['trend'], 'outdoor_air_flow')
                oa_min = float(np.nanmedian(oa[x['on_measured'] >= 0.5]))
                rec('air handler %s: minimum outdoor airflow' % x['name'], round(oa_min), 'cfm', 'measured in a trend', '%s %s: median of the hours with the fan on' % (ref, s['trend']['outdoor_air_flow']['point_path']))
                # the damper program also closes the minimum outdoor air for many hours (most of January): the model follows the measured airflow up to the normal minimum
                oa_share = np.clip(oa / oa_min, 0.0, 1.0)
                used = (x['on_measured'] >= 0.5) & ~np.isnan(oa_share)
                rec('air handler %s: minimum outdoor airflow by hour' % x['name'], '%.2f mean' % float(oa_share[used].mean()), 'x normal minimum', 'measured in a trend', 'measured outdoor airflow / normal minimum, not more than 1, in %d hours with the fan on; 1 in hours without a value. %d hours are below half of the normal minimum' % (int(used.sum()), int((oa_share[used] < 0.5).sum())))
                oa_share[~used] = 1.0
                x['oa_schedule'] = add_schedule(sid + ' outdoor air share', oa_share, 'Fraction')
            elif MS['air_handlers'].get(ref, {}).get('outdoor_air_by_temperature_cold_hours', {}).get('hours', 0) >= 200:
                cold = MS['air_handlers'][ref]['outdoor_air_by_temperature_cold_hours']
                oa_min = cold['outdoor_airflow_cfm_p25_p50_p75'][1]
                rec('air handler %s: minimum outdoor airflow' % x['name'], round(oa_min), 'cfm', 'measured in a trend', 'no outdoor airflow trend; median of %s, %d hours, share %.3f of the supply air. Before: an area per person' % (cold['rule'], cold['hours'], cold['share_p25_p50_p75'][1]))
            else:
                oa_min = sum(z['floor_area_ft2'] for z in served) * FT2 / asm('people_m2_per_person') * asm('outdoor_air_m3_s_person') / CFM
                rec('air handler %s: minimum outdoor airflow' % x['name'], round(oa_min), 'cfm', 'engineering assumption', 'no outdoor airflow trend; floor area of its zones / area per person x outdoor air per person')
            rec('air handler %s: maximum supply airflow' % x['name'], round(flow), 'cfm', 'derived', 'sum of the cooling maximum airflow of its %d boxes (WebCTRL settings)' % sum(len([b for b in z['boxes'] if b['air_handler_ref'] == ref]) if z['lump'] else 1 for z in served))
            # supply fan: measured drive power against measured airflow (measure_systems.py)
            fn = norm.get(ref, mean_fan)
            p_design = fn['w_cfm'] * flow                                   # W at the maximum airflow
            fp = round(p_design * fe / (flow * CFM), 1)                     # Pa: power = airflow x pressure / efficiency
            if ref in norm:
                f = fits[ref]
                rec('air handler %s: supply fan power at the maximum airflow' % x['name'], round(p_design / 1000.0, 2), 'kW', 'measured in a trend',
                    '%s kwtrend against the sum of the box airflows, %d hours with the fan on: kW = %s x (1, f, f2, f3), f = airflow / %d cfm, fit error %.2f kW rms. Measured range of f: %.2f to %.2f (1st to 99th percentile), so the power above f = %.2f is an extension of the curve. The model fan has this curve; below f = %.2f the power stays at the value of f = %.2f. Before (version 1): reference curve of a variable speed motor with %.0f Pa' % (
                        f['drive'], f['hours'], f['fit_kw_cubic_in_flow_fraction'], round(flow), f['fit_rms_kw'], f['flow_fraction_p1_p50_p99'][0], f['flow_fraction_p1_p50_p99'][2], f['flow_fraction_p1_p50_p99'][2], fn['fmin'], fn['fmin'], 1109.648))
                sc = MS['air_handlers'][ref].get('airflow_scale')
                if sc:
                    rec('air handler %s: airflow in the hours without an airflow value of %d boxes' % (x['name'], sc['boxes_with_a_short_airflow_trend']), sc['ratio_all_boxes_to_boxes_with_full_trend'], 'x airflow of the boxes with a full trend', 'engineering assumption',
                        'ratio of the %d hours with a value of all boxes (10th to 90th percentile by hour: %s). These boxes hold %.0f %% of the cooling maximum airflow of the air handler. One box has no airflow trend: %s' % (
                            sc['hours_with_all_boxes'], sc['ratio_p10_p90_by_hour'], 100 * sc['share_of_cooling_maximum_of_the_short_trend_boxes'], ', '.join(MS['air_handlers'][ref]['boxes_without_airflow_trend']) or 'none'))
            else:
                rec('air handler %s: supply fan power at the maximum airflow' % x['name'], round(p_design / 1000.0, 2), 'kW', 'engineering assumption',
                    'no drive power trend of this fan: mean of the two measured fans (AHU-2 %.3f and AHU-3 %.3f W per cfm at the maximum airflow) and mean of their curves' % tuple(norm[r]['w_cfm'] / 1000.0 * 1000.0 for r in sorted(norm)))
            rec('air handler %s: supply fan pressure rise' % x['name'], fp, 'Pa', 'derived', 'fan power at the maximum airflow x total efficiency %.4f / maximum airflow. Only pressure / efficiency has an effect on the fan energy; the efficiency stays the assumption. %.2f in. w.c.; measured duct static pressure (m682): %s in. w.c. (10th, 50th, 90th percentile)' % (
                fe, fp / 249.089, MS['air_handlers'][ref].get('duct_static_pressure_in_wc', {}).get('p10_p50_p90', 'no trend')))
            for i in range(4):
                edits.append(['Fan:VariableVolume', sid + ' Supply Fan', 'Fan Power Coefficient %d' % (i + 1), '%.6f' % fn['c'][i]])
            edits.append(['Fan:VariableVolume', sid + ' Supply Fan', 'Fan Power Coefficient 5', '0'])
            edits.append(['Fan:VariableVolume', sid + ' Supply Fan', 'Fan Power Minimum Flow Rate Input Method', 'Fraction'])
            edits.append(['Fan:VariableVolume', sid + ' Supply Fan', 'Fan Power Minimum Flow Fraction', '%.4f' % fn['fmin']])
            # outdoor air damper rules of the air handler program
            e = {k.split('/')[0]: v['value'] for k, v in s.get('economizer', {}).items()}
            yes = lambda k: str(e.get(k, 'false')).lower() == 'true'
            eco = {}
            if not e:
                eco['economizer_type'] = asm('economizer')
            else:
                eco['economizer_type'] = 'DifferentialEnthalpy' if yes('econintcmpyn') else ('FixedDryBulb' if yes('econintoatyn') else ('FixedEnthalpy' if yes('econintoaeyn') else asm('economizer')))
                if yes('econintoatyn'):
                    eco['economizer_upper_temperature_limit'] = round(float(f_to_c(float(e['econintoattrp']))), 2)
                if yes('econintoaeyn'):
                    eco['economizer_upper_enthalpy_limit'] = round((float(e['econintoaetrp']) - 7.686) * 2326.0)      # Btu/lb (0 at 0 F) -> J/kg (0 at 0 C)
                rec('air handler %s: outdoor air damper rule for free cooling' % x['name'], ', '.join('%s=%s' % kv for kv in eco.items()), 'C, J/kg', 'WebCTRL setting',
                    'program %s: enthalpy compare switch %s; dry bulb switch %s with %s F; enthalpy switch %s with %s Btu/lb; integration with mechanical cooling %s (systems.json, economizer). Before (version 1): assumption DifferentialDryBulb' % (
                        s['program'], e.get('econintcmpyn', 'not in the program'), e.get('econintoatyn'), e.get('econintoattrp'), e.get('econintoaeyn'), e.get('econintoaetrp'), e.get('econuseintyn')))
            hc = MS['air_handlers'][ref].get('heating_coil')
            coil = {}
            if hc and hc['peak_hour_kw_max'] > 0:
                edits.append(['Coil:Heating:Water', sid + ' Heating Coil', 'Performance Input Method', 'NominalCapacity'])
                edits.append(['Coil:Heating:Water', sid + ' Heating Coil', 'Rated Capacity', '%d' % round(hc['peak_hour_kw_max'] * 1000.0)])
                rec('air handler %s: heating coil size' % x['name'], hc['peak_hour_kw_max'], 'kW', 'measured in a trend', 'largest measured hour of %s (%d hours, %d kWh in the year). The real coil is this size or larger; no drawing gives the size. Before (version 1): size by EnergyPlus, which gave 0 for three of the four coils' % (hc['rule'], hc['hours'], hc['heat_kwh_year']))
            m.add('HVACTemplate:System:VAV', sid, system_availability_schedule_name=sid + ' on', supply_fan_maximum_flow_rate=round(flow * CFM, 4), supply_fan_minimum_flow_rate=0.0,
                  supply_fan_total_efficiency=fe, supply_fan_delta_pressure=fp, cooling_coil_type='ChilledWater', cooling_coil_setpoint_schedule_name=sid + ' supply cool', cooling_coil_availability_schedule_name=sid + ' cooling coil on',
                  heating_coil_type='HotWater', heating_coil_setpoint_schedule_name=sid + ' supply heat', heating_coil_design_setpoint=round(float(f_to_c(np.percentile(sat, 90))), 1), minimum_outdoor_air_flow_rate=round(oa_min * CFM, 4),
                  **({'minimum_outdoor_air_schedule_name': x['oa_schedule']} if 'oa_schedule' in x else {}),
                  minimum_outdoor_air_control_type='FixedMinimum', supply_fan_part_load_power_coefficients='VariableSpeedMotor',
                  night_cycle_control='StayOff', return_fan='No', **eco, **coil)
            x['flow_cfm'] = flow
        rec('return or relief fans', 0, 'fans in the model', 'measured in a trend', 'drive power of the AHU-2 and AHU-3 relief fans is 0.00 and 0.03 kW as a mean of the year')
        dual = []
        heating_air = MS['box_heating_supply_temperature_f']
        for z in zones:
            zid = z['id']
            if z['kind'] == 'none':
                continue
            if z['air_handler_ref'] not in ahu:
                ideal_zones.append(zid)
                continue
            sid = ahu[z['air_handler_ref']]['id']
            boxes = z['boxes'] if z['lump'] else [z]
            mx = sum(b['settings']['max_cool']['value'] for b in boxes)
            mn = sum(b['settings']['occ_min']['value'] for b in boxes)
            mh = sum(b['settings']['max_heat']['value'] for b in boxes)
            if z['lump']:
                rec('%s: box airflow' % z['name'], 'cooling maximum %d, heating maximum %d, occupied minimum %d' % (mx, mh, mn), 'cfm', 'WebCTRL setting (unit)', 'sum of the %d boxes without a polygon on %s; boxes on other air handlers are not in the model: %s' % (
                    len([b for b in boxes if b['air_handler_ref'] == lump_ahu]), ahu[lump_ahu]['name'], ', '.join(b['name'] for b in boxes if b['air_handler_ref'] != lump_ahu) or 'none'))
                boxes = [b for b in boxes if b['air_handler_ref'] == lump_ahu]
                mx = sum(b['settings']['max_cool']['value'] for b in boxes)
                mn = sum(b['settings']['occ_min']['value'] for b in boxes)
                mh = sum(b['settings']['max_heat']['value'] for b in boxes)
            if z['kind'] == 'fan powered box':
                m.add('HVACTemplate:Zone:VAV:FanPowered', zid + ' box', zone_name=zid, template_vav_system_name=sid, template_thermostat_name=zid + ' thermostat',
                      primary_supply_air_maximum_flow_rate=round(mx * CFM, 5), primary_supply_air_minimum_flow_fraction=round(min(1.0, mn / mx), 4), flow_type='Parallel', reheat_coil_type='HotWater')
                edits.append(['AirTerminal:SingleDuct:ParallelPIU:Reheat', zid + ' VAV Parallel PIU Reheat', 'Maximum primary air volume flow rate {m3/s}', '%.5f' % (mx * CFM)])
            else:
                un = sum(b['settings']['unocc_min']['value'] for b in boxes)
                zero = MS['box_airflow_sensor_zero_error']['boxes'].get(z.get('unit_ref'))
                if zero:
                    set_points = (mx, mh, mn)
                    mx, mh, mn = (float(twin_data.true_airflow(v, zero['reading_with_no_airflow_cfm'])) for v in set_points)
                    rec('%s: airflow of the model' % z['name'], 'cooling maximum %d, heating maximum %d, occupied minimum %d' % (mx, mh, mn), 'cfm', 'derived',
                        'the airflow sensor reads %d cfm with a damper command of 0 %% and room air in the box, so the box gives less air than its set points (%d, %d and %d cfm)' % ((zero['reading_with_no_airflow_cfm'],) + set_points))
                mc, mx = mx, max(mx, mh)  # two boxes heat with more air than they cool with
                mn_set = mn
                closed = MS['box_airflow_with_closed_damper_cfm']['boxes'].get(z.get('unit_ref'))
                if closed:
                    mn = max(mn, closed['airflow_cfm'])
                    rec('%s: smallest airflow of the model' % z['name'], round(mn), 'cfm', 'measured in a trend', 'the damper command is 0 %% in %d fan hours and the airflow is still %d cfm; the occupied minimum is %d cfm' % (closed['hours'], closed['airflow_cfm'], mn_set))
                mn = max(mn, MIN_HEAT_AIR * mx)
                if mn > mn_set and not closed:
                    rec('%s: smallest airflow of the model' % z['name'], round(mn), 'cfm', 'model rule', 'the occupied minimum of the box is %d cfm. EnergyPlus gives no reheat to a box with no airflow, so the model box keeps %d %% of its maximum airflow' % (mn_set, round(MIN_HEAT_AIR * 100)))
                reheat_max_f = heating_air['boxes'].get(z.get('unit_ref'), {}).get('supply_temp_f', heating_air['all_boxes'])
                m.add('HVACTemplate:Zone:VAV', zid + ' box', zone_name=zid, template_vav_system_name=sid, template_thermostat_name=zid + ' thermostat',
                      supply_air_maximum_flow_rate=round(mx * CFM, 5), zone_minimum_air_flow_input_method='Constant', constant_minimum_air_flow_fraction=round(min(1.0, mn / mx), 4),
                      reheat_coil_type='HotWater', damper_heating_action='Reverse')
                # dual maximum: the expanded box object gets the heating maximum airflow of WebCTRL
                nm = zid + ' VAV Reheat'
                edits.append(['AirTerminal:SingleDuct:VAV:Reheat', nm, 'Damper Heating Action', 'ReverseWithLimits'])
                edits.append(['AirTerminal:SingleDuct:VAV:Reheat', nm, 'Maximum air flow rate {m3/s}', '%.5f' % (mx * CFM)])  # not autosize: that size is 8.5 % smaller
                edits.append(['AirTerminal:SingleDuct:VAV:Reheat', nm, 'Maximum Flow Fraction During Reheat', '%.4f' % min(1.0, max(mh, mn) / mx)])
                edits.append(['AirTerminal:SingleDuct:VAV:Reheat', nm, 'Maximum Reheat Air Temperature', '%.2f' % f_to_c(reheat_max_f)])
                coil_w = REHEAT_COIL_MARGIN * 1.08 * max(mh, mn) * (reheat_max_f - 55.0) / 3.412142
                for field, value in (('Performance Input Method', 'NominalCapacity'), ('Rated Capacity', '%d' % round(coil_w))):
                    edits.append(['Coil:Heating:Water', zid + ' Reheat Coil', field, value])
                dual.append((mc, mh, mn_set, un))
        bj = MS['air_handlers']
        rec('boxes with reheat: airflow in heating (dual maximum)', '%d boxes: cooling maximum %d, heating maximum %d, occupied minimum %d, unoccupied minimum %d' % (len(dual), sum(d[0] for d in dual), sum(d[1] for d in dual), sum(d[2] for d in dual), sum(d[3] for d in dual)), 'cfm',
            'WebCTRL setting (unit)', 'max_heat, occ_min, unocc_min of each box (zones.json). The box opens from its occupied minimum to its heating maximum airflow when the reheat valve is open (EnergyPlus ReverseWithLimits). The unoccupied minimum is not used: in the unoccupied hours with the fan on, the measured airflow of the boxes does not drop (round 1: 6,400, 4,313 and 8,140 cfm measured on the three large air handlers against 568, 1,705 and 49 cfm of a model with the unoccupied minimum). Measured proof, hours with the reheat valve 50 %% open or more: %s. Before (version 1): constant minimum airflow in heating' % '; '.join(
                '%s %d boxes mean airflow %d cfm against minimum %d and heating maximum %d' % (r['name'], q['boxes'], q['sum_mean_airflow_cfm'], q['sum_occupied_minimum_cfm'], q['sum_heating_maximum_cfm']) for r in bj.values() for q in [r.get('boxes_airflow_with_reheat_valve_50_percent_or_more')] if q))
        rec('boxes with reheat: air temperature after the reheat coil in heating', '%.1f to %.1f' % (min(b['supply_temp_f'] for b in heating_air['boxes'].values()), max(b['supply_temp_f'] for b in heating_air['boxes'].values())), 'F', 'measured in a trend',
            'one value for each of %d boxes; the other boxes: %.1f F, the value of all boxes. Rule: %s. The WebCTRL program opens the valve and the damper together from the heating loop. EnergyPlus opens the valve first and then the damper, so the model gets the temperature that gives the measured airflow for the same heat' % (len(heating_air['boxes']), heating_air['all_boxes'], heating_air['rule']))
        rec('boxes with reheat: coil size', '%.1f x the heat of the heating maximum airflow from 55 F to the measured supply air temperature' % REHEAT_COIL_MARGIN, '', 'model rule', 'no drawing gives the coil sizes. The supply air temperature limit holds the heat at the measured value, so the coil size does not change the result')
        rec('fan powered boxes: fan type', 'Parallel', '', 'measured in a trend', 'the box fan runs 18 to 20 % of the occupied hours (FPB-2 and FPB-2-4, fan/trend_log): the fan runs for heating only')
        rec('chilled water pumps', 'variable speed', '', 'WebCTRL network link', 'two pump drives CHWP-1 VFD and CHWP-2 VFD are units of the building')
        m.add('HVACTemplate:Plant:ChilledWaterLoop', 'Chilled water', chilled_water_pump_configuration='VariablePrimaryNoSecondary', pump_schedule_name='chilled water on')
        cop = asm('chiller_cop')
        for i in (1, 2, 3, 4):
            m.add('HVACTemplate:Plant:Chiller', 'Chiller module %d' % i, chiller_type='ElectricReciprocatingChiller', nominal_cop=cop, condenser_type='WaterCooled', sizing_factor=0.25, priority=str(i), leaving_chilled_water_lower_temperature_limit=5.0)
        rec('chiller: number of modules', 4, 'modules of equal size, on one after the other', 'WebCTRL points', 'unit "Multistack Chiller Interface" (#multistack_chiller_interface) has volts, amps and on/off points of modules 1 to 4. Before (version 1 and round 1): one chiller. With one chiller of the full size the model chiller energy of March to July was about two times the measured apparent energy (kVAh)')
        m.add('HVACTemplate:Plant:Tower', 'Tower', tower_type='SingleSpeed', template_plant_loop_type='ChilledWater')
        add_schedule('hot water on', hw_on, 'Fraction')
        add_schedule('chilled water on', cw_on, 'Fraction')
        m.add('HVACTemplate:Plant:HotWaterLoop', 'Hot water', hot_water_pump_configuration='VariableFlow', pump_schedule_name='hot water on')
        rec('hot water pumps', 'variable speed', '', 'measured in a trend', 'the boiler system has trends of the speed reference of two hot water pumps (hp1reference, hp2reference)')
        m.add('HVACTemplate:Plant:Boiler', 'Boiler', boiler_type='HotWaterBoiler', efficiency=asm('boiler_efficiency'), fuel_type='NaturalGas', template_plant_loop_type='HotWater')
        rec('chiller', 'water cooled, size by EnergyPlus', '', 'measured in a trend', 'the chiller system has trends of condenser water temperature and tower fan speed; no capacity in the drawings')
    for zid in ideal_zones:
        m.add('HVACTemplate:Zone:IdealLoadsAirSystem', zid + ' ideal air', zone_name=zid, template_thermostat_name=zid + ' thermostat')
    if a.systems == 'real' and ideal_zones:
        rec('zones with an ideal air system in the model with real systems', ', '.join(ideal_zones), '', 'engineering assumption', 'room cooling units without data of the unit: the model gives the cooling that the room needs, without electric use')

    # ---------------- outputs
    n = 0
    for var, freq in (('Zone Mean Air Temperature', 'Hourly'), ('Zone Air System Sensible Heating Energy', 'Hourly'), ('Zone Air System Sensible Cooling Energy', 'Hourly'),
                      ('Zone Air Terminal VAV Damper Position', 'Hourly'), ('Zone Air Terminal Primary Damper Position', 'Hourly'),
                      ('Heating Coil Heating Energy', 'Monthly'), ('Heating Coil Heating Energy', 'Hourly'), ('Cooling Coil Total Cooling Energy', 'Monthly'), ('Fan Electricity Energy', 'Monthly'),
                      ('Zone Ideal Loads Supply Air Total Heating Energy', 'Monthly'), ('Zone Ideal Loads Supply Air Total Cooling Energy', 'Monthly'),
                      ('Chiller Electricity Energy', 'Monthly'), ('Boiler NaturalGas Energy', 'Monthly'), ('Pump Electricity Energy', 'Monthly'),
                      ('Site Outdoor Air Drybulb Temperature', 'Hourly')) + tuple((v, 'Hourly') for v in copy_run_with_hourly_outputs.HOURLY):
        n += 1
        m.add('Output:Variable', 'Output:Variable %d' % n, key_value='*', variable_name=var, reporting_frequency=freq)
    for i, meter in enumerate(('Electricity:Facility', 'NaturalGas:Facility', 'Fans:Electricity', 'Cooling:Electricity', 'Pumps:Electricity', 'HeatRejection:Electricity',
                               'InteriorLights:Electricity', 'InteriorEquipment:Electricity', 'Heating:NaturalGas'), 1):
        m.add('Output:Meter', 'Output:Meter %d' % i, key_name=meter, reporting_frequency='Monthly')
    m.add('Output:SQLite', 'Output:SQLite 1', option_type='SimpleAndTabular')
    m.add('Output:VariableDictionary', 'Output:VariableDictionary 1', key_field='IDF')
    m.add('Output:Table:SummaryReports', 'Output:Table:SummaryReports 1', reports=[{'report_name': 'AllSummary'}])
    m.add('OutputControl:Table:Style', 'OutputControl:Table:Style 1', column_separator='Comma')

    if m.errors:
        for e in sorted(set(m.errors))[:30]:
            print('SCHEMA', e[:1500])
        raise SystemExit('STOP: %d schema problems; nothing written' % len(m.errors))
    json.dump(m.d, open(os.path.join(out, 'in.epJSON'), 'w', encoding='utf-8'), indent=1)
    with open(os.path.join(out, 'schedules.csv'), 'w', encoding='utf-8', newline='') as fh:
        wr = csv.writer(fh)
        wr.writerow([s[0] for s in sched])
        arr = np.array([s[1] for s in sched]).T
        if np.isnan(arr).any():
            raise SystemExit('STOP: a schedule has an hour without a value')
        for r in arr:
            wr.writerow(['%.3f' % v for v in r])
    json.dump(edits, open(os.path.join(out, 'expanded-edits.json'), 'w', encoding='utf-8'), indent=0)
    with open(os.path.join(out, 'model-inputs.csv'), 'w', encoding='utf-8', newline='') as fh:
        wr = csv.writer(fh)
        wr.writerow(['item', 'value', 'unit', 'source_class', 'where_read'])
        wr.writerows(rows)
    label = a.label or ('Model with %s systems, measured schedules' % a.systems)
    json.dump({'run': a.run, 'label': label, 'systems': a.systems, 'built': datetime.datetime.now().strftime('%Y-%m-%d %H:%M'),
               'options': {'cooling_setpoint_shift_f': a.cooling_setpoint_shift_f, 'heating_setpoint_shift_f': a.heating_setpoint_shift_f, 'typical_week_operation': a.typical_week_operation, 'supply_air_reset': a.supply_air_reset},
               'zones': [{'id': z['id'], 'name': z['name'], 'unit_ref': z['unit_ref'], 'kind': z['kind'], 'floor_area_ft2': z['floor_area_ft2'],
                          'air_handler': ahu[z['air_handler_ref']]['id'] if z['air_handler_ref'] in ahu else '', 'ideal_air': z['id'] in ideal_zones, 'boxes': [b['name'] for b in z.get('boxes', [])]} for z in zones],
               'air_handlers': [{'id': x['id'], 'unit_ref': ref, 'name': x['name'], 'area_name': x['s']['area_name'], 'max_flow_cfm': x.get('flow_cfm')} for ref, x in ahu.items()]},
              open(os.path.join(out, 'run.json'), 'w', encoding='utf-8'), indent=1)
    print('written %s: %d object types, %d zones, %d surfaces, %d schedules, %d input lines' % (out, len(m.d), len(zones), surf_n, len(sched), len(rows)))


if __name__ == '__main__':
    main()
