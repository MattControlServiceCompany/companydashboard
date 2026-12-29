"""
Data of the floor plan view: the measured values of the last week, for each unit that serves a zone, and the lines of "What is wrong now".

Used by build_model_page.py:  plan = floorplan_data.build(B, hourly, building_name)
The only reader of the trends is twin_data.Hourly. The point names of a zone and of an air handler are those of build_inputs.ZONE_ROLES and build_inputs.AHU_ROLES.
Every number is a measured hourly average (twin_data.Hourly: a trend that holds its value until the next sample ends at its last sample). No model value is in here.
Rules of the lines (Matt, and the Trend Graphs page of the site):
  - a box is judged only in the hours when its air handler runs and the box has airflow (a unit without an air handler: every hour, and the line says so);
  - an air handler runs when its supply fan motor current is at least a quarter of the largest current of the week (a fan command or a fan speed is not proof);
  - a room inside its set points is not a line; the limit of 3 F is BT_ZONE_DEV_THRESHOLD of app/bas-trends.js; 10 % valve is BT_SHC_THRESHOLD of the same file.
"""
import re
import numpy as np
import build_inputs
import twin_data

WEEK_HOURS = 168
LIMIT_F = 3.0              # app/bas-trends.js BT_ZONE_DEV_THRESHOLD
VALVE_PERCENT = 10.0       # app/bas-trends.js BT_SHC_THRESHOLD
AIR_DIFFERENCE_F = 10.0    # air handler air this far below the room (cooling air), or box air this far above the supply air
MIN_AIRFLOW_CFM = 20.0
FAN_SHARE = 0.25
ZONE_POINTS = {name: paths for name, paths in build_inputs.ZONE_ROLES.items()}
ZONE_POINTS['flow_alt'] = ['flowtrend']
ZONE_POINTS['damper'] = ['dmprtrend', 'dmp/trend_log']
ZONE_POINTS['supply_air'] = ['zonesupplytemp/trend_log', 'sat/trend_log', 'sat_trend']
ZONE_POINTS['return_air'] = ['rat_trend']
ZONE_POINTS['fan_command'] = ['sf1cts_trend']
ZONE_POINTS['fan_current'] = ['uhamp/trend_log', 'uh1amp/trend_log']
ZONE_POINTS['unit_mode'] = ['mode_trend']
AIR_HANDLER_POINTS = dict(supply_air=build_inputs.AHU_ROLES['supply_temp'], mixed_temp=build_inputs.AHU_ROLES['mixed_temp'], return_temp=build_inputs.AHU_ROLES['return_temp'], fan_current=['sf1amp/trend_log'], cool_requests=['aircrqtrend'], heat_requests=['airhrqtrend'], duct_static=['dspai/trend_log'])


def first_with_data(H, ref, paths, window):
    """Hourly mean of the first point name that has a value in the window; None when no name does."""
    for path in paths:
        x = H.get(ref, path)
        if x is not None and np.isfinite(x[window]).any():
            return x[window]
    return None


def path_with_data(H, ref, paths, window):
    """The point name that first_with_data used."""
    for path in paths:
        x = H.get(ref, path)
        if x is not None and np.isfinite(x[window]).any():
            return path
    return None


def tenths(x):
    return None if x is None else [None if not np.isfinite(v) else int(round(float(v) * 10)) for v in x]


def whole(x):
    return None if x is None else [None if not np.isfinite(v) else int(round(float(v))) for v in x]


def clock_text(H, index):
    return H.time(index).strftime('%a %d %b, ') + str(H.time(index).hour % 12 or 12) + (' AM' if H.time(index).hour < 12 else ' PM')


def unit_label(H, ref):
    for p in H.points:
        if p['unit_ref'] == ref:
            return p['unit_name']
    return ref


