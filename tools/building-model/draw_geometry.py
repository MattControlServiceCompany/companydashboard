"""Check picture of the zone geometry: the key plan graphic of WebCTRL beside the zones placed in feet.
Usage: python draw_geometry.py <geometry folder> <key plan picture png> <out png>"""
import sys, os, json
import numpy as np
from PIL import Image, ImageDraw, ImageFont

geo, keypng, out = sys.argv[1:4]
zones = json.load(open(os.path.join(geo, 'zones.json'), encoding='utf-8'))
info = json.load(open(os.path.join(geo, 'views.json'), encoding='utf-8'))
fp = np.load(os.path.join(geo, 'footprint.npy'))
zc = np.load(os.path.join(geo, 'footprint-zone-colour.npy'))
f = info['feet_per_key_plan_pixel']
KH, KW = fp.shape
S = 3.2  # picture pixels per key plan pixel
W, H = int(KW * S), int(KH * S)
im = Image.new('RGB', (W + 560, H + 110), (255, 255, 255))
base = np.full((KH, KW, 3), 255, dtype=np.uint8)
base[fp > 0] = (205, 205, 200)
base[zc > 0] = (236, 222, 236)
im.paste(Image.fromarray(base).resize((W, H), Image.NEAREST), (540, 60))
d = ImageDraw.Draw(im)
try:
    font = ImageFont.truetype('arial.ttf', 13); small = ImageFont.truetype('arial.ttf', 9); big = ImageFont.truetype('arial.ttf', 17)
except Exception:
    font = small = big = ImageFont.load_default()
PALETTE = [(31, 119, 180), (214, 96, 30), (44, 140, 60), (140, 80, 170), (170, 40, 60)]
views = list(dict.fromkeys(z['view'] for z in zones))
cols = {v: PALETTE[i % len(PALETTE)] for i, v in enumerate(views)}
def px(p):
    return (540 + p[0] / f * S, 60 + (KH - p[1] / f) * S)
for z in zones:
    c = cols.get(z['view'], (0, 0, 0))
    pts = [px(p) for p in z['points_ft']]
    d.polygon(pts, outline=c)
    d.line(pts + [pts[0]], fill=c, width=1)
seen = set()
for z in sorted(zones, key=lambda z: -z['area_ft2']):
    if z['unit_ref'] in seen:
        continue
    seen.add(z['unit_ref'])
    pts = [px(p) for p in z['points_ft']]
    cx = sum(p[0] for p in pts) / len(pts); cy = sum(p[1] for p in pts) / len(pts)
    tag = z['unit_name'].split(' - ')[-1] if z['unit_name'] else z['unit_ref']
    d.text((cx - 3 * len(tag), cy - 5), tag, fill=(20, 20, 20), font=small)
key = Image.open(keypng).convert('RGB').crop((300, 225, 700, 560))
key = key.resize((520, int(520 * key.height / key.width)))
im.paste(key, (10, 60))
d.text((10, 10), 'WebCTRL key plan graphic (source)', fill=(20, 20, 20), font=big)
d.text((540, 10), 'Zones placed in feet (north up). Grey = building of the key plan, light = its zone colour', fill=(20, 20, 20), font=big)
d.text((540, 34), 'Lines = zone polygons of the five area graphics; text = box tag', fill=(20, 20, 20), font=font)
x = 10
for n, c in cols.items():
    d.rectangle((x, H + 78, x + 14, H + 92), fill=c)
    d.text((x + 20, H + 77), n.replace('_', ' '), fill=(20, 20, 20), font=font)
    x += 210
# scale bar of 100 feet
bx = 540 + 10
d.line((bx, H + 72, bx + 100 / f * S, H + 72), fill=(0, 0, 0), width=3)
d.text((bx + 100 / f * S + 8, H + 64), '100 feet', fill=(20, 20, 20), font=font)
im.save(out)
print(out, im.size)
