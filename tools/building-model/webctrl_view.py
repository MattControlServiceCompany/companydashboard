#!/usr/bin/env python
"""
Reads one WebCTRL graphic page (a .view file of a backup) and writes what a page needs to draw it again: the pictures and, for each colored zone, its unit, its exact pixel mask,
its outline, its label and the place of the label. No name of a building is in this file.

A .view file is a zip. source.cjv inside it is XML:
  color-map            one floor picture; its map-source-image is the drawing (background), its map-image the walls on top (foreground)
  map-association      one zone: expression = the reference of the unit that serves it, property = the value that gives its color, map-mask = the pixels of the zone
  map-navigation-region  the outline of the zone (points)
  map-link             the label of a zone (inline-text) and its place
map-mask is column by column (a column is `height` bits), 30 bits in each number, the lowest bit first; the end zeros are left out.

Usage:  python -I webctrl_view.py <backup zip> <member name of the .view> <out json>
        python -I webctrl_view.py --units <backup zip> <out json> <member>=<kind:vrf | ref:#unit_ref> ...    (the unit pages: read_unit_page)
        python -I webctrl_view.py --selftest
Output: { "name", "size": [w, h], "maps": [ { "offset", "size", "background", "foreground", "zones": [ { "unit", "property", "box", "mask", "outline", "label", "label_box" } ] } ] }
        pictures are PNG data addresses. The backup is untrusted data: member names are checked, nothing is run, no file other than <out json> is written.
"""
import sys, io, re, json, base64, zipfile
from defusedxml import ElementTree as ET

SAFE_NAME = re.compile(r'[\w ./@-]+')


def local(tag):
    return tag.rsplit('}', 1)[-1]


def kids(node, name):
    return [c for c in node if local(c.tag) == name]


def find_all(node, name):
    return [e for e in node.iter() if local(e.tag) == name]


def mask_pixels(box, text):
    """Rows of 0 and 1 for a map-mask: width columns of height bits, 30 bits in each number, lowest bit first."""
    x, y, w, h = box
    numbers = [int(t) for t in text.split(',') if t.strip()]
    rows = [[0] * w for _ in range(h)]
    for c in range(w):
        for r in range(h):
            i = c * h + r
            k = i // 30
            if k < len(numbers) and (numbers[k] >> (i % 30)) & 1:
                rows[r][c] = 1
    return rows


def png_address(data):
    return 'data:image/png;base64,' + base64.b64encode(data).decode()


def mask_png(rows):
    """Black and white picture of a mask (white = the zone), as PNG bytes. Pillow is needed."""
    from PIL import Image
    h, w = len(rows), len(rows[0])
    image = Image.new('L', (w, h))
    image.putdata([255 if v else 0 for row in rows for v in row])
    out = io.BytesIO()
    image.save(out, 'PNG', optimize=True)
    return out.getvalue()


def member(archive, name):
    if not SAFE_NAME.fullmatch(name) or '..' in name or name not in archive.namelist():
        return None
    return archive.read(name)


def read_view(view_bytes, name=''):
    archive = zipfile.ZipFile(io.BytesIO(view_bytes))
    root = ET.fromstring(archive.read('source.cjv'))
    out = {'name': name, 'maps': [], 'links': []}
    target = find_all(root, 'target-resolution')
    if target:
        out['size'] = [int(target[0].get('width')), int(target[0].get('height'))]
    for link in find_all(root, 'link'):
        if link.get('type') == 'navigation':
            out['links'].append(link.get('path'))
    parents = {c: p for p in root.iter() for c in p}
    for color_map in find_all(root, 'color-map'):
        associations = find_all(color_map, 'map-association')
        if not associations:
            continue
        offset, node = [0, 0], color_map
        while node in parents:
            node = parents[node]
            if local(node.tag) == 'region':
                offset = [offset[0] + int(node.get('x-position', 0)), offset[1] + int(node.get('y-position', 0))]
        source = find_all(color_map, 'map-source-image')[0]
        images = find_all(color_map, 'map-image')
        picture = lambda n, path: None if n is None or member(archive, path) is None else png_address(member(archive, path))
        outlines = {r.get('link-group'): [[int(p.get('x-position')), int(p.get('y-position'))] for p in kids(r, 'map-navigation-point')] for r in find_all(color_map, 'map-navigation-region')}
        labels = {}
        for link in find_all(color_map, 'map-link'):
            text = ''.join(''.join(v.itertext()) for v in find_all(link, 'variant'))
            labels[link.get('link-group')] = {'text': text, 'box': [int(link.get(k, 0)) for k in ('x-position', 'y-position', 'width', 'height')]}
        zones = []
        for a in associations:
            mask = kids(a, 'map-mask')[0]
            box = [int(mask.get(k)) for k in ('x-position', 'y-position', 'width', 'height')]
            group = a.get('link-group')
            zones.append({'unit': a.get('expression'), 'property': a.get('property'), 'box': box, 'mask': png_address(mask_png(mask_pixels(box, mask.get('mask', '')))), 'outline': outlines.get(group, []),
                          'label': labels.get(group, {}).get('text', ''), 'label_box': labels.get(group, {}).get('box')})
        out['maps'].append({'offset': offset, 'size': [int(source.get('width')), int(source.get('height'))], 'background': picture(source, source.get('path')),
                            'foreground': picture(images[0], images[0].get('path')) if images else None, 'zones': zones})
    return out