def units_of(B, H):
    """The units that serve zones: dict(ref, label, kind, zones, air_handler). The building file names them; the trend table gives the WebCTRL name of a unit."""
    by_label = {}
    for p in H.points:
        by_label.setdefault(p['unit_name'].split('|')[-1].strip().lower(), p['unit_ref'])
    out = []
    for u in B.get('vrf', {}).get('units', []):
        out.append(dict(ref=u['unit_ref'], label=u['unit'], kind='vrf', zones=[u['zone']], air_handler=None))
    for u in B.get('split_units', []) + B.get('electric_heaters', []):
        ref = by_label.get(u['unit'].lower())
        if ref:
            out.append(dict(ref=ref, label=u['unit'], kind='heater', zones=[u['zone']], air_handler=None))
    for u in B.get('unit_heaters', []):
        out.append(dict(ref=u['unit_ref'], label=u['unit'], kind='heater', zones=[u['zone']], air_handler=None))
    for u in B.get('vav_boxes', []):
        out.append(dict(ref=u['unit_ref'], label=u['box'], kind='vav', zones=u['zones'], air_handler=u['unit']))
    return out


def air_handlers_of(B, H):
    return {r['unit']: r['unit_ref'] for r in B.get('rooftop_units', [])}


def hours_text(n):
    return '%d hour%s' % (n, '' if n == 1 else 's')


def share_of_week_maximum(values):
    """True or False for each hour: the value is at least a quarter of the largest of the week; None without a usable series."""
    if values is None or not np.isfinite(values).any() or np.nanmax(values) < 1.0:
        return None
    return np.where(np.isfinite(values), values >= FAN_SHARE * np.nanmax(values), np.nan)


def runs(fan_current, duct_static=None):
    """True, False or None for each hour: the air handler runs. The supply fan motor current is at least a quarter of the largest of the week, and, when the duct static pressure is trended, it is too (a current alone is no proof of air). None without any current."""
    by_current = share_of_week_maximum(fan_current)
    by_static = share_of_week_maximum(duct_static) if duct_static is not None and np.nanmax(duct_static, initial=0) > 0 else None
    if by_current is None or by_static is None:
        return by_current
    return np.where(np.isnan(by_current) | np.isnan(by_static), np.nan, by_current.astype(bool) & by_static.astype(bool))


def lines_of_unit(H, u, series, handler, start, building_zone_names):
    """Lines of one box or unit: [(rule, hours (indices of the week), text)]. Only measured values."""
    f = lambda i: '%.1f' % i
    when = lambda i: clock_text(H, start + int(i))
    out = []
    t, heat, cool, flow = series.get('temp'), series.get('heat_sp'), series.get('cool_sp'), series.get('flow')
    ahu_runs = None if handler is None else handler['runs']
    judged = np.ones(WEEK_HOURS, dtype=bool)
    scope = ' (every hour counted: this unit has no air handler)'
    if u['kind'] == 'vav':
        scope = ' while the air handler ran and the box had airflow'
        if ahu_runs is None:
            judged[:] = False
        else:
            judged = np.nan_to_num(ahu_runs, nan=0) > 0
        if flow is not None:
            judged &= np.nan_to_num(flow, nan=-1) >= MIN_AIRFLOW_CFM
        else:
            judged[:] = False
    if t is not None and heat is not None and cool is not None:
        cold = judged & np.isfinite(t) & np.isfinite(heat) & (t < heat - LIMIT_F)
        warm = judged & np.isfinite(t) & np.isfinite(cool) & (t > cool + LIMIT_F)
        if cold.any():
            i = int(np.nanargmin(np.where(cold, t - heat, np.nan)))
            out.append(('cold', np.nonzero(cold)[0].tolist(), '%s below the heating set point by more than %d °F%s. Worst: %s °F against %s °F (%s).' % (hours_text(int(cold.sum())).capitalize(), LIMIT_F, scope, f(t[i]), f(heat[i]), when(i))))
        if warm.any():
            i = int(np.nanargmax(np.where(warm, t - cool, np.nan)))
            out.append(('warm', np.nonzero(warm)[0].tolist(), '%s above the cooling set point by more than %d °F%s. Worst: %s °F against %s °F (%s).' % (hours_text(int(warm.sum())).capitalize(), LIMIT_F, scope, f(t[i]), f(cool[i]), when(i))))
    if u['kind'] == 'vav':
        loop, supply, box_air = series.get('heating_loop'), handler['series'].get('supply_air') if handler else None, series.get('supply_air')
        if loop is not None and supply is not None and t is not None:
            cooling_air = judged & np.isfinite(loop) & np.isfinite(supply) & np.isfinite(t) & (loop > VALVE_PERCENT) & (supply < t - AIR_DIFFERENCE_F)
            if cooling_air.any():
                i = int(np.nanargmax(np.where(cooling_air, loop, np.nan)))
                out.append(('reheat', np.nonzero(cooling_air)[0].tolist(), '%s with reheat above %d %% while the air handler supplied air more than %d °F below the room. Worst: heating loop %d %%, supply air %s °F, room %s °F (%s).' % (hours_text(int(cooling_air.sum())).capitalize(), VALVE_PERCENT, AIR_DIFFERENCE_F, loop[i], f(supply[i]), f(t[i]), when(i))))
        if loop is not None and supply is not None and box_air is not None:
            hot = judged & np.isfinite(loop) & np.isfinite(supply) & np.isfinite(box_air) & (loop <= 0) & (box_air > supply + AIR_DIFFERENCE_F)
            if hot.any():
                i = int(np.nanargmax(np.where(hot, box_air - supply, np.nan)))
                out.append(('closed', np.nonzero(hot)[0].tolist(), '%s with the heating loop at 0 %% and box discharge air more than %d °F above the air handler supply air. Worst: box air %s °F, supply air %s °F (%s).' % (hours_text(int(hot.sum())).capitalize(), AIR_DIFFERENCE_F, f(box_air[i]), f(supply[i]), when(i))))
        if flow is not None:
            bad = np.isfinite(flow) & (flow < 0)
            if bad.sum() >= 3:
                i = int(np.nanargmin(np.where(bad, flow, np.nan)))
                out.append(('sensor', np.nonzero(bad)[0].tolist(), 'Airflow reading below zero in %s: lowest reading %d cfm (%s). A box cannot pass less than no air, so the reading cannot be a true flow. The trends do not show the cause. This line is no comfort fault. The hours with a reading below zero are not judged for comfort.' % (hours_text(int(bad.sum())), flow[i], when(i))))
    return out


