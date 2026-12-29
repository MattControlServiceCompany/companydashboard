#!/usr/bin/env python
"""
Cuts the traced site of a building model down to the building and its near surroundings (the outline of the building plus AREA_MARGIN_FT) and redraws the shapes clean:
streets and drives that reach the area, sidewalks, the trees inside it and the neighbor building that stands directly next to it (if there is one). Edges are straight or rounded, pieces are joined.
The places and sizes stay the ones of <data>/site/*-site.json; only the outline is redrawn (raster smoothing, straight segments, corners snapped to the street grid).

Usage : python clean_site.py <data folder> [output folder; default <data folder>/site]
Reads : the newest <data>/site/*-site.json that is not a clean file, and the outline of the building (the newest <data>/scene/*scene-architecture.json outside_line, else <data>/building.json)
Writes: <output folder>/2026-12-29-clean-site.json (the traced file stays as it is)
Output: site (street, street edge, sidewalk, pavement), trees, neighbors, area_margin_ft
"""
import sys, os, glob, json, math
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
from matplotlib.path import Path
import contourpy

RES = 1.0                                                   # feet per raster cell
OUT_NAME = '2026-12-29-clean-site.json'
NEIGHBOR_MAX_GAP_FT = 25.0                                # a neighbor building is kept only when it stands directly next to the building (gap to the outline at most this many feet); farther ones are not part of the model
AREA_MARGIN_FT = 60.0                                      # the only place of this number: the area is the outline of the building plus this many feet


def disk(mask, radius, grow):
    """Morphology with a round brush: grow=True widens the shape, False narrows it."""
    if grow:
        return ndimage.distance_transform_edt(~mask) * RES <= radius
    return ndimage.distance_transform_edt(mask) * RES > radius


def smooth_mask(mask, close, open_):
    m = disk(disk(mask, close, True), close, False) if close else mask
    return disk(disk(m, open_, False), open_, True) if open_ else m


class Grid:
    def __init__(self, polygons, margin=40):
        pts = np.array([p for poly in polygons for p in poly])
        self.x0, self.y0 = pts[:, 0].min() - margin, pts[:, 1].min() - margin
        self.w, self.h = int((pts[:, 0].max() + margin - self.x0) / RES) + 1, int((pts[:, 1].max() + margin - self.y0) / RES) + 1

    def raster(self, polygons):
        img = Image.new('L', (self.w, self.h), 0)
        pen = ImageDraw.Draw(img)
        for poly in polygons:
            pen.polygon([((x - self.x0) / RES, (y - self.y0) / RES) for x, y in poly], fill=1)
        return np.array(img, dtype=bool)

    def loops(self, mask):
        """Outlines (closed, in feet) with the holes that belong to each: [(outer, [holes])]."""
        padded = np.pad(mask, 1).astype(float)
        gen = contourpy.contour_generator(z=padded, line_type=contourpy.LineType.Separate)
        loops = []
        for line in gen.lines(0.5):
            if len(line) < 8:
                continue
            pts = np.column_stack([self.x0 + (line[:, 0] - 1 + .5) * RES, self.y0 + (line[:, 1] - 1 + .5) * RES])[:-1]
            loops.append(pts)
        depth = []
        for i, a in enumerate(loops):
            probe = a[0]
            depth.append(sum(1 for j, b in enumerate(loops) if j != i and abs(area_of(b)) > abs(area_of(a)) and Path(b).contains_point(probe)))
        outers = [(i, a) for i, a in enumerate(loops) if depth[i] % 2 == 0]
        found = {i: (a, []) for i, a in outers}
        for i, a in enumerate(loops):
            if depth[i] % 2 == 1:
                owners = [j for j, b in outers if abs(area_of(b)) > abs(area_of(a)) and Path(b).contains_point(a[0])]
                if owners:
                    found[min(owners, key=lambda j: abs(area_of(loops[j])))][1].append(a)
        return list(found.values())


def area_of(p):
    p = np.asarray(p)
    return float(np.sum(p[:, 0] * np.roll(p[:, 1], -1) - np.roll(p[:, 0], -1) * p[:, 1]) / 2)


def rdp(points, eps):
    """Douglas-Peucker for a closed loop."""
    p = np.asarray(points)
    if len(p) < 4:
        return p
    q = np.vstack([p, p[:1]])
    far = int(np.argmax(np.hypot(*(p - p[0]).T)))
    def run(a, b):
        if b - a < 2:
            return [a]
        s, e = q[a], q[b]
        d = e - s
        length = math.hypot(*d)
        mid = q[a + 1:b]
        dist = np.abs(d[0] * (s[1] - mid[:, 1]) - (s[0] - mid[:, 0]) * d[1]) / length if length else np.hypot(*(mid - s).T)
        k = int(np.argmax(dist))
        return [a] if dist[k] <= eps else run(a, a + 1 + k) + run(a + 1 + k, b)
    keep = sorted(set(run(0, far) + run(far, len(p))))
    return p[keep]


