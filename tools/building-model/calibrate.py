#!/usr/bin/env python
"""
Compare one model run with the measured data of the building, by month (ASHRAE Guideline 14 statistics).
The same statistics are made for the odd weeks alone: tune_zones.py sets the zone values from the even weeks, so the odd weeks are a check with data that the tuning did not use.

Usage : python calibrate.py <data folder> <run name>
Reads : <data>/model/runs/<run>/run.json, results.json, hourly.npz; <data>/model/zones.json, systems.json, duct-rise.json; <data>/trends
Writes: <data>/model/runs/<run>/calibration.json, calibration-by-month.csv, compare-hourly.npz (measured and model by zone and hour)

Measured values used (the building has no electric meter in the BAS, the gas meter trend reads 0, bills are annual only):
  reheat heat of the variable volume boxes  = 1.08 x measured airflow (cfm) x (measured box supply air temperature - measured air handler
                                              supply air temperature - rise in the duct), hours with the heating valve 5 % open or more and the air handler on.
                                              Rise in the duct = the same difference with the heating valve closed, by box and month (duct-rise.json).
                                              Hour means are used. Boxes: plain boxes with a heating valve percent trend.
  supply fan electric energy                = drive power trend (kW) of the AHU-2 and AHU-3 supply fan drives.
  zone temperature                          = zone temperature trend of each zone.
NMBE     = sum(measured - model) / ((n - 1) x mean(measured)) x 100
CV(RMSE) = sqrt(sum((measured - model)^2) / (n - 1)) / mean(measured) x 100         n = 12 months
Guideline 14 limits for month data: NMBE within +-5 %, CV(RMSE) within 15 %.
"""
import sys, os, json, csv
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import twin_data
import tune_zones

KWH_PER_BTU = 1.0 / 3412.142
J_PER_KWH = 3.6e6
CFM = 0.00047194745


def stats(meas, model):
    meas, model = np.array(meas, dtype=float), np.array(model, dtype=float)
    n = len(meas)
    mean = meas.mean()
    if mean == 0:
        return None, None
    return float((meas - model).sum() / ((n - 1) * mean) * 100.0), float(np.sqrt(((meas - model) ** 2).sum() / (n - 1)) / mean * 100.0)


