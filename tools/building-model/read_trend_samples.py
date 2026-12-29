#!/usr/bin/env python
"""
Trend SAMPLES of one building from a WebCTRL full backup zip (dbbackup/trend.dmp), one forward pass.

Usage : python read_trend_samples.py <backup.zip> <pack folder> <out folder> --building "<building name in WebCTRL>"
                                     [--time-limit 3000] [--mem-limit-mb 2500] [--only-tids 1,2,3]
Reads : the zip member dbbackup/trend.dmp as a stream (never extracted); units.jsonl and trend-points.csv of the pack
        (the list of trend ids of the building).
Writes: <out>/samples/<unit ref>.npz   one file per unit; per trend id two arrays: d_<tid> (int32, milliseconds between
                                       samples) and v_<tid> (float32 or float64 values). First time: trend-points-read.csv.
        <out>/hourly.npz               mean[point, hour], last[point, hour], count[point, hour], tids, hour0_utc_ms
        <out>/trend-points-read.csv    one line per trend id: what was really read (samples, first, last, problems)
        <out>/read-info.json           totals, time, memory
The PostgreSQL dump format is read by the ONE owner (class PgDump of tools/webctrl-backup-pack.py, see pgdump_owner.py).
This file adds only the decoder of the column aggregation_buffer, which no CompanyHub tool has.

Format of aggregation_buffer (read from the bytes of this backup, proven by the checks in main):
  9 bytes: BF 00 01, total length (4 bytes, big endian), 00 01; then one protobuf message:
    1 varint  = time from first to last sample, ms          2 varint = kind (2 analog, 3 binary seen)
    3 varint  = sequence number of the first sample         4, 5 varint
    7 varint  = the time span again (after the samples)
    6 message = one sample, repeated: 1 varint = ms since the sample before (0 for the first: its time is the row's
                start_time_gmt); 2 message = value (field 7 fixed32 = float, field 11 varint = on/off; 15 and 17 are
                records of the log itself; any other field is kept by its wire type and named in the csv); 3 varint = seen only on the first sample.
A sample with no value (an event of the trend log) is counted and not written.
"""
import sys, os, io, csv, json, time, zlib, zipfile, struct, argparse, datetime, collections

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import numpy as np
import pgdump_owner
import trend_store

HOUR_MS = 3600000
# Value fields that are records of the trend log itself (seen in this backup): 15 = clock change, a float of seconds
# (+3600 / -3600 at the daylight saving dates); 17 = log status; 18 = a varint with sample field 5 = 11 (no value,
# seen on trends with no data).  They are counted as events, never written as values.
EVENT_FIELDS = (15, 17, 18)
WINDOW_START = datetime.datetime(2025, 10, 1, tzinfo=datetime.timezone.utc)
WINDOW_END = datetime.datetime(2026, 12, 2, tzinfo=datetime.timezone.utc)


def varint(b, p):
    r = 0
    s = 0
    while True:
        c = b[p]
        p += 1
        r |= (c & 0x7F) << s
        if c < 0x80:
            return r, p
        s += 7


def decode_slow(b, p, end, t0):
    """Generic sample loop. Returns times (ms), values (float), kinds (set of value field numbers), events (count)."""
    ts = []
    vs = []
    kinds = set()
    events = 0
    t = t0
    while p < end:
        if b[p] != 0x32:
            break  # the fields after the samples (field 7 = the time span again)
        n, p = varint(b, p + 1)
        e = p + n
        val = None
        while p < e:
            tag = b[p]
            p += 1
            if tag == 0x08:
                d, p = varint(b, p)
                if d >= 1 << 63:
                    d -= 1 << 64  # a negative step (the clock was set back)
                t += d
            elif tag == 0x12:
                m, p = varint(b, p)
                ve = p + m
                while p < ve:
                    vt, p = varint(b, p)
                    w = vt & 7
                    fld = vt >> 3
                    x = None
                    if w == 5:
                        x = struct.unpack_from('<f', b, p)[0]
                        p += 4
                    elif w == 0:
                        x, p = varint(b, p)
                        x = float(x)
                    elif w == 1:
                        x = struct.unpack_from('<d', b, p)[0]
                        p += 8
                    elif w == 2:
                        ln, p = varint(b, p)
                        p += ln
                    else:
                        raise ValueError('value wire type %d' % w)
                    if fld in EVENT_FIELDS:
                        continue  # a record of the trend log itself, not a value of the point
                    kinds.add(fld)
                    if x is not None:
                        val = x
            else:
                w = tag & 7
                if w == 0:
                    _, p = varint(b, p)
                elif w == 2:
                    ln, p = varint(b, p)
                    p += ln
                elif w == 5:
                    p += 4
                elif w == 1:
                    p += 8
                else:
                    raise ValueError('sample wire type %d' % w)
        if val is None:
            events += 1
        else:
            ts.append(t)
            vs.append(val)
    trailer(b, p, end)
    return np.array(ts, dtype=np.int64), np.array(vs, dtype=np.float64), kinds, events, t


