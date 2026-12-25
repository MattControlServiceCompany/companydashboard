#!/usr/bin/env python
"""
Run EnergyPlus on one model folder and read the results.

Usage : python run_model.py <data folder> <energyplus folder> <run name> [--time-limit 3000]
Steps : in.epJSON -> in.idf (ConvertInputFormat) -> expanded.idf (ExpandObjects) -> field values of expanded-edits.json -> energyplus in <run>/out
Writes: <run>/results.json  (errors, monthly meters, monthly values by object)  and  <run>/hourly.npz (hourly values by zone)
STOPS with exit 2 when EnergyPlus reports a severe or fatal error.
"""
import sys, os, json, subprocess, sqlite3, re, argparse, time
import numpy as np


# size name in the EnergyPlus size table -> field name in the expanded input (the ExpandObjects comments use older field names)
ALIAS = {('pump:variablespeed', 'design flow rate'): 'rated volumetric flow rate', ('pump:variablespeed', 'design power consumption'): 'rated power consumption',
         ('airterminal:singleduct:parallelpiu:reheat', 'maximum primary air flow rate'): 'maximum primary air volume flow rate',
         ('airterminal:singleduct:parallelpiu:reheat', 'maximum secondary air flow rate'): 'maximum secondary air volume flow rate',
         ('airterminal:singleduct:parallelpiu:reheat', 'maximum reheat water flow rate'): 'max reheat water flow',
         ('airterminal:singleduct:vav:reheat', 'maximum reheat water flow rate'): 'maximum hot water or steam flow rate',
         ('boiler:hotwater', 'design water flow rate'): 'max design boiler water flow rate',
         ('chiller:electric:eir', 'reference chilled water flow rate'): 'reference evaporator volumetric water flow rate',
         ('chiller:electric:eir', 'reference condenser fluid flow rate'): 'reference condenser volumetric water flow rate',
         ('coolingtower:singlespeed', 'fan power at design air flow rate'): 'design fan power',
         ('coolingtower:singlespeed', 'u-factor times area value at design air flow rate'): 'design u-factor times area value',
         ('plantloop', 'maximum loop flow rate'): 'maximum loop volumetric flow rate', ('condenserloop', 'maximum loop flow rate'): 'maximum loop volumetric flow rate',
         ('plantloop', 'plant loop volume'): 'volume of the plant loop', ('condenserloop', 'condenser loop volume'): 'volume of the plant loop'}


