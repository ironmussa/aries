"""Merges a deployment's game settings into the dbt game_config seed before a refresh.

A deployment passes its game's row with one of:
  ARIES_GAME_CONFIG_FILE  path to a CSV file
  ARIES_GAME_CONFIG_CSV   the CSV itself
with the header of seeds/game_config.csv, or an older one that stops after ad_grant_success,
ad_failure_event, error_event, attribution_status_event or telemetry_gap_ratio. A row replaces the seed row with the same app_id.
Invalid rows are skipped with a warning; nothing is fatal, so a bad setting can never stop
the metrics refresh.

Usage: python merge_game_config.py <seed csv>
"""

import csv
import io
import os
import re
import sys

FIELDS = ["app_id", "stall_attempts", "encounter_key", "segment_key", "pacing_exclude", "campaign_key", "ad_grant_event", "ad_grant_success",
          "ad_show_event", "ad_failure_event", "error_event", "attribution_status_event",
          "telemetry_gap_ratio", "fallback_versions", "min_version"]
# Headers older deployments still pass: the columns added later are left empty.
LEGACY_FIELDS = FIELDS[:8]
ACCEPTED_HEADERS = (FIELDS, FIELDS[:13], FIELDS[:12], FIELDS[:11], FIELDS[:10], LEGACY_FIELDS)
EVENT = re.compile(r"^[a-z][a-z0-9_.]{0,127}$")
KEY = re.compile(r"^[a-z][a-z0-9_]{0,63}$")
VERSION = re.compile(r"^[0-9A-Za-z][0-9A-Za-z._+-]{0,63}$")
MIN_VERSION = re.compile(r"^[0-9]{1,9}(\.[0-9]{1,4}){0,2}$")
PAIR = re.compile(r"^[a-z][a-z0-9_]{0,63}=[^;=,\n]{1,64}$")


def read_extra():
    path, inline = os.environ.get("ARIES_GAME_CONFIG_FILE"), os.environ.get("ARIES_GAME_CONFIG_CSV")
    if path:
        with open(path, newline="", encoding="utf-8") as f:
            return f.read()
    return inline or ""


def ratio_ok(text):
    try:
        return 0 < float(text) <= 1
    except ValueError:
        return False


def row_error(row):
    if not row["app_id"] or len(row["app_id"]) > 256:
        return "app_id"
    if not row["stall_attempts"].isdigit() or not 1 <= int(row["stall_attempts"]) <= 50:
        return "stall_attempts must be an integer from 1 to 50"
    for key in ("encounter_key", "campaign_key"):
        if row[key] and not KEY.match(row[key]):
            return f"{key} must be snake_case"
    segments = row["segment_key"].split(";") if row["segment_key"] else []
    if len(segments) > 2 or not all(KEY.match(k) for k in segments):
        return "segment_key must be one or two snake_case keys separated by ;"
    for key in ("ad_grant_event", "ad_show_event", "ad_failure_event", "error_event", "attribution_status_event"):
        if row[key] and not EVENT.match(row[key]):
            return f"{key} must be an event name"
    if row["ad_grant_success"] and not PAIR.match(row["ad_grant_success"]):
        return "ad_grant_success must be one key=value pair"
    if row["telemetry_gap_ratio"] and not ratio_ok(row["telemetry_gap_ratio"]):
        return "telemetry_gap_ratio must be a number above 0 and at most 1"
    pairs = [p for p in row["pacing_exclude"].split(";") if p] if row["pacing_exclude"] else []
    if len(pairs) > 10 or not all(PAIR.match(p) for p in pairs):
        return "pacing_exclude must be up to 10 key=value pairs separated by ;"
    versions = row["fallback_versions"].split(";") if row["fallback_versions"] else []
    if len(versions) > 10 or not all(VERSION.match(v) for v in versions):
        return "fallback_versions must be up to 10 versions separated by ;"
    if row["min_version"] and not MIN_VERSION.match(row["min_version"]):
        return "min_version must be major.minor.patch, such as 2.0.0"
    return None


def merge(seed_text, extra_text):
    """Returns (merged CSV text, rows added or replaced, rows skipped)."""
    reader = csv.DictReader(io.StringIO(extra_text))
    if reader.fieldnames and [f.strip() for f in reader.fieldnames] not in ACCEPTED_HEADERS:
        print(f"[game_config] ignored: header must be {','.join(FIELDS)}", file=sys.stderr)
        return seed_text, 0, 0
    rows = {r["app_id"]: r for r in csv.DictReader(io.StringIO(seed_text))}
    added = skipped = 0
    for row in reader:
        row = {k: (row.get(k) or "").strip() for k in FIELDS}
        error = row_error(row)
        if error:
            print(f"[game_config] row {row['app_id'] or '?'} skipped: {error}", file=sys.stderr)
            skipped += 1
            continue
        rows[row["app_id"]] = row
        added += 1
    out = io.StringIO()
    writer = csv.DictWriter(out, fieldnames=FIELDS, lineterminator="\n")
    writer.writeheader()
    for app in sorted(rows):
        writer.writerow({k: rows[app].get(k, "") for k in FIELDS})
    return out.getvalue(), added, skipped


def main(seed_path):
    extra = read_extra()
    if not extra.strip():
        return
    with open(seed_path, encoding="utf-8") as f:
        seed = f.read()
    merged, added, skipped = merge(seed, extra)
    with open(seed_path, "w", encoding="utf-8") as f:
        f.write(merged)
    print(f"[game_config] {added} game rows merged" + (f", {skipped} invalid rows skipped" if skipped else ""))


if __name__ == "__main__":
    try:
        main(sys.argv[1])
    except Exception as e:  # never stop the refresh over a setting
        print(f"[game_config] not merged: {e}", file=sys.stderr)
