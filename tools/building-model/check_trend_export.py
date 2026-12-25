"""Check of the samples reader: compares the samples read from trend.dmp with one hourly Trend Export zip of WebCTRL
(a member of the same backup zip, copied to a scratch folder). Usage: python -I-free: python check_trend_export.py <out folder> <export zip> [n points]"""
import sys, os, json, zipfile, datetime
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, trend_store

out, exp = sys.argv[1], sys.argv[2]
pts = trend_store.points(out)
by = {(p['unit_ref'] + '/' + p['point_path']).lower(): p for p in pts if int(p['samples_read'] or 0) > 0}
z = zipfile.ZipFile(exp)
idx = json.loads(z.read('INDEX.json').decode('utf-8'))['indexEntries']
n_pts = n_s = n_ok = n_miss = 0
worst = 0.0
bad = []
for e in idx:
    key = (e.get('legacyPath') or '').lower()
    p = by.get(key)
    if not p or not e.get('numSamples'):
        continue
    rows = [l.split(',') for l in z.read('TrendData_%s.csv' % e['sourceId']).decode('utf-8').split('\n') if l.strip()]
    t, v = trend_store.samples(out, p)
    n_pts += 1
    for ts, val in rows:
        ms = int(datetime.datetime.fromisoformat(ts).timestamp() * 1000)
        i = np.searchsorted(t, ms)
        n_s += 1
        if i < len(t) and t[i] == ms:
            try:
                x = float(val)
            except ValueError:
                x = {'true': 1.0, 'false': 0.0}.get(val.strip().lower())
            if x is None:
                bad.append((key, ts, val, 'text value')); continue
            d = abs(float(v[i]) - x)
            worst = max(worst, d)
            if d <= 1e-4 * max(1.0, abs(x)):
                n_ok += 1
            else:
                bad.append((key, ts, val, float(v[i])))
        else:
            n_miss += 1
            bad.append((key, ts, val, 'no sample at this time'))
print('export file      :', os.path.basename(exp))
print('points compared  :', n_pts, 'of', len(idx), 'in the export index')
print('samples compared :', n_s, ' equal:', n_ok, ' not found at the same time:', n_miss, ' largest difference:', worst)
for b in bad[:15]:
    print('  differs:', b)
