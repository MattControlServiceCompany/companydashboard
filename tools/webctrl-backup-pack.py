#!/usr/bin/env python
"""
WebCTRL full-backup reader -> one pack of files for CompanyHub.   (design: _context/research/2026-12-23-webctrl-backup-import-design.md)

Input : the full backup zip of one WebCTRL server (WebCTRL 10, PostgreSQL 17 dumps inside) and an output folder.
Output: a pack folder. The FIRST LINE of every file names the server and the backup date.
        CSV files start with a "# server=...; backup=..." line (--no-csv-stamp leaves it out: the site imports then read them as they are).
        JSONL files start with {"_header":{...}}; pack-info.json holds the same stamp.

Reads only. The zip is never extracted: every member is read as a stream, one at a time (core.dmp 90 MB, trend.dmp 2.4 GB).
No pg_restore is needed: the PostgreSQL custom dump format is read here (class PgDump, standard library only: struct, zlib, zipfile).
Nothing from the archive is run. db.properties (it holds a password) is never read.

Usage : python -I webctrl-backup-pack.py <backup.zip> <out folder> [--time-limit SECONDS] [--stages a,b,c]
        [--no-trend-meta] [--trend-export-newest N] [--no-csv-stamp] [--mem-limit-mb 2000]
Stages: core (units, programs, settings, links, air handlers), schedules, pictures, audit, alarms, trend (datasource list only, no samples)
Exit  : 0 = done, 2 = a member of the zip is missing or unreadable (message says which), 3 = time limit, 4 = memory limit.
"""
import sys, os, io, re, json, csv, zlib, zipfile, struct, time, argparse, collections, datetime, xml.parsers.expat

T0 = time.time()
DEADLINE = [None]
MEM_LIMIT = [2000]


class Stop(Exception):
    def __init__(self, msg, code=2):
        Exception.__init__(self, msg)
        self.code = code


def log(msg):
    print('[%6.1fs] %s' % (time.time() - T0, msg), flush=True)


def peak_mb():
    """Peak working set of this process in MB (Windows, ctypes). None when it cannot be read."""
    try:
        import ctypes
        from ctypes import wintypes

        class PMC(ctypes.Structure):
            _fields_ = [('cb', wintypes.DWORD), ('PageFaultCount', wintypes.DWORD), ('PeakWorkingSetSize', ctypes.c_size_t),
                        ('WorkingSetSize', ctypes.c_size_t), ('QuotaPeakPagedPoolUsage', ctypes.c_size_t),
                        ('QuotaPagedPoolUsage', ctypes.c_size_t), ('QuotaPeakNonPagedPoolUsage', ctypes.c_size_t),
                        ('QuotaNonPagedPoolUsage', ctypes.c_size_t), ('PagefileUsage', ctypes.c_size_t),
                        ('PeakPagefileUsage', ctypes.c_size_t)]
        pmc = PMC()
        pmc.cb = ctypes.sizeof(PMC)
        h = ctypes.windll.kernel32.GetCurrentProcess()
        ctypes.windll.psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(PMC), wintypes.DWORD]
        if not ctypes.windll.psapi.GetProcessMemoryInfo(h, ctypes.byref(pmc), pmc.cb):
            return None
        return pmc.PeakWorkingSetSize / 1048576.0
    except Exception:
        return None


_BEAT = [0.0]


def beat(msg):
    """One progress line at most every 10 seconds, for long reads."""
    if time.time() - _BEAT[0] > 10:
        _BEAT[0] = time.time()
        log(msg)


def check():
    """Called inside every long loop: the time limit and the memory limit."""
    if DEADLINE[0] and time.time() > DEADLINE[0]:
        raise Stop('time limit reached after %.0f s' % (time.time() - T0), 3)
    m = peak_mb()
    if m is not None and m > MEM_LIMIT[0]:
        raise Stop('memory limit reached: %.0f MB' % m, 4)


# ---------------------------------------------------------------------------------------------------------------
# PostgreSQL custom-format dump (pg_dump -Fc), read forward only from any file-like object (a zip member stream).
# Layout read from the files: header "PGDMP", version bytes, int/offset sizes, format, compression, created time,
# three strings, the table of contents (one entry per object, with the byte offset of its data), then the data
# blocks. A data block = type byte 1, dump id, then zlib chunks (int length, bytes) ended by length 0.
# Proof that it reads the same rows as pg_restore: see the design report (row counts equal node.sql / link.sql).
# ---------------------------------------------------------------------------------------------------------------
class PgDump(object):
    def __init__(self, fobj, label):
        self.f = fobj
        self.pos = 0
        self.label = label
        if self.rd(5) != b'PGDMP':
            raise Stop('%s is not a PostgreSQL custom dump (no PGDMP header)' % label)
        self.v = tuple(self.rd(3))
        self.isz = self.rd(1)[0]
        self.osz = self.rd(1)[0]
        if self.rd(1)[0] != 1:
            raise Stop('%s is not the custom dump format' % label)
        if self.v >= (1, 15, 0):
            self.comp = self.rd(1)[0]
        else:
            self.comp = self.int()
        c = [self.int() for _ in range(7)]  # sec, min, hour, mday, mon(0-11), year-1900, isdst
        try:
            self.created = datetime.datetime(c[5] + 1900, c[4] + 1, c[3], c[2], c[1], c[0])
        except Exception:
            self.created = None
        self.dbname = self.str()
        self.rver = self.str()
        self.dver = self.str()
        n = self.int()
        self.toc = []
        for _ in range(n):
            e = {}
            e['id'] = self.int()
            self.int()
            e['tableoid'] = self.str()
            e['oid'] = self.str()
            e['tag'] = self.str()
            e['desc'] = self.str()
            e['section'] = self.int()
            e['defn'] = self.str()
            self.str()
            e['copy'] = self.str()
            e['ns'] = self.str()
            self.str()
            if self.v >= (1, 14, 0):
                self.str()
            if self.v >= (1, 16, 0):
                self.int()
            e['owner'] = self.str()
            self.str()
            while self.str() is not None:
                pass
            e['flag'] = self.rd(1)[0]
            e['off'] = int.from_bytes(self.rd(self.osz), 'little')
            self.toc.append(e)

    def rd(self, n):
        b = self.f.read(n)
        if len(b) != n:
            raise Stop('%s: file ends early (short read)' % self.label)
        self.pos += n
        return b

    def int(self):
        sign = self.rd(1)[0]
        v = int.from_bytes(self.rd(self.isz), 'little')
        return -v if sign else v

    def str(self):
        n = self.int()
        if n < 0:
            return None
        return self.rd(n).decode('utf-8', 'replace')

    def tables(self):
        return [e for e in self.toc if e['desc'] == 'TABLE DATA']

    def table(self, name):
        for e in self.toc:
            if e['desc'] == 'TABLE DATA' and e['tag'] == name:
                return e
        raise Stop('%s: table "%s" is not in the dump' % (self.label, name))

    def columns(self, e):
        m = re.match(r'COPY\s+\S+\s*\(([^)]*)\)', e['copy'] or '')
        return [c.strip() for c in m.group(1).split(',')] if m else []

    def chunks(self, e):
        """Decompressed COPY text of one table, in pieces. Forward only: tables must be read in file order."""
        if e['flag'] != 2:
            return
        if e['off'] < self.pos:
            raise Stop('%s: table %s is before the read position (read tables in file order)' % (self.label, e['tag']))
        while self.pos < e['off']:
            self.rd(min(1 << 22, e['off'] - self.pos))
            beat('  skipping to %s: %.0f of %.0f MB' % (e['tag'], self.pos / 1048576.0, e['off'] / 1048576.0))
            check()
        if self.rd(1)[0] != 1 or self.int() != e['id']:
            raise Stop('%s: data block of %s not found at its offset' % (self.label, e['tag']))
        d = zlib.decompressobj() if self.comp else None
        while True:
            n = self.int()
            if n == 0:
                break
            raw = self.rd(n)
            yield d.decompress(raw) if d else raw
        if d:
            t = d.flush()
            if t:
                yield t

    def rows(self, e):
        """COPY rows of one table as lists of str (None for \\N). Text escapes are decoded."""
        tail = b''
        for ch in self.chunks(e):
            tail += ch
            lines = tail.split(b'\n')
            tail = lines.pop()
            for ln in lines:
                if ln == b'\\.':
                    return  # the end marker of COPY data
                if not ln:
                    continue
                yield [unesc(x) for x in ln.split(b'\t')]
            beat('  reading %s: %.0f MB of the dump read' % (e['tag'], self.pos / 1048576.0))
            check()
        if tail and tail != b'\\.':
            yield [unesc(x) for x in tail.split(b'\t')]