def grid_angle(polygons):
    """The direction of the long edges, modulo 90 degrees, weighted by length."""
    bins = np.zeros(90)
    for poly in polygons:
        p = np.asarray(poly)
        d = np.roll(p, -1, axis=0) - p
        for (dx, dy) in d:
            length = math.hypot(dx, dy)
            if length > 15:
                bins[int(round(math.degrees(math.atan2(dy, dx)))) % 90] += length
    bins = np.convolve(np.concatenate([bins[-3:], bins, bins[:3]]), np.ones(5) / 5, 'same')[3:-3]
    return float(np.argmax(bins))


def snap(points, theta, tolerance=16, longer=5):
    """Edges that are nearly parallel to the grid (theta + k 90 degrees) become exactly parallel; corners move to the new line crossings."""
    p = np.asarray(points, dtype=float)
    n = len(p)
    if n < 3:
        return p
    lines = []
    for i in range(n):
        a, b = p[i], p[(i + 1) % n]
        d = b - a
        length = math.hypot(*d)
        angle = math.degrees(math.atan2(d[1], d[0]))
        off = (angle - theta + 45) % 90 - 45
        if length >= longer and abs(off) <= tolerance:
            r = math.radians(angle - off)
            lines.append(((a + b) / 2, np.array([math.cos(r), math.sin(r)])))
        else:
            lines.append((a, d / (length or 1)))
    out = []
    for i in range(n):
        (p0, d0), (p1, d1) = lines[i - 1], lines[i]
        cross = d0[0] * d1[1] - d0[1] * d1[0]
        if abs(cross) < .25:
            out.append(p[i])
            continue
        t = ((p1[0] - p0[0]) * d1[1] - (p1[1] - p0[1]) * d1[0]) / cross
        q = p0 + d0 * t
        out.append(q if np.hypot(*(q - p[i])) < 9 else p[i])
    out = np.array(out)
    return out[np.hypot(*(out - np.roll(out, 1, axis=0)).T) > .5]


def shape(loop, theta, eps, keep_area=30, do_snap=True):
    p = rdp(loop, eps)
    if len(p) < 3:
        return None
    if do_snap:
        p = snap(p, theta)
    if len(p) < 3 or abs(area_of(p)) < keep_area:
        return None
    return p


def chaikin(points, rounds=2):
    p = np.asarray(points)
    for _ in range(rounds):
        q = np.roll(p, -1, axis=0)
        p = np.column_stack([np.ravel(np.column_stack([p[:, 0] * .75 + q[:, 0] * .25, p[:, 0] * .25 + q[:, 0] * .75])), np.ravel(np.column_stack([p[:, 1] * .75 + q[:, 1] * .25, p[:, 1] * .25 + q[:, 1] * .75]))])
    return p


def out_shape(kind, grid, mask, theta, eps, round_corners=0, **more):
    items = []
    for outer, holes in grid.loops(mask):
        poly = shape(outer, theta, eps, keep_area=60)
        if poly is None:
            continue
        hs = [h for h in (shape(h, theta, eps, keep_area=60) for h in holes) if h is not None]
        if round_corners:
            poly, hs = chaikin(poly, round_corners), [chaikin(h, round_corners) for h in hs]
        item = dict(kind=kind, polygon=poly.round(1).tolist(), **more)
        if hs:
            item['holes'] = [h.round(1).tolist() for h in hs]
        items.append(item)
    return items


def min_rect(points):
    """Smallest rectangle around the points: centre, long side, short side, angle of the long side in degrees."""
    p = np.asarray(points)
    best = None
    for deg in np.arange(0, 90, 1.0):
        r = math.radians(deg)
        u, v = p @ [math.cos(r), math.sin(r)], p @ [-math.sin(r), math.cos(r)]
        w, h = u.max() - u.min(), v.max() - v.min()
        if best is None or w * h < best[0]:
            best = (w * h, deg, (u.max() + u.min()) / 2, (v.max() + v.min()) / 2, w, h)
    _, deg, cu, cv, w, h = best
    r = math.radians(deg)
    cx, cy = cu * math.cos(r) - cv * math.sin(r), cu * math.sin(r) + cv * math.cos(r)
    return (cx, cy, w, h, deg) if w >= h else (cx, cy, h, w, deg + 90)


def rect_polygon(cx, cy, w, h, deg):
    r = math.radians(deg)
    c, s = math.cos(r), math.sin(r)
    return [[cx + x * c - y * s, cy + x * s + y * c] for x, y in ((-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2))]


def building_outline(data):
    scene = sorted(glob.glob(os.path.join(data, 'scene', '*scene-architecture.json')))
    line = json.load(open(scene[-1], encoding='utf-8')).get('outside_line') if scene else None
    return line or json.load(open(os.path.join(data, 'building.json'), encoding='utf-8'))['outside_line']


