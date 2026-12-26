"""Measured facts of the air handlers, boxes and plant that the model uses or is checked against (phase 2).

Use   : python measure_systems.py <data folder>
Reads : <data>/trends (hourly trend table), <data>/model/zones.json, systems.json
Writes: <data>/model/measured-systems.json   (each value with the trend points and the rule that give it)

Rules : airflow of an air handler = sum of the measured airflow of its boxes in the hour (boxes with and without a polygon);
        an hour counts only if the fan command is on for the full hour and each box with an airflow trend has a value.
        Model year = December 2025 to November 2026, Central Standard Time.
"""
import sys, os, json, warnings
import numpy as np
import twin_data

warnings.simplefilter('ignore')
MONTHS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]


def main():
    data = sys.argv[1]
    CFG = json.load(open(os.path.join(data, 'building-config.json'), encoding='utf-8'))
    H = twin_data.Hourly(os.path.join(data, 'trends'))
    Z = json.load(open(os.path.join(data, 'model', 'zones.json'), encoding='utf-8'))
    S = json.load(open(os.path.join(data, 'model', 'systems.json'), encoding='utf-8'))
    hours = twin_data.model_hours()
    mon = np.array([t.month for t in hours])
    import csv
    wdb_f = np.array([float(r['dry_bulb_c']) for r in csv.DictReader(open(os.path.join(data, 'weather', 'weather-hourly.csv'), encoding='utf-8'))]) * 1.8 + 32.0

    def ms(ref, path):
        v = H.get(ref, path)
        return None if v is None else twin_data.model_series(H, v)

    def role(ref, t, r):
        return ms(ref, t[r]['point_path']) if r in t else None

    def by_month(v, mask=None, how='sum'):
        out = []
        for mo in MONTHS:
            k = (mon == mo) & ~np.isnan(v) if mask is None else (mon == mo) & mask & ~np.isnan(v)
            out.append(round(float(v[k].sum() if how == 'sum' else (v[k].mean() if k.any() else float('nan'))), 2))
        return out

    boxes = [dict(z) for z in Z['zones'] if z['air_handler_ref']] + [dict(b) for b in Z['unzoned_parts'][0]['boxes_without_polygon']]
    out = {'months': ['2025-12'] + ['2026-%02d' % mo for mo in MONTHS[1:]], 'air_handlers': {}, 'rules': __doc__.split('Rules :')[1].strip()}
    drives = {d['unit_ref']: d for d in S['drives']}
    all_valve_temp = []
    box_heating, heating_sum = {}, [0.0, 0.0, 0]
    closed_damper, zero_errors = {}, {}
    for b in boxes:
        bt, s = b['trend'], next((x for x in S['air_handlers'] if x['unit_ref'] == b['air_handler_ref']), None)
        if s is None or not all(r in bt for r in ('airflow', 'damper', 'airflow_setpoint', 'supply_temp', 'zone_temp')):
            continue
        cfm, damper, set_point, box_f, room_f = (role(b['unit_ref'], bt, r) for r in ('airflow', 'damper', 'airflow_setpoint', 'supply_temp', 'zone_temp'))
        error = twin_data.airflow_zero_error(cfm, damper, set_point, box_f, role(s['unit_ref'], s['trend'], 'supply_temp'), room_f, role(s['unit_ref'], s['trend'], 'fan_enable'))
        if error is not None:
            zero_errors[b['unit_ref']] = {'name': b['name'], 'reading_with_no_airflow_cfm': round(error)}

    def true_box_airflow(b):
        """Airflow of one box for the airflow of its air handler: a sensor with a zero error is corrected, and a damper command of 0 % of such a box is no airflow."""
        f = role(b['unit_ref'], b['trend'], 'airflow')
        if b['unit_ref'] not in zero_errors:
            return twin_data.usable_airflow(f, b)
        damper = role(b['unit_ref'], b['trend'], 'damper')
        true = twin_data.true_airflow(f, zero_errors[b['unit_ref']]['reading_with_no_airflow_cfm'])
        return np.where(np.isnan(f) | np.isnan(damper), np.nan, np.where(damper < 0.5, 0.0, true))

    for s in S['air_handlers']:
        ref, t = s['unit_ref'], s['trend']
        mine = [b for b in boxes if b.get('air_handler_ref') == ref]
        if not mine:
            continue
        on = role(ref, t, 'fan_enable')
        on_full = on >= 0.98
        flows, mx, no_flow = [], 0.0, []
        for b in mine:
            f = true_box_airflow(b)
            if f is None:
                no_flow.append(b['name'])
            else:
                flows.append(f)
                mx += b['settings']['max_cool']['value']
        cfm = np.sum(np.array(flows), axis=0)
        # boxes whose airflow trend covers only a part of the year: the other hours take the airflow of the boxes with a full trend x the ratio of the hours with all boxes
        fa = np.array(flows)
        cover = np.array([np.sum(~np.isnan(f) & on_full) for f in fa])
        full = cover >= 0.9 * cover.max()
        scale = None
        if not full.all():
            base = np.sum(fa[full], axis=0)
            both = on_full & ~np.isnan(cfm) & (base > 0)
            ratio = float(cfm[both].sum() / base[both].sum())
            scale = {'boxes_with_a_short_airflow_trend': int((~full).sum()), 'hours_with_all_boxes': int(both.sum()), 'ratio_all_boxes_to_boxes_with_full_trend': round(ratio, 3),
                     'ratio_p10_p90_by_hour': [round(float(x), 3) for x in np.percentile(cfm[both] / base[both], [10, 90])],
                     'share_of_cooling_maximum_of_the_short_trend_boxes': round(float(sum(b['settings']['max_cool']['value'] for b, f in zip([b for b in mine if 'airflow' in b['trend']], full) if not f) / mx), 3),
                     'rule': 'ENGINEERING ASSUMPTION: in the hours without a value of these boxes, airflow of the air handler = airflow of the boxes with a full trend x this ratio'}
            cfm = np.where(np.isnan(cfm), base * ratio, cfm)
        r = {'name': s['name'], 'boxes': len(mine), 'boxes_with_airflow_trend': len(flows), 'boxes_without_airflow_trend': no_flow, 'cooling_maximum_of_boxes_with_trend_cfm': mx,
             'cooling_maximum_of_all_boxes_cfm': sum(b['settings']['max_cool']['value'] for b in mine),
             'fan_on_hours': int(np.nansum(on >= 0.5)), 'airflow_mean_fan_on_cfm_by_month': by_month(cfm, on_full, 'mean')}
        if scale:
            r['airflow_scale'] = scale
        cv, od, oaf, rat0, mat0 = (role(ref, t, x) for x in ('cooling_valve', 'outdoor_damper', 'outdoor_air_flow', 'return_temp', 'mixed_temp'))
        if cv is not None:
            r['cooling_valve_mean_percent_fan_on_by_month'] = by_month(cv, on_full, 'mean')
        if rat0 is not None and mat0 is not None:
            # outdoor air share by temperatures, cold hours only (large difference between return air and outdoor air)
            kc = on_full & (wdb_f < 35.0) & ~np.isnan(rat0) & ~np.isnan(mat0) & ~np.isnan(cfm)
            frac = (rat0 - mat0) / (rat0 - wdb_f)
            r['outdoor_air_by_temperature_cold_hours'] = {'rule': '(return air - mixed air) / (return air - outdoor air of the weather file), hours with the fan on and outdoor air below 35 F', 'hours': int(kc.sum()),
                                                          'share_p25_p50_p75': [round(float(x), 3) for x in np.percentile(frac[kc], [25, 50, 75])] if kc.any() else None,
                                                          'outdoor_airflow_cfm_p25_p50_p75': [round(float(x)) for x in np.percentile((frac * cfm)[kc], [25, 50, 75])] if kc.any() else None,
                                                          'outdoor_damper_percent_p50': round(float(np.nanmedian(od[kc])), 1) if od is not None and kc.any() else None,
                                                          'outdoor_airflow_station_cfm_p50': round(float(np.nanmedian(oaf[kc]))) if oaf is not None and kc.any() else None,
                                                          'return_f_mixed_f_outdoor_f_means': [round(float(np.nanmean(x[kc])), 1) for x in (rat0, mat0, wdb_f)] if kc.any() else None}
        sp = role(ref, t, 'supply_static')
        if sp is not None:
            k = on_full & ~np.isnan(sp)
            r['duct_static_pressure_in_wc'] = {'point': t['supply_static']['point_path'], 'hours': int(k.sum()), 'p10_p50_p90': [round(float(x), 2) for x in np.percentile(sp[k], [10, 50, 90])],
                                               'mean_by_month': by_month(sp, on_full, 'mean')}
        # ---- supply fan: drive power against airflow
        dref = CFG['supply_fan_drives'].get(ref)
        if dref in drives:
            kw = ms(dref, drives[dref]['trend']['kw']['point_path'])
            k = on_full & ~np.isnan(kw) & ~np.isnan(cfm) & (kw > 0.05) & (cfm > 0)
            mx_all = r['cooling_maximum_of_all_boxes_cfm']       # flow fraction on the same base as the model fan: all boxes of the air handler
            fr = cfm[k] / mx_all
            A = np.vstack([np.ones(len(fr)), fr, fr ** 2, fr ** 3]).T
            c, *_ = np.linalg.lstsq(A, kw[k], rcond=None)
            bins = []
            for lo, hi in ((0, .2), (.2, .3), (.3, .4), (.4, .5), (.5, .6), (.6, .8), (.8, 1.5)):
                q = (fr >= lo) & (fr < hi)
                if q.sum() >= 5:
                    bins.append({'flow_fraction': [lo, hi], 'hours': int(q.sum()), 'mean_cfm': round(float(cfm[k][q].mean())), 'mean_kw': round(float(kw[k][q].mean()), 2),
                                 'fit_kw': round(float((A[q] @ c).mean()), 2), 'w_per_cfm': round(float(1000 * kw[k][q].mean() / cfm[k][q].mean()), 3),
                                 'duct_static_in_wc': round(float(np.nanmean(sp[k][q])), 2) if sp is not None else None})
            r['supply_fan'] = {'drive': dref, 'power_point': 'kwtrend', 'hours': int(k.sum()), 'flow_fraction_p1_p50_p99': [round(float(x), 3) for x in np.percentile(fr, [1, 50, 99])],
                               'fit_kw_cubic_in_flow_fraction': [round(float(x), 4) for x in c], 'fit_kw_at_fraction_1': round(float(c.sum()), 2), 'fit_rms_kw': round(float(np.sqrt(((A @ c - kw[k]) ** 2).mean())), 3),
                               'bins': bins, 'drive_kwh_by_month': by_month(kw), 'hours_above_fraction_0_8': int((fr > 0.8).sum())}
        # ---- heating coil of the air handler: heat = 1.08 x cfm x (supply - mixed) - fan heat, hours with the heating valve 5 % open or more
        sat, mat, hv = role(ref, t, 'supply_temp'), role(ref, t, 'mixed_temp'), role(ref, t, 'heating_valve')
        if sat is not None and mat is not None and hv is not None:
            kwf = ms(dref, drives[dref]['trend']['kw']['point_path']) if dref in drives else None
            # fan heat of an air handler with no power trend: the supply air is warmer than the mixed air with both valves shut (2 hours in a row)
            cv0 = role(ref, t, 'cooling_valve')
            shut = on_full & (hv < 0.5) & (cv0 < 0.5) & ~np.isnan(sat - mat) if cv0 is not None else np.zeros(8760, bool)
            shut &= np.r_[False, shut[:-1]]
            fan_rise_f = float(np.median((sat - mat)[shut])) if shut.sum() >= 100 else None
            if kwf is None and fan_rise_f is None:
                raise SystemExit('air handler %s: no fan power trend and too few hours with both valves shut, so the heat of its coil is not known' % s['name'])
            q_btuh = 1.08 * cfm * (sat - mat - (fan_rise_f if kwf is None else 0.0))
            if kwf is not None:
                q_btuh = q_btuh - np.nan_to_num(kwf) * 3412.0
            kq = on_full & (hv >= 5.0) & ~np.isnan(q_btuh)
            qk = np.where(kq, np.maximum(q_btuh, 0.0), 0.0) / 3412.0
            r['heating_coil'] = {'rule': '1.08 x airflow x (supply air - mixed air temperature)' + (' - drive power of the supply fan' if kwf is not None else ' - fan heat of %.2f F (median of supply minus mixed air in %d hours with both valves shut; no drive power trend)' % (fan_rise_f, shut.sum())) + ', hours with the fan on and the heating valve 5 % open or more; negative hours count 0',
                                 'points': [t['supply_temp']['point_path'], t['mixed_temp']['point_path'], t['heating_valve']['point_path']], 'hours': int(kq.sum()),
                                 'heat_kwh_by_month': by_month(qk), 'heat_kwh_year': round(float(qk.sum())), 'peak_hour_kw_p99': round(float(np.percentile(qk[kq], 99)), 1) if kq.any() else 0.0,
                                 'peak_hour_kw_max': round(float(qk.max()), 1), 'valve_mean_percent_by_month': by_month(hv, on_full, 'mean'),
                                 'fan_heat_rise_f_both_valves_shut': None if fan_rise_f is None else round(fan_rise_f, 2),
                                 'supply_minus_mixed_f_valve_open_mean': round(float(np.nanmean((sat - mat)[kq])), 2) if kq.any() else None,
                                 'supply_minus_mixed_f_valve_closed_mean': round(float(np.nanmean((sat - mat)[on_full & (hv < 1.0)])), 2)}
        # ---- boxes: discharge temperature with the reheat valve open; airflow in heating
        heat_rows = []
        for b in mine:
            bt = b['trend']
            if not all(x in bt for x in ('heating_valve_percent', 'supply_temp', 'airflow')) or 'max_heat' not in b['settings']:
                continue
            v, dt, f = (role(b['unit_ref'], bt, x) for x in ('heating_valve_percent', 'supply_temp', 'airflow'))
            f = twin_data.usable_airflow(f, b, zero_errors)
            k = on_full & (v >= 90) & ~np.isnan(dt)
            if k.sum() >= 20:
                all_valve_temp.append(dt[k])
            # The program opens the valve and the damper together (heating loop). The supply air temperature of a box in heating is the
            # airflow-weighted mean of the hours in which the airflow set point is above the occupied minimum because of heating.
            zt, fs = role(b['unit_ref'], bt, 'zone_temp'), role(b['unit_ref'], bt, 'airflow_setpoint')
            # A damper with a command of 0 % that still passes more air than the occupied minimum: this airflow is the smallest airflow of the box.
            dm = role(b['unit_ref'], bt, 'damper')
            if dm is not None:
                k4 = on_full & (dm < 0.5) & ~np.isnan(f)
                if k4.sum() >= 200 and np.median(f[k4]) > 1.05 * b['settings']['occ_min']['value'] + 10:
                    closed_damper[b['unit_ref']] = {'name': b['name'], 'hours': int(k4.sum()), 'airflow_cfm': round(float(np.median(f[k4]))), 'occupied_minimum_cfm': b['settings']['occ_min']['value']}
            mn_b, mh_b = b['settings']['occ_min']['value'], b['settings']['max_heat']['value']
            if zt is not None and fs is not None and mh_b > mn_b:
                k3 = on_full & (v >= 10) & (fs > mn_b + 0.1 * (mh_b - mn_b)) & (dt > zt + 2.0) & (f > 0) & ~np.isnan(f)
                heating_sum = [heating_sum[0] + float((f[k3] * dt[k3]).sum()), heating_sum[1] + float(f[k3].sum()), heating_sum[2] + int(k3.sum())]
                if k3.sum() >= 20:
                    box_heating[b['unit_ref']] = {'name': b['name'], 'hours': int(k3.sum()), 'supply_temp_f': round(float((f[k3] * dt[k3]).sum() / f[k3].sum()), 1), 'airflow_mean_cfm': round(float(f[k3].mean()))}
            k2 = on_full & (v >= 50) & ~np.isnan(f)
            if k2.sum() >= 20:
                heat_rows.append((float(np.mean(f[k2])), b['settings']['occ_min']['value'], b['settings']['max_heat']['value'], b['settings']['max_cool']['value'], int(k2.sum())))
        if heat_rows:
            a = np.array(heat_rows)
            r['boxes_airflow_with_reheat_valve_50_percent_or_more'] = {'boxes': len(heat_rows), 'hours': int(a[:, 4].sum()), 'sum_mean_airflow_cfm': round(float(a[:, 0].sum())),
                                                                      'sum_occupied_minimum_cfm': round(float(a[:, 1].sum())), 'sum_heating_maximum_cfm': round(float(a[:, 2].sum())), 'sum_cooling_maximum_cfm': round(float(a[:, 3].sum()))}
        out['air_handlers'][ref] = r
    tv = np.concatenate(all_valve_temp)
    out['box_discharge_temperature_valve_90_percent_or_more_f'] = {'hours': int(len(tv)), 'boxes': len(all_valve_temp), 'p50': round(float(np.percentile(tv, 50)), 1), 'p90': round(float(np.percentile(tv, 90)), 1),
                                                                   'p95': round(float(np.percentile(tv, 95)), 1), 'p99': round(float(np.percentile(tv, 99)), 1)}
    out['box_heating_supply_temperature_f'] = {'rule': 'airflow-weighted mean of the box supply air temperature in the hours with the fan on, the reheat valve 10 % open or more, the airflow set point more than 10 % above the occupied minimum and the supply air more than 2 F above the room',
                                              'hours': heating_sum[2], 'all_boxes': round(heating_sum[0] / heating_sum[1], 1), 'boxes': box_heating}
    out['box_airflow_with_closed_damper_cfm'] = {'rule': 'median airflow in the hours with the fan on and a damper command of 0 % (200 hours or more), for a box where it is more than 5 % + 10 cfm above the occupied minimum', 'boxes': closed_damper}
    out['box_airflow_sensor_zero_error'] = {'rule': twin_data.airflow_zero_error.__doc__, 'boxes': zero_errors}
    # ---- boilers
    bl = S['plant']['boiler']
    bref = bl['unit_ref']
    b = {'unit': bref}
    for i in (1, 2):
        sig, stat = ms(bref, 'b%d_sig/trend_log' % i), ms(bref, 'b%d_status/trend_log' % i) if False else ms(bref, 'b%dstatus/trend_log' % i)
        b['boiler_%d' % i] = {'points': ['b%d_sig/trend_log' % i, 'b%dstatus/trend_log' % i], 'status_on_hours_by_month': by_month(stat), 'firing_signal_p50_p99_max_when_on': [round(float(x), 1) for x in np.nanpercentile(sig[stat > 0.5], [50, 99, 100])] if np.nansum(stat > 0.5) else None,
                              'full_fire_equivalent_hours_by_month': by_month(np.nan_to_num(sig) / 10.0 * np.nan_to_num(stat)), 'signal_scale': 'the firing signal reads 0 to 10 (maximum of the year 10.0 and 10.6); full fire = 10 is NOT proved by a document', 'signal_hours_by_month_without_status': by_month(np.nan_to_num(sig) / 10.0)}
    st, rt = ms(bref, 'hwst/trend_log'), ms(bref, 'hwrt/trend_log')
    pump = np.nansum(np.array([ms(bref, 'hp1reference/trend_log'), ms(bref, 'hp2reference/trend_log')]), axis=0) > 1.0
    b['hot_water_supply_f_mean_pump_on_by_month'] = by_month(st, pump, 'mean')
    b['hot_water_supply_minus_return_f_mean_pump_on_by_month'] = by_month(st - rt, pump, 'mean')
    b['pump_on_hours_by_month'] = by_month(pump.astype(float))
    b['pump_speed_reference_mean_when_on_by_month'] = by_month(np.nansum(np.array([ms(bref, 'hp1reference/trend_log'), ms(bref, 'hp2reference/trend_log')]), axis=0), pump, 'mean')
    out['boilers'] = b
    # ---- chiller modules: apparent power = 1.732 x volts x amps (no power factor in the trends)
    ch = S['plant']['chiller']
    kva = np.zeros(8760)
    seen = np.zeros(8760, bool)
    for i in (1, 2, 3, 4):
        v, am = role(ch['unit_ref'], ch['trend'], 'module_%d_volts' % i), role(ch['unit_ref'], ch['trend'], 'module_%d_amps' % i)
        if v is None or am is None:
            continue
        kva += np.nan_to_num(1.732 * v * am / 1000.0)
        seen |= ~np.isnan(am)
    out['chiller'] = {'unit': ch['unit_ref'], 'rule': 'sum of the four modules of 1.732 x volts x amps / 1000 by hour (apparent power; the trends have no power factor)', 'kvah_by_month': by_month(kva),
                      'hours_with_a_value_by_month': by_month(seen.astype(float)), 'kva_p99': round(float(np.percentile(kva, 99)), 1), 'kva_max': round(float(kva.max()), 1)}
    # ---- a dual duct unit that is not in the model
    dual = CFG.get('dual_duct_unit')
    if dual:
        ref = dual['unit_ref']
        on = ms(ref, 'sf1enb/trend_log')
        cat, hat = ms(ref, 'cat/trend_log'), ms(ref, 'hat/trend_log')
        spd = ms(ref, 'sf1vfd/trend_log')
        out['dual_duct_unit'] = {'unit': ref, 'fan_on_hours_by_month': by_month(on), 'cold_deck_f_mean_fan_on_by_month': by_month(cat, on >= 0.5, 'mean'), 'hot_deck_f_mean_fan_on_by_month': by_month(hat, on >= 0.5, 'mean'),
                         'fan_speed_percent_mean_fan_on_by_month': by_month(spd, on >= 0.5, 'mean') if spd is not None else None,
                         'zone_temp_f_mean_by_month': by_month(ms(dual['request_unit_ref'], 'zone_temp/trend_log'), None, 'mean')}
    json.dump(out, open(os.path.join(data, 'model', 'measured-systems.json'), 'w', encoding='utf-8'), indent=1)
    print(json.dumps(out)[:200])


if __name__ == '__main__':
    main()
