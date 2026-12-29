#!/usr/bin/env python
"""
EnergyPlus input of one building from its one description file (building.json). All facts of the building are in that file.
Heating and cooling systems: system_vrf.py (variable refrigerant flow, outdoor air unit, split units, electric heaters) and
system_rooftop.py (packaged rooftop units, VAV boxes with electric reheat).

Usage : python build_from_description.py <data folder> <energyplus folder> <run name> [--tuning tuning.json] [--label "text"]
        what-if options: --unoccupied-setback-f N, --fan-auto, --outdoor-air-with-staff, --schedule-window 5-17, --cooling-setpoint-at-least N
Reads : <data>/building.json, <data>/trends (measured set points and run hours), optional tuning file (path of a value -> value)
Writes: <data>/model/runs/<run name>/in.epJSON, schedules.csv, model-inputs.csv, run.json, expanded-edits.json (run_model.py runs it)
"""
import sys, os, json, csv, math, argparse, types
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import twin_data
import system_vrf
import system_rooftop
from build_model import Model, typical_week_fill, f_to_c, FT, FT2, CFM
from description_tools import val, BTUH, R_IP, polygon_area, counterclockwise, outside_walls, shared_length, business_hours, is_dark, zone_edges, azimuth, day_profiles


WHAT_IF = system_vrf.WHAT_IF + [k for k in system_rooftop.WHAT_IF if k not in system_vrf.WHAT_IF]


def clock_window(text):
    first, last = (int(x) for x in text.split('-'))
    if not 0 <= first < last <= 24:
        raise argparse.ArgumentTypeError('two clock hours are necessary, for example 5-17')
    return first, last


