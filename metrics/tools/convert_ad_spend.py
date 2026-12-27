"""Converts an ad network's spend export into the Aries ad_spend format (seeds/ad_spend.csv).

Supported exports, in English or Spanish:
  meta        Meta Ads Manager, exported with a daily breakdown (Day). Columns used: day, campaign
              name, ad set name, ad name, country, amount spent (with its currency), impressions,
              link clicks, app installs.
  google_ads  Google Ads report with Day as a segment. Columns used: day, campaign, ad group,
              country/territory, currency code, cost, impressions, clicks, installs (or conversions).
Missing optional columns are left empty. The output network name is how installs from that
network are attributed in Aries (install_attribution.network); check it against the installs
dashboard and override it with --attribution-network if it differs.

Usage:
  python tools/convert_ad_spend.py --network meta --app com.example.game export.csv > spend.csv
"""

import argparse
import csv
import io
import re
import sys
from datetime import datetime

FIELDS = ["app_id", "spend_date", "network", "campaign", "adgroup", "creative", "country", "currency",
          "spend", "impressions", "clicks", "installs", "campaign_id", "adgroup_id", "creative_id"]

# Header aliases per field, lower-cased, English and Spanish exports.
ALIASES = {
    "meta": {
        "day": ["day", "día", "dia", "reporting starts", "inicio del informe"],
        "campaign": ["campaign name", "nombre de la campaña"],
        "adgroup": ["ad set name", "nombre del conjunto de anuncios"],
        "creative": ["ad name", "nombre del anuncio"],
        "country": ["country", "país", "pais"],
        "currency": ["currency", "divisa", "moneda"],
        "spend": ["amount spent", "importe gastado"],
        "impressions": ["impressions", "impresiones"],
        "clicks": ["link clicks", "clics en el enlace", "clicks (all)", "clics (todos)"],
        "installs": ["app installs", "mobile app installs", "instalaciones de la app", "instalaciones de la aplicación"],
        "campaign_id": ["campaign id", "identificador de la campaña"],
        "adgroup_id": ["ad set id", "identificador del conjunto de anuncios"],
        "creative_id": ["ad id", "identificador del anuncio"],
    },
    "google_ads": {
        "day": ["day", "día", "dia"],
        "campaign": ["campaign", "campaña"],
        "adgroup": ["ad group", "grupo de anuncios"],
        "creative": ["ad", "anuncio"],
        "country": ["country/territory (user location)", "country/territory", "país/territorio (ubicación del usuario)", "país/territorio"],
        "currency": ["currency code", "código de moneda", "currency", "moneda"],
        "spend": ["cost", "costo", "coste"],
        "impressions": ["impr.", "impressions", "impresiones"],
        "clicks": ["clicks", "clics"],
        "installs": ["installs", "instalaciones", "conversions", "conversiones"],
        "campaign_id": ["campaign id", "id de campaña"],
        "adgroup_id": ["ad group id", "id del grupo de anuncios"],
        "creative_id": ["ad id", "id del anuncio"],
    },
}
REQUIRED = ["day", "campaign", "spend"]
DEFAULT_NETWORK = {"meta": "facebook", "google_ads": "google"}
COUNTRIES = {
    "argentina": "AR", "bolivia": "BO", "brazil": "BR", "brasil": "BR", "canada": "CA", "canadá": "CA",
    "chile": "CL", "colombia": "CO", "costa rica": "CR", "dominican republic": "DO", "república dominicana": "DO",
    "ecuador": "EC", "el salvador": "SV", "france": "FR", "francia": "FR", "germany": "DE", "alemania": "DE",
    "guatemala": "GT", "honduras": "HN", "india": "IN", "indonesia": "ID", "italy": "IT", "italia": "IT",
    "japan": "JP", "japón": "JP", "mexico": "MX", "méxico": "MX", "nicaragua": "NI", "panama": "PA",
    "panamá": "PA", "paraguay": "PY", "peru": "PE", "perú": "PE", "philippines": "PH", "filipinas": "PH",
    "portugal": "PT", "puerto rico": "PR", "spain": "ES", "españa": "ES", "united kingdom": "GB",
    "reino unido": "GB", "united states": "US", "estados unidos": "US", "uruguay": "UY", "venezuela": "VE",
}


