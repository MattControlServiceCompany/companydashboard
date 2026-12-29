"""Shared helpers of the building description scripts: geometry, hours, sun, equipment curves."""
import math, datetime
import numpy as np

from build_model import f_to_c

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


def inside(p, polygon):
    """True when the point is inside the polygon."""
    hit = False
    for i, a in enumerate(polygon):
        b = polygon[(i + 1) % len(polygon)]
        if (a[1] > p[1]) != (b[1] > p[1]) and p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]:
            hit = not hit
    return hit


def zone_edges(zones, step=0.8):
    """For each zone the parts of its edges and the zone behind them (None = outdoors): {zone: [(start, end, neighbor)]}."""
    out = {}
    for zid, polygon in zones.items():
        polygon = counterclockwise(polygon)
        parts = out[zid] = []
        for i, a in enumerate(polygon):
            b = polygon[(i + 1) % len(polygon)]
            L = math.hypot(b[0] - a[0], b[1] - a[1])
            ux, uy = (b[0] - a[0]) / L, (b[1] - a[1]) / L
            cuts = {0.0, L}
            for other, q in zones.items():
                if other != zid:
                    cuts |= {(p[0] - a[0]) * ux + (p[1] - a[1]) * uy for p in q if distance_to_segment(p, a, b) < step}
            cuts = [c for c in sorted(cuts) if 0.0 <= c <= L]
            runs = []
            for c, d in zip(cuts, cuts[1:]):
                if d - c < 0.3:
                    continue
                mid = (c + d) / 2.0
                point = (a[0] + ux * mid + uy * step, a[1] + uy * mid - ux * step)
                neighbor = next((o for o, q in zones.items() if o != zid and inside(point, q)), None)
                if runs and runs[-1][2] == neighbor:
                    runs[-1][1] = d
                else:
                    runs.append([c, d, neighbor])
            parts += [((a[0] + ux * c, a[1] + uy * c), (a[0] + ux * d, a[1] + uy * d), n) for c, d, n in runs]
    return out


def azimuth(p, q):
    """Compass direction that a wall from p to q (counterclockwise zone) looks to, degrees from north."""
    return math.degrees(math.atan2(q[1] - p[1], -(q[0] - p[0]))) % 360.0


def day_profiles(calendar, profiles, hours):
    """Hourly shares for each load, from the day types of the calendar (clock time of the building)."""
    out = {load: np.zeros(len(hours)) for load in next(iter(profiles.values()))}
    ranges = calendar['school']
    for i, t in enumerate(hours):
        t = t + datetime.timedelta(hours=1) if dst(t) else t
        day = t.strftime('%Y-%m-%d')
        if day in calendar['closed'] or t.weekday() > 4:
            kind = 'closed'
        elif day not in calendar['no_school'] and any(a <= day <= b for a, b in ranges):
            kind = 'school'
        else:
            kind = 'work'
        for load, shares in profiles[kind].items():
            out[load][i] = val(shares)[t.hour]
    return out
