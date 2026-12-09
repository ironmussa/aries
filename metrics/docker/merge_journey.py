"""Merges a deployment's journey funnels into the dbt journey_steps seed before a refresh.

Journey funnels (ordered first-session steps such as "first draw → second weapon equipped")
belong to each game, not to the Aries repository. A deployment passes its own with one of:
  ARIES_JOURNEY_FILE  path to a CSV file
  ARIES_JOURNEY_CSV   the CSV itself
with the header of seeds/journey_steps.csv. A funnel is merged whole: its rows replace every
seed row of the same (app_id, funnel_id), because steps only make sense together. A funnel
with any invalid row is skipped with a warning and the seed keeps its previous version;
nothing is fatal, so a bad funnel can never stop the metrics refresh.

Usage: python merge_journey.py <seed csv>
"""

import csv
import io
import os
import re
import sys

FIELDS = ["app_id", "funnel_id", "step_index", "step_name", "event_name", "property", "operator", "value", "follow_on"]
NAME = re.compile(r"^[a-z][a-z0-9_]{0,63}$")
EVENT = re.compile(r"^[a-z][a-z0-9_.]{0,127}$")
MAX_STEPS = int(os.environ.get("ARIES_JOURNEY_MAX_STEPS", "15"))


def read_extra():
    path, inline = os.environ.get("ARIES_JOURNEY_FILE"), os.environ.get("ARIES_JOURNEY_CSV")
    if path:
        with open(path, newline="", encoding="utf-8") as f:
            return f.read()
    return inline or ""


def row_error(row):
    if not row["app_id"] or len(row["app_id"]) > 256:
        return "app_id"
    if not NAME.match(row["funnel_id"]):
        return "funnel_id must be snake_case"
    if not row["step_index"].isdigit() or int(row["step_index"]) < 1:
        return "step_index must be an integer from 1"
    if not NAME.match(row["step_name"]):
        return "step_name must be snake_case"
    if not EVENT.match(row["event_name"]):
        return "event_name"
    if row["follow_on"] not in ("true", "false"):
        return "follow_on must be true or false"
    if row["property"]:
        if not NAME.match(row["property"]):
            return "property must be snake_case"
        if row["operator"] not in ("eq", "gte"):
            return "operator must be eq or gte"
        if row["operator"] == "gte":
            try:
                float(row["value"])
            except ValueError:
                return "gte needs a number"
        if not row["value"] or len(row["value"]) > 256:
            return "value"
    elif row["operator"] or row["value"]:
        return "operator and value need a property"
    return None


def funnel_error(rows):
    """Steps of a funnel must agree on name, event and follow_on; main steps run 1..n."""
    steps = {}
    for r in rows:
        key = (r["step_name"], r["event_name"], r["follow_on"])
        if steps.setdefault(int(r["step_index"]), key) != key:
            return f"step {r['step_index']} has rows with different names, events or follow_on"
    main = sorted(i for i, (_, _, follow_on) in steps.items() if follow_on == "false")
    if main != list(range(1, len(main) + 1)):
        return "main steps must be numbered 1..n with no gaps"
    if len(main) > MAX_STEPS:
        return f"more than {MAX_STEPS} main steps"
    return None


def merge(seed_text, extra_text):
    """Returns (merged CSV text, funnels merged, funnels skipped)."""
    reader = csv.DictReader(io.StringIO(extra_text))
    if reader.fieldnames and [f.strip() for f in reader.fieldnames] != FIELDS:
        print(f"[journey] ignored: header must be {','.join(FIELDS)}", file=sys.stderr)
        return seed_text, 0, 0
    funnels, bad = {}, {}
    for row in reader:
        row = {k: (row.get(k) or "").strip() for k in FIELDS}
        key = (row["app_id"], row["funnel_id"])
        error = row_error(row)
        if error:
            bad.setdefault(key, error)
        funnels.setdefault(key, []).append(row)
    for key, rows in funnels.items():
        if key not in bad:
            error = funnel_error(rows)
            if error:
                bad[key] = error
    for (app, funnel), error in sorted(bad.items()):
        print(f"[journey] funnel {app}/{funnel} skipped: {error}", file=sys.stderr)

    seed = [r for r in csv.DictReader(io.StringIO(seed_text))]
    replaced = {k for k in funnels if k not in bad}
    rows = [r for r in seed if (r["app_id"], r["funnel_id"]) not in replaced]
    for key in replaced:
        rows.extend(funnels[key])
    rows.sort(key=lambda r: (r["app_id"], r["funnel_id"], int(r["step_index"]), r["property"]))
    out = io.StringIO()
    writer = csv.DictWriter(out, fieldnames=FIELDS, lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    return out.getvalue(), len(replaced), len(bad)


def main(seed_path):
    extra = read_extra()
    if not extra.strip():
        return
    with open(seed_path, encoding="utf-8") as f:
        seed = f.read()
    merged, added, skipped = merge(seed, extra)
    with open(seed_path, "w", encoding="utf-8") as f:
        f.write(merged)
    print(f"[journey] {added} game funnels merged" + (f", {skipped} invalid funnels skipped" if skipped else ""))


if __name__ == "__main__":
    try:
        main(sys.argv[1])
    except Exception as e:  # never stop the refresh over a funnel
        print(f"[journey] not merged: {e}", file=sys.stderr)
