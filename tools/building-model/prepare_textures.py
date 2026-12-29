#!/usr/bin/env python
"""
Makes the small photo textures of the 3D page from the CC0 packs of ambientCG (one time; the results are in the folder "textures").

Usage : python prepare_textures.py <folder with the unpacked packs> <sky picture>
Each color picture is divided by its own average (linear values, average becomes 0.35). The page multiplies it by the real color of the part,
so the wall or floor keeps exactly the color of the building description. Sizes in feet are in textures.json.
"""
import sys, os, json, math, random
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

PACKS, SKY = sys.argv[1], sys.argv[2]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'textures')
LEVEL = .35
to_linear = lambda a: np.where(a <= .04045, a / 12.92, ((a + .055) / 1.055) ** 2.4)
to_screen = lambda a: np.where(a <= .0031308, a * 12.92, 1.055 * np.clip(a, 0, None) ** (1 / 2.4) - .055)
# name: pack, size in feet (width, height), pixels, share of the photo's own color that stays (rest is gray), strength of the bumps in the page
PHOTOS = {'brick': ('Bricks101', (5.33, 5.33), (1024, 1024), 1, 1), 'grass': ('Grass004', (4.6, 4.6), (768, 768), 1, 1), 'asphalt': ('Asphalt031', (7, 7), (512, 512), .3, .8), 'concrete': ('Concrete034', (3.6, 1.8), (512, 256), .3, .5),
          'carpet': ('Carpet016', (5.6, 5.6), (512, 512), .4, .8), 'fabric': ('Fabric061', (1.3, 1.3), (384, 384), .3, .8), 'wood': ('Wood094', (3.3, 3.3), (512, 512), 1, .5), 'woodfloor': ('WoodFloor062', (6, 6), (768, 768), 1, .6), 'gravel': ('Gravel023', (5, 5), (512, 512), .6, 1), 'bark': ('Bark012', (3, 3), (384, 384), .8, 1)}


def even_out(a, blur):                                                            # large light and dark spots would show as a pattern on a big area
    small = np.stack([ndimage.uniform_filter(a[..., c], blur, mode='wrap') for c in range(3)], -1)
    return a / np.maximum(small, 1e-4) * a.mean((0, 1))


