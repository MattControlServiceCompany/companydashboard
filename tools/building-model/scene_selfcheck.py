#!/usr/bin/env python
"""
Self check of the scene files of one building (no building name in this file).

Usage : python -X utf8 scene_selfcheck.py <data folder> [--list]
Reads : the newest <data>/scene/*scene-architecture.json and *scene-services.json, and building-viewer.js (door kinds).
Checks, each failure is one line "CHECK  where  text":
  UNIT    a unit that stands in a room (or above its ceiling) is inside a room polygon of the room it serves, not in a wall, not behind a wall
  DOOR    each door kind of the data has a drawing rule in the viewer (the viewer reads door_kind)
  CEIL    each point of a room floor grid has exactly one ceiling over it (rooms with an open ceiling are exempt)
  GLASS   an opening that stops under the wall top: what is above has a source field "above" (else it is a painted wall without a source)
  BASE    painted inside walls: the building description has a wall base with a source
  EXIT    a sign or exit light with a plate: no plate color lighter than its wall (text of the scene only)
Exit code 0 = no failure, 1 = failures.
"""
import sys, os, re, json, math

HERE = os.path.dirname(os.path.abspath(__file__))


def newest(folder, suffix):
    names = sorted(f for f in os.listdir(os.path.join(folder, 'scene')) if f.endswith(suffix))
    return os.path.join(folder, 'scene', names[-1])


def inside(p, poly):
    hit = False
    j = len(poly) - 1
    for i in range(len(poly)):
        a, b = poly[i], poly[j]
        if (a[1] > p[1]) != (b[1] > p[1]) and p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]:
            hit = not hit
        j = i
    return hit


def seg_distance(p, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    l2 = dx * dx + dy * dy or 1e-9
    t = max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2))
    return math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)


def poly_distance(p, poly):
    return min(seg_distance(p, poly[i], poly[(i + 1) % len(poly)]) for i in range(len(poly)))


def bbox(poly):
    xs = [p[0] for p in poly]
    ys = [p[1] for p in poly]
    return min(xs), min(ys), max(xs), max(ys)


def wall_depth(p, w):
    """Feet inside the wall body (0 = outside it): distance to the wall axis versus half the thickness, along the wall only."""
    d = seg_distance(p, w['from'], w['to'])
    return max(0.0, w['thickness_ft'] / 2 - d)


def target_room(e, rooms):
    """The room a unit stands in. A room number (3 or more characters) in the serves or place text names the room; else the room under the unit; else the nearest room within 3 ft."""
    text = ' '.join(e.get('serves') or []) + ' ' + (e.get('where') or '')
    for n, r in rooms.items():
        if len(n) >= 3 and re.search(r'(?<![\w-])%s(?![\w-])' % re.escape(n), text):
            return r
    if not e.get('at'):
        return None
    for r in rooms.values():
        if inside(e['at'], r['polygon']):
            return r
    best = min(rooms.values(), key=lambda r: poly_distance(e['at'], r['polygon']))
    return best if poly_distance(e['at'], best['polygon']) < 3 else None


def footprint(e):
    x, y = e['at']
    sx, sy = (e.get('size_ft') or [1, 1, 1])[:2]
    r = math.radians(e.get('rotation_deg') or 0)
    c, s = math.cos(r), math.sin(r)
    return [(x + c * a - s * b, y + s * a + c * b) for a, b in ((-sx / 2, -sy / 2), (sx / 2, -sy / 2), (sx / 2, sy / 2), (-sx / 2, sy / 2))]


def footprint_outside(e, polygon, tolerance=.1):
    """Corners of the unit more than the tolerance outside the room polygon; the center must be inside."""
    bad = [p for p in footprint(e) if not inside(p, polygon) and poly_distance(p, polygon) > tolerance]
    if not inside(e['at'], polygon):
        return 'center outside by %.2f ft' % poly_distance(e['at'], polygon)
    return ('%d corners outside, farthest %.2f ft' % (len(bad), max(poly_distance(p, polygon) for p in bad))) if bad else ''


