#!/usr/bin/env python
"""
Variable refrigerant flow system, its dedicated outdoor air unit, split units and electric heaters (called by build_from_description.py).
"""
import numpy as np

from build_model import f_to_c, CFM
from description_tools import val, BTUH, part_load_curve, heating_outdoor_curve


WHAT_IF = ['unoccupied_setback_f', 'fan_auto', 'outdoor_air_with_staff']      # what-if options that this system uses


def add(ctx):
    """Writes the objects and gives back the values that the templates cannot hold (edits of the expanded input)."""
    m, B, zones, rows, rec, series, add_schedule, a, staff = ctx.m, ctx.B, ctx.zones, ctx.rows, ctx.rec, ctx.series, ctx.add_schedule, ctx.options, ctx.staff
    # ---------------- outdoor unit and indoor units
    v = B['vrf']['outdoor']
    v_cop = val(v['cooling_cop'])
    units = B['vrf']['units']
    system = 'VRF outdoor unit'
    m.add('HVACTemplate:System:VRF', system, gross_rated_total_cooling_capacity=rec('outdoor unit: cooling', v['cooling_btuh'], 'Btu/h') * BTUH, gross_rated_cooling_cop=rec('outdoor unit: cooling COP', v['cooling_cop']),
          minimum_outdoor_temperature_in_cooling_mode=-23.0, maximum_outdoor_temperature_in_cooling_mode=round(float(f_to_c(v['cooling_oat_f'][1])), 1),
          gross_rated_heating_capacity=rec('outdoor unit: heating', v['heating_btuh'], 'Btu/h') * BTUH, gross_rated_heating_cop=rec('outdoor unit: heating COP', v['heating_cop']),
          minimum_outdoor_temperature_in_heating_mode=-25.0, maximum_outdoor_temperature_in_heating_mode=30.0,
          minimum_heat_pump_part_load_ratio=v['min_part_load'], heat_pump_waste_heat_recovery='Yes' if v['heat_recovery'] else 'No',
          master_thermostat_priority_control_type='LoadPriority')
    setback = a.unoccupied_setback_f * (1.0 - staff)
    out_air = B['outdoor_air_unit']
    vent_cfm = rec('outdoor air unit: supply airflow', out_air['supply_cfm'], 'cfm')
    vent_name = out_air['unit']
    flow_sum = sum(u['high_cfm'] for u in units)
    fan_schedule = add_schedule('Fan with staff', staff) if a.fan_auto else 'Always on'
    rec('indoor fans', B['vrf']['fan_mode'])
    for u in units:
        zid = u['zone']
        cool = series(u['unit_ref'], u['trend']['cooling_setpoint'], u['unit'] + ': cooling set point') + setback
        heat = series(u['unit_ref'], u['trend']['heating_setpoint'], u['unit'] + ': heating set point') - setback
        cool = np.maximum(cool, heat + 1.0)
        m.add('HVACTemplate:Thermostat', zid + ' thermostat', heating_setpoint_schedule_name=add_schedule(zid + ' heat', f_to_c(heat), 'Temperature'), cooling_setpoint_schedule_name=add_schedule(zid + ' cool', f_to_c(cool), 'Temperature'))
        efficiency = 0.5              # only pressure / efficiency has an effect on the fan energy
        # the fan object has power in proportion to airflow; the power is correct at low speed, the speed of most hours in the trends
        low_kw = u['fan_kw_high'] * (u['low_cfm'] / u['high_cfm']) ** val(B['vrf']['low_speed_fan_exponent'])
        pressure = low_kw * 1000.0 * efficiency / (u['low_cfm'] * CFM)
        high, low = round(u['high_cfm'] * CFM, 5), round(u['low_cfm'] * CFM, 5)
        m.add('HVACTemplate:Zone:VRF', zid + ' unit', zone_name=zid, template_vrf_system_name=system, template_thermostat_name=zid + ' thermostat',
              cooling_supply_air_flow_rate=high, heating_supply_air_flow_rate=high, no_cooling_supply_air_flow_rate=low, no_heating_supply_air_flow_rate=low,
              cooling_outdoor_air_flow_rate=0.0, heating_outdoor_air_flow_rate=0.0, no_load_outdoor_air_flow_rate=0.0,
              outdoor_air_method='Flow/Zone', outdoor_air_flow_rate_per_zone=round(vent_cfm * u['high_cfm'] / flow_sum * CFM, 5), dedicated_outdoor_air_system_name=vent_name,
              supply_fan_operating_mode_schedule_name=fan_schedule, supply_fan_total_efficiency=efficiency, supply_fan_motor_efficiency=0.8, supply_fan_delta_pressure=round(pressure, 1),
              cooling_coil_gross_rated_total_capacity=round(u['cooling_btuh'] * BTUH, 1), cooling_coil_gross_rated_sensible_heat_ratio='Autosize', heat_pump_heating_coil_gross_rated_capacity=round(u['heating_btuh'] * BTUH, 1))
        rows.append(['%s: airflow, fan power, size' % u['unit'], '%d / %d cfm, %.2f / %.2f kW, %d / %d Btu/h' % (u['high_cfm'], u['low_cfm'], u['fan_kw_high'], low_kw, u['cooling_btuh'], u['heating_btuh']), '', 'submittal', u['model']])

    # ---------------- outdoor air unit
    on = (series(out_air['unit_ref'], out_air['trend']['on'], vent_name + ': run hours') >= 0.5).astype(float)
    if a.outdoor_air_with_staff:
        on = on * staff
    supply = series(out_air['unit_ref'], out_air['trend']['supply_temp'], vent_name + ': supply air temperature')
    supply = np.clip(np.where(on > 0, supply, np.median(supply[on > 0])), 45.0, 80.0)
    target = f_to_c(supply)
    fan_w = rec(vent_name + ': supply fan', out_air['supply_fan_kw'], 'kW') * 1000.0
    m.add('HVACTemplate:System:DedicatedOutdoorAir', vent_name, system_availability_schedule_name=add_schedule(vent_name + ' on', on), supply_fan_flow_rate=round(vent_cfm * CFM, 5),
          supply_fan_total_efficiency=0.6, supply_fan_motor_efficiency=0.88, supply_fan_motor_in_air_stream_fraction=0.5, supply_fan_delta_pressure=round(fan_w * 0.6 / (vent_cfm * CFM), 1), supply_fan_placement='BlowThrough',
          cooling_coil_type='TwoSpeedDX', cooling_coil_setpoint_control_type='Scheduled', cooling_coil_setpoint_schedule_name=add_schedule(vent_name + ' supply cool', target, 'Temperature'), cooling_coil_design_setpoint=13.0,
          dx_cooling_coil_gross_rated_total_capacity=rec(vent_name + ': cooling', out_air['cooling_btuh'], 'Btu/h') * BTUH, dx_cooling_coil_gross_rated_sensible_heat_ratio='Autosize', dx_cooling_coil_gross_rated_cop=rec(vent_name + ': cooling COP', out_air['cooling_cop']),
          heating_coil_type='Electric', heating_coil_setpoint_control_type='Scheduled', heating_coil_setpoint_schedule_name=add_schedule(vent_name + ' supply heat', target - 0.3, 'Temperature'), heating_coil_design_setpoint=18.0,
          heat_recovery_type='Enthalpy', heat_recovery_heat_exchanger_type='Rotary', heat_recovery_sensible_effectiveness=rec(vent_name + ': wheel, sensible', out_air['wheel_sensible']), heat_recovery_latent_effectiveness=rec(vent_name + ': wheel, latent', out_air['wheel_latent']),
          heat_recovery_frost_control_type='MinimumExhaustTemperature')

    # the exhaust fan is after the building, so its heat does not come into the building
    m.add('Exterior:FuelEquipment', vent_name + ' exhaust fan', fuel_use_type='Electricity', schedule_name=vent_name + ' on', design_level=rec(vent_name + ': exhaust fan', out_air['exhaust_fan_kw'], 'kW') * 1000.0, end_use_subcategory='Exhaust fan')

    # ---------------- values that the templates cannot hold
    curve_ab = part_load_curve(v_cop, rec('outdoor unit: cooling IEER', v['cooling_ieer']), rec('outdoor unit: standby share', v['standby_share']))
    curve_h = heating_outdoor_curve(val(v['heating_cop']), rec('outdoor unit: heating COP at 17 F', v['heating_cop_17f']))
    rows.append(['outdoor unit: cooling power by load ratio x', '%.3f + %.3f x + %.3f x2' % curve_ab, '', 'calculated', 'fits the printed EER and IEER'])
    labels = ('Coefficient1 Constant', 'Coefficient2 x', 'Coefficient3 x**2', 'Coefficient4 y', 'Coefficient5 y**2', 'Coefficient6 x*y')
    edits = [['Curve:Cubic', system + ' CoolingEIRLowPLR', label, '%.7g' % x] for label, x in zip(labels[:3] + ('Coefficient4 x**3',), curve_ab + (0.0,))]
    edits += [['Curve:Biquadratic', system + ' VRFHeatEIRFT', label, '%.7g' % x] for label, x in zip(labels, curve_h)]
    if val(out_air['wheel_always_on']):
        # in the building the wheel runs with the fans, also when it heats air that the coil must cool again
        edits.append(['HeatExchanger:AirToAir:SensibleAndLatent', vent_name + ' Heat Recovery', 'Supply Air Outlet Temperature Control', 'No'])
    rec(vent_name + ': wheel runs with the fans', out_air['wheel_always_on'])
    edits.append(['HeatExchanger:AirToAir:SensibleAndLatent', vent_name + ' Heat Recovery', 'Threshold Temperature', '%.2f' % float(f_to_c(rec(vent_name + ': wheel, lowest exhaust temperature', out_air['wheel_min_exhaust_f'], 'F')))])

    # ---------------- split units and electric heaters
    for s in B['split_units']:
        zid = s['zone']
        m.add('Schedule:Constant', zid + ' cool', schedule_type_limits_name='Temperature', hourly_value=round(float(f_to_c(s['cooling_setpoint_f'])), 2))
        m.add('Schedule:Constant', zid + ' heat', schedule_type_limits_name='Temperature', hourly_value=10.0)
        m.add('Schedule:Constant', zid + ' fan', schedule_type_limits_name='Fraction', hourly_value=0.0)
        m.add('HVACTemplate:Thermostat', zid + ' thermostat', heating_setpoint_schedule_name=zid + ' heat', cooling_setpoint_schedule_name=zid + ' cool')
        flow = round(s['cfm'] * CFM, 5)
        m.add('HVACTemplate:Zone:PTHP', zid + ' unit', zone_name=zid, template_thermostat_name=zid + ' thermostat', cooling_supply_air_flow_rate=flow, heating_supply_air_flow_rate=flow, outdoor_air_method='Flow/Zone', outdoor_air_flow_rate_per_zone=0.0,
              supply_fan_operating_mode_schedule_name=zid + ' fan', cooling_coil_gross_rated_total_capacity=round(s['cooling_btuh'] * BTUH, 1), cooling_coil_gross_rated_sensible_heat_ratio='Autosize', cooling_coil_gross_rated_cop=s['cop'],
              heat_pump_heating_coil_gross_rated_capacity=round(s['cooling_btuh'] * BTUH, 1), supplemental_heating_coil_capacity=0.0)
        rows.append([s['unit'], '%d Btu/h, COP %.2f, set point %.0f F' % (s['cooling_btuh'], s['cop'], s['cooling_setpoint_f']), '', 'drawing', s['source']])
    for s in B['electric_heaters']:
        zid = s['zone']
        m.add('Schedule:Constant', zid + ' heat', schedule_type_limits_name='Temperature', hourly_value=round(float(f_to_c(s['setpoint_f'])), 2))
        m.add('Schedule:Constant', zid + ' cool', schedule_type_limits_name='Temperature', hourly_value=60.0)
        m.add('HVACTemplate:Thermostat', zid + ' thermostat', heating_setpoint_schedule_name=zid + ' heat', cooling_setpoint_schedule_name=zid + ' cool')
        m.add('HVACTemplate:Zone:BaseboardHeat', zid + ' heater', zone_name=zid, template_thermostat_name=zid + ' thermostat', baseboard_heating_type='Electric', baseboard_heating_capacity=s['kw'] * 1000.0, outdoor_air_method='Flow/Zone', outdoor_air_flow_rate_per_zone=0.0)
        rows.append([s['unit'], '%.1f kW, set point %.0f F' % (s['kw'], s['setpoint_f']), '', 'drawing', s['source']])
    return edits
