"""Loader of the files that read_trend_samples.py writes."""
import os, re, csv, numpy as np


def points(folder):
    with open(os.path.join(folder, 'trend-points-read.csv'), encoding='utf-8', newline='') as f:
        return list(csv.DictReader(f))


def safe_name(ref):
    """A unit reference of the backup (untrusted text) as a file or object name: letters, digits, _ and - only, so it cannot name another folder."""
    return re.sub(r'[^A-Za-z0-9_-]', '_', ref.lstrip('#'))


def check_names(refs):
    """Stop when two unit references give the same file name (their samples would be mixed) or no name at all."""
    seen = {}
    for ref in sorted(set(refs)):
        name = safe_name(ref).lower()      # Windows does not see upper and lower case as two files
        if not name or name in seen:
            raise SystemExit('STOP: the unit references %r and %r give the same file name' % (seen.get(name, ''), ref))
        seen[name] = ref


def sample_file(folder, ref):
    return os.path.join(folder, 'samples', safe_name(ref) + '.npz')


def samples(folder, row):
    """row = one line of points(). Returns (times in ms UTC as int64, values)."""
    z = np.load(sample_file(folder, row['unit_ref']))
    d = z['d_' + row['tid']]
    v = z['v_' + row['tid']]
    t = np.empty(len(v), dtype=np.int64)
    t[0] = int(row['first_sample_ms'])
    t[1:] = t[0] + np.cumsum(d.astype(np.int64))
    return t, v


def hourly(folder):
    z = np.load(os.path.join(folder, 'hourly.npz'))
    return {'mean': z['mean'], 'last': z['last'], 'count': z['count'], 'tids': z['tids'], 'hour0_utc_ms': int(z['hour0_utc_ms'])}
