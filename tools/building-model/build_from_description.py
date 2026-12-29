#!/usr/bin/env python
"""
EnergyPlus input of one building from its one description file (building.json). For a building with a variable refrigerant flow
system, a dedicated outdoor air unit, split units and electric heaters. All facts of the building are in the description file.

Usage : python build_from_description.py <data folder> <energyplus folder> <run name> [--tuning tuning.json] [--label "text"]
        what-if options: --unoccupied-setback-f N, --fan-auto, --outdoor-air-with-staff
Reads : <data>/building.json, <data>/trends (measured set points and run hours), optional tuning file (path of a value -> value)
Writes: <data>/model/runs/<run name>/in.epJSON, schedules.csv, model-inputs.csv, run.json, expanded-edits.json (run_model.py runs it)
"""
import sys, os, json, csv, math, argparse, datetime
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import twin_data
from build_model import Model, typical_week_fill, f_to_c, FT, FT2, CFM

BTUH = 0.29307107                    # W for one Btu/h
R_IP = 0.176110                      # m2K/W for one h ft2 F/Btu
DAYS = ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun')
ON_WALL_FT = 0.6                     # a zone edge is an outside wall when both ends are this near to one side of the outside line


def val(x):
    return x['value'] if isinstance(x, dict) and 'value' in x else x


def polygon_area(p):
    return sum(p[i][0] * p[(i + 1) % len(p)][1] - p[(i + 1) % len(p)][0] * p[i][1] for i in range(len(p))) / 2.0


def counterclockwise(p):
    return p if polygon_area(p) > 0 else p[::-1]


def distance_to_segment(p, a, b):
    L2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2
    t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / L2))
    return math.hypot(p[0] - a[0] - t * (b[0] - a[0]), p[1] - a[1] - t * (b[1] - a[1]))


def outside_walls(polygon, line):
    """Edges of a counterclockwise zone polygon that are on the outside line of the building."""
    out = []
    for i, a in enumerate(polygon):
        b = polygon[(i + 1) % len(polygon)]
        if any(distance_to_segment(a, line[k], line[(k + 1) % len(line)]) < ON_WALL_FT and distance_to_segment(b, line[k], line[(k + 1) % len(line)]) < ON_WALL_FT for k in range(len(line))):
            out.append((a, b))
    return out


def shared_length(p, q):
    """Length that two zone polygons share (edges on the same line)."""
    total = 0.0
    for i, a in enumerate(p):
        b = p[(i + 1) % len(p)]
        L = math.hypot(b[0] - a[0], b[1] - a[1])
        n = max(2, int(L))
        hit = 0
        for k in range(n):
            x = (a[0] + (b[0] - a[0]) * (k + 0.5) / n, a[1] + (b[1] - a[1]) * (k + 0.5) / n)
            hit += min(distance_to_segment(x, q[j], q[(j + 1) % len(q)]) for j in range(len(q))) < 0.45      # the first point is 0.5 ft from the corner, so an edge at an angle does not count
        total += L * hit / n
    return total


def dst(t):
    """Daylight saving time of the United States, for a time in standard time."""
    t = t.replace(tzinfo=None)
    march = datetime.datetime(t.year, 3, 8) + datetime.timedelta(days=(6 - datetime.date(t.year, 3, 8).weekday()) % 7, hours=2)
    november = datetime.datetime(t.year, 11, 1) + datetime.timedelta(days=(6 - datetime.date(t.year, 11, 1).weekday()) % 7, hours=1)
    return march <= t < november


def business_hours(loads, hours):
    """1 in the hours when the building is open to the public, the same with the staff hours before and after, and the hours with lights."""
    before, after = loads['staff_hours_before_after']
    is_open, staff, lit = np.zeros(len(hours)), np.zeros(len(hours)), np.zeros(len(hours))
    for i, t in enumerate(hours):
        t = t + datetime.timedelta(hours=1) if dst(t) else t      # the clock of the building has daylight saving time, the model year is in standard time
        first, last = loads['business_hours'].get(DAYS[t.weekday()], [0, 0])
        is_open[i] = first <= t.hour < last
        staff[i] = last > first and first - before <= t.hour < last + after
        lit[i] = val(loads['light_hours'])[0] <= t.hour < val(loads['light_hours'])[1]
    return is_open, staff, lit


def is_dark(t, latitude, longitude, utc_offset):
    """True when the sun is below the horizon in the middle of the hour (declination and equation of time, short form)."""
    n = t.timetuple().tm_yday
    b = 2 * math.pi * (n - 81) / 364.0
    solar = t.hour + 0.5 + (4 * (longitude - 15 * utc_offset) + 9.87 * math.sin(2 * b) - 7.53 * math.cos(b) - 1.5 * math.sin(b)) / 60.0
    decl = math.radians(23.45) * math.sin(2 * math.pi * (284 + n) / 365.0)
    lat = math.radians(latitude)
    return math.sin(lat) * math.sin(decl) + math.cos(lat) * math.cos(decl) * math.cos(math.radians(15 * (solar - 12))) < 0


