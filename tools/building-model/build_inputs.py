#!/usr/bin/env python
"""
Model zones and systems of one building, each value with its source.

Usage : python build_inputs.py <pack folder> <building-config.json> <data folder>
Reads : <data>/geometry (extract_floorplans.py), <data>/trends (read_trend_samples.py), the pack (units, settings).
Writes: <data>/model/zones.json     one record per model zone (polygons in feet, exterior walls, box settings, trend ids)
        <data>/model/systems.json   air handlers and plant units with their trend ids
        <data>/model/inputs.csv     one line per input value: item, value, unit, source class, where it was read
        <data>/model/missing.csv    what the data does not hold (never skipped without a line here)
Source classes: "floor plan graphic", "WebCTRL setting (unit)", "WebCTRL setting (program default)", "WebCTRL network link",
                "measured in a trend", "site record", "derived", "engineering assumption".
"""
import sys, os, csv, json, math
import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import twin_data

EXTERIOR_OFFSET_FT = 6.0     # a zone edge is an outside wall when the point this far outside it is not building on the key plan

ZONE_ROLES = {
    'zone_temp': ['rssensor/zone_temp/trend_log', 'setpoint/zone_temp_trend_log', 'zone_temp/trend_log', 'zntmptrend'],
    'airflow': ['airflow/flow_input/trend_log'],
    'airflow_setpoint': ['afsptrend'],
    'cooling_setpoint': ['clsptrend', 'setpoint/effective_cool_setpoint/trend_log'],
    'heating_setpoint': ['htsptrend', 'setpoint/effective_heat_setpoint/trend_log'],
    'supply_temp': ['zonesupplytemp/trend_log'],
    'heating_valve_percent': ['hv1ptrend'],
    'heating_valve_signal': ['hv1/trend_log', 'heatingvalve/trend_log', 'hv1p/trend_log'],
    'heating_loop': ['htgpercenttrend'],
    'cooling_loop': ['clgpercenttrend'],
    'damper': ['dmprtrend'],
    'occupied': ['schtrend', 'setpoint/occ_status_trend_log'],
    'box_fan': ['fan/trend_log'],
}
AHU_ROLES = {
    'supply_temp': ['sat/trend_log', 'cat/trend_log'],
    'mixed_temp': ['mat/trend_log'],
    'return_temp': ['rat/trend_log'],
    'fan_enable': ['sf1enb/trend_log', 'sf1vfd/trend_log', 'sf/trend_log', 'airrunfortrend'],
    'fan_speed': ['m683', 'sf1ref/trend_log', 'sf1vfdspeedref/trend_log'],
    'outdoor_air_flow': ['cfm_oatrend', 'econoacfm/trend_log'],
    'cooling_valve': ['cv1ptrend'],
    'heating_valve': ['hv1ptrend'],
    'outdoor_damper': ['oadptrend'],
    'supply_static': ['m682', 'ssdpx1/trend_log'],
}
SETTINGS = {'max_cool': 'cooling maximum airflow', 'max_heat': 'heating maximum airflow', 'occ_min': 'occupied minimum airflow', 'unocc_min': 'unoccupied minimum airflow',
            'occupied_cooling': 'occupied cooling set point', 'occupied_heating': 'occupied heating set point',
            'unoccupied_cooling': 'unoccupied cooling set point', 'unoccupied_heating': 'unoccupied heating set point'}


def kind_of(program):
    if program.startswith('ast010') or program.startswith('atu110'):
        return 'vav'
    if program.startswith('ast018') or program.startswith('atu18'):
        return 'fan powered box'
    if program.startswith('szu') or program.startswith('cru'):
        return 'room cooling unit'
    return 'other'


def poly_area_signed(p):
    return sum(p[i][0] * p[(i + 1) % len(p)][1] - p[(i + 1) % len(p)][0] * p[i][1] for i in range(len(p))) / 2.0


def clean_poly(p):
    out = []
    for q in p:
        if not out or (abs(q[0] - out[-1][0]) > 0.05 or abs(q[1] - out[-1][1]) > 0.05):
            out.append([float(q[0]), float(q[1])])
    if len(out) > 1 and abs(out[0][0] - out[-1][0]) < 0.05 and abs(out[0][1] - out[-1][1]) < 0.05:
        out.pop()
    res = []
    n = len(out)
    for i in range(n):
        a, b, c = out[i - 1], out[i], out[(i + 1) % n]
        cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
        if abs(cross) > 0.02:
            res.append(b)   # a point on a straight line is dropped
    if len(res) >= 3 and poly_area_signed(res) < 0:
        res.reverse()       # counter-clockwise seen from above
    return res


