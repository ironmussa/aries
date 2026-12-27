"""Unit tests for docker/fetch_ad_spend.py, offline (run: python tools/test_fetch_ad_spend.py)."""
import csv
import io
import sys
import tempfile
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "docker"))
import fetch_ad_spend as f  # noqa: E402
import merge_ad_spend as m  # noqa: E402

HEADER = ",".join(m.FIELDS) + "\n"
APP = "com.studio.game"


def rows(text):
    return list(csv.DictReader(io.StringIO(text)))


def meta_item(day, ad, country, spend, installs=None, **extra):
    item = {"date_start": day, "date_stop": day, "campaign_id": "1201", "campaign_name": "Launch BR", "adset_id": "1202",
            "adset_name": "Broad", "ad_id": "1203", "ad_name": ad,
            "country": country, "account_currency": "BRL", "spend": spend, "impressions": "1000", **extra}
    if installs is not None:
        item["actions"] = [{"action_type": "link_click", "value": "40"}, {"action_type": "mobile_app_install", "value": installs}]
    return item


def test_meta_pages_and_windows():
    calls = []

    def get(url, headers=None):
        calls.append(url)
        assert headers == {"Authorization": "Bearer tok"} and "access_token" not in url
        if "after=2" in url:
            return {"data": [meta_item("2026-12-17", "Video B", "MX", "3.5")]}
        if "2026-12-17" in url:  # the second 90-day window
            return {"data": [meta_item("2026-12-16", "Video A", "BR", "12.30", installs="7", inline_link_clicks="55")],
                    "paging": {"next": "https://graph.facebook.com/v26.0/act_1/insights?after=2"}}
        return {"data": []}

    out = f.fetch_meta("1", APP, date(2026, 9, 1), date(2026, 12, 17), "tok", get=get)
    assert len(calls) == 3 and "/act_1/insights" in calls[0] and "breakdowns=country" in calls[0]
    assert out[0] == {"app_id": APP, "spend_date": "2026-12-16", "network": "facebook", "campaign": "Launch BR",
                      "adgroup": "Broad", "creative": "Video A", "country": "BR", "currency": "BRL", "spend": "12.3",
                      "impressions": "1000", "clicks": "55", "installs": "7",
                      "campaign_id": "1201", "adgroup_id": "1202", "creative_id": "1203"}
    assert "ad_id" in calls[0] and "adset_id" in calls[0]
    assert out[1]["installs"] == "" and out[1]["clicks"] == "" and out[1]["country"] == "MX"


def test_meta_unknown_country_is_empty():
    assert f.meta_row(meta_item("2026-12-16", "A", "unknown", "1"), APP, "facebook")["country"] == ""


def test_windows_cover_the_range_without_overlap():
    w = list(f.windows(date(2026, 1, 1), date(2026, 12, 31), 90))
    assert w[0] == (date(2026, 1, 1), date(2026, 3, 31)) and w[-1][1] == date(2026, 12, 31)
    assert all((b[0] - a[1]).days == 1 for a, b in zip(w, w[1:]))


def g(day, campaign, adgroup, cost, impr, clicks, conv, country=None):
    r = {"segments": {"date": day}, "campaign": {"id": "71", "name": campaign}, "adGroup": {"id": "72", "name": adgroup},
         "metrics": {"costMicros": str(cost), "impressions": str(impr), "clicks": str(clicks), "conversions": conv}}
    if country is None:
        r["customer"] = {"currencyCode": "MXN"}
    else:
        r["userLocationView"] = {"countryCriterionId": country}
    return r


def test_google_splits_by_country_and_keeps_unplaced_spend():
    totals = [g("2026-12-16", "App MX", "G1", 10_000_000, 900, 30, 5.0)]
    by_country = [g("2026-12-16", "App MX", "G1", 6_000_000, 500, 20, 3.0, "2484"),
                  g("2026-12-16", "App MX", "G1", 1_500_000, 100, 2, 1.0, "2484"),
                  g("2026-12-16", "App MX", "G1", 2_000_000, 200, 5, 1.0, "2840")]
    out = f.google_rows(totals, by_country, {"2484": "MX", "2840": "US"}, APP, "google")
    by = {r["country"]: r for r in out}
    assert set(by) == {"MX", "US", ""}
    assert by["MX"]["spend"] == "7.5" and by["MX"]["impressions"] == "600" and by["MX"]["installs"] == "4"
    assert by[""]["spend"] == "0.5" and by[""]["impressions"] == "100" and by[""]["currency"] == "MXN"
    assert {(r["campaign_id"], r["adgroup_id"], r["creative_id"]) for r in out} == {("71", "72", "")}
    assert abs(sum(float(r["spend"]) for r in out) - 10.0) < 1e-9