# ---------- the page of one unit: pictures, texts and the places of the values (read_unit_page)
CONDITION_TERM = re.compile(r'\$([\w~./-]+?)/(present_value(?:\.value)?)\$')
CONDITION_SAFE = re.compile(r'[\sP\d()&|!=<>.truefals]*')


def text_of(node):
    variants = find_all(node, 'variant')
    english = [v for v in variants if (v.get('{http://www.w3.org/XML/1998/namespace}lang') or 'en') == 'en']
    return ''.join((english or variants[:1])[0].itertext()) if variants else ''


def style_table(root):
    return {s.get('id'): {'size': int(s.get('font-size', 12)), 'bold': s.get('bold') == 'true', 'italic': s.get('italic') == 'true', 'color': s.get('color', '#929292')} for s in find_all(root, 'style')}


def read_unit_page(view_bytes, name=''):
    """One graphic page of a unit as data. Elements: regions with x, y, w, h and items:
    image / sprite (a picture, or one frame of a picture sheet: the first frame), text, value (expr = the point of the unit that gives the number or state), table, box (a control that is not drawn).
    cond = the visibility rule of an item: { points: [names], rule: 'P0 && !P1', branch }; shown only when every point has a trend value. out['expressions'] lists every point name that a page needs.
    Never a value: values come from the trends, in the page of the site."""
    archive = zipfile.ZipFile(io.BytesIO(view_bytes))
    root = ET.fromstring(archive.read('source.cjv'))
    styles = style_table(root)
    size = find_all(root, 'target-resolution')
    out = {'name': name, 'size': [int(size[0].get('width')), int(size[0].get('height'))] if size else [1241, 935], 'images': {}, 'regions': [], 'expressions': [], 'not_drawn': []}
    conditions = {}
    for conditional in find_all(root, 'conditional'):
        points, counter = [], []
        def term(match):
            if match.group(1) not in points:
                points.append(match.group(1))
            return 'P%d' % points.index(match.group(1))
        rule = CONDITION_TERM.sub(term, conditional.get('expression', '')).replace('true', '1').replace('false', '0')
        ok = bool(CONDITION_SAFE.fullmatch(rule.replace('1', '').replace('0', '')))
        for branch in kids(conditional, 'true') + kids(conditional, 'false'):
            conditions[branch.get('id')] = {'points': points, 'rule': rule, 'branch': local(branch.tag) == 'true', 'ok': ok}
    wanted = set()

    def condition_of(node):
        found = conditions.get(node.get('conditional-idref')) if node.get('conditional-idref') else None
        if found:
            wanted.update(found['points'])
            return {'points': found['points'], 'rule': found['rule'], 'branch': found['branch'], 'ok': found['ok']}
        return None

    def image_key(path):
        if path not in out['images']:
            data = member(archive, path)
            if data is None:
                return None
            from PIL import Image
            width, height = Image.open(io.BytesIO(data)).size
            out['images'][path] = {'src': png_address(data), 'w': width, 'h': height}
        return path

    def style_of(node, fallback):
        return styles.get(node.get('style-idref')) or styles.get(fallback) or {'size': 12, 'bold': False, 'italic': False, 'color': '#929292'}

    def convert(node, fallback_style):
        tag, cond = local(node.tag), condition_of(node)
        base = {'cond': cond} if cond else {}
        if tag == 'image':
            key = image_key(node.get('path', ''))
            return dict(base, t='image', key=key, w=int(node.get('width', 0)), h=int(node.get('height', 0))) if key else None
        if tag == 'inline-text':
            return dict(base, t='text', text=text_of(node), s=style_of(node, fallback_style))
        if tag in ('number', 'text-toggle', 'duration', 'droplist', 'character-string'):
            kind = {'number': 'number', 'duration': 'number', 'text-toggle': 'state', 'droplist': 'state', 'character-string': 'name'}[tag]
            expression = node.get('expression', '')
            if expression and kind != 'name':
                wanted.add(expression)
            return dict(base, t='value', kind=kind, expr=expression, prop=node.get('property', ''), digits=int(node.get('maximum-right-digits', 0) or 0), scale=float(node.get('scaling-factor', 1) if re.fullmatch(r'-?[\d.]+', node.get('scaling-factor', '1')) else 1),
                        plus=node.get('show-plus') == 'true', s=style_of(node, fallback_style))
        if tag == 'extension':
            props = {p.get('name'): p for p in find_all(node, 'property')}
            picture = props.get('img_file')
            key = image_key(picture.get('embedded-path', '')) if picture is not None else None
            if not key:
                out['not_drawn'].append('picture control ' + node.get('id', ''))
                return None
            frames, default = int(props['frames'].get('value', 1)), int(props['default'].get('value', 1)) if 'default' in props else 1
            return dict(base, t='sprite', key=key, w=int(node.get('width', 0)), h=int(node.get('height', 0)), frames=frames, frame=max(default, 1) - 1)
        if tag == 'setpoint':
            out['not_drawn'].append('set point control ' + node.get('id', ''))
            return dict(base, t='box', w=int(node.get('width', 0)), h=int(node.get('height', 0)), text='Set point control of WebCTRL: not drawn')
        if tag == 'table':
            rows = []
            for row in kids(node, 'row'):
                cells = []
                for cell in kids(row, 'cell'):
                    flows = kids(cell, 'flow-layout')
                    flow = flows[0] if flows else None
                    items = [convert(c, flow.get('style-idref') if flow is not None else fallback_style) for c in (flow if flow is not None else [])]
                    cell_cond = condition_of(flow) if flow is not None else None
                    cells.append({'w': int(flow.get('width', 0)) if flow is not None else 0, 'align': cell.get('align', 'left'), 'cond': cell_cond, 'items': [i for i in items if i]})
                rows.append({'h': int(row.get('height', 20)), 'cond': condition_of(row), 'cells': cells})
            return dict(base, t='table', rows=rows)
        return None

    regions = []
    for region in find_all(root, 'region'):
        if not region.get('x-position'):
            continue
        items = [convert(c, region.get('style-idref')) for c in region]
        items = [i for i in items if i]
        if items:
            regions.append({'x': int(region.get('x-position')), 'y': int(region.get('y-position')), 'w': int(region.get('width', 0)), 'h': int(region.get('height', 0)), 'z': int(region.get('z-position', 0)), 'items': items})
    out['regions'] = sorted(regions, key=lambda r: r['z'])
    out['expressions'] = sorted(w for w in wanted if w)
    return out