def trailer(b, p, end):
    """The varint fields after the last sample. Anything else is an error, so that no sample is lost without a message."""
    while p < end:
        tag = b[p]
        if tag == 0x32 or tag & 7 != 0:
            raise ValueError('byte %02x at %d after the samples' % (tag, p))
        _, p = varint(b, p + 1)
    if p != end:
        raise ValueError('buffer ends inside a field')


def decode_buffer(b, t0):
    """One aggregation_buffer -> (times ms int64, values float64, header dict, kinds, events, fast)."""
    if len(b) < 9 or b[0] != 0xBF:
        raise ValueError('no BF header')
    if int.from_bytes(b[3:7], 'big') != len(b):
        raise ValueError('length in header %d, bytes %d' % (int.from_bytes(b[3:7], 'big'), len(b)))
    p = 9
    end = len(b)
    head = {}
    while p < end and b[p] != 0x32:
        tag = b[p]
        if tag & 7 != 0:
            raise ValueError('header wire type %d' % (tag & 7))
        v, p = varint(b, p + 1)
        head[tag >> 3] = v
    for k in list(head):
        if head[k] >= 1 << 63:
            head[k] -= 1 << 64
    if p >= end:
        return np.zeros(0, np.int64), np.zeros(0), head, set(), 0, True, t0
    # fast path: every sample is 13 bytes: 32 0B 08 <3-byte varint> 12 05 3D <float32>; the first is 32 0B 08 00 12 05 3D <float32> 18 00
    body = (end - p) // 13 * 13
    if body and b[p + body:p + body + 1] != b'\x32' and b[p:p + 4] == b'\x32\x0b\x08\x00' and b[p + 4:p + 7] == b'\x12\x05\x3d' and b[p + 11] == 0x18:
        a = np.frombuffer(b, dtype=np.uint8, count=body, offset=p).reshape(-1, 13)
        r = a[1:]
        ok = ((r[:, 0] == 0x32) & (r[:, 1] == 0x0B) & (r[:, 2] == 0x08) & (r[:, 3] >= 0x80) & (r[:, 4] >= 0x80) & (r[:, 5] < 0x80)
              & (r[:, 6] == 0x12) & (r[:, 7] == 0x05) & (r[:, 8] == 0x3D))
        if ok.all():
            trailer(b, p + body, end)
            n = a.shape[0]
            d = np.zeros(n, dtype=np.int64)
            d[1:] = (r[:, 3] & 0x7F).astype(np.int64) | ((r[:, 4] & 0x7F).astype(np.int64) << 7) | (r[:, 5].astype(np.int64) << 14)
            ts = t0 + np.cumsum(d)
            vs = np.empty(n, dtype=np.float32)
            vs[0] = np.frombuffer(b, dtype='<f4', count=1, offset=p + 7)[0]
            vs[1:] = np.ascontiguousarray(r[:, 9:13]).view('<f4')[:, 0]
            return ts, vs.astype(np.float64), head, {7}, 0, True, int(ts[-1])
    ts, vs, kinds, events, t_end = decode_slow(b, p, end, t0)
    return ts, vs, head, kinds, events, False, t_end


