#!/usr/bin/env python
"""
Weather file of the model year for EnergyPlus, from NASA POWER hourly data (US government, free, no key).

Usage : python -I build_weather.py <building-config.json> <weather folder>
Reads : <weather folder>/raw/power-met-*.json and power-rad-*.json (downloaded when missing; the request carries only the
        coordinates of the city).
Writes: <weather folder>/model-year-2026.epw, weather-hourly.csv, weather-sources.json

Model year: January to November 2026, then December 2025. All times Central Standard Time (UTC-6), no daylight saving shift.
EPW hour H = the hour that ends at H:00. POWER label HH (UTC) = the hour that starts at HH:00 UTC (checked: the daily peak of
the sun is at label 17 to 18 UTC = 11 to 12 CST, solar noon of -94.65 is 12:19 CST).

Why not NOAA station data: the NOAA hourly archive (Integrated Surface Database) ends on 2025-08-27 for the two Kansas City
stations 724463-13988 and 724460-03947; the 2026 files do not exist (checked 2026-12-24, HTTP 404).
Hole in the source: POWER has no sun and no sky infrared values after 2026-09-30 23:00 UTC. For these hours the sun of the same
date and hour of 2025 is used, and sky infrared of 2025 is scaled with (air temperature 2026 / 2025)^4 in kelvin. Each such
hour has "filled" = 1 in weather-hourly.csv. This is an engineering assumption.
"""
import sys, os, json, csv, math, datetime, hashlib, urllib.request

API = "https://power.larc.nasa.gov/api/temporal/hourly/point?community=RE&longitude={lon}&latitude={lat}&format=JSON&time-standard=utc&parameters={par}&start={a}&end={b}"
MET = "T2M,T2MDEW,PS,WS10M,WD10M"
RAD = "ALLSKY_SFC_SW_DWN,ALLSKY_SFC_SW_DNI,ALLSKY_SFC_SW_DIFF,ALLSKY_SFC_LW_DWN"
FILES = [("power-met-20251001-20251130.json", MET, "20251001", "20251130"), ("power-met-20251201-20251231.json", MET, "20251201", "20251231"),
         ("power-met-20260101-20261130.json", MET, "20260101", "20261130"), ("power-met-20261201-20261201.json", MET, "20261201", "20261201"),
         ("power-rad-20251001-20251231.json", RAD, "20251001", "20251231"), ("power-rad-20260101-20261130.json", RAD, "20260101", "20261130")]


def model_hours(year=2026):
    out = []
    t = datetime.datetime(year, 1, 1)
    while t < datetime.datetime(year, 12, 1):
        out.append(t)
        t += datetime.timedelta(hours=1)
    t = datetime.datetime(year - 1, 12, 1)
    while t < datetime.datetime(year, 1, 1):
        out.append(t)
        t += datetime.timedelta(hours=1)
    return out


