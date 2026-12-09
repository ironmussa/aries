"""Merges a deployment's live-event (campaign) steps into the dbt campaign_steps seed.

A deployment passes its game's steps with one of:
  ARIES_CAMPAIGN_FILE  path to a CSV file
  ARIES_CAMPAIGN_CSV   the CSV itself
with the header of seeds/campaign_steps.csv. A game's rows replace every seed row of the same
app_id, because steps only make sense together. A game whose rows have any error is skipped with
a warning and the seed keeps its previous rows; nothing is fatal, so a bad file can never stop
the metrics refresh. Row rules are those of journey funnels (merge_journey.py).

Usage: python merge_campaign.py <seed csv>
"""

import csv
import io
import os
import sys

from merge_journey import NAME, row_error as journey_row_error

FIELDS = ["app_id", "step_index", "step_name", "event_name", "property", "operator", "value", "amount_property"]


def read_extra():
    path, inline = os.environ.get("ARIES_CAMPAIGN_FILE"), os.environ.get("ARIES_CAMPAIGN_CSV")
    if path:
        with open(path, newline="", encoding="utf-8") as f:
            return f.read()
    return inline or ""


def row_error(row):
    if row["amount_property"] and not NAME.match(row["amount_property"]):
        return "amount_property must be snake_case"
    # Same rules as a journey step, which also needs a funnel id and follow_on.
    return journey_row_error({**row, "funnel_id": "campaign", "follow_on": "false"})


def game_error(rows):
    steps = {}
    for r in rows:
        key = (r["step_name"], r["event_name"], r["amount_property"])
        if steps.setdefault(int(r["step_index"]), key) != key:
            return f"step {r['step_index']} has rows with different names, events or amount_property"
    if sorted(steps) != list(range(1, len(steps) + 1)):
        return "steps must be numbered 1..n with no gaps"
    return None


def merge(seed_text, extra_text):
    """Returns (merged CSV text, games merged, games skipped)."""
    reader = csv.DictReader(io.StringIO(extra_text))
    if reader.fieldnames and [f.strip() for f in reader.fieldnames] != FIELDS:
        print(f"[campaign] ignored: header must be {','.join(FIELDS)}", file=sys.stderr)
        return seed_text, 0, 0
    games, bad = {}, {}
    for row in reader:
        row = {k: (row.get(k) or "").strip() for k in FIELDS}
        error = row_error(row)
        if error:
            bad.setdefault(row["app_id"], error)
        games.setdefault(row["app_id"], []).append(row)
    for app, rows in games.items():
        if app not in bad and (error := game_error(rows)):
            bad[app] = error
    for app, error in sorted(bad.items()):
        print(f"[campaign] steps of {app} skipped: {error}", file=sys.stderr)
    replaced = {a for a in games if a not in bad}
    rows = [r for r in csv.DictReader(io.StringIO(seed_text)) if r["app_id"] not in replaced]
    for app in replaced:
        rows.extend(games[app])
    rows.sort(key=lambda r: (r["app_id"], int(r["step_index"]), r["property"]))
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
    print(f"[campaign] {added} games' steps merged" + (f", {skipped} invalid games skipped" if skipped else ""))


if __name__ == "__main__":
    try:
        main(sys.argv[1])
    except Exception as e:  # never stop the refresh over campaign steps
        print(f"[campaign] not merged: {e}", file=sys.stderr)
