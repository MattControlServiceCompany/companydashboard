"""Display names of the trend points, from INDEX.json of one hourly Trend Export zip of WebCTRL (a member of the backup zip,
copied to scratch). Usage: python -I export_point_names.py <export zip> <out csv>"""
import sys, json, csv, zipfile
z = zipfile.ZipFile(sys.argv[1])
idx = json.loads(z.read('INDEX.json').decode('utf-8'))['indexEntries']
with open(sys.argv[2], 'w', encoding='utf-8', newline='') as f:
    w = csv.writer(f)
    w.writerow(['legacy_path', 'unit_ref', 'point_path', 'display_path', 'display_name'])
    for e in sorted(idx, key=lambda e: e.get('legacyPath') or ''):
        lp = e.get('legacyPath') or ''
        ref, _, rel = lp.partition('/')
        w.writerow([lp, ref, rel, e.get('displayPath'), e.get('displayName')])
print(len(idx), 'names')