_ESC = {ord('b'): '\b', ord('f'): '\f', ord('n'): '\n', ord('r'): '\r', ord('t'): '\t', ord('v'): '\v', ord('\\'): '\\'}


def unesc(b):
    if b == b'\\N':
        return None
    if b'\\' not in b:
        return b.decode('utf-8', 'replace')
    if b[:3] == b'\\\\x' and b'\\' not in b[2:]:  # a binary value in hex: nothing more to decode
        return b[1:].decode('utf-8', 'replace')
    out = bytearray()
    i = 0
    n = len(b)
    while i < n:
        c = b[i]
        if c == 0x5C and i + 1 < n:
            m = _ESC.get(b[i + 1])
            if m is not None:
                out += m.encode()
                i += 2
                continue
        out.append(c)
        i += 1
    return out.decode('utf-8', 'replace')


# ---------------------------------------------------------------------------------------------------------------
# WebCTRL "sm" blobs (table blob_children): "sm" + zlib + Java block data. Same decoder as the Manager's blobs.py.
# ---------------------------------------------------------------------------------------------------------------
def blob_bytes(text):
    """bytea text (\\x + hex) -> the zlib-decoded block data."""
    if not text or not text.startswith('\\x'):
        return None
    raw = bytes.fromhex(text[2:])
    return zlib.decompress(raw[2:])


def unblock(d):
    p = 4
    out = []
    while p < len(d):
        t = d[p]
        if t == 0x7A:
            n = struct.unpack('>I', d[p + 1:p + 5])[0]
            p += 5
        elif t == 0x77:
            n = d[p + 1]
            p += 2
        else:
            raise ValueError('block %x at %d' % (t, p))
        out.append(d[p:p + n])
        p += n
    return b''.join(out)


class JR(object):
    def __init__(s, b):
        s.b = b
        s.p = 0

    def i(s):
        v = struct.unpack_from('>i', s.b, s.p)[0]
        s.p += 4
        return v

    def h(s):
        v = struct.unpack_from('>h', s.b, s.p)[0]
        s.p += 2
        return v

    def B(s):
        v = s.b[s.p]
        s.p += 1
        return v

    def u(s):
        n = struct.unpack_from('>H', s.b, s.p)[0]
        s.p += 2
        v = s.b[s.p:s.p + n].decode('utf-8', 'replace')
        s.p += n
        return v

    def node(s):
        if s.h() != -1:
            raise ValueError('node mark')
        t = s.h()
        nm = s.u() if s.B() else None
        s.i()
        s.i()
        s.h()
        v = s.u() if s.B() else None
        m = s.i()
        c = s.i()
        at = {}
        for _ in range(s.i()):
            k = s.u()
            at[k] = s.u()
        return dict(t=t, name=nm, v=v, at=at, m=m, c=c, ch=[s.node() for _ in range(s.i())])


def parse_top(d):
    """Top-level nodes of a unit blob and the byte strings between them (the last one holds the saved values)."""
    r = JR(unblock(d))
    nodes = []
    skip = []
    while r.p < len(r.b):
        q = r.b.find(b'\xff\xff', r.p)
        if q < 0:
            skip.append(r.b[r.p:])
            break
        if q > r.p:
            skip.append(r.b[r.p:q])
            r.p = q
        nodes.append(r.node())
    return nodes, skip


def flat(nodes, pre=''):
    for n in nodes:
        p = pre + n['name'] if n['name'] else pre + '?'
        yield p, n
        for x in flat(n['ch'], p + '/'):
            yield x


def unit_values(d):
    """Own saved values of one unit: {(hi, lo): {'v': value, ...}} and the count of bytes left over (0 = all read)."""
    _, skip = parse_top(d)
    b = skip[-1]
    r = JR(b)
    out = {}
    count = r.i()
    if count == 0 and len(b) > 4:
        # A unit with no node in front of its values starts with a second count of 0 (the count of nodes) and holds its values after it.
        # Measured on the 3 servers of 2026-12-28 and 2026-12-01: 48 of 3,310 units; read this way, every unit ends on its last byte.
        count = r.i()
    for _ in range(count):
        hi = r.i()
        lo = r.i()
        a = r.u()
        out[(hi, lo)] = dict(x.split('=', 1) for x in a.split('|') if '=' in x)
    return out, len(b) - r.p


def program_nodes(d):
    r = JR(unblock(d))
    return [r.node() for _ in range(r.i())]