def test_google_without_country_report_keeps_totals():
    out = f.google_rows([g("2026-12-16", "App MX", "G1", 2_500_000, 10, 1, 0.0)], [], {}, APP, "google")
    assert [(r["country"], r["spend"], r["creative"]) for r in out] == [("", "2.5", "(none)")]


def test_google_fetch_requests():
    seen = []

    def post(url, data=None, headers=None, timeout=60):
        seen.append((url, data, headers))
        if "oauth2" in url:
            assert data["grant_type"] == "refresh_token"
            return {"access_token": "at"}
        assert headers["developer-token"] == "dev" and headers["login-customer-id"] == "9998887777"
        assert "/v26/customers/1234567890/googleAds:searchStream" in url
        q = data["query"]
        if "FROM ad_group" in q:
            assert "BETWEEN '2026-12-01' AND '2026-12-17'" in q and "campaign.id" in q and "ad_group.id" in q
            return [{"results": [g("2026-12-16", "App MX", "G1", 1_000_000, 10, 1, 1.0)]}]
        if "FROM user_location_view" in q:
            return [{"results": [g("2026-12-16", "App MX", "G1", 1_000_000, 10, 1, 1.0, "2484")]}]
        return [{"results": [{"geoTargetConstant": {"id": "2484", "countryCode": "MX"}}]}]

    creds = {"developer_token": "dev", "client_id": "c", "client_secret": "s", "refresh_token": "r", "login_customer_id": "999-888-7777"}
    out = f.fetch_google("123-456-7890", APP, date(2026, 12, 1), date(2026, 12, 17), creds, post=post)
    assert [(r["country"], r["spend"]) for r in out] == [("MX", "1")]
    assert len(seen) == 4


def test_accounts_need_an_app():
    assert f.accounts("act_1, act_2=com.other", APP) == [("act_1", APP), ("act_2", "com.other")]
    try:
        f.accounts("act_1", "")
    except ValueError as e:
        assert "ARIES_AD_SPEND_APP_ID" in str(e)
    else:
        raise AssertionError("expected an error")


def test_replace_window_drops_examples_and_restated_rows():
    seed = HEADER + (
        "com.example.idle,2026-11-01,google,launch_us,,(none),US,USD,10,,,\n"
        f"{APP},2026-11-30,facebook,old,,(none),BR,USD,5,,,\n"
        f"{APP},2026-12-16,facebook,gone,,(none),BR,USD,9,,,\n"
        f"{APP},2026-12-16,google,keep,,(none),BR,USD,4,,,\n")
    new = [{"app_id": APP, "spend_date": "2026-12-16", "network": "facebook", "campaign": "Launch", "adgroup": "",
            "creative": "A", "country": "BR", "currency": "BRL", "spend": "12", "impressions": "", "clicks": "", "installs": ""},
           {"app_id": APP, "spend_date": "2026-12-16", "network": "facebook", "campaign": "", "adgroup": "",
            "creative": "A", "country": "BR", "currency": "BRL", "spend": "1", "impressions": "", "clicks": "", "installs": ""}]
    out, written, skipped = f.replace_window(seed, new, APP, "facebook", date(2026, 12, 1), date(2026, 12, 17))
    campaigns = [r["campaign"] for r in rows(out)]
    assert (written, skipped) == (1, 1)
    assert campaigns == ["old", "Launch", "keep"]
    kept, _, _ = f.replace_window(seed, [], APP, "facebook", date(2026, 12, 1), date(2026, 12, 1), keep_examples=True)
    assert "com.example.idle" in kept


def test_main_without_credentials_only_drops_examples_and_survives_api_errors():
    with tempfile.TemporaryDirectory() as d:
        seed = Path(d) / "ad_spend.csv"
        seed.write_text(HEADER + "com.example.idle,2026-11-01,google,launch_us,,(none),US,USD,10,,,\n"
                        f"{APP},2026-12-16,facebook,c,,(none),BR,USD,3,,,\n")
        f.main(str(seed), env={}, today=date(2026, 12, 18))
        assert [r["app_id"] for r in rows(seed.read_text())] == [APP]
        # A failing account keeps its rows.
        def fail(*args, **kwargs):
            raise RuntimeError("HTTP 400: invalid token")
        f.http_json, real = fail, f.http_json
        try:
            f.main(str(seed), env={"ARIES_META_ACCESS_TOKEN": "x", "ARIES_META_AD_ACCOUNTS": "act_1", "ARIES_AD_SPEND_APP_ID": APP},
                   today=date(2026, 12, 18))
        finally:
            f.http_json = real
        assert [r["campaign"] for r in rows(seed.read_text())] == ["c"]


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for t in tests:
        t()
        print(f"ok   {t.__name__}")
    print(f"{len(tests)} passed")