def number(text, count=False):
    """Parses 1,234.56 / 1.234,56 / 1234 / '--' into a float (None when empty). Counts (impressions,
    clicks, installs) are whole numbers, so 10.000 is ten thousand there."""
    t = re.sub(r"[^\d,.\-]", "", (text or "").strip())
    if not t or t in ("-", "--"):
        return None
    if count and re.match(r"^\d{1,3}([.,]\d{3})+$", t):
        return float(re.sub(r"[.,]", "", t))
    if "," in t and "." in t:
        t = t.replace(".", "").replace(",", ".") if t.rfind(",") > t.rfind(".") else t.replace(",", "")
    elif "," in t:
        t = t.replace(",", ".") if len(t.split(",")[-1]) != 3 else t.replace(",", "")
    return float(t)


def day(text):
    text = (text or "").strip()
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%m/%d/%Y", "%d.%m.%Y", "%b %d, %Y"):
        try:
            return datetime.strptime(text, fmt).date().isoformat()
        except ValueError:
            continue
    raise ValueError(f"unrecognized date: {text!r}")


def country(text):
    text = (text or "").strip()
    if re.match(r"^[A-Za-z]{2}$", text):
        return text.upper()
    return COUNTRIES.get(text.lower(), "")


def find_header(rows, network):
    """Google Ads exports start with title lines: the header is the first row naming a day and a campaign."""
    days, campaigns = ALIASES[network]["day"], ALIASES[network]["campaign"]
    for i, row in enumerate(rows):
        cells = [c.strip().lower() for c in row]
        if any(c in days for c in cells) and any(c in campaigns for c in cells):
            return i
    raise ValueError("no header row with a day and a campaign column; export with a daily breakdown")


def column(header, aliases):
    """Index of the first header cell that equals an alias, or starts with it (for "Amount spent (USD)")."""
    cells = [c.strip().lower() for c in header]
    for alias in aliases:
        if alias in cells:
            return cells.index(alias)
    for alias in aliases:
        for i, c in enumerate(cells):
            if c.startswith(alias + " (") or c.startswith(alias + "("):
                return i
    return None


def convert(text, network, app_id, attribution_network=None, default_currency="USD"):
    rows = list(csv.reader(io.StringIO(text.lstrip("﻿"))))
    h = find_header(rows, network)
    header = rows[h]
    cols = {f: column(header, aliases) for f, aliases in ALIASES[network].items()}
    missing = [f for f in REQUIRED if cols[f] is None]
    if missing:
        raise ValueError(f"missing columns: {', '.join(missing)}")
    spend_header = header[cols["spend"]]
    currency_in_header = re.search(r"\(([A-Z]{3})\)", spend_header)
    out = io.StringIO()
    writer = csv.DictWriter(out, fieldnames=FIELDS, lineterminator="\n")
    writer.writeheader()
    written = skipped = 0
    for row in rows[h + 1:]:
        get = lambda f: row[cols[f]] if cols[f] is not None and cols[f] < len(row) else ""
        if not any(c.strip() for c in row) or get("day").strip().lower().startswith(("total", "--")):
            continue
        try:
            spend = number(get("spend"))
            record = {
                "app_id": app_id,
                "spend_date": day(get("day")),
                "network": attribution_network or DEFAULT_NETWORK[network],
                "campaign": get("campaign").strip(),
                "adgroup": get("adgroup").strip(),
                "creative": get("creative").strip() or "(none)",
                "country": country(get("country")),
                "currency": (get("currency").strip().upper() or (currency_in_header.group(1) if currency_in_header else default_currency)),
                "spend": f"{spend or 0:.6f}".rstrip("0").rstrip("."),
            }
            for f in ("campaign_id", "adgroup_id", "creative_id"):
                record[f] = get(f).strip()
            for f in ("impressions", "clicks", "installs"):
                v = number(get(f), count=True)
                record[f] = "" if v is None else f"{v:g}"
        except ValueError as e:
            print(f"skipped row {row}: {e}", file=sys.stderr)
            skipped += 1
            continue
        if not record["campaign"]:
            skipped += 1
            continue
        writer.writerow(record)
        written += 1
    return out.getvalue(), written, skipped


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--network", required=True, choices=sorted(ALIASES))
    parser.add_argument("--app", required=True, help="the game's app_id in Aries")
    parser.add_argument("--attribution-network", help="network name as installs are attributed (default: facebook for meta, google for google_ads)")
    parser.add_argument("--currency", default="USD", help="currency when the export does not state it")
    parser.add_argument("export")
    args = parser.parse_args()
    with open(args.export, encoding="utf-8-sig") as f:
        text = f.read()
    result, written, skipped = convert(text, args.network, args.app, args.attribution_network, args.currency)
    sys.stdout.write(result)
    print(f"{written} rows converted" + (f", {skipped} skipped" if skipped else ""), file=sys.stderr)


if __name__ == "__main__":
    main()
