"""Refreshes the exchange_rates seed before a metrics run.

Purchases arrive in the store's local currency. Revenue is reported in USD, so every currency
needs a daily USD rate. This script:
  1. downloads the European Central Bank's euro foreign exchange reference rates (public, no key,
     about 30 currencies, published on working days) and converts them to USD per unit;
  2. adds a deployment's own rates for currencies the ECB does not publish, from
     ARIES_EXCHANGE_RATES_FILE or ARIES_EXCHANGE_RATES_CSV (header rate_date,currency,usd_rate);
  3. keeps the seed's existing rows for any (rate_date, currency) not replaced.
The metrics use the latest rate on or before each purchase day, so weekends and holidays are
covered. Nothing is fatal: without network the seed keeps its previous rates.

Usage: python fetch_exchange_rates.py <seed csv>
  ARIES_FX_DAYS   days of ECB history to keep (default 400)
  ARIES_FX_URL    override the ECB history URL (zip with one CSV)
"""

import csv
import io
import os
import re
import sys
import urllib.request
import zipfile
from datetime import date, timedelta

ECB_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.zip"
FIELDS = ["rate_date", "currency", "usd_rate"]
CODE = re.compile(r"^[A-Z]{3}$")


def parse_ecb(text, days=400):
    """ECB history CSV (units of currency per EUR, newest first) -> {(date, currency): usd_rate}."""
    rows = list(csv.reader(io.StringIO(text)))
    header = [h.strip() for h in rows[0]]
    if "USD" not in header:
        raise ValueError("no USD column")
    usd = header.index("USD")
    dated = [r for r in rows[1:] if r and re.match(r"^\d{4}-\d{2}-\d{2}$", r[0])]
    if not dated:
        return {}
    newest = max(date.fromisoformat(r[0]) for r in dated)
    since = newest - timedelta(days=days)
    rates = {}
    for r in dated:
        day = date.fromisoformat(r[0])
        if day < since:
            continue
        try:
            usd_per_eur = float(r[usd])
        except ValueError:
            continue
        rates[(r[0], "EUR")] = usd_per_eur
        for i, code in enumerate(header):
            if i == 0 or i >= len(r) or not CODE.match(code) or code == "USD":
                continue
            try:
                per_eur = float(r[i])
            except ValueError:  # N/A for retired currencies
                continue
            if per_eur > 0:
                rates[(r[0], code)] = usd_per_eur / per_eur
    return rates


def parse_rates(text):
    """A rates CSV (rate_date,currency,usd_rate) -> {(date, currency): usd_rate}, skipping bad rows."""
    out = {}
    reader = csv.DictReader(io.StringIO(text))
    if reader.fieldnames and [f.strip() for f in reader.fieldnames] != FIELDS:
        print(f"[fx] ignored rates: header must be {','.join(FIELDS)}", file=sys.stderr)
        return out
    for row in reader:
        try:
            day, code, rate = row["rate_date"].strip(), row["currency"].strip().upper(), float(row["usd_rate"])
            date.fromisoformat(day)
        except (ValueError, KeyError, AttributeError):
            continue
        if CODE.match(code) and rate > 0:
            out[(day, code)] = rate
    return out


def render(rates):
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(FIELDS)
    for (day, code), rate in sorted(rates.items()):
        writer.writerow([day, code, f"{rate:.10g}"])
    return out.getvalue()


def download(url):
    req = urllib.request.Request(url, headers={"User-Agent": "aries-metrics"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = resp.read()
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        return z.read(z.namelist()[0]).decode("utf-8")


def main(seed_path):
    with open(seed_path, encoding="utf-8") as f:
        rates = parse_rates(f.read())
    before = len(rates)
    try:
        ecb = parse_ecb(download(os.environ.get("ARIES_FX_URL", ECB_URL)), int(os.environ.get("ARIES_FX_DAYS", "400")))
        rates.update(ecb)
        print(f"[fx] {len(ecb)} ECB rates")
    except Exception as e:  # keep the previous rates
        print(f"[fx] ECB rates not refreshed: {e}", file=sys.stderr)
    path, inline = os.environ.get("ARIES_EXCHANGE_RATES_FILE"), os.environ.get("ARIES_EXCHANGE_RATES_CSV")
    extra = open(path, encoding="utf-8").read() if path else (inline or "")
    if extra.strip():
        own = parse_rates(extra)
        rates.update(own)
        print(f"[fx] {len(own)} deployment rates")
    with open(seed_path, "w", encoding="utf-8") as f:
        f.write(render(rates))
    print(f"[fx] {len(rates)} rates in the seed ({before} before)")


if __name__ == "__main__":
    try:
        main(sys.argv[1])
    except Exception as e:  # never stop the refresh over exchange rates
        print(f"[fx] not refreshed: {e}", file=sys.stderr)
