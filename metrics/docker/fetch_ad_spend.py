"""Fetches a deployment's ad spend from the ad networks' APIs into the ad_spend seed before a refresh.

Each refresh reads every day from ARIES_AD_SPEND_SINCE to today, so spend the networks restate
(late billing, invalid-click credits) is picked up. For each network and account read in full,
the seed's rows for that app, network and window are replaced by what the API returned; an account
that fails keeps its previous rows. The repo's example rows (app_id com.example.*) are dropped,
so a deployment's dashboards only show its own spend (ARIES_KEEP_EXAMPLE_SPEND=1 keeps them).
Nothing is fatal: an API error is logged and the refresh goes on.

Common:
  ARIES_AD_SPEND_APP_ID      the game's app_id in Aries, for accounts listed without one
  ARIES_AD_SPEND_SINCE       first day to read, YYYY-MM-DD (default: 180 days ago)

Meta (Marketing API, Insights by day, ad and country, with the campaign, ad set and ad ids):
  ARIES_META_ACCESS_TOKEN    a system user token with ads_read on the ad accounts
  ARIES_META_AD_ACCOUNTS     ad account ids, comma-separated, each optionally =app_id
                             (act_123,act_456=com.other.game)
  ARIES_META_NETWORK         network name as installs are attributed (default: facebook)
  ARIES_META_API_VERSION     default v26.0

Google Ads (Google Ads API, by day, ad group and country of the user):
  ARIES_GOOGLE_ADS_DEVELOPER_TOKEN, ARIES_GOOGLE_ADS_CLIENT_ID, ARIES_GOOGLE_ADS_CLIENT_SECRET,
  ARIES_GOOGLE_ADS_REFRESH_TOKEN   OAuth credentials of a user with access to the accounts
  ARIES_GOOGLE_ADS_CUSTOMER_IDS    customer ids, comma-separated, each optionally =app_id
  ARIES_GOOGLE_ADS_LOGIN_CUSTOMER_ID  the manager account id, when access goes through one
  ARIES_GOOGLE_ADS_NETWORK         network name as installs are attributed (default: google)
  ARIES_GOOGLE_ADS_API_VERSION     default v26
Google installs are the account's conversions: count only installs as primary conversions in
App campaigns for network CPI to mean cost per install.

Usage: python fetch_ad_spend.py <seed csv>
"""

import csv
import io
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, timedelta

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from merge_ad_spend import FIELDS, row_error  # noqa: E402

META_INSTALL_ACTIONS = ("mobile_app_install", "omni_app_install", "app_install")
META_CHUNK_DAYS = 90


def http_json(url, data=None, headers=None, timeout=60):
    """GET (or POST with a dict body: JSON, or form when headers say so) and decode the JSON reply."""
    headers = {"User-Agent": "aries-metrics", **(headers or {})}
    body = None
    if data is not None:
        if headers.get("Content-Type") == "application/x-www-form-urlencoded":
            body = urllib.parse.urlencode(data).encode()
        else:
            body = json.dumps(data).encode()
            headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=body, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", "replace")[:500]
        raise RuntimeError(f"HTTP {e.code}: {detail}") from None


def accounts(spec, default_app):
    """'act_1,act_2=com.game' -> [(account, app_id)]; accounts without an app use default_app."""
    out = []
    for part in (spec or "").split(","):
        part = part.strip()
        if not part:
            continue
        account, _, app = part.partition("=")
        app = app.strip() or default_app
        if not app:
            raise ValueError(f"account {account.strip()} has no app_id: set ARIES_AD_SPEND_APP_ID or write {account.strip()}=<app_id>")
        out.append((account.strip(), app))
    return out


def fmt(value):
    return f"{value:.6f}".rstrip("0").rstrip(".") if value else "0"


def count(value):
    return "" if value is None else f"{float(value):g}"


def windows(since, until, days):
    """Consecutive [start, end] date ranges of at most `days` days covering since..until."""
    start = since
    while start <= until:
        end = min(until, start + timedelta(days=days - 1))
        yield start, end
        start = end + timedelta(days=1)


# --- Meta -------------------------------------------------------------------------------------

def meta_row(item, app_id, network):
    installs = None
    actions = {a.get("action_type"): a.get("value") for a in item.get("actions") or []}
    for kind in META_INSTALL_ACTIONS:
        if kind in actions:
            installs = actions[kind]
            break
    country = (item.get("country") or "").upper()
    return {
        "app_id": app_id,
        "spend_date": item["date_start"],
        "network": network,
        "campaign": (item.get("campaign_name") or "").strip(),
        "adgroup": (item.get("adset_name") or "").strip(),
        "creative": (item.get("ad_name") or "").strip() or "(none)",
        "country": country if len(country) == 2 and country.isalpha() else "",
        "currency": (item.get("account_currency") or "USD").upper(),
        "spend": fmt(float(item.get("spend") or 0)),
        "impressions": count(item.get("impressions")),
        "clicks": count(item.get("inline_link_clicks")),
        "installs": count(installs),
        # Meta's ids: the Install Referrer carries the same ones, so installs match spend by ad id.
        "campaign_id": str(item.get("campaign_id") or ""),
        "adgroup_id": str(item.get("adset_id") or ""),
        "creative_id": str(item.get("ad_id") or ""),
    }


