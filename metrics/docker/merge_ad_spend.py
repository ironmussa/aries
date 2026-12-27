"""Merges a deployment's ad spend into the dbt ad_spend seed before a refresh.

Ad spend comes from the ad networks (their reporting exports or APIs), never from the game. A
deployment passes it with one of:
  ARIES_AD_SPEND_FILE  path to a CSV file
  ARIES_AD_SPEND_CSV   the CSV itself
with the header of seeds/ad_spend.csv, or the same header without its last three columns (the
optional campaign_id, adgroup_id and creative_id) (tools/convert_ad_spend.py turns Meta Ads Manager and
Google Ads exports into it). A row replaces the seed row with the same (app_id, spend_date,
network, campaign, adgroup, creative, country). Invalid rows are skipped with a warning; nothing
is fatal, so a bad file can never stop the metrics refresh.

Usage: python merge_ad_spend.py <seed csv>
"""

import csv
import io
import os
import re
import sys
from datetime import date

LEGACY_FIELDS = ["app_id", "spend_date", "network", "campaign", "adgroup", "creative", "country", "currency",
                 "spend", "impressions", "clicks", "installs"]
# The networks' own ids, optional: spend is matched to installs by ad id (creative_id) when present.
IDS = ["campaign_id", "adgroup_id", "creative_id"]
FIELDS = LEGACY_FIELDS + IDS
KEY = ["app_id", "spend_date", "network", "campaign", "adgroup", "creative", "country"]
CURRENCY = re.compile(r"^[A-Z]{3}$")


def read_extra():
    path, inline = os.environ.get("ARIES_AD_SPEND_FILE"), os.environ.get("ARIES_AD_SPEND_CSV")
    if path:
        with open(path, newline="", encoding="utf-8") as f:
            return f.read()
    return inline or ""


def row_error(row):
    if not row["app_id"] or len(row["app_id"]) > 256:
        return "app_id"
    try:
        date.fromisoformat(row["spend_date"])
    except ValueError:
        return "spend_date must be YYYY-MM-DD"
    if not row["network"] or not row["campaign"]:
        return "network and campaign are required"
    if any(len(row.get(k) or "") > 256 for k in ("network", "campaign", "adgroup", "creative", *IDS)):
        return "names or ids over 256 characters"
    if row["country"] and not re.match(r"^[A-Z]{2}$", row["country"]):
        return "country must be a 2-letter code or empty"
    if not CURRENCY.match(row["currency"]):
        return "currency must be a 3-letter code"
    try:
        if float(row["spend"]) < 0:
            return "spend must not be negative"
        for k in ("impressions", "clicks", "installs"):
            if row[k] and float(row[k]) < 0:
                return f"{k} must not be negative"
    except ValueError:
        return "spend, impressions, clicks and installs must be numbers"
    return None


def merge(seed_text, extra_text):
    """Returns (merged CSV text, rows added or replaced, rows skipped)."""
    reader = csv.DictReader(io.StringIO(extra_text))
    if reader.fieldnames and [f.strip() for f in reader.fieldnames] not in (FIELDS, LEGACY_FIELDS):
        print(f"[ad_spend] ignored: header must be {','.join(FIELDS)} (the last three columns are optional)", file=sys.stderr)
        return seed_text, 0, 0
    rows = {tuple(r[k] for k in KEY): r for r in csv.DictReader(io.StringIO(seed_text))}
    added = skipped = 0
    for row in reader:
        row = {k: (row.get(k) or "").strip() for k in FIELDS}
        row["creative"] = row["creative"] or "(none)"
        error = row_error(row)
        if error:
            print(f"[ad_spend] row {row['spend_date']} {row['network']}/{row['campaign']} skipped: {error}", file=sys.stderr)
            skipped += 1
            continue
        rows[tuple(row[k] for k in KEY)] = row
        added += 1
    out = io.StringIO()
    writer = csv.DictWriter(out, fieldnames=FIELDS, lineterminator="\n")
    writer.writeheader()
    for key in sorted(rows):
        writer.writerow({k: rows[key].get(k, "") for k in FIELDS})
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
    print(f"[ad_spend] {added} spend rows merged" + (f", {skipped} invalid rows skipped" if skipped else ""))


if __name__ == "__main__":
    try:
        main(sys.argv[1])
    except Exception as e:  # never stop the refresh over ad spend
        print(f"[ad_spend] not merged: {e}", file=sys.stderr)
