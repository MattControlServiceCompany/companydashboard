#!/usr/bin/env python
"""
Packaged rooftop units (gas heat, two speed cooling, economizer) with VAV boxes and electric reheat, rooftop units of one zone,
and electric unit heaters (called by build_from_description.py).
"""
import datetime
import math
import numpy as np

from build_model import f_to_c, CFM
from description_tools import val, BTUH, dst

IN_WG = 249.0889                     # Pa for one inch of water
WHAT_IF = ['unoccupied_setback_f', 'schedule_window', 'cooling_setpoint_at_least']      # what-if options that this system uses
START_HOURS = 3                      # the fan can start this many hours before the schedule (optimal start)


def occupied_hours(schedule, fan):
    """Hours with the occupied set points: the schedule is on, or the fan already runs in the hours just before it."""
    on = schedule >= 0.5
    out = on.copy()
    for i in np.flatnonzero(on & ~np.roll(on, 1)):
        for k in range(1, START_HOURS + 1):
            if i - k < 0 or on[i - k] or fan[i - k] < 0.5:
                break
            out[i - k] = True
    return out.astype(float)


def inside_window(hours, window):
    """1 in the hours between two clock hours of the building (the model year is in standard time), 0 in the others."""
    return np.array([window[0] <= (t + datetime.timedelta(hours=1) if dst(t) else t).hour < window[1] for t in hours], dtype=float)


def zone_boxes(boxes, areas):
    """Boxes of each zone: a box that serves more than one zone is divided in proportion to the floor area."""
    out = {}
    for box in boxes:
        total = sum(areas[z] for z in box['zones'])
        for z in box['zones']:
            out.setdefault(z, []).append((box, areas[z] / total))
    return out


def cooling_cop(eer):
    """Efficiency of the compressors and condenser fans without the supply fan (ASHRAE 90.1 appendix G formula)."""
    return (eer / 3.412142 + 0.12) / (1.0 - 0.12)