# curves of the HVACTemplate outdoor unit (ExpandObjects 26.2), used to fit the printed efficiency
COOL_CAP_LOW, COOL_CAP_HIGH = (0.576856477, 0.017450222, 0.00058326, 1.15563e-07, 7.61504e-09, -1.1503e-08), (0.6861551, 0.0207869, 0.0005445, -0.0016098, -6.254e-07, -0.000339)
COOL_EIR_LOW, COOL_EIR_HIGH = (0.989010541, -0.02347967, 0.000199711, 0.005968336, -1.0289e-07, -0.00015686), (0.18293171, 0.01635442, -0.0003505, 0.02375694, 0.00017854, -0.0006177)
COOL_LIMIT = (25.73473775, -0.03150043, -0.01416595)
HEAT_EIR_LOW = (0.87465501, -0.01319754, 0.00110307, -0.0133118, 0.00089017, -0.00012766)


def biquadratic(c, x, y):
    return c[0] + c[1] * x + c[2] * x * x + c[3] * y + c[4] * y * y + c[5] * x * y


def part_load_curve(cop, ieer, standby):
    """Power ratio of the outdoor unit by load ratio, standby + b x + c x2 (1 at full load), so that the integrated efficiency (AHRI 1230) is the printed one."""
    indoor_wet_bulb = 19.4
    limit = COOL_LIMIT[0] + COOL_LIMIT[1] * indoor_wet_bulb + COOL_LIMIT[2] * indoor_wet_bulb ** 2

    def integrated(c):
        total = 0.0
        for weight, load, outdoor_f in ((0.020, 1.0, 95.0), (0.617, 0.75, 81.5), (0.238, 0.50, 68.0), (0.125, 0.25, 65.0)):
            t = float(f_to_c(outdoor_f))
            capacity = biquadratic(COOL_CAP_LOW if t <= limit else COOL_CAP_HIGH, indoor_wet_bulb, t)
            eir = biquadratic(COOL_EIR_LOW if t <= limit else COOL_EIR_HIGH, indoor_wet_bulb, t)
            x = min(1.0, load / capacity)
            total += weight * 3.412142 * cop * load / (capacity * eir * (standby + (1 - standby - c) * x + c * x * x))
        return total
    low, high = 0.0, 1.0 - standby
    if not integrated(low) <= ieer <= integrated(high):
        raise SystemExit('STOP: no part load curve gives the printed IEER %.1f (range %.1f to %.1f)' % (ieer, integrated(low), integrated(high)))
    for _ in range(60):
        mid = (low + high) / 2.0
        low, high = (mid, high) if integrated(mid) < ieer else (low, mid)
    return standby, 1 - standby - low, low