def units_from_backup(zip_path, members):
    result = {}
    with zipfile.ZipFile(zip_path) as backup:
        for name in members:
            if not SAFE_NAME.fullmatch(name) or name not in backup.namelist():
                raise SystemExit('STOP: no such member: ' + name)
            result[name.rsplit('/', 1)[-1]] = read_unit_page(backup.read(name), name.rsplit('/', 1)[-1])
    return result


def from_backup(zip_path, member_name):
    with zipfile.ZipFile(zip_path) as backup:
        if not SAFE_NAME.fullmatch(member_name) or member_name not in backup.namelist():
            raise SystemExit('STOP: no such member: ' + member_name)
        return read_view(backup.read(member_name), member_name.rsplit('/', 1)[-1])


def selftest():
    """A made-up .view with one zone of 4 x 3 pixels, a hole in the middle column, and a label."""
    from PIL import Image
    w, h = 4, 3
    on = {(0, 0), (0, 1), (0, 2), (1, 0), (1, 2), (2, 0), (2, 1), (2, 2), (3, 1)}          # (column, row)
    bits = sum(1 << (c * h + r) for c, r in on)
    numbers = [(bits >> (30 * k)) & (2 ** 30 - 1) for k in range(-(-w * h // 30))]
    while numbers and numbers[-1] == 0:
        numbers.pop()
    pic = io.BytesIO(); Image.new('RGBA', (10, 8), (70, 70, 60, 255)).save(pic, 'PNG')
    xml = ('<view xmlns="http://www.controlj.com/cjv2.0"><attachment-info><target-resolution width="100" height="80"/></attachment-info><static-traits><link path="#next_floor" type="navigation" id="l1"/></static-traits>'
           '<screen><body><region x-position="5" y-position="6" width="10" height="8"><color-map id="m"><map-source-image x-position="0" y-position="0" width="10" height="8" path="resources/back.png">'
           '<map-association link-group="g1" expression="#unit_a" property="~color"><map-mask x-position="2" y-position="3" width="%d" height="%d" mask="%s"/></map-association>'
           '<map-image path="resources/front.png"><map-navigation-region link-group="g1" expression="#unit_a"><map-navigation-point x-position="2" y-position="3"/><map-navigation-point x-position="6" y-position="3"/><map-navigation-point x-position="6" y-position="6"/></map-navigation-region></map-image>'
           '</map-source-image><map-link link-group="g1" x-position="2" y-position="3" width="4" height="3"><inline-text><variant lang="en">012</variant></inline-text></map-link></color-map></region></body></screen></view>') % (w, h, ','.join(map(str, numbers)))
    data = io.BytesIO()
    with zipfile.ZipFile(data, 'w') as z:
        z.writestr('source.cjv', xml); z.writestr('resources/back.png', pic.getvalue()); z.writestr('resources/front.png', pic.getvalue())
    result = read_view(data.getvalue(), 'test.view')
    zone = result['maps'][0]['zones'][0]
    rows = mask_pixels(zone['box'], ','.join(map(str, numbers)))
    assert [(c, r) for r in range(h) for c in range(w) if rows[r][c]] and {(c, r) for r in range(h) for c in range(w) if rows[r][c]} == on, rows
    assert zone['unit'] == '#unit_a' and zone['label'] == '012' and zone['box'] == [2, 3, 4, 3] and len(zone['outline']) == 3, zone
    assert result['maps'][0]['offset'] == [5, 6] and result['maps'][0]['foreground'].startswith('data:image/png') and result['links'] == ['#next_floor'], result
    mask_image = Image.open(io.BytesIO(base64.b64decode(zone['mask'].split(',')[1])))
    assert mask_image.size == (4, 3) and mask_image.getpixel((1, 1)) == 0 and mask_image.getpixel((0, 1)) == 255
    # a made-up page of a unit: a picture, a text, a number with a point name, a condition with two points, a set point control that is not drawn
    pic2 = io.BytesIO(); Image.new('RGBA', (6, 4), (10, 20, 30, 255)).save(pic2, 'PNG')
    page = ('<view xmlns="http://www.controlj.com/cjv2.0"><attachment-info><target-resolution width="200" height="100"/></attachment-info>'
            '<conditional id="c1" expression="$fan_status/present_value$ &amp;&amp; !$alarm/present_value$"><true id="t1"/><false id="f1"/></conditional>'
            '<screen><body><region x-position="3" y-position="4" width="50" height="40" z-position="1">'
            '<image path="resources/unit.png" width="6" height="4"/><inline-text><variant lang="en">Supply air</variant></inline-text>'
            '<number expression="#sat_ani" maximum-right-digits="1" width="30" height="10"/>'
            '<image conditional-idref="t1" path="resources/unit.png" width="6" height="4"/><setpoint id="s1" width="20" height="10"/>'
            '</region></body></screen></view>')
    data = io.BytesIO()
    with zipfile.ZipFile(data, 'w') as z:
        z.writestr('source.cjv', page); z.writestr('resources/unit.png', pic2.getvalue())
    unit_page = read_unit_page(data.getvalue(), 'unit.view')
    kinds = [item['t'] for item in unit_page['regions'][0]['items']]
    assert unit_page['size'] == [200, 100] and kinds == ['image', 'text', 'value', 'image', 'box'], (unit_page['size'], kinds)
    assert unit_page['regions'][0]['items'][2]['expr'] == '#sat_ani' and unit_page['regions'][0]['items'][3]['cond']['points'] == ['fan_status', 'alarm'], unit_page['regions'][0]['items']
    assert unit_page['expressions'] == ['#sat_ani', 'alarm', 'fan_status'] and unit_page['regions'][0]['items'][3]['cond']['rule'] == 'P0 && !P1' and unit_page['not_drawn'] == ['set point control s1'], (unit_page['expressions'], unit_page['not_drawn'])
    print('webctrl_view selftest: ok')


if __name__ == '__main__':
    if sys.argv[1:] == ['--selftest']:
        selftest()
    elif sys.argv[1:2] == ['--units']:
        zip_path, out_path, *assignments = sys.argv[2:]
        assign = [dict(zip(('view', 'match'), a.split('=', 1))) for a in assignments]
        pages = units_from_backup(zip_path, ['views/graphics/' + a['view'] for a in assign])
        json.dump({'pages': pages, 'assign': assign}, open(out_path, 'w', encoding='utf-8'), separators=(',', ':'))
        print('written', out_path, [(k, len(v['regions']), len(v['expressions']), v['not_drawn']) for k, v in pages.items()])
    else:
        zip_path, member_name, out_path = sys.argv[1:4]
        result = from_backup(zip_path, member_name)
        json.dump(result, open(out_path, 'w', encoding='utf-8'), separators=(',', ':'))
        print('written', out_path, [(len(m['zones']), m['size']) for m in result['maps']])
