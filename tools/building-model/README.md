# Building energy model (EnergyPlus) from a WebCTRL backup

The scripts read one data folder per building. Facts of a building (names, unit references, notes) are in `building-config.json` of that folder, never in the scripts. The data folder is not in Git.

This work stays on its own branch until the model is complete and tested. It is not on `main`.

## Order of the steps

1. `extract_floorplans.py`: zone shapes from the floor plan graphics of the backup.
2. `read_trend_samples.py`: trend samples and the hourly table.
3. `build_weather.py`: weather file of the model year.
4. `build_inputs.py`: zones, systems, and the list of missing data.
5. `measure_systems.py`, then `tune_zones.py <data> duct-rise`: measured facts of fans, coils, plant and ducts.
6. `build_model.py`, then `run_model.py`: one model run. A what-if run uses `--sizes-from <base run>`, so the equipment stays the same.
7. `calibrate.py`: model against measured data by month (ASHRAE Guideline 14: NMBE within 5 %, CV(RMSE) within 15 %).
8. `tune_zones.py <data> update <run>`: next round of zone values, from the even weeks only. The odd weeks are the check.
9. `gas_account.py`, then `build_viewer.py`: gas account and the page.