def heating_outdoor_curve(cop_47, cop_17):
    """The heating efficiency curve of the template with the outdoor part made steeper or flatter, so that the efficiency at 17 F is the printed one."""
    room, warm, cold = 21.1, 6.1, -9.4          # C, wet bulb outdoors at the two rating points
    c = HEAT_EIR_LOW
    outdoor = lambda y: c[3] * y + c[4] * y * y + c[5] * room * y
    k = (cop_47 / cop_17 - 1.0) / (outdoor(cold) - outdoor(warm))
    base = 1.0 - c[1] * room - c[2] * room ** 2 - k * outdoor(warm)
    return base, c[1], c[2], k * c[3], k * c[4], k * c[5]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('data')
    ap.add_argument('eplus')
    ap.add_argument('run')
    ap.add_argument('--tuning', default='')
    ap.add_argument('--label', default='')
    ap.add_argument('--unoccupied-setback-f', type=float, default=0.0, help='what-if: set points this much lower for heat and higher for cooling in the hours without staff')
    ap.add_argument('--fan-auto', action='store_true', help='what-if: the indoor fans run only with a heating or cooling call in the hours without staff')
    ap.add_argument('--outdoor-air-with-staff', action='store_true', help='what-if: the outdoor air unit runs only in the hours with staff')
    a = ap.parse_args()
    data = a.data
    out = os.path.join(data, 'model', 'runs', a.run)
    os.makedirs(out, exist_ok=True)
    B = json.load(open(os.path.join(data, 'building.json'), encoding='utf-8'))
    rows = []
    for path, v in (json.load(open(a.tuning, encoding='utf-8')) if a.tuning else {}).items():
        node = B
        keys = path.split('.')
        for k in keys[:-1]:
            node = node[k]
        node[keys[-1]] = {'value': v, 'source': 'set from the measured building power (before %s)' % val(node[keys[-1]]), 'class': 'tuned'}

    def rec(item, x, unit=''):
        if isinstance(x, dict) and 'value' in x:
            rows.append([item, x['value'], unit, x.get('class', ''), x.get('source', '')])
            return x['value']
        rows.append([item, x, unit, 'drawing', ''])
        return x

    hours = twin_data.model_hours()
    H = twin_data.Hourly(os.path.join(data, 'trends'))
    m = Model(json.load(open(os.path.join(a.eplus, 'Energy+.schema.epJSON'), encoding='utf-8')))
    sched = []

    def add_schedule(name, values, limits='Fraction'):
        sched.append((name, np.asarray(values, dtype=float)))
        m.add('Schedule:File', name, schedule_type_limits_name=limits, file_name='schedules.csv', column_number=len(sched), rows_to_skip_at_top=1,
              number_of_hours_of_data=8760, column_separator='Comma', interpolate_to_timestep='No', minutes_per_item=60)
        return name

    def series(ref, path, item):
        v = H.get(ref, path)
        if v is None:
            raise SystemExit('STOP: no trend %s %s' % (ref, path))
        v, filled = typical_week_fill(twin_data.model_series(H, v), hours)
        rows.append([item, '%.2f mean' % float(np.mean(v)), '', 'measured in a trend', '%s %s; %d hours filled from the typical week' % (ref, path, filled)])
        return v

    # ---------------- general
    m.add('Version', 'Version 1', version_identifier='26.2')
    m.add('SimulationControl', 'SimulationControl 1', do_zone_sizing_calculation='Yes', do_system_sizing_calculation='Yes', do_plant_sizing_calculation='No', run_simulation_for_sizing_periods='No', run_simulation_for_weather_file_run_periods='Yes')
    m.add('Building', B['building'], north_axis=0.0, terrain='City', solar_distribution='FullExterior', loads_convergence_tolerance_value=0.5, maximum_number_of_warmup_days=50)
    m.add('Timestep', 'Timestep 1', number_of_timesteps_per_hour=6)
    m.add('RunPeriod', 'Model year', begin_month=1, begin_day_of_month=1, end_month=12, end_day_of_month=31, day_of_week_for_start_day='Thursday', use_weather_file_holidays_and_special_days='No',
          use_weather_file_daylight_saving_period='No', apply_weekend_holiday_rule='No', use_weather_file_rain_indicators='No', use_weather_file_snow_indicators='No')
    m.add('GlobalGeometryRules', 'GlobalGeometryRules 1', starting_vertex_position='UpperLeftCorner', vertex_entry_direction='Counterclockwise', coordinate_system='World')
    g = float(f_to_c(rec('ground temperature', B['ground_temperature_f'], 'F')))
    m.add('Site:GroundTemperature:BuildingSurface', 'Ground', **{'%s_ground_temperature' % mo: g for mo in ('january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december')})
    m.add('ScheduleTypeLimits', 'Temperature', lower_limit_value=-60, upper_limit_value=200, numeric_type='Continuous')
    m.add('ScheduleTypeLimits', 'Fraction', lower_limit_value=0, upper_limit_value=1, numeric_type='Continuous')
    m.add('ScheduleTypeLimits', 'Any', numeric_type='Continuous')
    m.add('Schedule:Constant', 'Always on', schedule_type_limits_name='Fraction', hourly_value=1.0)
    m.add('Schedule:Constant', 'People heat', schedule_type_limits_name='Any', hourly_value=B['loads']['people_w'])

    # ---------------- constructions
    c = B['construction']
    r = lambda key: rec('construction: ' + key, c[key]) * R_IP
    m.add('Material', 'Panel', roughness='Smooth', thickness=0.0127, conductivity=0.5, density=1900.0, specific_heat=840.0)
    m.add('Material', 'Gypsum board', roughness='Smooth', thickness=0.0159, conductivity=0.16, density=784.9, specific_heat=830.0)
    m.add('Material', 'Soil', roughness='Rough', thickness=rec('green roof soil', c['green_roof_soil_in'], 'in') * 0.0254, conductivity=0.6, density=1200.0, specific_heat=1200.0, solar_absorptance=0.75)
    m.add('Material', 'Roof concrete', roughness='MediumRough', thickness=rec('roof concrete', c['roof_concrete_in'], 'in') * 0.0254, conductivity=1.7, density=2300.0, specific_heat=880.0)
    m.add('Material', 'Slab', roughness='MediumRough', thickness=0.1524, conductivity=1.7, density=2300.0, specific_heat=880.0)
    m.add('Material', 'Metal roof', roughness='Smooth', thickness=0.001, conductivity=45.0, density=7680.0, specific_heat=418.0)
    m.add('Material', 'Wood 0.05 m', roughness='MediumSmooth', thickness=0.05, conductivity=0.12, density=600.0, specific_heat=1300.0)
    m.add('Material:NoMass', 'Wall insulation', roughness='MediumRough', thermal_resistance=r('wall_r_ip'))
    m.add('Material:NoMass', 'Green roof insulation', roughness='MediumRough', thermal_resistance=r('green_roof_insulation_r_ip'))
    m.add('Material:NoMass', 'Monitor roof insulation', roughness='MediumRough', thermal_resistance=r('monitor_roof_r_ip'))
    m.add('Material:NoMass', 'Carpet', roughness='MediumRough', thermal_resistance=0.2165)
    m.add('WindowMaterial:SimpleGlazingSystem', 'Glass', u_factor=rec('glass U-factor', c['glass_u_ip'], 'Btu/h ft2 F') * 5.678263, solar_heat_gain_coefficient=rec('glass solar heat gain coefficient', c['glass_shgc']))
    for name, layers in (('Outside wall', ('Panel', 'Wall insulation', 'Gypsum board')), ('Green roof', ('Soil', 'Green roof insulation', 'Roof concrete')), ('Monitor roof', ('Metal roof', 'Monitor roof insulation', 'Gypsum board')),
                         ('Floor', ('Slab', 'Carpet')), ('Window', ('Glass',)), ('Inside mass', ('Wood 0.05 m',))):
        m.add('Construction', name, outside_layer=layers[0], **{'layer_%d' % (i + 2): x for i, x in enumerate(layers[1:])})

    # ---------------- zones
    height = rec('zone height', B['zone_height_ft'], 'ft')
    line = counterclockwise(B['outside_line'])
    plan_area = polygon_area(line)
    area_scale = rec('floor area', B['floor_area_ft2'], 'ft2') / plan_area
    rows.append(['floor area of the zone polygons', round(plan_area), 'ft2', 'calculated', 'each zone gets %.3f x its polygon, because the polygons leave out the small window nooks' % area_scale])

    def vertices(pts):
        return [{'vertex_x_coordinate': round(x * FT, 3), 'vertex_y_coordinate': round(y * FT, 3), 'vertex_z_coordinate': round(z * FT, 3)} for x, y, z in pts]

    def surface(name, kind, construction, zone, pts):
        ground = kind == 'Floor'
        m.add('BuildingSurface:Detailed', name, surface_type=kind, construction_name=construction, zone_name=zone, outside_boundary_condition='Ground' if ground else 'Outdoors',
              sun_exposure='NoSun' if ground else 'SunExposed', wind_exposure='NoWind' if ground else 'WindExposed', vertices=vertices(pts))

    def window(name, wall, p, q, left_ft, width, sill, top):
        L = math.hypot(q[0] - p[0], q[1] - p[1])
        ux, uy = (q[0] - p[0]) / L, (q[1] - p[1]) / L
        x0, y0, x1, y1 = p[0] + ux * left_ft, p[1] + uy * left_ft, p[0] + ux * (left_ft + width), p[1] + uy * (left_ft + width)
        fields = {}
        for i, v in enumerate(vertices([(x0, y0, top), (x0, y0, sill), (x1, y1, sill), (x1, y1, top)]), 1):
            for axis in 'xyz':
                fields['vertex_%d_%s_coordinate' % (i, axis)] = v['vertex_%s_coordinate' % axis]
        m.add('FenestrationSurface:Detailed', name, surface_type='Window', construction_name='Window', building_surface_name=wall, number_of_vertices=4, **fields)

    def same_wall(p, q, w):
        near = lambda s, t: math.hypot(s[0] - t[0], s[1] - t[1]) < 1.0
        return (near(p, w['from']) and near(q, w['to'])) or (near(p, w['to']) and near(q, w['from']))

    zones = {z['id']: dict(z, polygon=counterclockwise(z['polygon'])) for z in B['zones']}
    monitors = {}
    for x in B['roof_monitors']:
        monitors.setdefault(x['zone'], []).append(x)
    glass_total = 0.0
    placed = set()
    for zid, z in zones.items():
        z['area_ft2'] = polygon_area(z['polygon']) * area_scale
        volume = z['area_ft2'] * height + sum(x['width_ft'] * x['length_ft'] * x['wall_height_ft'] for x in monitors.get(zid, []))
        m.add('Zone', zid, volume=round(volume * FT ** 3, 2), floor_area=round(z['area_ft2'] * FT2, 2))
        surface(zid + ' floor', 'Floor', 'Floor', zid, [(x, y, 0.0) for x, y in z['polygon'][::-1]])
        # the roof of a zone with a monitor is smaller by the area of the monitor (same shape, smaller sides)
        opening = sum(x['width_ft'] * x['length_ft'] for x in monitors.get(zid, []))
        if opening > 0.9 * polygon_area(z['polygon']):
            opening = 0.9 * polygon_area(z['polygon'])
            rows.append(['zone %s: roof opening of the monitor' % z['name'], round(opening), 'ft2', 'model rule', 'the monitor is larger than 90 % of the zone polygon, so it also covers other rooms'])
        k = math.sqrt(1.0 - opening / polygon_area(z['polygon']))
        cx, cy = (sum(p[i] for p in z['polygon']) / len(z['polygon']) for i in (0, 1))
        surface(zid + ' roof', 'Roof', 'Green roof', zid, [(cx + (x - cx) * k, cy + (y - cy) * k, height) for x, y in z['polygon']])
        for wi, (p, q) in enumerate(outside_walls(z['polygon'], line)):
            wall = '%s wall %d' % (zid, wi + 1)
            surface(wall, 'Wall', 'Outside wall', zid, [(p[0], p[1], height), (p[0], p[1], 0.0), (q[0], q[1], 0.0), (q[0], q[1], height)])
            L = math.hypot(q[0] - p[0], q[1] - p[1])
            for gi, w in enumerate(B['windows']):
                if w['zone'] != zid or not same_wall(p, q, w):
                    continue
                placed.add(gi)
                items = [x for x in w['windows'] for _ in range(x['count'])]
                gap = (L - sum(x['width_ft'] for x in items)) / (len(items) + 1)
                if gap <= 0:
                    raise SystemExit('STOP: the windows of %s are wider than the wall (%.1f ft)' % (wall, L))
                left = gap
                for i, x in enumerate(items):
                    window('%s window %d' % (wall, i + 1), wall, p, q, left, x['width_ft'], x['sill_ft'], x['sill_ft'] + x['height_ft'])
                    left += x['width_ft'] + gap
                    glass_total += x['width_ft'] * x['height_ft']
        for x in monitors.get(zid, []):
            # a box on the roof; the wall with the glass has the direction of the drawing
            az = math.radians(x['glass_azimuth_deg'])
            n = (math.sin(az), math.cos(az))
            t = (-n[1], n[0])
            w2, l2, z0, z1 = x['width_ft'] / 2.0, x['length_ft'] / 2.0, height, height + x['wall_height_ft']
            corner = lambda i, j: (cx + t[0] * w2 * i + n[0] * l2 * j, cy + t[1] * w2 * i + n[1] * l2 * j)
            ring = counterclockwise([corner(1, 1), corner(-1, 1), corner(-1, -1), corner(1, -1)])
            name = '%s monitor %s' % (zid, x['name'])
            surface(name + ' roof', 'Roof', 'Monitor roof', zid, [(px, py, z1) for px, py in ring])
            for i, p in enumerate(ring):
                q = ring[(i + 1) % 4]
                wall = '%s wall %d' % (name, i + 1)
                surface(wall, 'Wall', 'Outside wall', zid, [(p[0], p[1], z1), (p[0], p[1], z0), (q[0], q[1], z0), (q[0], q[1], z1)])
                L = math.hypot(q[0] - p[0], q[1] - p[1])
                normal = ((q[1] - p[1]) / L, -(q[0] - p[0]) / L)
                if normal[0] * n[0] + normal[1] * n[1] > 0.99:
                    high = min(8.2, x['wall_height_ft'] - 1.0)
                    wide = min(0.95 * L, x['glass_ft2'] / high)
                    window(wall + ' glass', wall, p, q, (L - wide) / 2.0, wide, z0 + 0.5, z0 + 0.5 + high)
                    glass_total += wide * high
        m.add('InternalMass', zid + ' inside mass', construction_name='Inside mass', zone_or_zonelist_name=zid, surface_area=round(z['area_ft2'] * FT2 * 2.0, 1))
    missing = [w['zone'] for i, w in enumerate(B['windows']) if i not in placed]
    if missing:
        raise SystemExit('STOP: no outside wall found for the windows of: %s' % ', '.join(missing))
    rows.append(['glass area', round(glass_total), 'ft2', 'drawing', 'windows of the outside walls and of the roof monitors'])
    mix = rec('air exchange between open zones', B['open_mixing_cfm_per_ft'], 'cfm/ft')
    for p, q in B['open_between']:
        L = shared_length(zones[p]['polygon'], zones[q]['polygon'])
        if L < 1.0:
            raise SystemExit('STOP: the zones %s and %s are open to each other but share no side' % (p, q))
        for x, y in ((p, q), (q, p)):
            m.add('ZoneMixing', 'air from %s to %s' % (y, x), zone_or_space_name=x, source_zone_or_space_name=y, schedule_name='Always on', design_flow_rate_calculation_method='Flow/Zone', design_flow_rate=round(L * mix * CFM, 5))

    # ---------------- people, lights, equipment
    loads = B['loads']
    is_open, staff, lit = business_hours(loads, hours)
    add_schedule('Open', is_open)
    add_schedule('Lights on', lit)
    rows.append(['hours with inside lights', '%d to %d o\'clock' % tuple(val(loads['light_hours'])), '', loads['light_hours']['class'], loads['light_hours']['source']])
    add_schedule('Dark', np.array([is_dark(t, B['latitude'], B['longitude'], B['utc_offset']) for t in hours], dtype=float))
    total = sum(z['area_ft2'] for z in zones.values())
    base, extra = rec('equipment at all hours', loads['equipment_base_w'], 'W'), rec('equipment, more in business hours', loads['equipment_open_w'], 'W')
    add_schedule('Equipment', (base + extra * is_open) / (base + extra))
    public = set(z['id'] for z in B['zones'] if z['public'])
    public_area = sum(z['area_ft2'] for k, z in zones.items() if k in public)
    lights = {k: rec('lights: ' + k.replace('_', ' '), v, 'W') for k, v in loads['lights_w'].items()}
    light_use = rec('inside lights, share of the connected load', loads['light_use'])
    people = rec('people in business hours', loads['people_open'], 'people')
    leak = rec('outside air leak', B['infiltration_ach'], 'air changes per hour')
    for zid, z in zones.items():
        w = lights['public_areas'] * z['area_ft2'] / public_area if zid in public else lights['staff_areas'] * z['area_ft2'] / (total - public_area)
        m.add('Lights', zid + ' lights', zone_or_zonelist_or_space_or_spacelist_name=zid, schedule_name='Lights on', design_level_calculation_method='LightingLevel', lighting_level=round(w * light_use, 1), fraction_radiant=0.4, fraction_visible=0.2)
        m.add('ElectricEquipment', zid + ' equipment', zone_or_zonelist_or_space_or_spacelist_name=zid, schedule_name='Equipment', design_level_calculation_method='EquipmentLevel', design_level=round((base + extra) * z['area_ft2'] / total, 1), fraction_radiant=0.3)
        m.add('People', zid + ' people', zone_or_zonelist_or_space_or_spacelist_name=zid, number_of_people_schedule_name='Open', number_of_people_calculation_method='People', number_of_people=round(people * z['area_ft2'] / total, 3), fraction_radiant=0.3, activity_level_schedule_name='People heat')
        m.add('ZoneInfiltration:DesignFlowRate', zid + ' outside air leak', zone_or_zonelist_or_space_or_spacelist_name=zid, schedule_name='Always on', design_flow_rate_calculation_method='AirChanges/Hour', air_changes_per_hour=leak,
              constant_term_coefficient=0.606, temperature_term_coefficient=0.03636, velocity_term_coefficient=0.1177, velocity_squared_term_coefficient=0.0)      # BLAST coefficients of the EnergyPlus reference
    for x in B['roof_monitors']:
        m.add('Lights', 'monitor lights ' + x['name'], zone_or_zonelist_or_space_or_spacelist_name=x['zone'], schedule_name='Dark', design_level_calculation_method='LightingLevel', lighting_level=round(lights['monitor_lights'] / len(B['roof_monitors']), 1), fraction_radiant=0.4, fraction_visible=0.2)
    m.add('Exterior:Lights', 'outside lights', schedule_name='Dark', design_level=round(lights['outside_lights'] * rec('outside lights, share of the connected load', loads['outside_light_use']), 1), control_option='ScheduleNameOnly', end_use_subcategory='General')
    for x in loads['constant_loads']:
        m.add('ElectricEquipment', x['name'], zone_or_zonelist_or_space_or_spacelist_name=x['zone'], schedule_name='Always on', design_level_calculation_method='EquipmentLevel', design_level=rec(x['name'], x['w'], 'W'), fraction_radiant=0.1, fraction_lost=x['share_lost_to_drain'])

    # ---------------- outdoor unit and indoor units
    v = B['vrf']['outdoor']
    sizing = dict(humidity_condition_type='WetBulb', barometric_pressure=98000.0, solar_model_indicator='ASHRAEClearSky')
    m.add('SizingPeriod:DesignDay', 'Cold day', month=1, day_of_month=21, day_type='WinterDesignDay', maximum_dry_bulb_temperature=-17.0, daily_dry_bulb_temperature_range=0.0, wetbulb_or_dewpoint_at_maximum_dry_bulb=-17.0, wind_speed=5.0, wind_direction=0.0, sky_clearness=0.0, **sizing)
    m.add('SizingPeriod:DesignDay', 'Hot day', month=7, day_of_month=21, day_type='SummerDesignDay', maximum_dry_bulb_temperature=36.0, daily_dry_bulb_temperature_range=11.0, wetbulb_or_dewpoint_at_maximum_dry_bulb=24.5, wind_speed=4.0, wind_direction=180.0, sky_clearness=1.0, **sizing)
    v_cop = val(v['cooling_cop'])
    units = B['vrf']['units']
    system = 'VRF outdoor unit'
    m.add('HVACTemplate:System:VRF', system, gross_rated_total_cooling_capacity=rec('outdoor unit: cooling', v['cooling_btuh'], 'Btu/h') * BTUH, gross_rated_cooling_cop=rec('outdoor unit: cooling COP', v['cooling_cop']),
          minimum_outdoor_temperature_in_cooling_mode=-23.0, maximum_outdoor_temperature_in_cooling_mode=round(float(f_to_c(v['cooling_oat_f'][1])), 1),
          gross_rated_heating_capacity=rec('outdoor unit: heating', v['heating_btuh'], 'Btu/h') * BTUH, gross_rated_heating_cop=rec('outdoor unit: heating COP', v['heating_cop']),
          minimum_outdoor_temperature_in_heating_mode=-25.0, maximum_outdoor_temperature_in_heating_mode=30.0,
          minimum_heat_pump_part_load_ratio=v['min_part_load'], heat_pump_waste_heat_recovery='Yes' if v['heat_recovery'] else 'No',
          master_thermostat_priority_control_type='LoadPriority')
    setback = a.unoccupied_setback_f * (1.0 - staff)
    out_air = B['outdoor_air_unit']
    vent_cfm = rec('outdoor air unit: supply airflow', out_air['supply_cfm'], 'cfm')
    vent_name = out_air['unit']
    flow_sum = sum(u['high_cfm'] for u in units)
    fan_schedule = add_schedule('Fan with staff', staff) if a.fan_auto else 'Always on'
    rec('indoor fans', B['vrf']['fan_mode'])
    for u in units:
        zid = u['zone']
        cool = series(u['unit_ref'], u['trend']['cooling_setpoint'], u['unit'] + ': cooling set point') + setback
        heat = series(u['unit_ref'], u['trend']['heating_setpoint'], u['unit'] + ': heating set point') - setback
        cool = np.maximum(cool, heat + 1.0)
        m.add('HVACTemplate:Thermostat', zid + ' thermostat', heating_setpoint_schedule_name=add_schedule(zid + ' heat', f_to_c(heat), 'Temperature'), cooling_setpoint_schedule_name=add_schedule(zid + ' cool', f_to_c(cool), 'Temperature'))
        efficiency = 0.5              # only pressure / efficiency has an effect on the fan energy
        # the fan object has power in proportion to airflow; the power is correct at low speed, the speed of most hours in the trends
        low_kw = u['fan_kw_high'] * (u['low_cfm'] / u['high_cfm']) ** val(B['vrf']['low_speed_fan_exponent'])
        pressure = low_kw * 1000.0 * efficiency / (u['low_cfm'] * CFM)
        high, low = round(u['high_cfm'] * CFM, 5), round(u['low_cfm'] * CFM, 5)
        m.add('HVACTemplate:Zone:VRF', zid + ' unit', zone_name=zid, template_vrf_system_name=system, template_thermostat_name=zid + ' thermostat',
              cooling_supply_air_flow_rate=high, heating_supply_air_flow_rate=high, no_cooling_supply_air_flow_rate=low, no_heating_supply_air_flow_rate=low,
              cooling_outdoor_air_flow_rate=0.0, heating_outdoor_air_flow_rate=0.0, no_load_outdoor_air_flow_rate=0.0,
              outdoor_air_method='Flow/Zone', outdoor_air_flow_rate_per_zone=round(vent_cfm * u['high_cfm'] / flow_sum * CFM, 5), dedicated_outdoor_air_system_name=vent_name,
              supply_fan_operating_mode_schedule_name=fan_schedule, supply_fan_total_efficiency=efficiency, supply_fan_motor_efficiency=0.8, supply_fan_delta_pressure=round(pressure, 1),
              cooling_coil_gross_rated_total_capacity=round(u['cooling_btuh'] * BTUH, 1), cooling_coil_gross_rated_sensible_heat_ratio='Autosize', heat_pump_heating_coil_gross_rated_capacity=round(u['heating_btuh'] * BTUH, 1))
        rows.append(['%s: airflow, fan power, size' % u['unit'], '%d / %d cfm, %.2f / %.2f kW, %d / %d Btu/h' % (u['high_cfm'], u['low_cfm'], u['fan_kw_high'], low_kw, u['cooling_btuh'], u['heating_btuh']), '', 'submittal', u['model']])

    # ---------------- outdoor air unit
    on = (series(out_air['unit_ref'], out_air['trend']['on'], vent_name + ': run hours') >= 0.5).astype(float)
    if a.outdoor_air_with_staff:
        on = on * staff
    supply = series(out_air['unit_ref'], out_air['trend']['supply_temp'], vent_name + ': supply air temperature')
    supply = np.clip(np.where(on > 0, supply, np.median(supply[on > 0])), 45.0, 80.0)
    target = f_to_c(supply)
    fan_w = rec(vent_name + ': supply fan', out_air['supply_fan_kw'], 'kW') * 1000.0
    m.add('HVACTemplate:System:DedicatedOutdoorAir', vent_name, system_availability_schedule_name=add_schedule(vent_name + ' on', on), supply_fan_flow_rate=round(vent_cfm * CFM, 5),
          supply_fan_total_efficiency=0.6, supply_fan_motor_efficiency=0.88, supply_fan_motor_in_air_stream_fraction=0.5, supply_fan_delta_pressure=round(fan_w * 0.6 / (vent_cfm * CFM), 1), supply_fan_placement='BlowThrough',
          cooling_coil_type='TwoSpeedDX', cooling_coil_setpoint_control_type='Scheduled', cooling_coil_setpoint_schedule_name=add_schedule(vent_name + ' supply cool', target, 'Temperature'), cooling_coil_design_setpoint=13.0,
          dx_cooling_coil_gross_rated_total_capacity=rec(vent_name + ': cooling', out_air['cooling_btuh'], 'Btu/h') * BTUH, dx_cooling_coil_gross_rated_sensible_heat_ratio='Autosize', dx_cooling_coil_gross_rated_cop=rec(vent_name + ': cooling COP', out_air['cooling_cop']),
          heating_coil_type='Electric', heating_coil_setpoint_control_type='Scheduled', heating_coil_setpoint_schedule_name=add_schedule(vent_name + ' supply heat', target - 0.3, 'Temperature'), heating_coil_design_setpoint=18.0,
          heat_recovery_type='Enthalpy', heat_recovery_heat_exchanger_type='Rotary', heat_recovery_sensible_effectiveness=rec(vent_name + ': wheel, sensible', out_air['wheel_sensible']), heat_recovery_latent_effectiveness=rec(vent_name + ': wheel, latent', out_air['wheel_latent']),
          heat_recovery_frost_control_type='MinimumExhaustTemperature')

    # the exhaust fan is after the building, so its heat does not come into the building
    m.add('Exterior:FuelEquipment', vent_name + ' exhaust fan', fuel_use_type='Electricity', schedule_name=vent_name + ' on', design_level=rec(vent_name + ': exhaust fan', out_air['exhaust_fan_kw'], 'kW') * 1000.0, end_use_subcategory='Exhaust fan')

    # ---------------- values that the templates cannot hold
    curve_ab = part_load_curve(v_cop, rec('outdoor unit: cooling IEER', v['cooling_ieer']), rec('outdoor unit: standby share', v['standby_share']))
    curve_h = heating_outdoor_curve(val(v['heating_cop']), rec('outdoor unit: heating COP at 17 F', v['heating_cop_17f']))
    rows.append(['outdoor unit: cooling power by load ratio x', '%.3f + %.3f x + %.3f x2' % curve_ab, '', 'calculated', 'fits the printed EER and IEER'])
    labels = ('Coefficient1 Constant', 'Coefficient2 x', 'Coefficient3 x**2', 'Coefficient4 y', 'Coefficient5 y**2', 'Coefficient6 x*y')
    edits = [['Curve:Cubic', system + ' CoolingEIRLowPLR', label, '%.7g' % x] for label, x in zip(labels[:3] + ('Coefficient4 x**3',), curve_ab + (0.0,))]
    edits += [['Curve:Biquadratic', system + ' VRFHeatEIRFT', label, '%.7g' % x] for label, x in zip(labels, curve_h)]
    if val(out_air['wheel_always_on']):
        # in the building the wheel runs with the fans, also when it heats air that the coil must cool again
        edits.append(['HeatExchanger:AirToAir:SensibleAndLatent', vent_name + ' Heat Recovery', 'Supply Air Outlet Temperature Control', 'No'])
    rec(vent_name + ': wheel runs with the fans', out_air['wheel_always_on'])
    edits.append(['HeatExchanger:AirToAir:SensibleAndLatent', vent_name + ' Heat Recovery', 'Threshold Temperature', '%.2f' % float(f_to_c(rec(vent_name + ': wheel, lowest exhaust temperature', out_air['wheel_min_exhaust_f'], 'F')))])

    # ---------------- split units and electric heaters
    for s in B['split_units']:
        zid = s['zone']
        m.add('Schedule:Constant', zid + ' cool', schedule_type_limits_name='Temperature', hourly_value=round(float(f_to_c(s['cooling_setpoint_f'])), 2))
        m.add('Schedule:Constant', zid + ' heat', schedule_type_limits_name='Temperature', hourly_value=10.0)
        m.add('Schedule:Constant', zid + ' fan', schedule_type_limits_name='Fraction', hourly_value=0.0)
        m.add('HVACTemplate:Thermostat', zid + ' thermostat', heating_setpoint_schedule_name=zid + ' heat', cooling_setpoint_schedule_name=zid + ' cool')
        flow = round(s['cfm'] * CFM, 5)
        m.add('HVACTemplate:Zone:PTHP', zid + ' unit', zone_name=zid, template_thermostat_name=zid + ' thermostat', cooling_supply_air_flow_rate=flow, heating_supply_air_flow_rate=flow, outdoor_air_method='Flow/Zone', outdoor_air_flow_rate_per_zone=0.0,
              supply_fan_operating_mode_schedule_name=zid + ' fan', cooling_coil_gross_rated_total_capacity=round(s['cooling_btuh'] * BTUH, 1), cooling_coil_gross_rated_sensible_heat_ratio='Autosize', cooling_coil_gross_rated_cop=s['cop'],
              heat_pump_heating_coil_gross_rated_capacity=round(s['cooling_btuh'] * BTUH, 1), supplemental_heating_coil_capacity=0.0)
        rows.append([s['unit'], '%d Btu/h, COP %.2f, set point %.0f F' % (s['cooling_btuh'], s['cop'], s['cooling_setpoint_f']), '', 'drawing', s['source']])
    for s in B['electric_heaters']:
        zid = s['zone']
        m.add('Schedule:Constant', zid + ' heat', schedule_type_limits_name='Temperature', hourly_value=round(float(f_to_c(s['setpoint_f'])), 2))
        m.add('Schedule:Constant', zid + ' cool', schedule_type_limits_name='Temperature', hourly_value=60.0)
        m.add('HVACTemplate:Thermostat', zid + ' thermostat', heating_setpoint_schedule_name=zid + ' heat', cooling_setpoint_schedule_name=zid + ' cool')
        m.add('HVACTemplate:Zone:BaseboardHeat', zid + ' heater', zone_name=zid, template_thermostat_name=zid + ' thermostat', baseboard_heating_type='Electric', baseboard_heating_capacity=s['kw'] * 1000.0, outdoor_air_method='Flow/Zone', outdoor_air_flow_rate_per_zone=0.0)
        rows.append([s['unit'], '%.1f kW, set point %.0f F' % (s['kw'], s['setpoint_f']), '', 'drawing', s['source']])

    # ---------------- outputs
    m.add('Output:SQLite', 'Output:SQLite 1', option_type='SimpleAndTabular')
    m.add('Output:Table:SummaryReports', 'Reports', reports=[{'report_name': 'AnnualBuildingUtilityPerformanceSummary'}])
    n = 0
    for meter in ('Electricity:Facility', 'InteriorLights:Electricity', 'ExteriorLights:Electricity', 'ExteriorEquipment:Electricity', 'InteriorEquipment:Electricity', 'Fans:Electricity', 'Heating:Electricity', 'Cooling:Electricity', 'HeatRecovery:Electricity', 'Pumps:Electricity'):
        for f in ('Hourly', 'Monthly'):
            n += 1
            m.add('Output:Meter', 'meter %d' % n, key_name=meter, reporting_frequency=f)
    for name in ('Zone Mean Air Temperature', 'Zone Air System Sensible Heating Energy', 'Zone Air System Sensible Cooling Energy', 'Heating Coil Electricity Energy', 'VRF Heat Pump Cooling Electricity Energy', 'VRF Heat Pump Heating Electricity Energy',
                 'VRF Heat Pump Defrost Electricity Energy', 'VRF Heat Pump Crankcase Heater Electricity Energy', 'VRF Heat Pump Total Heating Energy', 'VRF Heat Pump Total Cooling Energy', 'Cooling Coil Electricity Energy', 'Fan Electricity Energy'):
        n += 1
        m.add('Output:Variable', 'variable %d' % n, key_value='*', variable_name=name, reporting_frequency='Hourly')
    if m.errors:
        print('\n'.join(m.errors[:40]))
        raise SystemExit('STOP: %d errors against the EnergyPlus schema' % len(m.errors))
    json.dump(m.d, open(os.path.join(out, 'in.epJSON'), 'w', encoding='utf-8'), indent=1)
    with open(os.path.join(out, 'schedules.csv'), 'w', encoding='utf-8', newline='') as f:
        w = csv.writer(f)
        w.writerow([name for name, _ in sched])
        w.writerows([['%.5g' % x for x in row] for row in np.column_stack([v for _, v in sched])])
    with open(os.path.join(out, 'model-inputs.csv'), 'w', encoding='utf-8', newline='') as f:
        w = csv.writer(f)
        w.writerow(['item', 'value', 'unit', 'class', 'source'])
        w.writerows(rows)
    json.dump(edits, open(os.path.join(out, 'expanded-edits.json'), 'w', encoding='utf-8'))
    json.dump({'run': a.run, 'label': a.label, 'options': {k: getattr(a, k) for k in ('unoccupied_setback_f', 'fan_auto', 'outdoor_air_with_staff')}, 'zones': [{'id': k, 'name': z['name'], 'unit': z['unit'], 'floor_area_ft2': round(z['area_ft2'])} for k, z in zones.items()]},
              open(os.path.join(out, 'run.json'), 'w', encoding='utf-8'), indent=1)
    print('%d zones, %d schedules, %d input rows, glass %d ft2 -> %s' % (len(zones), len(sched), len(rows), glass_total, out))


if __name__ == '__main__':
    main()