def apply_sizes(lines, sql):
    """Replace 'autosize' in the expanded input by the size that EnergyPlus calculated in another run (table ComponentSizes of its eplusout.sql)."""
    con = sqlite3.connect('file:' + os.path.abspath(sql).replace('\\', '/') + '?mode=ro', uri=True)
    sizes = {}
    for ctype, cname, desc, value, units in con.execute('select CompType, CompName, Description, Value, Units from ComponentSizes'):
        d = desc.lower()
        for pre in ('design size ', 'user-specified '):
            if d.startswith(pre):
                d = d[len(pre):]
        d = re.sub(r'\s*[\[{(].*$', '', d).strip()
        d = ALIAS.get((ctype.lower(), d), d)
        sizes.setdefault((ctype.lower(), cname.lower()), {})[d] = value
    con.close()
    used = set()
    n = 0
    i = 0
    while i < len(lines):
        if lines[i][:1] not in (' ', '!', '') and i + 1 < len(lines):
            head = lines[i].strip().rstrip(',').lower()
            nm = lines[i + 1].split('!')[0].strip().rstrip(',;').lower()
            j = i + 1
            while j < len(lines) and ';' not in lines[j].split('!')[0]:
                j += 1
            sz = sizes.get((head, nm))
            if sz:
                for k in range(i + 1, min(j + 1, len(lines))):
                    if '!-' not in lines[k]:
                        continue
                    val, label = lines[k].split('!-', 1)
                    if val.strip().rstrip(',;').lower() != 'autosize':
                        continue
                    lab = re.sub(r'\s*[\[{(].*$', '', label.strip().lower()).strip()
                    if lab in sz:
                        end = ';' if ';' in val else ','
                        lines[k] = '  %.8g%s    !- %s' % (sz[lab], end, label.strip())
                        used.add((head, nm, lab))
                        n += 1
            i = j
        i += 1
    left = {}
    for (head, nm), sz in sizes.items():
        for lab in sz:
            if (head, nm, lab) not in used:
                left[(head, lab)] = left.get((head, lab), 0) + 1
    return lines, n, sorted(['%s | %s | %d' % (h, l, c) for (h, l), c in left.items()])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('data')
    ap.add_argument('eplus')
    ap.add_argument('run')
    ap.add_argument('--time-limit', type=int, default=3000)
    ap.add_argument('--sizes-from', default='', help='what-if run: take each size that EnergyPlus calculated in this base run (chiller, tower, pumps, boiler, coils, fans), so that the equipment is the same')
    ap.add_argument('--read-only', action='store_true', help='do not run; read the results of the last run again')
    a = ap.parse_args()
    run = os.path.abspath(os.path.join(a.data, 'model', 'runs', a.run))
    outd = os.path.join(run, 'out')
    epw = os.path.abspath(os.path.join(a.data, 'weather', 'model-year-2026.epw'))
    t0 = time.time()
    if not a.read_only:
        r = subprocess.run([os.path.join(a.eplus, 'ConvertInputFormat.exe'), 'in.epJSON'], cwd=run, capture_output=True, text=True, timeout=300)
        if not os.path.exists(os.path.join(run, 'in.idf')):
            print(r.stdout[-2000:], r.stderr[-2000:])
            raise SystemExit('STOP: no in.idf from ConvertInputFormat')
        # HVAC templates -> full objects (ExpandObjects reads Energy+.idd and in.idf in its folder, writes expanded.idf)
        import shutil
        for fn in ('expanded.idf', 'expandedidf.err'):
            if os.path.exists(os.path.join(run, fn)):
                os.remove(os.path.join(run, fn))
        shutil.copyfile(os.path.join(a.eplus, 'Energy+.idd'), os.path.join(run, 'Energy+.idd'))
        try:
            subprocess.run([os.path.join(a.eplus, 'ExpandObjects.exe')], cwd=run, capture_output=True, text=True, timeout=300)
        finally:
            os.remove(os.path.join(run, 'Energy+.idd'))
        if not os.path.exists(os.path.join(run, 'expanded.idf')):
            raise SystemExit('STOP: no expanded.idf from ExpandObjects; see expandedidf.err')
        # values that the templates cannot hold (model/runs/<run>/expanded-edits.json from build_model.py)
        edits = json.load(open(os.path.join(run, 'expanded-edits.json'), encoding='utf-8')) if os.path.exists(os.path.join(run, 'expanded-edits.json')) else []
        lines = open(os.path.join(run, 'expanded.idf'), encoding='utf-8', errors='replace').read().split('\n')
        want = {}
        for cls, name, label, value in edits:
            want.setdefault((cls.lower(), name.lower()), {})[label] = value
        done = 0
        i = 0
        while i < len(lines):
            head = lines[i].strip().rstrip(',').lower()
            if lines[i][:1] not in (' ', '!', '') and i + 1 < len(lines):
                nm = lines[i + 1].split('!')[0].strip().rstrip(',;').lower()
                todo = want.get((head, nm))
                j = i + 1
                while j < len(lines) and ';' not in lines[j].split('!')[0]:
                    j += 1
                if todo:
                    for k in range(i + 1, min(j + 1, len(lines))):
                        if '!-' in lines[k]:
                            label = lines[k].split('!-', 1)[1].strip()
                            if label in todo:
                                end = ';' if ';' in lines[k].split('!')[0] else ','
                                lines[k] = '  %s%s    !- %s' % (todo.pop(label), end, label)
                                done += 1
                    if todo:
                        raise SystemExit('STOP: field not found in %s "%s": %s' % (head, nm, list(todo)))
                    del want[(head, nm)]
                i = j
            i += 1
        if want:
            raise SystemExit('STOP: objects not found in expanded.idf: %s' % list(want)[:5])
        if a.sizes_from:
            lines, rep_n, no_match = apply_sizes(lines, os.path.join(a.data, 'model', 'runs', a.sizes_from, 'out', 'eplusout.sql'))
            json.dump({'base_run': a.sizes_from, 'fields_set': rep_n, 'sizes_without_an_autosize_field': no_match}, open(os.path.join(run, 'sizes-from-base.json'), 'w', encoding='utf-8'), indent=1)
            print('expanded.idf: %d autosize fields set to the sizes of run %s; %d kinds of size without an autosize field (sizes-from-base.json)' % (rep_n, a.sizes_from, len(no_match)))
        open(os.path.join(run, 'expanded.idf'), 'w', encoding='utf-8').write('\n'.join(lines))
        print('expanded.idf: %d field values set from expanded-edits.json' % done)
        try:
            r = subprocess.run([os.path.join(a.eplus, 'energyplus.exe'), '-w', epw, '-d', 'out', 'expanded.idf'], cwd=run, capture_output=True, text=True, timeout=a.time_limit)
        except subprocess.TimeoutExpired:
            raise SystemExit('STOP: EnergyPlus did not end in %d s (the program was stopped)' % a.time_limit)
        open(os.path.join(run, 'energyplus-console.txt'), 'w', encoding='utf-8').write(r.stdout + '\n' + r.stderr)
    err = open(os.path.join(outd, 'eplusout.err'), encoding='utf-8', errors='replace').read()
    mm = re.findall(r'(\d+) Warning; (\d+) Severe Errors', err)
    warnings, severe = (max(int(x[0]) for x in mm), max(int(x[1]) for x in mm)) if mm else (None, None)
    done = 'EnergyPlus Completed Successfully' in err
    sev_lines = [l.strip() for l in err.split('\n') if '** Severe  **' in l or '**  Fatal  **' in l]
    kinds = {}
    for l in err.split('\n'):
        if '** Warning **' in l:
            k = re.sub(r'[0-9.]+', '#', re.sub(r'"[^"]*"|=\S+', '', l.split('** Warning **')[1])).strip()[:90]
            kinds[k] = kinds.get(k, 0) + 1
    res = {'run': a.run, 'completed': done, 'warnings': warnings, 'severe_errors': severe, 'severe_lines': sev_lines[:40], 'seconds': round(time.time() - t0),
           'warning_kinds': sorted(kinds.items(), key=lambda kv: -kv[1])[:25]}
    print('completed %s, warnings %s, severe errors %s, %d s' % (done, warnings, severe, res['seconds']))
    for l in sev_lines[:25]:
        print('  ', l[:300])
    if not done or severe:
        json.dump(res, open(os.path.join(run, 'results.json'), 'w', encoding='utf-8'), indent=1)
        tail = [l for l in err.split('\n') if l.strip()][-12:]
        print('\n'.join(l[:300] for l in tail))
        raise SystemExit(2)
    db = sqlite3.connect(os.path.join(outd, 'eplusout.sql'))
    cur = db.cursor()
    dic = cur.execute('select ReportDataDictionaryIndex, IsMeter, KeyValue, Name, ReportingFrequency, Units from ReportDataDictionary').fetchall()
    # month of each monthly time index: the model year is January to December in file order
    monthly = {}
    hourly = {}
    for idx, is_meter, key, name, freq, units in dic:
        vals = [v for (v,) in cur.execute('select rd.Value from ReportData rd join Time t on t.TimeIndex = rd.TimeIndex where rd.ReportDataDictionaryIndex = ? and (t.WarmupFlag is null or t.WarmupFlag = 0) and t.EnvironmentPeriodIndex = (select max(EnvironmentPeriodIndex) from EnvironmentPeriods) order by rd.TimeIndex', (idx,))]
        if freq == 'Monthly' and len(vals) == 12:
            monthly.setdefault(name, {})[key or name] = {'units': units, 'values': vals}
        elif freq == 'Hourly' and len(vals) == 8760:
            hourly['%s|%s' % (name, key)] = np.array(vals, dtype=np.float32)
    res['monthly'] = monthly
    res['hourly_series'] = len(hourly)
    res['not_read'] = [(n, k, f) for (i, im, k, n, f, u) in dic if not ((f == 'Monthly' and n in monthly and (k or n) in monthly[n]) or (f == 'Hourly' and '%s|%s' % (n, k) in hourly))][:20]
    unmet = cur.execute("select RowName, Value from TabularDataWithStrings where ReportName='AnnualBuildingUtilityPerformanceSummary' and TableName='Comfort and Setpoint Not Met Summary'").fetchall()
    res['hours_setpoint_not_met'] = {r: v.strip() for r, v in unmet}
    area = cur.execute("select Value from TabularDataWithStrings where ReportName='AnnualBuildingUtilityPerformanceSummary' and TableName='Building Area' and RowName='Total Building Area'").fetchall()
    res['total_building_area_m2'] = float(area[0][0]) if area else None
    db.close()
    np.savez_compressed(os.path.join(run, 'hourly.npz'), **{k.replace('/', '_'): v for k, v in hourly.items()})
    json.dump(res, open(os.path.join(run, 'results.json'), 'w', encoding='utf-8'), indent=1)
    print('monthly values:', {k: len(v) for k, v in monthly.items()})
    print('hourly series:', len(hourly), '; building area m2:', res['total_building_area_m2'], '; hours set point not met:', res['hours_setpoint_not_met'])
    for k in ('Electricity:Facility', 'NaturalGas:Facility'):
        if k in monthly:
            v = list(monthly[k].values())[0]
            print(k, v['units'], 'year total %.0f kWh' % (sum(v['values']) / 3.6e6))
    print('warning kinds:', res['warning_kinds'][:12])


if __name__ == '__main__':
    main()
