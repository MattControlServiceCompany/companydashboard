"""Loader of the files that read_trend_samples.py writes."""
import os, csv, numpy as np


def points(folder):
    with open(os.path.join(folder, 'trend-points-read.csv'), encoding='utf-8', newline='') as f:
        return list(csv.DictReader(f))


def samples(folder, row):
    """row = one line of points(). Returns (times in ms UTC as int64, values)."""
    z = np.load(os.path.join(folder, 'samples', row['unit_ref'].lstrip('#') + '.npz'))
    d = z['d_' + row['tid']]
    v = z['v_' + row['tid']]
    t = np.empty(len(v), dtype=np.int64)
    t[0] = int(row['first_sample_ms'])
    t[1:] = t[0] + np.cumsum(d.astype(np.int64))
    return t, v


def hourly(folder):
    z = np.load(os.path.join(folder, 'hourly.npz'))
    return {'mean': z['mean'], 'last': z['last'], 'count': z['count'], 'tids': z['tids'], 'hour0_utc_ms': int(z['hour0_utc_ms'])}
