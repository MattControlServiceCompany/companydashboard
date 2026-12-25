#!/usr/bin/env python
"""
Zone geometry of one building from the WebCTRL floor plan graphics inside a full backup zip.

Usage : python extract_floorplans.py <backup.zip> <pack folder> <building-config.json> <out folder>
Reads : views/graphics/<name>.view of the zip (each is a zip: source.cjv = the page as XML). Read as streams, nothing extracted.
        A floor plan page holds one "color-map" whose regions are polygons, each with expression="#unit ref": the zone of that
        unit, drawn by the person who built the graphic. So zone -> unit is read, not guessed.
Writes: <out>/zones.json     every polygon: unit ref, view, label text, points in view pixels and in feet (building frame)
        <out>/views.json     per view: north arrow, rotation, scale and shift into the key plan, fit quality
        <out>/footprint.npy  the building mask of the key plan (1 = building), with its scale in views.json
Method:
  1. Each view has a north arrow picture (north.gif, east.gif, west.gif, south.gif): the view is turned so that north is up.
  2. The key plan view (config "key_plan_view") shows all areas in one picture. Each area plan is placed on it by the scale
     and shift that give the best overlap of the zone shapes (magenta) of the two pictures (search over scale, FFT over shift).
  3. Feet per key plan pixel = sqrt(gross area of the site record / building pixels of the key plan). The floor plan
     graphics print no scale. This rests on config "floors_in_gross_area" (default 1).
Frame of the result: x = east, y = north, feet, origin at the south-west corner of the key plan picture.
"""
import sys, os, io, re, json, zipfile, math
import defusedxml.ElementTree as ET      # the file comes from a backup = untrusted data
import defusedxml
import numpy as np
from PIL import Image, ImageDraw
from scipy.signal import fftconvolve
from scipy import ndimage

NS = '{http://www.controlj.com/cjv2.0}'
SUPER = 4  # the key plan is worked on at 4 times its pixel size


def view_xml(z, name):
    b = z.read('views/graphics/%s.view' % name)
    v = zipfile.ZipFile(io.BytesIO(b))
    x = v.read('source.cjv')
    try:
        return v, ET.fromstring(x, forbid_dtd=True)      # refused by the parser itself, in each text encoding
    except defusedxml.DefusedXmlException:
        raise SystemExit('STOP: %s holds a DOCTYPE or ENTITY declaration; it is not parsed' % name)


def main_map(root):
    """The color-map with the most regions = the floor plan. Returns (color-map element, its page region element)."""
    parent = {c: p for p in root.iter() for c in p}
    best = None
    for cm in root.iter(NS + 'color-map'):
        n = len(list(cm.iter(NS + 'map-navigation-region')))
        if best is None or n > best[0]:
            best = (n, cm)
    return best[1], parent[best[1]]


def regions(cm):
    labels = {}
    for l in cm.iter(NS + 'map-link'):
        t = ' '.join(''.join(l.itertext()).split())
        labels.setdefault(l.get('link-group'), []).append(t)
    out = []
    for r in cm.iter(NS + 'map-navigation-region'):
        pts = [(int(p.get('x-position')), int(p.get('y-position'))) for p in r.iter(NS + 'map-navigation-point')]
        out.append({'ref': r.get('expression') or '', 'group': r.get('link-group'), 'label': ' / '.join(labels.get(r.get('link-group'), [])), 'points': pts})
    return out


def north_of(xml_text):
    m = re.search(r'(north|east|south|west)\.gif', xml_text)
    return m.group(1) if m else None


def to_north_up(pts, north):
    """View pixels (x right, y down) -> the same shape with north up (x east, y south)."""
    if north == 'north':
        return [(x, y) for x, y in pts]
    if north == 'east':   # north points right: east is down
        return [(y, -x) for x, y in pts]
    if north == 'west':   # north points left: east is up
        return [(-y, x) for x, y in pts]
    if north == 'south':
        return [(-x, -y) for x, y in pts]
    raise ValueError('north arrow %r' % north)


def poly_area(p):
    return abs(sum(p[i][0] * p[(i + 1) % len(p)][1] - p[(i + 1) % len(p)][0] * p[i][1] for i in range(len(p)))) / 2.0