def main():
    cfg = json.load(open(sys.argv[1], encoding='utf-8'))
    root = sys.argv[2]
    raw = os.path.join(root, 'raw')
    os.makedirs(raw, exist_ok=True)
    lat, lon, tz = cfg['latitude'], cfg['longitude'], cfg['time_zone_hours']
    data = {}
    sources = []
    elev = None
    for name, par, a, b in FILES:
        path = os.path.join(raw, name)
        url = API.format(lon=lon, lat=lat, par=par, a=a, b=b)
        if not os.path.exists(path):
            req = urllib.request.Request(url, headers={'User-Agent': 'generic-client'})
            with urllib.request.urlopen(req, timeout=120) as r, open(path, 'wb') as fh:
                fh.write(r.read())
        blob = open(path, 'rb').read()
        d = json.loads(blob.decode('utf-8'))
        elev = d['geometry']['coordinates'][2]
        for k, v in d['properties']['parameter'].items():
            data.setdefault(k, {}).update(v)
        sources.append({'file': 'raw/' + name, 'url': url, 'bytes': len(blob), 'sha256': hashlib.sha256(blob).hexdigest(),
                        'title': d['header']['title'], 'time_standard': d['header']['time_standard'],
                        'units': {k: d['parameters'][k]['units'] for k in d['parameters']}})

    def val(par, t_utc):
        v = data[par].get(t_utc.strftime('%Y%m%d%H'))
        return None if v is None or v == -999 else float(v)

    hours = model_hours()
    rows = []
    filled = {'sun': 0, 'sky_infrared': 0}
    for t in hours:
        u = t - datetime.timedelta(hours=tz)            # start of the hour in UTC
        r = {'t': t}
        for k, par in (('db', 'T2M'), ('dp', 'T2MDEW'), ('ps', 'PS'), ('ws', 'WS10M'), ('wd', 'WD10M')):
            r[k] = val(par, u)
            if r[k] is None:
                raise SystemExit('STOP: no %s value for %s UTC' % (par, u))
        r['dp'] = min(r['dp'], r['db'])
        r['filled'] = 0
        u_src = u
        if val('ALLSKY_SFC_SW_DWN', u) is None:
            u_src = u.replace(year=u.year - 1)
            r['filled'] = 1
            filled['sun'] += 1
        for k, par in (('ghi', 'ALLSKY_SFC_SW_DWN'), ('dni', 'ALLSKY_SFC_SW_DNI'), ('dhi', 'ALLSKY_SFC_SW_DIFF'), ('ir', 'ALLSKY_SFC_LW_DWN')):
            r[k] = val(par, u_src)
            if r[k] is None:
                raise SystemExit('STOP: no %s value for %s UTC (source hour %s)' % (par, u, u_src))
            r[k] = max(0.0, r[k])
        if u_src is not u:
            t_then = val('T2M', u_src)
            if t_then is None:
                raise SystemExit('STOP: no T2M value for %s UTC' % u_src)
            r['ir'] *= ((r['db'] + 273.15) / (t_then + 273.15)) ** 4
            filled['sky_infrared'] += 1
        a = 17.625
        bb = 243.04
        r['rh'] = max(1.0, min(100.0, 100.0 * math.exp(a * r['dp'] / (bb + r['dp'])) / math.exp(a * r['db'] / (bb + r['db']))))
        rows.append(r)

    # monthly mean air temperature -> ground temperature line is not written (EnergyPlus input has its own ground temperatures)
    epw = os.path.join(root, 'model-year-2026.epw')
    with open(epw, 'w', encoding='ascii', newline='\n') as fh:
        fh.write('LOCATION,%s,KS,USA,NASA POWER,999999,%.2f,%.2f,%.1f,%.1f\n' % (cfg['city_for_weather'], lat, lon, tz, elev))
        fh.write('DESIGN CONDITIONS,0\n')
        fh.write('TYPICAL/EXTREME PERIODS,0\n')
        fh.write('GROUND TEMPERATURES,0\n')
        fh.write('HOLIDAYS/DAYLIGHT SAVINGS,No,0,0,0\n')
        fh.write('COMMENTS 1,Model year: January to November 2026 and December 2025. NASA POWER hourly point data (reanalysis and satellite; not a station record)\n')
        fh.write('COMMENTS 2,Sun for %d hours and sky infrared for %d hours after 2026-09-30 are from the same hour of 2025 (source has no value). No daylight saving shift\n' % (filled['sun'], filled['sky_infrared']))
        fh.write('DATA PERIODS,1,1,Data,Thursday, 1/ 1,12/31\n')
        for r in rows:
            t = r['t']
            fh.write('%d,%d,%d,%d,0,?9?9?9?9E0?9?9?9?9?9?9?9?9?9?9?9?9?9?9?9*9*9?9?9?9,%.1f,%.1f,%.0f,%.0f,9999,9999,%.0f,%.0f,%.0f,%.0f,999999,999999,999999,9999,%.0f,%.1f,5,5,9999,99999,9,999999999,999,0.999,999,99,999,999,99\n' % (
                t.year, t.month, t.day, t.hour + 1, r['db'], r['dp'], r['rh'], r['ps'] * 1000.0, r['ir'], r['ghi'], r['dni'], r['dhi'], r['wd'], r['ws']))
    with open(os.path.join(root, 'weather-hourly.csv'), 'w', encoding='utf-8', newline='') as fh:
        w = csv.writer(fh)
        w.writerow(['hour_start_cst', 'dry_bulb_c', 'dew_point_c', 'relative_humidity_pct', 'pressure_pa', 'wind_speed_m_s', 'wind_direction_deg',
                    'sun_global_horizontal_wh_m2', 'sun_direct_normal_wh_m2', 'sun_diffuse_horizontal_wh_m2', 'sky_infrared_wh_m2', 'sun_and_infrared_filled_from_2025'])
        for r in rows:
            w.writerow([r['t'].strftime('%Y-%m-%d %H:%M'), '%.2f' % r['db'], '%.2f' % r['dp'], '%.1f' % r['rh'], '%.0f' % (r['ps'] * 1000), '%.2f' % r['ws'], '%.1f' % r['wd'],
                        '%.1f' % r['ghi'], '%.1f' % r['dni'], '%.1f' % r['dhi'], '%.1f' % r['ir'], r['filled']])
    months = {}
    for r in rows:
        m = months.setdefault(r['t'].strftime('%Y-%m'), {'n': 0, 'db': 0.0, 'ghi': 0.0, 'hdd': 0.0, 'cdd': 0.0, 'filled': 0})
        m['n'] += 1
        m['db'] += r['db']
        m['ghi'] += r['ghi']
        f = r['db'] * 1.8 + 32
        m['hdd'] += max(0.0, 65 - f) / 24
        m['cdd'] += max(0.0, f - 65) / 24
        m['filled'] += r['filled']
    summary = {k: {'hours': m['n'], 'mean_dry_bulb_f': round(m['db'] / m['n'] * 1.8 + 32, 1), 'sun_global_horizontal_kwh_m2': round(m['ghi'] / 1000, 1),
                   'heating_degree_hours_base_65f_div_24': round(m['hdd']), 'cooling_degree_hours_base_65f_div_24': round(m['cdd']), 'hours_sun_from_2025': m['filled']} for k, m in months.items()}
    json.dump({'built': datetime.datetime.now().strftime('%Y-%m-%d %H:%M'), 'point': {'latitude': lat, 'longitude': lon, 'elevation_m': elev},
               'source': 'NASA POWER hourly API (https://power.larc.nasa.gov), parameters ' + MET + ',' + RAD,
               'not_used': 'NOAA Integrated Surface Database files in raw/isd-*.csv: they end on 2025-08-27, before the model year',
               'assumptions': ['total and opaque sky cover fields = 5 tenths (not used by EnergyPlus when sky infrared has a value)',
                               'sun and sky infrared after 2026-09-30 23:00 UTC from the same hour of 2025 (%d hours)' % filled['sun'],
                               'air temperature, dew point, pressure and wind are model values of the POWER grid cell (reanalysis), not a station'],
               'downloads': sources, 'months': summary}, open(os.path.join(root, 'weather-sources.json'), 'w', encoding='utf-8'), indent=1)
    lines = open(epw, encoding='ascii').read().split('\n')
    print('epw lines', len(lines) - 1, 'fields in a data line', len(lines[8].split(',')), 'first', lines[8][:14], 'last', lines[8767][:14])
    print('filled hours', filled)
    for k, m in summary.items():
        print(k, m)


if __name__ == '__main__':
    main()