def lines_of_air_handler(H, name, handler, boxes, start):
    """An air handler runs while every box that reports its occupancy says unoccupied, with no request: a line with the hours."""
    run = handler['runs']
    out = []
    if run is None:
        return out
    states = [b['series']['occupied'] for b in boxes if b['series'].get('occupied') is not None]
    if not states:
        return out
    unoccupied = np.all([np.isfinite(s) & (s < 0.5) for s in states], axis=0)
    cool_r, heat_r = handler['series'].get('cool_requests'), handler['series'].get('heat_requests')
    zero = lambda r: np.zeros(WEEK_HOURS, dtype=bool) if r is None else np.isfinite(r) & (r <= 0)
    hours = (np.nan_to_num(run, nan=0) > 0) & unoccupied & zero(cool_r) & zero(heat_r)
    if hours.any():
        amps = handler['series']['fan_current']
        i = int(np.argmax(np.where(hours, amps, -1)))
        out.append(('unoccupied', np.nonzero(hours)[0].tolist(), '%s with the supply fan current at or above a quarter of its largest value, every box that reports its occupancy unoccupied, and a heating request count and a cooling request count of 0. Highest current: %.1f A (%s).' % (hours_text(int(hours.sum())).capitalize(), amps[i], clock_text(H, start + i))))
    return out


POINT_TYPE_ENDINGS = re.compile(r'_(ani|ano|bni|bno|msi|mso|avi|bvi)$')


def trend_names(expression):
    """Names of the trend that belongs to a point of a page: <point>_trend, <point>trend, <point>/trend_log, also without the type ending of the point (ouoat_ani -> ouoat_trend)."""
    bases = [expression] + ([POINT_TYPE_ENDINGS.sub('', expression)] if POINT_TYPE_ENDINGS.search(expression) else [])
    return [b + tail for b in bases for tail in ('_trend', 'trend', '/trend_log')]