def raster(polys, scale, pad=2):
    """Union mask of polygons (already north up), at `scale` mask pixels per source unit. Returns mask, x0, y0 (source units of pixel 0)."""
    xs = [x for p in polys for x, y in p]
    ys = [y for p in polys for x, y in p]
    x0, y0 = min(xs), min(ys)
    w = int(math.ceil((max(xs) - x0) * scale)) + 2 * pad + 1
    h = int(math.ceil((max(ys) - y0) * scale)) + 2 * pad + 1
    im = Image.new('L', (w, h), 0)
    d = ImageDraw.Draw(im)
    for p in polys:
        d.polygon([((x - x0) * scale + pad, (y - y0) * scale + pad) for x, y in p], fill=1)
    return np.array(im, dtype=np.float32), x0 - pad / scale, y0 - pad / scale


def main():
    zpath, pack, cfgpath, out = sys.argv[1:5]
    cfg = json.load(open(cfgpath, encoding='utf-8'))
    os.makedirs(out, exist_ok=True)
    z = zipfile.ZipFile(zpath)
    units = {}
    with open(os.path.join(pack, 'units.jsonl'), encoding='utf-8') as f:
        next(f)
        for line in f:
            u = json.loads(line)
            if u.get('building') == cfg['pack_building']:
                units[u['ref']] = u

    # ---- key plan
    kv, kroot = view_xml(z, cfg['key_plan_view'])
    kcm, _ = main_map(kroot)
    knorth = north_of(kv.read('source.cjv').decode('utf-8', 'replace'))
    if knorth != 'north':
        raise SystemExit('STOP: the key plan view has north arrow %r; this tool needs north up there' % knorth)
    src = kcm.find(NS + 'map-source-image')
    kim = Image.open(io.BytesIO(kv.read(src.get('embedded-path')))).convert('RGB')
    ka = np.array(kim).astype(int)
    drawn = (ka.sum(axis=2) > 60)                                           # every pixel that is not the black page
    # the rooms of the picture are separated by black lines: close them and fill the holes, so that the mask is the
    # whole building inside its outline (the gross area holds the walls)
    building = ndimage.binary_fill_holes(ndimage.binary_closing(np.pad(drawn, 2), structure=np.ones((3, 3), dtype=bool)))[2:-2, 2:-2]
    # the zone shapes of the key plan: the "variable color" layer of the map (one index colour per zone, clear elsewhere)
    magenta = np.zeros(building.shape, dtype=bool)
    for mi in kcm.iter(NS + 'map-image'):
        if 'variable_color' in (mi.get('embedded-path') or ''):
            layer = np.array(Image.open(io.BytesIO(kv.read(mi.get('embedded-path')))).convert('RGBA'))[:, :, 3] > 0
            ox, oy = int(mi.get('x-position')), int(mi.get('y-position'))
            hh = min(layer.shape[0], magenta.shape[0] - oy)
            ww = min(layer.shape[1], magenta.shape[1] - ox)
            magenta[oy:oy + hh, ox:ox + ww] |= layer[:hh, :ww]
    if not magenta.any():
        raise SystemExit('STOP: the key plan view has no zone colour layer')
    kregs = {r['ref']: r for r in regions(kcm)}
    KH, KW = building.shape
    big_mag = np.kron(magenta.astype(np.float32), np.ones((SUPER, SUPER), dtype=np.float32))

    floors = float(cfg.get('floors_in_gross_area', 1))
    ft_per_kpx = math.sqrt(cfg['gross_area_ft2'] / floors / building.sum())

    views = {}
    zones = []
    for name, area_ref in cfg['area_views'].items():
        v, root = view_xml(z, name)
        text = v.read('source.cjv').decode('utf-8', 'replace')
        north = north_of(text)
        cm, _ = main_map(root)
        regs = [r for r in regions(cm) if len(r['points']) >= 3]
        up = [to_north_up(r['points'], north) for r in regs]
        # the part of the key plan where this area can be: its click outline there, grown by 6 pixels
        k = kregs.get(area_ref)
        allow = Image.new('L', (KW * SUPER, KH * SUPER), 0)
        if k:
            ImageDraw.Draw(allow).polygon([(x * SUPER, y * SUPER) for x, y in k['points']], fill=1)
        allow = np.array(allow, dtype=np.float32)
        if k:
            g = 6 * SUPER
            allow = (fftconvolve(allow, np.ones((2 * g + 1, 2 * g + 1), dtype=np.float32), mode='same') > 0.5).astype(np.float32)
        else:
            allow[:] = 1
        target = big_mag * allow
        best = None
        tried = []
        src_area = sum(poly_area(p) for p in up)
        s_guess = math.sqrt(max(target.sum(), 1.0) / src_area)             # mask pixels per view pixel, from the areas
        for s in np.arange(s_guess * 0.75, s_guess * 1.30, s_guess * 0.004):
            m, x0, y0 = raster(up, s)
            if m.shape[0] > target.shape[0] or m.shape[1] > target.shape[1]:
                continue
            c = fftconvolve(target, m[::-1, ::-1], mode='valid')
            iy, ix = np.unravel_index(np.argmax(c), c.shape)
            ov = float(c[iy, ix])
            iou = float(ov / (m.sum() + target.sum() - ov))
            tried.append((float(s), iou))
            if best is None or iou > best['iou']:
                best = {'iou': iou, 's': float(s), 'ix': int(ix), 'iy': int(iy), 'x0': float(x0), 'y0': float(y0), 'cover': float(ov / m.sum())}
        # north-up view unit (u, w) -> key plan pixel: kx = (u - x0) * s + ix) / SUPER
        s = best['s']
        ax = (best['ix'] - best['x0'] * s) / SUPER
        ay = (best['iy'] - best['y0'] * s) / SUPER
        k_per_v = s / SUPER
        views[name] = {'area_ref': area_ref, 'north_arrow': north, 'key_plan_pixels_per_view_pixel': k_per_v, 'feet_per_view_pixel': k_per_v * ft_per_kpx,
                       'shift_key_plan_pixels': [ax, ay], 'overlap_iou': best['iou'], 'share_of_zone_shape_on_key_plan_zone_colour': best['cover'],
                       'regions': len(regs), 'regions_without_unit': sum(1 for r in regs if not r['ref'])}
        for r, p in zip(regs, up):
            ft = [((x * k_per_v + ax) * ft_per_kpx, (KH - (y * k_per_v + ay)) * ft_per_kpx) for x, y in p]
            u = units.get(r['ref'])
            zones.append({'unit_ref': r['ref'], 'in_pack': u is not None, 'unit_name': u['name'] if u else '', 'area': (u['path'][2] if u and len(u['path']) > 2 else ''),
                          'view': name, 'label': r['label'], 'points_view_px': r['points'], 'points_ft': [[round(a, 2), round(b, 2)] for a, b in ft],
                          'area_ft2': round(poly_area(ft), 1)})
    np.save(os.path.join(out, 'footprint.npy'), building.astype(np.uint8))
    np.save(os.path.join(out, 'footprint-zone-colour.npy'), magenta.astype(np.uint8))
    info = {'key_plan_view': cfg['key_plan_view'], 'key_plan_size_px': [KW, KH], 'building_pixels': int(building.sum()), 'drawn_pixels_before_fill': int(drawn.sum()), 'zone_colour_pixels': int(magenta.sum()),
            'gross_area_ft2': cfg['gross_area_ft2'], 'floors_in_gross_area': floors, 'feet_per_key_plan_pixel': ft_per_kpx,
            'frame': 'x east, y north, feet; origin = south-west corner of the key plan picture', 'views': views,
            'key_plan_outlines': {r: [[round(x * ft_per_kpx, 2), round((KH - y) * ft_per_kpx, 2)] for x, y in k['points']] for r, k in kregs.items()}}
    json.dump(info, open(os.path.join(out, 'views.json'), 'w', encoding='utf-8'), indent=1)
    json.dump(zones, open(os.path.join(out, 'zones.json'), 'w', encoding='utf-8'), indent=0)
    print('feet per key plan pixel %.4f (building pixels %d, gross area %s ft2, floors %s)' % (ft_per_kpx, building.sum(), cfg['gross_area_ft2'], floors))
    for n, v in views.items():
        print('%-26s north %-5s  %.4f ft per view pixel  overlap %.3f  on zone colour %.3f  regions %d' % (n, v['north_arrow'], v['feet_per_view_pixel'], v['overlap_iou'], v['share_of_zone_shape_on_key_plan_zone_colour'], v['regions']))
    refs = set(zz['unit_ref'] for zz in zones)
    print('polygons %d, units with a polygon %d, polygon area %.0f ft2' % (len(zones), len(refs), sum(zz['area_ft2'] for zz in zones)))


if __name__ == '__main__':
    main()