def hourly_of(ts, vs, step, h0, nh):
    """mean, last, count per hour. step=True: value holds until the next sample (time-weighted mean); else mean of samples."""
    mean = np.full(nh, np.nan, dtype=np.float32)
    last = np.full(nh, np.nan, dtype=np.float32)
    cnt = np.zeros(nh, dtype=np.int32)
    if len(ts) == 0:
        return mean, last, cnt
    h = ts // HOUR_MS - h0
    inw = (h >= 0) & (h < nh)
    hi = h[inw]
    if len(hi):
        c = np.bincount(hi, minlength=nh)
        cnt[:] = c
        if not step:
            s = np.bincount(hi, weights=vs[inw], minlength=nh)
            m = c > 0
            mean[m] = (s[m] / c[m]).astype(np.float32)
            lastix = np.full(nh, -1, dtype=np.int64)
            lastix[hi] = np.nonzero(inw)[0]  # samples are in time order: the last write wins
            m2 = lastix >= 0
            last[m2] = vs[lastix[m2]]
            return mean, last, cnt
    if step:
        # edges of the hours; value at time x = value of the last sample at or before x
        edges = (np.arange(nh + 1, dtype=np.int64) + h0) * HOUR_MS
        t_first, t_last = ts[0], ts[-1]
        # integral of the step function from ts[0] to x
        seg = np.diff(ts).astype(np.float64) * vs[:-1]
        cum = np.concatenate([[0.0], np.cumsum(seg)])

        def integ(x):
            i = np.searchsorted(ts, x, side='right') - 1
            i = np.clip(i, 0, len(ts) - 1)
            return cum[i] + (x - ts[i]) * vs[i]
        lo = np.clip(edges[:-1], t_first, t_last)
        hi2 = np.clip(edges[1:], t_first, t_last)
        dur = (hi2 - lo).astype(np.float64)
        m = dur > 0
        val = (integ(hi2) - integ(lo))
        mean[m] = (val[m] / dur[m]).astype(np.float32)
        i_end = np.searchsorted(ts, np.minimum(edges[1:], t_last + 1) - 1, side='right') - 1
        ok = m & (i_end >= 0)
        last[ok] = vs[i_end[ok]]
    return mean, last, cnt