def unit_pages_of(H, units, pages, window):
    """The unit pages of the backup (webctrl_view.read_unit_page) with the measured values of the week for each unit that has such a page.
    pages = webctrl_view --units output: { pages: {view: layout}, assign: [{view, match: 'kind:vrf' | 'ref:#unit'}] }.
    A value of a page is the hourly mean of the trend named <point>_trend, <point>trend or <point>/trend_log of the same unit; no such trend = no series = a dash on the page.
    A unit gets the link only when at least one value of the page has a trend; the other units get 'reason'."""
    out = {}
    for rule in pages['assign']:
        layout = pages['pages'][rule['view']]
        kind, _, wanted = rule['match'].partition(':')
        for u in units:
            if (kind == 'kind' and u['kind'] == wanted) or (kind == 'ref' and u['ref'] == wanted):
                out[u['ref']] = dict(label=u['label'], view=rule['view'], ref=u['ref'])
        if kind == 'ref' and wanted not in out:
            out[wanted] = dict(label=unit_label(H, wanted), view=rule['view'], ref=wanted)
    for ref, entry in out.items():
        layout = pages['pages'][entry['view']]
        series, used = {}, {}
        for expression in layout['expressions']:
            path = next((n for n in trend_names(expression) if first_with_data(H, ref, [n], window) is not None), None)
            if path:
                values = first_with_data(H, ref, [path], window)
                series[expression] = [None if not np.isfinite(v) else round(float(v), 3) for v in values]
                used[expression] = path
        entry.update(display_name=unit_label(H, ref).split('|')[-1].strip(), series=series, trend_points=used, matched=len(series), of=len(layout['expressions']))
        entry['reason'] = None if series else 'The backup has no trend for any value of this page (%d values on the page).' % len(layout['expressions'])
    return out


