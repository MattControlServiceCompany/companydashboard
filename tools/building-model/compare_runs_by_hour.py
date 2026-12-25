"""Compare two model runs hour by hour: where does the chiller energy change come from?
Use   : python compare_runs_by_hour.py <data folder> <base run> <other run>
Reads : <run>/hourly.npz of both runs (hourly outputs of copy_run_with_hourly_outputs.HOURLY)
Writes: <other run>/compare-with-<base run>.json
"""
import sys, os, json
import numpy as np

J = 3.6e6


def main():
    data, base, other = sys.argv[1:4]
    A = np.load(os.path.join(data, 'model', 'runs', base, 'hourly.npz'))
    B = np.load(os.path.join(data, 'model', 'runs', other, 'hourly.npz'))

    def tot(Z, name, part=''):
        ks = [k for k in Z.files if k.startswith(name + '|') and part in k]
        return np.sum([Z[k].astype(float) for k in ks], axis=0), ks

    out = {'base': base, 'other': other, 'unit': 'kWh (electric for chiller and fans, heat for coils)'}
    ch_a, _ = tot(A, 'Chiller Electricity Energy'); ch_b, _ = tot(B, 'Chiller Electricity Energy')
    out['chiller_kwh'] = [round(ch_a.sum() / J), round(ch_b.sum() / J)]
    fa, _ = tot(A, 'Fan Electricity Energy'); fb, _ = tot(B, 'Fan Electricity Energy')
    out['fans_kwh'] = [round(fa.sum() / J), round(fb.sum() / J)]
    oat = A['Site Outdoor Air Drybulb Temperature|Environment'].astype(float) * 1.8 + 32
    systems = sorted(k.split('|')[1] for k in A.files if k.startswith('Air System Outdoor Air Mass Flow Rate|'))
    rows = []
    tot_more = tot_same = 0.0
    for s in systems:
        g = lambda Z, n: Z['%s|%s' % (n, s)].astype(float)
        oa_a, oa_b = g(A, 'Air System Outdoor Air Mass Flow Rate'), g(B, 'Air System Outdoor Air Mass Flow Rate')
        mx_a, mx_b = g(A, 'Air System Mixed Air Mass Flow Rate'), g(B, 'Air System Mixed Air Mass Flow Rate')
        ec_a, ec_b = g(A, 'Air System Outdoor Air Economizer Status'), g(B, 'Air System Outdoor Air Economizer Status')
        ct_a, _ = tot(A, 'Cooling Coil Total Cooling Energy', s + ' COOLING COIL'); ct_b, _ = tot(B, 'Cooling Coil Total Cooling Energy', s + ' COOLING COIL')
        cs_a, _ = tot(A, 'Cooling Coil Sensible Cooling Energy', s + ' COOLING COIL'); cs_b, _ = tot(B, 'Cooling Coil Sensible Cooling Energy', s + ' COOLING COIL')
        d = (ct_b - ct_a) / J
        more = (oa_b > oa_a * 1.2 + 0.01)           # the other run takes clearly more outdoor air in the hour
        less = (oa_b < oa_a / 1.2 - 0.01)
        same = ~more & ~less
        r = {'air_system': s, 'cooling_coil_kwh': [round(ct_a.sum() / J), round(ct_b.sum() / J)], 'cooling_coil_sensible_kwh': [round(cs_a.sum() / J), round(cs_b.sum() / J)],
             'supply_air_kg': [round(mx_a.sum() * 3600), round(mx_b.sum() * 3600)], 'outdoor_air_kg': [round(oa_a.sum() * 3600), round(oa_b.sum() * 3600)],
             'hours_free_cooling_on': [int((ec_a > 0.5).sum()), int((ec_b > 0.5).sum())]}
        for nm, k in (('hours_with_more_outdoor_air', more), ('hours_with_less_outdoor_air', less), ('hours_with_the_same_outdoor_air', same)):
            r[nm] = {'hours': int(k.sum()), 'coil_change_kwh': round(float(d[k].sum())), 'sensible_part_kwh': round(float(((cs_b - cs_a) / J)[k].sum())),
                     'outdoor_temperature_f_mean': round(float(oat[k].mean()), 1) if k.any() else None, 'outdoor_air_kg_s_mean': [round(float(oa_a[k].mean()), 2), round(float(oa_b[k].mean()), 2)] if k.any() else None,
                     'supply_air_kg_s_mean': [round(float(mx_a[k].mean()), 2), round(float(mx_b[k].mean()), 2)] if k.any() else None}
        tot_more += r['hours_with_more_outdoor_air']['coil_change_kwh']; tot_same += r['hours_with_the_same_outdoor_air']['coil_change_kwh'] + r['hours_with_less_outdoor_air']['coil_change_kwh']
        # example hours: the three largest coil increases
        ex = []
        for i in np.argsort(-d)[:3]:
            ex.append({'model_hour': int(i), 'outdoor_f': round(float(oat[i]), 1), 'coil_kwh': [round(ct_a[i] / J, 1), round(ct_b[i] / J, 1)], 'outdoor_air_kg_s': [round(oa_a[i], 2), round(oa_b[i], 2)],
                       'supply_air_kg_s': [round(mx_a[i], 2), round(mx_b[i], 2)], 'free_cooling_on': [int(ec_a[i] > 0.5), int(ec_b[i] > 0.5)]})
        r['largest_hours'] = ex
        rows.append(r)
    out['air_systems'] = rows
    out['coil_change_in_hours_with_more_outdoor_air_kwh'] = round(tot_more)
    out['coil_change_in_other_hours_kwh'] = round(tot_same)
    json.dump(out, open(os.path.join(data, 'model', 'runs', other, 'compare-with-%s.json' % base), 'w', encoding='utf-8'), indent=1)
    print(json.dumps(out, indent=1))


if __name__ == '__main__':
    main()
