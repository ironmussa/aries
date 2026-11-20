"""Unit tests for docker/merge_catalog.py (run: python -m pytest tools/test_merge_catalog.py, or python tools/test_merge_catalog.py)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "docker"))
import merge_catalog as m  # noqa: E402

SEED = "app_id,kind,code,display_name\ncom.example.idle,item,gun_t4,Shotgun T4\n"


def test_adds_and_replaces_by_key():
    extra = "app_id,kind,code,display_name\ncom.game,product,dia_0,240 Diamonds\ncom.example.idle,item,gun_t4,Heavy Shotgun\n"
    out, added, skipped = m.merge(SEED, extra)
    assert (added, skipped) == (2, 0)
    assert "com.game,product,dia_0,240 Diamonds" in out
    assert "Heavy Shotgun" in out and "Shotgun T4" not in out


def test_skips_invalid_rows_and_keeps_the_rest():
    extra = "app_id,kind,code,display_name\ncom.game,weapon,g1,Gun\ncom.game,item,,Empty\ncom.game,item,g2,Rifle\n"
    out, added, skipped = m.merge(SEED, extra)
    assert (added, skipped) == (1, 2)
    assert "com.game,item,g2,Rifle" in out


def test_wrong_header_changes_nothing():
    out, added, _ = m.merge(SEED, "id,name\nx,y\n")
    assert out == SEED and added == 0


def test_quotes_names_with_commas():
    out, _, _ = m.merge(SEED, 'app_id,kind,code,display_name\ncom.game,product,dia_2,"1,500 Diamonds"\n')
    assert 'com.game,product,dia_2,"1,500 Diamonds"' in out


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok  ", name)