def fetch_meta(account, app_id, since, until, token, network="facebook", version="v26.0", get=None):
    get = get or http_json
    account = account if account.startswith("act_") else f"act_{account}"
    rows = []
    for start, end in windows(since, until, META_CHUNK_DAYS):
        params = {
            "level": "ad",
            "time_increment": "1",
            "breakdowns": "country",
            "time_range": json.dumps({"since": start.isoformat(), "until": end.isoformat()}),
            "fields": "date_start,campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,account_currency,spend,impressions,inline_link_clicks,actions",
            "limit": "500",
        }
        url = f"https://graph.facebook.com/{version}/{account}/insights?{urllib.parse.urlencode(params)}"
        while url:
            page = get(url, headers={"Authorization": f"Bearer {token}"})
            rows += [meta_row(item, app_id, network) for item in page.get("data", [])]
            url = (page.get("paging") or {}).get("next")
    return rows


# --- Google Ads -------------------------------------------------------------------------------

def google_token(client_id, client_secret, refresh_token, post=None):
    post = post or http_json
    reply = post("https://oauth2.googleapis.com/token", data={
        "grant_type": "refresh_token", "client_id": client_id, "client_secret": client_secret,
        "refresh_token": refresh_token,
    }, headers={"Content-Type": "application/x-www-form-urlencoded"})
    return reply["access_token"]


def google_search(customer, query, access_token, developer_token, login_customer=None, version="v26", post=None):
    post = post or http_json
    headers = {"Authorization": f"Bearer {access_token}", "developer-token": developer_token}
    if login_customer:
        headers["login-customer-id"] = login_customer.replace("-", "")
    url = f"https://googleads.googleapis.com/{version}/customers/{customer.replace('-', '')}/googleAds:searchStream"
    batches = post(url, data={"query": query}, headers=headers, timeout=120)
    return [r for batch in batches for r in batch.get("results", [])]


def google_rows(totals, by_country, countries, app_id, network):
    """Rows per day, campaign, ad group and country. Spend the user-location report does not
    place in a country (or that it misses) is kept as a row with no country, so totals match."""
    def key(r):
        return (r["segments"]["date"], r["campaign"]["name"], (r.get("adGroup") or {}).get("name", ""))

    def metrics(r):
        m = r.get("metrics") or {}
        return [int(m.get("costMicros") or 0), int(m.get("impressions") or 0), int(m.get("clicks") or 0), float(m.get("conversions") or 0)]

    def add(a, b):
        return [x + y for x, y in zip(a, b)]

    currency, total, ids = {}, {}, {}
    for r in totals:
        total[key(r)] = add(total.get(key(r), [0, 0, 0, 0.0]), metrics(r))
        currency[key(r)] = (r.get("customer") or {}).get("currencyCode", "USD")
        ids[key(r)] = (str(r["campaign"].get("id") or ""), str((r.get("adGroup") or {}).get("id") or ""))
    placed = {}
    for r in by_country:
        code = countries.get(str((r.get("userLocationView") or {}).get("countryCriterionId", "")), "")
        k = key(r) + (code,)
        placed[k] = add(placed.get(k, [0, 0, 0, 0.0]), metrics(r))
    rest = dict(total)
    for k, m in placed.items():
        if k[:3] in rest:
            rest[k[:3]] = [x - y for x, y in zip(rest[k[:3]], m)]
    for k, m in rest.items():
        if m[0] > 0 or m[1] > 0:
            placed[k + ("",)] = add(placed.get(k + ("",), [0, 0, 0, 0.0]), m)
    out = []
    for (day, campaign, adgroup, country), m in sorted(placed.items()):
        if m[0] <= 0 and m[1] <= 0 and m[3] <= 0:
            continue
        out.append({
            "app_id": app_id, "spend_date": day, "network": network, "campaign": campaign.strip(),
            "adgroup": adgroup.strip(), "creative": "(none)", "country": country,
            "currency": currency.get((day, campaign, adgroup), "USD").upper(),
            "spend": fmt(max(m[0], 0) / 1e6), "impressions": count(max(m[1], 0)),
            "clicks": count(max(m[2], 0)), "installs": count(round(max(m[3], 0.0), 6)),
            "campaign_id": ids.get((day, campaign, adgroup), ("", ""))[0],
            "adgroup_id": ids.get((day, campaign, adgroup), ("", ""))[1], "creative_id": "",
        })
    return out


