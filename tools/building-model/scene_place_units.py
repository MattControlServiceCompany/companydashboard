#!/usr/bin/env python
"""
Puts units that the self check finds outside their room onto the face of the wall of that room (no building name in this file).

Usage : python -X utf8 scene_place_units.py <data folder> [--write]
Reads : the newest <data>/scene/*scene-architecture.json and *scene-services.json.
Rule  : a unit that is not inside the room it serves (scene_selfcheck.target_room) and is at most MAX_MOVE_FT away from the room edge
        moves to the room edge: the point of the edge nearest to its drawn place, pushed into the room by half the depth of the unit.
        A wall unit turns to lie along that edge. The place along the wall stays as drawn. The unit gets "place_note" and a line in "facts".
        A unit that is farther away is listed and not moved (the drawing must be read again).
--write saves the services file (the old file must have a copy "<name>.before-entry.bak" first; this script makes it when it is missing).
"""
import sys, os, json, math, shutil
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scene_selfcheck as sc

MAX_MOVE_FT = 3.5


def nearest_edge(p, polygon):
    best = None
    for i in range(len(polygon)):
        a, b = polygon[i], polygon[(i + 1) % len(polygon)]
        dx, dy = b[0] - a[0], b[1] - a[1]
        l2 = dx * dx + dy * dy or 1e-9
        t = max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2))
        q = (a[0] + t * dx, a[1] + t * dy)
        d = math.hypot(p[0] - q[0], p[1] - q[1])
        if best is None or d < best[0]:
            length = math.sqrt(l2)
            best = (d, q, (dx / length, dy / length))
    return best


def place(e, room):
    """New center and rotation, or None."""
    d, q, u = nearest_edge(e['at'], room['polygon'])
    left = (-u[1], u[0])
    n = left if sc.inside((q[0] + left[0] * .3, q[1] + left[1] * .3), room['polygon']) else (-left[0], -left[1])
    on_wall = any(w in ((e.get('on') or '') + ' ' + ' '.join(e.get('facts') or []) + ' ' + (e.get('kind') or '')).lower() for w in ('wall',))
    sx, sy = (e.get('size_ft') or [1, 1, 1])[:2]
    rotation = e.get('rotation_deg') or 0
    if on_wall:
        rotation = math.degrees(math.atan2(u[1], u[0]))
        if n != left:
            rotation += 180
        half = sy / 2
    else:
        r = math.radians(rotation)
        half = abs(sx / 2 * math.sin(r - math.atan2(u[1], u[0]))) + abs(sy / 2 * math.cos(r - math.atan2(u[1], u[0])))
    at = [q[0] + n[0] * (half + .03), q[1] + n[1] * (half + .03)]
    trial = dict(e, at=at, rotation_deg=rotation)
    inner = room.get('label_at') or room['polygon'][0]
    for _ in range(40):                                                          # a corner of the footprint still outside: move toward the label point of the room
        if not sc.footprint_outside(trial, room['polygon']):
            break
        length = math.hypot(inner[0] - at[0], inner[1] - at[1]) or 1
        at = [at[0] + (inner[0] - at[0]) / length * .1, at[1] + (inner[1] - at[1]) / length * .1]
        trial['at'] = at
    return [round(at[0], 2), round(at[1], 2)], round(rotation, 1), d


def main(folder, write):
    arch = json.load(open(sc.newest(folder, 'scene-architecture.json'), encoding='utf-8'))
    path = sc.newest(folder, 'scene-services.json')
    serv = json.load(open(path, encoding='utf-8'))
    rooms = {r['number']: r for r in arch['rooms']}
    moved = 0
    for e in serv['equipment']:
        where = (e.get('where') or '').lower()
        if not e.get('at') or 'roof' in where or 'above the ceiling' in where:
            continue
        room = sc.target_room(e, rooms)
        if room is None or not sc.footprint_outside(e, room['polygon']):
            continue
        at, rotation, d = place(e, room)
        if d > MAX_MOVE_FT:
            print('NOT MOVED %-12s %.1f ft from room %s %s (more than %.1f ft: read the drawing again)' % (e.get('tag'), d, room['number'], room['name'], MAX_MOVE_FT))
            continue
        old = e['at']
        print('MOVED     %-12s %s -> %s  room %s %s (%.2f ft)' % (e.get('tag'), old, at, room['number'], room['name'], d))
        note = 'Place assumed across the wall: the drawn place %s is %.1f ft from the room edge (%s); the unit stands at the wall face of room %s, along the wall as drawn.' % (old, d, e.get('source', '').split(';')[0], room['number'])
        e['at'], e['rotation_deg'] = at, rotation
        e['place_note'] = note
        e['facts'] = [f for f in e.get('facts', []) if not f.startswith('Place assumed')] + ['Place assumed: at the wall face of room %s %s (drawn %.1f ft away)' % (room['number'], room['name'], d)]
        e['class'] = (e.get('class') or '') + '; place moved to the wall face of its room (assumed across the wall)'
        moved += 1
    if write and moved:
        if not os.path.exists(path + '.before-entry.bak'):
            shutil.copy2(path, path + '.before-entry.bak')
        json.dump(serv, open(path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('moved %d' % moved)


if __name__ == '__main__':
    main(sys.argv[1], '--write' in sys.argv)