def main():
    os.makedirs(OUT, exist_ok=True)
    facts = {}
    for name, (pack, feet, pixels, own_color, bumps) in PHOTOS.items():
        read = lambda kind: Image.open(os.path.join(PACKS, pack, f'{pack}_1K-JPG_{kind}.jpg')).convert('RGB').resize(pixels, Image.LANCZOS)
        a = to_linear(np.asarray(read('Color'), float) / 255)
        if name in ('grass', 'asphalt', 'gravel', 'carpet'): a = even_out(a, pixels[0] // 5)
        if name == 'brick': a = np.minimum(a, np.median(a, (0, 1)) * 1.7)          # the joints of the photo are very white
        a = a / a.mean((0, 1)); gray = a.mean(-1, keepdims=True); a = (gray + (a - gray) * own_color) * LEVEL
        Image.fromarray((to_screen(np.clip(a, 0, 1)) * 255).round().astype('uint8')).save(os.path.join(OUT, name + '.jpg'), quality=80, optimize=True)
        read('NormalGL').save(os.path.join(OUT, name + '-bumps.jpg'), quality=82, optimize=True)
        facts[name] = {'feet': feet, 'bumps': bumps, 'source': f'ambientCG {pack} (CC0)'}
    # leaves: many small leaves of the photo in one picture, for the crown of a tree
    pack = 'LeafSet024'; color = Image.open(os.path.join(PACKS, pack, pack + '_1K-JPG_Color.jpg')).convert('RGB'); mask = Image.open(os.path.join(PACKS, pack, pack + '_1K-JPG_Opacity.jpg')).convert('L')
    marks, n = ndimage.label(np.asarray(mask) > 128); leaves = []
    for box in ndimage.find_objects(marks):
        y, x = box
        if (y.stop - y.start) * (x.stop - x.start) > 9000:
            leaf = color.crop((x.start, y.start, x.stop, y.stop)); leaf.putalpha(mask.crop((x.start, y.start, x.stop, y.stop))); leaves.append(leaf)
    dice = random.Random(4); sheet = Image.new('RGBA', (512, 512), (70, 96, 40, 0))
    for i in range(330):
        r, turn = 232 * math.sqrt(dice.random()), dice.random() * 6.283; leaf = dice.choice(leaves); size = dice.uniform(30, 50); leaf = leaf.resize((max(1, int(leaf.width * size / max(leaf.size))), int(leaf.height * size / max(leaf.size))), Image.LANCZOS).rotate(dice.random() * 360, expand=True, resample=Image.BICUBIC)
        shade = dice.uniform(.55, 1.1); bands = leaf.split(); leaf = Image.merge('RGBA', [b.point(lambda v: min(255, int(v * shade))) for b in bands[:3]] + [bands[3]])
        sheet.alpha_composite(leaf, (int(max(0, min(512 - leaf.width, 256 + r * math.cos(turn) - leaf.width / 2))), int(max(0, min(512 - leaf.height, 256 + r * math.sin(turn) - leaf.height / 2)))))
    a = np.asarray(sheet, float) / 255; seen = a[..., 3] > .5; lin = to_linear(a[..., :3]); lin = lin / lin[seen].mean(0) * LEVEL; lin[a[..., 3] < .02] = LEVEL
    Image.fromarray((np.dstack([to_screen(np.clip(lin, 0, 1)), a[..., 3]]) * 255).round().astype('uint8'), 'RGBA').save(os.path.join(OUT, 'leaves.webp'), quality=78, method=6)
    # a tuft of long grass, drawn blade by blade
    pen_size = 512; tuft = Image.new('RGBA', (pen_size, pen_size), (150, 140, 90, 0)); pen = ImageDraw.Draw(tuft)
    for i in range(150):
        x0 = 256 + dice.gauss(0, 34); lean = dice.gauss(0, 95); tall = dice.uniform(230, 490); g = dice.uniform(.6, 1.15); tone = tuple(int(min(255, c * g)) for c in dice.choice([(168, 160, 104), (142, 148, 82), (186, 172, 120)])); last = None
        for k in range(13):
            t = k / 12; x, y = x0 + lean * t * t, 511 - tall * t * (1 - .12 * t); w = 3.4 * (1 - t) + .8
            if last: pen.line([last, (x, y)], fill=tone + (255,), width=max(1, round(w)))
            last = (x, y)
    a = np.asarray(tuft.resize((256, 256), Image.LANCZOS), float) / 255; seen = a[..., 3] > .5; lin = to_linear(a[..., :3]); lin = lin / lin[seen].mean(0) * LEVEL
    Image.fromarray((np.dstack([to_screen(np.clip(lin, 0, 1)), a[..., 3]]) * 255).round().astype('uint8'), 'RGBA').save(os.path.join(OUT, 'tuft.webp'), quality=80, method=6)
    # sky: the upper half; the sun of the photo is at a known direction, the page turns the picture to the calculated sun
    sky = Image.open(SKY).convert('RGB'); a = np.asarray(sky.resize((1024, 512)).convert('L'), float); y, x = np.unravel_index(a.argmax(), a.shape)
    sky.crop((0, 0, sky.width, sky.height // 2)).save(os.path.join(OUT, 'sky.jpg'), quality=76, optimize=True)
    facts['sky'] = {'sun_at': round(float(x) / 1024, 4), 'sun_up_deg': round(90 - float(y) / 512 * 180, 1), 'source': 'ambientCG ' + os.path.basename(SKY).split('_')[0] + ' (CC0)'}
    facts['leaves'] = {'source': 'ambientCG LeafSet024 (CC0)'}; facts['tuft'] = {'source': 'drawn by prepare_textures.py'}; facts['level'] = LEVEL
    json.dump(facts, open(os.path.join(OUT, 'textures.json'), 'w', encoding='utf-8', newline='\n'), indent=1)
    print(sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT)) // 1024, 'KB', {f: os.path.getsize(os.path.join(OUT, f)) // 1024 for f in sorted(os.listdir(OUT))})


main()
