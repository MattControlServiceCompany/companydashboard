"""Gas account of the building: each gas user that a source proves, the measured heat, and what the year total of the site record leaves open.
Use   : python gas_account.py <data folder> <run>
Reads : <data>/model/measured-systems.json, site-utility-years.json, runs/<run>/calibration.json and results.json, assumptions.json
Writes: <data>/model/runs/<run>/gas-account.json
No load is tuned here: the file only adds up what is measured and what the model gives.
"""
import sys, os, json

THERM_KWH = 29.3071        # 1 therm = 100,000 Btu = 29.3071 kWh


def main():
    data, run = sys.argv[1:3]
    md = os.path.join(data, 'model')
    MS = json.load(open(os.path.join(md, 'measured-systems.json'), encoding='utf-8'))
    Y = json.load(open(os.path.join(md, 'site-utility-years.json'), encoding='utf-8'))
    C = json.load(open(os.path.join(md, 'runs', run, 'calibration.json'), encoding='utf-8'))
    R = json.load(open(os.path.join(md, 'runs', run, 'results.json'), encoding='utf-8'))
    A = json.load(open(os.path.join(md, 'assumptions.json'), encoding='utf-8'))
    notes = json.load(open(os.path.join(data, 'building-config.json'), encoding='utf-8'))['gas_notes']      # what a source proves about the gas users of this building
    eff = A['boiler_efficiency']['value']
    site = Y['years']['2025']['therms']
    st = {s['target']: s for s in C['statistics']}
    reheat = [s for k, s in st.items() if k.startswith('Reheat')][0]
    coils = sum(r['heating_coil']['heat_kwh_year'] for r in MS['air_handlers'].values() if 'heating_coil' in r)
    measured_kwh = reheat['measured_year'] + coils
    b = MS['boilers']
    ffe = sum(b['boiler_1']['full_fire_equivalent_hours_by_month']) + sum(b['boiler_2']['full_fire_equivalent_hours_by_month'])
    model_coil_kwh = sum(sum(v['values']) for v in R['monthly'].get('Heating Coil Heating Energy', {}).values()) / 3.6e6
    out = {
        'site_record': {'year': 2025, 'therms': site, 'ccf': Y['years']['2025']['ccf'], 'source': Y['source'],
                        'other_years_therms': {y: v.get('therms') for y, v in sorted(Y['years'].items())},
                        'limit': 'The record is the calendar year 2025; the model year is December 2025 to November 2026. No month values, so the summer use (water heating or other users with the boilers off) cannot be read.'},
        'gas_users_proved': [
            {'user': notes['boiler_use'],
             'proof': notes['boiler_proof'],
             'measured': {'boiler_1_status_on_hours': round(sum(b['boiler_1']['status_on_hours_by_month'])), 'boiler_2_status_on_hours': round(sum(b['boiler_2']['status_on_hours_by_month'])),
                          'full_fire_equivalent_hours_if_signal_10_is_full_fire': round(ffe), 'signal_note': b['boiler_1']['signal_scale'], 'pump_on_hours': round(sum(b['pump_on_hours_by_month'])),
                          'months_with_the_plant_off': 'June to September 2026 (pump on hours 0)'}},
            {'user': 'Gas meter of the building', 'proof': notes['meter_proof'], 'measured': 'the demand trend reads 0 in all samples: no measured gas use in the BAS'}],
        'gas_users_not_proved': notes['gas_users_not_proved'],
        'measured_heat_on_the_hot_water': {
            'reheat_of_%d_plain_boxes_kwh' % int(reheat['target'].split(' ')[3]): reheat['measured_year'],
            'heating_coils_of_4_air_handlers_kwh': round(coils),
            'sum_kwh': round(measured_kwh), 'sum_therms_of_heat': round(measured_kwh / THERM_KWH),
            'gas_for_this_heat_therms_at_boiler_efficiency_%.2f' % eff: round(measured_kwh / THERM_KWH / eff),
            'share_of_site_record_percent': round(100 * measured_kwh / THERM_KWH / eff / site, 1),
            'boiler_efficiency_source': 'engineering assumption: ' + A['boiler_efficiency']['reference'],
            'air_handler_coil_rule': 'by air handler: ' + '; '.join('%s %d kWh' % (r['name'], r['heating_coil']['heat_kwh_year']) for r in MS['air_handlers'].values() if 'heating_coil' in r) + '. Limit: the mixed air sensor can read low when the air streams do not mix fully'},
        'heat_not_measured': [*notes['heat_not_measured'],
                              notes['dual_duct_note'] % b_mean(MS['dual_duct_unit']['hot_deck_f_mean_fan_on_by_month'][:3]),
                              'heat loss of the hot water pipes and of the boilers (pumps on %d hours)' % round(sum(b['pump_on_hours_by_month'])), 'hours without trend data'],
        'boiler_size_test': {'rule': 'gas = full fire equivalent hours x input of one boiler. The nameplate input is NOT known.',
                             'input_that_gives_the_site_record_mbh': round(site * 100.0 / ffe), 'input_that_gives_only_the_measured_heat_mbh': round(measured_kwh / THERM_KWH / eff * 100.0 / ffe),
                             'meaning': 'With the boiler nameplate input, the firing signal gives the boiler gas use of the year, and the rest of the record is other gas users.'},
        'model': {'run': run, 'gas_therms': C['annual'].get('model_gas_therms'), 'heat_of_all_hot_water_coils_kwh': round(model_coil_kwh), 'heat_of_all_hot_water_coils_therms': round(model_coil_kwh / THERM_KWH),
                  'share_of_site_record_percent': round(100 * C['annual'].get('model_gas_therms', 0) / site, 1)},
        'not_explained_therms': {'site_record_minus_gas_for_the_measured_heat': round(site - measured_kwh / THERM_KWH / eff), 'site_record_minus_model': round(site - C['annual'].get('model_gas_therms', 0))}}
    json.dump(out, open(os.path.join(md, 'runs', run, 'gas-account.json'), 'w', encoding='utf-8'), indent=1)
    print(json.dumps(out, indent=1))


def b_mean(v):
    return '%.0f' % (sum(v) / len(v))


if __name__ == '__main__':
    main()