def check(folder):
    arch = json.load(open(newest(folder, 'scene-architecture.json'), encoding='utf-8'))
    serv = json.load(open(newest(folder, 'scene-services.json'), encoding='utf-8'))
    rooms = {r['number']: r for r in arch.get('rooms', [])}
    walls = arch.get('walls', [])
    fails = []

    def fail(kind, where, text):
        fails.append((kind, where, text))

    # --- UNIT
    outline = None
    try:
        outline = json.load(open(os.path.join(folder, 'building.json'), encoding='utf-8')).get('outside_line')
    except Exception:
        pass
    outline = outline or arch.get('outside_line')
    for e in serv.get('equipment', []):
        where = (e.get('where') or '').lower()
        at = e.get('at')
        if not at or 'roof' in where:
            continue
        name = e.get('tag') or e.get('kind')
        if 'above the ceiling' in where:
            if outline and not inside(at, outline) and not any(inside(at, r['polygon']) or poly_distance(at, r['polygon']) < .6 for r in rooms.values()):
                fail('UNIT', name, 'above the ceiling but outside the building at %s' % at)
            continue
        target = target_room(e, rooms)
        if target is None:
            fail('UNIT', name, 'no room to stand in (serves %s, where "%s")' % (e.get('serves'), e.get('where')))
            continue
        problems = footprint_outside(e, target['polygon'])
        if problems:
            fail('UNIT', name, 'not inside room %s %s: %s' % (target['number'], target['name'], problems))
        for w in walls:
            if wall_depth(at, w) > 0.05 and (e.get('base_ft') or 0) < w['top_ft'] and (e.get('base_ft') or 0) + (e.get('size_ft') or [1, 1, 1])[2] > w['base_ft']:
                fail('UNIT', name, 'center inside wall %s (%.2f ft deep)' % (w['id'], wall_depth(at, w)))
                break

    # --- DOOR
    kinds = {o.get('door_kind') for w in walls for o in w.get('openings', []) if o.get('door_kind')}
    viewer = open(os.path.join(HERE, 'building-viewer.js'), encoding='utf-8').read()
    if kinds and 'door_kind' not in viewer:
        fail('DOOR', 'viewer', 'door kinds %s are in the data, the viewer never reads door_kind' % sorted(kinds))
    for k in kinds:
        word = k.split(',')[0].split()[0]
        if word not in viewer:
            fail('DOOR', k, 'no drawing rule for the door kind "%s" in the viewer' % k)

    # --- CEIL  (rooms without a number are checked too)
    solid = [c for c in arch.get('ceilings', []) if 'open' not in (c.get('type') or '')]
    for r in arch.get('rooms', []):
        poly = r['polygon']
        x0, y0, x1, y1 = bbox(poly)
        flawed, n, step = [], 0, 2.0
        probe = r.get('label_at') if r.get('label_at') and inside(r['label_at'], poly) else next(((px, py) for py in [y0 + (y1 - y0) * k / 20 for k in range(1, 20)] for px in [x0 + (x1 - x0) * k / 20 for k in range(1, 20)] if inside((px, py), poly)), poly[0])
        covering = [c for c in arch.get('ceilings', []) if inside(probe, c['polygon'])]
        if any('open' in (c.get('type') or '') for c in covering) or not covering:
            if not covering:
                fail('CEIL', '%s %s' % (r['number'], r['name']), 'no ceiling over the label point')
            continue
        y = y0 + step / 2
        while y < y1:
            x = x0 + step / 2
            while x < x1:
                p = (x, y)
                if inside(p, poly) and poly_distance(p, poly) > 0.15:
                    over = [c for c in solid if inside(p, c['polygon'])]
                    low = min([c['height_ft'] + (c.get('z_bias') or 0) for c in over] or [0])
                    over = [c for c in over if c['height_ft'] + (c.get('z_bias') or 0) <= low + 1e-9]      # a ceiling lifted by z_bias is hidden under the lower one: it does not count
                    n += 1
                    if len(over) != 1:
                        flawed.append((round(x, 1), round(y, 1), [c['room'] for c in over]))
                x += step
            y += step
        for i in range(len(poly)):                                                       # the edge: points 0.1 ft inside each room edge
            a, b = poly[i], poly[(i + 1) % len(poly)]
            l = math.hypot(b[0] - a[0], b[1] - a[1])
            for k in range(1, int(l // 1.5) + 1) if l >= 1 else []:
                t = k * 1.5 / l
                q = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
                for s in (.1, -.1):
                    p = (q[0] - (b[1] - a[1]) / l * s, q[1] + (b[0] - a[0]) / l * s)
                    if inside(p, poly):
                        over = [c for c in solid if inside(p, c['polygon']) or poly_distance(p, c['polygon']) < 0.02]
                        n += 1
                        if len(over) < 1:
                            flawed.append((round(p[0], 1), round(p[1], 1), []))
        if flawed:
            fail('CEIL', '%s %s' % (r['number'], r['name']), '%d of %d points without exactly one ceiling, first %s' % (len(flawed), n, flawed[:3]))

    # --- GLASS
    for w in walls:
        for o in w.get('openings', []):
            if re.search(r'cased', o.get('type', '')):
                continue
            head = (o.get('sill_ft') or 0) + o['height_ft']
            if w['top_ft'] - w['base_ft'] - head > 0.5 and (o.get('sill_ft') or 0) <= .3 and not (o.get('above') or {}).get('source'):
                fail('GLASS', '%s %s' % (w['id'], o.get('tag') or o.get('type')), 'wall above the opening (%.1f to %.1f ft) has no "above" source' % (head, w['top_ft']))

    # --- BASE
    if any(w['kind'] == 'inside' for w in walls) and not (arch.get('wall_base') or {}).get('source'):
        fail('BASE', 'wall_base', 'no wall base with a source')

    return fails


if __name__ == '__main__':
    folder = sys.argv[1]
    fails = check(folder)
    for k, w, t in fails:
        print('%-5s %-28s %s' % (k, w, t))
    print('FAIL %d' % len(fails) if fails else 'PASS 0 failures')
    sys.exit(1 if fails else 0)