def clean(data):
    site_file = sorted(f for f in glob.glob(os.path.join(data, 'site', '*-site.json')) if not f.endswith('clean-site.json'))[-1]
    site = json.load(open(site_file, encoding='utf-8'))
    parts = site['site']
    by = lambda *kinds: [s['polygon'] for s in parts if s['kind'] in kinds and 'polygon' in s]
    neighbors = site.get('neighbors', [])
    outline = building_outline(data)
    grid = Grid([outline], margin=AREA_MARGIN_FT + 40)
    area = disk(grid.raster([outline]), AREA_MARGIN_FT, True)
    theta = grid_angle(by('drive', 'parking', 'sidewalk')) if by('drive', 'parking') else 0.
    buildings = grid.raster([n['polygon'] for n in neighbors])
    out = []

    # ---- streets and drives that reach the area: one smooth shape with a curb edge around it
    paved_polys = by('drive', 'parking')
    paved = smooth_mask(grid.raster(paved_polys), 9.0, 7.5) & ~disk(buildings, 1.5, True) & area if paved_polys else np.zeros((grid.h, grid.w), bool)
    if paved.any():
        out += out_shape('street edge', grid, disk(paved, 1.1, True) & area, theta, 4.0, 2)
        out += out_shape('street', grid, paved, theta, 4.0, 2)

    # ---- sidewalks next to the curbs, not on the street
    walks = by('sidewalk')
    if walks:
        walk = smooth_mask(grid.raster(walks), 1.8, 1.4) & ~disk(paved, 1.3, True) & ~disk(buildings, 1, True) & area
        out += [w for w in out_shape('sidewalk', grid, ndimage.binary_opening(walk, iterations=1), theta, 1.0) if abs(area_of(w['polygon'])) > 150]

    # ---- the plaza next to the building, if the site file has one
    for s in (s for s in parts if s['kind'] == 'pavement' and 'polygon' in s):
        p = smooth_mask(grid.raster([s['polygon']]), 4, 4) & area
        for outer, holes in grid.loops(p):
            poly = rdp(outer, 1.5)
            if len(poly) >= 3:
                out.append(dict(kind='pavement', polygon=np.round(chaikin(poly, 2), 1).tolist()))

    # ---- trees inside the area, not on streets or inside buildings; crowns kept at a sensible size
    trees = []
    for s in parts:
        if s['kind'] != 'tree':
            continue
        ix, iy = int((s['at'][0] - grid.x0) / RES), int((s['at'][1] - grid.y0) / RES)
        if not (0 <= ix < grid.w and 0 <= iy < grid.h) or not area[iy, ix] or paved[iy, ix] or buildings[iy, ix]:
            continue
        trees.append({'kind': 'tree', 'at': [round(s['at'][0], 1), round(s['at'][1], 1)], 'size_ft': round(min(max(float(np.ravel([s.get('size_ft') or 14])[0]), 8), 45), 1), 'height_ft': round(min(max(s.get('height_ft') or 18, 8), 70), 1), 'type': s.get('type')})

    # ---- the one neighbor building that stands next to the building: a plain block
    houses = []
    near = ndimage.distance_transform_edt(~grid.raster([outline])) * RES
    def gap(n):
        raster = grid.raster([n['polygon']])
        return float(near[raster].min()) if raster.any() else 1e9
    beside = [n for n in neighbors if gap(n) <= NEIGHBOR_MAX_GAP_FT]
    for n in sorted(beside, key=gap)[:1]:
        p = np.asarray(n['polygon'])
        cx, cy, w, h, deg = min_rect(p)
        fit = abs(area_of(p)) / (w * h)
        roof = n.get('roof') or 'flat'
        house = {k: n[k] for k in ('height_ft', 'wall', 'wall_color', 'roof_color') if n.get(k) is not None}
        if roof != 'flat' and fit >= .7 and h <= 70:
            house.update(polygon=np.round(rect_polygon(cx, cy, w, h, deg), 1).tolist(), roof=roof, rect=[float(round(cx, 1)), float(round(cy, 1)), float(round(w, 1)), float(round(h, 1)), float(round(deg, 1))])
        else:
            q = shape(p, deg, 2.0, keep_area=100) if fit < .95 else np.array(rect_polygon(cx, cy, w, h, deg))
            house.update(polygon=np.round(q if q is not None else p, 1).tolist(), roof='flat')
        houses.append(house)
    return {'made': '2026-12-29', 'from': os.path.basename(site_file), 'note': 'Outlines redrawn from the traced site file, cut to the outline of the building plus area_margin_ft. Places and sizes are the traced ones.',
            'area_margin_ft': AREA_MARGIN_FT, 'site': out, 'trees': trees, 'neighbors': houses}


if __name__ == '__main__':
    data = sys.argv[1]
    result = clean(data)
    path = os.path.join(sys.argv[2] if len(sys.argv) > 2 else os.path.join(data, 'site'), OUT_NAME)
    json.dump(result, open(path, 'w', encoding='utf-8'), separators=(',', ':'))
    print('written', path, '%.0f KB' % (os.path.getsize(path) / 1e3), {k: sum(1 for s in result['site'] if s['kind'] == k) for k in sorted({s['kind'] for s in result['site']})}, 'trees', len(result['trees']), 'neighbors', len(result['neighbors']))
