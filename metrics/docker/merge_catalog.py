"""Merges a deployment's game catalog into the dbt catalog seed before a refresh.

Game catalogs (display names for item, currency, placement, product and offer codes) belong to
each game, not to the Aries repository. A deployment passes its own with one of:
  ARIES_CATALOG_FILE  path to a CSV file
  ARIES_CATALOG_CSV   the CSV itself (for platforms where a variable is easier than a file)
with the header app_id,kind,code,display_name. Rows replace seed rows with the same
(app_id, kind, code). Invalid rows are skipped with a warning; nothing is fatal, so a bad
catalog can never stop the metrics refresh.

Usage: python merge_catalog.py <seed csv>
"""

import csv
import io
import os
import sys

FIELDS = ["app_id", "kind", "code", "display_name"]
KINDS = {"item", "currency", "placement", "product", "offer"}


def read_extra():
    path, inline = os.environ.get("ARIES_CATALOG_FILE"), os.environ.get("ARIES_CATALOG_CSV")
    if path:
        with open(path, newline="", encoding="utf-8") as f:
            return f.read()
    return inline or ""


def valid(row):
    return (row.get("kind") in KINDS and all(row.get(k) and len(row[k]) <= 256 for k in FIELDS)
            and "\n" not in row["display_name"])


def merge(seed_text, extra_text):
    """Returns (merged CSV text, rows added or replaced, rows skipped)."""
    rows = {}
    for row in csv.DictReader(io.StringIO(seed_text)):
        rows[(row["app_id"], row["kind"], row["code"])] = row
    reader = csv.DictReader(io.StringIO(extra_text))
    if reader.fieldnames and [f.strip() for f in reader.fieldnames] != FIELDS:
        print(f"[catalog] ignored: header must be {','.join(FIELDS)}", file=sys.stderr)
        return seed_text, 0, 0
    added = skipped = 0
    for row in reader:
        row = {k: (row.get(k) or "").strip() for k in FIELDS}
        if not valid(row):
            skipped += 1
            continue
        rows[(row["app_id"], row["kind"], row["code"])] = row
        added += 1
    out = io.StringIO()
    writer = csv.DictWriter(out, fieldnames=FIELDS, lineterminator="\n")
    writer.writeheader()
    for key in sorted(rows):
        writer.writerow(rows[key])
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
    print(f"[catalog] {added} game catalog rows merged" + (f", {skipped} invalid rows skipped" if skipped else ""))


if __name__ == "__main__":
    try:
        main(sys.argv[1])
    except Exception as e:  # never stop the refresh over a catalog
        print(f"[catalog] not merged: {e}", file=sys.stderr)
