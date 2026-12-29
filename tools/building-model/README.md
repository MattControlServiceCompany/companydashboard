# Building energy model (EnergyPlus) from a WebCTRL backup

The scripts read one data folder per building. Facts of a building (names, unit references, notes) are in `building-config.json` of that folder, never in the scripts. The data folder is not in Git.

This work stays on its own branch until the model is complete and tested. It is not on `main`.

Needs: Python with numpy, scipy, Pillow and defusedxml, and EnergyPlus 26.2.0. Checks with made-up data: `node tools/test-building-model-scripts-2026-12-25.js`.

## Order of the steps

1. `extract_floorplans.py`: zone shapes from the floor plan graphics of the backup.
2. `read_trend_samples.py`: trend samples and the hourly table.
3. `build_weather.py`: weather file of the model year.
4. `build_inputs.py`: zones, systems, and the list of missing data.
5. `measure_systems.py`, then `tune_zones.py <data> duct-rise`: measured facts of fans, coils, plant and ducts. `measure_systems.py` also finds airflow sensors that read air with a shut damper; no other script uses their readings.
6. `build_model.py`, then `run_model.py`: one model run. A what-if run uses `--sizes-from <base run>`, so the equipment stays the same.
7. `calibrate.py`: model against measured data by month (ASHRAE Guideline 14: NMBE within 5 %, CV(RMSE) within 15 %).
8. `tune_zones.py <data> update <run>`: next round of zone values, from the even weeks only. The odd weeks are the check. Stop when a round makes the reheat heat worse, and use the round before it (or a half step).
9. `gas_account.py`, then `build_viewer.py`: gas account and the page.
10. `clean_site.py <data folder>`: cuts the traced site file down to the outline of the building plus 60 ft (`AREA_MARGIN_FT`) and draws it clean: streets and sidewalks that reach the area, the trees inside it, the one neighbor beside the building. Writes `site/2026-12-29-clean-site.json`. The page builder uses the newest `*clean-site.json` only. The page holds no aerial photo.
11. `build_model_page.py`: one file with the full-screen 3D view (`building-light.js` light, `building-outdoors.js` surroundings, `building-viewer.js` building and movement). `textures/` holds CC0 pictures of ambientCG, made by `prepare_textures.py`. Optional `<data>/site/*-site.json` and `*-aerial.json` + `.jpg` give the streets, trees, houses and the ground.

## A building with one description file (`building.json`)

For a building with a variable refrigerant flow system and a dedicated outdoor air unit. All facts of the building (zones, windows, walls, loads, equipment) are in the one file `building.json` of the data folder. Each value has its source and its class: drawing, submittal, measured in a trend, or engineering assumption. The scripts hold no fact of a building.

1. `read_trend_samples.py` and `build_weather.py`, as above.
2. `build_from_description.py <data> <energyplus> <run> [--tuning <file>]`: the input file of EnergyPlus. The outdoor unit gets the printed efficiency at full load, at part load (IEER) and at 17 F.
3. `run_model.py <data> <energyplus> <run>`.
4. `compare_meter.py <data> <run>`: the model against the measured power of the building, by month, hour and outdoor temperature.
