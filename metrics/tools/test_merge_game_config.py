"""Unit tests for docker/merge_game_config.py (run: python tools/test_merge_game_config.py)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "docker"))
import merge_game_config as m  # noqa: E402

HEADER = ",".join(m.FIELDS) + "\n"
LEGACY = ",".join(m.LEGACY_FIELDS) + "\n"
SEED = HEADER + "com.example.idle,5,stage,,,,,,,,,,,,\n"
DVB = (HEADER + 'com.example.game,5,level,power_level;equipped_count,"entry_type=sweep;resumed=true",campaign_id,'
       'custom.reward_claim,success=1,custom.ad_show,custom.ad_failure,custom.game_error,custom.referrer_status,0.4,0.1.0;1.0,2.3.0\n')


def test_adds_a_game_and_keeps_the_seed():
    out, added, skipped = m.merge(SEED, DVB)
    assert (added, skipped) == (1, 0)
    assert "com.example.idle,5,stage,,,,,,,,,,,," in out
    assert ("com.example.game,5,level,power_level;equipped_count,entry_type=sweep;resumed=true,campaign_id,"
            "custom.reward_claim,success=1,custom.ad_show,custom.ad_failure,custom.game_error,custom.referrer_status,0.4,0.1.0;1.0,2.3.0") in out


def test_accepts_older_headers():
    out, added, skipped = m.merge(SEED, LEGACY + "com.example.game,5,level,,,,custom.reward_claim,success=1\n")
    assert (added, skipped) == (1, 0)
    assert "com.example.game,5,level,,,,custom.reward_claim,success=1,,,,,,," in out
    ten = ",".join(m.FIELDS[:10]) + "\n"
    out, added, skipped = m.merge(SEED, ten + "com.example.game,5,level,,,,,,custom.ad_show,custom.ad_failure\n")
    assert (added, skipped) == (1, 0)
    assert "com.example.game,5,level,,,,,,custom.ad_show,custom.ad_failure,,,,," in out
    eleven = ",".join(m.FIELDS[:11]) + "\n"
    out, added, skipped = m.merge(SEED, eleven + "com.example.game,5,level,,,,,,,,custom.game_error\n")
    assert (added, skipped) == (1, 0) and "com.example.game,5,level,,,,,,,,custom.game_error,,,," in out
    twelve = ",".join(m.FIELDS[:12]) + "\n"
    out, added, skipped = m.merge(SEED, twelve + "com.example.game,5,level,,,,,,,,,custom.referrer_status\n")
    assert (added, skipped) == (1, 0) and "com.example.game,5,level,,,,,,,,,custom.referrer_status,,," in out
    thirteen = ",".join(m.FIELDS[:13]) + "\n"
    out, added, skipped = m.merge(SEED, thirteen + "com.example.game,5,level,,,,,,,,,,0.4\n")
    assert (added, skipped) == (1, 0) and "com.example.game,5,level,,,,,,,,,,0.4,," in out


def test_replaces_by_app_id():
    out, _, _ = m.merge(SEED, HEADER + "com.example.idle,3,level,,,,,,,,,,,,\n")
    assert "com.example.idle,3,level,,,,,,,,,,,," in out and "com.example.idle,5" not in out


def test_skips_invalid_rows():
    bad = (HEADER
           + "com.a,0,level,,,,,,,,,,,,\n"
           + "com.b,5,Level,,,,,,,,,,,,\n"
           + "com.c,5,level,,sweep,,,,,,,,,,\n"
           + "com.d,5,level,,a=b;c,,,,,,,,,,\n"
           + "com.e,5,level,,,,Bad Event,,,,,,,,\n"
           + "com.f,5,level,,,,,,,ad failure,,,,,\n"
           + "com.g,5,level,a;b;c,,,,,,,,,,,\n"
           + "com.h,5,level,,,,,,,,game error,,,,\n"
           + "com.i,5,level,,,,,,,,,referrer status,,,\n"
           + "com.j,5,level,,,,,,,,,,0,,\n"
           + "com.k,5,level,,,,,,,,,,1.5,,\n"
           + "com.l,5,level,,,,,,,,,,half,,\n"
           + "com.m,5,level,,,,,,,,,,,0.1.0;bad version,\n"
           + "com.n,5,level,,,,,,,,,,,,v2\n"
           + "com.o,5,level,,,,,,,,,,,,2.0.0-beta\n")
    out, added, skipped = m.merge(SEED, bad)
    assert (added, skipped) == (0, 15)
    assert out.count("\n") == 2


def test_merged_seed_loads_as_csv():
    import csv, io
    out, _, _ = m.merge(SEED, DVB)
    rows = list(csv.DictReader(io.StringIO(out)))
    by_app = {r["app_id"]: r for r in rows}
    assert by_app["com.example.game"]["pacing_exclude"] == "entry_type=sweep;resumed=true"
    assert by_app["com.example.game"]["segment_key"] == "power_level;equipped_count"
    assert by_app["com.example.game"]["telemetry_gap_ratio"] == "0.4"
    assert by_app["com.example.game"]["fallback_versions"] == "0.1.0;1.0"
    assert by_app["com.example.game"]["min_version"] == "2.3.0"


def test_wrong_header_changes_nothing():
    out, added, _ = m.merge(SEED, "app_id,stall_attempts\ncom.x,5\n")
    assert out == SEED and added == 0


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok  ", name)