def fetch_google(customer, app_id, since, until, creds, network="google", version="v26", post=None):
    access = google_token(creds["client_id"], creds["client_secret"], creds["refresh_token"], post=post)
    search = lambda q: google_search(customer, q, access, creds["developer_token"], creds.get("login_customer_id"), version, post)
    between = f"segments.date BETWEEN '{since.isoformat()}' AND '{until.isoformat()}'"
    metrics = "metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions"
    totals = search(f"SELECT segments.date, campaign.id, campaign.name, ad_group.id, ad_group.name, customer.currency_code, {metrics} FROM ad_group WHERE {between}")
    try:
        by_country = search(f"SELECT segments.date, campaign.name, ad_group.name, user_location_view.country_criterion_id, {metrics} FROM user_location_view WHERE {between}")
        geo = search("SELECT geo_target_constant.id, geo_target_constant.country_code FROM geo_target_constant WHERE geo_target_constant.target_type = 'Country'")
        countries = {str(g["geoTargetConstant"]["id"]): g["geoTargetConstant"].get("countryCode", "") for g in geo}
    except Exception as e:  # spend without countries is better than no spend
        print(f"[ad_spend] google {customer}: no country split ({e})", file=sys.stderr)
        by_country, countries = [], {}
    return google_rows(totals, by_country, countries, app_id, network)


# --- Seed -------------------------------------------------------------------------------------

def replace_window(seed_text, fetched, app_id, network, since, until, keep_examples=False):
    """The seed with the rows of (app_id, network) between since and until replaced by `fetched`,
    and the example rows dropped unless keep_examples. Returns (csv text, rows written, skipped)."""
    lo, hi = since.isoformat(), until.isoformat()
    kept = [r for r in csv.DictReader(io.StringIO(seed_text))
            if (keep_examples or not r["app_id"].startswith("com.example."))
            and not (r["app_id"] == app_id and r["network"] == network and lo <= r["spend_date"] <= hi)]
    good, skipped = [], 0
    for r in fetched:
        error = row_error(r)
        if error:
            print(f"[ad_spend] {r['spend_date']} {r['network']}/{r['campaign']} skipped: {error}", file=sys.stderr)
            skipped += 1
        else:
            good.append(r)
    return render(kept + good), len(good), skipped


def render(rows):
    out = io.StringIO()
    writer = csv.DictWriter(out, fieldnames=FIELDS, lineterminator="\n")
    writer.writeheader()
    for r in sorted(rows, key=lambda r: tuple(r.get(k, "") for k in ("app_id", "spend_date", "network", "campaign", "adgroup", "creative", "country"))):
        writer.writerow({k: r.get(k, "") for k in FIELDS})
    return out.getvalue()


def sources(env):
    """[(label, network, app_id, fetch(since, until))] for every configured account."""
    app = env.get("ARIES_AD_SPEND_APP_ID", "").strip()
    out = []
    token = env.get("ARIES_META_ACCESS_TOKEN", "").strip()
    if token:
        network = env.get("ARIES_META_NETWORK", "facebook").strip().lower()
        version = env.get("ARIES_META_API_VERSION", "v26.0").strip()
        for account, app_id in accounts(env.get("ARIES_META_AD_ACCOUNTS"), app):
            out.append((f"meta {account}", network, app_id,
                        lambda s, u, a=account, p=app_id: fetch_meta(a, p, s, u, token, network, version)))
    creds = {k: env.get(f"ARIES_GOOGLE_ADS_{k.upper()}", "").strip()
             for k in ("developer_token", "client_id", "client_secret", "refresh_token", "login_customer_id")}
    if all(creds[k] for k in ("developer_token", "client_id", "client_secret", "refresh_token")):
        network = env.get("ARIES_GOOGLE_ADS_NETWORK", "google").strip().lower()
        version = env.get("ARIES_GOOGLE_ADS_API_VERSION", "v26").strip()
        for customer, app_id in accounts(env.get("ARIES_GOOGLE_ADS_CUSTOMER_IDS"), app):
            out.append((f"google {customer}", network, app_id,
                        lambda s, u, c=customer, p=app_id: fetch_google(c, p, s, u, creds, network, version)))
    return out


def main(seed_path, env=os.environ, today=None):
    today = today or date.today()
    since = date.fromisoformat(env["ARIES_AD_SPEND_SINCE"]) if env.get("ARIES_AD_SPEND_SINCE") else today - timedelta(days=180)
    keep = env.get("ARIES_KEEP_EXAMPLE_SPEND") == "1"
    with open(seed_path, encoding="utf-8") as f:
        seed = f.read()
    seed, _, _ = replace_window(seed, [], "", "", today, today, keep_examples=keep)
    for label, network, app_id, fetch in sources(env):
        try:
            rows = fetch(since, today)
        except Exception as e:  # keep this account's previous rows
            print(f"[ad_spend] {label}: not fetched: {e}", file=sys.stderr)
            continue
        seed, written, skipped = replace_window(seed, rows, app_id, network, since, today, keep_examples=keep)
        print(f"[ad_spend] {label}: {written} rows {since}..{today}" + (f", {skipped} invalid" if skipped else ""))
    with open(seed_path, "w", encoding="utf-8") as f:
        f.write(seed)


if __name__ == "__main__":
    try:
        main(sys.argv[1])
    except Exception as e:  # never stop the refresh over ad spend
        print(f"[ad_spend] not fetched: {e}", file=sys.stderr)