def add(ctx):
    m, B, rows, rec, series, add_schedule = ctx.m, ctx.B, ctx.rows, ctx.rec, ctx.series, ctx.add_schedule
    areas = {k: z['area_ft2'] for k, z in ctx.zones.items()}
    outdoor_f = ctx.outdoor_f
    edits = []

    def level(ref, path, occupied, item):
        """Usual value of a set point trend in the occupied and in the other hours."""
        measured = ctx.H.get(ref, path)
        if measured is None:
            raise SystemExit('STOP: no trend %s %s' % (ref, path))
        x = np.array(ctx.model_series(measured), dtype=float)
        known = np.isfinite(x)
        a, b = float(np.median(x[known & (occupied > 0.5)])), float(np.median(x[known & (occupied < 0.5)]))
        rows.append([item, '%.1f occupied, %.1f not occupied' % (a, b), 'F', 'measured in a trend', '%s %s: median' % (ref, path)])
        return np.where(occupied > 0.5, a, b)

    def thermostat(zid, ref, occupied, name):
        path = B['setpoint_trends']
        setback = ctx.options.unoccupied_setback_f * (occupied < 0.5)
        heat = level(ref, path['heating'], occupied, name + ': heating set point') - setback
        cool = level(ref, path['cooling'], occupied, name + ': cooling set point')
        if ctx.options.cooling_setpoint_at_least is not None:
            cool = np.maximum(cool, ctx.options.cooling_setpoint_at_least)
        cool = np.maximum(cool + setback, heat + 1.0)
        m.add('HVACTemplate:Thermostat', zid + ' thermostat', heating_setpoint_schedule_name=add_schedule(zid + ' heat', f_to_c(heat), 'Temperature'), cooling_setpoint_schedule_name=add_schedule(zid + ' cool', f_to_c(cool), 'Temperature'))

    gas_band = rec('gas heat starts below the supply air set point', B['gas_heat_below_setpoint_f'], 'F') / 1.8
    cooling_share = rec('cooling efficiency in operation, share of the rated efficiency', B['cooling_efficiency_share'])
    warm_up = B['warm_up']
    rec('warm-up before the schedule: supply air set point', warm_up['supply_f'], 'F')
    rec('warm-up before the schedule: only below this outdoor temperature', warm_up['below_outdoor_f'], 'F')
    by_zone = zone_boxes(B['vav_boxes'], areas)
    occupied_of = {}
    window = inside_window(ctx.hours, ctx.options.schedule_window) if ctx.options.schedule_window else 1.0
    for u in B['rooftop_units']:
        name = u['unit']
        schedule = series(u['unit_ref'], u['trend']['schedule'], name + ': schedule') * window
        fan = series(u['unit_ref'], u['trend']['fan'], name + ': supply fan')
        occupied = occupied_of[name] = occupied_hours(schedule, fan)
        on = add_schedule(name + ' on', occupied)
        outdoor_air_on = add_schedule(name + ' outdoor air', (schedule >= 0.5).astype(float))
        gas_out, gas_in = rec(name + ': gas heat, output', u['gas_output_btuh'], 'Btu/h'), val(u['gas_input_btuh'])
        capacity = rec(name + ': cooling, gross', u['cooling_btuh'], 'Btu/h')
        cop = cooling_cop(rec(name + ': cooling EER', u['eer'])) * cooling_share
        share = rec(name + ': outdoor air, share of the supply air at the minimum', u['outdoor_air_share'])
        design = rec(name + ': supply airflow', u['supply_cfm'], 'cfm')
        static = rec(name + ': total static pressure, usual filters', u['total_static_in'], 'in. w.g.')
        fan_efficiency = rec(name + ': fan and drive efficiency', u['fan_efficiency'])
        if u['kind'] == 'single_zone':
            zid = u['zone']
            speed = rec(name + ': usual fan speed', u['fan_speed'])
            flow = design * speed
            thermostat(zid, u['unit_ref'], occupied, name)
            m.add('HVACTemplate:System:Unitary', name, system_availability_schedule_name=on, control_zone_or_thermostat_location_name=zid, supply_fan_maximum_flow_rate=round(flow * CFM, 5), supply_fan_operating_mode_schedule_name='Always on',
                  supply_fan_total_efficiency=fan_efficiency, supply_fan_delta_pressure=round(static * speed ** 2 * IN_WG, 1), supply_fan_motor_efficiency=0.9, supply_fan_motor_in_air_stream_fraction=1.0,
                  cooling_coil_type='SingleSpeedDX', cooling_design_supply_air_temperature=13.0, cooling_coil_gross_rated_total_capacity=round(capacity * speed * BTUH), cooling_coil_gross_rated_sensible_heat_ratio='Autosize', cooling_coil_gross_rated_cop=round(cop, 3),
                  heating_coil_type='Gas', heating_design_supply_air_temperature=40.0, heating_coil_capacity=round(gas_out * BTUH), gas_heating_coil_efficiency=round(gas_out / gas_in, 3),
                  minimum_outdoor_air_flow_rate=round(flow * share * CFM, 5), maximum_outdoor_air_flow_rate=round(flow * CFM, 5), minimum_outdoor_air_schedule_name=outdoor_air_on, economizer_type='DifferentialEnthalpy', economizer_lockout='NoLockout',
                  supply_fan_placement='DrawThrough', night_cycle_control='CycleOnControlZone', night_cycle_control_zone_name=zid)
            m.add('HVACTemplate:Zone:Unitary', zid + ' air', zone_name=zid, template_unitary_system_name=name, template_thermostat_name=zid + ' thermostat', supply_air_maximum_flow_rate=round(flow * CFM, 5),
                  outdoor_air_method='Flow/Zone', outdoor_air_flow_rate_per_zone=round(flow * share * CFM, 5))
            continue
        # the set point of the supply air: measured hours, and by outdoor temperature in the other hours
        curve = u['supply_setpoint_by_outdoor_f']
        rec(name + ': supply air set point by outdoor temperature', curve, 'F')
        supply = np.interp(outdoor_f, [p[0] for p in val(curve)], [p[1] for p in val(curve)])
        humid = u.get('supply_setpoint_when_humid')
        if humid:
            # dehumidification: a lower set point while the outdoor air is humid
            supply = np.where(ctx.dew_point_f >= val(humid['outdoor_dew_point_f']), np.minimum(supply, rec(name + ': supply air set point in humid weather', humid['supply_f'], 'F')), supply)
        measured = ctx.H.get(u['unit_ref'], u['trend']['supply_setpoint'])
        if measured is not None:
            x = np.array(ctx.model_series(measured), dtype=float)
            known = np.isfinite(x) & (occupied > 0.5)
            supply = np.where(known, x, supply)
        supply = np.where((occupied > 0.5) & (schedule < 0.5) & (outdoor_f < val(warm_up['below_outdoor_f'])), val(warm_up['supply_f']), supply)
        supply = f_to_c(np.clip(supply, 50.0, 95.0))
        served = [z for z, items in by_zone.items() if any(b['unit'] == name for b, _ in items)]
        usual = sum(b['usual_cfm'] for b in B['vav_boxes'] if b['unit'] == name)
        rows.append([name + ': usual airflow in occupied hours', usual, 'cfm', 'measured in a trend', 'sum of the median airflows of the boxes'])
        m.add('HVACTemplate:System:PackagedVAV', name, system_availability_schedule_name=on, supply_fan_maximum_flow_rate=round(design * CFM, 5), supply_fan_minimum_flow_rate=0.0, supply_fan_placement='DrawThrough',
              supply_fan_total_efficiency=fan_efficiency, supply_fan_delta_pressure=round(static * IN_WG, 1), supply_fan_motor_efficiency=0.9, supply_fan_motor_in_air_stream_fraction=1.0, supply_fan_part_load_power_coefficients='VariableSpeedMotor',
              cooling_coil_type='TwoSpeedDX', cooling_coil_setpoint_schedule_name=add_schedule(name + ' supply cool', supply, 'Temperature'), cooling_coil_design_setpoint=13.0, cooling_coil_gross_rated_total_capacity=round(capacity * BTUH),
              cooling_coil_gross_rated_sensible_heat_ratio='Autosize', cooling_coil_gross_rated_cop=round(cop, 3), heating_coil_type='Gas', heating_coil_setpoint_schedule_name=add_schedule(name + ' supply heat', supply - gas_band, 'Temperature'),
              heating_coil_design_setpoint=20.0, heating_coil_capacity=round(gas_out * BTUH), gas_heating_coil_efficiency=round(gas_out / gas_in, 3),
              minimum_outdoor_air_flow_rate=round(usual * share * CFM, 5), maximum_outdoor_air_flow_rate=round(design * CFM, 5), minimum_outdoor_air_control_type='FixedMinimum', minimum_outdoor_air_schedule_name=outdoor_air_on,
              economizer_type='DifferentialEnthalpy', economizer_lockout='NoLockout', night_cycle_control='CycleOnAny', sizing_option='NonCoincident')
        for zid in served:
            parts = by_zone[zid]
            most, least, kw = (sum(b[key] * s for b, s in parts) for key in ('max_cfm', 'min_cfm', 'reheat_kw'))
            thermostat(zid, parts[0][0]['unit_ref'], occupied, zid)
            m.add('HVACTemplate:Zone:VAV', zid + ' box', zone_name=zid, template_vav_system_name=name, template_thermostat_name=zid + ' thermostat', supply_air_maximum_flow_rate=round(most * CFM, 5),
                  zone_minimum_air_flow_input_method='FixedFlowRate', fixed_minimum_air_flow_rate=round(least * CFM, 5), outdoor_air_method='Flow/Zone', outdoor_air_flow_rate_per_zone=round(share * sum(b['usual_cfm'] * s for b, s in parts) * CFM, 5),
                  reheat_coil_type='Electric', damper_heating_action='Normal', maximum_reheat_air_temperature=43.0)
            edits.append(['Coil:Heating:Electric', zid + ' Reheat Coil', 'Nominal Capacity of the Coil {W}', '%.0f' % (kw * 1000.0)])
            rows.append(['%s: airflow most / least, reheat' % zid, '%d / %d cfm, %.1f kW' % (most, least, kw), '', 'drawing and trend', ', '.join(b['box'] for b, _ in parts)])
    if 'exhaust_fans' in B:
        # the exhaust fans take out more air than the rooftop units bring in; the rest comes in through doors and leaks
        x = B['exhaust_fans']
        brought_in = sum(b['usual_cfm'] * val(u['outdoor_air_share']) for u in B['rooftop_units'] for b in B['vav_boxes'] if b['unit'] == u['unit'])
        extra = max(0.0, rec('exhaust fans, airflow', x['cfm'], 'cfm') - brought_in)
        rows.append(['outside air through doors and leaks while the exhaust fans run', round(extra), 'cfm', 'calculated', 'exhaust airflow less the outdoor air of the rooftop units (%d cfm)' % brought_in])
        running = add_schedule('Exhaust fans', np.clip(series(x['unit_ref'], x['trend'], 'exhaust fans'), 0.0, 1.0))
        m.add('Exterior:FuelEquipment', 'exhaust fans', fuel_use_type='Electricity', schedule_name=running, design_level=rec('exhaust fans, power', x['w'], 'W'), end_use_subcategory='General')
        for zid, area in areas.items():
            m.add('ZoneInfiltration:DesignFlowRate', zid + ' air for the exhaust fans', zone_or_zonelist_or_space_or_spacelist_name=zid, schedule_name=running, design_flow_rate_calculation_method='Flow/Zone', design_flow_rate=round(extra * area / sum(areas.values()) * CFM, 6), constant_term_coefficient=1.0)
    if 'make_up_air_unit' in B:
        # kitchen hood: the make-up air unit heats outdoor air with electricity; the hood takes the same air out again
        x = B['make_up_air_unit']
        cooking = ctx.profiles[x['profile']] >= 0.1
        heat_w = rec('make-up air unit, airflow', x['cfm'], 'cfm') * 1.08 * np.maximum(0.0, rec('make-up air unit, supply temperature', x['supply_f'], 'F') - outdoor_f) * BTUH
        load = cooking * (np.minimum(heat_w, rec('make-up air unit, electric heat', x['kw'], 'kW') * 1000.0) + rec('make-up air unit and hood, fans', x['fan_w'], 'W'))
        m.add('Exterior:FuelEquipment', 'make-up air unit', fuel_use_type='Electricity', schedule_name=add_schedule('Make-up air', load / load.max()), design_level=round(float(load.max()), 1), end_use_subcategory='General')
    for s in B['unit_heaters']:
        zid = s['zone']
        occupied = occupied_of[s['same_hours_as']]
        thermostat(zid, s['unit_ref'], occupied, zid)
        m.add('HVACTemplate:Zone:BaseboardHeat', zid + ' heater', zone_name=zid, template_thermostat_name=zid + ' thermostat', baseboard_heating_type='Electric', baseboard_heating_capacity=rec(s['unit'] + ': electric heat', s['kw'], 'kW') * 1000.0, outdoor_air_method='Flow/Zone', outdoor_air_flow_rate_per_zone=0.0)
    return edits