# ---------------------------------------------------------------------------------------------------------------
# helpers: file stamp, csv, jsonl
# ---------------------------------------------------------------------------------------------------------------
class Out(object):
    def __init__(self, folder, stamp, csv_stamp):
        self.folder = folder
        self.stamp = stamp
        self.csv_stamp = csv_stamp
        self.sizes = {}
        os.makedirs(folder, exist_ok=True)

    def path(self, name):
        p = os.path.join(self.folder, name)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        return p

    def header_line(self):
        return '# server=%s; backup=%s' % (self.stamp['server'], self.stamp['backupLocal'])

    def csv_file(self, name, header, rows):
        p = self.path(name)
        with open(p, 'w', encoding='utf-8-sig' if False else 'utf-8', newline='') as f:
            if self.csv_stamp:
                f.write(self.header_line() + '\r\n')
            w = csv.writer(f, lineterminator='\r\n')
            w.writerow(header)
            n = 0
            for r in rows:
                w.writerow(r)
                n += 1
        self.sizes[name] = os.path.getsize(p)
        log('wrote %s: %d rows, %d bytes' % (name, n, self.sizes[name]))
        return n

    def jsonl_file(self, name, records):
        p = self.path(name)
        n = 0
        with open(p, 'w', encoding='utf-8', newline='\n') as f:
            f.write(json.dumps({'_header': self.stamp}, ensure_ascii=False, separators=(',', ':')) + '\n')
            for r in records:
                f.write(json.dumps(r, ensure_ascii=False, separators=(',', ':')) + '\n')
                n += 1
        self.sizes[name] = os.path.getsize(p)
        log('wrote %s: %d records, %d bytes' % (name, n, self.sizes[name]))
        return n

    def json_file(self, name, obj):
        p = self.path(name)
        with open(p, 'w', encoding='utf-8', newline='\n') as f:
            f.write(json.dumps(dict([('_header', self.stamp)] + list(obj.items())), ensure_ascii=False, indent=1) + '\n')
        self.sizes[name] = os.path.getsize(p)
        log('wrote %s: %d bytes' % (name, self.sizes[name]))