def window_of(H, refs):
    """Last hour in which at least half of the zone temperatures have a value, and the 168 hours that end there."""
    temps = [H.get(r, p) for r in refs for p in [next((q for q in ZONE_POINTS['zone_temp'] if H.get(r, q) is not None), None)] if p]
    count = np.sum([np.isfinite(t) for t in temps], axis=0)
    ok = np.nonzero(count >= max(1, len(temps) // 2))[0]
    end = int(ok[-1])
    return end - WEEK_HOURS + 1, end


def build(B, H, building_name, unit_notes=None, pages=None):
    """unit_notes: {unit label: {'text': shown in the panel, 'no_air_handler': True when the air handler of a box is not proven}}"""
    unit_notes = unit_notes or {}
    units = units_of(B, H)
    handlers_ref = air_handlers_of(B, H)
    start, end = window_of(H, [u['ref'] for u in units])
    window = slice(start, end + 1)
    zone_index = {z['id']: i for i, z in enumerate(B['zones'])}
    zone_name = {z['id']: z['name'] for z in B['zones']}
    handlers = {}
    for name, ref in handlers_ref.items():
        series = {role: first_with_data(H, ref, paths, window) for role, paths in AIR_HANDLER_POINTS.items()}
        handlers[name] = dict(ref=ref, series=series, runs=runs(series.get('fan_current'), series.get('duct_static')))
    entries = []
    for u in units:
        series = {role: first_with_data(H, u['ref'], paths, window) for role, paths in ZONE_POINTS.items()}
        series['flow'] = series['flow'] if series.get('flow') is not None else series['flow_alt']
        entries.append(dict(u, series=series, zone_ids=u['zones'], set_point_names={role: path_with_data(H, u['ref'], ZONE_POINTS[role], window) for role in ('heating_setpoint', 'cooling_setpoint')}))
    for e in entries:
        s = e['series']
        e['series'] = dict(temp=s['zone_temp'], heat_sp=s['heating_setpoint'], cool_sp=s['cooling_setpoint'], flow=s['airflow'] if s['airflow'] is not None else s['flow_alt'], flow_sp=s['airflow_setpoint'], damper=s['damper'], heating_loop=s['heating_loop'], cooling_loop=s['cooling_loop'], supply_air=s['supply_air'],
                           return_air=s['return_air'], fan_command=s['fan_command'], fan_current=s['fan_current'], unit_mode=s['unit_mode'], occupied=s['occupied'])
    out_units = []
    for e in entries:
        handler = None if unit_notes.get(e['label'], {}).get('no_air_handler') else handlers.get(e['air_handler'])
        lines = lines_of_unit(H, e, e['series'], handler, start, zone_name)
        room = '; '.join(zone_name[z] for z in e['zone_ids'])
        out_units.append(dict(ref=e['ref'], room=room, label=e['label'], name='%s > %s - %s' % (building_name, room, e['label']), kind=e['kind'], zones=[zone_index[z] for z in e['zone_ids']], air_handler=e['air_handler'],
                              series={k: (tenths(v) if k in ('temp', 'heat_sp', 'cool_sp', 'supply_air', 'return_air', 'fan_current') else whole(v)) for k, v in e['series'].items()},
                              set_point_names=e['set_point_names'], lines=[dict(rule=r, hours=h, text=t) for r, h, t in lines]))
    out_handlers = []
    for name, h in handlers.items():
        boxes = [e for e in entries if e['air_handler'] == name]
        lines = lines_of_air_handler(H, name, h, boxes, start)
        zones = sorted({zone_index[z] for e in boxes for z in e['zone_ids']})
        if not zones:
            continue
        out_handlers.append(dict(label=name, name='%s > %s' % (building_name, name), zones=zones, series={k: (tenths(v) if k in ('supply_air', 'mixed_temp', 'return_temp', 'fan_current') else whole(v)) for k, v in h['series'].items() if v is not None},
                                 lines=[dict(rule=r, hours=hh, text=t) for r, hh, t in lines]))
    names = {n for u in out_units for n in u['set_point_names'].values() if n}
    return dict(start=H.time(start).strftime('%Y-%m-%dT%H'), hours=WEEK_HOURS, last=clock_text(H, end) + ', ' + str(H.time(end).year), units=out_units, air_handlers=out_handlers,
                limit_f=LIMIT_F, valve_percent=VALVE_PERCENT, set_points_effective=bool(names) and all('effective' in n for n in names),
                unit_pages=unit_pages_of(H, units, pages, window) if pages else {})


def fit_graphic(graphic, B):
    """Where the WebCTRL floor picture lies on the floor of the building: a similarity (scale, turn, mirror of the picture rows, shift) from picture pixels to feet (x east, y north).
    The picture is a drawing of its own, not the building file: the fit makes the zones of the picture cover the zones of the building as much as it can (both ways, sampled points),
    starting from the centers of the zones that both name the same unit. Returns the numbers and the difference that remains: share of the picture inside the building and back, and per unit
    the distance between the center of the picture zone and the center of the zone of the building. Needs scipy and Pillow."""
    import base64, io
    from PIL import Image, ImageDraw
    from scipy.optimize import minimize
    width, height = graphic['size']
    covered = np.zeros((height, width), bool)
    zone_masks = []
    vrf_refs = {u['unit_ref'] for u in B.get('vrf', {}).get('units', [])}
    for z in graphic['zones']:
        if z['unit'] not in vrf_refs and not re.match(r'\d', z['label'].strip()):       # a symbol of a unit (not a room of the building) does not lie on the floor
            continue
        mask = np.array(Image.open(io.BytesIO(base64.b64decode(z['mask'].split(',')[1])))) > 0
        x, y, w, h = z['box']
        part = covered[y:y + h, x:x + w]
        part |= mask[:part.shape[0], :part.shape[1]]
        zone_masks.append((z, mask))
    polygons = [z['polygon'] for z in B['zones']]
    corners = np.array([p for poly in polygons for p in poly])
    x0, y0 = corners.min(0) - 20
    x1, y1 = corners.max(0) + 20
    step = 0.5
    cols, rows = int((x1 - x0) / step), int((y1 - y0) / step)

    def raster(polys):
        image = Image.new('L', (cols, rows), 0)
        pen = ImageDraw.Draw(image)
        for poly in polys:
            pen.polygon([((p[0] - x0) / step, (y1 - p[1]) / step) for p in poly], fill=1)
        return np.array(image) > 0
    building = raster(polygons)
    pick = lambda m, n, seed: np.random.RandomState(seed).choice(m, min(n, m), replace=False)
    gy, gx = np.nonzero(covered)
    graphic_points = np.c_[gx, gy].astype(float)[pick(len(gx), 4000, 1)]
    by, bx = np.nonzero(building)
    building_points = np.c_[bx * step + x0, y1 - by * step][pick(len(bx), 4000, 2)]

    def to_feet(p, v):
        k, turn, tx, ty = v
        c, s = np.cos(turn), np.sin(turn)
        X, Y = p[:, 0], -p[:, 1]                                       # picture rows go down, north goes up
        return np.c_[k * (c * X - s * Y) + tx, k * (s * X + c * Y) + ty]

    def to_picture(q, v):
        k, turn, tx, ty = v
        c, s = np.cos(turn), np.sin(turn)
        dx, dy = (q[:, 0] - tx) / k, (q[:, 1] - ty) / k
        return np.c_[c * dx + s * dy, -(-s * dx + c * dy)]

    def shares(v):
        q = to_feet(graphic_points, v)
        ix, iy = ((q[:, 0] - x0) / step).astype(int), ((y1 - q[:, 1]) / step).astype(int)
        ok = (ix >= 0) & (ix < cols) & (iy >= 0) & (iy < rows)
        a = np.zeros(len(q)); a[ok] = building[iy[ok], ix[ok]]
        p = to_picture(building_points, v)
        jx, jy = np.round(p[:, 0]).astype(int), np.round(p[:, 1]).astype(int)
        ok = (jx >= 0) & (jx < width) & (jy >= 0) & (jy < height)
        b = np.zeros(len(p)); b[ok] = covered[jy[ok], jx[ok]]
        return float(a.mean()), float(b.mean())

    def centre(poly):
        p = np.array(poly, float); xs, ys = p[:, 0], p[:, 1]; x2, y2 = np.roll(xs, -1), np.roll(ys, -1); c = xs * y2 - x2 * ys; area = c.sum() / 2
        return np.array([((xs + x2) * c).sum() / (6 * area), ((ys + y2) * c).sum() / (6 * area)])
    zone_of = {z['id']: z for z in B['zones']}
    pairs = []
    for u in B.get('vrf', {}).get('units', []):
        own = [z for z in graphic['zones'] if z['unit'] == u['unit_ref'] and len(z['outline']) > 2]
        if len(own) == 1 and u['zone'] in zone_of:
            pairs.append((u['unit'], centre([[p[0], -p[1]] for p in own[0]['outline']]), centre(zone_of[u['zone']]['polygon'])))
    if len(pairs) < 3:
        return None
    P, Q = np.array([p[1] for p in pairs]), np.array([p[2] for p in pairs])
    mp, mq = P.mean(0), Q.mean(0)
    X, Y = P - mp, Q - mq
    U, S, Vt = np.linalg.svd(Y.T @ X)
    R = U @ Vt
    k = S.sum() / (X * X).sum()
    t = mq - k * R @ mp
    start = [k, np.arctan2(R[1, 0], R[0, 0]), t[0], t[1]]
    best = None
    for _ in range(4):
        result = minimize(lambda v: -sum(shares(v)), start if best is None else best.x, method='Nelder-Mead', options=dict(xatol=1e-4, fatol=1e-5, maxiter=1500))
        best = result
    v = list(best.x)
    pair_errors = []
    for z, mask in zone_masks:
        owner = next((u for u in B.get('vrf', {}).get('units', []) if u['unit_ref'] == z['unit']), None)
        if owner is None or sum(1 for g in graphic['zones'] if g['unit'] == z['unit']) != 1 or owner['zone'] not in zone_of:
            continue
        ys_, xs_ = np.nonzero(mask)
        mid = to_feet(np.array([[xs_.mean() + z['box'][0], ys_.mean() + z['box'][1]]]), v)[0]
        pair_errors.append((owner['unit'], round(float(np.hypot(*(mid - centre(zone_of[owner['zone']]['polygon'])))), 1)))
    inside_building, covered_back = shares(v)
    return dict(scale_ft_per_px=v[0], turn_rad=v[1], shift_ft=[v[2], v[3]], picture_inside_building=round(inside_building, 3), building_inside_picture=round(covered_back, 3), centre_distance_ft=pair_errors)