def iso(ms):
    return datetime.datetime.fromtimestamp(ms / 1000.0, datetime.timezone.utc).strftime('%Y-%m-%d %H:%M:%S') if ms is not None else ''


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('zip')
    ap.add_argument('pack')
    ap.add_argument('out')
    ap.add_argument('--building', required=True)
    ap.add_argument('--time-limit', type=int, default=3000)
    ap.add_argument('--mem-limit-mb', type=int, default=2500)
    ap.add_argument('--only-tids', default='')
    a = ap.parse_args()
    m = pgdump_owner.load()
    m.DEADLINE[0] = time.time() + a.time_limit
    m.MEM_LIMIT[0] = a.mem_limit_mb
    t_start = time.time()

    refs = {}
    with open(os.path.join(a.pack, 'units.jsonl'), encoding='utf-8') as f:
        header = json.loads(next(f))
        for line in f:
            u = json.loads(line)
            if u.get('building') == a.building:
                refs[u['ref']] = u
    if not refs:
        print('STOP: no unit of building "%s" in the pack' % a.building)
        return 2
    points = {}
    with open(os.path.join(a.pack, 'trend-points.csv'), encoding='utf-8', newline='') as f:
        if not next(f).startswith('#'):          # a pack can have one stamp line above the column names
            f.seek(0)
        for r in csv.DictReader(f):
            if r['unit_ref'] in refs:
                points[r['tid']] = r
    only = set(x for x in a.only_tids.split(',') if x)
    if only:
        points = {k: v for k, v in points.items() if k in only}
    print('building %s: %d units, %d trend ids to read' % (a.building, len(refs), len(points)), flush=True)

    trend_store.check_names(r['unit_ref'] for r in points.values())
    os.makedirs(os.path.join(a.out, 'samples'), exist_ok=True)
    for fn in os.listdir(os.path.join(a.out, 'samples')):
        if fn.endswith('.npz') and not only:
            os.remove(os.path.join(a.out, 'samples', fn))  # a new full read replaces the files of the read before

    h0 = int(WINDOW_START.timestamp() * 1000) // HOUR_MS
    nh = int(WINDOW_END.timestamp() * 1000) // HOUR_MS - h0
    tids = sorted(points, key=int)
    tix = {t: i for i, t in enumerate(tids)}
    H_mean = np.full((len(tids), nh), np.nan, dtype=np.float32)
    H_last = np.full((len(tids), nh), np.nan, dtype=np.float32)
    H_cnt = np.zeros((len(tids), nh), dtype=np.int16)

    z = zipfile.ZipFile(a.zip)
    pg = m.PgDump(z.open('dbbackup/trend.dmp'), 'trend.dmp')
    tabs = [e for e in pg.tables() if e['tag'].startswith('dataseries_') and e['tag'][11:] in points]
    tabs.sort(key=lambda e: e['off'])
    found = set(e['tag'][11:] for e in tabs)
    report = {}
    total = 0
    slow_bufs = 0
    for n_tab, e in enumerate(tabs):
        tid = e['tag'][11:]
        cols = pg.columns(e)
        ci = {c: i for i, c in enumerate(cols)}
        parts = []
        problems = []
        kinds = set()
        events = 0
        head_kind = set()
        seq_expected = 0
        seq_gap = 0
        tail = b''
        lines = []
        for ch in pg.chunks(e):
            tail += ch
            sp = tail.split(b'\n')
            tail = sp.pop()
            lines.extend(sp)
        if tail:
            lines.append(tail)
        for ln in lines:
            if not ln or ln == b'\\.':
                continue
            f = ln.split(b'\t')
            start = int(f[ci['start_time_gmt']])
            endt = int(f[ci['end_time_gmt']])
            first_seq = int(f[ci['aggregation_ordinal']])
            last_seq = int(f[ci['last_sequence_number']])
            hx = f[ci['aggregation_buffer']]
            if hx == b'\\N':
                problems.append('row %d: no buffer' % first_seq)
                continue
            if not hx.startswith(b'\\\\x'):
                problems.append('row %d: buffer is not hex' % first_seq)
                continue
            b = bytes.fromhex(hx[3:].decode('ascii'))
            try:
                ts, vs, head, kd, ev, fast, t_end = decode_buffer(b, start)
            except Exception as ex:
                problems.append('row %d: %s' % (first_seq, ex))
                continue
            if not fast:
                slow_bufs += 1
            kinds |= kd
            events += ev
            head_kind.add(head.get(2))
            seq_expected += last_seq - first_seq + 1
            if t_end != endt:
                problems.append('row %d: last record %s, row end %s' % (first_seq, iso(t_end), iso(endt)))
            seq_gap += (last_seq - first_seq + 1) - (len(ts) + ev)
            parts.append((start, ts, vs))
        parts.sort(key=lambda x: x[0])
        if parts:
            ts = np.concatenate([p[1] for p in parts])
            vs = np.concatenate([p[2] for p in parts])
        else:
            ts = np.zeros(0, np.int64)
            vs = np.zeros(0)
        dup = 0
        if len(ts) > 1:
            o = np.argsort(ts, kind='stable')
            if not (o == np.arange(len(ts))).all():
                problems.append('rows overlap in time: sorted')
                ts = ts[o]
                vs = vs[o]
            keep = np.concatenate([[True], np.diff(ts) > 0])  # two samples at one time: the first is kept
            dup = int((~keep).sum())
            if dup:
                ts = ts[keep]
                vs = vs[keep]
        step = (kinds != {7}) and len(kinds) > 0  # anything that is not a float sample is held until the next sample
        i = tix[tid]
        mean, last, cnt = hourly_of(ts, vs, step, h0, nh)
        H_mean[i] = mean
        H_last[i] = last
        H_cnt[i] = np.minimum(cnt, 32767)
        ref = points[tid]['unit_ref']
        if len(ts):
            big = np.nanmax(np.abs(vs)) > 16777216 if len(vs) else False
            d = np.diff(ts)
            dd = d.astype(np.int32) if (len(d) == 0 or d.max() < 2147483647) else d
            fn = trend_store.sample_file(a.out, ref)
            with zipfile.ZipFile(fn, 'a', zipfile.ZIP_DEFLATED) as zf:
                for name, arr in (('d_' + tid, dd), ('v_' + tid, vs if big else vs.astype(np.float32))):
                    bio = io.BytesIO()
                    np.lib.format.write_array(bio, np.ascontiguousarray(arr), allow_pickle=False)
                    zf.writestr(name + '.npy', bio.getvalue())
        total += len(ts)
        report[tid] = {'samples_read': len(ts), 'first_ms': int(ts[0]) if len(ts) else None, 'last_ms': int(ts[-1]) if len(ts) else None,
                       'rows': len(parts), 'events': events, 'duplicates': dup, 'value_fields': sorted(kinds), 'header_kind': sorted(x for x in head_kind if x is not None),
                       'step': step, 'sequence_count': seq_expected, 'seq_gap': seq_gap, 'problems': problems}
        if n_tab % 200 == 0:
            print('[%6.1fs] %d of %d tables, %d samples, peak %s MB' % (time.time() - t_start, n_tab, len(tabs), total, '%.0f' % (m.peak_mb() or 0)), flush=True)
        m.check()

    np.savez_compressed(os.path.join(a.out, 'hourly.npz'), mean=H_mean, last=H_last, count=H_cnt, tids=np.array([int(t) for t in tids], dtype=np.int64),
                        hour0_utc_ms=np.int64(h0 * HOUR_MS))
    with open(os.path.join(a.out, 'trend-points-read.csv'), 'w', encoding='utf-8', newline='') as f:
        w = csv.writer(f)
        w.writerow(['tid', 'unit_ref', 'unit_name', 'point_path', 'source_property', 'in_dump', 'samples_read', 'first_sample_utc', 'last_sample_utc', 'first_sample_ms',
                    'rows', 'events_without_value', 'duplicate_times_dropped', 'value_fields', 'header_kind', 'held_until_next_sample',
                    'pack_record_count', 'pack_oldest_sample', 'pack_newest_sample', 'sequence_numbers_without_record', 'problems'])
        for t in tids:
            p = points[t]
            r = report.get(t)
            u = refs[p['unit_ref']]
            if r is None:
                w.writerow([t, p['unit_ref'], u['name'], p['point_path'], p['source_property'], 'no', 0, '', '', '', 0, 0, 0, '', '', '', p['record_count'], p['oldest_sample'], p['newest_sample'], '', 'no table dataseries_%s in the dump' % t])
            else:
                w.writerow([t, p['unit_ref'], u['name'], p['point_path'], p['source_property'], 'yes', r['samples_read'], iso(r['first_ms']), iso(r['last_ms']), r['first_ms'] if r['first_ms'] is not None else '',
                            r['rows'], r['events'], r['duplicates'], ' '.join(str(x) for x in r['value_fields']), ' '.join(str(x) for x in r['header_kind']), 'yes' if r['step'] else 'no',
                            p['record_count'], p['oldest_sample'], p['newest_sample'], r['seq_gap'], '; '.join(r['problems'][:5]) + (' (+%d more)' % (len(r['problems']) - 5) if len(r['problems']) > 5 else '')])
    info = {'backup': header.get('_header'), 'zip': os.path.basename(a.zip), 'building': a.building, 'units': len(refs), 'trend_ids_wanted': len(points),
            'tables_found': len(found), 'samples_read': total, 'buffers_on_slow_path': slow_bufs, 'trend_ids_with_problems': sum(1 for r in report.values() if r['problems']),
            'hour_window_utc': [WINDOW_START.isoformat(), WINDOW_END.isoformat()], 'hours': nh, 'seconds': round(time.time() - t_start, 1), 'peak_memory_mb': m.peak_mb()}
    with open(os.path.join(a.out, 'read-info.json'), 'w', encoding='utf-8') as f:
        json.dump(info, f, indent=1)
    print(json.dumps(info, indent=1))
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as ex:
        if type(ex).__name__ == 'Stop':
            print('STOP: %s' % ex)
            sys.exit(getattr(ex, 'code', 2))
        raise