# ---------------------------------------------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------------------------------------------
REQUIRED = ['dbbackup.properties', 'info.txt', 'dbbackup/core.dmp']
MONTHS = {m: i + 1 for i, m in enumerate(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'])}


def system_name(z, info):
    """Name of the WebCTRL system in the zip. info.txt keeps the name of the FIRST system: two servers copied from one
    system show the same name there, and one server would replace the other in the site. So the system folder comes first."""
    for member in z.namelist():
        if re.search(r'trendexport/.*RUNPARAMETERS\.json$', member):
            folder = re.search(r'systems[\\/]+([^\\/"]+)[\\/]', z.read(member).decode('utf-8', 'replace'))
            if folder:
                return folder.group(1)
    file_name = re.match(r'(.+)_\d{8}_\d{4}_(?:full|partial)\.zip$', os.path.basename(z.filename or ''))
    if file_name:
        return file_name.group(1)
    first = re.search(r'New system "([^"]+)" created', info)
    return first.group(1) if first else ''


def read_stamp(z):
    names = set(z.namelist())
    miss = [m for m in REQUIRED if m not in names]
    if miss:
        raise Stop('the zip has no member %s. This is not a full WebCTRL backup (dbbackup.properties, info.txt, dbbackup/core.dmp are needed).' % ', '.join(miss))
    props = z.read('dbbackup.properties').decode('utf-8', 'replace')
    # first comment line after the title is the backup time: "#Tue Dec 01 05:15:17 CST 2026"
    m = re.search(r'^#\w{3} (\w{3}) (\d\d) (\d\d):(\d\d):(\d\d) (\w+) (\d{4})', props, re.M)
    if not m:
        raise Stop('dbbackup.properties has no backup time line')
    mon = MONTHS[m.group(1)]
    local = '%s-%02d-%s %s:%s:%s %s' % (m.group(7), mon, m.group(2), m.group(3), m.group(4), m.group(5), m.group(6))
    iso = '%s-%02d-%s' % (m.group(7), mon, m.group(2))
    info = z.read('info.txt').decode('utf-8', 'replace')
    ver = re.search(r'Version:\s*(.+)', info)
    build = re.search(r'backup\.software\.build=(.+)', props)
    return {'server': system_name(z, info), 'backupDate': iso, 'backupLocal': local,
            'software': (ver.group(1).strip() if ver else ''), 'build': (build.group(1).strip() if build else '')}


def attr(a, key):
    m = re.search(r'\|' + re.escape(key) + r'=((?:\\.|[^|\\])*)', a or '')
    return m.group(1).replace('\\|', '|') if m else None


def clean_name(s):
    return re.sub(r'\s+', ' ', (s or '').replace('\\\\000a', ' ').replace('\\000a', ' ')).strip()


def stage_core(z, out, st, ctx):
    zi = z.getinfo('dbbackup/core.dmp')
    log('core.dmp: %d bytes, reading the table of contents' % zi.file_size)
    pg = PgDump(z.open('dbbackup/core.dmp'), 'core.dmp')
    ctx['core_dbname'] = pg.dbname
    log('core.dmp: %s, %d objects, tables: %s' % (pg.dver, len(pg.toc), ', '.join(e['tag'] for e in pg.tables())))
    if not st['server']:
        st['server'] = pg.dbname
    order = sorted(pg.tables(), key=lambda e: e['off'])
    blobs = {}
    nodes = {}
    links = []
    counts = {}
    for e in order:
        name = e['tag']
        n = 0
        if name == 'blob_children':
            for r in pg.rows(e):
                n += 1
                if r[1] and r[1].startswith('\\x'):
                    blobs[int(r[0])] = bytes.fromhex(r[1][2:])
        elif name == 'node':
            for r in pg.rows(e):
                n += 1
                nodes[int(r[0])] = (int(r[1]), int(r[2]), r[3], r[4])
        elif name == 'link':
            for r in pg.rows(e):
                n += 1
                links.append((int(r[0]), r[1], r[2], int(r[3]), int(r[4])))
        else:
            for r in pg.rows(e):
                n += 1
        counts[name] = n
        log('  table %s: %d rows' % (name, n))
    ctx['rows'] = counts
    ctx['nodes'] = nodes
    ctx['links'] = links
    ctx['blobs'] = blobs
    ctx['created'] = pg.created
    build_units(z, out, st, ctx)


def build_units(z, out, st, ctx):
    nodes, links, blobs = ctx['nodes'], ctx['links'], ctx['blobs']
    children = collections.defaultdict(list)
    for i, (p, t, rn, a) in nodes.items():
        children[p].append(i)
    byref = {}
    for i, (p, t, rn, a) in nodes.items():
        if rn.startswith('#'):
            byref.setdefault(rn, i)
    # trees: the geographic tree is the path of a unit (site, building, area, unit)
    geo = [i for i, (p, t, rn, a) in nodes.items() if rn == 'geographic' and t == 5]
    geo_id = geo[0] if geo else None

    def label(i):
        p, t, rn, a = nodes[i]
        return clean_name(attr(a, 'dsp_en') or rn)

    units = {}
    for i, (p, t, rn, a) in nodes.items():
        if t != 207:
            continue
        chain = []
        j = p
        while j in nodes and j != 0:
            chain.append(j)
            j = nodes[j][0]
        chain = chain[::-1]
        if geo_id in chain:
            chain = chain[chain.index(geo_id):]
        parts = [label(c) for c in chain]
        dsp = clean_name(attr(a, 'dsp_en') or rn)
        prog = (attr(a, 'def') or '').rsplit('/', 1)[-1]
        area, equip = ('', dsp)
        if ' - ' in dsp:
            area, equip = dsp.rsplit(' - ', 1)[0], dsp.rsplit(' - ', 1)[1]
        units[i] = {'id': i, 'ref': rn, 'name': dsp, 'area': area.strip(), 'tag': equip.strip(), 'path': parts, 'program': prog,
                    'site': parts[0] if parts else '', 'building': parts[1] if len(parts) > 1 else '',
                    'device': attr(a, 'device'), 'notes': clean_name(attr(a, 'notations') or '')}
    log('units (node type 207): %d, under the geographic tree: %d' % (len(units), sum(1 for u in units.values() if geo_id is not None and u['site'] == label(geo_id))))
    ctx['units'] = units
    ctx['byref'] = byref
    # device of a unit: link type 207 from the unit to its controller module
    dev = {}
    for (lid, a, b, t, f) in links:
        if t == 207 and a.startswith('#') and '/' not in a:
            dev[a] = b
    for u in units.values():
        u['controller'] = dev.get(u['ref'], '')
    # programs
    prog_root = [i for i, (p, t, rn, a) in nodes.items() if rn == 'equipment' and p == 1000]
    progs = {}
    if prog_root:
        for c in children[prog_root[0]]:
            progs[nodes[c][2]] = c
    ctx['progs'] = progs
    used = collections.Counter(u['program'] for u in units.values())
    log('programs in /defs/equipment: %d, used by units: %d' % (len(progs), len(used)))
    # settings
    t = time.time()
    defaults = {}
    pathmap = {}
    for pname in used:
        pid = progs.get(pname)
        if pid is None or pid not in blobs:
            continue
        try:
            ns = program_nodes(zlib.decompress(blobs[pid][2:]))
        except Exception as ex:
            log('program %s: blob not read (%s)' % (pname, ex))
            continue
        pm = {}
        for q, x in flat(ns):
            pm[x['c']] = (q, x['v'])
        pathmap[pname] = pm
        defaults[pname] = {q: v for q, v in pm.values() if v is not None}
        check()
    log('program defaults decoded: %d programs, %.1f s' % (len(defaults), time.time() - t))
    t = time.time()
    own = {}
    unit_names = {}
    bad = 0
    leftover = 0
    for i, u in units.items():
        pm = pathmap.get(u['program'])
        b = blobs.get(i)
        if pm is None or b is None:
            own[i] = None
            continue
        try:
            vals, left = unit_values(zlib.decompress(b[2:]))
        except Exception:
            bad += 1
            own[i] = None
            continue
        leftover += left
        o = {}
        names = {}
        for (hi, lo), a in vals.items():
            if lo in pm and 'v' in a:
                o[pm[lo][0]] = a['v']
            # The display name of a block of this unit ("dsp_en"), set on the unit and not in the program: the point list shows this name. A name of a state text (a path with "/") is not a point name.
            if lo in pm and a.get('dsp_en') and '/' not in pm[lo][0]:
                names[pm[lo][0]] = a['dsp_en']
        own[i] = o
        if names:
            unit_names[i] = names
        if len(own) % 200 == 0:
            check()
    log('unit settings decoded: %d units, %d not read, %d bytes unread, %d values, %.1f s' % (len(own), bad, leftover, sum(len(v) for v in own.values() if v), time.time() - t))
    ctx['own'] = own
    ctx['unit_names'] = unit_names
    ctx['defaults'] = defaults
    ctx['undecoded_units'] = [i for i, v in own.items() if v is None]
    write_program_points(z, out, ctx)
    write_core(out, st, ctx)


NOISE = re.compile(r'(object_identifier|object_name|~checkout|event_enable|historical_trending|notification_class|time_stamp|~event|trend_log|notify_type|'
                   r'event_state|status_flags|limit_enable|buffer_size|log_interval|stop_when_full|record_count|total_record|description|out_of_service|'
                   r'reliability|notification_threshold|change_of_state_count|elapsed_active_time|/address$)')

AHU_BOX_TO_AHU = re.compile(r'^(asmodeani|assupplyani|asstatusani|asstaticani|asminimumani|ashdsupplyani|ascdsupplyani)/address$')
AHU_TO_BOX = re.compile(r'^(airflow\d*|airrequest\d*|runformax\d*|heatrequest\d*|coolrequest\d*)/avsaddress/string\d*$')


# Block kinds of a control program that WebCTRL lists as a point of the unit (hardware and network inputs and outputs, status and parameter blocks,
# set points, alarm events, schedules, polls). Measured on 2026-12-29: of the blocks of each kind in the programs of the 3 servers, 50% or more are
# named in the point lists of the Equipment Matrix. Logic blocks (and, sw, delay ...), trend logs (m$batx1, m$bdtx1) and PID blocks are not points.
POINT_KINDS = frozenset([
    'm$bavsx1', 'm$gaix1', 'm$eventx1', 'm$gai2x1', 'm$bmsvsx1', 'm$bbvsx1', 'm$gbix1', 'm$polltot', 'm$bavpx1', 'm$ano2x1', 'm$baix1',
    'm$bmsvpx1', 'm$baox1', 'm$bschedcs', 'm$bbix1', 'm$bbox1', 'm$bsptcs', 'm$asvi', 'm$bclockx1', 'm$baf', 'm$avscs', 'm$bnox1', 'm$pollmax',
    'm$anox1', 'modeled/bacnet/m$mbbi', 'm$bno2x1', 'm$bvscs', 'm$rs', 'm$gbi2x1', 'm$bfmx1', 'm$bmsvpx2', 'm$bmsvsx2'])


# Block kinds that are logic and never a point: of the blocks of each kind in the programs of the 3 servers (2026-12-29), none was named in a point list of the
# Equipment Matrix, and the kind has 200 blocks or more. The other kinds that are not points (trend logs, PID loops, rare kinds) are written as "others": the import
# uses their names to know that the present program still has a thing of that name, and never adds a point for them.
LOGIC_KINDS = frozenset([
    'cbprogram', 'def', 'm$add', 'm$add3', 'm$add4', 'm$addp', 'm$and', 'm$and3', 'm$and4', 'm$atd', 'm$consta$ieee', 'm$constb', 'm$delbrk', 'm$delmak', 'm$dewp',
    'm$div', 'm$divp', 'm$dta', 'm$duty', 'm$dutyp', 'm$enth', 'm$exp', 'm$ffsr', 'm$hilim', 'm$hilimp', 'm$hisel', 'm$hist2', 'm$ifeq', 'm$ifeqp', 'm$ifgt',
    'm$ifgtp', 'm$iflt', 'm$ifltp', 'm$lolim', 'm$lolimp', 'm$losel', 'm$maxon', 'm$mod', 'm$moo', 'm$mul', 'm$mulp', 'm$not', 'm$or', 'm$or3', 'm$or4', 'm$or5',
    'm$para$ieee', 'm$para$sbyt', 'm$part', 'm$peak2', 'm$pid2da', 'm$pid2ra', 'm$prime', 'm$ratio', 'm$ratiov', 'm$rnd', 'm$rt', 'm$setcl', 'm$setp1fx1', 'm$slew',
    'm$snb', 'm$statt', 'm$sub', 'm$subp', 'm$sw', 'm$swpnc', 'm$swpno', 'm$trn', 'm$tstclr', 'm$valy2', 'm$zone'])


def program_points(xml_bytes):
    """The blocks of one control program (the GCP xml of programs/<name>.equipment) -> (points, others).
    points = the real points: [[reference name, block kind, display name, label, units, network visible]].
    others = the blocks that are not points but can give a point its name: [[reference name, block kind, display name, label]] (no logic block).
    Only the blocks directly under the blocks folder are read (a block inside a macro is not a point of the unit)."""
    import xml.etree.ElementTree as ET
    # A program file holds no document type declaration. The parser itself refuses one, in every text encoding, so an untrusted file cannot expand entities.
    def refuse(*_):
        raise ValueError('document type declaration')
    guard = xml.parsers.expat.ParserCreate()
    guard.StartDoctypeDeclHandler = refuse
    guard.EntityDeclHandler = refuse
    guard.Parse(xml_bytes, True)
    root = ET.fromstring(xml_bytes)
    folder = None
    for d in root.iter('DIR'):
        if d.get('reference-name') == 'blocks':
            folder = d
            break
    points = []
    others = []
    if folder is None:
        return points, others
    for b in folder.findall('BLK'):
        kind = (b.get('definition') or '').replace('/defs/cbs/', '').lower()
        if kind in LOGIC_KINDS or kind.startswith(('m$text', 'm$sysvar', 'm$syssta')):  # logic, text labels and system variables are never a point
            continue
        shown = {}
        for d in b.findall('DIR'):
            if d.get('reference-name') == 'defaults':
                for c in d.findall('CHRSTR'):
                    if c.get('expression') in ('.display-name', 'Units', 'Network_Visible'):
                        shown[c.get('expression')] = c.get('value') or ''
        ref = b.get('reference-name') or ''
        label = b.get('gcp-text') or ''
        name = (shown.get('.display-name') or label or ref).strip()
        if kind in POINT_KINDS:
            points.append([ref, kind, name, label, shown.get('Units', ''), shown.get('Network_Visible', '')])
        elif kind.startswith('m$') or kind.startswith('modeled/'):
            others.append([ref, kind, name, label])
    return points, others


def program_modified(zz):
    """The date of the last structure change of a program file (source/info.xml structure-modified-date "YYYY.MM.DD hh:mm:ss ms") as YYYY-MM-DD, or ''."""
    try:
        m = re.search(r'structure-modified-date="(\d{4})\.(\d\d)\.(\d\d)', read_member(zz, 'source/info.xml').decode('utf-8', 'replace'))
    except KeyError:
        return ''
    return '%s-%s-%s' % (m.group(1), m.group(2), m.group(3)) if m else ''


MAX_PROGRAM_BYTES = 64 * 1024 * 1024  # the biggest program file or program xml that is read (the real ones are far below this)


def read_member(zip_file, name):
    """The bytes of one member, never more than MAX_PROGRAM_BYTES (the size in the zip header is not trusted: the stream itself is limited)."""
    with zip_file.open(name) as stream:
        data = stream.read(MAX_PROGRAM_BYTES + 1)
    if len(data) > MAX_PROGRAM_BYTES:
        raise ValueError('the file is too big')
    return data


def logic_page_blocks(z, members, pname):
    """The reference names of the blocks that the logic page of a program draws (logic/lvl<n>/<name>.jsp: mbRenderer<n>("<reference name>", x, y)). The page is a plain
    file of the backup; it names the blocks and holds no display name. [] with no page."""
    page = 'logic/lvl5/%s.jsp' % pname
    if page not in members:
        return []
    text = read_member(z, page).decode('utf-8', 'replace')
    return sorted(set(re.findall(r'mbRenderer\d*\("([\w-]+)"', text)))


def write_program_points(z, out, ctx):
    """program-points.jsonl: for each program that a unit uses, its file date and its list of real points. A program file that cannot be read gets an
    "error" text and no list: the import then keeps every point of the units of that program and says so. A program file with no readable xml also gets
    logicBlocks, the reference names on its logic page."""
    members = set(z.namelist())
    records = []
    for pname in sorted(ctx['defaults']):
        member = 'programs/%s.equipment' % pname
        if member not in members:
            records.append({'program': pname, 'error': 'the backup holds no program file'})
            continue
        try:
            zz = zipfile.ZipFile(io.BytesIO(read_member(z, member)))
            # the program xml is the biggest xml at the top of the file (its name is not always the program name)
            xml_names = [n for n in zz.namelist() if n.endswith('.xml') and '/' not in n]
            if not xml_names:
                records.append({'program': pname, 'error': 'the program file holds no program xml', 'logicBlocks': logic_page_blocks(z, members, pname)})
                continue
            xml_name = max(xml_names, key=lambda n: zz.getinfo(n).file_size)
            points, others = program_points(read_member(zz, xml_name))
            records.append({'program': pname, 'modified': program_modified(zz), 'points': points, 'others': others})
        except Exception as ex:
            records.append({'program': pname, 'error': 'the program file was not read (%s)' % ex.__class__.__name__})
        check()
    out.jsonl_file('program-points.jsonl', records)


def write_core(out, st, ctx):
    units, links, byref, nodes = ctx['units'], ctx['links'], ctx['byref'], ctx['nodes']
    # network links between units (type 7): "<unit>/<point path>" -> "<unit>/<point path>"
    net = []
    for (lid, a, b, t, f) in links:
        if t != 7:
            continue
        ua, _, pa = a.partition('/')
        ub, _, pb = b.partition('/')
        if ua in byref and ub in byref:
            net.append({'id': lid, 'from': ua, 'fromPoint': pa, 'to': ub, 'toPoint': pb})
    ctx['net'] = net
    ctx['unit_by_ref'] = {u['ref']: u for u in units.values()}
    ubr = ctx['unit_by_ref']
    # air handler of a box
    air = {}
    for l in net:
        if l['from'] in ubr and l['to'] in ubr and AHU_BOX_TO_AHU.match(l['fromPoint']):
            air.setdefault(l['from'], {}).setdefault('toAhu', set()).add(l['to'])
        if l['from'] in ubr and l['to'] in ubr and AHU_TO_BOX.match(l['fromPoint']) and l['toPoint'] in ('zoneafac', 'airrunfor', 'airhtgrequest', 'airclgrequest', 'airdmprequest'):
            air.setdefault(l['to'], {}).setdefault('fromAhu', set()).add(l['from'])
    ctx['air'] = air
    occ = collections.defaultdict(list)
    for l in net:
        if re.match(r'^occ_sensors/avsaddress/string\d*$', l['fromPoint']):
            occ[l['from']].append({'unit': l['to'], 'point': l['toPoint']})
    ctx['occ'] = occ
    for u in units.values():
        a = air.get(u['ref'], {})
        sets = (a.get('toAhu', set()) | a.get('fromAhu', set()))
        u['airHandlers'] = sorted(sets)
        u['airHandlerAgree'] = bool(a.get('toAhu') and a.get('fromAhu') and a['toAhu'] == a['fromAhu'])
        u['occupancySources'] = occ.get(u['ref'], [])
        u['ownCount'] = len(ctx['own'].get(u['id']) or {})
        if ctx['unit_names'].get(u['id']):
            u['names'] = ctx['unit_names'][u['id']]
    # units.jsonl
    def urec(u):
        r = dict(u)
        r['airHandlers'] = [{'ref': x, 'name': ubr[x]['name'] if x in ubr else ''} for x in u['airHandlers']]
        return r
    out.jsonl_file('units.jsonl', (urec(u) for u in sorted(units.values(), key=lambda u: u['id'])))
    out.jsonl_file('links.jsonl', net)
    # settings (every own value) and settings-small (the same without housekeeping values; the proposed sync size)
    out.jsonl_file('settings.jsonl', ({'ref': u['ref'], 'program': u['program'], 'saved': ctx['own'].get(u['id'])} for u in sorted(units.values(), key=lambda u: u['id'])))
    def small(o):
        return None if o is None else {k: v for k, v in o.items() if not NOISE.search(k)}
    out.jsonl_file('settings-small.jsonl', ({'ref': u['ref'], 'program': u['program'], 'saved': small(ctx['own'].get(u['id']))} for u in sorted(units.values(), key=lambda u: u['id'])))
    nunits = collections.Counter(u['program'] for u in units.values())
    out.jsonl_file('program-defaults.jsonl', ({'program': p, 'units': nunits[p], 'default': small(d)} for p, d in sorted(ctx['defaults'].items())))
    if ctx.get('full_defaults'):
        out.jsonl_file('program-defaults-full.jsonl', ({'program': p, 'units': nunits[p], 'default': d} for p, d in sorted(ctx['defaults'].items())))
    # air-handlers.csv: the file format of "Import air handlers" (Equipment Checklist): columns building, unit, air_handler (row_id and project left empty).
    # unit and air_handler hold the FULL display name ("Room 101 - VAV-1"): the Equipment Matrix names a box by its full name (measured on the matrix of this server).
    rows = []
    for u in sorted(units.values(), key=lambda u: (u['building'], u['name'])):
        if len(u['airHandlers']) != 1:
            continue
        ah = ubr[u['airHandlers'][0]]
        rows.append(['', '', u['building'], u['name'], ah['name'], u['tag'], ah['tag'], u['ref'], ah['ref'], 'both' if u['airHandlerAgree'] else 'one direction'])
    out.csv_file('air-handlers.csv', ['row_id', 'project', 'building', 'unit', 'air_handler', 'unit_tag', 'air_handler_tag', 'unit_ref', 'air_handler_ref', 'link_direction'], rows)
    multi = [u for u in units.values() if len(u['airHandlers']) > 1]
    log('air handlers: %d units with exactly one air handler, %d with several (left out of air-handlers.csv, in units.jsonl)' % (len(rows), len(multi)))


def stage_schedules(out, ctx):
    """Schedules: the blobs of schedule groups (node type 31) and of nodes with a ~schedules folder (type 502 owners).
    A sched node = a name (dsp_en), a priority, a category (def), a days mask (days) and a list of switch times (s<minutes>).
    A time with no def has the category default value (link "defaultvalue" of the schedule category); only a def that ends in /occ is named."""
    nodes, blobs = ctx['nodes'], ctx['blobs']
    linkto = {lid: b for (lid, a, b, t, f) in ctx['links']}
    ubr = ctx['unit_by_ref']

    def label(i):
        p, t, rn, a = nodes[i]
        return clean_name(attr(a, 'dsp_en') or rn)

    recs = []
    nsched = 0
    for i, b in blobs.items():
        if i not in nodes or nodes[i][1] in (207, 253, 200, 205):
            continue
        try:
            ns, _ = parse_top(zlib.decompress(b[2:]))
        except Exception:
            continue
        scheds = []
        members = []
        for q, x in flat(ns):
            if x['t'] == 20 and x['at'].get('def', '').startswith('#schedulecategories') and 'dsp_en' in x['at']:
                kids = {c['name']: c for c in x['ch']}
                tr = []
                for c in (kids.get('schedule') or {'ch': []})['ch']:
                    h = (c['v'] or '').split(':')
                    mins = int(h[0]) * 60 + int(h[1]) if len(h) > 1 and h[0].isdigit() and h[1].isdigit() else None
                    d = c['at'].get('def', '')
                    tr.append({'time': '%02d:%02d' % (mins // 60, mins % 60) if mins is not None else c['v'], 'category_value': d.rsplit('/', 1)[-1] if d else 'default'})
                tr.sort(key=lambda r: r['time'])
                other = {c['name']: c['v'] for c in x['ch'] if c['name'] not in ('schedule', 'days') and c['v'] is not None}
                scheds.append({'name': clean_name(x['at']['dsp_en']), 'priority': x['at'].get('priority'), 'category': x['at']['def'].rsplit('/', 1)[-1],
                               'days': (kids.get('days') or {}).get('v'), 'transitions': tr, 'other': other})
            elif x['t'] == 3 and x['at'].get('tar', '').startswith('link') and '/' not in q.strip('/').replace('members/', '', 1):
                tgt = linkto.get(int(x['at']['tar'][4:]) if x['at']['tar'][4:].isdigit() else -1)
                if tgt and tgt.startswith('#'):
                    members.append(tgt)
        if scheds or members:
            chain = []
            j = nodes[i][0]
            while j in nodes and j != 0:
                chain.append(label(j))
                j = nodes[j][0]
            chain = chain[::-1]
            if chain[:2] == ['root', 'trees']:
                chain = chain[2:]
            chain = chain[::-1]
            recs.append({'owner': label(i), 'ownerNode': i, 'ownerType': nodes[i][1], 'scope': '/' + '/'.join(chain[::-1]),
                         'members': [{'ref': m, 'name': ubr[m]['name'] if m in ubr else ''} for m in members], 'schedules': scheds})
            nsched += len(scheds)
        check()
    ctx['schedule_groups'] = len(recs)
    ctx['schedule_count'] = nsched
    out.jsonl_file('schedules.jsonl', recs)
    log('schedules: %d owners, %d schedules, %d member links' % (len(recs), nsched, sum(len(r['members']) for r in recs)))


def stage_pictures(z, out, st, ctx):
    units = ctx['units']
    names = z.namelist()
    logic = {}
    for n in names:
        m = re.match(r'^logic/lvl5/(.+?)@\d+\.png$', n)
        if m:
            logic[m.group(1)] = n
    log('logic pictures in the zip: %d programs' % len(logic))
    rows = []
    done = set()
    for pname, member in sorted(logic.items()):
        us = [u for u in units.values() if u['program'] == pname]
        if not us:
            continue
        fname = 'pictures/logic-%s.png' % pname
        with open(out.path(fname), 'wb') as f:
            f.write(z.read(member))
        done.add(pname)
        for u in us:
            rows.append(['logic-%s.png' % pname, u['building'], u['name'], 'properties: control program tab', '', '', '/' + '/'.join(u['path']), u['ref']])
        check()
    log('logic pictures written: %d programs, %d unit rows' % (len(done), len(rows)))
    # graphics pages: a .view is a zip with source.cjv (the page) and preview.png (a picture of the page)
    refs = {u['ref']: u for u in units.values()}
    views = [n for n in names if re.match(r'^views/graphics/[^/]+\.view$', n)]
    log('graphics views in the zip (top folder, not Changes/): %d' % len(views))
    token = re.compile(rb'#[a-z0-9_.\-]+')
    nviews = 0
    nrows = 0
    for n in views:
        try:
            vz = zipfile.ZipFile(io.BytesIO(z.read(n)))
            src = vz.read('source.cjv')
            hit = {t.decode() for t in token.findall(src)} & set(refs)
            if not hit:
                continue
            vname = os.path.basename(n)[:-5]
            prev = None
            if 'preview.png' in vz.namelist():
                prev = vz.read('preview.png')
        except Exception as ex:
            log('view %s not read (%s)' % (n, ex))
            continue
        if prev is None:
            continue
        with open(out.path('pictures/graphic-%s.png' % vname), 'wb') as f:
            f.write(prev)
        nviews += 1
        for r in sorted(hit):
            u = refs[r]
            rows.append(['graphic-%s.png' % vname, u['building'], u['name'], 'graphic', '', '', '/' + '/'.join(u['path']), u['ref']])
            nrows += 1
        check()
    log('graphic previews written: %d views, %d unit rows' % (nviews, nrows))
    out.csv_file('picture-list.csv', ['file', 'library', 'equipment_or_program', 'page_shown', 'cited_in_audit', 'disposition', 'location', 'unit_ref'], rows)


def fmt_audit_date(s):
    # "2026-11-30 17:00:02.123" (a timestamp) -> "11/30/2026 5:00:02 PM"
    m = re.match(r'(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d):(\d\d)', s or '')
    if not m:
        return s or ''
    h = int(m.group(4))
    ap = 'AM' if h < 12 else 'PM'
    h12 = h % 12 or 12
    return '%d/%d/%s %d:%s:%s %s' % (int(m.group(2)), int(m.group(3)), m.group(1), h12, m.group(5), m.group(6), ap)


def stage_audit(z, out, st, ctx):
    names = z.namelist()
    if 'dbbackup/audit.dmp' not in names:
        raise Stop('the zip has no member dbbackup/audit.dmp')
    pg = PgDump(z.open('dbbackup/audit.dmp'), 'audit.dmp')
    e = pg.table('auditlogdata')
    cols = pg.columns(e)
    log('audit.dmp: columns %s' % ', '.join(cols))
    ix = {c: i for i, c in enumerate(cols)}
    rows = []
    unit_events = []  # (date stamp, summary, details, unit reference) of the events that tell what happened to a unit; the table is read once
    ubr = ctx.get('unit_by_ref') or {}
    resolved = 0
    for r in pg.rows(e):
        loc = r[ix['display_name_']] or r[ix['reference_name_']] or ''
        u = ubr.get(r[ix['reference_name_']] or '')
        if u:  # the same WebCTRL path form as the Location column of the points list: /site/building/area/unit
            loc = '/' + '/'.join(u['path'] + [u['name']])
            resolved += 1
        det = (r[ix['change_details_']] or '').replace('\\000d\\000a', '\n').replace('\\000a', '\n').replace('\\000d', '\n').replace('\\|', '|')
        rows.append([fmt_audit_date(r[ix['date_stamp_']]), r[ix['summary_']] or '', det.rstrip('\n'), loc, r[ix['operator_']] or ''])
        if 'definition' in det.lower() or 'display-name_en changed from' in det or 'Delete Equipment' in (r[ix['summary_']] or ''):
            unit_events.append((r[ix['date_stamp_']], r[ix['summary_']] or '', det, r[ix['reference_name_']] or ''))
    log('audit rows: %d, location resolved to a unit path: %d' % (len(rows), resolved))
    ctx['audit_rows'] = len(rows)
    out.csv_file('audit-log.csv', ['Date', 'Description', 'Details', 'Location', 'Operator'], rows)
    write_unit_changes(unit_events, ubr, out)


def write_unit_changes(events, ubr, out):
    """unit-changes.jsonl: the operator changes of the audit log that tell the Equipment Matrix what happened to a unit after its matrix row was made.
      { kind:'definition', ref, date (YYYY-MM-DD), from, to }   the newest change of the control program of a unit ("Changed the definition for this control program from A to B")
      { kind:'name', ref, date, from, to }                      each change of the display name of a unit ("#ref.display-name_en changed from "A" to "B"")
      { kind:'point', ref (the unit), block (reference name of the block, lower case), date, from, to }  each change of the display name of a block of a unit
      { kind:'deleted', text, date }  each "Delete Equipment: Deleting control program - <area> / <name>"
    The import marks a matrix point as "not in the present program" only for a unit whose program changed after the matrix was imported; a rename
    joins the unit to its old row; a deletion is the proof that a row has left WebCTRL."""
    newest = {}
    records = []
    for date_stamp, summary, det, ref in events:
        stamp = re.match(r'(\d{4}-\d\d-\d\d)', date_stamp or '')
        if not stamp:
            continue
        day = stamp.group(1)
        text = summary + ' ' + det
        m = re.search(r'Changed the definition for this control program from (\S+) to (\S+)', text)
        if m:
            was, now, uref = m.group(1), m.group(2), ref
        else:
            m = re.search(r'(#\S+?)\.definition changed from "/defs/equipment/([^"]+)" to "/defs/equipment/([^"]+)"', det)
            was, now, uref = (m.group(2), m.group(3), m.group(1)) if m else (None, None, None)
        if m and uref in ubr and (uref not in newest or day >= newest[uref]['date']):
            newest[uref] = {'kind': 'definition', 'ref': uref, 'date': day, 'from': was, 'to': now}
        n = re.search(r'(#\S+?)\.display-name_en changed from "(.*?)" to "(.*)"\s*$', det.split('\n')[0])
        if n:  # a unit that was renamed and later got another reference name is not in ubr under the old reference: the line is kept, the lineage of names joins the old row to the unit
            records.append({'kind': 'name', 'ref': n.group(1), 'date': day, 'from': n.group(2), 'to': n.group(3)})
        for line in det.split('\n'):  # the display name of a block of a unit ("ef_enb.display-name_en changed from "A" to "B""): the point list shows this name
            b = re.match(r'([A-Za-z0-9_\-]+)\.display-name_en changed from "(.*?)" to "(.*)"\s*$', line)
            if b and ref in ubr:
                records.append({'kind': 'point', 'ref': ref, 'block': b.group(1).lower(), 'date': day, 'from': b.group(2), 'to': b.group(3)})
        d = re.match(r'Deleting control program - (.+)', det.split('\n')[0]) if 'Delete Equipment' in summary else None
        if d:
            records.append({'kind': 'deleted', 'text': d.group(1).strip(), 'date': day})
    records.sort(key=lambda r: (r['kind'], r['date'], r.get('ref', ''), r.get('block', ''), r.get('text', '')))
    out.jsonl_file('unit-changes.jsonl', [newest[k] for k in sorted(newest)] + records)


def stage_alarms(z, out, st, ctx):
    if 'dbbackup/event.dmp' not in z.namelist():
        raise Stop('the zip has no member dbbackup/event.dmp')
    pg = PgDump(z.open('dbbackup/event.dmp'), 'event.dmp')
    e = pg.table('event_record')
    cols = pg.columns(e)
    n = 0
    recs = []
    for r in pg.rows(e):
        n += 1
        recs.append(dict(zip(cols, r)))
    out.jsonl_file('alarm-events.jsonl', recs)
    ctx['alarm_rows'] = n


def stage_trend(z, out, st, ctx, export_newest):
    pg = PgDump(z.open('dbbackup/trend.dmp'), 'trend.dmp')
    log('trend.dmp: %d objects; reading forward to the datasource list (about 2.3 GB of data to skip)' % len(pg.toc))
    e = pg.table('datasources')
    cols = pg.columns(e)
    ix = {c: i for i, c in enumerate(cols)}
    ubr = ctx.get('unit_by_ref') or {}
    rows = []
    unit_pts = collections.Counter()
    for r in pg.rows(e):
        sp = r[ix['source_path']] or ''
        ref, _, rel = sp.partition('/')
        rows.append([r[ix['tid']], ref, r[ix['relative_path']] or rel, r[ix['source_property']] or '', r[ix['oldest_sample_time']] or '', r[ix['newest_sample_time']] or '', r[ix['record_count']] or ''])
        if ref in ubr:
            unit_pts[ref] += 1
    ctx['trend_points'] = len(rows)
    ctx['trend_points_on_units'] = sum(unit_pts.values())
    ctx['trend_units'] = len(unit_pts)
    out.csv_file('trend-points.csv', ['tid', 'unit_ref', 'point_path', 'source_property', 'oldest_sample', 'newest_sample', 'record_count'], rows)
    log('trend points: %d, on %d units (%d points)' % (len(rows), len(unit_pts), sum(unit_pts.values())))
    if export_newest > 0:
        names = [i for i in z.infolist() if re.match(r'^webapp_public/trendexport/exportartifacts/processed/.+\.zip$', i.filename)]
        by = collections.defaultdict(list)
        for i in names:
            m = re.match(r'.*/processed/(.+)_hourly_.*?(\d\d)-(\d\d)-(\d{4})-(\d\d)_', i.filename)
            if m:
                by[m.group(1)].append(((m.group(4), m.group(2), m.group(3), m.group(5)), i))
        for b, lst in sorted(by.items()):
            lst.sort(key=lambda x: x[0])
            for key, i in lst[-export_newest:]:
                with open(out.path('trendzips/' + os.path.basename(i.filename)), 'wb') as f:
                    f.write(z.read(i))
                log('trend export copied: %s (%d bytes)' % (os.path.basename(i.filename), i.file_size))
        ctx['trend_export_files'] = len(names)


def main():
    ap = argparse.ArgumentParser(description='WebCTRL full backup -> CompanyHub pack')
    ap.add_argument('zip')
    ap.add_argument('out')
    ap.add_argument('--time-limit', type=int, default=0, help='seconds; 0 = none')
    ap.add_argument('--mem-limit-mb', type=int, default=2000)
    ap.add_argument('--stages', default='core,schedules,pictures,audit,alarms,trend')
    ap.add_argument('--no-csv-stamp', action='store_true')
    ap.add_argument('--full-defaults', action='store_true', help='also write program-defaults-full.jsonl (every default value, about 57 MB)')
    ap.add_argument('--trend-export-newest', type=int, default=0, help='copy the newest N hourly Trend Export zips of each building into the pack')
    a = ap.parse_args()
    MEM_LIMIT[0] = a.mem_limit_mb
    if a.time_limit:
        DEADLINE[0] = T0 + a.time_limit
    stages = [s for s in a.stages.split(',') if s]
    if not os.path.isfile(a.zip):
        print('STOP: the file %s does not exist' % a.zip)
        return 2
    ctx = {'full_defaults': a.full_defaults}
    try:
        z = zipfile.ZipFile(a.zip)
        st = read_stamp(z)
        log('backup: server "%s", date %s, %s, build %s' % (st['server'], st['backupLocal'], st['software'], st['build']))
        out = Out(a.out, st, not a.no_csv_stamp)
        for s in stages:
            if s != 'core' and 'units' not in ctx and s in ('pictures', 'trend', 'schedules'):
                raise Stop('stage %s needs stage core first' % s)
            log('--- stage %s' % s)
            if s == 'core':
                stage_core(z, out, st, ctx)
            elif s == 'schedules':
                stage_schedules(out, ctx)
            elif s == 'pictures':
                stage_pictures(z, out, st, ctx)
            elif s == 'audit':
                stage_audit(z, out, st, ctx)
            elif s == 'alarms':
                stage_alarms(z, out, st, ctx)
            elif s == 'trend':
                stage_trend(z, out, st, ctx, a.trend_export_newest)
            else:
                raise Stop('unknown stage %s' % s)
        info = {'zip': os.path.basename(a.zip), 'zipBytes': os.path.getsize(a.zip), 'stages': stages, 'rows': ctx.get('rows', {}),
                'units': len(ctx.get('units', {})), 'programsUsed': len(ctx.get('defaults', {})), 'networkLinks': len(ctx.get('net', [])),
                'scheduleOwners': ctx.get('schedule_groups'), 'schedules': ctx.get('schedule_count'), 'auditRows': ctx.get('audit_rows'), 'alarmRows': ctx.get('alarm_rows'), 'trendPoints': ctx.get('trend_points'),
                'seconds': round(time.time() - T0, 1), 'peakMemoryMB': peak_mb(), 'fileBytes': out.sizes,
                'note': 'The pack is the state of the server on the backup date. Trend samples are not in the pack.'}
        out.json_file('pack-info.json', info)
        log('done. peak memory %s MB' % (('%.0f' % peak_mb()) if peak_mb() else 'unknown'))
        return 0
    except Stop as ex:
        print('STOP: %s' % ex)
        return ex.code
    except zipfile.BadZipFile as ex:
        print('STOP: the file is not a readable zip (%s)' % ex)
        return 2
    except KeyError as ex:
        print('STOP: a member is missing in the zip: %s' % ex)
        return 2


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    sys.exit(main())