def main():
    data, run = sys.argv[1:3]
    rd = os.path.join(data, 'model', 'runs', run)
    R = json.load(open(os.path.join(rd, 'run.json'), encoding='utf-8'))
    res = json.load(open(os.path.join(rd, 'results.json'), encoding='utf-8'))
    hz = np.load(os.path.join(rd, 'hourly.npz'))
    Z = json.load(open(os.path.join(data, 'model', 'zones.json'), encoding='utf-8'))
    S = json.load(open(os.path.join(data, 'model', 'systems.json'), encoding='utf-8'))
    H = twin_data.Hourly(os.path.join(data, 'trends'))
    MS = json.load(open(os.path.join(data, 'model', 'measured-systems.json'), encoding='utf-8'))
    zero_errors = MS['box_airflow_sensor_zero_error']['boxes']      # no measured airflow, so no measured heat, for these boxes
    rise = {b['unit_ref']: np.array(b['rise_f_by_month']) for b in json.load(open(os.path.join(data, 'model', 'duct-rise.json'), encoding='utf-8'))['boxes']}
    ms_order = [MS['months'].index(x) for x in ['2026-%02d' % mo for mo in range(1, 12)] + ['2025-12']]      # measured-systems.json starts with December
    hours = twin_data.model_hours()
    month_of = np.array([t.month for t in hours])
    order = list(range(1, 13))
    labels = ['%d-%02d' % (2026 if mo < 12 else 2025, mo) for mo in order]
    zinfo = {z['unit_ref']: z for z in Z['zones'] + [dict(b, kind='vav') for b in Z['unzoned_parts'][0]['boxes_without_polygon']]}
    odd = np.repeat(~tune_zones.even_week_days(hours), 24)
    ahu_by_ref = {s['unit_ref']: s for s in S['air_handlers']}
    mon = res['monthly']

    def ms(ref, trend, role):
        if role not in trend:
            return None
        return twin_data.model_series(H, H.get(ref, trend[role]['point_path']))

    def by_month(v):
        return [float(np.nansum(v[month_of == mo])) for mo in order]

    def model_hour(name, zid):
        k = '%s|%s' % (name, zid.upper())
        return hz[k].astype(float) if k in hz else None

    # ---------------- zones, hour by hour
    nz = len(R['zones'])
    cmp_ = {k: np.full((nz, 8760), np.nan, dtype=np.float32) for k in ('temp_measured_f', 'temp_model_f', 'flow_measured_cfm', 'flow_model_cfm', 'occupied', 'cool_setpoint_f', 'heat_setpoint_f')}
    reheat_meas = np.zeros(8760)
    reheat_hours_no_data = 0
    reheat_boxes = []
    reheat_model_hour = np.zeros(8760)
    cool_meas, cool_model, cool_zones = np.zeros(8760), np.zeros(8760), 0
    zone_rows = []
    coil = mon.get('Heating Coil Heating Energy', {})
    for zi, rz in enumerate(R['zones']):
        zid = rz['id']
        tm = model_hour('Zone Mean Air Temperature', zid)
        if tm is not None:
            cmp_['temp_model_f'][zi] = tm * 1.8 + 32
        z = zinfo.get(rz['unit_ref'])
        if z is None:
            continue
        t = z['trend']
        for key, role in (('temp_measured_f', 'zone_temp'), ('flow_measured_cfm', 'airflow'), ('occupied', 'occupied'), ('cool_setpoint_f', 'cooling_setpoint'), ('heat_setpoint_f', 'heating_setpoint')):
            v = ms(z['unit_ref'], t, role)
            if v is not None:
                cmp_[key][zi] = twin_data.usable_airflow(v, z, zero_errors) if role == 'airflow' else v
        if 'max_cool' in z['settings']:
            for nm in ('Zone Air Terminal VAV Damper Position', 'Zone Air Terminal Primary Damper Position'):
                k = [x for x in hz.files if x.startswith(nm + '|' + zid.upper() + ' ')]
                if k:
                    cmp_['flow_model_cfm'][zi] = hz[k[0]].astype(float) * max(z['settings'][s]['value'] for s in ('max_cool', 'max_heat') if s in z['settings'] and (s == 'max_cool' or z['kind'] != 'fan powered box'))
        # reheat heat of plain boxes with a valve percent trend
        s = ahu_by_ref.get(z['air_handler_ref'])
        if z['kind'] == 'vav' and s and all(r in t for r in ('heating_valve_percent', 'supply_temp', 'airflow')) and 'supply_temp' in s['trend'] and not rz['ideal_air']:
            valve, dat, cfm = ms(z['unit_ref'], t, 'heating_valve_percent'), ms(z['unit_ref'], t, 'supply_temp'), twin_data.usable_airflow(ms(z['unit_ref'], t, 'airflow'), z, zero_errors)
            sat, on = ms(s['unit_ref'], s['trend'], 'supply_temp'), ms(s['unit_ref'], s['trend'], 'fan_enable')
            ok = ~(np.isnan(valve) | np.isnan(dat) | np.isnan(cfm) | np.isnan(sat) | np.isnan(on))
            above = dat - sat - (np.maximum(rise[z['unit_ref']][month_of - 1], 0.0) if z['unit_ref'] in rise else 0.0)
            use = ok & (valve >= 5.0) & (on >= 0.5) & (above > 0) & (cfm > 0)
            q = np.where(use, 1.08 * cfm * above, 0.0) * KWH_PER_BTU      # kWh of heat in the hour
            reheat_meas += q
            reheat_hours_no_data += int((~ok).sum())
            hk = [k for k in hz.files if k.startswith('Heating Coil Heating Energy|' + zid.upper() + ' ')]
            if not hk:
                raise SystemExit('no hourly reheat coil output for %s in run %s' % (rz['name'], run))
            mod = np.where(ok, hz[hk[0]].astype(float) / J_PER_KWH, 0.0)      # the same hours as the measured heat
            reheat_model_hour += mod
            if ok.any():
                reheat_boxes.append({'zone': rz['name'], 'measured_kwh': round(float(q.sum())), 'model_kwh': round(float(mod.sum()))})
            # cooling that the box gives to its zone: 1.08 x airflow x (zone - box supply air), hours with colder supply air; model = the same zone and the same hours
            tz = cmp_['temp_measured_f'][zi].astype(float)
            okc = ~(np.isnan(tz) | np.isnan(dat) | np.isnan(cfm) | np.isnan(on)) & (on >= 0.5)
            mc = model_hour('Zone Air System Sensible Cooling Energy', zid)
            if mc is not None and okc.sum() > 1000:
                cool_meas += np.where(okc & (tz > dat) & (cfm > 0), 1.08 * cfm * (tz - dat), 0.0) * KWH_PER_BTU
                cool_model += np.where(okc, mc / J_PER_KWH, 0.0)
                cool_zones += 1
        occ = cmp_['occupied'][zi] >= 0.5
        d = cmp_['temp_model_f'][zi] - cmp_['temp_measured_f'][zi]
        fan_on = None
        if s is not None:
            fan_on = ms(s['unit_ref'], s['trend'], 'fan_enable') >= 0.5
        zone_rows.append({'zone': rz['name'], 'hours_compared': int((~np.isnan(d)).sum()),
                          'mean_model_minus_measured_f_occupied': None if not (occ & ~np.isnan(d)).any() else round(float(np.nanmean(d[occ])), 2),
                          'rms_difference_f_occupied': None if not (occ & ~np.isnan(d)).any() else round(float(np.sqrt(np.nanmean(d[occ] ** 2))), 2),
                          'mean_airflow_measured_cfm_fan_on': None if fan_on is None or np.isnan(cmp_['flow_measured_cfm'][zi]).all() else round(float(np.nanmean(cmp_['flow_measured_cfm'][zi][fan_on])), 0),
                          'mean_airflow_model_cfm_fan_on': None if fan_on is None or np.isnan(cmp_['flow_model_cfm'][zi]).all() else round(float(np.nanmean(cmp_['flow_model_cfm'][zi][fan_on])), 0)})
    np.savez_compressed(os.path.join(rd, 'compare-hourly.npz'), **cmp_)

    # ---------------- month table
    table = {'month': labels}
    targets = []
    if reheat_boxes:
        table['reheat_heat_measured_kwh'] = [round(x) for x in by_month(reheat_meas)]
        table['reheat_heat_model_kwh'] = [round(x) for x in by_month(reheat_model_hour)]
        targets.append(('Reheat heat of %d plain boxes' % len(reheat_boxes), 'reheat_heat_measured_kwh', 'reheat_heat_model_kwh'))
    if cool_zones:
        table['zone_cooling_measured_kwh'] = [round(x) for x in by_month(cool_meas)]
        table['zone_cooling_model_kwh'] = [round(x) for x in by_month(cool_model)]
        targets.append(('Cooling given to the zones of %d plain boxes' % cool_zones, 'zone_cooling_measured_kwh', 'zone_cooling_model_kwh'))
    ahc_meas, ahc_model, ahc_n = np.zeros(12), np.zeros(12), 0
    for x in R['air_handlers']:
        hc = MS['air_handlers'].get(x['unit_ref'], {}).get('heating_coil')
        ck = [k for k in coil if k.startswith(x['id'].upper() + ' HEATING COIL')]
        if hc and ck:
            ahc_meas += np.array(hc['heat_kwh_by_month'])[ms_order]
            ahc_model += np.array(coil[ck[0]]['values']) / J_PER_KWH
            ahc_n += 1
    if ahc_n:
        table['air_handler_coil_heat_measured_kwh'] = [round(float(x)) for x in ahc_meas]
        table['air_handler_coil_heat_model_kwh'] = [round(float(x)) for x in ahc_model]
        targets.append(('Heating coils of %d air handlers' % ahc_n, 'air_handler_coil_heat_measured_kwh', 'air_handler_coil_heat_model_kwh'))
    fans = mon.get('Fan Electricity Energy', {})
    for d in S['drives']:
        if 'Supply Fan' not in d['name']:
            continue
        kw = twin_data.model_series(H, H.get(d['unit_ref'], d['trend']['kw']['point_path']))
        tag = d['name'].split(' ')[0]                           # AHU-2, AHU-3
        sysid = [x['id'] for x in R['air_handlers'] if x['name'].replace(' ', '').upper() == tag.replace(' ', '').upper()]
        fk = [k for k in fans if sysid and k.startswith(sysid[0].upper() + ' SUPPLY')]
        if not fk:
            continue
        key = tag.lower().replace('-', '') + '_supply_fan'
        table[key + '_measured_kwh'] = [round(x) for x in by_month(kw)]
        table[key + '_model_kwh'] = [round(x / J_PER_KWH) for x in fans[fk[0]]['values']]
        table[key + '_hours_without_data'] = [int(np.isnan(kw[month_of == mo]).sum()) for mo in order]
        targets.append(('%s supply fan electric energy' % tag, key + '_measured_kwh', key + '_model_kwh'))
    tm_all, tmod_all = cmp_['temp_measured_f'], cmp_['temp_model_f']
    occ_all = cmp_['occupied'] >= 0.5
    both = ~np.isnan(tm_all) & ~np.isnan(tmod_all) & occ_all
    table['zone_temperature_measured_f_occupied'] = [round(float(tm_all[:, month_of == mo][both[:, month_of == mo]].mean()), 2) for mo in order]
    table['zone_temperature_model_f_occupied'] = [round(float(tmod_all[:, month_of == mo][both[:, month_of == mo]].mean()), 2) for mo in order]
    for meter, key in (('Electricity:Facility', 'model_electricity_kwh'), ('NaturalGas:Facility', 'model_gas_therms'), ('Fans:Electricity', 'model_fans_kwh'), ('Cooling:Electricity', 'model_chiller_kwh'),
                       ('Pumps:Electricity', 'model_pumps_kwh'), ('HeatRejection:Electricity', 'model_tower_kwh'), ('InteriorLights:Electricity', 'model_lights_kwh'), ('InteriorEquipment:Electricity', 'model_equipment_kwh')):
        if meter in mon:
            v = list(mon[meter].values())[0]['values']
            table[key] = [round(x / (105505600.0 if 'therms' in key else J_PER_KWH)) for x in v]
    out = {'run': run, 'label': R['label'], 'period': 'December 2025 to November 2026 (model year: January to November 2026, then December 2025)', 'statistics': [], 'months': table,
           'reheat_boxes': reheat_boxes, 'reheat_box_hours_without_data': reheat_hours_no_data, 'zones': zone_rows,
           'zone_temperature': {'zones_compared': int((both.sum(axis=1) > 0).sum()), 'occupied_hours_compared': int(both.sum()),
                                'mean_model_minus_measured_f': round(float((tmod_all[both] - tm_all[both]).mean()), 2), 'rms_difference_f': round(float(np.sqrt(((tmod_all[both] - tm_all[both]) ** 2).mean())), 2)},
           'severe_errors': res['severe_errors'], 'warnings': res['warnings'], 'hours_setpoint_not_met': res.get('hours_setpoint_not_met')}
    for name, km, ks in targets:
        nm, cv = stats(table[km], table[ks])
        out['statistics'].append({'target': name, 'measured_year': int(sum(table[km])), 'model_year': int(sum(table[ks])), 'unit': 'kWh', 'nmbe_percent': None if nm is None else round(nm, 1), 'cvrmse_percent': None if cv is None else round(cv, 1),
                                  'inside_guideline_14': bool(nm is not None and abs(nm) <= 5 and cv <= 15),
                                  'second_unit': {'name': 'therms', 'per_kwh': 0.0341214} if name.startswith(('Reheat', 'Heating coils')) else ({'name': 'ton-hours', 'per_kwh': 0.284345} if name.startswith('Cooling given') else None)})
    out['weeks_not_used_in_the_tuning'] = []
    for name, me, mo_ in (('Reheat heat of %d plain boxes' % len(reheat_boxes), reheat_meas, reheat_model_hour), ('Cooling given to the zones of %d plain boxes' % cool_zones, cool_meas, cool_model)):
        if np.isnan(mo_).any():
            continue
        a_, b_ = [float(me[odd & (month_of == mo)].sum()) for mo in order], [float(mo_[odd & (month_of == mo)].sum()) for mo in order]
        nm, cv = stats(a_, b_)
        out['weeks_not_used_in_the_tuning'].append({'target': name, 'measured': int(sum(a_)), 'model': int(sum(b_)), 'unit': 'kWh', 'nmbe_percent': round(nm, 1), 'cvrmse_percent': round(cv, 1)})
    bo = both & odd[None, :]
    out['weeks_not_used_in_the_tuning'].append({'target': 'Zone temperature with people', 'mean_model_minus_measured_f': round(float((tmod_all[bo] - tm_all[bo]).mean()), 2), 'rms_difference_f': round(float(np.sqrt(((tmod_all[bo] - tm_all[bo]) ** 2).mean())), 2)})
    out['annual'] = {k: int(sum(v)) for k, v in table.items() if k.startswith('model_')}
    if 'model_chiller_kwh' in table:
        kva = [round(float(x)) for x in np.array(MS['chiller']['kvah_by_month'])[ms_order]]
        table['chiller_measured_kvah'] = kva
        use = [i for i, v in enumerate(kva) if v > 0]
        out['chiller_check'] = {'rule': MS['chiller']['rule'] + '. Real kWh are equal to or below kVAh. Months with a value above 0: ' + ', '.join(labels[i] for i in use),
                                'measured_kvah': int(sum(kva[i] for i in use)), 'model_kwh_same_months': int(sum(table['model_chiller_kwh'][i] for i in use)),
                                'model_above_measured_apparent_energy': bool(sum(table['model_chiller_kwh'][i] for i in use) > sum(kva[i] for i in use))}
    fl0 = [(r['mean_airflow_measured_cfm_fan_on'], r['mean_airflow_model_cfm_fan_on']) for r in zone_rows if r['mean_airflow_measured_cfm_fan_on'] is not None and r['mean_airflow_model_cfm_fan_on'] is not None]
    out['box_airflow_fan_on'] = {'boxes': len(fl0), 'measured_cfm': round(sum(a for a, b in fl0)), 'model_cfm': round(sum(b for a, b in fl0))}
    json.dump(out, open(os.path.join(rd, 'calibration.json'), 'w', encoding='utf-8'), indent=1)
    with open(os.path.join(rd, 'calibration-by-month.csv'), 'w', encoding='utf-8', newline='') as fh:
        w = csv.writer(fh)
        keys = list(table)
        w.writerow(keys)
        for i in range(12):
            w.writerow([table[k][i] for k in keys])
    for s in out['statistics']:
        print('%-42s measured %8d  model %8d kWh  NMBE %6.1f %%  CV(RMSE) %6.1f %%  inside Guideline 14: %s' % (s['target'], s['measured_year'], s['model_year'], s['nmbe_percent'], s['cvrmse_percent'], s['inside_guideline_14']))
    for k in table:
        print('%-40s %s' % (k, ' '.join('%7s' % x for x in table[k])))
    print('zone temperature:', out['zone_temperature'])
    for x in out['weeks_not_used_in_the_tuning']:
        print('weeks not used in the tuning:', x)
    print('annual:', out['annual'])
    print('chiller check:', out.get('chiller_check'))
    fl = [(r['mean_airflow_measured_cfm_fan_on'], r['mean_airflow_model_cfm_fan_on']) for r in zone_rows if r['mean_airflow_measured_cfm_fan_on'] is not None and r['mean_airflow_model_cfm_fan_on'] is not None]
    print('box airflow, mean of the fan-on hours, sum of %d boxes: measured %.0f cfm, model %.0f cfm' % (len(fl), sum(a for a, b in fl), sum(b for a, b in fl)))


if __name__ == '__main__':
    main()
