"""Shared access to the hourly trend table in model time (Central Standard Time, UTC-6, all year: no daylight saving shift)."""
import os, csv, datetime
import numpy as np
import trend_store

CST_HOURS = -6


class Hourly(object):
    def __init__(self, folder):
        h = trend_store.hourly(folder)
        self.mean, self.last, self.count = h['mean'], h['last'], h['count']
        self.tids = [int(t) for t in h['tids']]
        self.row = {t: i for i, t in enumerate(self.tids)}
        self.hour0_ms = h['hour0_utc_ms']
        self.points = trend_store.points(folder)
        self.by_key = {}
        for p in self.points:
            self.by_key[(p['unit_ref'], p['point_path'])] = p
        self.n = self.mean.shape[1]
        # hour i covers UTC [hour0 + i, hour0 + i + 1); the same hour in CST starts 6 hours earlier on the clock
        self.t0_cst = datetime.datetime.fromtimestamp(self.hour0_ms / 1000.0, datetime.timezone.utc).replace(tzinfo=None) + datetime.timedelta(hours=CST_HOURS)

    def time(self, i):
        return self.t0_cst + datetime.timedelta(hours=int(i))

    def index(self, dt):
        return int((dt - self.t0_cst).total_seconds() // 3600)

    def get(self, unit_ref, point_path, what='mean'):
        p = self.by_key.get((unit_ref, point_path))
        if p is None:
            return None
        return getattr(self, what)[self.row[int(p['tid'])]]

    def info(self, unit_ref, point_path):
        return self.by_key.get((unit_ref, point_path))


def model_hours(year=2026):
    """The 8,760 hour starts of the model year in Central Standard Time: January to November of <year>, then December of <year - 1>.
    (The backup ends on December 1 of <year>, so December comes from the year before.)"""
    out = []
    t = datetime.datetime(year, 1, 1)
    while t < datetime.datetime(year, 12, 1):
        out.append(t)
        t += datetime.timedelta(hours=1)
    t = datetime.datetime(year - 1, 12, 1)
    while t < datetime.datetime(year, 1, 1):
        out.append(t)
        t += datetime.timedelta(hours=1)
    assert len(out) == 8760
    return out


def model_series(h, values, year=2026):
    """Values of one hourly trend row laid out on the model year (NaN where the table has no hour)."""
    idx = np.array([h.index(t) for t in model_hours(year)])
    ok = (idx >= 0) & (idx < h.n)
    out = np.full(8760, np.nan)
    out[ok] = values[idx[ok]]
    return out


def usable_airflow(cfm, z):
    """A reading of more than 1.15 x the largest airflow setting of the box is not used (one box read 1,400 to 1,550 cfm from April to October 2026 with a maximum of 400 cfm and a set point of about 120 cfm)."""
    st = z.get('settings', {})
    mx = [st[k]['value'] for k in ('max_cool', 'max_heat') if k in st]
    return cfm if cfm is None or not mx else np.where(cfm > 1.15 * max(mx), np.nan, cfm)
