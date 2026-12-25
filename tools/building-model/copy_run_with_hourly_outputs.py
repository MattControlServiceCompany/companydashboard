"""Copy one model run folder (inputs only) and add hourly outputs of the air systems and the chiller: used to explain a result by hour.
Use: python copy_run_with_hourly_outputs.py <data folder> <source run> <new run>"""
import sys, os, json, shutil
HOURLY = ('Chiller Electricity Energy', 'Cooling Coil Total Cooling Energy', 'Cooling Coil Sensible Cooling Energy', 'Air System Outdoor Air Flow Fraction', 'Air System Outdoor Air Economizer Status',
          'Air System Mixed Air Mass Flow Rate', 'Air System Outdoor Air Mass Flow Rate', 'Fan Electricity Energy', 'Site Outdoor Air Enthalpy')


def add_outputs(d):
    ov = d.setdefault('Output:Variable', {})
    for var in HOURLY:
        if not any(o['variable_name'] == var and o['reporting_frequency'] == 'Hourly' for o in ov.values()):
            ov['Output:Variable hourly %d' % (len(ov) + 1)] = {'key_value': '*', 'variable_name': var, 'reporting_frequency': 'Hourly'}


if __name__ == '__main__':
    data, src, dst = sys.argv[1:4]
    s, t = (os.path.join(data, 'model', 'runs', x) for x in (src, dst))
    os.makedirs(t, exist_ok=True)
    for fn in ('schedules.csv', 'model-inputs.csv', 'run.json', 'expanded-edits.json'):
        if os.path.exists(os.path.join(s, fn)):
            shutil.copyfile(os.path.join(s, fn), os.path.join(t, fn))
    d = json.load(open(os.path.join(s, 'in.epJSON'), encoding='utf-8'))
    add_outputs(d)
    json.dump(d, open(os.path.join(t, 'in.epJSON'), 'w', encoding='utf-8'), indent=1)
    print('written', t)
