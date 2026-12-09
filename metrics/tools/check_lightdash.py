"""Checks that every field a Lightdash chart uses exists in the dbt models (models/core/schema.yml),
and that every dashboard tile points at a chart. Lightdash only reports a bad field when the
chart is opened, so CI checks it here. Field ids follow Lightdash: <model>_<column> for
dimensions (date columns also get _day, _week, _month...), <model>_<metric> for metrics.

Usage: python tools/check_lightdash.py
"""
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
GRAINS = ("day", "week", "month", "quarter", "year")


def known_fields():
    fields = {}
    for model in yaml.safe_load((ROOT / "models" / "core" / "schema.yml").read_text())["models"]:
        ids = set()
        for col in model.get("columns", []):
            meta = col.get("meta") or {}
            ids.add(f"{model['name']}_{col['name']}")
            if (meta.get("dimension") or {}).get("type") in ("date", "timestamp"):
                ids.update(f"{model['name']}_{col['name']}_{g}" for g in GRAINS)
            ids.update(f"{model['name']}_{m}" for m in (meta.get("metrics") or {}))
        fields[model["name"]] = ids
    return fields


def chart_fields(chart):
    q = chart["metricQuery"]
    used = list(q.get("dimensions", [])) + list(q.get("metrics", [])) + [s["fieldId"] for s in q.get("sorts", [])]
    used += (chart.get("pivotConfig") or {}).get("columns", [])
    used += (chart.get("tableConfig") or {}).get("columnOrder", [])
    config = chart["chartConfig"].get("config") or {}
    used += [f["target"]["fieldId"] for f in config.get("conditionalFormattings", [])]
    layout = config.get("layout") or {}
    used += ([layout["xField"]] if layout.get("xField") else []) + list(layout.get("yField", []))
    if config.get("fieldId"):
        used.append(config["fieldId"])
    return used


def main():
    fields, failures = known_fields(), 0
    charts = {}
    for path in sorted((ROOT / "lightdash" / "charts").glob("*.yml")):
        chart = yaml.safe_load(path.read_text())
        charts[chart["slug"]] = chart
        table = chart["tableName"]
        if table not in fields:
            print(f"FAIL {path.name}: no model {table}")
            failures += 1
            continue
        for field in chart_fields(chart):
            if field not in fields[table]:
                print(f"FAIL {path.name}: unknown field {field}")
                failures += 1
    for path in sorted((ROOT / "lightdash" / "dashboards").glob("*.yml")):
        for tile in yaml.safe_load(path.read_text())["tiles"]:
            slug = tile["properties"].get("chartSlug")
            if slug and slug not in charts:
                print(f"FAIL {path.name}: tile {tile['tileSlug']} points at missing chart {slug}")
                failures += 1
    print(f"{'ok  ' if not failures else 'FAIL'} {len(charts)} charts checked against the models")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
