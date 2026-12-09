"""Unit tests for docker/merge_campaign.py (run: python tools/test_merge_campaign.py)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "docker"))
import merge_campaign as m  # noqa: E402

HEADER = ",".join(m.FIELDS) + "\n"
SEED = HEADER + "com.example.journey,1,shown,custom.campaign_shown,,,,\n"
DVB = (HEADER
       + "com.sixtysevenbits.duckvsbread,1,shown,custom.campaign_shown,,,,\n"
       + "com.sixtysevenbits.duckvsbread,2,goal_completed,custom.crystal_rush_goal_complete,,,,value\n")


def test_adds_a_game_and_keeps_others():
    out, added, skipped = m.merge(SEED, DVB)
    assert (added, skipped) == (1, 0)
    assert "com.example.journey,1,shown" in out
    assert "custom.crystal_rush_goal_complete,,,,value" in out


def test_replaces_a_game_whole():
    out, _, _ = m.merge(SEED, HEADER + "com.example.journey,1,opened,custom.campaign_open,,,,\n")
    assert "custom.campaign_shown" not in out and "custom.campaign_open" in out


def test_skips_a_game_with_a_gap_or_bad_row():
    gap = HEADER + "com.example.journey,2,opened,custom.campaign_open,,,,\n"
    out, added, skipped = m.merge(SEED, gap)
    assert (added, skipped) == (0, 1) and "custom.campaign_shown" in out
    bad = HEADER + "com.x,1,shown,custom.campaign_shown,,,,Bad-Name\n"
    _, added, skipped = m.merge(SEED, bad)
    assert (added, skipped) == (0, 1)


def test_wrong_header_changes_nothing():
    out, added, _ = m.merge(SEED, "app_id,step\nx,1\n")
    assert out == SEED and added == 0


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok  ", name)