def weather_f(data, column):
    """One temperature column of the weather table for each hour of the model year."""
    with open(os.path.join(data, 'weather', 'weather-hourly.csv'), encoding='utf-8', newline='') as f:
        return np.array([float(r[column]) for r in csv.DictReader(f)]) * 1.8 + 32.0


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
    ap.add_argument('--schedule-window', type=clock_window, default=None, help='what-if: the units are scheduled on only between these two clock hours, for example 5-17')
    ap.add_argument('--cooling-setpoint-at-least', type=float, default=None, help='what-if: no cooling set point in F is lower than this in the occupied hours')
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
    green = 'green_roof_insulation_r_ip' in c
    if green:
        m.add('Material', 'Soil', roughness='Rough', thickness=rec('green roof soil', c['green_roof_soil_in'], 'in') * 0.0254, conductivity=0.6, density=1200.0, specific_heat=1200.0, solar_absorptance=0.75)
        m.add('Material', 'Roof concrete', roughness='MediumRough', thickness=rec('roof concrete', c['roof_concrete_in'], 'in') * 0.0254, conductivity=1.7, density=2300.0, specific_heat=880.0)
    m.add('Material', 'Slab', roughness='MediumRough', thickness=0.1524, conductivity=1.7, density=2300.0, specific_heat=880.0)
    m.add('Material', 'Metal roof', roughness='Smooth', thickness=0.001, conductivity=45.0, density=7680.0, specific_heat=418.0)
    m.add('Material', 'Concrete block 0.1 m', roughness='MediumRough', thickness=0.1, conductivity=0.6, density=1200.0, specific_heat=840.0)
    m.add('Material', 'Wood 0.05 m', roughness='MediumSmooth', thickness=0.05, conductivity=0.12, density=600.0, specific_heat=1300.0)
    m.add('Material:NoMass', 'Wall insulation', roughness='MediumRough', thermal_resistance=r('wall_r_ip'))
    if green:
        m.add('Material:NoMass', 'Green roof insulation', roughness='MediumRough', thermal_resistance=r('green_roof_insulation_r_ip'))
        m.add('Material:NoMass', 'Monitor roof insulation', roughness='MediumRough', thermal_resistance=r('monitor_roof_r_ip'))
        roofs = (('Green roof', ('Soil', 'Green roof insulation', 'Roof concrete')), ('Monitor roof', ('Metal roof', 'Monitor roof insulation', 'Gypsum board')))
    else:
        m.add('Material', 'Roof membrane', roughness='Smooth', thickness=0.0015, conductivity=0.16, density=1120.0, specific_heat=1460.0, solar_absorptance=rec('roof membrane, share of the sun that it absorbs', c['roof_solar_absorptance']))
        m.add('Material:NoMass', 'Roof insulation', roughness='MediumRough', thermal_resistance=r('roof_insulation_r_ip'))
        roofs = (('Membrane roof', ('Roof membrane', 'Roof insulation', 'Metal roof')),)
    if 'wall_brick_in' in c:
        m.add('Material', 'Brick', roughness='MediumRough', thickness=rec('face brick', c['wall_brick_in'], 'in') * 0.0254, conductivity=0.9, density=1920.0, specific_heat=790.0)
    m.add('Material:NoMass', 'Carpet', roughness='MediumRough', thermal_resistance=0.2165)
    m.add('WindowMaterial:SimpleGlazingSystem', 'Glass', u_factor=rec('glass U-factor', c['glass_u_ip'], 'Btu/h ft2 F') * 5.678263, solar_heat_gain_coefficient=rec('glass solar heat gain coefficient', c['glass_shgc']))
    for name, layers in (('Outside wall', ('Brick' if 'wall_brick_in' in c else 'Panel', 'Wall insulation', 'Gypsum board')),) + roofs + (
                         ('Floor', ('Slab', 'Carpet')), ('Window', ('Glass',)), ('Inside mass', ({'wood': 'Wood 0.05 m', 'concrete block': 'Concrete block 0.1 m'}[B['inside_mass']['material']],))):
        m.add('Construction', name, outside_layer=layers[0], **{'layer_%d' % (i + 2): x for i, x in enumerate(layers[1:])})

    mass_area = rec('inside walls and furniture: area for one square foot of floor', B['inside_mass']['area_share'])
    # ---------------- zones
    height = rec('zone height', B['zone_height_ft'], 'ft')
    line = counterclockwise(B['outside_line']) if 'outside_line' in B else None
    plan_area = polygon_area(line) if line else sum(polygon_area(counterclockwise(z['polygon'])) for z in B['zones'])
    area_scale = rec('floor area', B['floor_area_ft2'], 'ft2') / plan_area
    rows.append(['floor area of the zone polygons', round(plan_area), 'ft2', 'calculated', 'each zone gets %.3f x its polygon, so that the total is the floor area of the building' % area_scale])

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

    def walls_and_windows(zid, parts, wanted, placed):
        """Outside walls of a zone from its edges; a wall above a lower neighbor starts at the roof of the neighbor. Windows go to the wall with the nearest direction."""
        walls, glass = [], 0.0
        for p, q, neighbor in parts:
            bottom = zone_height(neighbor) if neighbor else 0.0
            if zone_height(zid) - bottom < 0.5:
                continue
            name = '%s wall %d' % (zid, len(walls) + 1)
            surface(name, 'Wall', 'Outside wall', zid, [(p[0], p[1], zone_height(zid)), (p[0], p[1], bottom), (q[0], q[1], bottom), (q[0], q[1], zone_height(zid))])
            walls.append(dict(name=name, p=p, q=q, length=math.hypot(q[0] - p[0], q[1] - p[1]), azimuth=azimuth(p, q), ground=not neighbor, items=[]))
        for i, w in wanted:
            for _ in range(w['count']):
                fits = [x for x in walls if x['ground'] and x['length'] - sum(k['width_ft'] for k in x['items']) > w['width_ft'] + 0.03 * (len(x['items']) + 2)]
                if not fits:
                    raise SystemExit('STOP: no outside wall of %s has space for a window of %.1f ft' % (zid, w['width_ft']))
                turn = lambda x: abs((x['azimuth'] - w['azimuth_deg'] + 180.0) % 360.0 - 180.0)
                min(fits, key=lambda x: (round(turn(x)), -x['length']))['items'].append(w)
            placed.add(i)
        for x in walls:
            gap = left = (x['length'] - sum(w['width_ft'] for w in x['items'])) / (len(x['items']) + 1)
            for n, w in enumerate(x['items'], 1):
                window('%s window %d' % (x['name'], n), x['name'], x['p'], x['q'], left, w['width_ft'], w['sill_ft'], w['sill_ft'] + w['height_ft'])
                left += w['width_ft'] + gap
                glass += w['width_ft'] * w['height_ft']
        return glass

    zones = {z['id']: dict(z, polygon=counterclockwise(z['polygon'])) for z in B['zones']}
    monitors = {}
    for x in B.get('roof_monitors', []):
        monitors.setdefault(x['zone'], []).append(x)
    glass_total = 0.0
    placed = set()
    edges = None if line else zone_edges({k: z['polygon'] for k, z in zones.items()})
    zone_height = lambda k: zones[k].get('height_ft', height)
    for zid, z in zones.items():
        z['area_ft2'] = polygon_area(z['polygon']) * area_scale
        top = zone_height(zid)
        volume = z['area_ft2'] * top + sum(x['width_ft'] * x['length_ft'] * x['wall_height_ft'] for x in monitors.get(zid, []))
        m.add('Zone', zid, volume=round(volume * FT ** 3, 2), floor_area=round(z['area_ft2'] * FT2, 2))
        surface(zid + ' floor', 'Floor', 'Floor', zid, [(x, y, 0.0) for x, y in z['polygon'][::-1]])
        # the roof of a zone with a monitor is smaller by the area of the monitor (same shape, smaller sides)
        opening = sum(x['width_ft'] * x['length_ft'] for x in monitors.get(zid, []))
        if opening > 0.9 * polygon_area(z['polygon']):
            opening = 0.9 * polygon_area(z['polygon'])
            rows.append(['zone %s: roof opening of the monitor' % z['name'], round(opening), 'ft2', 'model rule', 'the monitor is larger than 90 % of the zone polygon, so it also covers other rooms'])
        k = math.sqrt(1.0 - opening / polygon_area(z['polygon']))
        cx, cy = (sum(p[i] for p in z['polygon']) / len(z['polygon']) for i in (0, 1))
        surface(zid + ' roof', 'Roof', roofs[0][0], zid, [(cx + (x - cx) * k, cy + (y - cy) * k, top) for x, y in z['polygon']])
        if edges:
            glass_total += walls_and_windows(zid, edges[zid], [(i, w) for i, w in enumerate(B['windows']) if w['zone'] == zid], placed)
        for wi, (p, q) in enumerate(outside_walls(z['polygon'], line) if line else []):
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
        m.add('InternalMass', zid + ' inside mass', construction_name='Inside mass', zone_or_zonelist_name=zid, surface_area=round(z['area_ft2'] * FT2 * mass_area, 1))
    missing = [w['zone'] for i, w in enumerate(B['windows']) if i not in placed]
    if missing:
        raise SystemExit('STOP: no outside wall found for the windows of: %s' % ', '.join(missing))
    rows.append(['glass area', round(glass_total), 'ft2', 'drawing', 'windows of the outside walls and of the roof monitors'])
    mix = rec('air exchange between open zones', B['open_mixing_cfm_per_ft'], 'cfm/ft') if B['open_between'] else 0.0
    for p, q in B['open_between']:
        L = shared_length(zones[p]['polygon'], zones[q]['polygon'])
        if L < 1.0:
            raise SystemExit('STOP: the zones %s and %s are open to each other but share no side' % (p, q))
        for x, y in ((p, q), (q, p)):
            m.add('ZoneMixing', 'air from %s to %s' % (y, x), zone_or_space_name=x, source_zone_or_space_name=y, schedule_name='Always on', design_flow_rate_calculation_method='Flow/Zone', design_flow_rate=round(L * mix * CFM, 5))

    # ---------------- people, lights, equipment
    loads = B['loads']
    add_schedule('Dark', np.array([is_dark(t, B['latitude'], B['longitude'], B['utc_offset']) for t in hours], dtype=float))
    leak = rec('outside air leak', B['infiltration_ach'], 'air changes per hour')
    profiles = {}
    if 'zone_types' in loads:
        # each kind of room has its own loads for one square foot; the shares by hour are from the day types of the calendar
        profiles = day_profiles(loads['calendar'], loads['profiles'], hours)
        staff = (profiles['lights'] > 0.3).astype(float)
        for load, shares in profiles.items():
            add_schedule('Share ' + load, shares)
        kinds = loads['zone_types']
        light_use = rec('inside lights, share of the connected load', loads['light_use'])
        plug_use = rec('equipment, share of the assumed load', loads['equipment_use'])
        for kind, x in kinds.items():
            rows.append(['room kind ' + kind, '%.2f lights, %.2f equipment, %s ft2 for one person' % (x['lights_w_ft2'], x['equipment_w_ft2'], x['ft2_per_person'] or 'no'), 'W/ft2', x['class'], x['source']])
        for zid, z in zones.items():
            x = kinds[z['kind']]
            m.add('Lights', zid + ' lights', zone_or_zonelist_or_space_or_spacelist_name=zid, schedule_name='Share lights', design_level_calculation_method='LightingLevel', lighting_level=round(x['lights_w_ft2'] * z['area_ft2'] * light_use, 1), fraction_radiant=0.4, fraction_visible=0.2)
            m.add('ElectricEquipment', zid + ' equipment', zone_or_zonelist_or_space_or_spacelist_name=zid, schedule_name='Share equipment', design_level_calculation_method='EquipmentLevel', design_level=round(x['equipment_w_ft2'] * z['area_ft2'] * plug_use, 1), fraction_radiant=0.3)
            if x['ft2_per_person']:
                m.add('People', zid + ' people', zone_or_zonelist_or_space_or_spacelist_name=zid, number_of_people_schedule_name='Share people', number_of_people_calculation_method='People', number_of_people=round(z['area_ft2'] / x['ft2_per_person'], 2), fraction_radiant=0.3, activity_level_schedule_name='People heat')
            m.add('ZoneInfiltration:DesignFlowRate', zid + ' outside air leak', zone_or_zonelist_or_space_or_spacelist_name=zid, schedule_name='Always on', design_flow_rate_calculation_method='AirChanges/Hour', air_changes_per_hour=leak,
                  constant_term_coefficient=0.606, temperature_term_coefficient=0.03636, velocity_term_coefficient=0.1177, velocity_squared_term_coefficient=0.0)
        lights = {'outside_lights': rec('lights: outside lights', loads['outside_lights_w'], 'W')}
    else:
        is_open, staff, lit = business_hours(loads, hours)
        add_schedule('Open', is_open)
        add_schedule('Lights on', lit)
        rows.append(['hours with inside lights', '%d to %d o\'clock' % tuple(val(loads['light_hours'])), '', loads['light_hours']['class'], loads['light_hours']['source']])
        total = sum(z['area_ft2'] for z in zones.values())
        base, extra = rec('equipment at all hours', loads['equipment_base_w'], 'W'), rec('equipment, more in business hours', loads['equipment_open_w'], 'W')
        add_schedule('Equipment', (base + extra * is_open) / (base + extra))
        public = set(z['id'] for z in B['zones'] if z['public'])
        public_area = sum(z['area_ft2'] for k, z in zones.items() if k in public)
        lights = {k: rec('lights: ' + k.replace('_', ' '), v, 'W') for k, v in loads['lights_w'].items()}
        light_use = rec('inside lights, share of the connected load', loads['light_use'])
        people = rec('people in business hours', loads['people_open'], 'people')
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
        m.add('ElectricEquipment', x['name'], zone_or_zonelist_or_space_or_spacelist_name=x['zone'], schedule_name='Share ' + x['profile'] if 'profile' in x else 'Always on', design_level_calculation_method='EquipmentLevel', design_level=rec(x['name'], x['w'], 'W'), fraction_radiant=0.1, fraction_lost=x['share_lost_to_drain'])

    # ---------------- heating and cooling systems
    sizing = dict(humidity_condition_type='WetBulb', barometric_pressure=98000.0, solar_model_indicator='ASHRAEClearSky')
    m.add('SizingPeriod:DesignDay', 'Cold day', month=1, day_of_month=21, day_type='WinterDesignDay', maximum_dry_bulb_temperature=-17.0, daily_dry_bulb_temperature_range=0.0, wetbulb_or_dewpoint_at_maximum_dry_bulb=-17.0, wind_speed=5.0, wind_direction=0.0, sky_clearness=0.0, **sizing)
    m.add('SizingPeriod:DesignDay', 'Hot day', month=7, day_of_month=21, day_type='SummerDesignDay', maximum_dry_bulb_temperature=36.0, daily_dry_bulb_temperature_range=11.0, wetbulb_or_dewpoint_at_maximum_dry_bulb=24.5, wind_speed=4.0, wind_direction=180.0, sky_clearness=1.0, **sizing)
    ctx = types.SimpleNamespace(m=m, B=B, zones=zones, rows=rows, rec=rec, series=series, add_schedule=add_schedule, options=a, staff=staff, profiles=profiles, H=H, model_series=lambda v: twin_data.model_series(H, v), hours=hours, outdoor_f=weather_f(data, 'dry_bulb_c'), dew_point_f=weather_f(data, 'dew_point_c'))
    systems = [s for key, s in (('vrf', system_vrf), ('rooftop_units', system_rooftop)) if key in B]
    used = {k: getattr(a, k) for k in WHAT_IF if getattr(a, k) != ap.get_default(k)}
    unknown = [k for k in used if not any(k in s.WHAT_IF for s in systems)]
    if unknown:
        raise SystemExit('STOP: the systems of this building do not have the what-if option ' + ', '.join(unknown))
    edits = [e for s in systems for e in s.add(ctx)]

    # ---------------- outputs
    m.add('Output:SQLite', 'Output:SQLite 1', option_type='SimpleAndTabular')
    m.add('Output:Table:SummaryReports', 'Reports', reports=[{'report_name': 'AnnualBuildingUtilityPerformanceSummary'}])
    n = 0
    for meter in ('Electricity:Facility', 'InteriorLights:Electricity', 'ExteriorLights:Electricity', 'ExteriorEquipment:Electricity', 'InteriorEquipment:Electricity', 'Fans:Electricity', 'Heating:Electricity', 'Heating:NaturalGas', 'Cooling:Electricity', 'HeatRecovery:Electricity', 'Pumps:Electricity'):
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
    json.dump({'run': a.run, 'label': a.label, 'options': used, 'zones': [{'id': k, 'name': z['name'], 'unit': z['unit'], 'floor_area_ft2': round(z['area_ft2'])} for k, z in zones.items()]},
              open(os.path.join(out, 'run.json'), 'w', encoding='utf-8'), indent=1)
    print('%d zones, %d schedules, %d input rows, glass %d ft2 -> %s' % (len(zones), len(sched), len(rows), glass_total, out))


if __name__ == '__main__':
    main()