def seg_cross(a, b, c, d):
    def o(p, q, r):
        v = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
        return (v > 1e-9) - (v < -1e-9)
    return o(a, b, c) * o(a, b, d) < 0 and o(c, d, a) * o(c, d, b) < 0


def self_cross(p):
    n = len(p)
    for i in range(n):
        for j in range(i + 2, n):
            if i == 0 and j == n - 1:
                continue
            if seg_cross(p[i], p[(i + 1) % n], p[j], p[(j + 1) % n]):
                return True
    return False


def main():
    pack, cfgpath, data = sys.argv[1:4]
    cfg = json.load(open(cfgpath, encoding='utf-8'))
    geo = os.path.join(data, 'geometry')
    out = os.path.join(data, 'model')
    os.makedirs(out, exist_ok=True)
    polys = json.load(open(os.path.join(geo, 'zones.json'), encoding='utf-8'))
    vinfo = json.load(open(os.path.join(geo, 'views.json'), encoding='utf-8'))
    fp = np.load(os.path.join(geo, 'footprint.npy')).astype(bool)
    f = vinfo['feet_per_key_plan_pixel']
    KH, KW = fp.shape
    H = twin_data.Hourly(os.path.join(data, 'trends'))
    units = {}
    with open(os.path.join(pack, 'units.jsonl'), encoding='utf-8') as fh:
        backup = json.loads(next(fh))['_header']
        for line in fh:
            u = json.loads(line)
            if u.get('building') == cfg['pack_building']:
                units[u['ref']] = u
    saved = {}
    with open(os.path.join(pack, 'settings-small.jsonl'), encoding='utf-8') as fh:
        next(fh)
        for line in fh:
            d = json.loads(line)
            if d['ref'] in units:
                saved[d['ref']] = d['saved']
    progs = set(u['program'] for u in units.values())
    defaults = {}
    with open(os.path.join(pack, 'program-defaults.jsonl'), encoding='utf-8') as fh:
        next(fh)
        for line in fh:
            d = json.loads(line)
            if d['program'] in progs:
                defaults[d['program']] = d['default']
    stamp = 'backup %s' % backup['backupLocal']
    inputs = []
    missing = []

    def rec(item, value, unit, cls, where):
        inputs.append([item, value, unit, cls, where])

    def setting(ref, key):
        """(value, source class, where) of one airflow or set point setting: the unit's own value, else the program value."""
        u = units[ref]
        for own, d, cls in ((True, saved.get(ref, {}), 'WebCTRL setting (unit)'), (False, defaults.get(u['program'], {}), 'WebCTRL setting (program default)')):
            for k, v in d.items():
                parts = k.split('/')
                if parts[-1] == key and (('flow_tab' in parts) or ('setpoints' in parts)) and 'effective' not in parts:
                    try:
                        return float(v), cls, 'pack %s, %s, key %s (%s)' % ('settings-small.jsonl' if own else 'program-defaults.jsonl', ref if own else u['program'], k, stamp)
                    except ValueError:
                        pass
        return None, None, None

    def trend_ids(ref, roles):
        t = {}
        for role, paths in roles.items():
            for pth in paths:
                p = H.info(ref, pth)
                if p and int(p['samples_read']) > 0:
                    t[role] = {'tid': int(p['tid']), 'point_path': pth, 'samples_read': int(p['samples_read'])}
                    break
        return t

    # ---- 1. one unit = one zone; a unit drawn on two area pages keeps the polygons of the page of its own area
    view_area = {}
    for v in vinfo['views']:
        cnt = {}
        for p in polys:
            if p['view'] == v and p['in_pack']:
                cnt[p['area']] = cnt.get(p['area'], 0) + 1
        view_area[v] = max(cnt, key=cnt.get) if cnt else ''
    by_unit = {}
    for p in polys:
        if not p['in_pack']:
            missing.append(['floor plan polygon', p['unit_ref'], 'polygon "%s" of view %s names a unit that is not in the pack of this building' % (p['label'], p['view'])])
            continue
        by_unit.setdefault(p['unit_ref'], []).append(p)
    zones = []
    for ref, ps in by_unit.items():
        vs = set(p['view'] for p in ps)
        if len(vs) > 1:
            own = [p for p in ps if view_area[p['view']] == p['area']]
            keep_view = own[0]['view'] if own else max(vs, key=lambda v: sum(p['area_ft2'] for p in ps if p['view'] == v))
            dropped = [p for p in ps if p['view'] != keep_view]
            ps = [p for p in ps if p['view'] == keep_view]
            rec('zone polygons of %s' % ref, 'kept view %s; left out %d polygon(s) of %s' % (keep_view, len(dropped), ', '.join(sorted(set(p['view'] for p in dropped)))), '', 'derived', 'the unit is drawn on more than one area page; the page of its own area is used')
        u = units[ref]
        pl = []
        for p in ps:
            c = clean_poly(p['points_ft'])
            if len(c) < 3 or abs(poly_area_signed(c)) < 10:
                missing.append(['floor plan polygon', ref, 'polygon "%s" is smaller than 10 ft2 after cleaning: left out' % p['label']])
                continue
            if self_cross(c):
                xs = [q[0] for q in c]
                ys = [q[1] for q in c]
                missing.append(['floor plan polygon', ref, 'polygon "%s" crosses itself: its bounding box is used' % p['label']])
                c = [[min(xs), min(ys)], [max(xs), min(ys)], [max(xs), max(ys)], [min(xs), max(ys)]]
            pl.append({'label': p['label'], 'points': [[round(x, 2), round(y, 2)] for x, y in c], 'area_ft2': round(abs(poly_area_signed(c)), 1)})
        if not pl:
            continue
        area_name = u['path'][2] if len(u['path']) > 2 else ''
        ah = (u.get('airHandlers') or [{}])[0]
        z = {'unit_ref': ref, 'tag': u['tag'], 'room': u['area'], 'area_name': area_name,
             'name': '%s > %s - %s' % (area_name, u['area'], u['tag']) if u['area'] else '%s > %s' % (area_name, u['tag']),
             'program': u['program'], 'kind': kind_of(u['program']), 'view': ps[0]['view'],
             'air_handler_ref': ah.get('ref', ''), 'air_handler_name': ah.get('name', ''),
             'polygons': pl, 'floor_area_ft2': round(sum(p['area_ft2'] for p in pl), 1), 'labels': sorted(set(p['label'] for p in pl if p['label']))}
        zones.append(z)
    zones.sort(key=lambda z: (z['area_name'], z['tag']))

    # ---- 2. zone units of the building that have no polygon
    drawn = set(z['unit_ref'] for z in zones)
    for ref, u in sorted(units.items()):
        k = kind_of(u['program'])
        if k != 'other' and ref not in drawn:
            missing.append(['zone without floor plan polygon', ref, '%s (%s, program %s, air handler %s): no polygon in the five area graphics; not a model zone of its own' % (u['name'], k, u['program'], ((u.get('airHandlers') or [{}])[0]).get('name', 'none'))])

    # ---- 3. raster: overlap of zones, and building parts without a zone
    SS = 4
    cell = f / SS
    over = np.zeros((KH * SS, KW * SS), dtype=np.int16)
    for z in zones:
        im = Image.new('L', (KW * SS, KH * SS), 0)
        d = ImageDraw.Draw(im)
        for p in z['polygons']:
            d.polygon([(x / cell, KH * SS - y / cell) for x, y in p['points']], fill=1)
        over[np.array(im, dtype=bool)] += 1
    zone_union_ft2 = float((over > 0).sum()) * cell * cell
    overlap_ft2 = float((over > 1).sum()) * cell * cell
    big_fp = np.kron(fp.astype(np.uint8), np.ones((SS, SS), dtype=np.uint8)).astype(bool)
    outside_ft2 = float(((over > 0) & ~big_fp).sum()) * cell * cell
    cover = (over > 0).reshape(KH, SS, KW, SS).mean(axis=(1, 3))
    unz = fp & (cover < 0.5)
    # One lumped part for all the building area without a zone. The rooms of the grey middle are separated by wall lines in
    # the key plan picture, so single parts cannot be told from wall lines: the area is taken as gross area - zone polygons.
    perim = {}
    ys, xs = np.nonzero(fp)
    for name, dy, dx in (('north', -1, 0), ('south', 1, 0), ('east', 0, 1), ('west', 0, -1)):
        yy = np.clip(ys + dy, 0, KH - 1)
        xx = np.clip(xs + dx, 0, KW - 1)
        edge = ((ys + dy < 0) | (ys + dy >= KH) | (xs + dx < 0) | (xs + dx >= KW)) | ~fp[yy, xx]
        perim[name] = float(edge.sum()) * f
    uy, ux = np.nonzero(unz)
    unz_total = float(unz.sum()) * f * f
    lumps = [{'area_ft2': None, 'centroid_ft': [round(float(ux.mean() + 0.5) * f, 1), round((KH - float(uy.mean()) - 0.5) * f, 1)], 'perimeter_of_building_ft': {k: round(v, 1) for k, v in perim.items()}}]

    # ---- 4. outside walls of each zone polygon
    def inside(x, y):
        kx = int(math.floor(x / f))
        ky = int(math.floor(KH - y / f))
        return 0 <= kx < KW and 0 <= ky < KH and bool(fp[ky, kx])
    for z in zones:
        walls = []
        for p in z['polygons']:
            pts = p['points']
            for i in range(len(pts)):
                a, b = pts[i], pts[(i + 1) % len(pts)]
                L = math.hypot(b[0] - a[0], b[1] - a[1])
                if L < 1.0:
                    continue
                nx, ny = (b[1] - a[1]) / L, -(b[0] - a[0]) / L      # outward for a counter-clockwise polygon
                steps = max(1, int(L // 2))
                flags = []
                for s in range(steps):
                    t = (s + 0.5) / steps
                    flags.append(not inside(a[0] + (b[0] - a[0]) * t + nx * EXTERIOR_OFFSET_FT, a[1] + (b[1] - a[1]) * t + ny * EXTERIOR_OFFSET_FT))
                s = 0
                while s < steps:
                    if flags[s]:
                        e = s
                        while e + 1 < steps and flags[e + 1]:
                            e += 1
                        t0, t1 = s / steps, (e + 1) / steps
                        seg_len = L * (t1 - t0)
                        if seg_len >= 3.0:
                            az = (math.degrees(math.atan2(nx, ny)) + 360.0) % 360.0
                            walls.append({'x1': round(a[0] + (b[0] - a[0]) * t0, 2), 'y1': round(a[1] + (b[1] - a[1]) * t0, 2),
                                          'x2': round(a[0] + (b[0] - a[0]) * t1, 2), 'y2': round(a[1] + (b[1] - a[1]) * t1, 2),
                                          'length_ft': round(seg_len, 1), 'azimuth_deg': round(az, 1)})
                        s = e + 1
                    else:
                        s += 1
        z['exterior_walls'] = walls
        z['exterior_wall_ft'] = round(sum(w['length_ft'] for w in walls), 1)

    zone_wall = {'north': 0.0, 'east': 0.0, 'south': 0.0, 'west': 0.0}
    for z in zones:
        for w in z['exterior_walls']:
            zone_wall[('north', 'east', 'south', 'west')[int(((w['azimuth_deg'] + 45) % 360) // 90)]] += w['length_ft']
    lumps[0]['area_ft2'] = round(cfg['gross_area_ft2'] - sum(z['floor_area_ft2'] for z in zones), 1)
    lumps[0]['wall_ft'] = {k: round(max(0.0, perim[k] - zone_wall[k]), 1) for k in perim}
    lumps[0]['zone_wall_ft_by_direction'] = {k: round(v, 1) for k, v in zone_wall.items()}
    rec('building part without a zone: floor area', lumps[0]['area_ft2'], 'ft2', 'derived', 'gross floor area - sum of zone polygon areas (rooms without a zone in the graphics, the grey middle, mechanical rooms, walls)')
    for k in perim:
        rec('building part without a zone: outside wall facing %s' % k, lumps[0]['wall_ft'][k], 'ft', 'derived', 'outline of the key plan building facing %s (%.0f ft) - outside walls of the zones facing %s (%.0f ft)' % (k, perim[k], k, zone_wall[k]))

    # ---- 5. settings and trend ids of each zone
    for z in zones:
        ref = z['unit_ref']
        z['settings'] = {}
        for key, words in SETTINGS.items():
            v, cls, where = setting(ref, key)
            if v is None:
                if z['kind'] != 'room cooling unit':
                    missing.append(['box setting', ref, '%s: %s is not in the unit settings and not in the program values' % (z['name'], words)])
                continue
            z['settings'][key] = {'value': v, 'source': cls}
            rec('%s: %s' % (z['name'], words), v, 'cfm' if key in ('max_cool', 'max_heat', 'occ_min', 'unocc_min') else 'F', cls, where)
        z['trend'] = trend_ids(ref, ZONE_ROLES)
        for role in ('zone_temp', 'airflow', 'cooling_setpoint', 'heating_setpoint'):
            if role not in z['trend'] and not (role in ('airflow', 'heating_setpoint') and z['kind'] == 'room cooling unit'):
                missing.append(['trend point', ref, '%s: no trend with samples for %s' % (z['name'], role.replace('_', ' '))])
        rec('%s: floor area' % z['name'], z['floor_area_ft2'], 'ft2', 'floor plan graphic', 'view %s, %d polygon(s) "%s"; scale from the gross area (derived)' % (z['view'], len(z['polygons']), ' / '.join(z['labels'])))
        rec('%s: outside wall length' % z['name'], z['exterior_wall_ft'], 'ft', 'derived', 'zone edges with no building %g ft outside them on the key plan' % EXTERIOR_OFFSET_FT)
        if z['air_handler_ref']:
            rec('%s: air handler' % z['name'], z['air_handler_name'], '', 'WebCTRL network link', 'pack units.jsonl, %s, field airHandlers (%s)' % (ref, stamp))
        elif z['kind'] != 'room cooling unit':
            missing.append(['air handler of a zone', ref, '%s: no network link to an air handler in the pack' % z['name']])

    # boxes without a polygon: their rooms are inside the building part without a zone; their settings go to that part
    boxes = []
    for ref, u in sorted(units.items()):
        if kind_of(u['program']) in ('vav', 'fan powered box') and ref not in drawn:
            b = {'unit_ref': ref, 'name': u['name'], 'program': u['program'], 'air_handler_ref': ((u.get('airHandlers') or [{}])[0]).get('ref', ''), 'settings': {}}
            for key, words in SETTINGS.items():
                v, cls, where = setting(ref, key)
                if v is None:
                    missing.append(['box setting', ref, '%s: %s is not in the unit settings and not in the program values' % (u['name'], words)])
                    continue
                b['settings'][key] = {'value': v, 'source': cls}
                rec('%s (no polygon; in the building part without a zone): %s' % (u['name'], words), v, 'cfm' if key in ('max_cool', 'max_heat', 'occ_min', 'unocc_min') else 'F', cls, where)
            b['trend'] = trend_ids(ref, ZONE_ROLES)
            boxes.append(b)
    lumps[0]['boxes_without_polygon'] = boxes
    # ---- 6. systems
    ahus = []
    for ref, u in sorted(units.items()):
        served_all = [r for r, x in units.items() if any(a.get('ref') == ref for a in (x.get('airHandlers') or []))]
        if not served_all:
            continue
        served = [z['unit_ref'] for z in zones if z['air_handler_ref'] == ref]
        econ = {}
        for key, words in (('econuseintyn/present_value', 'Select Integration With Mechanical Cooling Or Changeover Type Control'), ('econintoatyn/present_value', 'Disable Economizer Operation When Outside Air Dry Bulb Is Above: switch'),
                           ('econintoattrp/trip', 'Disable Economizer Operation When Outside Air Dry Bulb Is Above: deg'), ('econintoaeyn/present_value', 'Disable Economizer Operation When Outside Air Enthalpy Is Above: switch'),
                           ('econintoaetrp/trip', 'Disable Economizer Operation When Outside Air Enthalpy Is Above: btu/lb'), ('econintcmpyn/present_value', 'Disable Economizer Operation On Enthalpy Compare: switch'),
                           ('econfixedcfmsp/present_value', 'Increase Minimum Economizer Ventilation Position To Maintain: Outside Air Cfm')):
            for own, d, cls in ((True, saved.get(ref, {}), 'WebCTRL setting (unit)'), (False, defaults.get(u['program'], {}), 'WebCTRL setting (program default)')):
                if key in d:
                    econ[key] = {'value': d[key], 'source': cls, 'words_on_property_page': words}
                    rec('air handler %s: %s' % (u['name'], words), d[key], '', cls, 'pack %s, %s, key %s (%s); words from the property page text of the program in the backup (programs/%s.equipment)' % ('settings-small.jsonl' if own else 'program-defaults.jsonl', ref if own else u['program'], key, stamp, u['program']))
                    break
        ahus.append({'economizer': econ, 'unit_ref': ref, 'name': u['name'], 'area_name': u['path'][2] if len(u['path']) > 2 else '', 'program': u['program'],
                     'zones_with_polygon': served, 'units_linked': sorted(served_all), 'trend': trend_ids(ref, AHU_ROLES)})
        rec('air handler %s: units linked' % u['name'], len(served_all), 'units', 'WebCTRL network link', 'pack units.jsonl field airHandlers (%s); %d of them have a floor plan polygon' % (stamp, len(served)))
    for x in ahus:
        if not x['zones_with_polygon']:
            missing.append(['air handler without floor plan', x['unit_ref'], '%s: no floor plan graphic and no floor area of the space it serves (%d unit linked); not in the model. Where it is (basement or not) is not in the data.' % (x['name'], len(x['units_linked']))])
    for b in boxes:
        if b['air_handler_ref'] != max(set(q['air_handler_ref'] for q in boxes), key=lambda r: sum(1 for q in boxes if q['air_handler_ref'] == r)):
            missing.append(['box not in the model', b['unit_ref'], '%s: no polygon, and its air handler is not the air handler of the other boxes without a polygon; its airflow is not in the model' % b['name']])
    for z in zones:
        if z['kind'] == 'room cooling unit':
            missing.append(['equipment heat of a room', z['unit_ref'], '%s: the heat of the computer equipment and the data of the cooling unit are not in the data; the office value is used' % z['name']])
    for what, detail in cfg.get('missing_data_notes', []):
        missing.append([what, '', detail])
    drives = []
    for ref, u in sorted(units.items()):
        if u['program'].startswith('int-abb_vfd'):
            drives.append({'unit_ref': ref, 'name': u['name'], 'trend': {k: {'tid': int(H.info(ref, v)['tid']), 'point_path': v} for k, v in (('kw', 'kwtrend'), ('speed', 'speedtrend'), ('kwh_counter', 'kwhcounternrtrend'), ('run', 'runtrend')) if H.info(ref, v)}})
    plant = {}
    for ref, u in units.items():
        if u['program'].startswith('hs001'):
            plant['boiler'] = {'unit_ref': ref, 'name': u['name'], 'trend': trend_ids(ref, {'supply_temp': ['hwst/trend_log'], 'return_temp': ['hwrt/trend_log'], 'boiler_1_fire_rate': ['b1_sig/trend_log'], 'boiler_2_fire_rate': ['b2_sig/trend_log'], 'boiler_1_status': ['b1status/trend_log'], 'boiler_2_status': ['b2status/trend_log'], 'pump_1_speed': ['hp1reference/trend_log'], 'pump_2_speed': ['hp2reference/trend_log'], 'setpoint': ['hsptrend']})}
        if u['program'].startswith('cs002'):
            plant['chiller_system'] = {'unit_ref': ref, 'name': u['name'], 'trend': trend_ids(ref, {'supply_temp': ['supplytemp/trend_log'], 'return_temp': ['returntemp/trend_log'], 'chiller_status': ['chiller_status/trend_log'], 'setpoint': ['csetpoint/trend_log'], 'tower_fan_speed': ['twr1fanspeed/trend_log'], 'condenser_supply_temp': ['cwst/trend_log'], 'condenser_return_temp': ['cwrt/trend_log']})}
        if u['program'].startswith('multistack'):
            roles = {'capacity': ['at029'], 'run_status': ['bt004']}
            for mdl, (v, amp, comp) in enumerate((('at039', 'at040', 'bt005'), ('at050', 'at051', 'bt007'), ('at061', 'at062', 'bt009'), ('at072', 'at073', 'bt011')), 1):
                roles['module_%d_volts' % mdl] = [v]
                roles['module_%d_amps' % mdl] = [amp]
                roles['module_%d_on' % mdl] = [comp]
            plant['chiller'] = {'unit_ref': ref, 'name': u['name'], 'trend': trend_ids(ref, roles)}
        if u['program'].startswith('oa-conditions'):
            plant['outdoor_air'] = {'unit_ref': ref, 'name': u['name'], 'trend': trend_ids(ref, {'dry_bulb': ['pridrybulbsensor/trend_log', 'broadcastdrybulb'], 'humidity': ['primaryhumiditysensor/trend_log', 'broadcasthumidity'], 'dew_point': ['broadcastdewpoint']})}
        if u['program'].startswith('meter-gas'):
            plant['gas_meter'] = {'unit_ref': ref, 'name': u['name'], 'trend': trend_ids(ref, {'demand': ['demandtrend']})}
            v = H.get(ref, 'demandtrend')
            if v is not None and np.nanmax(np.abs(np.nan_to_num(v))) == 0:
                missing.append(['measured gas', ref, '%s: every hourly value of the trend "Demand" is 0 (%s samples). No measured gas use.' % (u['name'], H.info(ref, 'demandtrend')['samples_read'])])

    # ---- 7. totals
    gross = cfg['gross_area_ft2']
    zsum = sum(z['floor_area_ft2'] for z in zones)
    rec('gross floor area', gross, 'ft2', 'site record', cfg['gross_area_source'])
    rec('floors counted in the gross floor area', cfg.get('floors_in_gross_area', 1), '', 'engineering assumption', cfg.get('floors_in_gross_area_source', ''))
    rec('feet per key plan pixel', round(f, 4), 'ft', 'derived', 'sqrt(gross floor area / floors / %d building pixels of the key plan %s)' % (int(fp.sum()), cfg['key_plan_view']))
    for v, d in vinfo['views'].items():
        rec('scale of view %s' % v, round(d['feet_per_view_pixel'], 4), 'ft per view pixel', 'derived', 'best overlap with the key plan zone colour (overlap %.2f); north arrow picture "%s"' % (d['overlap_iou'], d['north_arrow']))
    rec('zones with a polygon', len(zones), 'zones', 'floor plan graphic', 'expression of each map region in the five area views')
    rec('sum of zone polygon areas', round(zsum, 0), 'ft2', 'floor plan graphic', 'after the duplicate pages of a unit are left out')
    rec('zone area counted once (union)', round(zone_union_ft2, 0), 'ft2', 'derived', 'raster of %.2f ft cells' % cell)
    rec('zone area drawn in two zones (overlap)', round(overlap_ft2, 0), 'ft2', 'derived', 'raster of %.2f ft cells' % cell)
    rec('zone area outside the key plan building', round(outside_ft2, 0), 'ft2', 'derived', 'fit error of the area views on the key plan')
    rec('building area without a zone', round(unz_total, 0), 'ft2', 'derived', 'key plan building pixels with less than half zone cover (walls, rooms without a zone, the grey middle)')
    json.dump({'backup': backup, 'building': cfg['name'], 'gross_area_ft2': gross, 'feet_per_key_plan_pixel': f, 'key_plan_size_px': [KW, KH],
               'zones': zones, 'unzoned_parts': lumps}, open(os.path.join(out, 'zones.json'), 'w', encoding='utf-8'), indent=0)
    json.dump({'backup': backup, 'air_handlers': ahus, 'drives': drives, 'plant': plant}, open(os.path.join(out, 'systems.json'), 'w', encoding='utf-8'), indent=1)
    with open(os.path.join(out, 'inputs.csv'), 'w', encoding='utf-8', newline='') as fh:
        w = csv.writer(fh)
        w.writerow(['item', 'value', 'unit', 'source_class', 'where_read'])
        w.writerows(inputs)
    with open(os.path.join(out, 'missing.csv'), 'w', encoding='utf-8', newline='') as fh:
        w = csv.writer(fh)
        w.writerow(['what', 'unit_ref', 'detail'])
        w.writerows(missing)
    print('zones %d, polygon area %.0f ft2, union %.0f, overlap %.0f, outside key plan %.0f' % (len(zones), zsum, zone_union_ft2, overlap_ft2, outside_ft2))
    print('building without a zone: raster %.0f ft2; lumped part %.0f ft2; building outline %s; lump walls %s' % (unz_total, lumps[0]['area_ft2'], lumps[0]['perimeter_of_building_ft'], lumps[0]['wall_ft']))
    print('outside wall length of the zones %.0f ft; of the parts without zone %.0f ft' % (sum(z['exterior_wall_ft'] for z in zones), sum(sum(l['wall_ft'].values()) for l in lumps)))
    print('air handlers:', [(a['name'], len(a['units_linked']), len(a['zones_with_polygon']), sorted(a['trend'])) for a in ahus])
    print('kinds:', {k: sum(1 for z in zones if z['kind'] == k) for k in set(z['kind'] for z in zones)})
    print('inputs %d lines, missing %d lines' % (len(inputs), len(missing)))
    cnt = {}
    for m in missing:
        cnt[m[0]] = cnt.get(m[0], 0) + 1
    print('missing by kind:', cnt)


if __name__ == '__main__':
    main()
