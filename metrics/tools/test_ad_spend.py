"""Unit tests for tools/convert_ad_spend.py and docker/merge_ad_spend.py (run: python tools/test_ad_spend.py)."""
import csv
import io
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "docker"))
sys.path.insert(0, str(ROOT / "tools"))
import convert_ad_spend as c  # noqa: E402
import merge_ad_spend as m  # noqa: E402

META_EN = """Day,Campaign ID,Campaign name,Ad set name,Ad ID,Ad name,Country,Amount spent (USD),Impressions,Link clicks,App installs
2026-12-01,1201,Launch BR,Broad,1203,Video A,BR,"1,234.50","10,000",120,45
2026-12-01,1201,Launch BR,Broad,1204,Video B,MX,10.00,800,,3
"""
META_ES = """Día,Nombre de la campaña,Nombre del conjunto de anuncios,Nombre del anuncio,País,Importe gastado (BRL),Impresiones,Clics en el enlace,Instalaciones de la app
01/12/2026,Lanzamiento,Amplio,Video A,BR,"1.234,50",10.000,120,45
"""
GOOGLE_EN = """Campaign report
"December 1, 2026 - December 2, 2026"
Day,Campaign,Ad group,Country/Territory (User location),Currency code,Cost,Impr.,Clicks,Installs
2026-12-01,App - BR,Group 1,Brazil,USD,25.40,"3,210",88,12.00
2026-12-02,App - BR,Group 1,Mexico,USD,--,0,0,0
Total: Account,,,,,25.40,"3,210",88,12.00
"""


def rows(text):
    return list(csv.DictReader(io.StringIO(text)))


def test_meta_english_export():
    out, written, skipped = c.convert(META_EN, "meta", "com.example.game")
    r = rows(out)
    assert (written, skipped) == (2, 0)
    assert r[0] == {"app_id": "com.example.game", "spend_date": "2026-12-01", "network": "facebook", "campaign": "Launch BR",
                    "adgroup": "Broad", "creative": "Video A", "country": "BR", "currency": "USD", "spend": "1234.5",
                    "impressions": "10000", "clicks": "120", "installs": "45",
                    "campaign_id": "1201", "adgroup_id": "", "creative_id": "1203"}
    assert r[1]["clicks"] == "" and r[1]["country"] == "MX"


def test_meta_spanish_export_with_decimal_comma_and_currency_in_header():
    r = rows(c.convert(META_ES, "meta", "com.example.game")[0])
    assert r[0]["spend_date"] == "2026-12-01" and r[0]["currency"] == "BRL" and r[0]["spend"] == "1234.5"
    assert r[0]["impressions"] == "10000" and r[0]["campaign"] == "Lanzamiento"


def test_google_ads_export_skips_title_and_total_lines():
    out, written, _ = c.convert(GOOGLE_EN, "google_ads", "com.example.game", attribution_network="google-play")
    r = rows(out)
    assert written == 2
    assert r[0]["network"] == "google-play" and r[0]["country"] == "BR" and r[0]["spend"] == "25.4" and r[0]["installs"] == "12"
    assert r[1]["spend"] == "0" and r[1]["country"] == "MX"


def test_converted_rows_pass_the_merge_validation():
    for text, network in ((META_EN, "meta"), (META_ES, "meta"), (GOOGLE_EN, "google_ads")):
        out = c.convert(text, network, "com.example.game")[0]
        _, added, skipped = m.merge(",".join(m.FIELDS) + "\n", out)
        assert skipped == 0 and added > 0


def test_missing_required_column_is_reported():
    try:
        c.convert("Day,Campaign name,Impressions\n2026-12-01,X,1\n", "meta", "com.example.game")
    except ValueError as e:
        assert "spend" in str(e)
    else:
        raise AssertionError("expected an error")


def test_merge_accepts_the_header_without_ids():
    legacy = ",".join(m.LEGACY_FIELDS) + "\n"
    out, added, skipped = m.merge(",".join(m.FIELDS) + "\n", legacy + "com.a,2026-12-01,google,c1,,,BR,USD,12,,,\n")
    assert (added, skipped) == (1, 0)
    assert rows(out)[0]["creative"] == "(none)" and rows(out)[0]["creative_id"] == ""
    out, added, _ = m.merge(out, ",".join(m.FIELDS) + "\n" + "com.a,2026-12-01,facebook,c1,,Ad,BR,USD,1,,,,11,12,13\n")
    assert added == 1 and [r["creative_id"] for r in rows(out)] == ["13", ""]


def test_merge_replaces_by_key_and_skips_bad_rows():
    header = ",".join(m.FIELDS) + "\n"
    seed = header + "com.a,2026-12-01,google,c1,,(none),BR,USD,10,,,\n"
    extra = header + "com.a,2026-12-01,google,c1,,(none),BR,USD,12,,,\ncom.a,2026-13-01,google,c1,,,BR,USD,1,,,\ncom.a,2026-12-01,google,c2,,,BR,usd,1,,,\n"
    out, added, skipped = m.merge(seed, extra)
    assert (added, skipped) == (1, 2)
    assert "com.a,2026-12-01,google,c1,,(none),BR,USD,12" in out and ",10," not in out


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok  ", name)
